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

export type StepStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED';

export interface StepExecution {
  readonly id: string;
  readonly executionId: string;
  readonly stepId: string;
  readonly stepName: string;

  status: StepStatus;

  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  error?: string;

  retryCount: number;

  startedAt?: Date;
  completedAt?: Date;
}