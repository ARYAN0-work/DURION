import type {
  WorkflowStep,
} from '../../domain/workflow/workflow.types.js';

export class WorkflowScheduler {
  getReadySteps<TContext extends Record<string, unknown>>(
    steps: readonly WorkflowStep<TContext>[],
    completedStepIds: ReadonlySet<string>,
    runningStepIds: ReadonlySet<string> = new Set(),
  ): readonly WorkflowStep<TContext>[] {
    const completed = completedStepIds;
    const running = runningStepIds;

    return steps.filter((step, index) => {
      // Completed steps must never execute again.
      if (completed.has(step.id)) {
        return false;
      }

      // Running steps must not be scheduled twice.
      if (running.has(step.id)) {
        return false;
      }

      // Preserve legacy sequential behavior.
      const dependencies =
        step.dependsOn ??
        (index > 0 ? [steps[index - 1].id] : []);

      // A step is ready only when all dependencies completed.
      return dependencies.every((dependencyId) =>
        completed.has(dependencyId),
      );
    });
  }
}
