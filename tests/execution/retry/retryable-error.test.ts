import { describe, expect, it } from 'vitest';

import { RetryableError } from '../../../src/domain/execution/retry/retryable-error.js';

describe('RetryableError', () => {
  it('creates an error with the supplied message', () => {
    const error = new RetryableError('Temporary service failure');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(RetryableError);
    expect(error.message).toBe('Temporary service failure');
    expect(error.name).toBe('RetryableError');
  });

  it('can be distinguished from an ordinary error', () => {
    const retryableError = new RetryableError('Temporary failure');
    const ordinaryError = new Error('Permanent failure');

    expect(retryableError instanceof RetryableError).toBe(true);
    expect(ordinaryError instanceof RetryableError).toBe(false);
  });
});
