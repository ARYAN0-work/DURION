import { randomUUID } from 'node:crypto';

import type {
  WorkflowDefinition,
  WorkflowStatus,
} from '../workflow/workflow.types.js';

import type {
  WorkflowExecution,
  StepExecution,
} from './execution.types.js';

import type {
  ExecutionRepository,
} from '../persistence/execution.repository.js';

export type WorkflowExecutionResult<
  TContext extends Record<string, unknown>
> =
  | {
      readonly executionId: string;
      readonly workflowId: string;
      readonly status: 'COMPLETED';
      readonly context: TContext;
    }
  | {
      readonly executionId: string;
      readonly workflowId: string;
      readonly status: 'FAILED';
      readonly context: TContext;
      readonly failedStepId: string;
      readonly error: unknown;
    };

export class WorkflowRunner {
  constructor(
    private readonly repository: ExecutionRepository
  ) {}

  async execute<TContext extends Record<string, unknown>>(
    workflow: WorkflowDefinition<TContext>,
    initialContext: TContext,
  ): Promise<WorkflowExecutionResult<TContext>> {

    const executionId = randomUUID();
    let context = initialContext;

    const now = new Date();

    const execution: WorkflowExecution = {
      id: executionId,
      workflowId: workflow.id,
      status: 'RUNNING',
      currentStep: 0,
      context,
      createdAt: now,
      updatedAt: now,
    };

    await this.repository.createExecution(execution);

    for (const step of workflow.steps) {
      const stepExecution: StepExecution = {
        id: randomUUID(),
        executionId,
        stepId: step.id,
        stepName: step.name,
        status: 'PENDING',
        input: context,
        retryCount: 0,
      };

      await this.repository.createStepExecution(stepExecution);

      await this.repository.markStepRunning(
        executionId,
        step.id,
        context,
      );

      let updatedContext: TContext;

    try {
      updatedContext = await step.execute(context);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
    
      await this.repository.failStep(
        executionId,
        step.id,
        errorMessage,
      );
    
      return {
        executionId,
        workflowId: workflow.id,
        status: 'FAILED',
        context,
        failedStepId: step.id,
        error,
      };
    }

    const completedStep: StepExecution = {
      ...stepExecution,
      status: 'COMPLETED',
      output: updatedContext,
    };
    
    await this.repository.completeStep(
      completedStep,
      workflow.steps.indexOf(step) + 1,
      updatedContext,
    );
    
    context = updatedContext;
}

    await this.repository.completeExecution(executionId);

    return {
      executionId,
      workflowId: workflow.id,
      status: 'COMPLETED',
      context,
    };
  }
}