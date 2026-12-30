import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppLogger } from '../../../infrastructure/logging/logger.js';

export function createRequestLogger(logger: AppLogger): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs =
        Math.round((Number(process.hrtime.bigint() - startedAt) / 1_000_000) * 100) /
        100;

      const logContext = {
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs,
      };

      if (res.statusCode >= 500) {
        logger.error(logContext, 'HTTP request failed');
      } else if (res.statusCode >= 400) {
        logger.warn(logContext, 'HTTP client error');
      } else {
        logger.info(logContext, 'HTTP request completed');
      }
    });

    next();
  };
}
