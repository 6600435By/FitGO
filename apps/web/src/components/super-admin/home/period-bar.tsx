'use client';

import type { ClubHomePeriod, ClubHomePreset } from '@fitgo/shared-types';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DateField } from '@/components/ui/date-field';

const PRESETS: Array<{ id: ClubHomePreset | 'custom-ui'; label: string }> = [
  { id: 'mtd', label: 'Этот месяц' },
  { id: 'prev-month', label: 'Прошлый' },
  { id: 'qtd', label: 'Квартал' },
  { id: 'ytd', label: 'Год' },
  { id: 'custom-ui', label: 'Свой' },
];

function monthLabel(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  const names = [
    'январь',
    'февраль',
    'март',
    'апрель',
    'май',
    'июнь',
    'июль',
    'август',
    'сентябрь',
    'октябрь',
    'ноябрь',
    'декабрь',
  ];
  return `${names[(m ?? 1) - 1] ?? m} ${y}`;
}

function shiftMonth(ym: string, delta: number) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthsBackLimit(asOf: string) {
  return shiftMonth(asOf.slice(0, 7), -18);
}

function lastDayOfMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export type PeriodSelection =
  | { kind: 'preset'; preset: ClubHomePreset }
  | { kind: 'month'; month: string }
  | { kind: 'custom'; from: string; to: string };

/** Month chevrons only for month-like selections (not qtd/ytd/wide custom). */
function showMonthNav(period: ClubHomePeriod, selection: PeriodSelection) {
  if (selection.kind === 'preset') {
    return (
      selection.preset === 'mtd' ||
      selection.preset === 'prev-month' ||
      selection.preset === 'month'
    );
  }
  if (selection.kind === 'month') return true;
  if (selection.kind === 'custom') {
    const [fy, fm] = selection.from.split('-').map(Number);
    const [ty, tm, td] = selection.to.split('-').map(Number);
    if (fy !== ty || fm !== tm) return false;
    const fromDay = Number(selection.from.slice(8));
    return (
      fromDay === 1 &&
      (td === lastDayOfMonth(ty, tm) || selection.to === period.asOf)
    );
  }
  return (
    period.preset === 'mtd' ||
    period.preset === 'prev-month' ||
    period.preset === 'month'
  );
}

export function PeriodBar({
  period,
  selection,
  customOpen,
  customFrom,
  customTo,
  refreshing,
  onSelectPreset,
  onSelectMonth,
  onToggleCustom,
  onCustomChange,
  onApplyCustom,
}: {
  period: ClubHomePeriod;
  selection: PeriodSelection;
  customOpen: boolean;
  customFrom: string;
  customTo: string;
  refreshing?: boolean;
  onSelectPreset: (preset: 'mtd' | 'prev-month' | 'qtd' | 'ytd') => void;
  onSelectMonth: (month: string) => void;
  onToggleCustom: () => void;
  onCustomChange: (next: { from?: string; to?: string }) => void;
  onApplyCustom: () => void;
}) {
  const currentMonth = period.asOf.slice(0, 7);
  const activeMonth =
    selection.kind === 'month'
      ? selection.month
      : period.preset === 'mtd' ||
          (period.preset === 'month' && period.from.slice(0, 7) === currentMonth)
        ? currentMonth
        : period.from.slice(0, 7);
  const minMonth = monthsBackLimit(period.asOf);
  const canPrev = activeMonth > minMonth;
  const canNext = activeMonth < currentMonth;
  const monthNav = showMonthNav(period, selection);

  const activePreset = ((): string => {
    if (customOpen || selection.kind === 'custom') return 'custom-ui';
    if (selection.kind === 'preset') {
      if (selection.preset === 'prev-quarter') return 'qtd';
      return selection.preset;
    }
    if (selection.kind === 'month') {
      return selection.month === currentMonth ? 'mtd' : 'month';
    }
    return period.preset;
  })();

  const statusLine =
    period.status === 'open'
      ? `${period.label} · день ${period.elapsedDays} из ${period.bucketDays} · идёт`
      : `${period.label} · закрыт`;

  return (
    <div className="card space-y-3 !p-3 sm:!p-4">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {PRESETS.map((p) => {
            const active =
              activePreset === p.id ||
              (p.id === 'mtd' &&
                activePreset === 'month' &&
                selection.kind === 'month' &&
                selection.month === currentMonth);
            return (
              <button
                key={p.id}
                type="button"
                className={
                  active
                    ? 'btn-primary shrink-0 px-3 py-1.5 text-sm'
                    : 'btn-secondary shrink-0 px-3 py-1.5 text-sm'
                }
                onClick={() => {
                  if (p.id === 'custom-ui') {
                    onToggleCustom();
                    return;
                  }
                  onSelectPreset(p.id as 'mtd' | 'prev-month' | 'qtd' | 'ytd');
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        {refreshing ? (
          <div
            className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-fitgo-500 border-t-transparent"
            aria-label="Обновление"
          />
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {monthNav ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="btn-secondary px-2 py-1.5 disabled:opacity-40"
              disabled={!canPrev}
              aria-label="Предыдущий месяц"
              onClick={() => onSelectMonth(shiftMonth(activeMonth, -1))}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[9rem] text-center text-sm font-medium capitalize text-white">
              {monthLabel(activeMonth)}
            </span>
            <button
              type="button"
              className="btn-secondary px-2 py-1.5 disabled:opacity-40"
              disabled={!canNext}
              aria-label="Следующий месяц"
              onClick={() => onSelectMonth(shiftMonth(activeMonth, 1))}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <p className="text-sm font-medium text-white">{period.label}</p>
        )}
        <p className="text-xs text-slate-400 sm:text-sm">{statusLine}</p>
      </div>

      {customOpen ? (
        <div className="flex flex-wrap items-end gap-3 border-t border-slate-800 pt-3">
          <label className="text-sm">
            <span className="mb-1 block text-slate-400">С</span>
            <DateField
              value={customFrom}
              onChange={(v) => onCustomChange({ from: v })}
              max={period.asOf}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-slate-400">По</span>
            <DateField
              value={customTo}
              onChange={(v) => onCustomChange({ to: v })}
              max={period.asOf}
            />
          </label>
          <button
            type="button"
            className="btn-primary px-3 py-2 text-sm"
            onClick={onApplyCustom}
          >
            Показать
          </button>
        </div>
      ) : null}
    </div>
  );
}
