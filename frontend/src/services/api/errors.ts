import axios from 'axios';

export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

export type ApiErrorKind =
  | 'validation'
  | 'not_found'
  | 'conflict'
  | 'server'
  | 'network'
  | 'timeout'
  | 'unknown';

export interface ApiErrorOptions {
  readonly message: string;
  readonly code: string;
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly details?: readonly ValidationIssue[];
  readonly cause?: unknown;
}

export class ApiError extends Error {
  readonly code: string;
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly details?: readonly ValidationIssue[];

  constructor(options: ApiErrorOptions) {
    super(options.message, { cause: options.cause });
    this.name = 'ApiError';
    this.code = options.code;
    this.kind = options.kind;
    this.status = options.status;
    this.details = options.details;
  }

  get isClientError(): boolean {
    return (
      this.status !== undefined &&
      this.status >= 400 &&
      this.status < 500
    );
  }

  get isRetryable(): boolean {
    return (
      this.kind === 'network' ||
      this.kind === 'timeout' ||
      (this.status !== undefined && this.status >= 500)
    );
  }
}

interface BackendErrorBody {
  readonly code: string;
  readonly message: string;
  readonly details?: readonly ValidationIssue[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseValidationDetails(
  raw: unknown,
): readonly ValidationIssue[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }

  const issues: ValidationIssue[] = [];

  for (const item of raw) {
    if (
      isRecord(item) &&
      typeof item.path === 'string' &&
      typeof item.message === 'string'
    ) {
      issues.push({
        path: item.path,
        message: item.message,
      });
    }
  }

  return issues.length > 0 ? issues : undefined;
}

function extractBackendErrorBody(data: unknown): BackendErrorBody | null {
  if (!isRecord(data) || !isRecord(data.error)) {
    return null;
  }

  const { code, message, details } = data.error;

  if (typeof code !== 'string' || typeof message !== 'string') {
    return null;
  }

  return {
    code,
    message,
    details: parseValidationDetails(details),
  };
}

function classifyHttpStatus(status: number): ApiErrorKind {
  if (status === 404) {
    return 'not_found';
  }

  if (status === 409) {
    return 'conflict';
  }

  if (status === 400 || status === 413 || status === 415) {
    return 'validation';
  }

  if (status >= 500) {
    return 'server';
  }

  return 'unknown';
}

export function normalizeApiError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }

  if (axios.isAxiosError(error)) {
    if (error.response) {
      const { status, data } = error.response;
      const backendError = extractBackendErrorBody(data);

      if (backendError) {
        return new ApiError({
          message: backendError.message,
          code: backendError.code,
          kind: classifyHttpStatus(status),
          status,
          details: backendError.details,
          cause: error,
        });
      }

      if (status === 502 || status === 503 || status === 504) {
        return new ApiError({
          message:
            'DURION backend is unavailable. Ensure the Express server is running.',
          code: 'SERVICE_UNAVAILABLE',
          kind: 'server',
          status,
          cause: error,
        });
      }

      if (status >= 500) {
        return new ApiError({
          message: `Unexpected server error (HTTP ${status}).`,
          code: 'SERVER_ERROR',
          kind: 'server',
          status,
          cause: error,
        });
      }

      return new ApiError({
        message: `Request failed with HTTP ${status}.`,
        code: 'HTTP_ERROR',
        kind: classifyHttpStatus(status),
        status,
        cause: error,
      });
    }

    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return new ApiError({
        message: 'Request timed out while waiting for the DURION backend.',
        code: 'REQUEST_TIMEOUT',
        kind: 'timeout',
        cause: error,
      });
    }

    return new ApiError({
      message:
        'Unable to reach the DURION API server. Check your connection and server status.',
      code: 'NETWORK_ERROR',
      kind: 'network',
      cause: error,
    });
  }

  if (error instanceof Error) {
    return new ApiError({
      message: error.message,
      code: 'UNEXPECTED_ERROR',
      kind: 'unknown',
      cause: error,
    });
  }

  return new ApiError({
    message: 'An unexpected error occurred.',
    code: 'UNKNOWN_ERROR',
    kind: 'unknown',
    cause: error,
  });
}
