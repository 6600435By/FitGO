'use client';

import type { ClubAnalyticsReport } from '@fitgo/shared-types';
import Link from 'next/link';
import { useState } from 'react';
import { AnalyticsDataQualityBar } from './analytics-filters-bar';
import { MetricCard } from './metric-card';

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function money(minor: number, currency: string) {
  return `${(minor / 100).toLocaleString('ru-RU', {
    maximumFractionDigits: 0,
  })}\u00a0${currency}`;
}

function salesHref(
  from: string,
  to: string,
  extra: Record<string, string | undefined>,
) {
  const q = new URLSearchParams({ from, to });
  for (const [k, v] of Object.entries(extra)) {
    if (v) q.set(k, v);
  }
  return `/super-admin/sales?${q.toString()}`;
}

function controlHref(
  from: string,
  to: string,
  extra: Record<string, string | undefined>,
) {
  const q = new URLSearchParams({ from, to });
  for (const [k, v] of Object.entries(extra)) {
    if (v) q.set(k, v);
  }
  return `/super-admin/review-queue?${q.toString()}`;
}

function segmentDeltaLabel(deltaPct: number | null | undefined) {
  if (deltaPct == null) return null;
  const sign = deltaPct > 0 ? '+' : '';
  const color =
    deltaPct > 0
      ? 'text-emerald-400'
      : deltaPct < 0
        ? 'text-rose-400'
        : 'text-slate-500';
  return (
    <span className={`text-[11px] ${color}`}>
      {sign}
      {deltaPct}% к сравнению
    </span>
  );
}

export function ClubAnalyticsPanel({
  report,
  showPay,
  onFilterSegment,
}: {
  report: ClubAnalyticsReport;
  showPay: boolean;
  onFilterSegment?: (segment: string) => void;
}) {
  const [debtOpen, setDebtOpen] = useState<'client' | 'staff' | null>(null);
  const [callbackOpen, setCallbackOpen] = useState(false);
  const {
    money: m,
    members,
    newClientsCohort: cohort,
    visits,
    services,
    currency,
    from,
    to,
  } = report;
  const netRevenue = {
    ...m.revenue,
    value: Math.max(0, m.revenue.value - m.refunds.value),
    compareValue:
      m.revenue.compareValue != null && m.refunds.compareValue != null
        ? Math.max(0, m.revenue.compareValue - m.refunds.compareValue)
        : null,
    deltaPct: null as number | null,
  };
  const heatMax = Math.max(1, ...report.visits.heatmap.flat());
  const hourFrom = visits.heatmapHours?.from ?? 0;
  const hourTo = visits.heatmapHours?.to ?? 23;
  const hours = Array.from(
    { length: hourTo - hourFrom + 1 },
    (_, i) => hourFrom + i,
  );
  const days =
    visits.heatmapDays?.length > 0
      ? visits.heatmapDays
      : [0, 1, 2, 3, 4, 5, 6];
  const colTemplate = `32px repeat(${hours.length}, minmax(0, 1fr))`;

  return (
    <div className="space-y-4">
      <AnalyticsDataQualityBar
        coverage={report.coverage}
        filtersActive={report.appliedFilters?.active}
        provider={report.integrationHealth?.provider}
      />
      {report.dataSince && (
        <p className="text-xs text-slate-500">
          История продаж / выручки с {report.dataSince}. Сравнение:{' '}
          {report.compareFrom} — {report.compareTo}
        </p>
      )}
      {report.appliedFilters?.active && (
        <p className="text-xs text-amber-300/90">
          Деньги отфильтрованы. Проходы, база и заполняемость — по всему клубу.
        </p>
      )}

      {report.insights.length > 0 && (
        <div className="card space-y-2">
          <h3 className="font-semibold">Инсайты</h3>
          {report.insights.map((ins, i) => (
            <div
              key={i}
              className={`rounded-xl p-3 text-sm ${
                ins.severity === 'critical'
                  ? 'bg-rose-500/10'
                  : ins.severity === 'success'
                    ? 'bg-emerald-500/10'
                    : 'bg-slate-800/50'
              }`}
            >
              <p className="font-medium">{ins.title}</p>
              <p className="text-slate-400">{ins.body}</p>
              {ins.action && (
                <p className="mt-1 text-fitgo-400">{ins.action}</p>
              )}
            </div>
          ))}
        </div>
      )}

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-300">Деньги</h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <MetricCard
            label="Выручка"
            metric={m.revenue}
            currency={currency}
            href={salesHref(from, to, { op: 'payment' })}
          />
          <MetricCard
            label="Чистая после возвратов"
            metric={netRevenue}
            currency={currency}
          />
          <MetricCard
            label="Средний чек"
            metric={m.avgCheck}
            currency={currency}
            href={salesHref(from, to, { op: 'payment' })}
          />
          <MetricCard
            label="Возвраты"
            metric={m.refunds}
            currency={currency}
            href={salesHref(from, to, { op: 'refund' })}
          />
          <MetricCard
            label="Дебиторка (на сегодня)"
            metric={m.debtOutstanding}
            currency={currency}
            href={salesHref(from, to, { op: 'unpaid' })}
          />
        </div>
        {m.segmentGapMinor != null && Math.abs(m.segmentGapMinor) > 100 && (
          <p className="mt-2 text-xs text-amber-300">
            Сегменты не сходятся с приходом на{' '}
            {money(Math.abs(m.segmentGapMinor), currency)}
          </p>
        )}
        {m.debtBreakdown && (
          <div className="card mt-3">
            <p className="mb-2 text-sm font-medium">Дебиторка — расшифровка</p>
            <ul className="space-y-2 text-sm text-slate-300">
              {(
                [
                  {
                    id: 'client' as const,
                    label: 'Клиенты',
                    total: m.debtBreakdown.clientsMinor,
                    segments: m.debtBreakdown.clientsBySegment ?? [],
                  },
                  {
                    id: 'staff' as const,
                    label: 'Сотрудники',
                    total: m.debtBreakdown.staffMinor,
                    segments: m.debtBreakdown.staffBySegment ?? [],
                  },
                ] as const
              ).map((group) => (
                <li key={group.id}>
                  <div className="flex justify-between gap-3">
                    <button
                      type="button"
                      className="text-left text-fitgo-400 hover:underline"
                      onClick={() =>
                        setDebtOpen((cur) =>
                          cur === group.id ? null : group.id,
                        )
                      }
                    >
                      {group.label}
                      <span className="ml-1 text-slate-500">
                        {debtOpen === group.id ? '▾' : '▸'}
                      </span>
                    </button>
                    <Link
                      href={salesHref(from, to, {
                        op: 'unpaid',
                        debtor: group.id,
                      })}
                      className="hover:underline"
                    >
                      {money(group.total, currency)}
                    </Link>
                  </div>
                  {debtOpen === group.id && (
                    <ul className="mt-1 space-y-1 border-l border-slate-700 pl-3 text-xs">
                      {group.segments.map((s) => (
                        <li
                          key={s.key}
                          className="flex justify-between gap-2 text-slate-400"
                        >
                          <Link
                            href={salesHref(from, to, {
                              op: 'unpaid',
                              debtor: group.id,
                              segment: s.key,
                            })}
                            className="text-fitgo-400/90 hover:underline"
                          >
                            {s.label}
                          </Link>
                          <span>{money(s.amountMinor, currency)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {m.installments && (
          <div className="card mt-3">
            <p className="mb-2 text-sm font-medium">Рассрочки (на сегодня)</p>
            <ul className="space-y-1 text-sm text-slate-300">
              <li className="flex justify-between gap-3">
                <span>К оплате в этом месяце</span>
                <span>
                  {money(m.installments.dueThisMonthMinor, currency)}
                </span>
              </li>
              <li className="flex justify-between gap-3">
                <span>Продано в рассрочку</span>
                <span>
                  {money(m.installments.soldTotalMinor, currency)}
                </span>
              </li>
              <li className="flex justify-between gap-3">
                <span>Просрочено</span>
                <span>
                  {money(m.installments.overdueMinor, currency)}
                </span>
              </li>
            </ul>
          </div>
        )}
        <div className="card mt-3">
          <p className="mb-2 text-sm font-medium">По способу оплаты</p>
          <ul className="space-y-1 text-sm text-slate-300">
            {(
              [
                ['Наличные', 'cash', m.byPayment.cashMinor],
                ['Карта', 'card', m.byPayment.cardMinor],
                ['Безнал', 'cashless', m.byPayment.cashlessMinor],
                ['ЛС', 'personalAccount', m.byPayment.personalAccountMinor],
              ] as const
            ).map(([label, payment, amount]) => (
              <li key={payment} className="flex justify-between">
                <Link
                  href={salesHref(from, to, { op: 'payment', payment })}
                  className="text-fitgo-400 hover:underline"
                >
                  {label}
                </Link>
                <span>{money(amount, currency)}</span>
              </li>
            ))}
            <li className="flex justify-between">
              <span>Корпо</span>
              <span>{money(m.byPayment.corpoMinor, currency)}</span>
            </li>
            {m.byPayment.otherMinor > 0 && (
              <li className="flex justify-between">
                <span>Прочее</span>
                <span>{money(m.byPayment.otherMinor, currency)}</span>
              </li>
            )}
          </ul>
        </div>
        <div className="card mt-3">
          <p className="mb-2 text-sm font-medium">По сегментам</p>
          <p className="mb-2 text-[11px] text-slate-500">
            Суммы до возвратов. Сравнение:{' '}
            {report.compareFrom} — {report.compareTo}
          </p>
          <ul className="space-y-2">
            {m.bySegment.map((s) => (
              <li key={s.key} className="text-sm">
                <div className="flex justify-between gap-2">
                  <button
                    type="button"
                    className="text-left text-fitgo-400 hover:underline"
                    onClick={() => onFilterSegment?.(s.key)}
                  >
                    {s.label}
                  </button>
                  <span className="text-right text-slate-400">
                    <Link
                      href={salesHref(from, to, {
                        op: 'payment',
                        segment:
                          s.key === 'unclassified' || s.key === 'corporate'
                            ? undefined
                            : s.key,
                      })}
                      className="hover:underline"
                    >
                      {money(s.amountMinor, currency)}
                    </Link>{' '}
                    · {Math.round(s.share * 100)}%
                    {segmentDeltaLabel(s.deltaPct) && (
                      <>
                        <br />
                        {segmentDeltaLabel(s.deltaPct)}
                      </>
                    )}
                  </span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-slate-800">
                  <div
                    className="h-2 rounded-full bg-fitgo-500"
                    style={{ width: `${Math.round(s.share * 100)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-300">
          Клиентская база
        </h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <MetricCard label="Активные абонементы" metric={members.active} />
          <MetricCard label="Первый абонемент" metric={members.newClients} />
          <MetricCard label="Продления" metric={members.renewals} />
          <MetricCard label="% продлений" metric={members.renewalRate} />
          <MetricCard label="Отток" metric={members.churn} />
          <MetricCard label="Заморозки" metric={members.frozen} />
          <MetricCard label="Истекают 7 дн." metric={members.expiring7} />
          <MetricCard label="Истекают 30 дн." metric={members.expiring30} />
        </div>
      </section>

      {cohort && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-slate-300">
            Новые клиенты (регистрация)
          </h3>
          {!cohort.available ? (
            <p className="text-sm text-amber-400/90">
              {cohort.unavailableHint ??
                'Нет выгрузки регистраций из 1С'}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7">
                <MetricCard
                  label="Зарегистрировано"
                  metric={cohort.registered}
                />
                <MetricCard
                  label="Конверсия в покупку"
                  metric={cohort.purchaseConversionPct}
                />
                <MetricCard
                  label="Конверсия в абонемент"
                  metric={cohort.membershipConversionPct}
                />
                <MetricCard
                  label="Удержание 30 дн."
                  metric={cohort.retained30Pct}
                />
                <MetricCard
                  label="Удержание 90 дн."
                  metric={cohort.retained90Pct}
                />
                <MetricCard
                  label="Медиана до визита"
                  metric={cohort.medianDaysToVisit}
                />
                <MetricCard
                  label="Медиана до оплаты"
                  metric={cohort.medianDaysToPurchase}
                />
              </div>
              {(cohort.immature30 > 0 || cohort.withoutUnit > 0) && (
                <p className="mt-2 text-xs text-slate-500">
                  {cohort.immature30 > 0 && (
                    <>
                      Ещё рано оценивать (&lt;30 дн.): {cohort.immature30}
                      {cohort.immature90 > 0
                        ? ` · &lt;90 дн.: ${cohort.immature90}`
                        : ''}
                    </>
                  )}
                  {cohort.immature30 > 0 && cohort.withoutUnit > 0
                    ? ' · '
                    : ''}
                  {cohort.withoutUnit > 0 && (
                    <>Без структурной единицы: {cohort.withoutUnit}</>
                  )}
                </p>
              )}
              <div className="card mt-3 overflow-x-auto">
                <p className="mb-2 text-sm font-medium">Воронка</p>
                <ul className="space-y-1 text-sm text-slate-300">
                  {(
                    [
                      [
                        'Зарегистрирован',
                        cohort.funnel.registered,
                        cohort.funnel.registered,
                      ],
                      [
                        'Был в зале',
                        cohort.funnel.visited,
                        cohort.funnel.registered,
                      ],
                      [
                        'Что-то оплатил',
                        cohort.funnel.purchasedAny,
                        cohort.funnel.registered,
                      ],
                      [
                        'Купил абонемент',
                        cohort.funnel.purchasedMembership,
                        cohort.funnel.registered,
                      ],
                      [
                        'Второй визит ≤30 дн.',
                        cohort.funnel.returned30,
                        cohort.matured30,
                      ],
                      [
                        'Ещё в клубе на 30 дн.',
                        cohort.funnel.retained30,
                        cohort.matured30,
                      ],
                      [
                        'Ещё в клубе на 90 дн.',
                        cohort.funnel.retained90,
                        cohort.matured90,
                      ],
                    ] as const
                  ).map(([label, n, denom]) => {
                    const pct =
                      denom > 0
                        ? Math.round((n / denom) * 1000) / 10
                        : 0;
                    const allsportsNote =
                      label === 'Что-то оплатил' &&
                      (cohort.funnel.purchasedAllsports ?? 0) > 0
                        ? ` · в т.ч. Allsports ${cohort.funnel.purchasedAllsports}`
                        : '';
                    return (
                      <li key={label}>
                        <div className="flex justify-between gap-2">
                          <span>{label}</span>
                          <span className="tabular-nums text-slate-400">
                            {n}
                            {denom > 0 ? ` · ${pct}%` : ''}
                            {allsportsNote}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-slate-800">
                          <div
                            className="h-1.5 rounded-full bg-fitgo-500"
                            style={{
                              width: `${Math.min(100, pct)}%`,
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
              {cohort.daysToPurchaseBuckets.length > 0 && (
                <div className="card mt-3">
                  <p className="mb-2 text-sm font-medium">
                    Дни до первой оплаты (созревшие ≥30 дн.)
                  </p>
                  <ul className="grid grid-cols-2 gap-2 text-sm md:grid-cols-3 lg:grid-cols-6">
                    {cohort.daysToPurchaseBuckets.map((b) => (
                      <li
                        key={b.key}
                        className="rounded border border-slate-800 px-2 py-1.5"
                      >
                        <div className="text-xs text-slate-500">{b.label}</div>
                        <div className="tabular-nums font-medium">{b.count}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {cohort.firstPurchaseBySegment.length > 0 && (
                <div className="card mt-3">
                  <p className="mb-2 text-sm font-medium">Первая покупка</p>
                  <ul className="space-y-1 text-sm text-slate-300">
                    {cohort.firstPurchaseBySegment.map((s) => (
                      <li
                        key={s.segment}
                        className="flex justify-between gap-2"
                      >
                        <span>{s.label}</span>
                        <span className="tabular-nums text-slate-400">
                          {s.count}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(cohort.bySource.length > 0 ||
                cohort.byAuthor.length > 0 ||
                (cohort.allsportsChannel?.totalClients ?? 0) > 0) && (
                <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {cohort.bySource.length > 0 && (
                    <div className="card">
                      <p className="mb-2 text-sm font-medium">По источнику</p>
                      <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
                        {cohort.bySource.slice(0, 12).map((s) => (
                          <li
                            key={s.key}
                            className="flex justify-between gap-2 text-slate-300"
                          >
                            <span className="truncate">{s.label}</span>
                            <span className="shrink-0 tabular-nums text-slate-400">
                              {s.registered} / абн. {s.purchasedMembership}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {cohort.byAuthor.length > 0 && (
                    <div className="card">
                      <p className="mb-2 text-sm font-medium">По менеджеру</p>
                      <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
                        {cohort.byAuthor.slice(0, 12).map((s) => (
                          <li
                            key={s.key}
                            className="flex justify-between gap-2 text-slate-300"
                          >
                            <span className="truncate">{s.label}</span>
                            <span className="shrink-0 tabular-nums text-slate-400">
                              {s.registered} / абн. {s.purchasedMembership}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {(cohort.allsportsChannel?.totalClients ?? 0) > 0 && (
                    <div className="card">
                      <p className="mb-2 text-sm font-medium">
                        Канал Allsports
                      </p>
                      <ul className="space-y-1 text-sm text-slate-300">
                        <li className="flex justify-between gap-2">
                          <span>Всего с продажей</span>
                          <span className="tabular-nums text-slate-400">
                            {cohort.allsportsChannel.totalClients}
                          </span>
                        </li>
                        <li className="flex justify-between gap-2">
                          <span>Новые (рег. в периоде)</span>
                          <span className="tabular-nums text-slate-400">
                            {cohort.allsportsChannel.newClients}
                          </span>
                        </li>
                        <li className="flex justify-between gap-2">
                          <span>С проходом турникета</span>
                          <span className="tabular-nums text-slate-400">
                            {cohort.allsportsChannel.withHallVisit}
                          </span>
                        </li>
                      </ul>
                      <p className="mt-2 text-[11px] leading-snug text-slate-500">
                        В кассу 0 · партнёр закрывает месяц · сумма в корпо
                      </p>
                    </div>
                  )}
                </div>
              )}
              {cohort.callbackTotal > 0 && (
                <div className="card mt-3">
                  <button
                    type="button"
                    className="flex w-full items-start justify-between gap-3 text-left"
                    onClick={() => setCallbackOpen((v) => !v)}
                    aria-expanded={callbackOpen}
                  >
                    <div>
                      <p className="text-sm font-medium">
                        Без визита / без покупки ({cohort.callbackTotal})
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Не был в зале{' '}
                        <span className="tabular-nums text-slate-400">
                          {cohort.callbackReasonCounts?.noVisit ?? 0}
                        </span>
                        {' · '}
                        Не купил{' '}
                        <span className="tabular-nums text-slate-400">
                          {cohort.callbackReasonCounts?.noPurchase ?? 0}
                        </span>
                        {' · '}
                        Оба{' '}
                        <span className="tabular-nums text-slate-400">
                          {cohort.callbackReasonCounts?.both ?? 0}
                        </span>
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-slate-500">
                      {callbackOpen ? 'Свернуть' : 'Показать список'}
                    </span>
                  </button>
                  {callbackOpen && (
                    <div className="mt-3 max-h-72 overflow-auto border-t border-slate-800 pt-2">
                      {cohort.callbackTotal > cohort.callbackList.length && (
                        <p className="mb-2 text-[11px] text-slate-500">
                          Показаны {cohort.callbackList.length} из{' '}
                          {cohort.callbackTotal}
                        </p>
                      )}
                      <table className="w-full min-w-[520px] text-left text-sm">
                        <thead className="sticky top-0 z-10 bg-slate-900 text-xs text-slate-500">
                          <tr>
                            <th className="px-2 py-1 font-medium">Клиент</th>
                            <th className="px-2 py-1 font-medium">Телефон</th>
                            <th className="px-2 py-1 font-medium">Рег.</th>
                            <th className="px-2 py-1 font-medium">Визит</th>
                            <th className="px-2 py-1 font-medium">Оплата</th>
                            <th className="px-2 py-1 font-medium">Причина</th>
                          </tr>
                        </thead>
                        <tbody>
                          {cohort.callbackList.map((row) => (
                            <tr
                              key={row.clientExternalId}
                              className="border-t border-slate-800"
                            >
                              <td className="px-2 py-1.5">
                                {row.name ?? '—'}
                                {row.duplicatePhone && (
                                  <span
                                    className="ml-1 text-[10px] text-amber-400"
                                    title="Тот же телефон у другой карточки"
                                  >
                                    дубль тел.
                                  </span>
                                )}
                              </td>
                              <td className="px-2 py-1.5 tabular-nums text-slate-400">
                                {row.phone ?? '—'}
                              </td>
                              <td className="px-2 py-1.5 tabular-nums text-slate-400">
                                {row.registeredAt}
                              </td>
                              <td className="px-2 py-1.5 tabular-nums text-slate-400">
                                {row.firstVisitAt ?? '—'}
                              </td>
                              <td className="px-2 py-1.5 tabular-nums text-slate-400">
                                {row.firstPaidAt ?? '—'}
                              </td>
                              <td className="px-2 py-1.5 text-slate-400">
                                {row.reasons
                                  .map((r) =>
                                    r === 'no_visit'
                                      ? 'Не был в зале'
                                      : 'Не купил',
                                  )
                                  .join(' · ')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-300">
          Проходы в зал
        </h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <MetricCard label="Проходы" metric={visits.total} />
          <MetricCard label="Уникальные" metric={visits.uniqueClients} />
          <MetricCard
            label="Проходов / абонемент"
            metric={visits.avgPerActiveMembership}
          />
          <MetricCard label="Спящие 14+ дн." metric={visits.sleeping} />
        </div>
        <div className="card mt-3 overflow-x-auto">
          <p className="mb-2 text-sm font-medium">Загрузка по дням / часам</p>
          <div className="min-w-[320px]">
            <div
              className="mb-1 grid gap-0.5 text-[9px] text-slate-500"
              style={{ gridTemplateColumns: colTemplate }}
            >
              <span />
              {hours.map((h) => (
                <span key={h} className="text-center">
                  {h}
                </span>
              ))}
            </div>
            {days.map((di) => {
              const row = visits.heatmap[di] ?? [];
              return (
                <div
                  key={di}
                  className="mb-0.5 grid gap-0.5"
                  style={{ gridTemplateColumns: colTemplate }}
                >
                  <span className="text-[10px] text-slate-400">
                    {WEEKDAYS[di]}
                  </span>
                  {hours.map((hi) => {
                    const v = row[hi] ?? 0;
                    const intensity = v / heatMax;
                    return (
                      <div
                        key={hi}
                        title={`${WEEKDAYS[di]} ${hi}:00 — ${v}`}
                        className="h-3 rounded-sm"
                        style={{
                          backgroundColor: `rgba(20, 184, 138, ${0.08 + intensity * 0.92})`,
                        }}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-300">
          Групповые программы
        </h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <MetricCard
            label="Проведено"
            metric={services.group.sessions}
            href={controlHref(from, to, {
              kind: 'GROUP',
              status: 'COMPLETED',
            })}
          />
          <MetricCard
            label="Заполняемость"
            metric={services.group.avgFillPct}
          />
          {services.groupOps && (
            <>
              <div className="card p-3 text-sm">
                <p className="text-slate-400">Явка</p>
                <p className="text-lg font-semibold">
                  {services.groupOps.attendancePct != null
                    ? `${services.groupOps.attendancePct}%`
                    : 'н/д'}
                </p>
              </div>
              <div className="card p-3 text-sm">
                <p className="text-slate-400">Отмены / неявка</p>
                <p className="text-lg font-semibold">
                  {services.groupOps.cancelRatePct ?? '—'}% /{' '}
                  {services.groupOps.noShowPct ?? '—'}%
                </p>
              </div>
            </>
          )}
        </div>
        {(report.groupPrograms?.length ?? 0) > 0 && (
          <div className="card mt-3 overflow-x-auto">
            <p className="mb-2 text-sm font-medium">Программы по заполняемости</p>
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-1">Программа</th>
                  <th className="px-2 text-right">Занятия</th>
                  <th className="px-2 text-right">Отменено</th>
                  <th className="px-2 text-right">Пришло</th>
                  <th className="px-2 text-right">Заполн.</th>
                </tr>
              </thead>
              <tbody>
                {report.groupPrograms!.slice(0, 8).map((p) => (
                  <tr key={p.title} className="border-t border-slate-700/50">
                    <td className="py-1">{p.title}</td>
                    <td className="px-2 text-right">{p.sessions}</td>
                    <td className="px-2 text-right">{p.cancelledSessions}</td>
                    <td className="px-2 text-right">{p.attendedTotal}</td>
                    <td className="px-2 text-right">
                      {p.fillPct != null ? `${p.fillPct}%` : 'н/д'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Link
              href={`/super-admin/analytics?tab=staff&department=GROUP_TRAINER&from=${from}&to=${to}`}
              className="mt-2 inline-block text-sm text-fitgo-400 hover:underline"
            >
              Тренеры ГП →
            </Link>
          </div>
        )}
        {services.group.bottomDirections.length > 0 && (
          <div className="card mt-3">
            <p className="mb-2 text-sm font-medium">Низкая заполняемость</p>
            <ul className="space-y-1 text-sm">
              {services.group.bottomDirections.map((d) => (
                <li key={d.title} className="flex justify-between">
                  <span>{d.title}</span>
                  <span className="text-slate-400">
                    {d.sessions} · {d.fillPct}%
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-300">ПТ и SPA</h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <MetricCard
            label="ПТ проведено"
            metric={services.pt.completed}
            href={controlHref(from, to, { kind: 'PT', status: 'COMPLETED' })}
          />
          <MetricCard
            label="ПТ доля подарочных"
            metric={services.pt.giftSharePct}
            href={controlHref(from, to, {
              kind: 'PT',
              status: 'COMPLETED',
              payment: 'GIFT',
            })}
          />
          <MetricCard
            label="SPA оказано"
            metric={services.spa.completed}
            href={controlHref(from, to, { kind: 'SPA', status: 'COMPLETED' })}
          />
        </div>
        <div className="card mt-3 text-sm text-slate-300">
          SPA: квота абонемента {services.spa.quota} · оплата / блоки{' '}
          {services.spa.paid} · Allsports БИОИМПЕДАНС {services.spa.allsports}
          {(services.spa.unknown ?? 0) > 0
            ? ` · без источника ${services.spa.unknown}`
            : ''}
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-sm">
          <Link
            href={`/super-admin/analytics?tab=staff&department=PT_TRAINER&from=${from}&to=${to}`}
            className="text-fitgo-400 hover:underline"
          >
            Персональные тренеры →
          </Link>
          <Link
            href={`/super-admin/analytics?tab=staff&department=SPECIALIST&from=${from}&to=${to}`}
            className="text-fitgo-400 hover:underline"
          >
            SPA-специалисты →
          </Link>
        </div>
      </section>

      {showPay && report.fot && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-slate-300">ФОТ</h3>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <MetricCard
              label="ФОТ"
              metric={report.fot.fotMinor}
              currency={currency}
            />
            <MetricCard
              label="ФОТ / выручка"
              metric={report.fot.fotShareOfRevenuePct}
            />
            <MetricCard
              label="Выручка / сотрудник"
              metric={report.fot.revenuePerStaffMinor}
              currency={currency}
            />
          </div>
        </section>
      )}

      {((report.trainerRankingsPt?.length ?? 0) > 0 ||
        (report.trainerRankingsGroup?.length ?? 0) > 0 ||
        report.trainerRankings.length > 0) && (
        <div className="space-y-4">
          {(report.trainerRankingsPt?.length
            ? report.trainerRankingsPt
            : report.trainerRankings.map((t) => ({
                trainerId: t.trainerId,
                name: t.name,
                completed: t.completedPt,
                paid: t.paidPt,
                debt: t.debtPt,
                gift: 0,
                activeClients: t.activeClients,
                amountMinor: t.amountMinor,
              }))
          ).length > 0 && (
            <div className="card overflow-x-auto">
              <h3 className="mb-1 font-semibold">Рейтинг ПТ</h3>
              <p className="mb-3 text-xs text-slate-500">
                Проведено = занятия и разовые продажи, как колонка ПТ в
                Персонал (без солярия, зала и пакетов)
              </p>
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="pb-2 pr-2">Тренер</th>
                    <th className="pb-2 pr-2 text-right">Проведено</th>
                    <th className="pb-2 pr-2 text-right">Оплачено</th>
                    <th className="pb-2 pr-2 text-right">Долг</th>
                    <th className="pb-2 pr-2 text-right">Подарок</th>
                    <th className="pb-2 pr-2 text-right">Клиентов</th>
                    <th className="pb-2 text-right">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {(report.trainerRankingsPt?.length
                    ? report.trainerRankingsPt
                    : report.trainerRankings.map((t) => ({
                        trainerId: t.trainerId,
                        name: t.name,
                        score: t.score,
                        completed: t.completedPt,
                        paid: t.paidPt,
                        debt: t.debtPt,
                        gift: 0,
                        activeClients: t.activeClients,
                        amountMinor: t.amountMinor,
                      }))
                  ).map((t, i) => {
                    const row = t as {
                      giftToPaidPct?: number | null;
                      reformerPersonal?: number;
                    };
                    const giftPct =
                      typeof row.giftToPaidPct === 'number'
                        ? row.giftToPaidPct
                        : null;
                    const refPersonal =
                      typeof row.reformerPersonal === 'number'
                        ? row.reformerPersonal
                        : 0;
                    return (
                    <tr key={t.trainerId} className="border-t border-slate-800">
                      <td className="py-2 pr-2">
                        <Link
                          href={controlHref(from, to, {
                            kind: 'PT',
                            performerId: t.trainerId,
                            status: 'COMPLETED',
                          })}
                          className="text-fitgo-400 hover:underline"
                        >
                          {i + 1}. {t.name}
                        </Link>
                        {giftPct != null ? (
                          <p className="text-[10px] text-slate-500">
                            {`под→опл. ${giftPct}%${refPersonal ? ` · реф.инд. ${refPersonal}` : ''}`}
                          </p>
                        ) : refPersonal > 0 ? (
                          <p className="text-[10px] text-slate-500">
                            {`реф.инд. ${refPersonal}`}
                          </p>
                        ) : null}
                      </td>
                      <td className="py-2 pr-2 text-right">
                        <Link
                          href={controlHref(from, to, {
                            kind: 'PT',
                            performerId: t.trainerId,
                            status: 'COMPLETED',
                          })}
                          className="text-fitgo-400 hover:underline"
                        >
                          {t.completed}
                        </Link>
                      </td>
                      <td className="py-2 pr-2 text-right">
                        <Link
                          href={controlHref(from, to, {
                            kind: 'PT',
                            performerId: t.trainerId,
                            payment: 'PAID',
                            status: 'COMPLETED',
                          })}
                          className="text-fitgo-400 hover:underline"
                        >
                          {t.paid}
                        </Link>
                      </td>
                      <td className="py-2 pr-2 text-right">
                        <Link
                          href={controlHref(from, to, {
                            kind: 'PT',
                            performerId: t.trainerId,
                            payment: 'DEBT',
                            status: 'COMPLETED',
                          })}
                          className="text-fitgo-400 hover:underline"
                        >
                          {t.debt}
                        </Link>
                      </td>
                      <td className="py-2 pr-2 text-right">{t.gift}</td>
                      <td className="py-2 pr-2 text-right">{t.activeClients}</td>
                      <td className="py-2 text-right text-slate-400">
                        {money(t.amountMinor, currency)}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {(report.trainerRankingsGroup?.length ?? 0) > 0 && (
            <div className="card overflow-x-auto">
              <h3 className="mb-1 font-semibold">Рейтинг ГП</h3>
              <p className="mb-3 text-xs text-slate-500">
                Заполняемость = пришло / ёмкость занятия
              </p>
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="pb-2 pr-2">Тренер</th>
                    <th className="pb-2 pr-2 text-right">Занятия</th>
                    <th className="pb-2 pr-2 text-right">Записалось</th>
                    <th className="pb-2 pr-2 text-right">Пришло</th>
                    <th className="pb-2 pr-2 text-right">Заполн.%</th>
                    <th className="pb-2 pr-2 text-right">Отмены%</th>
                    <th className="pb-2 text-right">Клиентов</th>
                  </tr>
                </thead>
                <tbody>
                  {report.trainerRankingsGroup!.map((t, i) => (
                    <tr key={t.trainerId} className="border-t border-slate-800">
                      <td className="py-2 pr-2">
                        <Link
                          href={controlHref(from, to, {
                            kind: 'GROUP',
                            performerId: t.trainerId,
                            status: 'COMPLETED',
                          })}
                          className="text-fitgo-400 hover:underline"
                        >
                          {i + 1}. {t.name}
                        </Link>
                        {t.reformerGroup ? (
                          <p className="text-[10px] text-slate-500">
                            реформер {t.reformerGroup}
                          </p>
                        ) : null}
                      </td>
                      <td className="py-2 pr-2 text-right">
                        <Link
                          href={controlHref(from, to, {
                            kind: 'GROUP',
                            performerId: t.trainerId,
                            status: 'COMPLETED',
                          })}
                          className="text-fitgo-400 hover:underline"
                        >
                          {t.sessions}
                        </Link>
                      </td>
                      <td className="py-2 pr-2 text-right">{t.bookedTotal}</td>
                      <td className="py-2 pr-2 text-right">{t.arrivedTotal}</td>
                      <td className="py-2 pr-2 text-right">
                        {t.avgFillPct != null ? `${t.avgFillPct}%` : '—'}
                      </td>
                      <td className="py-2 pr-2 text-right">
                        {t.cancelRatePct != null ? `${t.cancelRatePct}%` : '—'}
                      </td>
                      <td className="py-2 text-right">{t.activeClients}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="card text-sm text-slate-400">
        Интеграция: {report.integrationHealth?.provider ?? 'не настроен'}
        {report.integrationHealth?.clubExternalId &&
          ` · ${report.integrationHealth.clubExternalId}`}
      </div>
    </div>
  );
}
