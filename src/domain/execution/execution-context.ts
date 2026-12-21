/**
 * Creates an independent copy of workflow execution data.
 *
 * Execution contexts are expected to contain JSON-compatible values
 * because they are persisted through PostgreSQL JSONB.
 */
export function cloneExecutionContext<
  TContext extends Record<string, unknown>
>(context: TContext): TContext {
  return structuredClone(context);
}
