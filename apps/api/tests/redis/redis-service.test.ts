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

const prefix = `durion:test:service:${Date.now()}`;

const key = (name: string) => `${prefix}:${name}`;

describe('RedisService integration', () => {
  beforeAll(async () => {
    await connectRedis();
  });

  afterAll(async () => {
    const matchingKeys = await redisClient.keys(`${prefix}:*`);

    if (matchingKeys.length > 0) {
      await redisClient.del(matchingKeys);
    }

    await disconnectRedis();
  });

  it('stores and retrieves a value', async () => {
    await redisService.set(key('basic'), 'hello');

    await expect(redisService.get(key('basic'))).resolves.toBe('hello');
  });

  it('overwrites an existing value', async () => {
    await redisService.set(key('overwrite'), 'first');
    await redisService.set(key('overwrite'), 'second');

    await expect(redisService.get(key('overwrite'))).resolves.toBe('second');
  });

  it('returns null for a missing key', async () => {
    await expect(redisService.get(key('missing'))).resolves.toBeNull();
  });

  it('deletes an existing key', async () => {
    await redisService.set(key('delete'), 'value');

    await expect(redisService.delete(key('delete'))).resolves.toBe(true);
    await expect(redisService.get(key('delete'))).resolves.toBeNull();
  });

  it('returns false when deleting a missing key', async () => {
    await expect(redisService.delete(key('missing-delete'))).resolves.toBe(false);
  });

  it('checks whether a key exists', async () => {
    await redisService.set(key('exists'), 'value');

    await expect(redisService.exists(key('exists'))).resolves.toBe(true);
    await expect(redisService.exists(key('not-existing'))).resolves.toBe(false);
  });

  it('sets an expiry on an existing key', async () => {
    await redisService.set(key('expire'), 'value');

    await expect(redisService.expire(key('expire'), 10)).resolves.toBe(true);
  });

  it('returns false when expiring a missing key', async () => {
    await expect(redisService.expire(key('missing-expire'), 10)).resolves.toBe(false);
  });

  it('rejects invalid expiry durations', async () => {
    await expect(redisService.expire(key('invalid-expire'), 0)).rejects.toThrow(
      'TTL must be a positive integer',
    );

    await expect(redisService.expire(key('invalid-expire'), -1)).rejects.toThrow(
      'TTL must be a positive integer',
    );

    await expect(redisService.expire(key('invalid-expire'), 1.5)).rejects.toThrow(
      'TTL must be a positive integer',
    );
  });

  it('stores a value with a TTL', async () => {
    await redisService.set(key('set-ttl'), 'temporary', 10);

    await expect(redisService.get(key('set-ttl'))).resolves.toBe('temporary');
  });

  it('rejects non-positive TTL values in set', async () => {
    await expect(redisService.set(key('invalid-set-ttl'), 'value', 0)).rejects.toThrow(
      'TTL must be a positive integer',
    );

    await expect(redisService.set(key('invalid-set-ttl'), 'value', -1)).rejects.toThrow(
      'TTL must be a positive integer',
    );

    await expect(
      redisService.set(key('invalid-set-ttl'), 'value', 1.5),
    ).rejects.toThrow('TTL must be a positive integer');
  });

  it('automatically removes a key after its TTL expires', async () => {
    await redisService.set(key('auto-expire'), 'temporary', 1);

    await new Promise((resolve) => setTimeout(resolve, 1200));

    await expect(redisService.get(key('auto-expire'))).resolves.toBeNull();
  });

  it('acquires a key when it does not already exist', async () => {
    await expect(
      redisService.setIfAbsent(key('lock'), 'worker-1', 10),
    ).resolves.toBe(true);
  });

  it('does not overwrite a key that already exists', async () => {
    await redisService.set(key('occupied'), 'original');

    await expect(
      redisService.setIfAbsent(key('occupied'), 'replacement', 10),
    ).resolves.toBe(false);

    await expect(redisService.get(key('occupied'))).resolves.toBe('original');
  });

  it('rejects invalid TTL values for setIfAbsent', async () => {
    await expect(
      redisService.setIfAbsent(key('invalid-lock'), 'worker', 0),
    ).rejects.toThrow('TTL must be a positive integer');

    await expect(
      redisService.setIfAbsent(key('invalid-lock'), 'worker', 1.5),
    ).rejects.toThrow('TTL must be a positive integer');
  });

  it('allows only one caller to acquire the same key concurrently', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        redisService.setIfAbsent(
          key('concurrent-lock'),
          `worker-${index}`,
          10,
        ),
      ),
    );

    expect(attempts.filter(Boolean)).toHaveLength(1);
  });

  it('releases a lock when the owner token matches', async () => {
    const lockKey = key('release-owned');
    await redisService.setIfAbsent(lockKey, 'worker-A', 10);

    await expect(
      redisService.releaseIfOwner(lockKey, 'worker-A'),
    ).resolves.toBe(true);

    await expect(redisService.exists(lockKey)).resolves.toBe(false);
  });

  it('does not release a lock owned by another worker', async () => {
    const lockKey = key('release-foreign');
    await redisService.setIfAbsent(lockKey, 'worker-B', 10);

    await expect(
      redisService.releaseIfOwner(lockKey, 'worker-A'),
    ).resolves.toBe(false);

    await expect(redisService.get(lockKey)).resolves.toBe('worker-B');
  });

  it('returns false when releasing a missing lock', async () => {
    await expect(
      redisService.releaseIfOwner(key('release-missing'), 'worker-A'),
    ).resolves.toBe(false);
  });

  it('renews a lock when the owner token matches', async () => {
    const lockKey = key('renew-owned');
    await redisService.setIfAbsent(lockKey, 'worker-A', 2);

    await expect(
      redisService.renewIfOwner(lockKey, 'worker-A', 20),
    ).resolves.toBe(true);

    await expect(redisService.get(lockKey)).resolves.toBe('worker-A');
  });

  it('does not renew a lock owned by another worker', async () => {
    const lockKey = key('renew-foreign');
    await redisService.setIfAbsent(lockKey, 'worker-B', 10);

    await expect(
      redisService.renewIfOwner(lockKey, 'worker-A', 20),
    ).resolves.toBe(false);
  });

  it('returns false when renewing a missing lock', async () => {
    await expect(
      redisService.renewIfOwner(key('renew-missing'), 'worker-A', 20),
    ).resolves.toBe(false);
  });

  it('rejects invalid TTL values when renewing a lock', async () => {
    await expect(
      redisService.renewIfOwner(key('renew-invalid'), 'worker-A', 0),
    ).rejects.toThrow('TTL must be a positive integer');

    await expect(
      redisService.renewIfOwner(key('renew-invalid'), 'worker-A', 1.5),
    ).rejects.toThrow('TTL must be a positive integer');
  });

  it('does not allow an expired owner to release a replacement lock', async () => {
    const lockKey = key('expired-owner');

    await redisService.setIfAbsent(lockKey, 'worker-A', 1);
    await new Promise((resolve) => setTimeout(resolve, 1200));

    await redisService.setIfAbsent(lockKey, 'worker-B', 10);

    await expect(
      redisService.releaseIfOwner(lockKey, 'worker-A'),
    ).resolves.toBe(false);

    await expect(redisService.get(lockKey)).resolves.toBe('worker-B');
  });

  it('does not allow an expired owner to renew a replacement lock', async () => {
    const lockKey = key('expired-renewal');

    await redisService.setIfAbsent(lockKey, 'worker-A', 1);
    await new Promise((resolve) => setTimeout(resolve, 1200));

    await redisService.setIfAbsent(lockKey, 'worker-B', 10);

    await expect(
      redisService.renewIfOwner(lockKey, 'worker-A', 20),
    ).resolves.toBe(false);

    await expect(redisService.get(lockKey)).resolves.toBe('worker-B');
  });

  it('responds to health checks with PONG', async () => {
    await expect(redisService.ping()).resolves.toBe('PONG');
  });
});
