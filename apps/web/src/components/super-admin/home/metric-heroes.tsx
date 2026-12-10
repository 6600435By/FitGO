'use client';

import type {
  ClubHomeCompareWindow,
  ClubHomeMetric,
  ClubHomePayments,
} from '@fitgo/shared-types';
import Link from 'next/link';
import { formatCompareLine, money, moneyFull } from './format';

function PaceLine({
  pace,
  currency,
  isMoney,
}: {
  pace: NonNullable<ClubHomeMetric['pace']>;
  currency: string;
  isMoney: boolean;
}) {
  const per = isMoney
    ? `${money(pace.perDay)} ${currency}/день`
    : `${pace.perDay.toLocaleString('ru-RU')}/день`;
  const proj = isMoney
    ? `~${money(pace.projected)} ${currency}`
    : `~${pace.projected.toLocaleString('ru-RU')}`;
  let versus = '';
  if (pace.versusFullPrevPct != null) {
    const sign = pace.versusFullPrevPct > 0 ? '+' : '';
    versus = ` · к полному прошлому ${sign}${pace.versusFullPrevPct}%`;
  }
  return (
    <p className="mt-2 text-xs text-slate-400">
      Темп {per} · к концу {proj}
      {versus}
      <span className="block text-slate-500">
        продолжение текущего темпа, не план
      </span>
    </p>
  );
}

function MetricCard({
  title,
  metric,
  currency,
  href,
  isMoney,
  payments,
  compares,
}: {
  title: string;
  metric: ClubHomeMetric;
  currency: string;
  href: string;
  isMoney: boolean;
  payments?: ClubHomePayments;
  compares: ClubHomeCompareWindow[];
}) {
  const format = (n: number) =>
    isMoney ? `${money(Math.round(n))} ${currency}` : n.toLocaleString('ru-RU');

  const body = (
    <>
      <p className="text-xs text-slate-500">{title}</p>
      {metric.unavailable ? (
        <p className="mt-2 text-sm text-amber-200/90">
          {metric.hint ?? 'Нет данных'}
        </p>
      ) : (
        <p className="mt-1 text-xl font-semibold tabular-nums text-fitgo-300 sm:text-2xl">
          {isMoney
            ? `${moneyFull(metric.value)} ${currency}`
            : metric.value.toLocaleString('ru-RU')}
        </p>
      )}
      {!metric.unavailable ? (
        <div className="mt-3 space-y-1">
          {metric.compares.map((cmp) => {
            const win = compares.find((c) => c.key === cmp.key);
            const label = win?.label ?? cmp.key;
            // Use cmp.value / cmp.hint — do not gate on win.covered
            // (that flag is revenue-cache only).
            const line = formatCompareLine(cmp, label, format);
            return (
              <p key={cmp.key} className={`text-sm ${line.tone}`}>
                {line.text}
              </p>
            );
          })}
        </div>
      ) : null}
      {metric.pace && !metric.unavailable ? (
        <PaceLine pace={metric.pace} currency={currency} isMoney={isMoney} />
      ) : null}
      {payments ? (
        <p className="mt-2 text-[11px] text-slate-500">
          Нал {money(payments.cashMinor)} · карта {money(payments.cardMinor)}
          {payments.corpoMinor > 0
            ? ` · корпо ${money(payments.corpoMinor)}`
            : ''}
          {payments.otherMinor > 0
            ? ` · прочие ${money(payments.otherMinor)}`
            : ''}
          {payments.refundsMinor > 0
            ? ` · возвраты −${money(payments.refundsMinor)}`
            : ''}
        </p>
      ) : null}
    </>
  );

  if (isMoney) {
    return (
      <Link
        href={href}
        className="card block !p-3 transition hover:border-slate-600 sm:!p-4"
      >
        {body}
        <p className="mt-2 text-xs text-slate-500">Открыть продажи →</p>
      </Link>
    );
  }

  return (
    <Link
      href={href}
      className="card block !p-3 transition hover:border-slate-600 sm:!p-4"
    >
      {body}
      <p className="mt-2 text-xs text-slate-500">Аналитика клуба →</p>
    </Link>
  );
}

export function MetricHeroes({
  revenue,
  visits,
  payments,
  currency,
  compares,
  salesHref,
  analyticsHref,
}: {
  revenue: ClubHomeMetric;
  visits: ClubHomeMetric;
  payments: ClubHomePayments;
  currency: string;
  compares: ClubHomeCompareWindow[];
  salesHref: string;
  analyticsHref: string;
}) {
  return (
    <div className="grid gap-2 sm:gap-3 md:grid-cols-2">
      <MetricCard
        title="Выручка"
        metric={revenue}
        currency={currency}
        href={salesHref}
        isMoney
        payments={payments}
        compares={compares}
      />
      <MetricCard
        title="Уник. клиенты × дни (зал + ПТ/SPA)"
        metric={visits}
        currency={currency}
        href={analyticsHref}
        isMoney={false}
        compares={compares}
      />
    </div>
  );
}
