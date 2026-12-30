import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';
import { createLogger } from '../../src/infrastructure/logging/logger.js';
import { pool } from '../../src/infrastructure/persistence/database.js';
import { PostgresExecutionRepository } from '../../src/infrastructure/persistence/postgres-execution.repository.js';
import { redisClient } from '../../src/infrastructure/redis/redis-client.js';
import { redisService } from '../../src/infrastructure/redis/redis-service.js';
import { startServer, type ServerHandle } from '../../src/server.js';

async function waitFor(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const startedAt = Date.now();

  while (!(await condition())) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }

    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

describe('HTTP API + Worker + PostgreSQL + Redis end-to-end integration', () => {
  const repository = new PostgresExecutionRepository(pool);
  const workerId = `http-integration-worker-${randomUUID()}`;
  const completionWorkflowId = `http-e2e-complete-${randomUUID()}`;
  const cancellationWorkflowId = `http-e2e-cancel-${randomUUID()}`;

  let stepStarted = false;
  let receivedSignal: AbortSignal | undefined;

  let server: ServerHandle;
  let baseUrl: string;

  beforeAll(async () => {
    const completionWorkflow = new WorkflowDefinition(
      completionWorkflowId,
      'HTTP End-to-End Completion Workflow',
      [
        {
          id: 'step-1',
          name: 'Process Payload',
          async execute(context: Record<string, unknown>) {
            return {
              ...context,
              stepOneProcessed: true,
            };
          },
        },
        {
          id: 'step-2',
          name: 'Finalize Payload',
          dependsOn: ['step-1'],
          async execute(context: Record<string, unknown>) {
            return {
              ...context,
              finalized: true,
            };
          },
        },
      ],
    );

    const cancellationWorkflow = new WorkflowDefinition(
      cancellationWorkflowId,
      'HTTP End-to-End Cancellation Workflow',
      [
        {
          id: 'blocked-step',
          name: 'Wait for cancellation signal',
          async execute(context: Record<string, unknown>, signal?: AbortSignal) {
            stepStarted = true;
            receivedSignal = signal;

            return new Promise<Record<string, unknown>>(() => {});
          },
        },
      ],
    );

    server = await startServer({
      config: {
        port: 0,
        host: '127.0.0.1',
        workerId,
        maxConcurrency: 2,
        pollIntervalMs: 10,
        batchSize: 5,
        heartbeatIntervalMs: 10_000,
      },
      logger: createLogger({ enabled: false }),
      workflows: [completionWorkflow, cancellationWorkflow],
      registerSignalHandlers: false,
    });

    baseUrl = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    await server.shutdown();
    expect(redisClient.isOpen).toBe(false);
    expect(server.httpServer.listening).toBe(false);
  });

  it('registers the worker heartbeat in Redis while running', async () => {
    expect(
      await redisService.exists(`durion:worker:${workerId}:heartbeat`),
    ).toBe(true);
  });

  it('submits an execution over HTTP, processes it asynchronously, and exposes the final state', async () => {
    let executionId: string | undefined;

    try {
      const submitResponse = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: completionWorkflowId,
          context: { orderId: 'order-42' },
        }),
      });

      expect(submitResponse.status).toBe(202);
      const submitBody = (await submitResponse.json()) as {
        executionId: string;
        status: string;
      };

      expect(submitBody.status).toBe('PENDING');
      expect(submitBody.executionId).toBeTruthy();
      executionId = submitBody.executionId;

      await waitFor(async () => {
        const persisted = await repository.findExecutionById(executionId!);
        return persisted?.status === 'COMPLETED';
      });

      const persistedExecution = await repository.findExecutionById(executionId);
      expect(persistedExecution).toMatchObject({
        id: executionId,
        workflowId: completionWorkflowId,
        status: 'COMPLETED',
        currentStep: 2,
        context: {
          orderId: 'order-42',
          stepOneProcessed: true,
          finalized: true,
        },
      });

      const statusResponse = await fetch(`${baseUrl}/executions/${executionId}`);
      expect(statusResponse.status).toBe(200);

      const statusBody = (await statusResponse.json()) as Record<string, unknown>;
      expect(statusBody).toMatchObject({
        executionId,
        workflowId: completionWorkflowId,
        status: 'COMPLETED',
        currentStep: 2,
        context: {
          orderId: 'order-42',
          stepOneProcessed: true,
          finalized: true,
        },
      });
      expect(typeof statusBody.createdAt).toBe('string');
      expect(typeof statusBody.updatedAt).toBe('string');
      expect(statusBody.workerId).toBeUndefined();
      expect(statusBody.fencingToken).toBeUndefined();
    } finally {
      if (executionId) {
        await redisService.delete(`durion:execution:${executionId}:lease`);
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [
          executionId,
        ]);
      }
    }
  });

  it('accepts a cancellation request over HTTP, finalizes cancellation in the worker, and cleans up the lease', async () => {
    let executionId: string | undefined;

    try {
      const submitResponse = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: cancellationWorkflowId,
          context: { jobId: 'job-99' },
        }),
      });

      expect(submitResponse.status).toBe(202);
      const submitBody = (await submitResponse.json()) as {
        executionId: string;
        status: string;
      };
      executionId = submitBody.executionId;

      await waitFor(() => stepStarted);

      expect(receivedSignal).toBeDefined();
      expect(receivedSignal?.aborted).toBe(false);
      expect(
        await redisService.exists(`durion:execution:${executionId}:lease`),
      ).toBe(true);

      const cancelResponse = await fetch(
        `${baseUrl}/executions/${executionId}/cancel`,
        { method: 'POST' },
      );

      expect(cancelResponse.status).toBe(202);
      const cancelBody = (await cancelResponse.json()) as Record<string, unknown>;
      expect(cancelBody).toEqual({
        executionId,
        result: 'REQUESTED',
        message: 'Cancellation request accepted',
      });
      expect(cancelBody.status).toBeUndefined();

      await waitFor(() => receivedSignal?.aborted === true);

      await waitFor(async () => {
        const saved = await repository.findExecutionById(executionId!);
        return saved?.status === 'CANCELLED';
      });

      await waitFor(async () => {
        return !(await redisService.exists(
          `durion:execution:${executionId}:lease`,
        ));
      });

      const statusResponse = await fetch(`${baseUrl}/executions/${executionId}`);
      expect(statusResponse.status).toBe(200);
      expect(await statusResponse.json()).toMatchObject({
        executionId,
        workflowId: cancellationWorkflowId,
        status: 'CANCELLED',
      });

      const secondCancelResponse = await fetch(
        `${baseUrl}/executions/${executionId}/cancel`,
        { method: 'POST' },
      );
      expect(secondCancelResponse.status).toBe(200);
      expect(await secondCancelResponse.json()).toEqual({
        executionId,
        result: 'ALREADY_CANCELLED',
        status: 'CANCELLED',
        message: 'Execution is already cancelled',
      });
    } finally {
      if (executionId) {
        await redisService.delete(`durion:execution:${executionId}:lease`);
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [
          executionId,
        ]);
      }
    }
  });
});
