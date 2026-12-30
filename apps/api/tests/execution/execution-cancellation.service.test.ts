import { describe, expect, it, vi } from 'vitest';

import type {
  CancellationRequestResult,
  ExecutionRepository,
} from '../../src/application/ports/execution.repository.js';
import { ExecutionCancellationService } from '../../src/application/services/execution-cancellation.service.js';

function createRepository() {
  return {
    requestCancellation: vi.fn(
      async (_executionId: string): Promise<CancellationRequestResult> => 'REQUESTED',
    ),
  } as unknown as ExecutionRepository;
}

describe('ExecutionCancellationService', () => {
  it('requests cancellation for an eligible execution', async () => {
    const repository = createRepository();
    vi.mocked(repository.requestCancellation).mockResolvedValue('REQUESTED');

    const service = new ExecutionCancellationService(repository);

    const result = await service.requestCancellation('execution-123');

    expect(result).toBe('REQUESTED');
    expect(repository.requestCancellation).toHaveBeenCalledOnce();
    expect(repository.requestCancellation).toHaveBeenCalledWith('execution-123');
  });

  it('returns ALREADY_REQUESTED when cancellation was already requested', async () => {
    const repository = createRepository();
    vi.mocked(repository.requestCancellation).mockResolvedValue('ALREADY_REQUESTED');

    const service = new ExecutionCancellationService(repository);

    const result = await service.requestCancellation('execution-123');

    expect(result).toBe('ALREADY_REQUESTED');
    expect(repository.requestCancellation).toHaveBeenCalledWith('execution-123');
  });

  it('returns ALREADY_CANCELLED when execution is already cancelled', async () => {
    const repository = createRepository();
    vi.mocked(repository.requestCancellation).mockResolvedValue('ALREADY_CANCELLED');

    const service = new ExecutionCancellationService(repository);

    const result = await service.requestCancellation('execution-123');

    expect(result).toBe('ALREADY_CANCELLED');
    expect(repository.requestCancellation).toHaveBeenCalledWith('execution-123');
  });

  it('returns NOT_FOUND when execution does not exist', async () => {
    const repository = createRepository();
    vi.mocked(repository.requestCancellation).mockResolvedValue('NOT_FOUND');

    const service = new ExecutionCancellationService(repository);

    const result = await service.requestCancellation('missing-execution');

    expect(result).toBe('NOT_FOUND');
    expect(repository.requestCancellation).toHaveBeenCalledWith('missing-execution');
  });

  it('returns NOT_CANCELLABLE when execution is in a non-cancellable state', async () => {
    const repository = createRepository();
    vi.mocked(repository.requestCancellation).mockResolvedValue('NOT_CANCELLABLE');

    const service = new ExecutionCancellationService(repository);

    const result = await service.requestCancellation('completed-execution');

    expect(result).toBe('NOT_CANCELLABLE');
    expect(repository.requestCancellation).toHaveBeenCalledWith('completed-execution');
  });

  it('rejects empty execution IDs without calling the repository', async () => {
    const repository = createRepository();
    const service = new ExecutionCancellationService(repository);

    await expect(service.requestCancellation('   ')).rejects.toThrow(
      'Execution ID must not be empty',
    );
    expect(repository.requestCancellation).not.toHaveBeenCalled();
  });

  it('propagates repository errors', async () => {
    const repository = createRepository();
    vi.mocked(repository.requestCancellation).mockRejectedValue(
      new Error('Database connection lost'),
    );

    const service = new ExecutionCancellationService(repository);

    await expect(
      service.requestCancellation('execution-123'),
    ).rejects.toThrow('Database connection lost');
  });
});
