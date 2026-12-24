import { cloneExecutionContext } from '../../domain/execution/execution-context.js';
import { StepTimeoutError } from '../../domain/execution/retry/step-timeout-error.js';
import type { WorkflowStep } from '../../domain/workflow/workflow.types.js';

export class StepExecutor {
  async execute<TContext extends Record<string, unknown>>(
    step: WorkflowStep<TContext>,
    context: TContext,
    workflowSignal?: AbortSignal,
  ): Promise<TContext> {
    if (workflowSignal?.aborted) {
      throw workflowSignal.reason ??
        new DOMException('Workflow cancelled', 'AbortError');
    }

    const input = cloneExecutionContext(context);

    // Preserve the original signal when no timeout is configured.
    if (step.timeoutMs === undefined) {
      const operation = step.execute(input, workflowSignal);

      if (!workflowSignal) {
        return cloneExecutionContext(await operation);
      }

      return cloneExecutionContext(
        await this.raceWithSignal(operation, workflowSignal),
      );
    }

    const timeoutController = new AbortController();

    const signal = workflowSignal
      ? AbortSignal.any([
          workflowSignal,
          timeoutController.signal,
        ])
      : timeoutController.signal;

    const timeoutError = new StepTimeoutError(
      step.id,
      step.timeoutMs,
    );

    const timeout = setTimeout(() => {
      timeoutController.abort(timeoutError);
    }, step.timeoutMs);

    try {
      const operation = step.execute(input, signal);

      const output = await this.raceWithSignal(
        operation,
        signal,
        workflowSignal,
        timeoutController.signal,
        timeoutError,
      );

      return cloneExecutionContext(output);
    } finally {
      clearTimeout(timeout);
    }
  }

  private raceWithSignal<T>(
    operation: Promise<T>,
    signal: AbortSignal,
    workflowSignal?: AbortSignal,
    timeoutSignal?: AbortSignal,
    timeoutError?: StepTimeoutError,
  ): Promise<T> {
    if (signal.aborted) {
      return Promise.reject(
        this.getAbortError(
          workflowSignal,
          timeoutSignal,
          timeoutError,
          signal,
        ),
      );
    }

    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        cleanup();

        reject(
          this.getAbortError(
            workflowSignal,
            timeoutSignal,
            timeoutError,
            signal,
          ),
        );
      };

      signal.addEventListener('abort', onAbort, { once: true });

      operation.then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error: unknown) => {
          cleanup();
          reject(error);
        },
      );

      // Protect against an abort between the initial check and listener setup.
      if (signal.aborted) {
        onAbort();
      }
    });
  }

  private getAbortError(
    workflowSignal?: AbortSignal,
    timeoutSignal?: AbortSignal,
    timeoutError?: StepTimeoutError,
    combinedSignal?: AbortSignal,
  ): unknown {
    // Explicit workflow cancellation takes precedence.
    if (workflowSignal?.aborted) {
      return workflowSignal.reason ??
        new DOMException('Workflow cancelled', 'AbortError');
    }

    if (timeoutSignal?.aborted && timeoutError) {
      return timeoutError;
    }

    return combinedSignal?.reason ??
      new DOMException('Operation aborted', 'AbortError');
  }
}
