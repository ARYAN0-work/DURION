export class ExecutionOwnershipError extends Error {
  constructor(message = 'Execution ownership is no longer valid') {
    super(message);
    this.name = 'ExecutionOwnershipError';
  }
}
