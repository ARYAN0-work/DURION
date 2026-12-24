import { z } from 'zod';

const nonEmptyString = (field: string) =>
  z.string().refine(
    (value) => value.trim().length > 0,
    `${field} cannot be empty`,
  );

const retryPolicySchema = z
  .object({
    maxRetries: z.number().int().nonnegative(),
    initialDelayMs: z.number().finite().nonnegative(),
    maxDelayMs: z.number().finite().nonnegative(),
  })
  .superRefine((policy, ctx) => {
    if (policy.maxDelayMs < policy.initialDelayMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxDelayMs'],
        message: 'maxDelayMs must be greater than or equal to initialDelayMs',
      });
    }
});

const workflowStepSchema = z.object({
  id: nonEmptyString('Step ID'),
  name: nonEmptyString('Step name'),

  timeoutMs: z.number()
    .int()
    .positive()
    .max(2_147_483_647)
    .optional(),

  dependsOn: z.array(
    nonEmptyString('Dependency ID'),
  ).optional(),

  retry: retryPolicySchema.optional(),

  execute: z.unknown().refine(
    (value) => typeof value === 'function',
    'Step execute must be a function',
  ),
});

export const workflowDefinitionSchema = z
  .object({
    id: nonEmptyString('Workflow ID'),
    name: nonEmptyString('Workflow name'),

    steps: z
      .array(workflowStepSchema)
      .min(1, 'Workflow must contain at least one step'),
  })
  .superRefine((workflow, ctx) => {
    const stepIds = new Set<string>();
    const stepMap = new Map<string, number>();

    workflow.steps.forEach((step, index) => {
      if (stepIds.has(step.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', index, 'id'],
          message: `Duplicate step ID: ${step.id}`,
        });
      } else {
        stepIds.add(step.id);
        stepMap.set(step.id, index);
      }
    });

    workflow.steps.forEach((step, index) => {
      const dependencies = step.dependsOn ?? [];
      const seenDependencies = new Set<string>();

      dependencies.forEach((dependencyId) => {
        if (seenDependencies.has(dependencyId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['steps', index, 'dependsOn'],
            message: `Duplicate dependency: ${dependencyId}`,
          });
        }

        seenDependencies.add(dependencyId);

        if (!stepMap.has(dependencyId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['steps', index, 'dependsOn'],
            message: `Unknown dependency: ${dependencyId}`,
          });
        }

        if (dependencyId === step.id) {
          ctx.addIssue({
            code: 'custom',
            path: ['steps', index, 'dependsOn'],
            message: `Step cannot depend on itself: ${step.id}`,
          });
        }
      });
    });

    const visiting = new Set<string>();
    const visited = new Set<string>();

    const hasCycle = (stepId: string): boolean => {
      if (visiting.has(stepId)) {
        return true;
      }

      if (visited.has(stepId)) {
        return false;
      }

      visiting.add(stepId);

      const index = stepMap.get(stepId);

      if (index !== undefined) {
        const dependencies =
          workflow.steps[index].dependsOn ?? [];

        for (const dependencyId of dependencies) {
          if (
            stepMap.has(dependencyId) &&
            hasCycle(dependencyId)
          ) {
            return true;
          }
        }
      }

      visiting.delete(stepId);
      visited.add(stepId);

      return false;
    };

    for (const stepId of stepIds) {
      if (hasCycle(stepId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps'],
          message: 'Workflow contains circular dependencies',
        });

        break;
      }
    }
  });
