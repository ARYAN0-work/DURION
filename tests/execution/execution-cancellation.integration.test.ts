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
      throw new Error('Timed out waiting for cancellation lifecycle');
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('Execution cancellation with PostgreSQL and Redis', () => {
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

  it('detects a durable cancellation request, aborts the active step, and finalizes cancellation', async () => {
    const executionId = randomUUID();
    const workflowId = `cancellation-integration-${randomUUID()}`;
    const workerId = `cancellation-worker-${randomUUID()}`;

    let stepStarted = false;
    let receivedSignal: AbortSignal | undefined;

    const workerErrors: unknown[] = [];

    let worker: ExecutionWorker | undefined;
    let workerStarted = false;

    try {
      await repository.createExecution({
        id: executionId,
        workflowId,
        status: 'PENDING',
        currentStep: 0,
        context: { integration: true },
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const workflow = new WorkflowDefinition(
        workflowId,
        'Cancellation integration workflow',
        [
          {
            id: 'blocked-step',
            name: 'Blocked step',
            async execute(context: Record<string, unknown>, signal: AbortSignal) {
              stepStarted = true;
              receivedSignal = signal;

              // Deliberately never resolves. StepExecutor must interrupt it
              // through the AbortSignal supplied by the worker.
              return new Promise<Record<string, unknown>>(() => {});
            },
          },
        ],
      );

      const registry = new WorkflowRegistry();
      registry.register(workflow);

      const leaseManager = new RedisExecutionLeaseManager(redisService, 30);
      const heartbeat = new WorkerHeartbeatService(redisService, 30);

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
        workerId,
      );

      worker = new ExecutionWorker(
        repository,
        leaseManager,
        heartbeat,
        registry,
        runner,
        {
          workerId,
          maxConcurrency: 1,
          pollIntervalMs: 10,
          batchSize: 5,
          heartbeatIntervalMs: 10_000,
          onError: (error) => workerErrors.push(error),
        },
      );

      await worker.start();
      workerStarted = true;

      // Wait until the worker has claimed the execution and started its step.
      await waitFor(() => stepStarted);

      expect(receivedSignal).toBeDefined();
      expect(receivedSignal?.aborted).toBe(false);

      const ownershipBeforeCancellation = await pool.query(
        `SELECT worker_id, fencing_token::text AS fencing_token
         FROM workflow_executions
         WHERE id = $1`,
        [executionId],
      );

      expect(ownershipBeforeCancellation.rows[0]).toMatchObject({
        worker_id: workerId,
        fencing_token: '1',
      });

      // Simulate an external API/client requesting cancellation.
      await expect(repository.requestCancellation(executionId))
        .resolves.toBe('REQUESTED');

      // The worker polls PostgreSQL, sees the durable request, and aborts
      // the signal passed into WorkflowRunner.
      await waitFor(() => receivedSignal?.aborted === true);

      expect(receivedSignal?.aborted).toBe(true);

      // The runner must finalize cancellation under its current ownership.
      await waitFor(async () => {
        const saved = await repository.findExecutionById(executionId);
        return saved?.status === 'CANCELLED';
      });

      const savedExecution = await repository.findExecutionById(executionId);
      const savedSteps = await repository.findStepExecutions(executionId);

      expect(savedExecution?.status).toBe('CANCELLED');
      expect(savedSteps).toHaveLength(1);
      expect(savedSteps[0].status).toBe('CANCELLED');

      expect(workerErrors).toEqual([]);

      // Runner releases its execution lease after finalization.
      await waitFor(async () => {
        return !(await redisService.exists(
          `durion:execution:${executionId}:lease`,
        ));
      });

      await worker.stop();
      workerStarted = false;
    } finally {
      if (workerStarted && worker) {
        await worker.stop();
      }

      await redisService.delete(
        `durion:execution:${executionId}:lease`,
      );

      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [executionId],
      );
    }
  });
});
