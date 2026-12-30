import { Router } from 'express';

import type { ExecutionController } from '../controllers/execution.controller.js';
import { asyncHandler } from '../middleware/async-handler.js';

export function createExecutionRouter(
  controller: ExecutionController,
): Router {
  const router = Router();

  router.post('/', asyncHandler(controller.submit));
  router.get('/:executionId', asyncHandler(controller.getById));
  router.post('/:executionId/cancel', asyncHandler(controller.cancel));

  return router;
}
