'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Dim previous content and show a Forma spinner while a range/filter refetch runs. */
export function RefetchOverlay({
  busy,
  children,
  label = 'Загрузка…',
  className,
}: {
  busy: boolean;
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <div className="relative" aria-busy={busy || undefined}>
      <div
        className={cn(
          className,
          busy && 'pointer-events-none opacity-60 transition-opacity',
        )}
      >
        {children}
      </div>
      {busy ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex justify-center">
          <div className="sticky top-24 self-start flex items-center gap-2 rounded-full border border-white/10 bg-ink-elevated/95 px-3 py-1.5 text-sm text-zinc-200 shadow-forma-card backdrop-blur-sm">
            <div
              className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-forma-500 border-t-transparent"
              aria-hidden
            />
            <span>{label}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PeriodSpinner({ busy }: { busy: boolean }) {
  if (!busy) return null;
  return (
    <div
      className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-forma-500 border-t-transparent"
      aria-label="Обновление"
    />
  );
}
