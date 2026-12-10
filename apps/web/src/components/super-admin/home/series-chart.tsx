'use client';

import type { ClubHomeSeries } from '@fitgo/shared-types';
import { useMemo, useState } from 'react';
import { money, shortDate } from './format';

type Mode = 'revenue' | 'visits';

export function SeriesChart({
  series,
  currency,
}: {
  series: ClubHomeSeries;
  currency: string;
}) {
  const [mode, setMode] = useState<Mode>('revenue');
  const [active, setActive] = useState<number | null>(null);

  const max = useMemo(() => {
    let m = 1;
    for (const p of series.points) {
      const v = mode === 'revenue' ? p.revenueMinor : p.visits;
      const c =
        mode === 'revenue' ? p.compareRevenueMinor : p.compareVisits;
      m = Math.max(m, v, c ?? 0);
    }
    return m;
  }, [series.points, mode]);

  const tip =
    active != null && series.points[active]
      ? series.points[active]
      : null;

  return (
    <div className="card space-y-3 !p-3 sm:!p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold sm:text-base">Ритм периода</h2>
        <div className="flex gap-1">
          <button
            type="button"
            className={
              mode === 'revenue'
                ? 'btn-primary px-2.5 py-1 text-xs'
                : 'btn-secondary px-2.5 py-1 text-xs'
            }
            onClick={() => setMode('revenue')}
          >
            Выручка
          </button>
          <button
            type="button"
            className={
              mode === 'visits'
                ? 'btn-primary px-2.5 py-1 text-xs'
                : 'btn-secondary px-2.5 py-1 text-xs'
            }
            onClick={() => setMode('visits')}
          >
            Визиты
          </button>
        </div>
      </div>

      {tip ? (
        <p className="text-xs text-slate-300">
          {tip.from === tip.to
            ? shortDate(tip.from)
            : `${shortDate(tip.from)} – ${shortDate(tip.to)}`}
          {': '}
          <span className="tabular-nums text-white">
            {mode === 'revenue'
              ? `${money(tip.revenueMinor)} ${currency}`
              : tip.visits.toLocaleString('ru-RU')}
          </span>
          {(() => {
            const c =
              mode === 'revenue'
                ? tip.compareRevenueMinor
                : tip.compareVisits;
            if (c == null) return null;
            return (
              <span className="text-slate-500">
                {' '}
                · было{' '}
                <span className="tabular-nums text-slate-300">
                  {mode === 'revenue'
                    ? `${money(c)} ${currency}`
                    : c.toLocaleString('ru-RU')}
                </span>
              </span>
            );
          })()}
        </p>
      ) : (
        <p className="text-xs text-slate-500">
          Столбцы выбранного периода и бледнее — окно сравнения (
          {series.compareKey === 'prev' ? 'прошлый' : 'год назад'}). Нажмите
          столбец.
        </p>
      )}

      <div className="flex h-36 items-end gap-px sm:gap-0.5">
        {series.points.map((p, i) => {
          const value = mode === 'revenue' ? p.revenueMinor : p.visits;
          const compare =
            mode === 'revenue' ? p.compareRevenueMinor : p.compareVisits;
          const h =
            value > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
          const ch =
            compare != null && compare > 0
              ? Math.max(2, Math.round((compare / max) * 100))
              : 0;
          return (
            <button
              key={`${p.from}-${p.to}`}
              type="button"
              className="relative flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5"
              style={{ height: '100%' }}
              onClick={() => setActive(i === active ? null : i)}
              title={p.label}
            >
              <div className="flex w-full flex-1 items-end justify-center gap-px">
                {compare != null ? (
                  <span
                    className="w-[45%] max-w-[10px] rounded-t bg-slate-600/50"
                    style={{ height: `${ch}%` }}
                  />
                ) : null}
                <span
                  className={`w-[45%] max-w-[10px] rounded-t ${
                    p.isToday
                      ? 'bg-fitgo-400'
                      : p.weekend
                        ? 'bg-fitgo-700/70'
                        : 'bg-fitgo-500'
                  } ${active === i ? 'ring-1 ring-white/40' : ''}`}
                  style={{ height: `${h}%` }}
                />
              </div>
              {series.grain === 'day' && series.points.length > 20 ? null : (
                <span className="text-[9px] leading-none text-slate-500">
                  {p.label}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
