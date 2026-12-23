import type { WorkflowStatus } from '../workflow/workflow.types.js';

export interface WorkflowExecution {
  readonly id: string;
  readonly workflowId: string;
  status: WorkflowStatus;
  currentStep: number;
  context: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface StepExecutionBase {
  readonly id: string;
  readonly executionId: string;
  readonly stepId: string;
  readonly stepName: string;
  readonly retryCount: number;
}

export type StepExecution =
  | (StepExecutionBase & {
      status: 'PENDING';
      input: Record<string, unknown>;
    })
  | (StepExecutionBase & {
      status: 'RUNNING';
      input: Record<string, unknown>;
      error?: string;
      startedAt?: Date;
    })
  | (StepExecutionBase & {
      status: 'COMPLETED';
      input: Record<string, unknown>;
      output: Record<string, unknown>;
      startedAt?: Date;
      completedAt?: Date;
    })
  | (StepExecutionBase & {
      status: 'FAILED';
      input: Record<string, unknown>;
      error: string;
      startedAt?: Date;
      completedAt?: Date;
    })
  | (StepExecutionBase & {
      status: 'CANCELLED';
      input: Record<string, unknown>;
      startedAt?: Date;
      completedAt: Date;
    });
