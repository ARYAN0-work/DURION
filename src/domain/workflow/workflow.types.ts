import type { RetryPolicy } from '../execution/retry/retry-policy.js';

export type WorkflowStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface WorkflowStep<
  TContext extends Record<string, unknown> = Record<string, unknown>
> {
  readonly id: string;
  readonly name: string;

  /** Maximum execution duration for this step, in milliseconds. */
  readonly timeoutMs?: number;

  /**
   * IDs of steps that must complete before this step can execute.
   */
  readonly dependsOn?: readonly string[];

  /** Optional retry policy for this step. */
  readonly retry?: RetryPolicy;

  execute(
    context: TContext,
    signal?: AbortSignal
  ): Promise<TContext>;
}

export interface WorkflowDefinition<
  TContext extends Record<string, unknown> = Record<string, unknown>
> {
  readonly id: string;
  readonly name: string;
  readonly steps: readonly WorkflowStep<TContext>[];
}