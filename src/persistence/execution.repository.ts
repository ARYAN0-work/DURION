import type {
  WorkflowExecution,
  StepExecution,
} from '../execution/execution.types.js';

export interface ExecutionRepository {
  // Workflow-level operations
  createExecution(
    execution: WorkflowExecution
  ): Promise<void>;

  findExecutionById(
    id: string
  ): Promise<WorkflowExecution | null>;

  updateExecution(
    execution: WorkflowExecution
  ): Promise<void>;

  // Step-level operations
  createStepExecution(
    step: StepExecution
  ): Promise<void>;

  updateStepExecution(
    step: StepExecution
  ): Promise<void>;

  findStepExecutions(
    executionId: string
  ): Promise<StepExecution[]>;
}