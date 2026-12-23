/**
 * Marks an error as eligible for retry.
 *
 * Workflow execution should retry only errors represented by this class.
 * Ordinary errors are treated as non-retryable.
 */
export class RetryableError extends Error {
  constructor(message: string) {
    super(message);

    this.name = 'RetryableError';
  }
}
