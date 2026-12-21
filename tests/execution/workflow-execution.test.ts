import { describe, expect, it } from 'vitest';

import { WorkflowExecution } from '../../src/domain/execution/entities/workflow-execution.js';
import type { Clock } from '../../src/domain/clock.js';

const fixedTime = new Date('2026-01-01T10:00:00Z');

const fakeClock: Clock = {
  now: () => new Date(fixedTime),
};

function createExecution() {
  return new WorkflowExecution({
    id: 'execution-1',
    workflowId: 'workflow-1',
    status: 'PENDING',
    currentStep: 0,
    context: { userId: 'user-1' },
    createdAt: new Date('2026-01-01T10:00:00Z'),
    updatedAt: new Date('2026-01-01T10:00:00Z'),
  }, fakeClock);
}

describe('WorkflowExecution', () => {
  it('should create an execution in PENDING state', () => {
    const execution = createExecution();

    expect(execution.status).toBe('PENDING');
    expect(execution.currentStep).toBe(0);
    expect(execution.id).toBe('execution-1');
    expect(execution.workflowId).toBe('workflow-1');
  });

  it('should transition from PENDING to RUNNING', () => {
    const execution = createExecution();

    execution.start();

    expect(execution.status).toBe('RUNNING');
  });

  it('should transition from RUNNING to COMPLETED', () => {
    const execution = createExecution();

    execution.start();
    execution.complete();

    expect(execution.status).toBe('COMPLETED');
  });

  it('should transition from RUNNING to FAILED', () => {
    const execution = createExecution();

    execution.start();
    execution.fail();

    expect(execution.status).toBe('FAILED');
  });

  it('should not start an execution more than once', () => {
    const execution = createExecution();

    execution.start();

    expect(() => execution.start()).toThrow();
  });

  it('should not complete an execution that is not RUNNING', () => {
    const execution = createExecution();

    expect(() => execution.complete()).toThrow();
  });

  it('should not fail an execution that is not RUNNING', () => {
    const execution = createExecution();

    expect(() => execution.fail()).toThrow();
  });

  it('should advance the current step and update context', () => {
    const execution = createExecution();

    execution.start();
    execution.advanceStep(1, { userId: 'user-1', result: 'success' });

    expect(execution.currentStep).toBe(1);
    expect(execution.context).toEqual({
      userId: 'user-1',
      result: 'success',
    });
  });

  it('should reject skipped checkpoints', () => {
    const execution = createExecution();

    execution.start();

    expect(() =>
      execution.advanceStep(2, { result: 'success' }),
    ).toThrow();
  });

  it('should not advance a completed execution', () => {
    const execution = createExecution();

    execution.start();
    execution.complete();

    expect(() =>
      execution.advanceStep(1, { result: 'success' }),
    ).toThrow();
  });

  it('should not advance a failed execution', () => {
    const execution = createExecution();

    execution.start();
    execution.fail();

    expect(() =>
      execution.advanceStep(1, { result: 'success' }),
    ).toThrow();
  });

  it('should cancel an execution from PENDING', () => {
  const execution = createExecution();

  execution.cancel();

  expect(execution.status).toBe('CANCELLED');
});

it('should cancel an execution from RUNNING', () => {
  const execution = createExecution();

  execution.start();
  execution.cancel();

  expect(execution.status).toBe('CANCELLED');
});

it('should update updatedAt when cancelled', () => {
  const execution = createExecution();

  execution.cancel();

  expect(execution.updatedAt).toEqual(fixedTime);
});

it('should not cancel a completed execution', () => {
  const execution = createExecution();

  execution.start();
  execution.complete();

  expect(() => execution.cancel()).toThrow();
});

it('should not cancel a failed execution', () => {
  const execution = createExecution();

  execution.start();
  execution.fail();

  expect(() => execution.cancel()).toThrow();
});

it('should not cancel an already cancelled execution', () => {
  const execution = createExecution();

  execution.cancel();

  expect(() => execution.cancel()).toThrow();
});

it('should not start a cancelled execution', () => {
  const execution = createExecution();

  execution.cancel();

  expect(() => execution.start()).toThrow();
});

 it('should not complete a cancelled execution', () => {
     const execution = createExecution();
   
     execution.cancel();
   
     expect(() => execution.complete()).toThrow();
   });
   
   it('should not fail a cancelled execution', () => {
     const execution = createExecution();
   
     execution.cancel();
   
     expect(() => execution.fail()).toThrow();
   });
   
   it('should not advance a cancelled execution', () => {
     const execution = createExecution();
   
     execution.cancel();
   
     expect(() =>
       execution.advanceStep(1, { result: 'success' }),
     ).toThrow();
  });

  it('should isolate nested initial context from external mutations', () => {
    const context = {
      user: {
        name: 'Aryan',
      },
    };

    const execution = new WorkflowExecution({
      id: 'execution-1',
      workflowId: 'workflow-1',
      status: 'PENDING',
      currentStep: 0,
      context,
      createdAt: fixedTime,
      updatedAt: fixedTime,
    }, fakeClock);

    context.user.name = 'Modified';

    expect(execution.context.user).toEqual({
      name: 'Aryan',
    });
  });

  it('should protect nested context through its getter', () => {
    const execution = createExecution();

    execution.start();

    execution.advanceStep(1, {
      user: {
        name: 'Aryan',
      },
    });

    const context = execution.context;

    (context.user as Record<string, unknown>).name = 'Modified';

    expect(execution.context.user).toEqual({
      name: 'Aryan',
    });
  });


});