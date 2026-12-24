import { describe, expect, it } from 'vitest';
import { RetryableError } from '../../../src/domain/execution/retry/retryable-error.js';
import { StepTimeoutError } from '../../../src/domain/execution/retry/step-timeout-error.js';

describe('StepTimeoutError', () => {
  it('should extend RetryableError', () => {
    const error = new StepTimeoutError('step-1', 5000);

    expect(error).toBeInstanceOf(RetryableError);
  });

  it('should expose the step ID and timeout duration', () => {
    const error = new StepTimeoutError('step-1', 5000);

    expect(error.stepId).toBe('step-1');
    expect(error.timeoutMs).toBe(5000);
  });

  it('should have the correct error name', () => {
    const error = new StepTimeoutError('step-1', 5000);

    expect(error.name).toBe('StepTimeoutError');
  });

  it('should provide a descriptive error message', () => {
    const error = new StepTimeoutError('step-1', 5000);

    expect(error.message).toContain('step-1');
    expect(error.message).toContain('5000');
  });
});
