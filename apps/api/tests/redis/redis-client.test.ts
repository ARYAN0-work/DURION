import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectRedis,
  disconnectRedis,
  redisClient,
} from '../../src/infrastructure/redis/redis-client.js';

describe('Redis client integration', () => {
  beforeAll(async () => {
    await connectRedis();
  });

  afterAll(async () => {
    await disconnectRedis();
  });

  it('connects successfully to Redis', () => {
    expect(redisClient.isReady).toBe(true);
  });

  it('handles repeated connection calls', async () => {
    await expect(connectRedis()).resolves.toBeUndefined();

    expect(redisClient.isReady).toBe(true);
  });

  it('executes Redis commands', async () => {
    const result = await redisClient.ping();

    expect(result).toBe('PONG');
  });

  it('stores and retrieves a value', async () => {
    await redisClient.set('durion:test:connection', 'working');

    const result = await redisClient.get('durion:test:connection');

    expect(result).toBe('working');

    await redisClient.del('durion:test:connection');
  });

  it('disconnects gracefully', async () => {
    await disconnectRedis();

    expect(redisClient.isOpen).toBe(false);
  });

  it('reconnects after disconnection', async () => {
    await connectRedis();

    expect(redisClient.isReady).toBe(true);

    expect(await redisClient.ping()).toBe('PONG');
  });
});
