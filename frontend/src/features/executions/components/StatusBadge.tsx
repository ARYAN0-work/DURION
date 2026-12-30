import { Ban, CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import type { ComponentType } from 'react';
import type { WorkflowStatus } from '../types/execution.types';

export interface StatusBadgeProps {
  readonly status: WorkflowStatus;
}

interface StatusStyle {
  readonly label: string;
  readonly classes: string;
  readonly icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  readonly spin?: boolean;
}

const STATUS_STYLES: Record<WorkflowStatus, StatusStyle> = {
  PENDING: {
    label: 'PENDING',
    classes: 'bg-amber-500/10 text-amber-300 ring-amber-500/30',
    icon: Clock,
  },
  RUNNING: {
    label: 'RUNNING',
    classes: 'bg-sky-500/10 text-sky-300 ring-sky-500/30',
    icon: Loader2,
    spin: true,
  },
  COMPLETED: {
    label: 'COMPLETED',
    classes: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
    icon: CheckCircle2,
  },
  FAILED: {
    label: 'FAILED',
    classes: 'bg-rose-500/10 text-rose-300 ring-rose-500/30',
    icon: XCircle,
  },
  CANCELLED: {
    label: 'CANCELLED',
    classes: 'bg-zinc-500/15 text-zinc-300 ring-zinc-500/30',
    icon: Ban,
  },
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const config = STATUS_STYLES[status];
  const Icon = config.icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-xs font-medium tracking-wide ring-1 ring-inset ${config.classes}`}
    >
      <Icon
        className={`h-3.5 w-3.5 ${config.spin ? 'animate-spin' : ''}`}
        aria-hidden={true}
      />
      {config.label}
    </span>
  );
}
