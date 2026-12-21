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