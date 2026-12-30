import { Card } from '../../../components/ui/Card';

export function ExecutionDetailsSkeleton() {
  return (
    <div
      className="space-y-6 animate-pulse"
      aria-busy="true"
      aria-label="Loading execution details"
    >
      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-3 w-24 rounded bg-zinc-800" />
            <div className="h-5 w-72 rounded bg-zinc-800" />
          </div>
          <div className="h-7 w-28 rounded-full bg-zinc-800" />
        </div>

        <div className="mt-6 grid gap-4 border-t border-zinc-800/80 pt-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="space-y-2">
              <div className="h-3 w-24 rounded bg-zinc-800" />
              <div className="h-4 w-40 rounded bg-zinc-800" />
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-6">
        <div className="mb-4 h-4 w-36 rounded bg-zinc-800" />
        <div className="h-36 rounded-lg bg-zinc-950/70" />
      </Card>
    </div>
  );
}
