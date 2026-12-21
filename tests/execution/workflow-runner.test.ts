import { describe, expect, it } from 'vitest';

import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';
import type { WorkflowStep } from '../../src/domain/workflow/workflow.types.js';

import { WorkflowRunner } from '../../src/application/services/workflow-runner.js';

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
    async failStep() {},
    async findStepExecutions() {
      return [];
    },
  };
}

describe('WorkflowRunner', () => {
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
});