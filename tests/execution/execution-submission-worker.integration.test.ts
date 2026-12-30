import { describe, expect, it, vi } from 'vitest';

import { ExecutionSubmissionService } from '../../src/application/services/execution-submission.service.js';
import { ExecutionWorker } from '../../src/application/services/execution-worker.js';
import { WorkflowRegistry } from '../../src/application/services/workflow-registry.js';
import { WorkflowRunner } from '../../src/application/services/workflow-runner.js';
import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';

import type { ExecutionRepository, ClaimedExecution } from '../../src/application/ports/execution.repository.js';
import type { ExecutionLeaseManager } from '../../src/application/ports/execution-lease-manager.js';
import type { WorkerHeartbeat } from '../../src/application/ports/worker-heartbeat.js';
import type { Clock } from '../../src/domain/clock.js';
import type { IdGenerator } from '../../src/application/ports/id-generator.js';
import type { ExecutionLease } from '../../src/domain/execution/execution-lease.js';
import type { ExecutionOwnership } from '../../src/domain/execution/execution-ownership.js';
import type { WorkflowExecution, StepExecution } from '../../src/domain/execution/execution.types.js';

const workerId = 'integration-worker';

const clock: Clock = {
  now: () => new Date('2026-01-01T10:00:00.000Z'),
};

const idGenerator: IdGenerator = {
  generate: () => 'execution-integration-1',
};

const ownership: ExecutionOwnership = {
  workerId,
  fencingToken: '1',
};

const lease: ExecutionLease = {
  executionId: 'execution-integration-1',
  workerId,
  leaseToken: 'integration-lease',
};

function createInMemoryRepository() {
  const executions = new Map<string, WorkflowExecution>();
  const steps = new Map<string, StepExecution>();

  const repository: ExecutionRepository = {
    async findCancellationRequestedExecutions() {
      return [];
    },

    async requestCancellation() {
      return 'REQUESTED';
    },

    async finalizeCancellation() {
      return;
    },

    async reclaimExecution() {
      return null;
    },

    async createExecution(execution) {
      executions.set(execution.id, structuredClone(execution));
    },

    async findExecutionById(id) {
      const execution = executions.get(id);
      return execution ? structuredClone(execution) : null;
    },

    async findRunningExecutions() {
      return [];
    },

    async findPendingExecutions(limit) {
      return [...executions.values()]
        .filter((execution) => execution.status === 'PENDING')
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, limit)
        .map((execution) => structuredClone(execution));
    },

    async claimPendingExecution(executionId, claimedBy): Promise<ClaimedExecution | null> {
      const execution = executions.get(executionId);

      if (!execution || execution.status !== 'PENDING') {
        return null;
      }

      execution.status = 'RUNNING';
      execution.updatedAt = clock.now();

      return {
        execution: structuredClone(execution),
        ownership: {
          workerId: claimedBy,
          fencingToken: '1',
        },
      };
    },

    async claimExecution() {
      return ownership;
    },

    async createStepExecution(step) {
      steps.set(step.id, structuredClone(step));
    },

    async markStepRunning(executionId, stepId) {
      const step = [...steps.values()].find(
        (candidate) =>
          candidate.executionId === executionId &&
          candidate.stepId === stepId,
      );

      if (!step) throw new Error(`Step not found: ${stepId}`);

      steps.set(step.id, {
        ...step,
        status: 'RUNNING',
        startedAt: clock.now(),
      });
    },

    async completeStep(step, nextStep, updatedContext) {
      steps.set(step.id, structuredClone(step));

      const execution = executions.get(step.executionId);
      if (!execution) throw new Error('Execution not found');

      execution.currentStep = nextStep;
      execution.context = structuredClone(updatedContext);
      execution.updatedAt = clock.now();
    },

    async completeExecution(executionId) {
      const execution = executions.get(executionId);
      if (!execution) throw new Error('Execution not found');

      execution.status = 'COMPLETED';
      execution.updatedAt = clock.now();
    },

    async cancelExecution(executionId) {
      const execution = executions.get(executionId);
      if (!execution) throw new Error('Execution not found');

      execution.status = 'CANCELLED';
    },

    async recoverRunningStep() {
      return 1;
    },
    async recordStepRetry() {
      return 1;
    },

    async failStep() {},

    async findStepExecutions(executionId) {
      return [...steps.values()]
        .filter((step) => step.executionId === executionId)
        .map((step) => structuredClone(step));
    },
  };

  return { repository, executions, steps };
}

async function waitFor(
  condition: () => boolean,
  timeoutMs = 2_000,
): Promise<void> {
  const startedAt = Date.now();

  while (!condition()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('Timed out waiting for workflow execution');
    }

    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('Execution submission and worker integration', () => {
  it('submits, discovers, executes and completes a workflow', async () => {
    const { repository, executions, steps } = createInMemoryRepository();

    const registry = new WorkflowRegistry();

    const workflow = new WorkflowDefinition(
      'integration-workflow',
      'Integration Workflow',
      [
        {
          id: 'process-user',
          name: 'Process User',
          async execute(context: Record<string, unknown>) {
            return {
              ...context,
              processed: true,
            };
          },
        },
      ],
    );

    registry.register(workflow);

    const leaseManager: ExecutionLeaseManager = {
      renewalIntervalMs: 10_000,
      async acquire() {
        return lease;
      },
      async renew() {
        return true;
      },
      async release() {
        return true;
      },
    };

    const heartbeat: WorkerHeartbeat = {
      async heartbeat() {},
      async unregister() {
        return true;
      },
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

    const submissionService = new ExecutionSubmissionService(
      repository,
      registry,
      clock,
      idGenerator,
    );

    const worker = new ExecutionWorker(
      repository,
      leaseManager,
      heartbeat,
      registry,
      runner,
      {
        workerId,
        pollIntervalMs: 5,
        batchSize: 5,
        heartbeatIntervalMs: 10_000,
        maxConcurrency: 1,
        onError: vi.fn(),
      },
    );

    const executionId = await submissionService.submit(
      workflow.id,
      { userId: 'user-123' },
    );

    // Submission only persists a PENDING execution.
    expect(executions.get(executionId)).toMatchObject({
      id: executionId,
      workflowId: workflow.id,
      status: 'PENDING',
      currentStep: 0,
      context: { userId: 'user-123' },
    });

    await worker.start();

    try {
      await waitFor(
        () => executions.get(executionId)?.status === 'COMPLETED',
      );

      const completedExecution = executions.get(executionId);

      expect(completedExecution).toMatchObject({
        id: executionId,
        workflowId: workflow.id,
        status: 'COMPLETED',
        currentStep: 1,
        context: {
          userId: 'user-123',
          processed: true,
        },
      });

      const persistedSteps = [...steps.values()];

      expect(persistedSteps).toHaveLength(1);
      expect(persistedSteps[0]).toMatchObject({
        executionId,
        stepId: 'process-user',
        status: 'COMPLETED',
        output: {
          userId: 'user-123',
          processed: true,
        },
      });
    } finally {
      await worker.stop();
    }
  });
});
