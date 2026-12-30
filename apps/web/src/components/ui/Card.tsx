import type { ReactNode } from 'react';

export interface CardProps {
  readonly className?: string;
  readonly children: ReactNode;
}

export function Card({ className = '', children }: CardProps) {
  return (
    <section
      className={`rounded-xl border border-zinc-800/90 bg-zinc-900/60 shadow-sm ${className}`}
    >
      {children}
    </section>
  );
}
