import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

import { WorkflowNotFoundError } from '../../../application/services/workflow-registry.js';
import type { AppLogger } from '../../../infrastructure/logging/logger.js';
import { HttpError } from '../errors/http-error.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasBodyParserMarker(
  error: unknown,
  status: number,
  type: string,
): boolean {
  if (!isRecord(error)) {
    return false;
  }

  return error.type === type || error.status === status;
}

export function createErrorHandler(logger: AppLogger): ErrorRequestHandler {
  return (
    err: unknown,
    req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    if (res.headersSent) {
      next(err);
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request',
          details: err.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      });
      return;
    }

    if (
      err instanceof SyntaxError &&
      hasBodyParserMarker(err, 400, 'entity.parse.failed')
    ) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON request body',
        },
      });
      return;
    }

    if (
      err instanceof Error &&
      hasBodyParserMarker(err, 413, 'entity.too.large')
    ) {
      res.status(413).json({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request payload too large',
        },
      });
      return;
    }

    if (
      err instanceof Error &&
      hasBodyParserMarker(err, 415, 'encoding.unsupported')
    ) {
      res.status(415).json({
        error: {
          code: 'UNSUPPORTED_ENCODING',
          message: 'Unsupported request encoding',
        },
      });
      return;
    }

    if (err instanceof WorkflowNotFoundError) {
      res.status(404).json({
        error: {
          code: 'WORKFLOW_NOT_FOUND',
          message: err.message,
        },
      });
      return;
    }

    if (err instanceof HttpError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
        },
      });
      return;
    }

    logger.error(
      {
        err,
        method: req.method,
        path: req.originalUrl,
      },
      'Unhandled HTTP request error',
    );

    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error',
      },
    });
  };
}
