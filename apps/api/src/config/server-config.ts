import { randomUUID } from 'node:crypto';
import { z } from 'zod';

function intFromEnv(
  defaultValue: number,
  minValue: number,
  maxValue?: number,
) {
  let numberSchema = z.number().int().min(minValue);
  if (maxValue !== undefined) {
    numberSchema = numberSchema.max(maxValue);
  }

  return z.preprocess((value) => {
    if (value === undefined) {
      return defaultValue;
    }

    if (typeof value === 'string') {
      if (value.trim().length === 0) {
        return Number.NaN;
      }

      return Number(value);
    }

    return value;
  }, numberSchema);
}

const serverConfigSchema = z.object({
  port: intFromEnv(3000, 0, 65535),
  host: z
    .string()
    .refine((value) => value.trim().length > 0, 'HOST cannot be empty')
    .default('0.0.0.0'),
  workerId: z
    .string()
    .refine((value) => value.trim().length > 0, 'WORKER_ID cannot be empty')
    .optional(),
  maxConcurrency: intFromEnv(5, 1),
  pollIntervalMs: intFromEnv(1000, 1),
  batchSize: intFromEnv(10, 1),
  heartbeatIntervalMs: intFromEnv(10000, 1),
  leaseTtlSeconds: intFromEnv(30, 1),
  heartbeatTtlSeconds: intFromEnv(30, 1),
  requestBodyLimit: z
    .string()
    .refine((value) => value.trim().length > 0, 'HTTP_BODY_LIMIT cannot be empty')
    .default('100kb'),
  logLevel: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export interface ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly workerId: string;
  readonly maxConcurrency: number;
  readonly pollIntervalMs: number;
  readonly batchSize: number;
  readonly heartbeatIntervalMs: number;
  readonly leaseTtlSeconds: number;
  readonly heartbeatTtlSeconds: number;
  readonly requestBodyLimit: string;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
}

export function loadServerConfig(
  env: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const parsed = serverConfigSchema.parse({
    port: env.PORT,
    host: env.HOST,
    workerId: env.WORKER_ID,
    maxConcurrency: env.WORKER_MAX_CONCURRENCY,
    pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
    batchSize: env.WORKER_BATCH_SIZE,
    heartbeatIntervalMs: env.WORKER_HEARTBEAT_INTERVAL_MS,
    leaseTtlSeconds: env.EXECUTION_LEASE_TTL_SECONDS,
    heartbeatTtlSeconds: env.WORKER_HEARTBEAT_TTL_SECONDS,
    requestBodyLimit: env.HTTP_BODY_LIMIT,
    logLevel: env.LOG_LEVEL,
  });

  return {
    ...parsed,
    workerId:
      parsed.workerId ??
      `durion-worker-${process.pid}-${randomUUID().slice(0, 8)}`,
  };
}
