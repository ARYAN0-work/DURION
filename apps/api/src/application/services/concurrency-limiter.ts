export class ConcurrencyLimiter {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(
    private readonly maxConcurrency: number,
  ) {
    if (
      !Number.isInteger(maxConcurrency) ||
      maxConcurrency < 1
    ) {
      throw new Error('Concurrency limit must be a positive integer');
    }
  }

  get activeCount(): number {
    return this.active;
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  get availableCapacity(): number {
    return this.maxConcurrency - this.active - this.queue.length;
  }

  run<T>(task: () => Promise<T> | T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(() => {
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            this.active--;
            this.drain();
          });
      });

      this.drain();
    });
  }

  private drain(): void {
    while (
      this.active < this.maxConcurrency &&
      this.queue.length > 0
    ) {
      const task = this.queue.shift()!;

      this.active++;
      task();
    }
  }
}
