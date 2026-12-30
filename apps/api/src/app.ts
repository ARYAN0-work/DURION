import express, { type Express } from 'express';
import helmet from 'helmet';

import type { ExecutionCancellationService } from './application/services/execution-cancellation.service.js';
import type { ExecutionQueryService } from './application/services/execution-query.service.js';
import type { ExecutionSubmissionService } from './application/services/execution-submission.service.js';
import { createLogger, type AppLogger } from './infrastructure/logging/logger.js';
import { ExecutionController } from './presentation/http/controllers/execution.controller.js';
import { createErrorHandler } from './presentation/http/middleware/error-handler.js';
import { notFoundHandler } from './presentation/http/middleware/not-found.js';
import { createRequestLogger } from './presentation/http/middleware/request-logger.js';
import { createExecutionRouter } from './presentation/http/routes/execution.routes.js';

export interface AppDependencies {
  readonly executionSubmissionService: ExecutionSubmissionService;
  readonly executionQueryService: ExecutionQueryService;
  readonly executionCancellationService: ExecutionCancellationService;
  readonly logger?: AppLogger;
  readonly requestBodyLimit?: string;
}

export function createApp(dependencies: AppDependencies): Express {
  const logger =
    dependencies.logger ??
    createLogger({
      enabled: process.env.NODE_ENV !== 'test',
    });

  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    express.json({
      limit: dependencies.requestBodyLimit ?? '100kb',
    }),
  );
  app.use(createRequestLogger(logger));

  const executionController = new ExecutionController(
    dependencies.executionSubmissionService,
    dependencies.executionQueryService,
    dependencies.executionCancellationService,
  );

  app.use('/executions', createExecutionRouter(executionController));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
