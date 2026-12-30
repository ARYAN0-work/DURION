import { ArrowLeft, Compass, PlayCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card } from '../components/ui/Card';

export function NotFoundPage() {
  return (
    <Card className="mx-auto mt-12 max-w-lg p-8 text-center">
      <div className="flex flex-col items-center space-y-4">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-800 text-zinc-300">
          <Compass className="h-6 w-6" aria-hidden="true" />
        </span>
        <div className="space-y-1.5">
          <p className="font-mono text-xs text-zinc-500 uppercase">404</p>
          <h1 className="text-xl font-semibold text-zinc-100">
            Page Not Found
          </h1>
          <p className="text-sm text-zinc-400">
            The requested route does not exist in the DURION console.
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
  );
}
