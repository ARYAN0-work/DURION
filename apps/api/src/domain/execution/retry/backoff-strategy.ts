import type { RetryPolicy } from './retry-policy.js';

/**
 * Calculates the delay before a retry using exponential backoff.
 *
 * retryNumber starts at 1:
 * - Retry 1: initialDelayMs
 * - Retry 2: initialDelayMs * 2
 * - Retry 3: initialDelayMs * 4
 *
 * The result is capped at maxDelayMs.
 */
export function calculateBackoffDelay(
  policy: RetryPolicy,
  retryNumber: number
): number {
  if (!Number.isInteger(retryNumber) || retryNumber < 1) {
    throw new RangeError('retryNumber must be a positive integer');
  }

  if (
    !Number.isFinite(policy.initialDelayMs) ||
    policy.initialDelayMs < 0
  ) {
    throw new RangeError('initialDelayMs must be a non-negative finite number');
  }

  if (
    !Number.isFinite(policy.maxDelayMs) ||
    policy.maxDelayMs < 0
  ) {
    throw new RangeError('maxDelayMs must be a non-negative finite number');
  }

  if (policy.maxDelayMs < policy.initialDelayMs) {
    throw new RangeError('maxDelayMs must be greater than or equal to initialDelayMs');
  }

  const exponentialDelay =
    policy.initialDelayMs * 2 ** (retryNumber - 1);

  return Math.min(exponentialDelay, policy.maxDelayMs);
}
