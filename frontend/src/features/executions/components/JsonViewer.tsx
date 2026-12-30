import { Braces } from 'lucide-react';
import { Card } from '../../../components/ui/Card';
import { CopyButton } from '../../../components/ui/CopyButton';
import { formatJson } from '../../../utils/json';

export interface JsonViewerProps {
  readonly title: string;
  readonly data: unknown;
}

export function JsonViewer({ title, data }: JsonViewerProps) {
  const formatted = formatJson(data);

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <Braces className="h-4 w-4 text-zinc-400" aria-hidden="true" />
          <h2 className="text-sm font-medium text-zinc-200">{title}</h2>
        </div>
        <CopyButton value={formatted} label="Copy JSON" />
      </div>
      <pre className="max-h-96 overflow-auto bg-zinc-950/70 p-4 font-mono text-xs leading-relaxed text-zinc-200">
        <code>{formatted}</code>
      </pre>
    </Card>
  );
}
