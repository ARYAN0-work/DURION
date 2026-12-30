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
} from '../../src/infrastructure/redis/redis-client.js';

import { redisService } from '../../src/infrastructure/redis/redis-service.js';
import { WorkerHeartbeatService } from '../../src/infrastructure/redis/worker-heartbeat.service.js';

const heartbeatService = new WorkerHeartbeatService(redisService, 2);
const workerPrefix = `heartbeat-test-${Date.now()}`;

const workerId = (name: string) => `${workerPrefix}-${name}`;

describe('WorkerHeartbeatService integration', () => {
  beforeAll(async () => {
    await connectRedis();
  });

  afterAll(async () => {
    for (const name of [
      'basic',
      'refresh',
      'missing',
      'unregister',
      'expired',
      'timestamp',
    ]) {
      await heartbeatService.unregister(workerId(name));
    }

    await disconnectRedis();
  });

  it('registers a worker through its heartbeat', async () => {
    const id = workerId('basic');

    await heartbeatService.heartbeat(id);

    await expect(heartbeatService.isAlive(id)).resolves.toBe(true);
  });

  it('stores the last heartbeat timestamp', async () => {
    const id = workerId('timestamp');

    await heartbeatService.heartbeat(id);

    const timestamp = await heartbeatService.getLastHeartbeat(id);

    expect(timestamp).not.toBeNull();
    expect(Number.isNaN(Date.parse(timestamp!))).toBe(false);
  });

  it('refreshes an existing worker heartbeat', async () => {
    const id = workerId('refresh');

    await heartbeatService.heartbeat(id);

    await new Promise((resolve) => setTimeout(resolve, 1200));

    await heartbeatService.heartbeat(id);

    // The refreshed heartbeat should survive beyond the original expiry.
    await new Promise((resolve) => setTimeout(resolve, 1100));

    await expect(heartbeatService.isAlive(id)).resolves.toBe(true);
  });

  it('returns false for a worker without a heartbeat', async () => {
    await expect(
      heartbeatService.isAlive(workerId('missing')),
    ).resolves.toBe(false);
  });

  it('returns null when a worker has no heartbeat timestamp', async () => {
    await expect(
      heartbeatService.getLastHeartbeat(workerId('missing')),
    ).resolves.toBeNull();
  });

  it('automatically expires a worker heartbeat', async () => {
    const id = workerId('expired');

    await heartbeatService.heartbeat(id);

    await new Promise((resolve) => setTimeout(resolve, 2200));

    await expect(heartbeatService.isAlive(id)).resolves.toBe(false);
    await expect(heartbeatService.getLastHeartbeat(id)).resolves.toBeNull();
  });

  it('unregisters a worker explicitly', async () => {
    const id = workerId('unregister');

    await heartbeatService.heartbeat(id);

    await expect(heartbeatService.unregister(id)).resolves.toBe(true);
    await expect(heartbeatService.isAlive(id)).resolves.toBe(false);
  });

  it('returns false when unregistering an unknown worker', async () => {
    await expect(
      heartbeatService.unregister(workerId('unknown')),
    ).resolves.toBe(false);
  });

  it('rejects an empty worker ID', async () => {
    await expect(
      heartbeatService.heartbeat('   '),
    ).rejects.toThrow('Worker ID must not be empty');

    await expect(
      heartbeatService.isAlive(''),
    ).rejects.toThrow('Worker ID must not be empty');
  });

  it('rejects an invalid heartbeat TTL', () => {
    expect(
      () => new WorkerHeartbeatService(redisService, 0),
    ).toThrow('Heartbeat TTL must be a positive integer');

    expect(
      () => new WorkerHeartbeatService(redisService, 1.5),
    ).toThrow('Heartbeat TTL must be a positive integer');
  });
});
