import type { WorkflowDefinition } from '../../domain/workflow/workflow.types.js';
import { workflowDefinitionSchema } from '../../domain/workflow/workflow.schemas.js';

export class DuplicateWorkflowError extends Error {
  constructor(workflowId: string) {
    super(`Workflow already registered: ${workflowId}`);
    this.name = 'DuplicateWorkflowError';
  }
}

export class WorkflowNotFoundError extends Error {
  constructor(workflowId: string) {
    super(`Workflow not found: ${workflowId}`);
    this.name = 'WorkflowNotFoundError';
  }
}

export class WorkflowRegistry {
  private readonly workflows = new Map<
    string,
    WorkflowDefinition<any>
  >();

  register<TContext extends Record<string, unknown>>(
    workflow: WorkflowDefinition<TContext>,
  ): void {
    workflowDefinitionSchema.parse(workflow);

    if (this.workflows.has(workflow.id)) {
      throw new DuplicateWorkflowError(workflow.id);
    }

    const immutableWorkflow = Object.freeze({
      ...workflow,
      steps: Object.freeze(
        workflow.steps.map((step) => Object.freeze({ ...step })),
      ),
    });

    this.workflows.set(workflow.id, immutableWorkflow);
  }

  get<TContext extends Record<string, unknown>>(
    workflowId: string,
  ): WorkflowDefinition<TContext> {
    const workflow = this.workflows.get(workflowId);

    if (!workflow) {
      throw new WorkflowNotFoundError(workflowId);
    }

    return workflow as WorkflowDefinition<TContext>;
  }

  has(workflowId: string): boolean {
    return this.workflows.has(workflowId);
  }

  list(): readonly WorkflowDefinition[] {
    return Object.freeze([...this.workflows.values()]);
  }

  unregister(workflowId: string): boolean {
    return this.workflows.delete(workflowId);
  }
}
