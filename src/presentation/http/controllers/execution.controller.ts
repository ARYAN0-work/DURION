import type { Request, Response } from 'express';

import type { CancellationRequestResult } from '../../../application/ports/execution.repository.js';
import type { ExecutionCancellationService } from '../../../application/services/execution-cancellation.service.js';
import type { ExecutionQueryService } from '../../../application/services/execution-query.service.js';
import type { ExecutionSubmissionService } from '../../../application/services/execution-submission.service.js';
import type { WorkflowExecution } from '../../../domain/execution/execution.types.js';

import { HttpError } from '../errors/http-error.js';
import {
  executionIdParamsSchema,
  submitExecutionBodySchema,
} from '../schemas/execution.schema.js';

export interface ExecutionStatusResponse {
  readonly executionId: string;
  readonly workflowId: string;
  readonly status: WorkflowExecution['status'];
  readonly currentStep: number;
  readonly context: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const CANCELLATION_RESPONSE_MAP: Record<
  Exclude<CancellationRequestResult, 'NOT_FOUND' | 'NOT_CANCELLABLE'>,
  {
    readonly statusCode: 200 | 202;
    readonly message: string;
    readonly status?: 'CANCELLED';
  }
> = {
  REQUESTED: {
    statusCode: 202,
    message: 'Cancellation request accepted',
  },
  ALREADY_REQUESTED: {
    statusCode: 202,
    message: 'Cancellation request has already been recorded',
  },
  ALREADY_CANCELLED: {
    statusCode: 200,
    status: 'CANCELLED',
    message: 'Execution is already cancelled',
  },
};

function toExecutionStatusResponse(
  execution: WorkflowExecution,
): ExecutionStatusResponse {
  return {
    executionId: execution.id,
    workflowId: execution.workflowId,
    status: execution.status,
    currentStep: execution.currentStep,
    context: execution.context,
    createdAt: execution.createdAt.toISOString(),
    updatedAt: execution.updatedAt.toISOString(),
  };
}

export class ExecutionController {
  constructor(
    private readonly submissionService: ExecutionSubmissionService,
    private readonly queryService: ExecutionQueryService,
    private readonly cancellationService: ExecutionCancellationService,
  ) {}

  submit = async (req: Request, res: Response): Promise<void> => {
    const { workflowId, context } = submitExecutionBodySchema.parse(req.body);

    const executionId = await this.submissionService.submit(
      workflowId,
      context,
    );

    res.status(202).json({
      executionId,
      status: 'PENDING',
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const { executionId } = executionIdParamsSchema.parse(req.params);

    const execution = await this.queryService.findById(executionId);

    if (!execution) {
      throw HttpError.notFound(
        `Execution not found: ${executionId}`,
        'EXECUTION_NOT_FOUND',
      );
    }

    res.status(200).json(toExecutionStatusResponse(execution));
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    const { executionId } = executionIdParamsSchema.parse(req.params);

    const result = await this.cancellationService.requestCancellation(
      executionId,
    );

    if (result === 'NOT_FOUND') {
      throw HttpError.notFound(
        `Execution not found: ${executionId}`,
        'EXECUTION_NOT_FOUND',
      );
    }

    if (result === 'NOT_CANCELLABLE') {
      throw HttpError.conflict(
        `Execution cannot be cancelled: ${executionId}`,
        'EXECUTION_NOT_CANCELLABLE',
      );
    }

    const mapped = CANCELLATION_RESPONSE_MAP[result];

    res.status(mapped.statusCode).json({
      executionId,
      result,
      ...(mapped.status ? { status: mapped.status } : {}),
      message: mapped.message,
    });
  };
}
