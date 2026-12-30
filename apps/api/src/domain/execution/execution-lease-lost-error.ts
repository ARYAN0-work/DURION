export class ExecutionLeaseLostError extends Error {
  constructor(executionId: string) {
    super(`Execution lease lost for execution ${executionId}`);
    this.name = 'ExecutionLeaseLostError';
  }
}
