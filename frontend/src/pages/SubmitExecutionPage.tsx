import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/common/PageHeader';
import { SubmitExecutionForm } from '../features/executions/components/SubmitExecutionForm';

export function SubmitExecutionPage() {
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="POST /executions"
        title="Submit Workflow Execution"
        description="Provide a registered workflow ID and JSON context object. DURION returns an execution ID immediately and processes steps asynchronously."
        actions={
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-700/80 bg-zinc-900 px-3.5 py-2 text-sm text-zinc-200 transition-colors hover:bg-zinc-800"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Dashboard</span>
          </Link>
        }
      />

      <SubmitExecutionForm />
    </div>
  );
}
