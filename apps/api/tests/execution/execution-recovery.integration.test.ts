import { randomUUID } from 'node:crypto';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import type { Clock } from '../../src/domain/clock.js';
import type { IdGenerator } from '../../src/application/ports/id-generator.js';
import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';
import { WorkflowRegistry } from '../../src/application/services/workflow-registry.js';
import { WorkflowRunner } from '../../src/application/services/workflow-runner.js';
import { ExecutionWorker } from '../../src/application/services/execution-worker.js';
import { PostgresExecutionRepository } from '../../src/infrastructure/persistence/postgres-execution.repository.js';
import { pool } from '../../src/infrastructure/persistence/database.js';
import {
  connectRedis,
  disconnectRedis,
} from '../../src/infrastructure/redis/redis-client.js';
import { redisService } from '../../src/infrastructure/redis/redis-service.js';
import { RedisExecutionLeaseManager } from '../../src/infrastructure/redis/redis-execution-lease-manager.js';
import { WorkerHeartbeatService } from '../../src/infrastructure/redis/worker-heartbeat.service.js';

async function waitFor(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const startedAt = Date.now();

  while (!(await condition())) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error('Timed out waiting for execution recovery');
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('Execution recovery with PostgreSQL and Redis', () => {
  const repository = new PostgresExecutionRepository(pool);

  beforeAll(async () => {
    await pool.query('SELECT 1');
    await connectRedis();
    await redisService.ping();
  });

  afterAll(async () => {
    await pool.end();
    await disconnectRedis();
  });

  it('reclaims an abandoned execution, restores completed steps, and finishes the interrupted step', async () => {
    const executionId = randomUUID();
    const workflowId = 'day-20-real-recovery-integration';
    const workerAId = `recovery-worker-a-${randomUUID()}`;
    const workerBId = `recovery-worker-b-${randomUUID()}`;
    const initialContext = {
      value: 41,
      firstStepCompleted: true,
    };
    const now = new Date();

    const workerAOwnership = await repository.claimExecution(
      executionId,
      workerAId,
    ).catch(() => null);

    // The fixture is inserted as RUNNING before ownership is assigned below.
    // This branch is intentionally unreachable for a new execution and keeps
    // setup failures explicit rather than masking them.
    expect(workerAOwnership).toBeNull();

    const execution = {
      id: executionId,
      workflowId,
      status: 'RUNNING' as const,
      currentStep: 1,
      context: initialContext,
      createdAt: now,
      updatedAt: now,
    };

    let worker: ExecutionWorker | undefined;
    let workerStarted = false;
    let releaseInterruptedStep!: () => void;
    let interruptedStepStarted = false;
    let firstStepCalls = 0;
    let interruptedStepCalls = 0;
    const workerErrors: unknown[] = [];
    const interruptedStepGate = new Promise<void>((resolve) => {
      releaseInterruptedStep = resolve;
    });

    try {
      await repository.createExecution(execution);

      const originalOwnership = await repository.claimExecution(
        executionId,
        workerAId,
      );

      expect(originalOwnership).not.toBeNull();
      if (!originalOwnership) {
        throw new Error('Worker A could not claim the recovery fixture');
      }

      await repository.createStepExecution({
        id: randomUUID(),
        executionId,
        stepId: 'already-completed',
        stepName: 'Already completed',
        status: 'COMPLETED',
        input: { value: 41 },
        output: initialContext,
        retryCount: 0,
        startedAt: now,
        completedAt: now,
      }, originalOwnership);

      await repository.createStepExecution({
        id: randomUUID(),
        executionId,
        stepId: 'interrupted-step',
        stepName: 'Interrupted step',
        status: 'RUNNING',
        input: initialContext,
        retryCount: 0,
        startedAt: now,
      }, originalOwnership);

      const workflow = new WorkflowDefinition(
        workflowId,
        'Day 20 real recovery integration',
        [
          {
            id: 'already-completed',
            name: 'Already completed',
            async execute(context: Record<string, unknown>) {
              firstStepCalls += 1;
              return context;
            },
          },
          {
            id: 'interrupted-step',
            name: 'Interrupted step',
            retry: {
              maxRetries: 1,
              initialDelayMs: 1,
              maxDelayMs: 1,
            },
            async execute(context: Record<string, unknown>) {
              interruptedStepCalls += 1;
              interruptedStepStarted = true;
              await interruptedStepGate;
              return {
                ...context,
                interruptedStepCompleted: true,
              };
            },
          },
        ],
      );

      const leaseManager = new RedisExecutionLeaseManager(redisService, 30);
      const heartbeat = new WorkerHeartbeatService(redisService, 30);
      const registry = new WorkflowRegistry();
      registry.register(workflow);

      const clock: Clock = {
        now: () => new Date(),
      };
      const idGenerator: IdGenerator = {
        generate: () => randomUUID(),
      };

      const runner = new WorkflowRunner(
        repository,
        clock,
        idGenerator,
        leaseManager,
        undefined,
        undefined,
        workerBId,
      );

      worker = new ExecutionWorker(
        repository,
        leaseManager,
        heartbeat,
        registry,
        runner,
        {
          workerId: workerBId,
          maxConcurrency: 1,
          pollIntervalMs: 10,
          batchSize: 5,
          heartbeatIntervalMs: 10_000,
          onError: (error) => workerErrors.push(error),
        },
      );

      await worker.start();
      workerStarted = true;

      // Worker B discovers the RUNNING execution, acquires its Redis lease,
      // reclaims PostgreSQL ownership, restores step history, and starts the
      // interrupted step. Hold that step open to inspect ownership mid-flight.
      await waitFor(() => interruptedStepStarted);

      const ownershipResult = await pool.query(
        `SELECT worker_id, fencing_token::text AS fencing_token
         FROM workflow_executions
         WHERE id = $1`,
        [executionId],
      );

      expect(ownershipResult.rows[0]).toEqual({
        worker_id: workerBId,
        fencing_token: '2',
      });

      // The original worker's fencing token must no longer authorize writes.
      await expect(
        repository.recordStepRetry(
          executionId,
          'interrupted-step',
          'stale worker write',
          originalOwnership,
        ),
      ).rejects.toThrow();

      releaseInterruptedStep();

      await waitFor(async () => {
        const saved = await repository.findExecutionById(executionId);
        return saved?.status === 'COMPLETED';
      });

      await worker.stop();
      workerStarted = false;

      const savedExecution = await repository.findExecutionById(executionId);
      const savedSteps = await repository.findStepExecutions(executionId);
      const completedStep = savedSteps.find(
        (step) => step.stepId === 'already-completed',
      );
      const recoveredStep = savedSteps.find(
        (step) => step.stepId === 'interrupted-step',
      );

      expect(savedExecution?.status).toBe('COMPLETED');
      expect(savedExecution?.context).toEqual({
        ...initialContext,
        interruptedStepCompleted: true,
      });

      expect(firstStepCalls).toBe(0);
      expect(interruptedStepCalls).toBe(1);

      expect(completedStep?.status).toBe('COMPLETED');
      expect(recoveredStep?.status).toBe('COMPLETED');
      expect(recoveredStep?.retryCount).toBe(1);

      expect(workerErrors).toEqual([]);
      expect(
        await redisService.exists(
          `durion:execution:${executionId}:lease`,
        ),
      ).toBe(false);
    } finally {
      releaseInterruptedStep?.();

      if (workerStarted && worker) {
        await worker.stop();
      }

      await redisService.delete(
        `durion:execution:${executionId}:lease`,
      );
      await redisService.delete(
        `durion:worker:${workerBId}:heartbeat`,
      );
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [executionId],
      );
    }
  }, 15_000);
});
