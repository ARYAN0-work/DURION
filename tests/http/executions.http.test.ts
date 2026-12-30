import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app.js';
import type { CancellationRequestResult } from '../../src/application/ports/execution.repository.js';
import type { ExecutionCancellationService } from '../../src/application/services/execution-cancellation.service.js';
import type { ExecutionQueryService } from '../../src/application/services/execution-query.service.js';
import type { ExecutionSubmissionService } from '../../src/application/services/execution-submission.service.js';
import { WorkflowNotFoundError } from '../../src/application/services/workflow-registry.js';
import type { WorkflowExecution } from '../../src/domain/execution/execution.types.js';
import type { AppLogger } from '../../src/infrastructure/logging/logger.js';

function createTestLogger(): AppLogger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createTestApp(overrides: {
  submit?: ExecutionSubmissionService['submit'];
  findById?: ExecutionQueryService['findById'];
  requestCancellation?: ExecutionCancellationService['requestCancellation'];
  requestBodyLimit?: string;
} = {}) {
  const logger = createTestLogger();

  const executionSubmissionService = {
    submit: vi.fn(
      overrides.submit ?? (async () => randomUUID()),
    ),
  } as unknown as ExecutionSubmissionService;

  const executionQueryService = {
    findById: vi.fn(
      overrides.findById ?? (async () => null),
    ),
  } as unknown as ExecutionQueryService;

  const executionCancellationService = {
    requestCancellation: vi.fn(
      overrides.requestCancellation ??
        (async (): Promise<CancellationRequestResult> => 'REQUESTED'),
    ),
  } as unknown as ExecutionCancellationService;

  const app = createApp({
    executionSubmissionService,
    executionQueryService,
    executionCancellationService,
    logger,
    requestBodyLimit: overrides.requestBodyLimit,
  });

  return {
    app,
    logger,
    executionSubmissionService,
    executionQueryService,
    executionCancellationService,
  };
}

describe('Executions HTTP API', () => {
  describe('POST /executions', () => {
    it('accepts a valid submission and returns HTTP 202 with PENDING status', async () => {
      const executionId = randomUUID();
      const { app, executionSubmissionService } = createTestApp({
        submit: async () => executionId,
      });

      const response = await request(app)
        .post('/executions')
        .send({
          workflowId: 'example-workflow',
          context: { userId: 'user-1', retries: 0 },
        });

      expect(response.status).toBe(202);
      expect(response.body).toEqual({
        executionId,
        status: 'PENDING',
      });
      expect(executionSubmissionService.submit).toHaveBeenCalledOnce();
      expect(executionSubmissionService.submit).toHaveBeenCalledWith(
        'example-workflow',
        { userId: 'user-1', retries: 0 },
      );
    });

    it('sets security headers and omits x-powered-by', async () => {
      const { app } = createTestApp();

      const response = await request(app)
        .post('/executions')
        .send({
          workflowId: 'example-workflow',
          context: {},
        });

      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['x-content-type-options']).toBe('nosniff');
    });

    it.each([
      { name: 'empty body', payload: {} },
      { name: 'missing workflowId', payload: { context: {} } },
      { name: 'blank workflowId', payload: { workflowId: '   ', context: {} } },
      { name: 'non-string workflowId', payload: { workflowId: 123, context: {} } },
      { name: 'missing context', payload: { workflowId: 'example-workflow' } },
      { name: 'null context', payload: { workflowId: 'example-workflow', context: null } },
      { name: 'array context', payload: { workflowId: 'example-workflow', context: [] } },
      { name: 'primitive context', payload: { workflowId: 'example-workflow', context: 'abc' } },
    ])('rejects $name with HTTP 400', async ({ payload }) => {
      const { app, executionSubmissionService } = createTestApp();

      const response = await request(app)
        .post('/executions')
        .send(payload);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request',
        },
      });
      expect(executionSubmissionService.submit).not.toHaveBeenCalled();
    });

    it('rejects malformed JSON request bodies with HTTP 400', async () => {
      const { app, executionSubmissionService } = createTestApp();

      const response = await request(app)
        .post('/executions')
        .set('Content-Type', 'application/json')
        .send('{invalid-json');

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON request body',
        },
      });
      expect(executionSubmissionService.submit).not.toHaveBeenCalled();
    });

    it('rejects payloads larger than the configured limit with HTTP 413', async () => {
      const { app } = createTestApp({ requestBodyLimit: '100b' });

      const response = await request(app)
        .post('/executions')
        .send({
          workflowId: 'example-workflow',
          context: { payload: 'a'.repeat(300) },
        });

      expect(response.status).toBe(413);
      expect(response.body).toEqual({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request payload too large',
        },
      });
    });

    it('returns HTTP 404 when the workflow is not registered', async () => {
      const { app } = createTestApp({
        submit: async (workflowId) => {
          throw new WorkflowNotFoundError(workflowId);
        },
      });

      const response = await request(app)
        .post('/executions')
        .send({
          workflowId: 'unknown-workflow',
          context: {},
        });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: {
          code: 'WORKFLOW_NOT_FOUND',
          message: 'Workflow not found: unknown-workflow',
        },
      });
    });
  });

  describe('GET /executions/:executionId', () => {
    it('returns execution details when found', async () => {
      const executionId = randomUUID();
      const createdAt = new Date('2026-01-01T10:00:00.000Z');
      const updatedAt = new Date('2026-01-01T10:01:00.000Z');

      const execution: WorkflowExecution & {
        workerId?: string;
        fencingToken?: string;
      } = {
        id: executionId,
        workflowId: 'example-workflow',
        status: 'COMPLETED',
        currentStep: 1,
        context: { key: 'value', processed: true },
        createdAt,
        updatedAt,
      };

      const { app, executionQueryService } = createTestApp({
        findById: async () => execution,
      });

      const response = await request(app).get(`/executions/${executionId}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        executionId,
        workflowId: 'example-workflow',
        status: 'COMPLETED',
        currentStep: 1,
        context: { key: 'value', processed: true },
        createdAt: createdAt.toISOString(),
        updatedAt: updatedAt.toISOString(),
      });
      expect(response.body.workerId).toBeUndefined();
      expect(response.body.fencingToken).toBeUndefined();
      expect(executionQueryService.findById).toHaveBeenCalledWith(executionId);
    });

    it('returns HTTP 400 when executionId is not a valid UUID', async () => {
      const { app, executionQueryService } = createTestApp();

      const response = await request(app).get('/executions/not-a-uuid');

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request',
        },
      });
      expect(executionQueryService.findById).not.toHaveBeenCalled();
    });

    it('returns HTTP 404 when the execution does not exist', async () => {
      const executionId = randomUUID();
      const { app } = createTestApp({
        findById: async () => null,
      });

      const response = await request(app).get(`/executions/${executionId}`);

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: {
          code: 'EXECUTION_NOT_FOUND',
          message: `Execution not found: ${executionId}`,
        },
      });
    });
  });

  describe('POST /executions/:executionId/cancel', () => {
    it('returns HTTP 202 for REQUESTED without claiming CANCELLED status', async () => {
      const executionId = randomUUID();
      const { app, executionCancellationService } = createTestApp({
        requestCancellation: async () => 'REQUESTED',
      });

      const response = await request(app)
        .post(`/executions/${executionId}/cancel`);

      expect(response.status).toBe(202);
      expect(response.body).toEqual({
        executionId,
        result: 'REQUESTED',
        message: 'Cancellation request accepted',
      });
      expect(response.body.status).toBeUndefined();
      expect(
        executionCancellationService.requestCancellation,
      ).toHaveBeenCalledWith(executionId);
    });

    it('returns HTTP 202 for ALREADY_REQUESTED without claiming CANCELLED status', async () => {
      const executionId = randomUUID();
      const { app } = createTestApp({
        requestCancellation: async () => 'ALREADY_REQUESTED',
      });

      const response = await request(app)
        .post(`/executions/${executionId}/cancel`);

      expect(response.status).toBe(202);
      expect(response.body).toEqual({
        executionId,
        result: 'ALREADY_REQUESTED',
        message: 'Cancellation request has already been recorded',
      });
      expect(response.body.status).toBeUndefined();
    });

    it('returns HTTP 200 for ALREADY_CANCELLED', async () => {
      const executionId = randomUUID();
      const { app } = createTestApp({
        requestCancellation: async () => 'ALREADY_CANCELLED',
      });

      const response = await request(app)
        .post(`/executions/${executionId}/cancel`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        executionId,
        result: 'ALREADY_CANCELLED',
        status: 'CANCELLED',
        message: 'Execution is already cancelled',
      });
    });

    it('returns HTTP 404 for NOT_FOUND', async () => {
      const executionId = randomUUID();
      const { app } = createTestApp({
        requestCancellation: async () => 'NOT_FOUND',
      });

      const response = await request(app)
        .post(`/executions/${executionId}/cancel`);

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: {
          code: 'EXECUTION_NOT_FOUND',
          message: `Execution not found: ${executionId}`,
        },
      });
    });

    it('returns HTTP 409 for NOT_CANCELLABLE', async () => {
      const executionId = randomUUID();
      const { app } = createTestApp({
        requestCancellation: async () => 'NOT_CANCELLABLE',
      });

      const response = await request(app)
        .post(`/executions/${executionId}/cancel`);

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        error: {
          code: 'EXECUTION_NOT_CANCELLABLE',
          message: `Execution cannot be cancelled: ${executionId}`,
        },
      });
    });

    it('returns HTTP 400 when executionId is not a valid UUID', async () => {
      const { app, executionCancellationService } = createTestApp();

      const response = await request(app).post('/executions/bad-id/cancel');

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        error: {
          code: 'VALIDATION_ERROR',
        },
      });
      expect(
        executionCancellationService.requestCancellation,
      ).not.toHaveBeenCalled();
    });
  });

  describe('Centralized error and not-found handling', () => {
    it('returns HTTP 404 with consistent JSON error for unknown routes', async () => {
      const { app } = createTestApp();

      const response = await request(app).get('/unknown-route');

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: {
          code: 'ROUTE_NOT_FOUND',
          message: 'Route not found: GET /unknown-route',
        },
      });
    });

    it('logs unexpected errors and masks SQL details and stack traces with HTTP 500', async () => {
      const executionId = randomUUID();
      const sensitiveError = new Error(
        'relation "workflow_executions" failed: password=secret',
      );

      const { app, logger } = createTestApp({
        findById: async () => {
          throw sensitiveError;
        },
      });

      const response = await request(app).get(`/executions/${executionId}`);

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error',
        },
      });
      expect(JSON.stringify(response.body)).not.toContain('workflow_executions');
      expect(JSON.stringify(response.body)).not.toContain('secret');
      expect(JSON.stringify(response.body)).not.toContain('stack');
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          err: sensitiveError,
          method: 'GET',
          path: `/executions/${executionId}`,
        }),
        'Unhandled HTTP request error',
      );
    });
  });
});
