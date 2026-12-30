import type {
  CancellationRequestResult,
  ExecutionRepository,
} from '../ports/execution.repository.js';

export class ExecutionCancellationService {
  constructor(
    private readonly repository: ExecutionRepository,
  ) {}

  async requestCancellation(
    executionId: string,
  ): Promise<CancellationRequestResult> {
    if (!executionId.trim()) {
      throw new Error('Execution ID must not be empty');
    }

    return this.repository.requestCancellation(executionId);
  }
}
