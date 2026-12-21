import { describe, expect, it } from 'vitest';

import { ConcurrencyLimiter } from '../../src/application/services/concurrency-limiter.js';

describe('ConcurrencyLimiter', () => {
  it('should enforce the maximum concurrency limit', async () => {
    const limiter = new ConcurrencyLimiter(2);

    let active = 0;
    let maximumActive = 0;

    const task = async (): Promise<void> => {
      active++;
      maximumActive = Math.max(maximumActive, active);

      await new Promise(resolve => setTimeout(resolve, 50));

      active--;
    };

    await Promise.all([
      limiter.run(task),
      limiter.run(task),
      limiter.run(task),
      limiter.run(task),
      limiter.run(task),
    ]);

    expect(maximumActive).toBe(2);
    expect(limiter.activeCount).toBe(0);
    expect(limiter.pendingCount).toBe(0);
  });

  it('should execute tasks and return their results', async () => {
    const limiter = new ConcurrencyLimiter(2);

    const result = await limiter.run(async () => {
      return 'success';
    });

    expect(result).toBe('success');
  });

  it('should propagate task failures', async () => {
    const limiter = new ConcurrencyLimiter(1);

    await expect(
      limiter.run(async () => {
        throw new Error('Task failed');
      }),
    ).rejects.toThrow('Task failed');
  });

  it('should continue processing after a task fails', async () => {
    const limiter = new ConcurrencyLimiter(1);

    const first = limiter.run(async () => {
      throw new Error('Failure');
    });

    const second = limiter.run(async () => 'success');

    await expect(first).rejects.toThrow('Failure');
    await expect(second).resolves.toBe('success');
  });

  it('should reject invalid concurrency limits', () => {
    expect(() => new ConcurrencyLimiter(0)).toThrow();
    expect(() => new ConcurrencyLimiter(-1)).toThrow();
    expect(() => new ConcurrencyLimiter(1.5)).toThrow();
  });
});
