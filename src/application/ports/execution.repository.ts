import type { ExecutionOwnership } from '../../domain/execution/execution-ownership.js';
import type {
  WorkflowExecution,
  StepExecution,
} from '../../domain/execution/execution.types.js';

export interface ExecutionRepository {
  claimExecution(
    executionId: string,
    workerId: string
  ): Promise<ExecutionOwnership | null>;

  createExecution(execution: WorkflowExecution): Promise<void>;

  findExecutionById(
    id: string
  ): Promise<WorkflowExecution | null>;

  createStepExecution(step: StepExecution): Promise<void>;

  markStepRunning(
    executionId: string,
    stepId: string,
    input: Record<string, unknown>
  ): Promise<void>;

  completeStep(
    step: Extract<StepExecution, { status: 'COMPLETED' }>,
    nextStep: number,
    updatedContext: Record<string, unknown>
  ): Promise<void>;

  completeExecution(executionId: string): Promise<void>;

  cancelExecution(executionId: string): Promise<void>;

  recordStepRetry(
    executionId: string,
    stepId: string,
    error: string
  ): Promise<number>;

  failStep(
    executionId: string,
    stepId: string,
    error: string
  ): Promise<void>;

  findStepExecutions(
    executionId: string
  ): Promise<StepExecution[]>;
}