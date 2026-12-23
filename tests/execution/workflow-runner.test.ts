import { describe, expect, it, vi } from 'vitest';

import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';
import type { WorkflowStep } from '../../src/domain/workflow/workflow.types.js';

import { WorkflowRunner } from '../../src/application/services/workflow-runner.js';
import { StepExecutor } from '../../src/application/services/step-executor.js';

import type { ExecutionRepository } from '../../src/application/ports/execution.repository.js';
import type { Clock } from '../../src/domain/clock.js';
import type { IdGenerator } from '../../src/application/ports/id-generator.js';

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

function createMockRepository(): ExecutionRepository {
  return {
    async createExecution() {},
    async findExecutionById() {
      return null;
    },
    async createStepExecution() {},
    async markStepRunning() {},
    async completeStep() {},
    async completeExecution() {},
    async cancelExecution() {},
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

    const runner = new WorkflowRunner(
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
      undefined,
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

    const runner = new WorkflowRunner(createMockRepository(), fakeClock, fakeIdGenerator);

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

    const runner = new WorkflowRunner(createMockRepository(), fakeClock, fakeIdGenerator);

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

  const runner = new WorkflowRunner(repository, fakeClock, fakeIdGenerator);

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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

    const runner = new WorkflowRunner(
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

});
