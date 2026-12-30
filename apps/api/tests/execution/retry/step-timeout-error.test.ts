import { describe, expect, it } from 'vitest';

import { StepTimeoutError } from '../../../src/domain/execution/retry/step-timeout-error.js';
import { RetryableError } from '../../../src/domain/execution/retry/retryable-error.js';

describe('StepTimeoutError', () => {
  it('should extend Error', () => {
    const error = new StepTimeoutError('step-1', 1000);

    expect(error).toBeInstanceOf(Error);
  });

  it('should not extend RetryableError', () => {
    const error = new StepTimeoutError('step-1', 1000);

    expect(error).not.toBeInstanceOf(RetryableError);
  });

  it('should expose the step ID and timeout duration', () => {
    const error = new StepTimeoutError('step-1', 1000);

    expect(error.stepId).toBe('step-1');
    expect(error.timeoutMs).toBe(1000);
  });

  it('should have the correct error name', () => {
    const error = new StepTimeoutError('step-1', 1000);

    expect(error.name).toBe('StepTimeoutError');
  });

  it('should provide a descriptive error message', () => {
    const error = new StepTimeoutError('step-1', 1000);

    expect(error.message).toBe(
      'Step "step-1" exceeded its timeout of 1000ms',
    );
  });
});
