'use client';

import type { ClubHomeMover, ClubHomeSegment } from '@fitgo/shared-types';
import Link from 'next/link';
import { deltaTone, money, sharePct } from './format';

const MIX_COLOR: Record<string, string> = {
  membership: '#34d399',
  training: '#38bdf8',
  spa: '#a78bfa',
  solarium: '#fbbf24',
  shop: '#94a3b8',
  corporate: '#fb7185',
};

function segmentDeltas(slice: ClubHomeSegment) {
  return slice.compares
    .map((c) => {
      if (c.deltaPct == null) return null;
      const sign = c.deltaPct > 0 ? '+' : '';
      return (
        <span key={c.key} className={`ml-1 ${deltaTone(c.deltaPct)}`}>
          {c.key === 'prev' ? 'пр' : 'год'} {sign}
          {c.deltaPct}%
        </span>
      );
    })
    .filter(Boolean);
}

export function SalesMixPanel({
  segments,
  movers,
  from,
  to,
}: {
  segments: ClubHomeSegment[];
  movers: ClubHomeMover[];
  from: string;
  to: string;
}) {
  const total = segments.reduce((s, x) => s + x.amountMinor, 0);

  return (
    <div className="card space-y-3 !p-3 sm:!p-4">
      <div>
        <h2 className="font-semibold">Состав продаж</h2>
        <p className="text-xs text-slate-500">
          Сформированные продажи 1С за период, корпо — ручные суммы со вкладки
          продаж. Это не кассовая выручка карточки выше.
        </p>
      </div>

      <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800">
        {segments
          .filter((s) => s.share > 0)
          .map((s) => (
            <span
              key={s.key}
              style={{
                width: `${Math.max(s.share * 100, 0.5)}%`,
                background: MIX_COLOR[s.key] ?? '#64748b',
              }}
              title={`${s.label}: ${sharePct(s.share)}`}
            />
          ))}
        {total === 0 ? <span className="w-full bg-slate-800" /> : null}
      </div>

      <ul className="space-y-1.5">
        {segments.map((slice) => {
          const href = `/super-admin/sales?from=${from}&to=${to}&segment=${slice.key}`;
          const deltas = segmentDeltas(slice);
          return (
            <li key={slice.key}>
              <Link
                href={href}
                className="block rounded-lg px-1 py-1.5 hover:bg-slate-800/50"
              >
                <div className="flex items-center gap-2 text-sm">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: MIX_COLOR[slice.key] ?? '#64748b' }}
                  />
                  <span className="flex-1 text-slate-300">{slice.label}</span>
                  <span className="tabular-nums text-slate-400">
                    {sharePct(slice.share)}
                  </span>
                  <span className="w-24 text-right tabular-nums text-white sm:w-28">
                    {money(slice.amountMinor, 2)}
                  </span>
                  <span className="hidden w-28 text-right text-[11px] sm:block">
                    {deltas}
                  </span>
                </div>
                {deltas.length > 0 ? (
                  <p className="mt-0.5 pl-4 text-[11px] sm:hidden">{deltas}</p>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>

      {movers.length > 0 ? (
        <div className="border-t border-slate-800 pt-2">
          <p className="mb-1 text-xs font-medium text-slate-400">
            Что сдвинулось
          </p>
          <ul className="space-y-1 text-sm">
            {movers.map((m) => (
              <li key={m.key} className="flex justify-between gap-2">
                <span className="text-slate-300">{m.label}</span>
                <span
                  className={`tabular-nums ${
                    m.direction === 'up' ? 'text-emerald-400' : 'text-rose-300'
                  }`}
                >
                  {m.deltaAbsMinor > 0 ? '+' : ''}
                  {money(m.deltaAbsMinor)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
