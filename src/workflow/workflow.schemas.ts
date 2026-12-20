import { z } from 'zod';

const workflowStepSchema = z.object({
  id: z.string().trim().min(1, 'Step ID cannot be empty'),
  name: z.string().trim().min(1, 'Step name cannot be empty'),
  execute: z.unknown().refine(
    (value) => typeof value === 'function',
    'Step execute must be a function',
  ),
});

export const workflowDefinitionSchema = z
  .object({
    id: z.string().trim().min(1, 'Workflow ID cannot be empty'),
    name: z.string().trim().min(1, 'Workflow name cannot be empty'),
    steps: z.array(workflowStepSchema),
  })
  .superRefine((workflow, ctx) => {
    const stepIds = new Set<string>();

    workflow.steps.forEach((step, index) => {
      if (stepIds.has(step.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', index, 'id'],
          message: `Duplicate step ID: ${step.id}`,
        });
      }

      stepIds.add(step.id);
    });
  });