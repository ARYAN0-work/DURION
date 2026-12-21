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

  /**
   * IDs of steps that must complete before this step can execute.
   */
  readonly dependsOn?: readonly string[];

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