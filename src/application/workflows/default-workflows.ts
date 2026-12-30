import { WorkflowDefinition } from '../../domain/workflow/workflow-defnition.js';
import type { WorkflowRegistry } from '../services/workflow-registry.js';

export function createDefaultWorkflows(): WorkflowDefinition[] {
  return [
    new WorkflowDefinition(
      'example-workflow',
      'Example Workflow',
      [
        {
          id: 'echo-context',
          name: 'Echo Context',
          async execute(context: Record<string, unknown>) {
            return {
              ...context,
              processed: true,
            };
          },
        },
      ],
    ),
  ];
}

export function registerWorkflows(
  registry: WorkflowRegistry,
  workflows: readonly WorkflowDefinition[],
): void {
  for (const workflow of workflows) {
    registry.register(workflow);
  }
}
