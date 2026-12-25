import { randomUUID } from 'node:crypto';

import type { ExecutionLeaseManager } from '../../application/ports/execution-lease-manager.js';
import type { ExecutionLease } from '../../domain/execution/execution-lease.js';

import { RedisService } from './redis-service.js';

export class RedisExecutionLeaseManager implements ExecutionLeaseManager {
  private readonly keyPrefix = 'durion:execution:';
  readonly renewalIntervalMs: number;
  
  constructor(
    private readonly redis: RedisService,
    private readonly ttlSeconds = 30,
  ) {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new Error('Execution lease TTL must be a positive integer');
    }

    this.renewalIntervalMs = Math.max(1, Math.floor(ttlSeconds * 1000 / 3));
  }

  private getLeaseKey(executionId: string): string {
    if (!executionId.trim()) {
      throw new Error('Execution ID must not be empty');
    }

    return `${this.keyPrefix}${executionId}:lease`;
  }

  async acquire(
    executionId: string,
    workerId: string,
  ): Promise<ExecutionLease | null> {
    if (!workerId.trim()) {
      throw new Error('Worker ID must not be empty');
    }

    const lease: ExecutionLease = {
      executionId,
      workerId,
      leaseToken: randomUUID(),
    };

    const acquired = await this.redis.setIfAbsent(
      this.getLeaseKey(executionId),
      lease.leaseToken,
      this.ttlSeconds,
    );

    return acquired ? lease : null;
  }

  async renew(lease: ExecutionLease): Promise<boolean> {
    return this.redis.renewIfOwner(
      this.getLeaseKey(lease.executionId),
      lease.leaseToken,
      this.ttlSeconds,
    );
  }

  async release(lease: ExecutionLease): Promise<boolean> {
    return this.redis.releaseIfOwner(
      this.getLeaseKey(lease.executionId),
      lease.leaseToken,
    );
  }
}
