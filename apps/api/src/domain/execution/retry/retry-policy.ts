/**
 * Defines how a workflow step should be retried after a retryable failure.
 *
 * maxRetries represents retries after the initial attempt.
 * For example, maxRetries: 3 permits up to 4 total attempts.
 */
export interface RetryPolicy {
  readonly maxRetries: number;
  readonly initialDelayMs: number;
  readonly maxDelayMs: number;
}
