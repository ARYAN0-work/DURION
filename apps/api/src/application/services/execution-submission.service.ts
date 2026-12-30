import type { Clock } from '../../domain/clock.js';
import { WorkflowExecution } from '../../domain/execution/entities/workflow-execution.js';
import type { IdGenerator } from '../ports/id-generator.js';
import type { ExecutionRepository } from '../ports/execution.repository.js';
import { WorkflowRegistry } from './workflow-registry.js';

export class ExecutionSubmissionService {
  constructor(
    private readonly repository: ExecutionRepository,
    private readonly registry: WorkflowRegistry,
    private readonly clock: Clock,
    private readonly idGenerator: IdGenerator,
  ) {}

  async submit<TContext extends Record<string, unknown>>(
    workflowId: string,
    initialContext: TContext,
  ): Promise<string> {
    // Reject submissions for workflows unavailable to this process.
    const workflow = this.registry.get<TContext>(workflowId);

    const executionId = this.idGenerator.generate();
    const now = this.clock.now();

    const execution = new WorkflowExecution(
      {
        id: executionId,
        workflowId: workflow.id,
        status: 'PENDING',
        currentStep: 0,
        context: initialContext,
        createdAt: now,
        updatedAt: now,
      },
      this.clock,
    );

    await this.repository.createExecution(execution.toSnapshot());

    return executionId;
  }
}
