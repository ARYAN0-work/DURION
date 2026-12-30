import {
  Activity,
  ArrowRight,
  Database,
  Info,
  PlayCircle,
  ShieldCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/common/PageHeader';
import { Card } from '../components/ui/Card';
import { ExecutionLookupForm } from '../features/executions/components/ExecutionLookupForm';

const LIFECYCLE_STAGES = [
  {
    step: '01',
    title: 'Submit Request',
    badge: 'PENDING',
    description:
      'POST /executions validates the workflow ID and JSON context, returning HTTP 202 with a generated execution UUID.',
    icon: PlayCircle,
  },
  {
    step: '02',
    title: 'Lease & Claim',
    badge: 'REDIS + PG',
    description:
      'An async worker acquires a distributed Redis execution lease and atomically claims PostgreSQL ownership with a fencing token.',
    icon: ShieldCheck,
  },
  {
    step: '03',
    title: 'Execute DAG Steps',
    badge: 'RUNNING',
    description:
      'WorkflowRunner restores checkpoints, runs ready steps with retries and timeouts, and monitors durable cancellation requests.',
    icon: Activity,
  },
  {
    step: '04',
    title: 'Terminal State',
    badge: 'COMPLETED / FAILED / CANCELLED',
    description:
      'PostgreSQL persists final execution state, and GET /executions/:executionId stops polling once terminal status is reached.',
    icon: Database,
  },
] as const;

export function DashboardPage() {
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Distributed Workflow Engine"
        title="DURION Execution Console"
        description="Submit asynchronous workflow executions and inspect durable execution state persisted in PostgreSQL."
        actions={
          <Link
            to="/executions/new"
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            <PlayCircle className="h-4 w-4" aria-hidden="true" />
            <span>Submit Execution</span>
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="p-6 lg:col-span-3">
          <div className="mb-4 space-y-1">
            <h2 className="text-base font-semibold text-zinc-100">
              Inspect Execution by ID
            </h2>
            <p className="text-sm text-zinc-400">
              Look up a previously submitted execution using the UUID returned by{' '}
              <code className="font-mono text-xs text-zinc-300">
                POST /executions
              </code>
              .
            </p>
          </div>

          <ExecutionLookupForm />
        </Card>

        <Card className="flex flex-col justify-between p-6 lg:col-span-2">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-zinc-200">
              <Info className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-base font-semibold">Getting Started</h2>
            </div>
            <p className="text-sm leading-relaxed text-zinc-400">
              DURION does not expose an execution-list or workflow-catalog API
              yet. Start by submitting an execution (such as{' '}
              <code className="font-mono text-xs text-zinc-200">
                example-workflow
              </code>
              ) and opening its returned execution ID to monitor live updates.
            </p>
          </div>

          <div className="mt-5 border-t border-zinc-800/80 pt-4">
            <Link
              to="/executions/new"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-400 transition-colors hover:text-emerald-300"
            >
              <span>Create a new execution</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </Card>
      </div>

      <section aria-labelledby="lifecycle-heading" className="space-y-4">
        <div className="space-y-1">
          <h2
            id="lifecycle-heading"
            className="text-base font-semibold text-zinc-100"
          >
            Asynchronous Execution Lifecycle
          </h2>
          <p className="text-sm text-zinc-400">
            HTTP endpoints enqueue work into PostgreSQL without running
            workflow steps inside the request thread.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {LIFECYCLE_STAGES.map((stage) => {
            const Icon = stage.icon;
            return (
              <Card key={stage.step} className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <span className="font-mono text-[11px] text-zinc-500">
                        STAGE {stage.step}
                      </span>
                      <h3 className="text-sm font-medium text-zinc-100">
                        {stage.title}
                      </h3>
                    </div>
                  </div>
                  <span className="rounded bg-zinc-800/90 px-2 py-0.5 font-mono text-[10px] text-zinc-300 ring-1 ring-inset ring-zinc-700/80">
                    {stage.badge}
                  </span>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-zinc-400">
                  {stage.description}
                </p>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
