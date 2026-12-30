import 'dotenv/config';
import { createClient } from 'redis';

const redisHost = process.env.REDIS_HOST ?? 'localhost';
const redisPort = Number(process.env.REDIS_PORT ?? 6380);

if (!Number.isInteger(redisPort) || redisPort < 1 || redisPort > 65535) {
  throw new Error(`Invalid REDIS_PORT: ${process.env.REDIS_PORT}`);
}

export const redisClient = createClient({
  socket: {
    host: redisHost,
    port: redisPort,
    reconnectStrategy: (retries) => {
      if (retries > 10) {
        return new Error('Redis reconnection attempts exhausted');
      }

      return Math.min(retries * 100, 3000);
    },
  },
});

redisClient.on('error', (error) => {
  console.error('Redis client error:', error);
});

redisClient.on('connect', () => {
  console.log('Connecting to Redis...');
});

redisClient.on('ready', () => {
  console.log('Redis connection ready.');
});

redisClient.on('reconnecting', () => {
  console.log('Redis reconnecting...');
});

redisClient.on('end', () => {
  console.log('Redis connection closed.');
});

let connectionPromise: Promise<void> | null = null;

export async function connectRedis(): Promise<void> {
  if (redisClient.isReady) {
    return;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = redisClient.connect().then(() => undefined);

  try {
    await connectionPromise;
  } finally {
    connectionPromise = null;
  }
}

export async function disconnectRedis(): Promise<void> {
  if (connectionPromise) {
    await connectionPromise;
  }

  if (redisClient.isOpen) {
    await redisClient.quit();
  }
}
