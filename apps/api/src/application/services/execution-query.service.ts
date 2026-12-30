import type { WorkflowExecution } from '../../domain/execution/execution.types.js';
import type { ExecutionRepository } from '../ports/execution.repository.js';

export class ExecutionQueryService {
  constructor(
    private readonly repository: ExecutionRepository,
  ) {}

  async findById(
    executionId: string,
  ): Promise<WorkflowExecution | null> {
    return this.repository.findExecutionById(executionId);
  }
}
