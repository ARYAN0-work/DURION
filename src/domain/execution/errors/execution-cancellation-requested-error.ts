export class ExecutionCancellationRequestedError extends Error {
  constructor(executionId: string) {
    super(`Execution ${executionId} has a pending cancellation request`);
    this.name = 'ExecutionCancellationRequestedError';
  }
}
