import { describe, expect, it, vi } from 'vitest';

import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';
import type { WorkflowStep } from '../../src/domain/workflow/workflow.types.js';

import { WorkflowRunner } from '../../src/application/services/workflow-runner.js';
import { StepExecutor } from '../../src/application/services/step-executor.js';
import type { WorkflowScheduler } from '../../src/application/services/workflow-scheduler.js';
import { RetryableError } from '../../src/domain/execution/retry/retryable-error.js';

import type { ExecutionRepository } from '../../src/application/ports/execution.repository.js';
import type { Clock } from '../../src/domain/clock.js';
import type { IdGenerator } from '../../src/application/ports/id-generator.js';
import type { ExecutionLeaseManager } from '../../src/application/ports/execution-lease-manager.js';
import type { ExecutionLease } from '../../src/domain/execution/execution-lease.js';
import type { ExecutionOwnership } from '../../src/domain/execution/execution-ownership.js';
import { ExecutionLeaseLostError } from '../../src/domain/execution/execution-lease-lost-error.js';

let generatedId = 0;

const fakeIdGenerator: IdGenerator = {
  generate: () => `test-id-${++generatedId}`,
};

const fakeClock: Clock = {
  now: () => new Date('2026-01-01T10:00:00Z'),
};

interface UserContext extends Record<string, unknown> {
  name: string;
  email: string;
  isValid?: boolean;
  userId?: string;
}

const fakeLeaseManager: ExecutionLeaseManager = {
  renewalIntervalMs: 10_000,
  async acquire(executionId, workerId): Promise<ExecutionLease> {
    return {
      executionId,
      workerId,
      leaseToken: `lease-${executionId}`,
    };
  },
  async renew() {
    return true;
  },
  async release() {
    return true;
  },
};

function createWorkflowRunner(
  repository: ExecutionRepository,
  clock: Clock = fakeClock,
  idGenerator: IdGenerator = fakeIdGenerator,
  scheduler?: WorkflowScheduler,
  stepExecutor?: StepExecutor,
  leaseManager: ExecutionLeaseManager = fakeLeaseManager,
) {
  return new WorkflowRunner(
    repository,
    clock,
    idGenerator,
    leaseManager,
    scheduler,
    stepExecutor,
    `test-worker-${process.pid}`,
  );
}

function createMockRepository(): ExecutionRepository {
  return {
    async claimPendingExecution() {
      return null;
    },
    async claimExecution(_executionId, workerId) {
      return {
        workerId,
        fencingToken: '1',
      };
    },
    async reclaimExecution() {
      return null;
    },

    async createExecution() {},
    async findExecutionById() {
      return null;
    },
    async findPendingExecutions() {
      return [];
    },
    async createStepExecution() {},
    async markStepRunning() {},
    async completeStep() {},
    async completeExecution() {},
    async cancelExecution() {},
    async recoverRunningStep() {
      return 1;
    },
    async recordStepRetry() {
      return 1;
    },
    async failStep() {},
    async findStepExecutions() {
      return [];
    },
  };
}

describe('WorkflowRunner', () => {
  it('should delegate step execution to the injected StepExecutor', async () => {
    const stepExecutor = new StepExecutor();
    const executeSpy = vi.spyOn(stepExecutor, 'execute');

    const steps: WorkflowStep<UserContext>[] = [
      {
        id: 'create-user',
        name: 'Create User',
        async execute(context) {
          return {
            ...context,
            userId: 'user-123',
          };
        },
      },
    ];

    const workflow = new WorkflowDefinition<UserContext>(
      'user-registration',
      'User Registration',
      steps,
    );

    const runner = createWorkflowRunner(
      createMockRepository(),
      fakeClock,
      fakeIdGenerator,
      undefined,
      stepExecutor,
    );

    const result = await runner.execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(executeSpy).toHaveBeenCalledWith(
      steps[0],
      expect.objectContaining({
        name: 'Aryan',
        email: 'aryan@example.com',
      }),
      expect.any(AbortSignal),
    );

    expect(result.status).toBe('COMPLETED');
    expect(result.context.userId).toBe('user-123');
  });

  it('should execute all steps successfully', async () => {
    const steps: WorkflowStep<UserContext>[] = [
      {
        id: 'validate-user',
        name: 'Validate User',

        async execute(context) {
          return {
            ...context,
            isValid: true,
          };
        },
      },

      {
        id: 'create-user',
        name: 'Create User',

        async execute(context) {
          return {
            ...context,
            userId: 'user-123',
          };
        },
      },
    ];

    const workflow = new WorkflowDefinition<UserContext>(
      'user-registration',
      'User Registration',
      steps,
    );

    const runner = createWorkflowRunner(createMockRepository(), fakeClock, fakeIdGenerator);

    const result = await runner.execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');
    expect(result.context.isValid).toBe(true);
    expect(result.context.userId).toBe('user-123');
  });

  it('should stop execution when a step fails', async () => {
    const executedSteps: string[] = [];

    const steps: WorkflowStep<UserContext>[] = [
      {
        id: 'validate-user',
        name: 'Validate User',

        async execute(context) {
          executedSteps.push('validate-user');

          return {
            ...context,
            isValid: true,
          };
        },
      },

      {
        id: 'create-user',
        name: 'Create User',

        async execute() {
          executedSteps.push('create-user');

          throw new Error('Database connection failed');
        },
      },

      {
        id: 'send-email',
        name: 'Send Welcome Email',

        async execute(context) {
          executedSteps.push('send-email');

          return context;
        },
      },
    ];

    const workflow = new WorkflowDefinition<UserContext>(
      'user-registration',
      'User Registration',
      steps,
    );

    const runner = createWorkflowRunner(createMockRepository(), fakeClock, fakeIdGenerator);

    const result = await runner.execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');

    if (result.status === 'FAILED') {
      expect(result.failedStepId).toBe('create-user');
    }
    
    expect(result.context.isValid).toBe(true);
    expect(result.context.userId).toBeUndefined();

    expect(executedSteps).toEqual([
      'validate-user',
      'create-user',
    ]);
  });

  it('should propagate persistence errors without marking the step as failed', async () => {
  const repository = createMockRepository();

  let failStepCalled = false;

  repository.completeStep = async () => {
    throw new Error('PostgreSQL connection lost');
  };

  repository.failStep = async () => {
    failStepCalled = true;
  };

  const steps: WorkflowStep<UserContext>[] = [
    {
      id: 'create-user',
      name: 'Create User',

      async execute(context) {
        return {
          ...context,
          userId: 'user-123',
        };
      },
    },
  ];

  const workflow = new WorkflowDefinition<UserContext>(
    'user-registration',
    'User Registration',
    steps,
  );

  const runner = createWorkflowRunner(repository, fakeClock, fakeIdGenerator);

  await expect(
    runner.execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    }),
  ).rejects.toThrow('PostgreSQL connection lost');

  expect(failStepCalled).toBe(false);
  });

  it('should not advance the workflow after checkpoint persistence fails', async () => {
    const repository = createMockRepository();

    let completeExecutionCalled = false;
    let secondStepExecuted = false;

    repository.completeStep = async () => {
      throw new Error('Checkpoint transaction failed');
    };

    repository.completeExecution = async () => {
      completeExecutionCalled = true;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'checkpoint-failure-workflow',
      'Checkpoint Failure Workflow',
      [
        {
          id: 'first-step',
          name: 'First Step',
          async execute(context) {
            return {
              ...context,
              userId: 'user-123',
            };
          },
        },
        {
          id: 'second-step',
          name: 'Second Step',
          async execute(context) {
            secondStepExecuted = true;
            return context;
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    );

    await expect(
      runner.execute(workflow, {
        name: 'Aryan',
        email: 'aryan@example.com',
      }),
    ).rejects.toThrow('Checkpoint transaction failed');

    expect(secondStepExecuted).toBe(false);
    expect(completeExecutionCalled).toBe(false);
  });

  it('should cancel execution while a step is running', async () => {
    const controller = new AbortController();
    const repository = createMockRepository();

    let cancelExecutionCalled = false;
    repository.cancelExecution = async () => {
      cancelExecutionCalled = true;
    };

    let notifyStepStarted!: () => void;

    const stepStarted = new Promise<void>((resolve) => {
      notifyStepStarted = resolve;
    });

    const workflow = new WorkflowDefinition<UserContext>(
      'cancellable-workflow',
      'Cancellable Workflow',
      [
        {
          id: 'long-running-step',
          name: 'Long Running Step',

          async execute(_context, signal) {
            notifyStepStarted();

            return new Promise<UserContext>((_resolve, reject) => {
              signal?.addEventListener(
                'abort',
                () => reject(signal.reason),
                { once: true },
              );
            });
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    );

    const executionPromise = runner.execute(
      workflow,
      {
        name: 'Aryan',
        email: 'aryan@example.com',
      },
      { signal: controller.signal },
    );

    await stepStarted;
    controller.abort();

    const result = await executionPromise;

    expect(result.status).toBe('CANCELLED');
    expect(cancelExecutionCalled).toBe(true);
  });

  it('should not start subsequent steps after cancellation', async () => {
    const controller = new AbortController();
    const repository = createMockRepository();

    let cancelExecutionCalled = false;
    let secondStepExecuted = false;

    repository.cancelExecution = async () => {
      cancelExecutionCalled = true;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'cancellable-workflow',
      'Cancellable Workflow',
      [
        {
          id: 'first-step',
          name: 'First Step',

          async execute(context) {
            controller.abort();
            return context;
          },
        },
        {
          id: 'second-step',
          name: 'Second Step',

          async execute(context) {
            secondStepExecuted = true;
            return context;
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    );

    const result = await runner.execute(
      workflow,
      {
        name: 'Aryan',
        email: 'aryan@example.com',
      },
      { signal: controller.signal },
    );

    expect(result.status).toBe('CANCELLED');
    expect(secondStepExecuted).toBe(false);
    expect(cancelExecutionCalled).toBe(true);
  });

  it('should persist cancellation when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    const repository = createMockRepository();

    let createExecutionCalled = false;
    let cancelExecutionCalled = false;
    let stepExecuted = false;

    repository.createExecution = async () => {
      createExecutionCalled = true;
    };

    repository.cancelExecution = async () => {
      cancelExecutionCalled = true;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'pre-cancelled-workflow',
      'Pre-cancelled Workflow',
      [
        {
          id: 'first-step',
          name: 'First Step',

          async execute(context) {
            stepExecuted = true;
            return context;
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    );

    const result = await runner.execute(
      workflow,
      {
        name: 'Aryan',
        email: 'aryan@example.com',
      },
      { signal: controller.signal },
    );

    expect(result.status).toBe('CANCELLED');
    expect(createExecutionCalled).toBe(true);
    expect(cancelExecutionCalled).toBe(true);
    expect(stepExecuted).toBe(false);
  });

  it('should preserve completion when cancellation arrives during final persistence', async () => {
    const controller = new AbortController();
    const repository = createMockRepository();

    let cancelExecutionCalled = false;

    repository.cancelExecution = async () => {
      cancelExecutionCalled = true;
    };

    let notifyCompletionStarted!: () => void;
    let allowCompletion!: () => void;

    const completionStarted = new Promise<void>((resolve) => {
      notifyCompletionStarted = resolve;
    });

    const completionGate = new Promise<void>((resolve) => {
      allowCompletion = resolve;
    });

    repository.completeExecution = async () => {
      notifyCompletionStarted();
      await completionGate;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'completion-race-workflow',
      'Completion Race Workflow',
      [
        {
          id: 'final-step',
          name: 'Final Step',

          async execute(context) {
            return context;
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    );

    const executionPromise = runner.execute(
      workflow,
      {
        name: 'Aryan',
        email: 'aryan@example.com',
      },
      { signal: controller.signal },
    );

    await completionStarted;

    controller.abort();
    allowCompletion();

    const result = await executionPromise;

    expect(result.status).toBe('COMPLETED');
    expect(cancelExecutionCalled).toBe(false);
  });

  it('should isolate initial context from external mutations', async () => {
    interface NestedContext extends Record<string, unknown> {
      user: { name: string };
    }

    let notifyStepStarted!: () => void;
    let allowStepToContinue!: () => void;

    const stepStarted = new Promise<void>((resolve) => {
      notifyStepStarted = resolve;
    });

    const stepGate = new Promise<void>((resolve) => {
      allowStepToContinue = resolve;
    });

    const workflow = new WorkflowDefinition<NestedContext>(
      'context-isolation',
      'Context Isolation',
      [{
        id: 'read-user',
        name: 'Read User',
        async execute(context) {
          notifyStepStarted();
          await stepGate;
          return context;
        },
      }],
    );

    const runner = createWorkflowRunner(
      createMockRepository(),
      fakeClock,
      fakeIdGenerator,
    );

    const initialContext: NestedContext = {
      user: { name: 'Aryan' },
    };

    const executionPromise = runner.execute(workflow, initialContext);

    await stepStarted;
    initialContext.user.name = 'Modified';
    allowStepToContinue();

    const result = await executionPromise;

    expect(result.status).toBe('COMPLETED');
    expect(result.context.user.name).toBe('Aryan');
  });

  it('should prevent failed step mutations from leaking into committed context', async () => {
    interface NestedContext extends Record<string, unknown> {
      user: { name: string };
    }

    const workflow = new WorkflowDefinition<NestedContext>(
      'failed-mutation-workflow',
      'Failed Mutation Workflow',
      [{
        id: 'mutate-user',
        name: 'Mutate User',
        async execute(context) {
          context.user.name = 'Modified';
          throw new Error('Step failed');
        },
      }],
    );

    const runner = createWorkflowRunner(
      createMockRepository(),
      fakeClock,
      fakeIdGenerator,
    );

    const result = await runner.execute(workflow, {
      user: { name: 'Aryan' },
    });

    expect(result.status).toBe('FAILED');
    expect(result.context.user.name).toBe('Aryan');
  });

  it('should isolate context across concurrent workflow executions', async () => {
    interface NestedContext extends Record<string, unknown> {
      user: { visits: number };
    }

    const workflow = new WorkflowDefinition<NestedContext>(
      'concurrent-context-workflow',
      'Concurrent Context Workflow',
      [{
        id: 'increment-visits',
        name: 'Increment Visits',
        async execute(context) {
          context.user.visits += 1;
          return context;
        },
      }],
    );

    const runner = createWorkflowRunner(
      createMockRepository(),
      fakeClock,
      fakeIdGenerator,
    );

    const initialContext: NestedContext = {
      user: { visits: 0 },
    };

    const [firstResult, secondResult] = await Promise.all([
      runner.execute(workflow, initialContext),
      runner.execute(workflow, initialContext),
    ]);

    expect(firstResult.status).toBe('COMPLETED');
    expect(secondResult.status).toBe('COMPLETED');
    expect(firstResult.context.user.visits).toBe(1);
    expect(secondResult.context.user.visits).toBe(1);
    expect(initialContext.user.visits).toBe(0);
  });

  it('should execute dependencies even when they appear later in the definition', async () => {
    const executedSteps: string[] = [];

    const workflow = new WorkflowDefinition<UserContext>(
      'out-of-order-dependencies',
      'Out of Order Dependencies',
      [
        {
          id: 'create-user',
          name: 'Create User',
          dependsOn: ['validate-user'],
          async execute(context) {
            executedSteps.push('create-user');
            return { ...context, userId: 'user-123' };
          },
        },
        {
          id: 'validate-user',
          name: 'Validate User',
          dependsOn: [],
          async execute(context) {
            executedSteps.push('validate-user');
            return { ...context, isValid: true };
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      createMockRepository(),
      fakeClock,
      fakeIdGenerator,
    );

    const result = await runner.execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');
    expect(executedSteps).toEqual([
      'validate-user',
      'create-user',
    ]);
    expect(result.context.isValid).toBe(true);
    expect(result.context.userId).toBe('user-123');
  });

  it('should execute independent root steps with cumulative context', async () => {
    const executedSteps: string[] = [];
    let secondRootInput: UserContext | undefined;

    const workflow = new WorkflowDefinition<UserContext>(
      'independent-roots',
      'Independent Root Steps',
      [
        {
          id: 'first',
          name: 'First',
          dependsOn: [],
          async execute(context) {
            executedSteps.push('first');
            return { ...context, isValid: true };
          },
        },
        {
          id: 'second',
          name: 'Second',
          dependsOn: [],
          async execute(context) {
            executedSteps.push('second');
            secondRootInput = context;
            return { ...context, userId: 'user-123' };
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      createMockRepository(),
      fakeClock,
      fakeIdGenerator,
    );

    const result = await runner.execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');
    expect(executedSteps).toEqual(['first', 'second']);
    expect(secondRootInput?.isValid).toBe(true);
    expect(result.context.isValid).toBe(true);
    expect(result.context.userId).toBe('user-123');
  });

  it('should not execute dependent steps after a dependency fails', async () => {
    let dependentStepExecuted = false;

    const workflow = new WorkflowDefinition<UserContext>(
      'failed-dependency',
      'Failed Dependency',
      [
        {
          id: 'validate',
          name: 'Validate',
          dependsOn: [],
          async execute() {
            throw new Error('Validation failed');
          },
        },
        {
          id: 'create',
          name: 'Create',
          dependsOn: ['validate'],
          async execute(context) {
            dependentStepExecuted = true;
            return context;
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      createMockRepository(),
      fakeClock,
      fakeIdGenerator,
    );

    const result = await runner.execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');

    if (result.status === 'FAILED') {
      expect(result.failedStepId).toBe('validate');
    }

    expect(dependentStepExecuted).toBe(false);
  });

  it('should persist checkpoints in dependency execution order', async () => {
    const repository = createMockRepository();

    const checkpoints: Array<{
      stepId: string;
      nextStep: number;
      context: Record<string, unknown>;
    }> = [];

    repository.completeStep = async (
      step,
      nextStep,
      updatedContext,
    ) => {
      checkpoints.push({
        stepId: step.stepId,
        nextStep,
        context: updatedContext,
      });
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'checkpoint-dag',
      'Checkpoint DAG',
      [
        {
          id: 'create-user',
          name: 'Create User',
          dependsOn: ['validate-user'],
          async execute(context) {
            return {
              ...context,
              userId: 'user-123',
            };
          },
        },
        {
          id: 'validate-user',
          name: 'Validate User',
          dependsOn: [],
          async execute(context) {
            return {
              ...context,
              isValid: true,
            };
          },
        },
        {
          id: 'send-email',
          name: 'Send Email',
          dependsOn: ['create-user'],
          async execute(context) {
            return {
              ...context,
              emailSent: true,
            };
          },
        },
      ],
    );

    const runner = createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    );

    const result = await runner.execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');

    expect(
      checkpoints.map((checkpoint) => ({
        stepId: checkpoint.stepId,
        nextStep: checkpoint.nextStep,
      })),
    ).toEqual([
      { stepId: 'validate-user', nextStep: 1 },
      { stepId: 'create-user', nextStep: 2 },
      { stepId: 'send-email', nextStep: 3 },
    ]);

    expect(checkpoints[0].context.isValid).toBe(true);
    expect(checkpoints[1].context.userId).toBe('user-123');
    expect(checkpoints[2].context.emailSent).toBe(true);

    expect(result.context).toEqual({
      name: 'Aryan',
      email: 'aryan@example.com',
      isValid: true,
      userId: 'user-123',
      emailSent: true,
    });
  });


  it('should retry a RetryableError and complete successfully', async () => {
    const repository = createMockRepository();
    let persistedRetryCount = 0;
    const recordedErrors: string[] = [];
    let attempts = 0;

    repository.recordStepRetry = async (_executionId, _stepId, error) => {
      recordedErrors.push(error);
      return ++persistedRetryCount;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'retry-success',
      'Retry Success',
      [{
        id: 'retry-step',
        name: 'Retry Step',
        retry: {
          maxRetries: 2,
          initialDelayMs: 0,
          maxDelayMs: 0,
        },
        async execute(context) {
          attempts++;

          if (attempts === 1) {
            throw new RetryableError('Temporary failure');
          }

          return { ...context, userId: 'user-123' };
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository, fakeClock, fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');
    expect(result.context.userId).toBe('user-123');
    expect(attempts).toBe(2);
    expect(persistedRetryCount).toBe(1);
    expect(recordedErrors).toEqual(['Temporary failure']);
  });

  it('should not retry ordinary errors even when a retry policy exists', async () => {
    const repository = createMockRepository();
    let attempts = 0;
    let retryRecords = 0;

    repository.recordStepRetry = async () => {
      retryRecords++;
      return 1;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'ordinary-error',
      'Ordinary Error',
      [{
        id: 'ordinary-step',
        name: 'Ordinary Step',
        retry: {
          maxRetries: 3,
          initialDelayMs: 0,
          maxDelayMs: 0,
        },
        async execute() {
          attempts++;
          throw new Error('Permanent failure');
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository, fakeClock, fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');
    expect(attempts).toBe(1);
    expect(retryRecords).toBe(0);
  });

  it('should fail after exhausting the configured retries', async () => {
    const repository = createMockRepository();
    let attempts = 0;
    let persistedRetryCount = 0;
    let finalError = '';

    repository.recordStepRetry = async () => ++persistedRetryCount;
    repository.failStep = async (_executionId, _stepId, error) => {
      finalError = error;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'retry-exhaustion',
      'Retry Exhaustion',
      [{
        id: 'exhausted-step',
        name: 'Exhausted Step',
        retry: {
          maxRetries: 2,
          initialDelayMs: 0,
          maxDelayMs: 0,
        },
        async execute() {
          attempts++;
          throw new RetryableError(`Temporary failure ${attempts}`);
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository, fakeClock, fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');
    expect(attempts).toBe(3);
    expect(persistedRetryCount).toBe(2);
    expect(finalError).toBe('Temporary failure 3');
  });

  it('should cancel during retry backoff without starting another attempt', async () => {
    const controller = new AbortController();
    const repository = createMockRepository();

    let attempts = 0;
    let notifyRetryRecorded!: () => void;

    const retryRecorded = new Promise<void>((resolve) => {
      notifyRetryRecorded = resolve;
    });

    repository.recordStepRetry = async () => {
      notifyRetryRecorded();
      return 1;
    };

    let cancelExecutionCalled = false;
    repository.cancelExecution = async () => {
      cancelExecutionCalled = true;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'cancel-during-backoff',
      'Cancel During Backoff',
      [{
        id: 'backoff-step',
        name: 'Backoff Step',
        retry: {
          maxRetries: 3,
          initialDelayMs: 60_000,
          maxDelayMs: 60_000,
        },
        async execute() {
          attempts++;
          throw new RetryableError('Temporary failure');
        },
      }],
    );

    const executionPromise = createWorkflowRunner(
      repository, fakeClock, fakeIdGenerator,
    ).execute(
      workflow,
      {
        name: 'Aryan',
        email: 'aryan@example.com',
      },
      { signal: controller.signal },
    );

    await retryRecorded;
    controller.abort();

    const result = await executionPromise;

    expect(result.status).toBe('CANCELLED');
    expect(attempts).toBe(1);
    expect(cancelExecutionCalled).toBe(true);
  });

  it('should propagate retry persistence errors without failing the step', async () => {
    const repository = createMockRepository();
    let failStepCalled = false;
    let attempts = 0;

    repository.recordStepRetry = async () => {
      throw new Error('Retry persistence failed');
    };

    repository.failStep = async () => {
      failStepCalled = true;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'retry-persistence-failure',
      'Retry Persistence Failure',
      [{
        id: 'persistence-step',
        name: 'Persistence Step',
        retry: {
          maxRetries: 2,
          initialDelayMs: 0,
          maxDelayMs: 0,
        },
        async execute() {
          attempts++;
          throw new RetryableError('Temporary failure');
        },
      }],
    );

    const runner = createWorkflowRunner(
      repository, fakeClock, fakeIdGenerator,
    );

    await expect(
      runner.execute(workflow, {
        name: 'Aryan',
        email: 'aryan@example.com',
      }),
    ).rejects.toThrow('Retry persistence failed');

    expect(attempts).toBe(1);
    expect(failStepCalled).toBe(false);
  });


  it('should not retry RetryableError when no retry policy is configured', async () => {
    const repository = createMockRepository();
    let attempts = 0;
    let retryRecords = 0;

    repository.recordStepRetry = async () => {
      retryRecords++;
      return 1;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'no-retry-policy',
      'No Retry Policy',
      [{
        id: 'no-policy-step',
        name: 'No Policy Step',
        async execute() {
          attempts++;
          throw new RetryableError('Temporary failure');
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository, fakeClock, fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');
    expect(attempts).toBe(1);
    expect(retryRecords).toBe(0);
  });

  it('should perform only the initial attempt when maxRetries is zero', async () => {
    const repository = createMockRepository();
    let attempts = 0;
    let retryRecords = 0;

    repository.recordStepRetry = async () => {
      retryRecords++;
      return 1;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'zero-retries',
      'Zero Retries',
      [{
        id: 'zero-retry-step',
        name: 'Zero Retry Step',
        retry: {
          maxRetries: 0,
          initialDelayMs: 0,
          maxDelayMs: 0,
        },
        async execute() {
          attempts++;
          throw new RetryableError('Temporary failure');
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository, fakeClock, fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');
    expect(attempts).toBe(1);
    expect(retryRecords).toBe(0);
  });

  it('should preserve the retry count after eventual success', async () => {
    const repository = createMockRepository();
    let attempts = 0;
    let persistedRetryCount = 0;
    let completedSnapshot: Parameters<ExecutionRepository['completeStep']>[0] | undefined;

    repository.recordStepRetry = async () => ++persistedRetryCount;

    repository.completeStep = async (snapshot) => {
      completedSnapshot = snapshot;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'multiple-retries-success',
      'Multiple Retries Success',
      [{
        id: 'multiple-retry-step',
        name: 'Multiple Retry Step',
        retry: {
          maxRetries: 3,
          initialDelayMs: 0,
          maxDelayMs: 0,
        },
        async execute(context) {
          attempts++;

          if (attempts <= 2) {
            throw new RetryableError(`Temporary failure ${attempts}`);
          }

          return { ...context, userId: 'user-123' };
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository, fakeClock, fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');
    expect(attempts).toBe(3);
    expect(persistedRetryCount).toBe(2);
    expect(completedSnapshot?.retryCount).toBe(2);

    if (completedSnapshot?.status === 'COMPLETED') {
      expect('error' in completedSnapshot).toBe(false);
    }
  });


  it('should fail a workflow when a step exceeds its timeout', async () => {
    const repository = createMockRepository();
    let persistedError = '';

    repository.failStep = async (_executionId, _stepId, error) => {
      persistedError = error;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'timeout-failure',
      'Timeout Failure',
      [{
        id: 'slow-step',
        name: 'Slow Step',
        timeoutMs: 20,
        async execute() {
          return new Promise<UserContext>(() => {});
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');

    if (result.status === 'FAILED') {
      expect(result.failedStepId).toBe('slow-step');
      expect(result.error).toMatchObject({
        name: 'StepTimeoutError',
        stepId: 'slow-step',
        timeoutMs: 20,
      });
    }

    expect(persistedError).toContain('exceeded its timeout');
  });

  it('should not retry a timed-out step even when a retry policy exists', async () => {
    const repository = createMockRepository();
    let attempts = 0;
    let retryRecords = 0;

    repository.recordStepRetry = async () => {
      retryRecords++;
      return retryRecords;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'timeout-no-retry',
      'Timeout No Retry',
      [{
        id: 'slow-step',
        name: 'Slow Step',
        timeoutMs: 20,
        retry: {
          maxRetries: 3,
          initialDelayMs: 0,
          maxDelayMs: 0,
        },
        async execute() {
          attempts++;

          return new Promise<UserContext>(() => {});
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');
    expect(attempts).toBe(1);
    expect(retryRecords).toBe(0);
  });

  it('should cancel the workflow when cancellation occurs during a timed step', async () => {
    const controller = new AbortController();
    const repository = createMockRepository();

    let receivedSignal: AbortSignal | undefined;
    let cancelExecutionCalled = false;

    repository.cancelExecution = async () => {
      cancelExecutionCalled = true;
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'timeout-cancellation',
      'Timeout Cancellation',
      [{
        id: 'slow-step',
        name: 'Slow Step',
        timeoutMs: 60_000,
        async execute(_context, signal) {
          receivedSignal = signal;

          return new Promise<UserContext>(() => {});
        },
      }],
    );

    const executionPromise = createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    ).execute(
      workflow,
      {
        name: 'Aryan',
        email: 'aryan@example.com',
      },
      { signal: controller.signal },
    );

    await vi.waitFor(() => {
      expect(receivedSignal).toBeDefined();
    });

    controller.abort();

    const result = await executionPromise;

    expect(result.status).toBe('CANCELLED');
    expect(receivedSignal?.aborted).toBe(true);
    expect(cancelExecutionCalled).toBe(true);
  });

  it('should preserve ordinary retry behavior after introducing timeouts', async () => {
    const repository = createMockRepository();
    let attempts = 0;
    let retryRecords = 0;

    repository.recordStepRetry = async () => ++retryRecords;

    const workflow = new WorkflowDefinition<UserContext>(
      'retry-after-timeout-feature',
      'Retry After Timeout Feature',
      [{
        id: 'retry-step',
        name: 'Retry Step',
        timeoutMs: 1000,
        retry: {
          maxRetries: 2,
          initialDelayMs: 0,
          maxDelayMs: 0,
        },
        async execute(context) {
          attempts++;

          if (attempts === 1) {
            throw new RetryableError('Temporary failure');
          }

          return { ...context, userId: 'user-123' };
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');
    expect(attempts).toBe(2);
    expect(retryRecords).toBe(1);
  });


  it('should not accept a late result after a step times out', async () => {
    const repository = createMockRepository();
    let resolveOperation!: (value: UserContext) => void;

    const workflow = new WorkflowDefinition<UserContext>(
      'timeout-late-completion',
      'Timeout Late Completion',
      [{
        id: 'slow-step',
        name: 'Slow Step',
        timeoutMs: 20,
        async execute(context) {
          return new Promise<UserContext>((resolve) => {
            resolveOperation = resolve;
          });
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('FAILED');

    resolveOperation({
      name: 'Aryan',
      email: 'aryan@example.com',
      userId: 'late-result',
    });

    await Promise.resolve();

    expect(result.status).toBe('FAILED');
  });


  it('should acquire the Redis lease before claiming PostgreSQL ownership', async () => {
    const events: string[] = [];
    const repository = createMockRepository();

    repository.claimExecution = async (_id, workerId) => {
      events.push('claim');
      return { workerId, fencingToken: '1' };
    };

    const leaseManager: ExecutionLeaseManager = {
      renewalIntervalMs: 10_000,
      async acquire(executionId, workerId) {
        events.push('acquire');
        return {
          executionId,
          workerId,
          leaseToken: 'test-token',
        };
      },
      async renew() {
        return true;
      },
      async release() {
        events.push('release');
        return true;
      },
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'lease-order',
      'Lease Order',
      [{
        id: 'noop',
        name: 'No-op',
        async execute(context) {
          return context;
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
      undefined,
      undefined,
      leaseManager,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');
    expect(events).toEqual(['acquire', 'claim', 'release']);
  });

  it('should not create or claim an execution when its lease is unavailable', async () => {
    const repository = createMockRepository();
    const createExecution = vi.spyOn(repository, 'createExecution');
    const claimExecution = vi.spyOn(repository, 'claimExecution');

    const leaseManager: ExecutionLeaseManager = {
      renewalIntervalMs: 10_000,
      async acquire() {
        return null;
      },
      async renew() {
        return true;
      },
      async release() {
        return true;
      },
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'lease-unavailable',
      'Lease Unavailable',
      [{
        id: 'noop',
        name: 'No-op',
        async execute(context) {
          return context;
        },
      }],
    );

    await expect(
      createWorkflowRunner(
        repository,
        fakeClock,
        fakeIdGenerator,
        undefined,
        undefined,
        leaseManager,
      ).execute(workflow, {
        name: 'Aryan',
        email: 'aryan@example.com',
      }),
    ).rejects.toThrow('already leased');

    expect(createExecution).not.toHaveBeenCalled();
    expect(claimExecution).not.toHaveBeenCalled();
  });

  it('should release the lease after successful execution', async () => {
    const repository = createMockRepository();
    const release = vi.fn(async () => true);

    const leaseManager: ExecutionLeaseManager = {
      renewalIntervalMs: 10_000,
      async acquire(executionId, workerId) {
        return {
          executionId,
          workerId,
          leaseToken: 'test-token',
        };
      },
      async renew() {
        return true;
      },
      release,
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'lease-release',
      'Lease Release',
      [{
        id: 'noop',
        name: 'No-op',
        async execute(context) {
          return context;
        },
      }],
    );

    const result = await createWorkflowRunner(
      repository,
      fakeClock,
      fakeIdGenerator,
      undefined,
      undefined,
      leaseManager,
    ).execute(workflow, {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(result.status).toBe('COMPLETED');
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(
      expect.objectContaining({
        leaseToken: 'test-token',
      }),
    );
  });

  it('should abort execution without failing or cancelling when its lease is lost', async () => {
    const repository = createMockRepository();
    const cancelExecution = vi.spyOn(repository, 'cancelExecution');
    const failStep = vi.spyOn(repository, 'failStep');
    const release = vi.fn(async () => true);

    let receivedSignal: AbortSignal | undefined;

    const leaseManager: ExecutionLeaseManager = {
      renewalIntervalMs: 5,
      async acquire(executionId, workerId) {
        return {
          executionId,
          workerId,
          leaseToken: 'test-token',
        };
      },
      async renew() {
        return false;
      },
      release,
    };

    const workflow = new WorkflowDefinition<UserContext>(
      'lease-loss',
      'Lease Loss',
      [{
        id: 'long-running-step',
        name: 'Long Running Step',
        async execute(context, signal) {
          receivedSignal = signal;

          return new Promise<UserContext>(() => {
            // Intentionally remains pending until the lease is lost.
          });
        },
      }],
    );

    await expect(
      createWorkflowRunner(
        repository,
        fakeClock,
        fakeIdGenerator,
        undefined,
        undefined,
        leaseManager,
      ).execute(workflow, {
        name: 'Aryan',
        email: 'aryan@example.com',
      }),
    ).rejects.toBeInstanceOf(ExecutionLeaseLostError);

    expect(receivedSignal?.aborted).toBe(true);
    expect(cancelExecution).not.toHaveBeenCalled();
    expect(failStep).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });



  describe('executeExisting', () => {
    const workerId = `test-worker-${process.pid}`;

    function createRunningSnapshot(
      workflowId: string,
      overrides: Partial<{
        id: string;
        status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
      }> = {},
    ) {
      const now = fakeClock.now();

      return {
        id: overrides.id ?? 'existing-execution-1',
        workflowId,
        status: overrides.status ?? 'RUNNING' as const,
        currentStep: 0,
        context: {
          name: 'Aryan',
          email: 'aryan@example.com',
        },
        createdAt: now,
        updatedAt: now,
      };
    }

    function createLease(executionId: string): ExecutionLease {
      return {
        executionId,
        workerId,
        leaseToken: 'existing-lease-token',
      };
    }

    const ownership: ExecutionOwnership = {
      workerId,
      fencingToken: '7',
    };

    it('should execute an already-claimed RUNNING execution without creating or claiming it again', async () => {
      const repository = createMockRepository();
      const createExecution = vi.spyOn(repository, 'createExecution');
      const claimExecution = vi.spyOn(repository, 'claimExecution');
      const acquire = vi.spyOn(fakeLeaseManager, 'acquire');

      const workflow = new WorkflowDefinition<UserContext>(
        'existing-workflow',
        'Existing Workflow',
        [{
          id: 'noop',
          name: 'No-op',
          async execute(context) {
            return {
              ...context,
              userId: 'existing-user',
            };
          },
        }],
      );

      const snapshot = createRunningSnapshot(workflow.id);
      const result = await createWorkflowRunner(
        repository,
        fakeClock,
        fakeIdGenerator,
      ).executeExisting(
        workflow,
        snapshot,
        ownership,
        createLease(snapshot.id),
      );

      expect(result).toEqual({
        executionId: snapshot.id,
        workflowId: workflow.id,
        status: 'COMPLETED',
        context: {
          name: 'Aryan',
          email: 'aryan@example.com',
          userId: 'existing-user',
        },
      });

      expect(createExecution).not.toHaveBeenCalled();
      expect(claimExecution).not.toHaveBeenCalled();
      expect(acquire).not.toHaveBeenCalled();
    });

    it('should release the supplied lease after successful execution', async () => {
      const repository = createMockRepository();
      const release = vi.fn(async () => true);

      const leaseManager: ExecutionLeaseManager = {
        renewalIntervalMs: 10_000,
        async acquire() {
          return null;
        },
        async renew() {
          return true;
        },
        release,
      };

      const workflow = new WorkflowDefinition<UserContext>(
        'existing-release',
        'Existing Release',
        [{
          id: 'noop',
          name: 'No-op',
          async execute(context) {
            return context;
          },
        }],
      );

      const snapshot = createRunningSnapshot(workflow.id);
      const lease = createLease(snapshot.id);

      const result = await createWorkflowRunner(
        repository,
        fakeClock,
        fakeIdGenerator,
        undefined,
        undefined,
        leaseManager,
      ).executeExisting(workflow, snapshot, ownership, lease);

      expect(result.status).toBe('COMPLETED');
      expect(release).toHaveBeenCalledTimes(1);
      expect(release).toHaveBeenCalledWith(lease);
    });

    it('should reject an execution that is not RUNNING and release its lease', async () => {
      const repository = createMockRepository();
      const release = vi.fn(async () => true);

      const leaseManager: ExecutionLeaseManager = {
        renewalIntervalMs: 10_000,
        async acquire() {
          return null;
        },
        async renew() {
          return true;
        },
        release,
      };

      const workflow = new WorkflowDefinition<UserContext>(
        'existing-invalid-status',
        'Existing Invalid Status',
        [
          {
            id: 'validation-step',
            name: 'Validation Step',
            async execute(context) {
              return context;
            },
          },
        ],
      );

      const snapshot = createRunningSnapshot(workflow.id, {
        status: 'PENDING',
      });

      await expect(
        createWorkflowRunner(
          repository,
          fakeClock,
          fakeIdGenerator,
          undefined,
          undefined,
          leaseManager,
        ).executeExisting(
          workflow,
          snapshot,
          ownership,
          createLease(snapshot.id),
        ),
      ).rejects.toThrow('with status PENDING');

      expect(release).toHaveBeenCalledTimes(1);
    });

    it('should reject a workflow ID mismatch and release its lease', async () => {
      const repository = createMockRepository();
      const release = vi.fn(async () => true);

      const leaseManager: ExecutionLeaseManager = {
        renewalIntervalMs: 10_000,
        async acquire() {
          return null;
        },
        async renew() {
          return true;
        },
        release,
      };

      const workflow = new WorkflowDefinition<UserContext>(
        'registered-workflow',
        'Registered Workflow',
        [
          {
            id: 'validation-step',
            name: 'Validation Step',
            async execute(context) {
              return context;
            },
          },
        ],
      );

      const snapshot = createRunningSnapshot('different-workflow');

      await expect(
        createWorkflowRunner(
          repository,
          fakeClock,
          fakeIdGenerator,
          undefined,
          undefined,
          leaseManager,
        ).executeExisting(
          workflow,
          snapshot,
          ownership,
          createLease(snapshot.id),
        ),
      ).rejects.toThrow('Workflow mismatch');

      expect(release).toHaveBeenCalledTimes(1);
    });

    it('should reject a lease belonging to another worker and release it', async () => {
      const repository = createMockRepository();
      const release = vi.fn(async () => true);

      const leaseManager: ExecutionLeaseManager = {
        renewalIntervalMs: 10_000,
        async acquire() {
          return null;
        },
        async renew() {
          return true;
        },
        release,
      };

      const workflow = new WorkflowDefinition<UserContext>(
        'existing-worker-mismatch',
        'Existing Worker Mismatch',
        [
          {
            id: 'validation-step',
            name: 'Validation Step',
            async execute(context) {
              return context;
            },
          },
        ],
      );

      const snapshot = createRunningSnapshot(workflow.id);
      const lease = {
        ...createLease(snapshot.id),
        workerId: 'another-worker',
      };

      await expect(
        createWorkflowRunner(
          repository,
          fakeClock,
          fakeIdGenerator,
          undefined,
          undefined,
          leaseManager,
        ).executeExisting(workflow, snapshot, ownership, lease),
      ).rejects.toThrow('Lease does not match ownership');

      expect(release).toHaveBeenCalledTimes(1);
    });
  });

});