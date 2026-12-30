import 'dotenv/config';

import { realpathSync } from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import type { Express } from 'express';
import type { Pool } from 'pg';

import { createApp } from './app.js';
import type { ExecutionLeaseManager } from './application/ports/execution-lease-manager.js';
import type { ExecutionRepository } from './application/ports/execution.repository.js';
import type { WorkerHeartbeat } from './application/ports/worker-heartbeat.js';
import { ExecutionCancellationService } from './application/services/execution-cancellation.service.js';
import { ExecutionQueryService } from './application/services/execution-query.service.js';
import { ExecutionSubmissionService } from './application/services/execution-submission.service.js';
import { ExecutionWorker } from './application/services/execution-worker.js';
import { WorkflowRegistry } from './application/services/workflow-registry.js';
import { WorkflowRunner } from './application/services/workflow-runner.js';
import {
  createDefaultWorkflows,
  registerWorkflows,
} from './application/workflows/default-workflows.js';
import { loadServerConfig, type ServerConfig } from './config/server-config.js';
import type { WorkflowDefinition } from './domain/workflow/workflow.types.js';
import { UUIDGenerator } from './infrastructure/identity/uuid-generator.js';
import { createLogger, type AppLogger } from './infrastructure/logging/logger.js';
import { pool as defaultPool } from './infrastructure/persistence/database.js';
import { PostgresExecutionRepository } from './infrastructure/persistence/postgres-execution.repository.js';
import {
  connectRedis as defaultConnectRedis,
  disconnectRedis as defaultDisconnectRedis,
} from './infrastructure/redis/redis-client.js';
import { RedisExecutionLeaseManager } from './infrastructure/redis/redis-execution-lease-manager.js';
import {
  redisService as defaultRedisService,
  type RedisService,
} from './infrastructure/redis/redis-service.js';
import { WorkerHeartbeatService } from './infrastructure/redis/worker-heartbeat.service.js';
import { SystemClock } from './infrastructure/time/system-clock.js';

export interface ServerInfrastructure {
  readonly pool: Pool;
  connectDatabase(): Promise<void>;
  closeDatabase(): Promise<void>;
  connectRedis(): Promise<void>;
  closeRedis(): Promise<void>;
  readonly redisService: RedisService;
}

export interface ServerOptions {
  readonly config?: Partial<ServerConfig>;
  readonly logger?: AppLogger;
  readonly workflows?: readonly WorkflowDefinition[];
  readonly includeDefaultWorkflows?: boolean;
  readonly registerSignalHandlers?: boolean;
  readonly infrastructure?: ServerInfrastructure;
  readonly createWorker?: (deps: {
    readonly repository: ExecutionRepository;
    readonly leaseManager: ExecutionLeaseManager;
    readonly heartbeat: WorkerHeartbeat;
    readonly registry: WorkflowRegistry;
    readonly runner: WorkflowRunner;
    readonly workerId: string;
    readonly config: ServerConfig;
    readonly logger: AppLogger;
  }) => ExecutionWorker;
  readonly createHttpServer?: (app: Express) => http.Server;
}

export interface ServerHandle {
  readonly app: Express;
  readonly httpServer: http.Server;
  readonly port: number;
  readonly worker: ExecutionWorker;
  readonly registry: WorkflowRegistry;
  shutdown(signal?: string): Promise<void>;
}

function createDefaultInfrastructure(): ServerInfrastructure {
  return {
    pool: defaultPool,
    async connectDatabase(): Promise<void> {
      await defaultPool.query('SELECT 1');
    },
    async closeDatabase(): Promise<void> {
      await defaultPool.end();
    },
    async connectRedis(): Promise<void> {
      await defaultConnectRedis();
      await defaultRedisService.ping();
    },
    async closeRedis(): Promise<void> {
      await defaultDisconnectRedis();
    },
    redisService: defaultRedisService,
  };
}

function listenHttpServer(
  server: http.Server,
  port: number,
  host: string,
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };

    const onListening = () => {
      server.off('error', onError);
      const address = server.address();

      if (!address || typeof address === 'string') {
        reject(new Error('HTTP server did not bind to a TCP port'));
        return;
      }

      resolve(address.port);
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

function closeHttpServer(server: http.Server): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });

    server.closeIdleConnections?.();
  });
}

export async function startServer(
  options: ServerOptions = {},
): Promise<ServerHandle> {
  const baseConfig = loadServerConfig();
  const config: ServerConfig = {
    ...baseConfig,
    ...options.config,
  };

  const logger =
    options.logger ??
    createLogger({
      level: config.logLevel,
    });

  const infrastructure =
    options.infrastructure ?? createDefaultInfrastructure();

  let databaseConnected = false;
  let redisConnected = false;
  let workerStarted = false;
  let httpListening = false;

  let httpClosed = false;
  let workerStopped = false;
  let redisClosed = false;
  let databaseClosed = false;

  let httpServer: http.Server | undefined;
  let worker: ExecutionWorker | undefined;
  let shutdownPromise: Promise<void> | undefined;

  let signalCleanup: (() => void) | undefined;

  const performCleanup = async (): Promise<void> => {
    const errors: unknown[] = [];

    try {
      let closeHttpError: unknown;
      let closeHttpPromise: Promise<void> | undefined;

      // Step 1: Stop accepting new HTTP connections immediately.
      if (httpServer && httpListening && !httpClosed) {
        closeHttpPromise = closeHttpServer(httpServer).catch((error: unknown) => {
          closeHttpError = error;
        });
      }

      // Steps 2 & 3: Stop worker from accepting new work and drain active tasks.
      if (worker && workerStarted && !workerStopped) {
        workerStopped = true;
        try {
          await worker.stop();
        } catch (error) {
          errors.push(error);
          logger.error({ err: error }, 'Error stopping execution worker');
        }
      }

      // Step 4: Wait for HTTP server close to finish.
      if (closeHttpPromise) {
        httpClosed = true;
        await closeHttpPromise;
        if (closeHttpError !== undefined) {
          errors.push(closeHttpError);
          logger.error({ err: closeHttpError }, 'Error closing HTTP server');
        }
      }

      // Step 5: Close Redis resources.
      if (redisConnected && !redisClosed) {
        redisClosed = true;
        try {
          await infrastructure.closeRedis();
        } catch (error) {
          errors.push(error);
          logger.error({ err: error }, 'Error closing Redis connection');
        }
      }

      // Step 6: Close PostgreSQL resources.
      if (databaseConnected && !databaseClosed) {
        databaseClosed = true;
        try {
          await infrastructure.closeDatabase();
        } catch (error) {
          errors.push(error);
          logger.error({ err: error }, 'Error closing PostgreSQL pool');
        }
      }

      if (errors.length === 1) {
        throw errors[0];
      }

      if (errors.length > 1) {
        throw new AggregateError(errors, 'Errors occurred during shutdown');
      }
    } finally {
      signalCleanup?.();
      signalCleanup = undefined;
    }
  };

  const shutdown = (signal?: string): Promise<void> => {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    logger.info({ signal }, 'Initiating graceful shutdown');

    shutdownPromise = performCleanup().then(() => {
      logger.info('DURION server shut down cleanly');
    });

    return shutdownPromise;
  };

  try {
    await infrastructure.connectDatabase();
    databaseConnected = true;

    await infrastructure.connectRedis();
    redisConnected = true;

    const repository = new PostgresExecutionRepository(infrastructure.pool);
    const leaseManager = new RedisExecutionLeaseManager(
      infrastructure.redisService,
      config.leaseTtlSeconds,
    );
    const heartbeat = new WorkerHeartbeatService(
      infrastructure.redisService,
      config.heartbeatTtlSeconds,
    );
    const clock = new SystemClock();
    const idGenerator = new UUIDGenerator();

    // Use one shared workflow registry across submission and worker.
    const registry = new WorkflowRegistry();

    if (options.includeDefaultWorkflows !== false) {
      registerWorkflows(registry, createDefaultWorkflows());
    }

    if (options.workflows && options.workflows.length > 0) {
      registerWorkflows(registry, options.workflows);
    }

    const runner = new WorkflowRunner(
      repository,
      clock,
      idGenerator,
      leaseManager,
      undefined,
      undefined,
      config.workerId,
    );

    const executionSubmissionService = new ExecutionSubmissionService(
      repository,
      registry,
      clock,
      idGenerator,
    );
    const executionQueryService = new ExecutionQueryService(repository);
    const executionCancellationService = new ExecutionCancellationService(
      repository,
    );

    worker = options.createWorker
      ? options.createWorker({
          repository,
          leaseManager,
          heartbeat,
          registry,
          runner,
          workerId: config.workerId,
          config,
          logger,
        })
      : new ExecutionWorker(
          repository,
          leaseManager,
          heartbeat,
          registry,
          runner,
          {
            workerId: config.workerId,
            maxConcurrency: config.maxConcurrency,
            pollIntervalMs: config.pollIntervalMs,
            batchSize: config.batchSize,
            heartbeatIntervalMs: config.heartbeatIntervalMs,
            onError: (error) => {
              logger.error({ err: error }, 'Execution worker error');
            },
          },
        );

    const app = createApp({
      executionSubmissionService,
      executionQueryService,
      executionCancellationService,
      logger,
      requestBodyLimit: config.requestBodyLimit,
    });

    httpServer = options.createHttpServer
      ? options.createHttpServer(app)
      : http.createServer(app);

    await worker.start();
    workerStarted = true;

    const boundPort = await listenHttpServer(
      httpServer,
      config.port,
      config.host,
    );
    httpListening = true;

    if (options.registerSignalHandlers !== false) {
      const handleSignal = (signal: NodeJS.Signals) => {
        logger.info({ signal }, 'Shutdown signal received');
        void shutdown(signal).catch((error: unknown) => {
          logger.error({ err: error, signal }, 'Graceful shutdown failed');
          process.exitCode = 1;
        });
      };

      const onSigint = () => handleSignal('SIGINT');
      const onSigterm = () => handleSignal('SIGTERM');

      process.on('SIGINT', onSigint);
      process.on('SIGTERM', onSigterm);

      signalCleanup = () => {
        process.off('SIGINT', onSigint);
        process.off('SIGTERM', onSigterm);
      };
    }

    logger.info(
      {
        port: boundPort,
        host: config.host,
        workerId: config.workerId,
      },
      'DURION server started',
    );

    return {
      app,
      httpServer,
      port: boundPort,
      worker,
      registry,
      shutdown,
    };
  } catch (error) {
    logger.error({ err: error }, 'Server startup failed; cleaning up resources');

    try {
      await performCleanup();
    } catch (cleanupError) {
      logger.error({ err: cleanupError }, 'Cleanup after startup failure failed');
    }

    throw error;
  }
}

function isMainModule(): boolean {
  const entrypoint = process.argv[1];

  if (!entrypoint) {
    return false;
  }

  try {
    return pathToFileURL(realpathSync(entrypoint)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startServer().catch(() => {
    process.exitCode = 1;
  });
}
