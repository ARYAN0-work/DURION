import { z } from 'zod';

const nonEmptyString = (field: string) =>
  z.string().refine(
    (value) => value.trim().length > 0,
    `${field} cannot be empty`,
  );

const workflowStepSchema = z.object({
  id: nonEmptyString('Step ID'),
  name: nonEmptyString('Step name'),
  execute: z.unknown().refine(
    (value) => typeof value === 'function',
    'Step execute must be a function',
  ),
});

export const workflowDefinitionSchema = z
  .object({
    id: nonEmptyString('Workflow ID'),
    name: nonEmptyString('Workflow name'),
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