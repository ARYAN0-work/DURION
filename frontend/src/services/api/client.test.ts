import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';
import {
  getExecutionById,
  submitExecution,
} from '../../features/executions/services/executionsApi';
import {
  createApiClient,
  DEFAULT_API_TIMEOUT_MS,
  resolveApiBaseUrl,
} from './client';
import { ApiError, normalizeApiError } from './errors';

function createAxiosConfig(): InternalAxiosRequestConfig {
  return {
    headers: new AxiosHeaders(),
  };
}

describe('API client and error normalization', () => {
  it('resolves API base URL safely by trimming whitespace and trailing slashes', () => {
    expect(resolveApiBaseUrl('')).toBe('');
    expect(resolveApiBaseUrl('   ')).toBe('');
    expect(resolveApiBaseUrl('http://localhost:3000/')).toBe(
      'http://localhost:3000',
    );
    expect(resolveApiBaseUrl(' https://durion.example.com/// ')).toBe(
      'https://durion.example.com',
    );
  });

  it('configures timeout and JSON headers on Axios instance', () => {
    const client = createApiClient({ baseURL: 'http://localhost:3000/' });

    expect(client.defaults.baseURL).toBe('http://localhost:3000');
    expect(client.defaults.timeout).toBe(DEFAULT_API_TIMEOUT_MS);
    expect(client.defaults.headers['Content-Type']).toBe('application/json');
    expect(client.defaults.headers.Accept).toBe('application/json');
  });

  it('normalizes structured backend validation errors (400)', () => {
    const config = createAxiosConfig();
    const axiosError = new AxiosError(
      'Request failed with status code 400',
      'ERR_BAD_REQUEST',
      config,
      undefined,
      {
        status: 400,
        statusText: 'Bad Request',
        headers: new AxiosHeaders(),
        config,
        data: {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid request',
            details: [
              { path: 'workflowId', message: 'workflowId cannot be empty' },
            ],
          },
        },
      },
    );

    const normalized = normalizeApiError(axiosError);

    expect(normalized).toBeInstanceOf(ApiError);
    expect(normalized.status).toBe(400);
    expect(normalized.code).toBe('VALIDATION_ERROR');
    expect(normalized.kind).toBe('validation');
    expect(normalized.isClientError).toBe(true);
    expect(normalized.isRetryable).toBe(false);
    expect(normalized.details).toEqual([
      { path: 'workflowId', message: 'workflowId cannot be empty' },
    ]);
  });

  it('normalizes backend 404 WORKFLOW_NOT_FOUND and EXECUTION_NOT_FOUND errors', () => {
    const config = createAxiosConfig();
    const axiosError = new AxiosError(
      'Not Found',
      'ERR_BAD_REQUEST',
      config,
      undefined,
      {
        status: 404,
        statusText: 'Not Found',
        headers: new AxiosHeaders(),
        config,
        data: {
          error: {
            code: 'WORKFLOW_NOT_FOUND',
            message: 'Workflow not found: missing-wf',
          },
        },
      },
    );

    const normalized = normalizeApiError(axiosError);

    expect(normalized.status).toBe(404);
    expect(normalized.code).toBe('WORKFLOW_NOT_FOUND');
    expect(normalized.kind).toBe('not_found');
    expect(normalized.message).toBe('Workflow not found: missing-wf');
    expect(normalized.isRetryable).toBe(false);
  });

  it('normalizes non-JSON proxy 502 responses cleanly', () => {
    const config = createAxiosConfig();
    const axiosError = new AxiosError(
      'Bad Gateway',
      'ERR_BAD_RESPONSE',
      config,
      undefined,
      {
        status: 502,
        statusText: 'Bad Gateway',
        headers: new AxiosHeaders(),
        config,
        data: 'Bad Gateway',
      },
    );

    const normalized = normalizeApiError(axiosError);

    expect(normalized.status).toBe(502);
    expect(normalized.code).toBe('SERVICE_UNAVAILABLE');
    expect(normalized.kind).toBe('server');
    expect(normalized.isRetryable).toBe(true);
  });

  it('normalizes network and timeout errors', () => {
    const config = createAxiosConfig();
    const timeoutError = new AxiosError('timeout', 'ECONNABORTED', config);
    const networkError = new AxiosError('Network Error', 'ERR_NETWORK', config);

    const normalizedTimeout = normalizeApiError(timeoutError);
    const normalizedNetwork = normalizeApiError(networkError);

    expect(normalizedTimeout.kind).toBe('timeout');
    expect(normalizedTimeout.code).toBe('REQUEST_TIMEOUT');
    expect(normalizedTimeout.isRetryable).toBe(true);

    expect(normalizedNetwork.kind).toBe('network');
    expect(normalizedNetwork.code).toBe('NETWORK_ERROR');
    expect(normalizedNetwork.isRetryable).toBe(true);
  });

  it('submits and queries executions through the Axios interceptor pipeline', async () => {
    const executionId = '11111111-1111-4111-8111-111111111111';

    const client = createApiClient({
      baseURL: '',
    });

    client.defaults.adapter = async (config) => {
      if (config.method === 'post' && config.url === '/executions') {
        return {
          status: 202,
          statusText: 'Accepted',
          headers: new AxiosHeaders(),
          config,
          data: {
            executionId,
            status: 'PENDING',
          },
        };
      }

      if (config.method === 'get' && config.url === `/executions/${executionId}`) {
        throw new AxiosError(
          'Not Found',
          'ERR_BAD_REQUEST',
          config,
          undefined,
          {
            status: 404,
            statusText: 'Not Found',
            headers: new AxiosHeaders(),
            config,
            data: {
              error: {
                code: 'EXECUTION_NOT_FOUND',
                message: `Execution not found: ${executionId}`,
              },
            },
          },
        );
      }

      throw new Error(`Unexpected request: ${config.method} ${config.url}`);
    };

    const submitted = await submitExecution(
      { workflowId: 'example-workflow', context: { message: 'hi' } },
      client,
    );
    expect(submitted).toEqual({ executionId, status: 'PENDING' });

    await expect(getExecutionById(executionId, client)).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      code: 'EXECUTION_NOT_FOUND',
      kind: 'not_found',
    });
  });
});
