import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import {
  connectRedis,
  disconnectRedis,
  redisClient,
} from '../../src/infrastructure/redis/redis-client.js';

import { redisService } from '../../src/infrastructure/redis/redis-service.js';
import { RedisExecutionLeaseManager } from '../../src/infrastructure/redis/redis-execution-lease-manager.js';

describe('RedisExecutionLeaseManager', () => {
  const manager = new RedisExecutionLeaseManager(redisService, 2);
  const executionId = `lease-test-${Date.now()}`;

  beforeAll(async () => {
    await connectRedis();
  });

  afterAll(async () => {
    await redisClient.del(`durion:execution:${executionId}:lease`);
    await disconnectRedis();
  });

  it('acquires an execution lease', async () => {
    const lease = await manager.acquire(executionId, 'worker-A');

    expect(lease).not.toBeNull();
    expect(lease?.executionId).toBe(executionId);
    expect(lease?.workerId).toBe('worker-A');
    expect(lease?.leaseToken).toBeTruthy();
  });

  it('does not allow another worker to acquire an active lease', async () => {
    const lease = await manager.acquire(`${executionId}-occupied`, 'worker-A');

    expect(lease).not.toBeNull();

    const secondLease = await manager.acquire(
      `${executionId}-occupied`,
      'worker-B',
    );

    expect(secondLease).toBeNull();

    await manager.release(lease!);
  });

  it('renews a lease owned by the caller', async () => {
    const lease = await manager.acquire(`${executionId}-renew`, 'worker-A');

    expect(lease).not.toBeNull();
    await expect(manager.renew(lease!)).resolves.toBe(true);

    await manager.release(lease!);
  });

  it('does not renew a lease using a different token', async () => {
    const lease = await manager.acquire(`${executionId}-wrong-renew`, 'worker-A');

    expect(lease).not.toBeNull();

    await expect(
      manager.renew({
        ...lease!,
        leaseToken: 'invalid-token',
      }),
    ).resolves.toBe(false);

    await manager.release(lease!);
  });

  it('releases a lease owned by the caller', async () => {
    const lease = await manager.acquire(`${executionId}-release`, 'worker-A');

    expect(lease).not.toBeNull();
    await expect(manager.release(lease!)).resolves.toBe(true);

    const nextLease = await manager.acquire(
      `${executionId}-release`,
      'worker-B',
    );

    expect(nextLease).not.toBeNull();

    await manager.release(nextLease!);
  });

  it('does not release another lease using a stale token', async () => {
    const lease = await manager.acquire(`${executionId}-stale`, 'worker-A');

    expect(lease).not.toBeNull();

    const released = await manager.release({
      ...lease!,
      leaseToken: 'stale-token',
    });

    expect(released).toBe(false);
    await expect(manager.renew(lease!)).resolves.toBe(true);

    await manager.release(lease!);
  });

  it('allows only one concurrent acquisition', async () => {
    const id = `${executionId}-concurrent`;

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        manager.acquire(id, `worker-${index}`),
      ),
    );

    const acquired = results.filter(
      (lease) => lease !== null,
    );

    expect(acquired).toHaveLength(1);

    await manager.release(acquired[0]!);
  });

  it('rejects invalid TTL values', () => {
    expect(
      () => new RedisExecutionLeaseManager(redisService, 0),
    ).toThrow('Execution lease TTL must be a positive integer');
  });
});
