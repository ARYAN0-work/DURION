import type {
  ExecutionRepository,
  ExecutionRecoveryCursor,
} from '../ports/execution.repository.js';
import type { ExecutionLeaseManager } from '../ports/execution-lease-manager.js';
import type { WorkerHeartbeat } from '../ports/worker-heartbeat.js';

import type { WorkflowExecution } from '../../domain/execution/execution.types.js';

import { ConcurrencyLimiter } from './concurrency-limiter.js';
import { WorkflowRegistry } from './workflow-registry.js';
import { WorkflowRunner } from './workflow-runner.js';

export interface ExecutionWorkerOptions {
  readonly workerId: string;
  readonly maxConcurrency?: number;
  readonly pollIntervalMs?: number;
  readonly batchSize?: number;
  readonly heartbeatIntervalMs?: number;
  readonly onError?: (error: unknown) => void;
}

const DEFAULT_MAX_CONCURRENCY = 5;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 10_000;

export class ExecutionWorker {
  private readonly limiter: ConcurrencyLimiter;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly heartbeatIntervalMs: number;
  private readonly onError: (error: unknown) => void;

  private started = false;
  private stopping = false;

  private pollLoopPromise: Promise<void> | undefined;
  private stopPromise: Promise<void> | undefined;
  private wakePollLoop: (() => void) | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private heartbeatInFlight: Promise<void> | undefined;

  private readonly activeTasks = new Set<Promise<void>>();
  private readonly activeExecutions = new Map<string, AbortController>();
  private recoveryCursor: ExecutionRecoveryCursor | undefined;
  private recoveryFirst = true;

  constructor(
    private readonly repository: ExecutionRepository,
    private readonly leaseManager: ExecutionLeaseManager,
    private readonly heartbeat: WorkerHeartbeat,
    private readonly registry: WorkflowRegistry,
    private readonly runner: WorkflowRunner,
    options: ExecutionWorkerOptions,
  ) {
    const {
      workerId,
      maxConcurrency = DEFAULT_MAX_CONCURRENCY,
      pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
      batchSize = DEFAULT_BATCH_SIZE,
      heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
      onError = (error) => console.error('Execution worker error:', error),
    } = options;

    if (!workerId.trim()) {
      throw new Error('Worker ID must not be empty');
    }

    this.validatePositiveInteger(pollIntervalMs, 'Poll interval');
    this.validatePositiveInteger(batchSize, 'Batch size');
    this.validatePositiveInteger(heartbeatIntervalMs, 'Heartbeat interval');

    if (runner.configuredWorkerId !== workerId) {
      throw new Error(
        'Execution worker ID must match the WorkflowRunner worker ID',
      );
    }

    this.workerId = workerId;
    this.limiter = new ConcurrencyLimiter(maxConcurrency);
    this.pollIntervalMs = pollIntervalMs;
    this.batchSize = batchSize;
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.onError = onError;
  }

  private readonly workerId: string;

  get activeCount(): number {
    return this.limiter.activeCount;
  }

  get availableCapacity(): number {
    return this.limiter.availableCapacity;
  }

  private validatePositiveInteger(value: number, label: string): void {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`${label} must be a positive integer`);
    }
  }

  private reportError(error: unknown): void {
    try {
      this.onError(error);
    } catch {
      // Error reporting must not terminate the worker.
    }
  }

  async start(): Promise<void> {
    if (this.started) {
      throw new Error('Execution worker is already started');
    }

    if (this.stopping) {
      throw new Error('Execution worker is stopping');
    }

    // Register the worker before accepting jobs.
    await this.heartbeat.heartbeat(this.workerId);

    this.started = true;

    this.heartbeatTimer = setInterval(() => {
      if (this.heartbeatInFlight) {
        return;
      }

      this.heartbeatInFlight = this.heartbeat
        .heartbeat(this.workerId)
        .catch((error) => {
          this.reportError(error);
        })
        .finally(() => {
          this.heartbeatInFlight = undefined;
        });
    }, this.heartbeatIntervalMs);

    this.pollLoopPromise = this.pollLoop();
  }

  stop(): Promise<void> {
    if (this.stopPromise) {
      return this.stopPromise;
    }

    if (!this.started) {
      return Promise.resolve();
    }

    this.stopping = true;

    // Wake the polling loop immediately instead of waiting for its timer.
    this.wakePollLoop?.();

    this.stopPromise = this.performStop();
    return this.stopPromise;
  }

  private async performStop(): Promise<void> {
    // Wait until polling has stopped dispatching new executions.
    await this.pollLoopPromise;

    // Allow already-running executions to finish.
    await Promise.allSettled([...this.activeTasks]);

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }

    await this.heartbeatInFlight;

    try {
      await this.heartbeat.unregister(this.workerId);
    } catch (error) {
      this.reportError(error);
    }

    this.started = false;
  }

  private async pollLoop(): Promise<void> {
    while (!this.stopping) {
      try {
        await this.pollOnce();
      } catch (error) {
        this.reportError(error);
      }

      if (!this.stopping) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            this.wakePollLoop = undefined;
            resolve();
          }, this.pollIntervalMs);

          this.wakePollLoop = () => {
            clearTimeout(timer);
            this.wakePollLoop = undefined;
            resolve();
          };
        });
      }
    }
  }

  private async pollOnce(): Promise<void> {
    await this.monitorCancellationRequests();

    let capacity = this.limiter.availableCapacity;

    if (capacity <= 0 || this.stopping) {
      return;
    }

    const recoveryFirst = this.recoveryFirst;
    this.recoveryFirst = !this.recoveryFirst;

    if (recoveryFirst) {
      await this.pollRecoveries();
      capacity = this.limiter.availableCapacity;
    }

    if (capacity > 0 && !this.stopping) {
      await this.pollPending(capacity);
      capacity = this.limiter.availableCapacity;
    }

    if (!recoveryFirst && capacity > 0 && !this.stopping) {
      await this.pollRecoveries();
    }
  }

  private async monitorCancellationRequests(): Promise<void> {
    const executionIds = [...this.activeExecutions.keys()];

    if (executionIds.length === 0) {
      return;
    }

    const requestedIds =
      await this.repository.findCancellationRequestedExecutions(executionIds);

    for (const executionId of requestedIds) {
      this.activeExecutions.get(executionId)?.abort();
    }
  }

  private async pollPending(capacity: number): Promise<void> {
    const pendingExecutions =
      await this.repository.findPendingExecutions(
        Math.max(capacity, this.batchSize),
      );

    for (const execution of pendingExecutions) {
      if (this.stopping || this.limiter.availableCapacity <= 0) {
        break;
      }

      this.dispatch(execution, 'pending');
    }
  }

  private async pollRecoveries(): Promise<void> {
    const capacity = this.limiter.availableCapacity;

    if (capacity <= 0 || this.stopping) {
      return;
    }

    const runningExecutions =
      await this.repository.findRunningExecutions(
        Math.max(capacity, this.batchSize),
        this.recoveryCursor,
      );

    if (runningExecutions.length === 0) {
      this.recoveryCursor = undefined;
      return;
    }

    for (const execution of runningExecutions) {
      if (this.stopping || this.limiter.availableCapacity <= 0) {
        break;
      }

      this.recoveryCursor = {
        createdAt: execution.createdAt,
        id: execution.id,
      };

      this.dispatch(execution, 'recovery');
    }
  }

  private dispatch(
    execution: WorkflowExecution,
    mode: 'pending' | 'recovery',
  ): void {
    // ConcurrencyLimiter reserves a slot synchronously before running
    // the asynchronous dispatch operation.
    const task = this.limiter
      .run(() => this.processExecution(execution, mode))
      .catch((error) => {
        this.reportError(error);
      });

    this.activeTasks.add(task);

    void task.finally(() => {
      this.activeTasks.delete(task);
    });
  }

  private async processExecution(
    execution: WorkflowExecution,
    mode: 'pending' | 'recovery',
  ): Promise<void> {
    if (this.stopping) {
      return;
    }

    let workflow;

    try {
      // Resolve before acquiring a lease or claiming the execution.
      workflow = this.registry.get(execution.workflowId);
    } catch (error) {
      this.reportError(error);
      return;
    }

    let lease;

    try {
      lease = await this.leaseManager.acquire(
        execution.id,
        this.workerId,
      );
    } catch (error) {
      this.reportError(error);
      return;
    }

    if (!lease) {
      return;
    }

    let ownershipTransferred = false;

    try {
      if (this.stopping) {
        return;
      }

      const claimed = mode === 'pending'
        ? await this.repository.claimPendingExecution(
            execution.id,
            this.workerId,
          )
        : await this.repository.reclaimExecution(
            execution.id,
            this.workerId,
          );

      if (!claimed) {
        return;
      }

      ownershipTransferred = true;

      const controller = new AbortController();
      this.activeExecutions.set(execution.id, controller);

      try {
        await this.runner.executeExisting(
          workflow,
          claimed.execution,
          claimed.ownership,
          lease,
          { signal: controller.signal },
        );
      } finally {
        this.activeExecutions.delete(execution.id);
      }
    } catch (error) {
      this.reportError(error);
    } finally {
      // Once executeExisting is called, WorkflowRunner owns lease
      // renewal and release.
      if (!ownershipTransferred) {
        try {
          await this.leaseManager.release(lease);
        } catch (error) {
          this.reportError(error);
        }
      }
    }
  }
}
