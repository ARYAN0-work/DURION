import type { ExecutionOwnership } from '../../domain/execution/execution-ownership.js';
import type {
  WorkflowExecution,
  StepExecution,
} from '../../domain/execution/execution.types.js';

export interface ClaimedExecution {
  execution: WorkflowExecution;
  ownership: ExecutionOwnership;
}

export interface ExecutionRecoveryCursor {
  readonly createdAt: Date;
  readonly id: string;
}

export type CancellationRequestResult =
  | 'REQUESTED'
  | 'ALREADY_REQUESTED'
  | 'ALREADY_CANCELLED'
  | 'NOT_FOUND'
  | 'NOT_CANCELLABLE';

export interface ExecutionRepository {
  claimExecution(
    executionId: string,
    workerId: string
  ): Promise<ExecutionOwnership | null>;

  claimPendingExecution(
    executionId: string,
    workerId: string
  ): Promise<ClaimedExecution | null>;

  reclaimExecution(
    executionId: string,
    workerId: string
  ): Promise<ClaimedExecution | null>;

  createExecution(execution: WorkflowExecution): Promise<void>;

  findExecutionById(
    id: string
  ): Promise<WorkflowExecution | null>;

  findPendingExecutions(limit: number): Promise<WorkflowExecution[]>;

  findRunningExecutions(
    limit: number,
    cursor?: ExecutionRecoveryCursor
  ): Promise<WorkflowExecution[]>;

  createStepExecution(step: StepExecution, ownership: ExecutionOwnership): Promise<void>;

  markStepRunning(
    executionId: string,
    stepId: string,
    input: Record<string, unknown>,
    ownership: ExecutionOwnership
  ): Promise<void>;

  completeStep(
    step: Extract<StepExecution, { status: 'COMPLETED' }>,
    nextStep: number,
    updatedContext: Record<string, unknown>,
    ownership: ExecutionOwnership
  ): Promise<void>;

  completeExecution(executionId: string, ownership: ExecutionOwnership): Promise<void>;

  findCancellationRequestedExecutions(executionIds: string[]): Promise<string[]>;

  requestCancellation(
    executionId: string
  ): Promise<CancellationRequestResult>;

  finalizeCancellation(
    executionId: string,
    ownership: ExecutionOwnership
  ): Promise<void>;

  cancelExecution(executionId: string): Promise<void>;

  recordStepRetry(
    executionId: string,
    stepId: string,
    error: string,
    ownership: ExecutionOwnership
  ): Promise<number>;

  recoverRunningStep(
    executionId: string,
    stepId: string,
    ownership: ExecutionOwnership
  ): Promise<number>;

  failStep(
    executionId: string,
    stepId: string,
    error: string,
    ownership: ExecutionOwnership
  ): Promise<void>;

  findStepExecutions(
    executionId: string
  ): Promise<StepExecution[]>;
}