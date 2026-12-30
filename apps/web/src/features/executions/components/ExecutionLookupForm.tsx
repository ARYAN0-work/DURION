import { ArrowRight, Search } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { isValidUuid } from '../../../utils/json';

export function ExecutionLookupForm() {
  const navigate = useNavigate();
  const [executionId, setExecutionId] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmed = executionId.trim();

    if (!trimmed) {
      setValidationError('Enter an execution ID to inspect its status.');
      return;
    }

    if (!isValidUuid(trimmed)) {
      setValidationError(
        'Execution IDs in DURION are UUIDs (e.g. 550e8400-e29b-41d4-a716-446655440000).',
      );
      return;
    }

    setValidationError(null);
    void navigate(`/executions/${encodeURIComponent(trimmed)}`);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3" noValidate>
      <div className="space-y-1.5">
        <label
          htmlFor="lookup-execution-id"
          className="block text-sm font-medium text-zinc-200"
        >
          Execution ID
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500"
              aria-hidden="true"
            />
            <input
              id="lookup-execution-id"
              name="executionId"
              type="text"
              value={executionId}
              onChange={(event) => {
                setExecutionId(event.target.value);
                if (validationError) {
                  setValidationError(null);
                }
              }}
              placeholder="Paste execution UUID..."
              autoComplete="off"
              spellCheck={false}
              aria-invalid={validationError !== null}
              aria-describedby={
                validationError ? 'lookup-execution-error' : 'lookup-execution-hint'
              }
              className="w-full rounded-lg border border-zinc-700/80 bg-zinc-950 py-2 pr-3 pl-9 font-mono text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 focus:outline-none"
            />
          </div>
          <Button type="submit" variant="secondary">
            <span>Inspect Execution</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        {validationError ? (
          <p id="lookup-execution-error" role="alert" className="text-xs text-rose-400">
            {validationError}
          </p>
        ) : (
          <p id="lookup-execution-hint" className="text-xs text-zinc-500">
            Queries <code className="text-zinc-400">GET /executions/:executionId</code>{' '}
            directly from PostgreSQL.
          </p>
        )}
      </div>
    </form>
  );
}
