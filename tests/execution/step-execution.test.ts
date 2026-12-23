import { describe, expect, it } from 'vitest';

import { StepExecutionEntity } from '../../src/domain/execution/entities/step-execution.js';
import type { Clock } from '../../src/domain/clock.js';

const fixedTime = new Date('2026-01-01T10:00:00Z');

const fakeClock: Clock = {
  now: () => new Date(fixedTime),
};

function createStep() {
  return new StepExecutionEntity({
    id: 'step-execution-1',
    executionId: 'execution-1',
    stepId: 'step-1',
    stepName: 'Create User',
    retryCount: 0,
    input: { userId: 'user-1' },
  }, fakeClock);
}

describe('StepExecutionEntity', () => {
  it('should create a step in PENDING state', () => {
    const step = createStep();

    expect(step.status).toBe('PENDING');
    expect(step.input).toEqual({ userId: 'user-1' });
  });

  it('should transition from PENDING to RUNNING', () => {
    const step = createStep();

    step.start();

    expect(step.status).toBe('RUNNING');
    expect(step.startedAt).toBeInstanceOf(Date);
  });

  it('should transition from RUNNING to COMPLETED', () => {
    const step = createStep();

    step.start();
    step.complete({ result: 'success' });

    expect(step.status).toBe('COMPLETED');
    expect(step.output).toEqual({ result: 'success' });
    expect(step.completedAt).toBeInstanceOf(Date);
  });

  it('should transition from RUNNING to FAILED', () => {
    const step = createStep();

    step.start();
    step.fail('Database connection failed');

    expect(step.status).toBe('FAILED');
    expect(step.error).toBe('Database connection failed');
    expect(step.completedAt).toBeInstanceOf(Date);
  });

  it('should not start a step more than once', () => {
    const step = createStep();

    step.start();

    expect(() => step.start()).toThrow();
  });

  it('should not complete a step that is not RUNNING', () => {
    const step = createStep();

    expect(() => step.complete({ result: 'success' })).toThrow();
  });

  it('should not fail a step that is not RUNNING', () => {
    const step = createStep();

    expect(() => step.fail('Something failed')).toThrow();
  });

  it('should not restart a completed step', () => {
    const step = createStep();

    step.start();
    step.complete({ result: 'success' });

    expect(() => step.start()).toThrow();
  });

  it('should not restart a failed step', () => {
    const step = createStep();

    step.start();
    step.fail('Something failed');

    expect(() => step.start()).toThrow();
  });

  it('should record a retry while remaining RUNNING', () => {
    const step = createStep();

    step.start();
    step.recordRetry(1, 'Temporary database failure');

    expect(step.status).toBe('RUNNING');
    expect(step.retryCount).toBe(1);
    expect(step.error).toBe('Temporary database failure');
  });

  it('should update retry count and latest error across multiple retries', () => {
    const step = createStep();

    step.start();
    step.recordRetry(1, 'First failure');
    step.recordRetry(2, 'Second failure');

    expect(step.retryCount).toBe(2);
    expect(step.error).toBe('Second failure');
    expect(step.status).toBe('RUNNING');
  });

  it('should reject a retry count that is not the next sequential count', () => {
    const step = createStep();

    step.start();

    expect(() => step.recordRetry(2, 'Temporary failure')).toThrow();
  });

  it('should not record a retry when the step is not RUNNING', () => {
    const step = createStep();

    expect(() => step.recordRetry(1, 'Temporary failure')).toThrow();
  });

  it('should include retry count and latest error in RUNNING snapshot', () => {
    const step = createStep();

    step.start();
    step.recordRetry(1, 'Temporary database failure');

    const snapshot = step.toSnapshot();

    expect(snapshot.status).toBe('RUNNING');

    if (snapshot.status === 'RUNNING') {
      expect(snapshot.retryCount).toBe(1);
      expect(snapshot.error).toBe('Temporary database failure');
    }
  });

  it('should return a PENDING snapshot', () => {
    const step = createStep();

    expect(step.toSnapshot()).toEqual({
      id: 'step-execution-1',
      executionId: 'execution-1',
      stepId: 'step-1',
      stepName: 'Create User',
      retryCount: 0,
      input: { userId: 'user-1' },
      status: 'PENDING',
    });
  });

  it('should return a COMPLETED snapshot', () => {
    const step = createStep();

    step.start();
    step.complete({ result: 'success' });

    const snapshot = step.toSnapshot();

    expect(snapshot.status).toBe('COMPLETED');

    if (snapshot.status === 'COMPLETED') {
      expect(snapshot.output).toEqual({ result: 'success' });
      expect(snapshot.startedAt).toBeInstanceOf(Date);
      expect(snapshot.completedAt).toBeInstanceOf(Date);
    }
  });

  it('should return a FAILED snapshot', () => {
    const step = createStep();

    step.start();
    step.fail('Database connection failed');

    const snapshot = step.toSnapshot();

    expect(snapshot.status).toBe('FAILED');

    if (snapshot.status === 'FAILED') {
      expect(snapshot.error).toBe('Database connection failed');
      expect(snapshot.startedAt).toBeInstanceOf(Date);
      expect(snapshot.completedAt).toBeInstanceOf(Date);
    }
  });

  it('should cancel a PENDING step', () => {
    const step = createStep();

    step.cancel();

    expect(step.status).toBe('CANCELLED');
    expect(step.startedAt).toBeUndefined();
    expect(step.completedAt).toBeInstanceOf(Date);
  });

  it('should cancel a RUNNING step', () => {
    const step = createStep();

    step.start();
    const startedAt = step.startedAt;

    step.cancel();

    expect(step.status).toBe('CANCELLED');
    expect(step.startedAt).toEqual(startedAt);
    expect(step.completedAt).toBeInstanceOf(Date);
  });

  it('should return a CANCELLED snapshot', () => {
    const step = createStep();

    step.start();
    step.cancel();

    const snapshot = step.toSnapshot();

    expect(snapshot.status).toBe('CANCELLED');

    if (snapshot.status === 'CANCELLED') {
      expect(snapshot.startedAt).toBeInstanceOf(Date);
      expect(snapshot.completedAt).toBeInstanceOf(Date);
    }
  });

  it('should not cancel a completed step', () => {
    const step = createStep();

    step.start();
    step.complete({ result: 'success' });

    expect(() => step.cancel()).toThrow();
  });

  it('should not cancel a failed step', () => {
    const step = createStep();

    step.start();
    step.fail('Something failed');

    expect(() => step.cancel()).toThrow();
  });

  it('should not cancel an already cancelled step', () => {
    const step = createStep();

    step.cancel();

    expect(() => step.cancel()).toThrow();
  });

  it('should not restart a cancelled step', () => {
    const step = createStep();

    step.cancel();

    expect(() => step.start()).toThrow();
  });

  it('should not complete a cancelled step', () => {
    const step = createStep();

    step.cancel();

    expect(() => step.complete({ result: 'success' })).toThrow();
  });

  it('should not fail a cancelled step', () => {
    const step = createStep();

    step.cancel();

    expect(() => step.fail('Something failed')).toThrow();
  });

  it('should protect its input from external mutation', () => {
    const step = createStep();

    const input = step.input;
    input.userId = 'modified-user';

    expect(step.input.userId).toBe('user-1');
  });

  it('should isolate nested input mutations', () => {
    const input = {
      user: {
        name: 'Aryan',
      },
    };

    const step = new StepExecutionEntity({
      id: 'step-1',
      executionId: 'execution-1',
      stepId: 'step-1',
      stepName: 'Create User',
      retryCount: 0,
      input,
    }, fakeClock);

    input.user.name = 'Modified';

    expect(step.input.user).toEqual({
      name: 'Aryan',
    });
  });

  it('should protect nested output mutations', () => {
    const step = createStep();

    step.start();

    const output = {
      user: {
        name: 'Aryan',
      },
    };

    step.complete(output);

    output.user.name = 'Modified';

    expect(step.output?.user).toEqual({
      name: 'Aryan',
    });
  });


});
