'use client';

import type { ClubHomeReport } from '@fitgo/shared-types';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { MetricHeroes } from '@/components/super-admin/home/metric-heroes';
import {
  PeriodBar,
  type PeriodSelection,
} from '@/components/super-admin/home/period-bar';
import { SalesMixPanel } from '@/components/super-admin/home/sales-mix-panel';
import { SeriesChart } from '@/components/super-admin/home/series-chart';
import { TodayBlock } from '@/components/super-admin/home/today-block';
import { api } from '@/lib/api';
import { getToken, getUser } from '@/lib/auth';

function selectionFromQuery(sp: URLSearchParams): PeriodSelection {
  const from = sp.get('from');
  const to = sp.get('to');
  if (from && to) return { kind: 'custom', from, to };
  const month = sp.get('month');
  if (month) return { kind: 'month', month };
  const preset = sp.get('preset');
  if (
    preset === 'mtd' ||
    preset === 'prev-month' ||
    preset === 'qtd' ||
    preset === 'prev-quarter' ||
    preset === 'ytd'
  ) {
    return { kind: 'preset', preset };
  }
  return { kind: 'preset', preset: 'mtd' };
}

function queryFromSelection(sel: PeriodSelection): string {
  const q = new URLSearchParams();
  if (sel.kind === 'custom') {
    q.set('from', sel.from);
    q.set('to', sel.to);
  } else if (sel.kind === 'month') {
    q.set('month', sel.month);
  } else if (sel.preset !== 'mtd') {
    q.set('preset', sel.preset);
  }
  return q.toString();
}

function narrativeClass(severity: NonNullable<ClubHomeReport['narrative']>['severity']) {
  if (severity === 'critical') return 'bg-rose-500/10 text-rose-100';
  if (severity === 'warning') return 'bg-amber-500/10 text-amber-100';
  if (severity === 'success') return 'bg-emerald-500/10 text-emerald-100';
  return 'bg-slate-800/60 text-slate-200';
}

function SuperAdminHomeInner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selection = useMemo(
    () => selectionFromQuery(searchParams),
    [searchParams],
  );

  const [data, setData] = useState<ClubHomeReport | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [customOpen, setCustomOpen] = useState(selection.kind === 'custom');
  const [customFrom, setCustomFrom] = useState(
    selection.kind === 'custom' ? selection.from : '',
  );
  const [customTo, setCustomTo] = useState(
    selection.kind === 'custom' ? selection.to : '',
  );

  const pushSelection = useCallback(
    (next: PeriodSelection) => {
      const qs = queryFromSelection(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname, router],
  );

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    const ac = new AbortController();
    setError('');
    setRefreshing(true);
    const opts =
      selection.kind === 'custom'
        ? {
            from: selection.from,
            to: selection.to,
            signal: ac.signal,
          }
        : selection.kind === 'month'
          ? { month: selection.month, signal: ac.signal }
          : selection.preset === 'mtd'
            ? { signal: ac.signal }
            : { preset: selection.preset, signal: ac.signal };
    api
      .superAdminOverview(token, opts)
      .then((report) => {
        if (ac.signal.aborted) return;
        setData(report);
        if (selection.kind !== 'custom') {
          setCustomFrom(report.period.from);
          setCustomTo(report.period.to);
        }
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setError(e instanceof Error ? e.message : 'Ошибка');
      })
      .finally(() => {
        if (!ac.signal.aborted) setRefreshing(false);
      });
    return () => ac.abort();
  }, [selection]);

  const accountUser = getUser();
  const clubName = accountUser?.club?.name;
  const accountFio = [accountUser?.lastName, accountUser?.firstName]
    .filter(Boolean)
    .join(' ');

  if (!data && !error) {
    return (
      <div className="flex justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-fitgo-500 border-t-transparent" />
      </div>
    );
  }

  if (!data && error) {
    return <p className="text-red-400">{error}</p>;
  }

  if (!data) return null;

  const salesHref = `/super-admin/sales?from=${data.period.from}&to=${data.period.to}`;
  const analyticsHref = `/super-admin/analytics?tab=club&from=${data.period.from}&to=${data.period.to}`;

  return (
    <div className="space-y-2 sm:space-y-4">
      {clubName || accountFio ? (
        <p className="text-xs text-slate-400 sm:text-sm">
          {clubName ? (
            <>
              Клуб <span className="font-medium text-white">{clubName}</span>
            </>
          ) : null}
          {clubName && accountFio ? (
            <span className="text-slate-600"> · </span>
          ) : null}
          {accountFio ? (
            <span className="font-medium text-white">{accountFio}</span>
          ) : null}
        </p>
      ) : null}

      <PeriodBar
        period={data.period}
        selection={selection}
        customOpen={customOpen}
        customFrom={customFrom || data.period.from}
        customTo={customTo || data.period.to}
        refreshing={refreshing}
        onSelectPreset={(preset) => {
          setCustomOpen(false);
          pushSelection({ kind: 'preset', preset });
        }}
        onSelectMonth={(month) => {
          setCustomOpen(false);
          const current = data.period.asOf.slice(0, 7);
          if (month === current) {
            pushSelection({ kind: 'preset', preset: 'mtd' });
          } else {
            pushSelection({ kind: 'month', month });
          }
        }}
        onToggleCustom={() => {
          setCustomOpen((v) => !v);
          if (!customFrom) setCustomFrom(data.period.from);
          if (!customTo) setCustomTo(data.period.to);
        }}
        onCustomChange={(next) => {
          if (next.from != null) setCustomFrom(next.from);
          if (next.to != null) setCustomTo(next.to);
        }}
        onApplyCustom={() => {
          if (!customFrom || !customTo) return;
          pushSelection({ kind: 'custom', from: customFrom, to: customTo });
          setCustomOpen(true);
        }}
      />

      {error ? (
        <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
          {error}
        </p>
      ) : null}

      <div
        className={`space-y-2 sm:space-y-4 ${refreshing ? 'opacity-60 transition-opacity' : ''}`}
      >
        {data.narrative ? (
          <div
            className={`rounded-xl px-3 py-2 text-sm ${narrativeClass(data.narrative.severity)}`}
          >
            {data.narrative.text}
          </div>
        ) : null}

        {(data.coverage.revenueSince || data.coverage.visitsSince) &&
        data.compares.some((c) => !c.covered) ? (
          <p className="text-xs text-amber-200/80">
            Сравнение частично н/д
            {data.coverage.revenueSince
              ? ` · выручка с ${data.coverage.revenueSince}`
              : ''}
            {data.coverage.visitsSince
              ? ` · визиты с ${data.coverage.visitsSince}`
              : ''}
          </p>
        ) : null}

        <MetricHeroes
          revenue={data.revenue}
          visits={data.visits}
          payments={data.payments}
          currency={data.currency}
          compares={data.compares}
          salesHref={salesHref}
          analyticsHref={analyticsHref}
        />

        <SeriesChart series={data.series} currency={data.currency} />

        <SalesMixPanel
          segments={data.segments}
          movers={data.movers}
          from={data.period.from}
          to={data.period.to}
        />

        <TodayBlock now={data.now} period={data.period} />
      </div>
    </div>
  );
}

export default function SuperAdminHomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-fitgo-500 border-t-transparent" />
        </div>
      }
    >
      <SuperAdminHomeInner />
    </Suspense>
  );
}
