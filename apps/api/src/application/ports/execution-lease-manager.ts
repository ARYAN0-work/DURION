import type { ExecutionLease } from '../../domain/execution/execution-lease.js';

export interface ExecutionLeaseManager {
  readonly renewalIntervalMs: number;

  acquire(
    executionId: string,
    workerId: string,
  ): Promise<ExecutionLease | null>;

  renew(lease: ExecutionLease): Promise<boolean>;

  release(lease: ExecutionLease): Promise<boolean>;
}
