import { RetryableError } from './retryable-error.js';

/**
 * Represents a workflow step that exceeded its configured execution timeout.
 *
 * Extends RetryableError so the existing retry orchestration can handle
 * transient step timeouts using the step's configured RetryPolicy.
 */
export class StepTimeoutError extends RetryableError {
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
