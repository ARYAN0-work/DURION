import { ArrowRight, CheckCircle2, Loader2, Play, RotateCcw, Wand2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { CopyButton } from '../../../components/ui/CopyButton';
import { ErrorAlert } from '../../../components/ui/ErrorAlert';
import { formatJson, parseExecutionContextJson } from '../../../utils/json';
import { useSubmitExecution } from '../hooks/useSubmitExecution';
import { StatusBadge } from './StatusBadge';

const INITIAL_CONTEXT_JSON = formatJson({
  message: 'Hello DURION',
});

export function SubmitExecutionForm() {
  const [workflowId, setWorkflowId] = useState('example-workflow');
  const [contextText, setContextText] = useState(INITIAL_CONTEXT_JSON);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);

  const submitMutation = useSubmitExecution();

  function handleFormatJson() {
    const result = parseExecutionContextJson(contextText);
    if (!result.ok) {
      setContextError(result.error);
      return;
    }

    setContextError(null);
    setContextText(formatJson(result.value));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedWorkflowId = workflowId.trim();
    let hasErrors = false;

    if (!trimmedWorkflowId) {
      setWorkflowError('Workflow ID is required.');
      hasErrors = true;
    } else {
      setWorkflowError(null);
    }

    const parsedContext = parseExecutionContextJson(contextText);
    if (!parsedContext.ok) {
      setContextError(parsedContext.error);
      hasErrors = true;
    } else {
      setContextError(null);
    }

    if (hasErrors || !parsedContext.ok) {
      return;
    }

    submitMutation.mutate({
      workflowId: trimmedWorkflowId,
      context: parsedContext.value,
    });
  }

  function handleResetSubmission() {
    submitMutation.reset();
  }

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="workflow-id-input"
              className="block text-sm font-medium text-zinc-200"
            >
              Workflow ID
            </label>
            <input
              id="workflow-id-input"
              name="workflowId"
              type="text"
              value={workflowId}
              onChange={(event) => {
                setWorkflowId(event.target.value);
                if (workflowError) {
                  setWorkflowError(null);
                }
              }}
              placeholder="e.g. example-workflow"
              autoComplete="off"
              spellCheck={false}
              disabled={submitMutation.isPending}
              aria-invalid={workflowError !== null}
              aria-describedby={
                workflowError ? 'workflow-id-error' : 'workflow-id-help'
              }
              className="w-full rounded-lg border border-zinc-700/80 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 focus:outline-none disabled:opacity-60"
            />
            {workflowError ? (
              <p id="workflow-id-error" role="alert" className="text-xs text-rose-400">
                {workflowError}
              </p>
            ) : (
              <p id="workflow-id-help" className="text-xs text-zinc-500">
                Default deployments register{' '}
                <code className="text-zinc-300">example-workflow</code> unless
                explicitly configured with a custom workflow set.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="execution-context-input"
                className="block text-sm font-medium text-zinc-200"
              >
                Initial Context (JSON Object)
              </label>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleFormatJson}
                disabled={submitMutation.isPending}
              >
                <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                Format JSON
              </Button>
            </div>
            <textarea
              id="execution-context-input"
              name="context"
              rows={8}
              value={contextText}
              onChange={(event) => {
                setContextText(event.target.value);
                if (contextError) {
                  setContextError(null);
                }
              }}
              spellCheck={false}
              disabled={submitMutation.isPending}
              aria-invalid={contextError !== null}
              aria-describedby={
                contextError ? 'execution-context-error' : 'execution-context-help'
              }
              className="w-full rounded-lg border border-zinc-700/80 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 focus:outline-none disabled:opacity-60"
            />
            {contextError ? (
              <p
                id="execution-context-error"
                role="alert"
                className="text-xs text-rose-400"
              >
                {contextError}
              </p>
            ) : (
              <p id="execution-context-help" className="text-xs text-zinc-500">
                Must be a valid JSON object persisted to PostgreSQL JSONB as the
                initial workflow context.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/80 pt-4">
            <p className="text-xs text-zinc-500">
              Submits asynchronously to{' '}
              <code className="text-zinc-400">POST /executions</code> (HTTP 202).
            </p>
            <Button type="submit" disabled={submitMutation.isPending}>
              {submitMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Submitting...</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>Submit Execution</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </Card>

      {submitMutation.isError ? (
        <ErrorAlert
          title="Execution submission failed"
          error={submitMutation.error}
        />
      ) : null}

      {submitMutation.isSuccess ? (
        <Card className="border-emerald-500/30 bg-emerald-950/20 p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <CheckCircle2
                  className="h-5 w-5 text-emerald-400"
                  aria-hidden="true"
                />
                <h2 className="text-base font-semibold text-zinc-50">
                  Execution Accepted
                </h2>
                <StatusBadge status={submitMutation.data.status} />
              </div>

              <p className="text-sm text-zinc-300">
                The execution has been persisted as{' '}
                <code className="font-mono text-zinc-100">PENDING</code> in
                PostgreSQL. Background workers will claim and run it
                asynchronously.
              </p>

              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/80 px-3 py-2">
                <span className="text-xs text-zinc-400">Execution ID:</span>
                <code className="font-mono text-xs text-emerald-300">
                  {submitMutation.data.executionId}
                </code>
                <CopyButton
                  value={submitMutation.data.executionId}
                  label="Copy ID"
                />
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Link
                to={`/executions/${encodeURIComponent(submitMutation.data.executionId)}`}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 transition-colors hover:bg-emerald-400"
              >
                <span>View Execution</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Button variant="ghost" size="md" onClick={handleResetSubmission}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Clear</span>
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
