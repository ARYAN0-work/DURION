export interface ExecutionLease {
  readonly executionId: string;
  readonly workerId: string;
  readonly leaseToken: string;
}
