import type {
  WorkflowDefinition,
  WorkflowStatus,
} from '../workflow/workflow.types.js';

export interface WorkflowExecutionResult<
  TContext extends Record<string, unknown>
> {
  readonly workflowId: string;
  readonly status: WorkflowStatus;
  readonly context: TContext;
  readonly failedStepId?: string;
  readonly error?: unknown;
}

export class WorkflowRunner {
  async execute<TContext extends Record<string, unknown>>(
    workflow: WorkflowDefinition<TContext>,
    initialContext: TContext,
  ): Promise<WorkflowExecutionResult<TContext>> {
    let context = initialContext;
    let status: WorkflowStatus = 'PENDING';

    status = 'RUNNING';

    for (const step of workflow.steps) {
      try {
        context = await step.execute(context);
      } catch (error) {
        status = 'FAILED';

        return {
          workflowId: workflow.id,
          status,
          context,
          failedStepId: step.id,
          error,
        };
      }
    }

    status = 'COMPLETED';

    return {
      workflowId: workflow.id,
      status,
      context,
    };
  }
}