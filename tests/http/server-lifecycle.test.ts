import http from 'node:http';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExecutionWorker } from '../../src/application/services/execution-worker.js';
import type { AppLogger } from '../../src/infrastructure/logging/logger.js';
import type { RedisService } from '../../src/infrastructure/redis/redis-service.js';
import {
  startServer,
  type ServerHandle,
  type ServerInfrastructure,
} from '../../src/server.js';

function createSilentLogger(): AppLogger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createFakeInfrastructure(events: string[] = []): ServerInfrastructure {
  const pool = {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(),
    end: vi.fn(async () => {
      events.push('db:close');
    }),
  } as unknown as Pool;

  const redisService = {
    set: vi.fn(async () => {}),
    get: vi.fn(async () => null),
    delete: vi.fn(async () => true),
    exists: vi.fn(async () => false),
    expire: vi.fn(async () => true),
    setIfAbsent: vi.fn(async () => true),
    releaseIfOwner: vi.fn(async () => true),
    renewIfOwner: vi.fn(async () => true),
    ping: vi.fn(async () => 'PONG'),
  } as unknown as RedisService;

  return {
    pool,
    async connectDatabase() {
      events.push('db:connect');
    },
    async closeDatabase() {
      events.push('db:close');
    },
    async connectRedis() {
      events.push('redis:connect');
    },
    async closeRedis() {
      events.push('redis:close');
    },
    redisService,
  };
}

describe('App import and server lifecycle', () => {
  const handlesToCleanup: ServerHandle[] = [];

  afterEach(async () => {
    while (handlesToCleanup.length > 0) {
      const handle = handlesToCleanup.pop()!;
      await handle.shutdown().catch(() => {});
    }
  });

  it('importing app.ts does not start an HTTP server, worker, or infrastructure connection', async () => {
    vi.resetModules();

    const { ExecutionWorker } = await import(
      '../../src/application/services/execution-worker.js'
    );
    const { pool } = await import(
      '../../src/infrastructure/persistence/database.js'
    );
    const { redisClient } = await import(
      '../../src/infrastructure/redis/redis-client.js'
    );

    const createServerSpy = vi.spyOn(http, 'createServer');
    const workerStartSpy = vi.spyOn(ExecutionWorker.prototype, 'start');
    const poolConnectSpy = vi.spyOn(pool, 'connect');
    const poolQuerySpy = vi.spyOn(pool, 'query');
    const redisConnectSpy = vi.spyOn(redisClient, 'connect');

    try {
      const appModule = await import('../../src/app.js');

      expect(typeof appModule.createApp).toBe('function');
      expect(createServerSpy).not.toHaveBeenCalled();
      expect(workerStartSpy).not.toHaveBeenCalled();
      expect(poolConnectSpy).not.toHaveBeenCalled();
      expect(poolQuerySpy).not.toHaveBeenCalled();
      expect(redisConnectSpy).not.toHaveBeenCalled();
      expect(redisClient.isOpen).toBe(false);
    } finally {
      createServerSpy.mockRestore();
      workerStartSpy.mockRestore();
      poolConnectSpy.mockRestore();
      poolQuerySpy.mockRestore();
      redisConnectSpy.mockRestore();
    }
  });

  it('initializes resources in order, shares one registry, and shuts down idempotently in order', async () => {
    const events: string[] = [];
    const infrastructure = createFakeInfrastructure(events);

    let capturedSubmissionRegistry: unknown;
    let capturedWorkerRegistry: unknown;

    const fakeWorker = {
      start: vi.fn(async () => {
        events.push('worker:start');
      }),
      stop: vi.fn(async () => {
        events.push('worker:stop');
      }),
    } as unknown as ExecutionWorker;

    let trackedHttpServer: http.Server | undefined;

    const handle = await startServer({
      config: {
        port: 0,
        host: '127.0.0.1',
        workerId: 'lifecycle-worker-1',
      },
      logger: createSilentLogger(),
      registerSignalHandlers: false,
      infrastructure,
      createWorker: ({ registry }) => {
        capturedWorkerRegistry = registry;
        return fakeWorker;
      },
      createHttpServer: (app) => {
        const server = http.createServer(app);
        trackedHttpServer = server;

        const originalListen = server.listen.bind(server);
        server.listen = ((...args: Parameters<http.Server['listen']>) => {
          events.push('http:listen');
          return originalListen(...args);
        }) as http.Server['listen'];

        const originalClose = server.close.bind(server);
        server.close = ((cb?: (err?: Error) => void) => {
          events.push('http:close-initiated');
          return originalClose((err?: Error) => {
            events.push('http:closed');
            cb?.(err);
          });
        }) as http.Server['close'];

        return server;
      },
    });

    handlesToCleanup.push(handle);
    capturedSubmissionRegistry = handle.registry;

    expect(handle.port).toBeGreaterThan(0);
    expect(capturedWorkerRegistry).toBe(capturedSubmissionRegistry);
    expect(handle.registry.has('example-workflow')).toBe(true);
    expect(events).toEqual([
      'db:connect',
      'redis:connect',
      'worker:start',
      'http:listen',
    ]);

    await Promise.all([
      handle.shutdown('SIGTERM'),
      handle.shutdown('SIGINT'),
    ]);
    await handle.shutdown('SIGTERM');

    expect(fakeWorker.stop).toHaveBeenCalledTimes(1);
    expect(trackedHttpServer?.listening).toBe(false);
    expect(events).toEqual([
      'db:connect',
      'redis:connect',
      'worker:start',
      'http:listen',
      'http:close-initiated',
      'worker:stop',
      'http:closed',
      'redis:close',
      'db:close',
    ]);
  });

  it('cleans up initialized resources if worker startup fails', async () => {
    const events: string[] = [];
    const infrastructure = createFakeInfrastructure(events);

    const failingWorker = {
      start: vi.fn(async () => {
        events.push('worker:start-fail');
        throw new Error('Worker registration failed');
      }),
      stop: vi.fn(async () => {
        events.push('worker:stop');
      }),
    } as unknown as ExecutionWorker;

    await expect(
      startServer({
        config: {
          port: 0,
          host: '127.0.0.1',
          workerId: 'failing-worker',
        },
        logger: createSilentLogger(),
        registerSignalHandlers: false,
        infrastructure,
        createWorker: () => failingWorker,
      }),
    ).rejects.toThrow('Worker registration failed');

    expect(failingWorker.stop).not.toHaveBeenCalled();
    expect(events).toEqual([
      'db:connect',
      'redis:connect',
      'worker:start-fail',
      'redis:close',
      'db:close',
    ]);
  });

  it('stops worker and closes Redis and DB if HTTP server listen fails', async () => {
    const events: string[] = [];
    const infrastructure = createFakeInfrastructure(events);

    const fakeWorker = {
      start: vi.fn(async () => {
        events.push('worker:start');
      }),
      stop: vi.fn(async () => {
        events.push('worker:stop');
      }),
    } as unknown as ExecutionWorker;

    const blocker = http.createServer();
    await new Promise<void>((resolve) => {
      blocker.listen(0, '127.0.0.1', () => resolve());
    });
    const address = blocker.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP port for blocker server');
    }

    try {
      await expect(
        startServer({
          config: {
            port: address.port,
            host: '127.0.0.1',
            workerId: 'port-conflict-worker',
          },
          logger: createSilentLogger(),
          registerSignalHandlers: false,
          infrastructure,
          createWorker: () => fakeWorker,
        }),
      ).rejects.toThrow();

      expect(fakeWorker.stop).toHaveBeenCalledTimes(1);
      expect(events).toEqual([
        'db:connect',
        'redis:connect',
        'worker:start',
        'worker:stop',
        'redis:close',
        'db:close',
      ]);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it('does not close resources multiple times when an error occurs during shutdown', async () => {
    const closeRedis = vi.fn(async () => {});
    const closeDatabase = vi.fn(async () => {});
    const infrastructure: ServerInfrastructure = {
      ...createFakeInfrastructure(),
      closeRedis,
      closeDatabase,
    };

    const failingStopWorker = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {
        throw new Error('Worker stop failed');
      }),
    } as unknown as ExecutionWorker;

    const handle = await startServer({
      config: {
        port: 0,
        host: '127.0.0.1',
        workerId: 'shutdown-error-worker',
      },
      logger: createSilentLogger(),
      registerSignalHandlers: false,
      infrastructure,
      createWorker: () => failingStopWorker,
    });

    await expect(handle.shutdown()).rejects.toThrow('Worker stop failed');
    await expect(handle.shutdown()).rejects.toThrow('Worker stop failed');

    expect(failingStopWorker.stop).toHaveBeenCalledTimes(1);
    expect(closeRedis).toHaveBeenCalledTimes(1);
    expect(closeDatabase).toHaveBeenCalledTimes(1);
    expect(handle.httpServer.listening).toBe(false);
  });

  it('handles SIGTERM and cleans up signal listeners after shutdown', async () => {
    const initialSigintCount = process.listenerCount('SIGINT');
    const initialSigtermCount = process.listenerCount('SIGTERM');

    const closeRedis = vi.fn(async () => {});
    const closeDatabase = vi.fn(async () => {});
    const infrastructure: ServerInfrastructure = {
      ...createFakeInfrastructure(),
      closeRedis,
      closeDatabase,
    };

    const fakeWorker = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
    } as unknown as ExecutionWorker;

    const handle = await startServer({
      config: {
        port: 0,
        host: '127.0.0.1',
        workerId: 'signal-worker',
      },
      logger: createSilentLogger(),
      registerSignalHandlers: true,
      infrastructure,
      createWorker: () => fakeWorker,
    });

    expect(process.listenerCount('SIGINT')).toBe(initialSigintCount + 1);
    expect(process.listenerCount('SIGTERM')).toBe(initialSigtermCount + 1);

    process.emit('SIGTERM', 'SIGTERM');

    await vi.waitFor(() => {
      expect(closeDatabase).toHaveBeenCalledTimes(1);
    });

    expect(fakeWorker.stop).toHaveBeenCalledTimes(1);
    expect(closeRedis).toHaveBeenCalledTimes(1);
    expect(handle.httpServer.listening).toBe(false);
    expect(process.listenerCount('SIGINT')).toBe(initialSigintCount);
    expect(process.listenerCount('SIGTERM')).toBe(initialSigtermCount);
  });

  it('stops accepting new HTTP connections while draining in-flight requests and worker tasks', async () => {
    let releaseQuery!: () => void;
    let queryStartedResolve!: () => void;
    const queryStarted = new Promise<void>((resolve) => {
      queryStartedResolve = resolve;
    });
    const queryGate = new Promise<void>((resolve) => {
      releaseQuery = resolve;
    });

    let releaseWorkerStop!: () => void;
    const workerStopGate = new Promise<void>((resolve) => {
      releaseWorkerStop = resolve;
    });

    const baseInfra = createFakeInfrastructure();
    const pool = {
      query: vi.fn(async () => {
        queryStartedResolve();
        await queryGate;
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(),
      end: vi.fn(async () => {}),
    } as unknown as Pool;

    const fakeWorker = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {
        await workerStopGate;
      }),
    } as unknown as ExecutionWorker;

    const handle = await startServer({
      config: {
        port: 0,
        host: '127.0.0.1',
        workerId: 'drain-worker',
      },
      logger: createSilentLogger(),
      registerSignalHandlers: false,
      infrastructure: {
        ...baseInfra,
        pool,
      },
      createWorker: () => fakeWorker,
    });

    handlesToCleanup.push(handle);

    const executionId = '11111111-1111-4111-8111-111111111111';
    const inFlightRequest = fetch(
      `http://127.0.0.1:${handle.port}/executions/${executionId}`,
      { headers: { Connection: 'close' } },
    );

    await queryStarted;

    const shutdownPromise = handle.shutdown('SIGTERM');

    // New connections must be rejected once shutdown has started.
    await expect(
      fetch(`http://127.0.0.1:${handle.port}/executions/${executionId}`, {
        headers: { Connection: 'close' },
      }),
    ).rejects.toThrow();

    // Release the in-flight request while DB is still open.
    releaseQuery();
    const inFlightResponse = await inFlightRequest;
    expect(inFlightResponse.status).toBe(404);

    // Release the worker drain to complete shutdown.
    releaseWorkerStop();
    await shutdownPromise;
    expect(handle.httpServer.listening).toBe(false);
  });
});
