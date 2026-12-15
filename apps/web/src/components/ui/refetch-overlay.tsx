'use client';

import type { ReactNode } from 'react';

type Tone = 'fitgo' | 'forma';

const RING: Record<Tone, string> = {
  fitgo: 'border-fitgo-500 border-t-transparent',
  forma: 'border-[var(--forma-accent,#ffd000)] border-t-transparent',
};

/** Small spinner next to period / filter controls while a refetch is in flight. */
export function PeriodSpinner({
  busy,
  tone = 'fitgo',
  label = 'Обновление',
}: {
  busy: boolean;
  tone?: Tone;
  label?: string;
}) {
  if (!busy) return null;
  return (
    <div
      className={`h-4 w-4 shrink-0 animate-spin rounded-full border-2 ${RING[tone]}`}
      aria-label={label}
    />
  );
}

/**
 * Keeps previous content visible while refetching: dims it and shows a centered
 * spinner. First-load empty states should keep using a full-page spinner instead.
 */
export function RefetchOverlay({
  busy,
  children,
  label = 'Загрузка…',
  tone = 'fitgo',
  className,
}: {
  busy: boolean;
  children: ReactNode;
  label?: string;
  tone?: Tone;
  className?: string;
}) {
  return (
    <div className="relative" aria-busy={busy || undefined}>
      <div
        className={[
          className,
          busy ? 'pointer-events-none opacity-60 transition-opacity' : undefined,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {children}
      </div>
      {busy ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex justify-center">
          <div className="sticky top-24 self-start flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-950/90 px-3 py-1.5 text-sm text-slate-200 shadow-lg backdrop-blur-sm">
            <div
              className={`h-5 w-5 shrink-0 animate-spin rounded-full border-2 ${RING[tone]}`}
              aria-hidden
            />
            <span>{label}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
