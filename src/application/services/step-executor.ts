import { cloneExecutionContext } from '../../domain/execution/execution-context.js';
import type { WorkflowStep } from '../../domain/workflow/workflow.types.js';

export class StepExecutor {
  async execute<TContext extends Record<string, unknown>>(
    step: WorkflowStep<TContext>,
    context: TContext,
    signal?: AbortSignal,
  ): Promise<TContext> {
    const input = cloneExecutionContext(context);

    const output = await step.execute(input, signal);

    return cloneExecutionContext(output);
  }
}
