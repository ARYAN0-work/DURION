import { describe, expect, it, vi } from 'vitest';

import { ExecutionQueryService } from '../../src/application/services/execution-query.service.js';

import type { ExecutionRepository } from '../../src/application/ports/execution.repository.js';
import type { WorkflowExecution } from '../../src/domain/execution/execution.types.js';

const fixedDate = new Date('2026-01-01T10:00:00.000Z');

function createExecution(
  overrides: Partial<WorkflowExecution> = {},
): WorkflowExecution {
  return {
    id: 'execution-123',
    workflowId: 'user-registration',
    status: 'RUNNING',
    currentStep: 1,
    context: {
      userId: 'user-123',
    },
    createdAt: fixedDate,
    updatedAt: fixedDate,
    ...overrides,
  };
}

function createRepository() {
  return {
    findExecutionById: vi.fn(
      async (_id: string): Promise<WorkflowExecution | null> => null,
    ),
  } as unknown as ExecutionRepository;
}

describe('ExecutionQueryService', () => {
  it('returns an execution when it exists', async () => {
    const execution = createExecution();
    const repository = createRepository();

    vi.mocked(repository.findExecutionById).mockResolvedValue(execution);

    const service = new ExecutionQueryService(repository);

    const result = await service.findById('execution-123');

    expect(result).toEqual(execution);
    expect(repository.findExecutionById).toHaveBeenCalledOnce();
    expect(repository.findExecutionById).toHaveBeenCalledWith(
      'execution-123',
    );
  });

  it('returns null when the execution does not exist', async () => {
    const repository = createRepository();
    const service = new ExecutionQueryService(repository);

    const result = await service.findById('missing-execution');

    expect(result).toBeNull();
    expect(repository.findExecutionById).toHaveBeenCalledWith(
      'missing-execution',
    );
  });

  it('returns the persisted status without changing it', async () => {
    const execution = createExecution({
      status: 'COMPLETED',
      currentStep: 3,
    });

    const repository = createRepository();

    vi.mocked(repository.findExecutionById).mockResolvedValue(execution);

    const service = new ExecutionQueryService(repository);

    const result = await service.findById('execution-123');

    expect(result?.status).toBe('COMPLETED');
    expect(result?.currentStep).toBe(3);

    expect(execution.status).toBe('COMPLETED');
    expect(execution.currentStep).toBe(3);
  });

  it('propagates repository errors', async () => {
    const repository = createRepository();

    vi.mocked(repository.findExecutionById).mockRejectedValue(
      new Error('Database unavailable'),
    );

    const service = new ExecutionQueryService(repository);

    await expect(
      service.findById('execution-123'),
    ).rejects.toThrow('Database unavailable');
  });
});
