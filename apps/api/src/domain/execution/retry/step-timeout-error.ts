/**
 * Represents a workflow step that exceeded its configured execution timeout.
 *
 * A timeout is not automatically retryable because the underlying operation
 * may continue running after its AbortSignal is triggered.
 */
export class StepTimeoutError extends Error {
  constructor(
    public readonly stepId: string,
    public readonly timeoutMs: number,
  ) {
    super(
      `Step "${stepId}" exceeded its timeout of ${timeoutMs}ms`,
    );

    this.name = 'StepTimeoutError';
  }
}
