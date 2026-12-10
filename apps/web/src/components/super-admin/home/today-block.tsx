'use client';

import type { ClubHomeNow, ClubHomePeriod } from '@fitgo/shared-types';
import Link from 'next/link';

function shiftHours(startAt: string, endAt: string) {
  const fmt = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Minsk',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${fmt.format(new Date(startAt))}–${fmt.format(new Date(endAt))}`;
}

function isCurrentMonthView(period: ClubHomePeriod) {
  if (period.preset === 'mtd') return true;
  if (period.preset === 'month') {
    return period.from.slice(0, 7) === period.asOf.slice(0, 7);
  }
  return false;
}

export function TodayBlock({
  now,
  period,
}: {
  now: ClubHomeNow;
  period: ClubHomePeriod;
}) {
  const expanded = isCurrentMonthView(period);

  if (!expanded) {
    return (
      <div className="card flex flex-wrap items-center justify-between gap-2 !p-3 text-sm">
        <p className="text-slate-300">
          Сегодня:{' '}
          <Link href="/super-admin/staff-roster" className="text-fitgo-400">
            {now.onShift.length} на смене
          </Link>
          {' · '}
          <Link
            href="/super-admin/tasks?mode=attention&metric=overdue"
            className="text-rose-300"
          >
            {now.overdue} просрочено
          </Link>
          {now.birthdayToday > 0 ? (
            <>
              {' · '}
              <Link
                href="/super-admin/tasks?topic=birthday"
                className="text-white hover:text-fitgo-300"
              >
                ДР {now.birthdayToday}
              </Link>
            </>
          ) : null}
        </p>
        <Link
          href="/super-admin/tasks?mode=attention"
          className="text-xs text-fitgo-400 hover:underline"
        >
          Пульт →
        </Link>
      </div>
    );
  }

  return (
    <div className="grid gap-2 sm:gap-3 md:grid-cols-2">
      <div className="card !p-3 sm:!p-4">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-semibold sm:text-base">
            Сегодня на смене
          </h2>
          <Link
            href="/super-admin/staff-roster"
            className="text-sm text-fitgo-400"
          >
            График
          </Link>
        </div>
        {now.onShift.length === 0 ? (
          <p className="text-sm text-slate-400">
            В графике на сегодня никого нет
          </p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {now.onShift.map((row) => (
              <li
                key={`${row.userId}-${row.startAt}`}
                className="flex items-baseline justify-between gap-3 py-2 text-sm"
              >
                <span className="font-medium text-white">{row.name}</span>
                <span className="text-right text-slate-400">
                  {row.role}
                  <span className="ml-2 tabular-nums text-slate-500">
                    {shiftHours(row.startAt, row.endAt)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card space-y-3 !p-3 sm:!p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Задачи клуба</h2>
          <Link
            href="/super-admin/tasks?mode=attention"
            className="text-xs text-fitgo-400 hover:underline"
          >
            Пульт →
          </Link>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Link
            href="/super-admin/tasks?mode=attention&metric=overdue"
            className="rounded-xl bg-slate-800/60 px-2 py-2 text-center"
          >
            <p className="text-[10px] text-slate-500">Просрочено</p>
            <p className="text-lg font-semibold text-rose-300">{now.overdue}</p>
          </Link>
          <Link
            href="/super-admin/tasks?mode=attention&metric=unassigned"
            className="rounded-xl bg-slate-800/60 px-2 py-2 text-center"
          >
            <p className="text-[10px] text-slate-500">Без исполнителя</p>
            <p className="text-lg font-semibold text-white">{now.unassigned}</p>
          </Link>
          <Link
            href="/super-admin/tasks?mode=attention&metric=rework"
            className="rounded-xl bg-slate-800/60 px-2 py-2 text-center"
          >
            <p className="text-[10px] text-slate-500">Доработка</p>
            <p className="text-lg font-semibold text-amber-300">{now.rework}</p>
          </Link>
        </div>
        <p className="text-sm text-slate-400">
          Открытых:{' '}
          <span className="font-semibold text-white">{now.openTasks}</span>
          {now.birthdayToday > 0 ? (
            <>
              {' '}
              · ДР сегодня:{' '}
              <Link
                href="/super-admin/tasks?topic=birthday"
                className="font-semibold text-white hover:text-fitgo-300"
              >
                {now.birthdayToday}
              </Link>
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
}
