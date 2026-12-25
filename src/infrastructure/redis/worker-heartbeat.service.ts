import type { WorkerHeartbeat } from '../../application/ports/worker-heartbeat.js';
import { RedisService } from './redis-service.js';

export class WorkerHeartbeatService implements WorkerHeartbeat {
  private readonly keyPrefix = 'durion:worker:';

  constructor(
    private readonly redis: RedisService,
    private readonly ttlSeconds = 30,
  ) {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new Error('Heartbeat TTL must be a positive integer');
    }
  }

  private getHeartbeatKey(workerId: string): string {
    if (!workerId.trim()) {
      throw new Error('Worker ID must not be empty');
    }

    return `${this.keyPrefix}${workerId}:heartbeat`;
  }

  async heartbeat(workerId: string): Promise<void> {
    const key = this.getHeartbeatKey(workerId);
    const timestamp = new Date().toISOString();

    await this.redis.set(key, timestamp, this.ttlSeconds);
  }

  async isAlive(workerId: string): Promise<boolean> {
    const key = this.getHeartbeatKey(workerId);

    return this.redis.exists(key);
  }

  async getLastHeartbeat(workerId: string): Promise<string | null> {
    const key = this.getHeartbeatKey(workerId);

    return this.redis.get(key);
  }

  async unregister(workerId: string): Promise<boolean> {
    const key = this.getHeartbeatKey(workerId);

    return this.redis.delete(key);
  }
}
