import { AlertCircle, RefreshCw } from 'lucide-react';
import { ApiError } from '../../services/api/errors';
import { Button } from './Button';

export interface ErrorAlertProps {
  readonly title?: string;
  readonly error: unknown;
  readonly onRetry?: () => void;
}

export function ErrorAlert({
  title = 'Request failed',
  error,
  onRetry,
}: ErrorAlertProps) {
  const apiError = error instanceof ApiError ? error : null;
  const message =
    error instanceof Error
      ? error.message
      : 'An unexpected error occurred while communicating with the API.';

  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-4 text-sm text-rose-100"
    >
      <div className="flex items-start gap-3">
        <AlertCircle
          className="mt-0.5 h-5 w-5 shrink-0 text-rose-400"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-medium text-rose-100">{title}</h2>
            {apiError ? (
              <span className="rounded bg-rose-500/15 px-2 py-0.5 font-mono text-xs text-rose-300 ring-1 ring-inset ring-rose-500/30">
                {apiError.code}
              </span>
            ) : null}
          </div>

          <p className="text-rose-200/90">{message}</p>

          {apiError?.details && apiError.details.length > 0 ? (
            <ul className="list-disc space-y-1 pl-4 text-xs text-rose-200/90">
              {apiError.details.map((issue, index) => (
                <li key={`${issue.path}-${index}`}>
                  {issue.path ? (
                    <span className="font-mono font-medium">{issue.path}: </span>
                  ) : null}
                  {issue.message}
                </li>
              ))}
            </ul>
          ) : null}

          {onRetry ? (
            <div className="pt-1">
              <Button variant="secondary" size="sm" onClick={onRetry}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry request
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
