import { describe, expect, it, vi } from 'vitest';
import { StepExecutor } from '../../src/application/services/step-executor.js';
import type { WorkflowStep } from '../../src/domain/workflow/workflow.types.js';

describe('StepExecutor', () => {
  const executor = new StepExecutor();

  it('should execute the supplied workflow step', async () => {
    const execute = vi.fn(async (context: { count: number }) => ({
      ...context,
      count: context.count + 1,
    }));

    const step: WorkflowStep<{ count: number }> = {
      id: 'step-1',
      name: 'Increment',
      execute,
    };

    const result = await executor.execute(step, { count: 1 });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ count: 2 });
  });

  it('should pass the execution context to the step', async () => {
    const context = { userId: 'user-1', count: 10 };

    const step: WorkflowStep<typeof context> = {
      id: 'step-1',
      name: 'Context Test',
      execute: vi.fn(async (input) => input),
    };

    await executor.execute(step, context);

    expect(step.execute).toHaveBeenCalledWith(
      expect.objectContaining(context),
      undefined,
    );
  });

  it('should forward the AbortSignal to the step', async () => {
    const controller = new AbortController();

    const step: WorkflowStep<{ count: number }> = {
      id: 'step-1',
      name: 'Signal Test',
      execute: vi.fn(async (context) => context),
    };

    await executor.execute(
      step,
      { count: 1 },
      controller.signal,
    );

    expect(step.execute).toHaveBeenCalledWith(
      expect.any(Object),
      controller.signal,
    );
  });

  it('should prevent the step from mutating the original context', async () => {
    const context = { count: 1 };

    const step: WorkflowStep<typeof context> = {
      id: 'step-1',
      name: 'Mutation Test',
      execute: async (input) => {
        input.count = 100;
        return input;
      },
    };

    const result = await executor.execute(step, context);

    expect(context.count).toBe(1);
    expect(result.count).toBe(100);
  });

  it('should return an isolated copy of the step output', async () => {
    const output = { count: 5 };

    const step: WorkflowStep<typeof output> = {
      id: 'step-1',
      name: 'Output Isolation',
      execute: async () => output,
    };

    const result = await executor.execute(step, { count: 1 });

    expect(result).toEqual(output);
    expect(result).not.toBe(output);

    result.count = 99;

    expect(output.count).toBe(5);
  });

  it('should propagate errors thrown by the workflow step', async () => {
    const error = new Error('Step execution failed');

    const step: WorkflowStep<{ count: number }> = {
      id: 'step-1',
      name: 'Failing Step',
      execute: async () => {
        throw error;
      },
    };

    await expect(
      executor.execute(step, { count: 1 }),
    ).rejects.toBe(error);
  });

  it('should complete when the step finishes before its timeout', async () => {
    const step: WorkflowStep<{ count: number }> = {
      id: 'step-1',
      name: 'Fast Step',
      timeoutMs: 1000,
      execute: async (context) => ({ ...context, count: context.count + 1 }),
    };

    await expect(
      executor.execute(step, { count: 1 }),
    ).resolves.toEqual({ count: 2 });
  });

  it('should reject when the step exceeds its timeout', async () => {
    const step: WorkflowStep<{ count: number }> = {
      id: 'step-1',
      name: 'Slow Step',
      timeoutMs: 20,
      execute: async () =>
        new Promise(() => {}),
    };

    await expect(
      executor.execute(step, { count: 1 }),
    ).rejects.toMatchObject({
      name: 'StepTimeoutError',
      stepId: 'step-1',
      timeoutMs: 20,
    });
  });

  it('should abort the step signal when its timeout expires', async () => {
    let receivedSignal: AbortSignal | undefined;

    const step: WorkflowStep<{ count: number }> = {
      id: 'step-1',
      name: 'Signal Timeout',
      timeoutMs: 20,
      execute: async (_context, signal) => {
        receivedSignal = signal;

        return new Promise(() => {});
      },
    };

    await expect(
      executor.execute(step, { count: 1 }),
    ).rejects.toBeInstanceOf(Error);

    expect(receivedSignal?.aborted).toBe(true);
  });

  it('should abort the step signal when the workflow is cancelled', async () => {
    const controller = new AbortController();
    let receivedSignal: AbortSignal | undefined;

    const step: WorkflowStep<{ count: number }> = {
      id: 'step-1',
      name: 'Workflow Cancellation',
      timeoutMs: 1000,
      execute: async (_context, signal) => {
        receivedSignal = signal;

        return new Promise(() => {});
      },
    };

    const execution = executor.execute(
      step,
      { count: 1 },
      controller.signal,
    );

    controller.abort();

    await expect(execution).rejects.toMatchObject({
      name: 'AbortError',
    });

    expect(receivedSignal?.aborted).toBe(true);
  });

  it('should preserve the original signal when no timeout is configured', async () => {
    const controller = new AbortController();

    const step: WorkflowStep<{ count: number }> = {
      id: 'step-1',
      name: 'No Timeout',
      execute: vi.fn(async (context) => context),
    };

    await executor.execute(step, { count: 1 }, controller.signal);

    expect(step.execute).toHaveBeenCalledWith(
      expect.any(Object),
      controller.signal,
    );
  });
});
