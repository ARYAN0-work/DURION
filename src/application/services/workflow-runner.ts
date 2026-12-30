import { cloneExecutionContext } from '../../domain/execution/execution-context.js';
import type { Clock } from '../../domain/clock.js';
import type { IdGenerator } from '../ports/id-generator.js';

import type {
  WorkflowDefinition,
} from '../../domain/workflow/workflow.types.js';

import type {
  StepExecution,
} from '../../domain/execution/execution.types.js';

import { WorkflowExecution } from '../../domain/execution/entities/workflow-execution.js';
import { StepExecutionEntity } from '../../domain/execution/entities/step-execution.js';
import { RetryableError } from '../../domain/execution/retry/retryable-error.js';
import { calculateBackoffDelay } from '../../domain/execution/retry/backoff-strategy.js';
import { WorkflowScheduler } from './workflow-scheduler.js';
import { StepExecutor } from './step-executor.js';

import type {
  ExecutionRepository,
} from '../ports/execution.repository.js';
import type { ExecutionLeaseManager } from '../ports/execution-lease-manager.js';
import type { ExecutionLease } from '../../domain/execution/execution-lease.js';
import type { ExecutionOwnership } from '../../domain/execution/execution-ownership.js';
import type {
  WorkflowExecution as WorkflowExecutionSnapshot,
} from '../../domain/execution/execution.types.js';
import { ExecutionLeaseLostError } from '../../domain/execution/execution-lease-lost-error.js';
import { ExecutionCancellationRequestedError } from '../../domain/execution/errors/execution-cancellation-requested-error.js';

export interface WorkflowExecutionOptions {
  readonly signal?: AbortSignal;
}

export type WorkflowExecutionResult<
  TContext extends Record<string, unknown>
> =
  | {
      readonly executionId: string;
      readonly workflowId: string;
      readonly status: 'COMPLETED';
      readonly context: TContext;
    }
  | {
      readonly executionId: string;
      readonly workflowId: string;
      readonly status: 'FAILED';
      readonly context: TContext;
      readonly failedStepId: string;
      readonly error: unknown;
    }
  | {
      readonly executionId: string;
      readonly workflowId: string;
      readonly status: 'CANCELLED';
      readonly context: TContext;
    };

/**
 * Waits before the next retry.
 *
 * Returns false when cancellation interrupts the delay.
 * Removes the abort listener after either outcome.
 */
function waitForRetryDelay(
  delayMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve(true);
    }, delayMs);

    function handleAbort(): void {
      clearTimeout(timer);
      signal?.removeEventListener('abort', handleAbort);
      resolve(false);
    }

    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

export class WorkflowRunner {
  constructor(
    private readonly repository: ExecutionRepository,
    private readonly clock: Clock,
    private readonly idGenerator: IdGenerator,
    private readonly leaseManager: ExecutionLeaseManager,
    private readonly scheduler: WorkflowScheduler = new WorkflowScheduler(),
    private readonly stepExecutor: StepExecutor = new StepExecutor(),
    private readonly workerId = `worker-${process.pid}`,
  ) {
    if (!Number.isInteger(leaseManager.renewalIntervalMs) ||
        leaseManager.renewalIntervalMs <= 0) {
      throw new Error('Execution lease renewal interval must be positive');
    }
  }

  get configuredWorkerId(): string {
    return this.workerId;
  }

  async execute<TContext extends Record<string, unknown>>(
    workflow: WorkflowDefinition<TContext>,
    initialContext: TContext,
    options: WorkflowExecutionOptions = {},
  ): Promise<WorkflowExecutionResult<TContext>> {
    const executionId = this.idGenerator.generate();
    const context = cloneExecutionContext(initialContext);
    const now = this.clock.now();

    const execution = new WorkflowExecution({
      id: executionId,
      workflowId: workflow.id,
      status: 'PENDING',
      currentStep: 0,
      context,
      createdAt: now,
      updatedAt: now,
    }, this.clock);

    const lease = await this.leaseManager.acquire(
      executionId,
      this.workerId,
    );

    if (!lease) {
      throw new Error(`Execution ${executionId} is already leased`);
    }

    return this.executeClaimed(
      workflow,
      execution,
      context,
      lease,
      options,
      async (assertLeaseActive) => {
        execution.start();

        await this.repository.createExecution(execution.toSnapshot());

        assertLeaseActive();

        const ownership = await this.repository.claimExecution(
          executionId,
          this.workerId,
        );

        assertLeaseActive();

        if (!ownership) {
          throw new Error(`Execution ${executionId} could not be claimed`);
        }

        return ownership;
      },
    );
  }

  async executeExisting<TContext extends Record<string, unknown>>(
    workflow: WorkflowDefinition<TContext>,
    executionSnapshot: WorkflowExecutionSnapshot,
    ownership: ExecutionOwnership,
    lease: ExecutionLease,
    options: WorkflowExecutionOptions = {},
  ): Promise<WorkflowExecutionResult<TContext>> {
    const execution = new WorkflowExecution({
      id: executionSnapshot.id,
      workflowId: executionSnapshot.workflowId,
      status: executionSnapshot.status,
      currentStep: executionSnapshot.currentStep,
      context: executionSnapshot.context,
      createdAt: executionSnapshot.createdAt,
      updatedAt: executionSnapshot.updatedAt,
    }, this.clock);

    const currentContext = cloneExecutionContext(
      executionSnapshot.context as TContext,
    );

    return this.executeClaimed(
      workflow,
      execution,
      currentContext,
      lease,
      options,
      async () => {
        if (execution.status !== 'RUNNING') {
          throw new Error(
            `Cannot execute existing execution ${execution.id} ` +
            `with status ${execution.status}`,
          );
        }

        if (execution.workflowId !== workflow.id) {
          throw new Error(
            `Workflow mismatch for execution ${execution.id}: ` +
            `expected ${execution.workflowId}, received ${workflow.id}`,
          );
        }

        if (
          lease.executionId !== execution.id ||
          lease.workerId !== ownership.workerId ||
          lease.workerId !== this.workerId
        ) {
          throw new Error(
            `Lease does not match ownership for execution ${execution.id}`,
          );
        }

        return ownership;
      },
    );
  }

  private async executeClaimed<TContext extends Record<string, unknown>>(
    workflow: WorkflowDefinition<TContext>,
    execution: WorkflowExecution,
    initialContext: TContext,
    lease: ExecutionLease,
    options: WorkflowExecutionOptions,
    initialize: (
      assertLeaseActive: () => void,
    ) => Promise<ExecutionOwnership>,
  ): Promise<WorkflowExecutionResult<TContext>> {
    const executionId = execution.id;
    let currentContext = initialContext;

    const leaseLossController = new AbortController();
    const leaseLostError = new ExecutionLeaseLostError(executionId);

    let leaseLost = false;
    let renewalInFlight: Promise<void> | undefined;

    const markLeaseLost = (): void => {
      if (leaseLost) return;

      leaseLost = true;
      leaseLossController.abort(leaseLostError);
    };

    const assertLeaseActive = (): void => {
      if (leaseLost) {
        throw leaseLostError;
      }
    };

    const workflowSignal = options.signal
      ? AbortSignal.any([options.signal, leaseLossController.signal])
      : leaseLossController.signal;

    const renewalTimer = setInterval(() => {
      if (leaseLost || renewalInFlight) return;

      renewalInFlight = (async () => {
        try {
          const renewed = await this.leaseManager.renew(lease);

          if (!renewed) {
            markLeaseLost();
          }
        } catch {
          markLeaseLost();
        }
      })().finally(() => {
        renewalInFlight = undefined;
      });
    }, this.leaseManager.renewalIntervalMs);

    try {
      const ownership = await initialize(assertLeaseActive);

      assertLeaseActive();

      const cancelExecution = async (): Promise<
        WorkflowExecutionResult<TContext>
      > => {
        assertLeaseActive();

        execution.cancel();
        await this.repository.finalizeCancellation(executionId, ownership);

        assertLeaseActive();

        return {
          executionId,
          workflowId: workflow.id,
          status: 'CANCELLED',
          context: currentContext,
        };
      };

      const completedStepIds = new Set<string>();

      // Restore persisted step history before scheduling any work.
      const persistedStepExecutions =
        await this.repository.findStepExecutions(executionId);

      const workflowStepIds = new Set(
        workflow.steps.map((step) => step.id),
      );

      const persistedStepsById = new Map<
        string,
        StepExecution
      >();

      for (const persistedStep of persistedStepExecutions) {
        assertLeaseActive();

        if (persistedStep.executionId !== executionId) {
          throw new Error(
            `Step ${persistedStep.stepId} belongs to execution ` +
            `${persistedStep.executionId}, not ${executionId}`,
          );
        }

        if (!workflowStepIds.has(persistedStep.stepId)) {
          throw new Error(
            `Persisted step ${persistedStep.stepId} does not exist ` +
            `in workflow ${workflow.id}`,
          );
        }

        if (persistedStepsById.has(persistedStep.stepId)) {
          throw new Error(
            `Duplicate persisted step history for ${persistedStep.stepId}`,
          );
        }

        if (
          persistedStep.status === 'FAILED' ||
          persistedStep.status === 'CANCELLED'
        ) {
          throw new Error(
            `Cannot recover execution ${executionId}: step ` +
            `${persistedStep.stepId} has terminal status ` +
            `${persistedStep.status}`,
          );
        }

        persistedStepsById.set(
          persistedStep.stepId,
          persistedStep,
        );

        if (persistedStep.status === 'COMPLETED') {
          completedStepIds.add(persistedStep.stepId);
        }
      }

      while (completedStepIds.size < workflow.steps.length) {
        assertLeaseActive();

        if (options.signal?.aborted) {
          return await cancelExecution();
        }

        const readySteps = this.scheduler.getReadySteps(
          workflow.steps,
          completedStepIds,
        );

        const step = readySteps[0];

        if (!step) {
          throw new Error(
            'Workflow scheduler could not find an eligible step. ' +
            'The workflow may contain unresolved dependencies.',
          );
        }

        const persistedStep = persistedStepsById.get(step.id);

        const stepExecution = new StepExecutionEntity({
          id: persistedStep?.id ?? this.idGenerator.generate(),
          executionId,
          stepId: step.id,
          stepName: step.name,
          retryCount: persistedStep?.retryCount ?? 0,
          input: currentContext,
        }, this.clock);

        assertLeaseActive();

        if (!persistedStep) {
          // First execution: create and start a new persisted step.
          await this.repository.createStepExecution(
            stepExecution.toSnapshot(),
            ownership,
          );

          assertLeaseActive();

          stepExecution.start();

          await this.repository.markStepRunning(
            executionId,
            step.id,
            currentContext,
            ownership,
          );

          assertLeaseActive();
        } else if (persistedStep.status === 'RUNNING') {
          // Recovery: an earlier worker crashed during this step.
          const retryPolicy = step.retry;
          const maxRetries = retryPolicy?.maxRetries ?? 0;

          if (stepExecution.retryCount >= maxRetries) {
            const errorMessage =
              'Step recovery failed: retry limit exhausted after worker failure';

            stepExecution.start();
            stepExecution.fail(errorMessage);
            execution.fail();

            assertLeaseActive();

            await this.repository.failStep(
              executionId,
              step.id,
              errorMessage,
              ownership,
            );

            assertLeaseActive();

            return {
              executionId,
              workflowId: workflow.id,
              status: 'FAILED',
              context: currentContext,
              failedStepId: step.id,
              error: new Error(errorMessage),
            };
          }

          stepExecution.start();

          const recoveryError =
            'Step interrupted by worker failure; recovered by a new worker';

          const retryCount = await this.repository.recoverRunningStep(
            executionId,
            step.id,
            ownership,
          );

          assertLeaseActive();

          stepExecution.recordRetry(retryCount, recoveryError);
        } else {
          // Reuse an existing PENDING step.
          assertLeaseActive();
          stepExecution.start();

          await this.repository.markStepRunning(
            executionId,
            step.id,
            currentContext,
            ownership,
          );

          assertLeaseActive();
        }

        if (options.signal?.aborted) {
          return await cancelExecution();
        }

        assertLeaseActive();

        if (options.signal?.aborted) {
          return await cancelExecution();
        }

        let updatedContext!: TContext;

        while (true) {
          assertLeaseActive();

          let attemptError: unknown;
          let attemptSucceeded = false;

          try {
            updatedContext = await this.stepExecutor.execute(
              step,
              currentContext,
              workflowSignal,
            );

            attemptSucceeded = true;
          } catch (error) {
            attemptError = error;
          }

          // Lease loss takes precedence over normal cancellation/failure.
          assertLeaseActive();

          if (options.signal?.aborted) {
            return await cancelExecution();
          }

          if (attemptSucceeded) {
            break;
          }

          const retryPolicy = step.retry;

          const canRetry =
            attemptError instanceof RetryableError &&
            retryPolicy !== undefined &&
            stepExecution.retryCount < retryPolicy.maxRetries;

          if (!canRetry) {
            const errorMessage =
              attemptError instanceof Error
                ? attemptError.message
                : String(attemptError);

            stepExecution.fail(errorMessage);
            execution.fail();

            assertLeaseActive();

            await this.repository.failStep(
              executionId,
              step.id,
              errorMessage,
              ownership,
            );

            assertLeaseActive();

            return {
              executionId,
              workflowId: workflow.id,
              status: 'FAILED',
              context: currentContext,
              failedStepId: step.id,
              error: attemptError,
            };
          }

          const errorMessage =
            attemptError instanceof Error
              ? attemptError.message
              : String(attemptError);

          assertLeaseActive();

          const retryCount = await this.repository.recordStepRetry(
            executionId,
            step.id,
            errorMessage,
            ownership,
          );

          assertLeaseActive();

          stepExecution.recordRetry(retryCount, errorMessage);

          const delayMs = calculateBackoffDelay(
            retryPolicy,
            retryCount,
          );

          const shouldContinue = await waitForRetryDelay(
            delayMs,
            workflowSignal,
          );

          assertLeaseActive();

          if (!shouldContinue || options.signal?.aborted) {
            return await cancelExecution();
          }
        }

        assertLeaseActive();

        stepExecution.complete(updatedContext);

        const nextStep = execution.currentStep + 1;

        await this.repository.completeStep(
          stepExecution.toSnapshot() as Extract<
            StepExecution,
            { status: 'COMPLETED' }
          >,
          nextStep,
          updatedContext,
          ownership,
        );

        assertLeaseActive();

        execution.advanceStep(nextStep, updatedContext);

        currentContext = updatedContext;
        completedStepIds.add(step.id);
      }

      assertLeaseActive();

      if (options.signal?.aborted) {
        return await cancelExecution();
      }

      try {
        await this.repository.completeExecution(executionId, ownership);
      } catch (error) {
        if (!(error instanceof ExecutionCancellationRequestedError)) {
          throw error;
        }

        return await cancelExecution();
      }

      execution.complete();
      assertLeaseActive();

      return {
        executionId,
        workflowId: workflow.id,
        status: 'COMPLETED',
        context: currentContext,
      };
    } finally {
      clearInterval(renewalTimer);

      // Do not release while an outstanding renewal is still running.
      if (renewalInFlight) {
        await renewalInFlight;
      }

      // Redis TTL provides eventual cleanup if release itself fails.
      try {
        await this.leaseManager.release(lease);
      } catch {
        // Do not mask the workflow's original result or error.
      }
    }
  }
}
