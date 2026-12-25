import { describe, expect, it, vi } from 'vitest';

import { ExecutionSubmissionService } from '../../src/application/services/execution-submission.service.js';
import {
  WorkflowRegistry,
  WorkflowNotFoundError,
} from '../../src/application/services/workflow-registry.js';
import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';

import type { ExecutionRepository } from '../../src/application/ports/execution.repository.js';
import type { Clock } from '../../src/domain/clock.js';
import type { IdGenerator } from '../../src/application/ports/id-generator.js';
import type { WorkflowExecution } from '../../src/domain/execution/execution.types.js';

const fixedDate = new Date('2026-01-01T10:00:00.000Z');

const clock: Clock = {
  now: () => new Date(fixedDate),
};

const idGenerator: IdGenerator = {
  generate: () => 'execution-123',
};

function createRepository() {
  return {
    createExecution: vi.fn(async (_execution: WorkflowExecution) => {}),
  } as unknown as ExecutionRepository;
}

function createRegistry(): WorkflowRegistry {
  const registry = new WorkflowRegistry();

  registry.register(
    new WorkflowDefinition(
      'user-registration',
      'User Registration',
      [
        {
          id: 'create-user',
          name: 'Create User',
          execute: async (context: Record<string, unknown>) => context,
        },
      ],
    ),
  );

  return registry;
}

describe('ExecutionSubmissionService', () => {
  it('creates a PENDING execution and returns its ID', async () => {
    const repository = createRepository();
    const service = new ExecutionSubmissionService(
      repository,
      createRegistry(),
      clock,
      idGenerator,
    );

    const executionId = await service.submit('user-registration', {
      name: 'Aryan',
      email: 'aryan@example.com',
    });

    expect(executionId).toBe('execution-123');
    expect(repository.createExecution).toHaveBeenCalledTimes(1);

    expect(repository.createExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'execution-123',
        workflowId: 'user-registration',
        status: 'PENDING',
        currentStep: 0,
        context: {
          name: 'Aryan',
          email: 'aryan@example.com',
        },
        createdAt: fixedDate,
        updatedAt: fixedDate,
      }),
    );
  });

  it('rejects submissions for unregistered workflows', async () => {
    const repository = createRepository();
    const service = new ExecutionSubmissionService(
      repository,
      createRegistry(),
      clock,
      idGenerator,
    );

    await expect(
      service.submit('missing-workflow', {}),
    ).rejects.toThrow(WorkflowNotFoundError);

    expect(repository.createExecution).not.toHaveBeenCalled();
  });

  it('does not persist an execution with an invalid context', async () => {
    const repository = createRepository();
    const service = new ExecutionSubmissionService(
      repository,
      createRegistry(),
      clock,
      idGenerator,
    );

    await expect(
      service.submit('user-registration', {
        invalid: undefined,
      }),
    ).rejects.toThrow(/Invalid JSON value/);

    expect(repository.createExecution).not.toHaveBeenCalled();
  });

  it('persists an independent copy of the submitted context', async () => {
    const repository = createRepository();
    const service = new ExecutionSubmissionService(
      repository,
      createRegistry(),
      clock,
      idGenerator,
    );

    const context = {
      user: {
        name: 'Aryan',
      },
    };

    await service.submit('user-registration', context);

    context.user.name = 'Changed';

    const persistedExecution = vi.mocked(repository.createExecution)
      .mock.calls[0][0];

    expect(persistedExecution.context).toEqual({
      user: {
        name: 'Aryan',
      },
    });
  });

  it('propagates persistence errors', async () => {
    const repository = createRepository();

    vi.mocked(repository.createExecution).mockRejectedValue(
      new Error('Database unavailable'),
    );

    const service = new ExecutionSubmissionService(
      repository,
      createRegistry(),
      clock,
      idGenerator,
    );

    await expect(
      service.submit('user-registration', {}),
    ).rejects.toThrow('Database unavailable');
  });
});
