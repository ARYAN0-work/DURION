import type { WorkflowDefinition as IWorkflowDefinition, WorkflowStep } from './workflow.types.js';
import { workflowDefinitionSchema } from './workflow.schemas.js';

export class WorkflowDefinition<
  TContext extends Record<string, unknown> = Record<string, unknown>
> implements IWorkflowDefinition<TContext> {

  readonly id: string;
  readonly name: string;
  readonly steps: readonly WorkflowStep<TContext>[];

  constructor(
  id: string,
  name: string,
  steps: readonly WorkflowStep<TContext>[]
) {
  workflowDefinitionSchema.parse({
    id,
    name,
    steps,
  });

  this.id = id;
  this.name = name;
  this.steps = steps;
}
}