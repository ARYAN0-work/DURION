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

    for (const step of workflow.steps) {
      try {
        context = await step.execute(context);
      } catch (error) {
        return {
          workflowId: workflow.id,
          status: 'FAILED',
          context,
          failedStepId: step.id,
          error,
        };
      }
    }

    return {
      workflowId: workflow.id,
      status: 'COMPLETED',
      context,
    };
  }
}