import { redisClient } from './redis-client.js';

export class RedisService {
  async set(
    key: string,
    value: string,
    ttlSeconds?: number
  ): Promise<void> {
    if (
      ttlSeconds !== undefined &&
      (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0)
    ) {
      throw new Error('TTL must be a positive integer');
    }

    if (ttlSeconds !== undefined) {
      await redisClient.set(key, value, {
        EX: ttlSeconds,
      });

      return;
    }

    await redisClient.set(key, value);
  }

  async get(key: string): Promise<string | null> {
    return redisClient.get(key);
  }

  async delete(key: string): Promise<boolean> {
    const deleted = await redisClient.del(key);

    return deleted > 0;
  }

  async exists(key: string): Promise<boolean> {
    return (await redisClient.exists(key)) === 1;
  }

  async expire(key: string, ttlSeconds: number): Promise<boolean> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new Error('TTL must be a positive integer');
    }

    return (await redisClient.expire(key, ttlSeconds)) === 1;
  }

  async setIfAbsent(
    key: string,
    value: string,
    ttlSeconds: number
  ): Promise<boolean> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new Error('TTL must be a positive integer');
    }

    const result = await redisClient.set(key, value, {
      NX: true,
      EX: ttlSeconds,
    });

    return result === 'OK';
  }

  /**
   * Releases a lock only when the supplied owner token matches.
   *
   * The comparison and deletion execute atomically inside Redis.
   */
  async releaseIfOwner(
    key: string,
    ownerToken: string,
  ): Promise<boolean> {
    const script = `
      if redis.call('GET', KEYS[1]) == ARGV[1] then
        return redis.call('DEL', KEYS[1])
      end

      return 0
    `;

    const result = await redisClient.eval(script, {
      keys: [key],
      arguments: [ownerToken],
    });

    return Number(result) === 1;
  }

  /**
   * Extends a lock's TTL only when the supplied owner token matches.
   *
   * The comparison and expiry update execute atomically inside Redis.
   */
  async renewIfOwner(
    key: string,
    ownerToken: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new Error('TTL must be a positive integer');
    }

    const script = `
      if redis.call('GET', KEYS[1]) == ARGV[1] then
        return redis.call('EXPIRE', KEYS[1], ARGV[2])
      end

      return 0
    `;

    const result = await redisClient.eval(script, {
      keys: [key],
      arguments: [ownerToken, String(ttlSeconds)],
    });

    return Number(result) === 1;
  }

  async ping(): Promise<string> {
    return redisClient.ping();
  }
}

export const redisService = new RedisService();
