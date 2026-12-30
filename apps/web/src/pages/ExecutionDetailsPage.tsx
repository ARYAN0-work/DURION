import { ArrowLeft, FileSearch, PlayCircle, RefreshCw } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { PageHeader } from '../components/common/PageHeader';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { CopyButton } from '../components/ui/CopyButton';
import { ErrorAlert } from '../components/ui/ErrorAlert';
import { ExecutionDetailsSkeleton } from '../features/executions/components/ExecutionDetailsSkeleton';
import { JsonViewer } from '../features/executions/components/JsonViewer';
import { StatusBadge } from '../features/executions/components/StatusBadge';
import { useExecution } from '../features/executions/hooks/useExecution';
import { isTerminalExecutionStatus } from '../features/executions/types/execution.types';
import { ApiError } from '../services/api/errors';
import { formatTimestamp } from '../utils/json';

export function ExecutionDetailsPage() {
  const { executionId } = useParams<{ executionId: string }>();
  const {
    data,
    error,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useExecution(executionId);

  const isNotFound =
    error instanceof ApiError && error.kind === 'not_found';
  const isTerminal = data ? isTerminalExecutionStatus(data.status) : false;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="GET /executions/:executionId"
        title="Execution Details"
        description="Inspect persisted execution status, step checkpoint index, timestamps, and JSON context."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => void refetch()}
              disabled={isFetching || !executionId}
            >
              <RefreshCw
                className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
            </Button>
            <Link
              to="/executions/new"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 transition-colors hover:bg-emerald-400"
            >
              <PlayCircle className="h-4 w-4" aria-hidden="true" />
              <span>Submit New</span>
            </Link>
          </>
        }
      />

      {isPending ? <ExecutionDetailsSkeleton /> : null}

      {isError && isNotFound ? (
        <Card className="p-8 text-center">
          <div className="mx-auto flex max-w-md flex-col items-center space-y-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-800 text-zinc-300">
              <FileSearch className="h-6 w-6" aria-hidden="true" />
            </span>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-zinc-100">
                Execution Not Found
              </h2>
              <p className="text-sm text-zinc-400">
                No execution record exists for ID{' '}
                <code className="font-mono text-zinc-200">{executionId}</code>.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link
                to="/"
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-700/80 bg-zinc-900 px-4 py-2 text-sm text-zinc-200 transition-colors hover:bg-zinc-800"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to Dashboard</span>
              </Link>
              <Link
                to="/executions/new"
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 transition-colors hover:bg-emerald-400"
              >
                <PlayCircle className="h-4 w-4" aria-hidden="true" />
                <span>Submit Execution</span>
              </Link>
            </div>
          </div>
        </Card>
      ) : null}

      {isError && !isNotFound ? (
        <ErrorAlert
          title="Unable to load execution"
          error={error}
          onRetry={() => void refetch()}
        />
      ) : null}

      {data ? (
        <div className="space-y-6">
          <Card className="p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">
                  Execution ID
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="truncate font-mono text-sm text-zinc-100 sm:text-base">
                    {data.executionId}
                  </code>
                  <CopyButton value={data.executionId} label="Copy" />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge status={data.status} />
                <span className="text-xs text-zinc-400">
                  {isTerminal
                    ? 'Terminal status · polling stopped'
                    : 'Active status · polling every 2s'}
                </span>
              </div>
            </div>

            <dl className="mt-6 grid gap-5 border-t border-zinc-800/80 pt-6 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-xs font-medium text-zinc-400 uppercase">
                  Workflow ID
                </dt>
                <dd className="mt-1 font-mono text-sm text-zinc-100">
                  {data.workflowId}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-zinc-400 uppercase">
                  Status
                </dt>
                <dd className="mt-1 font-mono text-sm text-zinc-100">
                  {data.status}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-zinc-400 uppercase">
                  Current Step
                </dt>
                <dd className="mt-1 font-mono text-sm text-zinc-100">
                  {data.currentStep}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-zinc-400 uppercase">
                  Created At
                </dt>
                <dd className="mt-1 text-sm text-zinc-100">
                  {formatTimestamp(data.createdAt)}
                </dd>
                <dd className="mt-0.5 font-mono text-[11px] text-zinc-500">
                  {data.createdAt}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-zinc-400 uppercase">
                  Last Updated
                </dt>
                <dd className="mt-1 text-sm text-zinc-100">
                  {formatTimestamp(data.updatedAt)}
                </dd>
                <dd className="mt-0.5 font-mono text-[11px] text-zinc-500">
                  {data.updatedAt}
                </dd>
              </div>
            </dl>
          </Card>

          <JsonViewer title="Execution Context" data={data.context} />
        </div>
      ) : null}
    </div>
  );
}
