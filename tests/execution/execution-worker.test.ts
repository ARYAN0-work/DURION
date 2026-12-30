import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExecutionWorker } from '../../src/application/services/execution-worker.js';
import { WorkflowRegistry } from '../../src/application/services/workflow-registry.js';
import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';

import type { ExecutionRepository, ClaimedExecution } from '../../src/application/ports/execution.repository.js';
import type { ExecutionLeaseManager } from '../../src/application/ports/execution-lease-manager.js';
import type { WorkerHeartbeat } from '../../src/application/ports/worker-heartbeat.js';
import type { ExecutionLease } from '../../src/domain/execution/execution-lease.js';
import type { WorkflowRunner } from '../../src/application/services/workflow-runner.js';
import type { WorkflowExecution } from '../../src/domain/execution/execution.types.js';

const workerId = 'worker-test-1';

const lease: ExecutionLease = {
  executionId: 'execution-1',
  workerId,
  leaseToken: 'lease-token-1',
};

const execution: WorkflowExecution = {
  id: 'execution-1',
  workflowId: 'workflow-1',
  status: 'PENDING',
  currentStep: 0,
  context: { value: 1 },
  createdAt: new Date('2026-01-01T10:00:00Z'),
  updatedAt: new Date('2026-01-01T10:00:00Z'),
};

const claimedExecution: ClaimedExecution = {
  execution: { ...execution, status: 'RUNNING' },
  ownership: {
    workerId,
    fencingToken: '1',
  },
};

const workflow = new WorkflowDefinition(
  'workflow-1',
  'Test workflow',
  [
    {
      id: 'step-1',
      name: 'Step 1',
      async execute(context: Record<string, unknown>) {
        return context;
      },
    },
  ],
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;

  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

async function waitFor(
  condition: () => boolean,
  timeoutMs = 1_000,
): Promise<void> {
  const startedAt = Date.now();

  while (!condition()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }

    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function createDependencies() {
  const registry = new WorkflowRegistry();
  registry.register(workflow);

  const repository = {
    findPendingExecutions: vi.fn(async () => [execution]),
    findRunningExecutions: vi.fn(async () => []),
    claimPendingExecution: vi.fn(async () => claimedExecution),
    reclaimExecution: vi.fn(async () => null),
  } as unknown as ExecutionRepository;

  const leaseManager = {
    renewalIntervalMs: 10_000,
    acquire: vi.fn(async () => lease),
    renew: vi.fn(async () => true),
    release: vi.fn(async () => true),
  } as unknown as ExecutionLeaseManager;

  const heartbeat = {
    heartbeat: vi.fn(async () => {}),
    unregister: vi.fn(async () => true),
  } as unknown as WorkerHeartbeat;

  const runner = {
    configuredWorkerId: workerId,
    executeExisting: vi.fn(async () => ({
      executionId: execution.id,
      workflowId: workflow.id,
      status: 'COMPLETED' as const,
      context: execution.context,
    })),
  } as unknown as WorkflowRunner;

  const worker = new ExecutionWorker(
    repository,
    leaseManager,
    heartbeat,
    registry,
    runner,
    {
      workerId,
      pollIntervalMs: 10,
      batchSize: 5,
      heartbeatIntervalMs: 10_000,
      maxConcurrency: 2,
      onError: vi.fn(),
    },
  );

  return {
    worker,
    repository,
    leaseManager,
    heartbeat,
    registry,
    runner,
  };
}

describe('ExecutionWorker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers its heartbeat before polling', async () => {
    const deps = createDependencies();

    const events: string[] = [];

    deps.heartbeat.heartbeat = vi.fn(async () => {
      events.push('heartbeat');
    });

    deps.repository.findPendingExecutions = vi.fn(async () => {
      events.push('poll');
      return [];
    });

    await deps.worker.start();

    await waitFor(() => events.includes('poll'));

    expect(events[0]).toBe('heartbeat');
    expect(deps.heartbeat.heartbeat).toHaveBeenCalledWith(workerId);

    await deps.worker.stop();
  });

  it('discovers pending executions and dispatches them', async () => {
    const deps = createDependencies();

    await deps.worker.start();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>)
        .mock.calls.length === 1,
    );

    expect(deps.repository.findPendingExecutions).toHaveBeenCalled();
    expect(deps.runner.executeExisting).toHaveBeenCalledWith(
      workflow,
      claimedExecution.execution,
      claimedExecution.ownership,
      lease,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );

    await deps.worker.stop();
  });

  it('aborts an active execution when PostgreSQL reports cancellation', async () => {
    const deps = createDependencies();
    const started = deferred<void>();
    const finish = deferred<void>();
    let receivedSignal: AbortSignal | undefined;

    deps.repository.findCancellationRequestedExecutions = vi.fn(async () => []);

    deps.runner.executeExisting = vi.fn(async (...args: unknown[]) => {
      const options = args[4] as { signal: AbortSignal };
      receivedSignal = options.signal;
      started.resolve();
      await finish.promise;
      return {
        executionId: execution.id,
        workflowId: workflow.id,
        status: 'CANCELLED' as const,
        context: execution.context,
      };
    }) as unknown as typeof deps.runner.executeExisting;

    await deps.worker.start();
    await started.promise;

    deps.repository.findCancellationRequestedExecutions =
      vi.fn(async () => [execution.id]);

    await waitFor(() => receivedSignal?.aborted === true);

    expect(receivedSignal?.aborted).toBe(true);

    finish.resolve();
    await deps.worker.stop();
  });

  it('monitors cancellation even when maximum concurrency is reached', async () => {
    const deps = createDependencies();
    const started = deferred<void>();
    const finish = deferred<void>();
    let receivedSignal: AbortSignal | undefined;

    deps.repository.findCancellationRequestedExecutions = vi.fn(async () => []);

    deps.runner.executeExisting = vi.fn(async (...args: unknown[]) => {
      receivedSignal = (args[4] as { signal: AbortSignal }).signal;
      started.resolve();
      await finish.promise;
      return {
        executionId: execution.id,
        workflowId: workflow.id,
        status: 'CANCELLED' as const,
        context: execution.context,
      };
    }) as unknown as typeof deps.runner.executeExisting;

    // One slot means the active execution immediately fills capacity.
    const worker = new ExecutionWorker(
      deps.repository,
      deps.leaseManager,
      deps.heartbeat,
      deps.registry,
      deps.runner,
      {
        workerId,
        maxConcurrency: 1,
        pollIntervalMs: 10,
        batchSize: 5,
        heartbeatIntervalMs: 10_000,
        onError: vi.fn(),
      },
    );

    await worker.start();
    await started.promise;

    expect(worker.activeCount).toBe(1);

    deps.repository.findCancellationRequestedExecutions =
      vi.fn(async () => [execution.id]);

    await waitFor(() => receivedSignal?.aborted === true);

    expect(receivedSignal?.aborted).toBe(true);

    finish.resolve();
    await worker.stop();
  });

  it('acquires the Redis lease before claiming the execution', async () => {
    const deps = createDependencies();

    const events: string[] = [];

    deps.leaseManager.acquire = vi.fn(async () => {
      events.push('lease');
      return lease;
    });

    deps.repository.claimPendingExecution = vi.fn(async () => {
      events.push('claim');
      return claimedExecution;
    });

    await deps.worker.start();

    await waitFor(() => events.includes('claim'));

    expect(events.indexOf('lease')).toBeLessThan(
      events.indexOf('claim'),
    );

    await deps.worker.stop();
  });

  it('does not claim an execution when its lease is unavailable', async () => {
    const deps = createDependencies();

    deps.leaseManager.acquire = vi.fn(async () => null);

    await deps.worker.start();

    await waitFor(() =>
      (deps.leaseManager.acquire as unknown as ReturnType<typeof vi.fn>).mock.calls.length > 0,
    );

    expect(deps.repository.claimPendingExecution).not.toHaveBeenCalled();
    expect(deps.runner.executeExisting).not.toHaveBeenCalled();

    await deps.worker.stop();
  });

  it('releases the lease when the pending claim loses a race', async () => {
    const deps = createDependencies();

    deps.repository.claimPendingExecution = vi.fn(async () => null);

    await deps.worker.start();

    await waitFor(() =>
      (deps.leaseManager.release as unknown as ReturnType<typeof vi.fn>).mock.calls.length > 0,
    );

    expect(deps.leaseManager.release).toHaveBeenCalledWith(lease);
    expect(deps.runner.executeExisting).not.toHaveBeenCalled();

    await deps.worker.stop();
  });

  it('discovers RUNNING executions and reclaims their ownership', async () => {
    const deps = createDependencies();

    const runningExecution: WorkflowExecution = {
      ...execution,
      id: 'recovery-execution-1',
      status: 'RUNNING',
    };

    const recoveryLease: ExecutionLease = {
      ...lease,
      executionId: runningExecution.id,
    };

    const recoveredClaim: ClaimedExecution = {
      execution: runningExecution,
      ownership: {
        workerId,
        fencingToken: '2',
      },
    };

    deps.repository.findPendingExecutions = vi.fn(async () => []);
    deps.repository.findRunningExecutions = vi.fn()
      .mockResolvedValueOnce([runningExecution])
      .mockResolvedValue([]);

    deps.leaseManager.acquire = vi.fn(async () => recoveryLease);
    deps.repository.reclaimExecution = vi.fn(async () => recoveredClaim);

    await deps.worker.start();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>).mock.calls.length === 1,
    );

    expect(deps.repository.findRunningExecutions).toHaveBeenCalled();
    expect(deps.repository.reclaimExecution).toHaveBeenCalledWith(
      runningExecution.id,
      workerId,
    );
    expect(deps.runner.executeExisting).toHaveBeenCalledWith(
      workflow,
      runningExecution,
      recoveredClaim.ownership,
      recoveryLease,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );

    await deps.worker.stop();
  });

  it('acquires the Redis lease before reclaiming PostgreSQL ownership', async () => {
    const deps = createDependencies();
    const events: string[] = [];

    const runningExecution: WorkflowExecution = {
      ...execution,
      status: 'RUNNING',
    };

    deps.repository.findPendingExecutions = vi.fn(async () => []);
    deps.repository.findRunningExecutions = vi.fn()
      .mockResolvedValueOnce([runningExecution])
      .mockResolvedValue([]);

    deps.leaseManager.acquire = vi.fn(async () => {
      events.push('lease');
      return lease;
    });

    deps.repository.reclaimExecution = vi.fn(async () => {
      events.push('reclaim');
      return claimedExecution;
    });

    await deps.worker.start();

    await waitFor(() => events.includes('reclaim'));

    expect(events).toEqual(['lease', 'reclaim']);

    await deps.worker.stop();
  });

  it('does not reclaim an execution when its Redis lease is unavailable', async () => {
    const deps = createDependencies();

    const runningExecution: WorkflowExecution = {
      ...execution,
      status: 'RUNNING',
    };

    deps.repository.findPendingExecutions = vi.fn(async () => []);
    deps.repository.findRunningExecutions = vi.fn()
      .mockResolvedValueOnce([runningExecution])
      .mockResolvedValue([]);

    deps.leaseManager.acquire = vi.fn(async () => null);

    await deps.worker.start();

    await waitFor(() =>
      (deps.leaseManager.acquire as ReturnType<typeof vi.fn>).mock.calls.length > 0,
    );

    expect(deps.repository.reclaimExecution).not.toHaveBeenCalled();
    expect(deps.runner.executeExisting).not.toHaveBeenCalled();

    await deps.worker.stop();
  });

  it('releases the Redis lease when recovery reclaim loses a race', async () => {
    const deps = createDependencies();

    const runningExecution: WorkflowExecution = {
      ...execution,
      status: 'RUNNING',
    };

    deps.repository.findPendingExecutions = vi.fn(async () => []);
    deps.repository.findRunningExecutions = vi.fn()
      .mockResolvedValueOnce([runningExecution])
      .mockResolvedValue([]);

    deps.repository.reclaimExecution = vi.fn(async () => null);

    await deps.worker.start();

    await waitFor(() =>
      (deps.leaseManager.release as ReturnType<typeof vi.fn>).mock.calls.length > 0,
    );

    expect(deps.leaseManager.release).toHaveBeenCalledWith(lease);
    expect(deps.runner.executeExisting).not.toHaveBeenCalled();

    await deps.worker.stop();
  });

  it('continues recovery discovery from the last cursor', async () => {
    const deps = createDependencies();

    const first: WorkflowExecution = {
      ...execution,
      id: 'recovery-execution-1',
      status: 'RUNNING',
    };

    const second: WorkflowExecution = {
      ...execution,
      id: 'recovery-execution-2',
      status: 'RUNNING',
      createdAt: new Date('2026-01-01T10:01:00Z'),
    };

    const discovered = vi.fn(async (
      _limit: number,
      cursor?: { createdAt: Date; id: string },
    ) => {
      if (!cursor) return [first];
      if (cursor.id === first.id) return [second];
      return [];
    });

    deps.repository.findPendingExecutions = vi.fn(async () => []);
    deps.repository.findRunningExecutions = discovered;

    deps.leaseManager.acquire = vi.fn(async (id) => ({
      ...lease,
      executionId: id,
    }));

    deps.repository.reclaimExecution = vi.fn(async (id) => ({
      execution: id === first.id ? first : second,
      ownership: {
        workerId,
        fencingToken: id === first.id ? '2' : '3',
      },
    }));

    await deps.worker.start();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>)
        .mock.calls.length === 2,
    );

    const calls = discovered.mock.calls;

    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls[0]![1]).toBeUndefined();
    expect(calls.some(
      ([, cursor]) => cursor?.id === first.id,
    )).toBe(true);

    expect(deps.repository.reclaimExecution).toHaveBeenCalledWith(
      first.id,
      workerId,
    );
    expect(deps.repository.reclaimExecution).toHaveBeenCalledWith(
      second.id,
      workerId,
    );

    await deps.worker.stop();
  });

  it('does not claim executions whose workflow is not registered', async () => {
    const deps = createDependencies();

    deps.registry.unregister(workflow.id);

    await deps.worker.start();

    await waitFor(() =>
      (deps.repository.findPendingExecutions as unknown as ReturnType<typeof vi.fn>).mock.calls.length > 0,
    );

    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(deps.leaseManager.acquire).not.toHaveBeenCalled();
    expect(deps.repository.claimPendingExecution).not.toHaveBeenCalled();

    await deps.worker.stop();
  });

  it('reports job errors without terminating the worker', async () => {
    const deps = createDependencies();
    const onError = vi.fn();

    const worker = new ExecutionWorker(
      deps.repository,
      deps.leaseManager,
      deps.heartbeat,
      deps.registry,
      deps.runner,
      {
        workerId,
        pollIntervalMs: 10,
        heartbeatIntervalMs: 10_000,
        onError,
      },
    );

    deps.leaseManager.acquire = vi.fn()
      .mockRejectedValueOnce(new Error('Redis unavailable'))
      .mockResolvedValue(lease);

    await worker.start();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>)
        .mock.calls.length === 1,
    );

    expect(onError).toHaveBeenCalled();
    expect(
      (deps.repository.findPendingExecutions as unknown as ReturnType<typeof vi.fn>)
        .mock.calls.length,
    ).toBeGreaterThanOrEqual(2);

    await worker.stop();
  });

  it('waits for active executions before unregistering its heartbeat', async () => {
    const deps = createDependencies();
    const executionGate = deferred<never>();

    deps.runner.executeExisting = vi.fn(
      () => executionGate.promise,
    );

    await deps.worker.start();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>)
        .mock.calls.length === 1,
    );

    let stopped = false;

    const stopPromise = deps.worker.stop().then(() => {
      stopped = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(stopped).toBe(false);
    expect(deps.heartbeat.unregister).not.toHaveBeenCalled();

    executionGate.resolve(undefined as never);
    await stopPromise;

    expect(deps.heartbeat.unregister).toHaveBeenCalledWith(workerId);
  });

  it('rejects a worker ID that differs from the runner worker ID', () => {
    const deps = createDependencies();

    expect(() => new ExecutionWorker(
      deps.repository,
      deps.leaseManager,
      deps.heartbeat,
      deps.registry,
      {
        ...deps.runner,
        configuredWorkerId: 'another-worker',
      } as WorkflowRunner,
      { workerId },
    )).toThrow(/must match/i);
  });

  it('rejects invalid worker configuration', () => {
    const deps = createDependencies();

    expect(() => new ExecutionWorker(
      deps.repository,
      deps.leaseManager,
      deps.heartbeat,
      deps.registry,
      deps.runner,
      { workerId, maxConcurrency: 0 },
    )).toThrow();

    expect(() => new ExecutionWorker(
      deps.repository,
      deps.leaseManager,
      deps.heartbeat,
      deps.registry,
      deps.runner,
      { workerId, pollIntervalMs: -1 },
    )).toThrow();

    expect(() => new ExecutionWorker(
      deps.repository,
      deps.leaseManager,
      deps.heartbeat,
      deps.registry,
      deps.runner,
      { workerId: '  ' },
    )).toThrow();
  });

  it('never exceeds its configured concurrency limit', async () => {
    const deps = createDependencies();
    const executions = [1, 2, 3, 4].map((number) => ({
      ...execution,
      id: `execution-${number}`,
    }));

    const gates = executions.map(() => deferred<void>());
    let active = 0;
    let maximumActive = 0;
    let claimCount = 0;

    deps.repository.findPendingExecutions = vi.fn(async () => executions);

    deps.repository.claimPendingExecution = vi.fn(async (id) => {
      const index = executions.findIndex((item) => item.id === id);
      claimCount++;

      return {
        execution: {
          ...executions[index]!,
          status: 'RUNNING' as const,
        },
        ownership: {
          workerId,
          fencingToken: String(index + 1),
        },
      };
    });

    deps.leaseManager.acquire = vi.fn(async (id) => ({
      ...lease,
      executionId: id,
    }));

    deps.runner.executeExisting = vi.fn(async (workflow, snapshot) => {
      const index = executions.findIndex(
        (item) => item.id === snapshot.id,
      );

      active++;
      maximumActive = Math.max(maximumActive, active);

      await gates[index]!.promise;

      active--;

      return {
        executionId: snapshot.id,
        workflowId: workflow.id,
        status: 'COMPLETED' as const,
        context: snapshot.context,
      };
    });

    const worker = new ExecutionWorker(
      deps.repository,
      deps.leaseManager,
      deps.heartbeat,
      deps.registry,
      deps.runner,
      {
        workerId,
        maxConcurrency: 2,
        pollIntervalMs: 10,
        batchSize: 4,
        heartbeatIntervalMs: 10_000,
      },
    );

    await worker.start();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>)
        .mock.calls.length === 2,
    );

    expect(worker.activeCount).toBe(2);
    expect(maximumActive).toBe(2);
    expect(claimCount).toBe(2);

    gates[0]!.resolve();
    gates[1]!.resolve();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>)
        .mock.calls.length === 4,
    );

    expect(claimCount).toBe(4);

    gates[2]!.resolve();
    gates[3]!.resolve();

    await waitFor(() => worker.activeCount === 0);

    expect(maximumActive).toBe(2);

    await worker.stop();
  });

  it('does not dispatch new executions after shutdown begins', async () => {
    const deps = createDependencies();
    const gate = deferred<void>();

    deps.runner.executeExisting = vi.fn(async () => {
      await gate.promise;

      return {
        executionId: execution.id,
        workflowId: workflow.id,
        status: 'COMPLETED' as const,
        context: execution.context,
      };
    }) as unknown as WorkflowRunner['executeExisting'];

    await deps.worker.start();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>)
        .mock.calls.length === 1,
    );

    const stopPromise = deps.worker.stop();

    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(deps.runner.executeExisting).toHaveBeenCalledTimes(1);

    gate.resolve();
    await stopPromise;
  });


  it('interrupts the polling delay immediately during shutdown', async () => {
    const deps = createDependencies();

    const worker = new ExecutionWorker(
      deps.repository,
      deps.leaseManager,
      deps.heartbeat,
      deps.registry,
      deps.runner,
      {
        workerId,
        pollIntervalMs: 5_000,
        heartbeatIntervalMs: 10_000,
      },
    );

    await worker.start();

    await waitFor(() =>
      (deps.repository.findPendingExecutions as unknown as ReturnType<typeof vi.fn>)
        .mock.calls.length > 0,
    );

    const startedAt = Date.now();
    await worker.stop();
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeLessThan(500);
    expect(deps.heartbeat.unregister).toHaveBeenCalledTimes(1);
  });

  it('makes concurrent stop calls share the same shutdown operation', async () => {
    const deps = createDependencies();
    const gate = deferred<void>();

    deps.runner.executeExisting = vi.fn(async () => {
      await gate.promise;

      return {
        executionId: execution.id,
        workflowId: workflow.id,
        status: 'COMPLETED' as const,
        context: execution.context,
      };
    }) as unknown as WorkflowRunner['executeExisting'];

    await deps.worker.start();

    await waitFor(() =>
      (deps.runner.executeExisting as ReturnType<typeof vi.fn>)
        .mock.calls.length === 1,
    );

    const firstStop = deps.worker.stop();
    const secondStop = deps.worker.stop();

    gate.resolve();

    await Promise.all([firstStop, secondStop]);

    expect(deps.heartbeat.unregister).toHaveBeenCalledTimes(1);
  });

});
