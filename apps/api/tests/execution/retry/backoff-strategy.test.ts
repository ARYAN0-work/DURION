import { describe, expect, it } from 'vitest';

import { calculateBackoffDelay } from '../../../src/domain/execution/retry/backoff-strategy.js';
import type { RetryPolicy } from '../../../src/domain/execution/retry/retry-policy.js';

describe('calculateBackoffDelay', () => {
  const policy: RetryPolicy = {
    maxRetries: 5,
    initialDelayMs: 1000,
    maxDelayMs: 10000,
  };

  it('uses the initial delay for the first retry', () => {
    expect(calculateBackoffDelay(policy, 1)).toBe(1000);
  });

  it('doubles the delay after each retry', () => {
    expect(calculateBackoffDelay(policy, 2)).toBe(2000);
    expect(calculateBackoffDelay(policy, 3)).toBe(4000);
    expect(calculateBackoffDelay(policy, 4)).toBe(8000);
  });

  it('caps the delay at maxDelayMs', () => {
    expect(calculateBackoffDelay(policy, 5)).toBe(10000);
    expect(calculateBackoffDelay(policy, 6)).toBe(10000);
  });

  it('supports zero initial delay', () => {
    const zeroDelayPolicy: RetryPolicy = {
      maxRetries: 3,
      initialDelayMs: 0,
      maxDelayMs: 10000,
    };

    expect(calculateBackoffDelay(zeroDelayPolicy, 1)).toBe(0);
    expect(calculateBackoffDelay(zeroDelayPolicy, 3)).toBe(0);
  });

  it('rejects invalid retry numbers', () => {
    expect(() => calculateBackoffDelay(policy, 0)).toThrow(RangeError);
    expect(() => calculateBackoffDelay(policy, -1)).toThrow(RangeError);
    expect(() => calculateBackoffDelay(policy, 1.5)).toThrow(RangeError);
  });

  it('rejects invalid delay values', () => {
    expect(() =>
      calculateBackoffDelay(
        { ...policy, initialDelayMs: -1 },
        1
      )
    ).toThrow(RangeError);

    expect(() =>
      calculateBackoffDelay(
        { ...policy, maxDelayMs: -1 },
        1
      )
    ).toThrow(RangeError);

    expect(() =>
      calculateBackoffDelay(
        { ...policy, maxDelayMs: 500 },
        1
      )
    ).toThrow(RangeError);
  });
});
