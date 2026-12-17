'use client';

import type { PayrollCarryLine } from '@fitgo/shared-types';
import { money } from '@/components/payroll/employee-report/work-unit-status';

function fmtDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}.${m}.${y}`;
}

type Props = {
  title: string;
  lines: PayrollCarryLine[];
  currency: string;
  /** Extra note under the title (e.g. ladder count). */
  hint?: string;
  compact?: boolean;
};

/** Shared list for «Оплачено за прошлый период» / «Перенос» line drill-down. */
export function LatePayLinesBlock({
  title,
  lines,
  currency,
  hint,
  compact,
}: Props) {
  if (!lines.length) return null;
  const total = lines.reduce((s, l) => s + l.earnMinor, 0);
  return (
    <section
      className={
        compact
          ? 'space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5'
          : 'space-y-2 rounded-xl border border-sky-500/25 bg-sky-500/5 p-3'
      }
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
            {title}
          </p>
          {hint ? (
            <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>
          ) : null}
        </div>
        <p className="text-sm font-semibold tabular-nums text-sky-200">
          {money(total, currency)}
        </p>
      </div>
      <ul className="space-y-1 text-xs text-slate-300">
        {lines.map((line) => (
          <li
            key={line.id}
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-slate-800/80 pt-1 first:border-0 first:pt-0"
          >
            <span className="min-w-0">
              <span className="text-slate-500">{fmtDay(line.visitDay)}</span>
              {line.clientName ? (
                <>
                  {' · '}
                  <span className="text-slate-200">{line.clientName}</span>
                </>
              ) : null}
              {' · '}
              <span>{line.serviceName}</span>
              <span className="text-slate-500">
                {' '}
                · опл. {fmtDay(line.paidDay)}
              </span>
              <span className="ml-1 rounded bg-slate-800 px-1 text-[10px] uppercase text-slate-400">
                {line.kind}
              </span>
            </span>
            <span className="shrink-0 tabular-nums text-slate-100">
              {money(line.earnMinor, currency)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
