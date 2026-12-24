import { cloneExecutionContext } from '../../domain/execution/execution-context.js';
import type { Clock } from '../../domain/clock.js';
import type { IdGenerator } from '../ports/id-generator.js';

import type {
  WorkflowDefinition,
} from '../../domain/workflow/workflow.types.js';

import type {
  StepExecution,
} from '../../domain/execution/execution.types.js';

import { WorkflowExecution } from '../../domain/execution/entities/workflow-execution.js';
import { StepExecutionEntity } from '../../domain/execution/entities/step-execution.js';
import { RetryableError } from '../../domain/execution/retry/retryable-error.js';
import { calculateBackoffDelay } from '../../domain/execution/retry/backoff-strategy.js';
import { WorkflowScheduler } from './workflow-scheduler.js';
import { StepExecutor } from './step-executor.js';

import type {
  ExecutionRepository,
} from '../ports/execution.repository.js';

export interface WorkflowExecutionOptions {
  readonly signal?: AbortSignal;
}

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
    }
  | {
      readonly executionId: string;
      readonly workflowId: string;
      readonly status: 'CANCELLED';
      readonly context: TContext;
    };

/**
 * Waits before the next retry.
 *
 * Returns false when cancellation interrupts the delay.
 * Removes the abort listener after either outcome.
 */
function waitForRetryDelay(
  delayMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve(true);
    }, delayMs);

    function handleAbort(): void {
      clearTimeout(timer);
      signal?.removeEventListener('abort', handleAbort);
      resolve(false);
    }

    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

export class WorkflowRunner {
  constructor(
    private readonly repository: ExecutionRepository,
    private readonly clock: Clock,
    private readonly idGenerator: IdGenerator,
    private readonly scheduler: WorkflowScheduler = new WorkflowScheduler(),
    private readonly stepExecutor: StepExecutor = new StepExecutor(),
    private readonly workerId = `worker-${process.pid}`,
  ) {}

  async execute<TContext extends Record<string, unknown>>(
    workflow: WorkflowDefinition<TContext>,
    initialContext: TContext,
    options: WorkflowExecutionOptions = {},
  ): Promise<WorkflowExecutionResult<TContext>> {
    const executionId = this.idGenerator.generate();
    let context = cloneExecutionContext(initialContext);

    const now = this.clock.now();

    const execution = new WorkflowExecution({
      id: executionId,
      workflowId: workflow.id,
      status: 'PENDING',
      currentStep: 0,
      context,
      createdAt: now,
      updatedAt: now,
    }, this.clock);

    execution.start();

    await this.repository.createExecution(
      execution.toSnapshot(),
    );

    const ownership = await this.repository.claimExecution(
      executionId,
      this.workerId,
    );

    if (!ownership) {
      throw new Error(`Execution ${executionId} could not be claimed`);
    }

    const cancelExecution = async (): Promise<
      WorkflowExecutionResult<TContext>
    > => {
      execution.cancel();

      await this.repository.cancelExecution(executionId);

      return {
        executionId,
        workflowId: workflow.id,
        status: 'CANCELLED',
        context,
      };
    };

    const completedStepIds = new Set<string>();

    while (completedStepIds.size < workflow.steps.length) {
      if (options.signal?.aborted) {
        return cancelExecution();
      }

      const readySteps = this.scheduler.getReadySteps(
        workflow.steps,
        completedStepIds,
      );

      const step = readySteps[0];

      if (!step) {
        throw new Error(
          'Workflow scheduler could not find an eligible step. ' +
          'The workflow may contain unresolved dependencies.',
        );
      }

      const stepExecution = new StepExecutionEntity({
        id: this.idGenerator.generate(),
        executionId,
        stepId: step.id,
        stepName: step.name,
        retryCount: 0,
        input: context,
      }, this.clock);

      await this.repository.createStepExecution(
        stepExecution.toSnapshot(),
        ownership,
      );

      if (options.signal?.aborted) {
        return cancelExecution();
      }

      stepExecution.start();

      await this.repository.markStepRunning(
        executionId,
        step.id,
        context,
        ownership,
      );

      if (options.signal?.aborted) {
        return cancelExecution();
      }

      let updatedContext!: TContext;

      while (true) {
        let attemptError: unknown;
        let attemptSucceeded = false;

        try {
          updatedContext = await this.stepExecutor.execute(
            step,
            context,
            options.signal,
          );

          attemptSucceeded = true;
        } catch (error) {
          attemptError = error;
        }

        // A step may resolve even after its signal was aborted.
        if (options.signal?.aborted) {
          return cancelExecution();
        }

        if (attemptSucceeded) {
          break;
        }

        const retryPolicy = step.retry;

        const canRetry =
          attemptError instanceof RetryableError &&
          retryPolicy !== undefined &&
          stepExecution.retryCount < retryPolicy.maxRetries;

        if (!canRetry) {
          const errorMessage =
            attemptError instanceof Error
              ? attemptError.message
              : String(attemptError);

          stepExecution.fail(errorMessage);
          execution.fail();

          await this.repository.failStep(
            executionId,
            step.id,
            errorMessage,
            ownership,
          );

          return {
            executionId,
            workflowId: workflow.id,
            status: 'FAILED',
            context,
            failedStepId: step.id,
            error: attemptError,
          };
        }

        const errorMessage =
          attemptError instanceof Error
            ? attemptError.message
            : String(attemptError);

        // PostgreSQL is authoritative for the retry count.
        const retryCount = await this.repository.recordStepRetry(
          executionId,
          step.id,
          errorMessage,
          ownership,
        );

        stepExecution.recordRetry(retryCount, errorMessage);

        const delayMs = calculateBackoffDelay(
          retryPolicy,
          retryCount,
        );

        const shouldContinue = await waitForRetryDelay(
          delayMs,
          options.signal,
        );

        if (!shouldContinue) {
          return cancelExecution();
        }
      }

      stepExecution.complete(updatedContext);

      const nextStep = execution.currentStep + 1;

      await this.repository.completeStep(
        stepExecution.toSnapshot() as Extract<
          StepExecution,
          { status: 'COMPLETED' }
        >,
        nextStep,
        updatedContext,
        ownership,
      );

      // Update in-memory state only after persistence succeeds.
      execution.advanceStep(nextStep, updatedContext);

      context = updatedContext;
      completedStepIds.add(step.id);
    }

    if (options.signal?.aborted) {
      return cancelExecution();
    }

    execution.complete();

    await this.repository.completeExecution(executionId, ownership);

    return {
      executionId,
      workflowId: workflow.id,
      status: 'COMPLETED',
      context,
    };
  }
}
