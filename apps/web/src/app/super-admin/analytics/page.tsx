'use client';

import type {
  AnalyticsCompareMode,
  AnalyticsDepartment,
  ClubAnalyticsReport,
  FinanceAnalyticsReport,
  ManagerEfficiencyBlock,
  NomenclatureAnalyticsReport,
  PricingAnalyticsReport,
  StaffAnalyticsReport,
} from '@fitgo/shared-types';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AnalyticsFiltersBar,
  type AnalyticsFilterState,
} from '@/components/analytics/analytics-filters-bar';
import { ClubAnalyticsPanel } from '@/components/analytics/club-analytics-panel';
import { FinanceAnalyticsPanel } from '@/components/analytics/finance-analytics-panel';
import { MarketPricingPanel } from '@/components/analytics/market-pricing-panel';
import { MembershipEfficiencyPanel } from '@/components/analytics/membership-efficiency-panel';
import { NomenclatureAnalyticsPanel } from '@/components/analytics/nomenclature-analytics-panel';
import {
  PayVisibilityToggle,
  readPayVisibility,
} from '@/components/analytics/pay-visibility-toggle';
import { StaffAnalyticsTable } from '@/components/analytics/staff-analytics-table';
import { DateField } from '@/components/ui/date-field';
import {
  PeriodSpinner,
  RefetchOverlay,
} from '@/components/ui/refetch-overlay';
import { api } from '@/lib/api';
import { getToken, getUser, patchStoredUser } from '@/lib/auth';
import { hasExplicitQuery } from '@/lib/use-view-memory';
import {
  readViewMemory,
  writeViewMemory,
} from '@/lib/view-memory';
import { UserRole } from '@fitgo/shared-types';

type Tab =
  | 'club'
  | 'finance'
  | 'staff'
  | 'market'
  | 'nomenclature'
  | 'memberships';

function isoDate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function monthBounds(ref = new Date()) {
  const from = new Date(ref.getFullYear(), ref.getMonth(), 1);
  const to = new Date();
  return { from: isoDate(from), to: isoDate(to) };
}

function filtersKey(f: AnalyticsFilterState) {
  return [
    f.segment,
    f.employee,
    f.performer,
    f.product,
    f.payment,
    f.q,
  ].join('|');
}

/** Department is filtered client-side — one server payload per period/pay. */
function staffCacheKey(
  from: string,
  to: string,
  includePay: boolean,
  compare: string,
  f: AnalyticsFilterState,
) {
  return `${from}|${to}|${compare}|pay:${includePay ? 1 : 0}|${filtersKey(f)}`;
}

function clubCacheKey(
  from: string,
  to: string,
  compare: string,
  includePay: boolean,
  f: AnalyticsFilterState,
) {
  return `${from}|${to}|${compare}|pay:${includePay ? 1 : 0}|${filtersKey(f)}`;
}

function marketCacheKey(from: string, to: string, compare: string) {
  return `${from}|${to}|${compare}`;
}

function nomenclatureCacheKey(
  from: string,
  to: string,
  compare: string,
  f: AnalyticsFilterState,
) {
  return `${from}|${to}|${compare}|${filtersKey(f)}`;
}

function filterStaffReport(
  report: StaffAnalyticsReport,
  department: AnalyticsDepartment,
): StaffAnalyticsReport {
  const rows =
    department === 'ALL'
      ? report.rows
      : report.rows.filter((r) => r.department === department);
  const problemCount = rows.reduce(
    (a, r) => a + r.flags.filter((f) => f.severity === 'problem').length,
    0,
  );
  const achievementCount = rows.reduce(
    (a, r) => a + r.flags.filter((f) => f.severity === 'achievement').length,
    0,
  );
  const totals = {
    staffCount: new Set(rows.map((r) => r.userId)).size,
    hours: rows.reduce((a, r) => a + r.hours, 0),
    ...(report.includePay
      ? {
          totalEarnedMinor: rows.reduce(
            (a, r) => a + (r.pay?.totalEarnedMinor ?? 0),
            0,
          ),
          toPayMinor: rows.reduce((a, r) => a + (r.pay?.toPayMinor ?? 0), 0),
        }
      : {}),
  };
  return {
    ...report,
    department,
    rows,
    problemCount,
    achievementCount,
    totals,
  };
}

type AnalyticsViewMem = {
  tab: Tab;
  from: string;
  to: string;
  compare: AnalyticsCompareMode;
  department: AnalyticsDepartment;
};

function AnalyticsInner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const ownerId = getUser()?.id ?? '';

  const defaults = useMemo(() => monthBounds(), []);
  const memoryHydrated = useRef(false);

  useEffect(() => {
    if (!ownerId || memoryHydrated.current) return;
    memoryHydrated.current = true;
    const keys = ['tab', 'from', 'to', 'compare', 'department'];
    if (hasExplicitQuery(searchParams, keys)) {
      writeViewMemory(ownerId, pathname, 'main', {
        tab: (searchParams.get('tab') as Tab) || 'club',
        from: searchParams.get('from') || defaults.from,
        to: searchParams.get('to') || defaults.to,
        compare:
          (searchParams.get('compare') as AnalyticsCompareMode) || 'prev',
        department:
          (searchParams.get('department') as AnalyticsDepartment) || 'ALL',
      } satisfies AnalyticsViewMem);
      return;
    }
    const saved = readViewMemory<AnalyticsViewMem>(ownerId, pathname, 'main');
    if (!saved) return;
    const q = new URLSearchParams();
    q.set('tab', saved.tab || 'club');
    q.set('from', saved.from || defaults.from);
    q.set('to', saved.to || defaults.to);
    if (saved.compare && saved.compare !== 'prev') {
      q.set('compare', saved.compare);
    }
    if (saved.department && saved.department !== 'ALL') {
      q.set('department', saved.department);
    }
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount
  }, [ownerId]);

  const tab = (searchParams.get('tab') as Tab) || 'club';
  const from = searchParams.get('from') || defaults.from;
  const to = searchParams.get('to') || defaults.to;
  const compare = (searchParams.get('compare') as AnalyticsCompareMode) || 'prev';
  const department =
    (searchParams.get('department') as AnalyticsDepartment) || 'ALL';
  const filters: AnalyticsFilterState = {
    segment: searchParams.get('segment') || '',
    employee: searchParams.get('employee') || '',
    performer: searchParams.get('performer') || '',
    product: searchParams.get('product') || '',
    payment: searchParams.get('payment') || '',
    q: searchParams.get('q') || '',
  };
  const sessionUser = getUser();
  const isSuperAdmin = Boolean(
    sessionUser?.roles?.includes(UserRole.SUPER_ADMIN),
  );
  const [financeAccess, setFinanceAccess] = useState(
    Boolean(sessionUser?.financeAnalyticsEnabled),
  );
  const canSeeFinance = isSuperAdmin || financeAccess;

  const [showPay, setShowPay] = useState(false);
  const [club, setClub] = useState<ClubAnalyticsReport | null>(null);
  const [finance, setFinance] = useState<FinanceAnalyticsReport | null>(null);
  const [financeBusy, setFinanceBusy] = useState(false);
  const [staffAll, setStaffAll] = useState<StaffAnalyticsReport | null>(null);
  const [market, setMarket] = useState<PricingAnalyticsReport | null>(null);
  const [nomenclature, setNomenclature] =
    useState<NomenclatureAnalyticsReport | null>(null);
  const [managerEff, setManagerEff] = useState<ManagerEfficiencyBlock | null>(
    null,
  );
  const [managerLoading, setManagerLoading] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [marketReload, setMarketReload] = useState(0);
  const [financeReload, setFinanceReload] = useState(0);

  const clubCache = useRef(new Map<string, ClubAnalyticsReport>());
  const financeCache = useRef(new Map<string, FinanceAnalyticsReport>());
  const staffCache = useRef(new Map<string, StaffAnalyticsReport>());
  const marketCache = useRef(new Map<string, PricingAnalyticsReport>());
  const nomenclatureCache = useRef(
    new Map<string, NomenclatureAnalyticsReport>(),
  );
  const managerCache = useRef(new Map<string, ManagerEfficiencyBlock>());
  const staffAllRef = useRef(staffAll);
  staffAllRef.current = staffAll;

  useEffect(() => {
    setShowPay(readPayVisibility());
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    void api
      .me(token)
      .then((u) => {
        const enabled = Boolean(u.financeAnalyticsEnabled);
        patchStoredUser({ financeAnalyticsEnabled: enabled });
        setFinanceAccess(enabled);
      })
      .catch(() => undefined);
  }, []);

  const setParams = useCallback(
    (patch: Record<string, string | undefined>) => {
      // Live bar — React searchParams lags the previous replace.
      const next = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(patch)) {
        if (v == null || v === '') next.delete(k);
        else next.set(k, v);
      }
      if (ownerId) {
        writeViewMemory(ownerId, pathname, 'main', {
          tab: (next.get('tab') as Tab) || 'club',
          from: next.get('from') || defaults.from,
          to: next.get('to') || defaults.to,
          compare:
            (next.get('compare') as AnalyticsCompareMode) || 'prev',
          department:
            (next.get('department') as AnalyticsDepartment) || 'ALL',
        } satisfies AnalyticsViewMem);
      }
      router.replace(`${pathname}?${next.toString()}`);
    },
    [pathname, router, ownerId, defaults.from, defaults.to],
  );

  // Club / staff / market: reload on period / pay / tab.
  // Staff departments filter client-side from one ALL payload (no refetch).
  useEffect(() => {
    const token = getToken();
    if (!token) return;
    let cancelled = false;
    setError('');

    const filterParams = {
      segment: filters.segment || undefined,
      employee: filters.employee || undefined,
      performer: filters.performer || undefined,
      product: filters.product || undefined,
      payment: filters.payment || undefined,
      q: filters.q || undefined,
    };

    const run = async () => {
      try {
        if (tab === 'memberships') {
          if (!cancelled) setLoading(false);
          return;
        }
        if (tab === 'finance') {
          if (!canSeeFinance) {
            if (!cancelled) {
              setFinance(null);
              setLoading(false);
            }
            return;
          }
          const key = `${from}|${to}|${compare}|pay:${showPay ? 1 : 0}`;
          const hit = financeCache.current.get(key);
          if (hit) {
            if (!cancelled) {
              setFinance(hit);
              setLoading(false);
            }
            return;
          }
          setLoading(true);
          const data = await api.analyticsFinance(token, {
            from,
            to,
            compare,
            includePay: showPay,
          });
          if (!cancelled) {
            financeCache.current.set(key, data);
            setFinance(data);
          }
        } else if (tab === 'club') {
          const key = clubCacheKey(from, to, compare, showPay, filters);
          const hit = clubCache.current.get(key);
          if (hit) {
            if (!cancelled) {
              setClub(hit);
              setLoading(false);
            }
            return;
          }
          setLoading(true);
          const data = await api.analyticsClub(token, {
            from,
            to,
            compare,
            includePay: showPay,
            ...filterParams,
          });
          if (!cancelled) {
            clubCache.current.set(key, data);
            setClub(data);
          }
        } else if (tab === 'nomenclature') {
          const key = nomenclatureCacheKey(from, to, compare, filters);
          const hit = nomenclatureCache.current.get(key);
          if (hit) {
            if (!cancelled) {
              setNomenclature(hit);
              setLoading(false);
            }
            return;
          }
          setLoading(true);
          const data = await api.analyticsNomenclature(token, {
            from,
            to,
            compare,
            ...filterParams,
          });
          if (!cancelled) {
            nomenclatureCache.current.set(key, data);
            setNomenclature(data);
          }
        } else if (tab === 'market') {
          const key = marketCacheKey(from, to, compare);
          const hit =
            marketReload === 0 ? marketCache.current.get(key) : undefined;
          if (hit) {
            if (!cancelled) {
              setMarket(hit);
              setLoading(false);
            }
            return;
          }
          setLoading(true);
          const data = await api.analyticsMarket(token, {
            from,
            to,
            compare,
          });
          if (!cancelled) {
            marketCache.current.set(key, data);
            setMarket(data);
          }
        } else {
          const key = staffCacheKey(from, to, showPay, compare, filters);
          const hit = staffCache.current.get(key);
          if (hit) {
            if (!cancelled) {
              setStaffAll(hit);
              setLoading(false);
            }
            return;
          }
          // Keep previous table visible; RefetchOverlay shows the busy state.
          setLoading(true);
          const data = await api.analyticsStaff(token, {
            from,
            to,
            includePay: showPay,
            compare,
            ...filterParams,
            // Always ALL — ГП/ПТ/SPA switches are free client filters.
          });
          if (!cancelled) {
            staffCache.current.set(key, data);
            setStaffAll(data);
          }
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Ошибка загрузки');
          if (tab === 'club') setClub(null);
          else if (tab === 'finance') setFinance(null);
          else if (tab === 'market') setMarket(null);
          else if (tab === 'nomenclature') setNomenclature(null);
          else setStaffAll(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    tab,
    from,
    to,
    compare,
    showPay,
    marketReload,
    financeReload,
    canSeeFinance,
    filters.segment,
    filters.employee,
    filters.performer,
    filters.product,
    filters.payment,
    filters.q,
  ]);

  // Manager efficiency: only when staff tab + ALL or MANAGER.
  useEffect(() => {
    if (tab !== 'staff') return;
    if (department !== 'ALL' && department !== 'MANAGER') {
      setManagerEff(null);
      setManagerLoading(false);
      return;
    }
    const token = getToken();
    if (!token) return;
    const key = `${from}|${to}`;
    const hit = managerCache.current.get(key);
    if (hit) {
      setManagerEff(hit);
      setManagerLoading(false);
      return;
    }
    let cancelled = false;
    setManagerLoading(true);
    void api
      .analyticsStaffManagerEfficiency(token, { from, to })
      .then((data) => {
        if (cancelled) return;
        managerCache.current.set(key, data);
        setManagerEff(data);
      })
      .catch(() => {
        if (!cancelled) setManagerEff(null);
      })
      .finally(() => {
        if (!cancelled) setManagerLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, department, from, to]);

  const staffView = useMemo(() => {
    if (!staffAll) return null;
    return filterStaffReport(staffAll, department);
  }, [staffAll, department]);

  const setPreset = (days: number) => {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - (days - 1));
    setParams({ from: isoDate(start), to: isoDate(end) });
  };

  const setThisMonth = () => {
    const b = monthBounds();
    setParams({ from: b.from, to: b.to });
  };

  const onExport = async () => {
    const token = getToken();
    if (!token) return;
    setExporting(true);
    try {
      const blob = await api.analyticsStaffXlsx(token, {
        from,
        to,
        department: department === 'ALL' ? undefined : department,
        includePay: showPay,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `analytics_staff_${from}_${to}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка Excel');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'club' as const, label: 'Клуб', gate: 'all' as const },
            {
              id: 'finance' as const,
              label: 'Финансы',
              gate: 'finance' as const,
            },
            { id: 'staff' as const, label: 'Персонал', gate: 'all' as const },
            {
              id: 'nomenclature' as const,
              label: 'Номенклатура',
              gate: 'all' as const,
            },
            {
              id: 'market' as const,
              label: 'Рынок и цены',
              gate: 'all' as const,
            },
            {
              id: 'memberships' as const,
              label: 'Абонементы',
              gate: 'super' as const,
            },
          ] as const
        )
          .filter((t) => {
            if (t.gate === 'super') return isSuperAdmin;
            if (t.gate === 'finance') return canSeeFinance;
            return true;
          })
          .map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setParams({ tab: t.id })}
            className={`rounded-full px-4 py-1.5 text-sm ${
              tab === t.id ? 'bg-fitgo-500 text-white' : 'bg-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="card flex flex-wrap items-end gap-3">
        <DateField
          label="С"
          value={from}
          onChange={(v) => setParams({ from: v })}
        />
        <DateField
          label="По"
          value={to}
          onChange={(v) => setParams({ to: v })}
        />
        {(tab === 'club' ||
          tab === 'finance' ||
          tab === 'market' ||
          tab === 'nomenclature' ||
          tab === 'staff') && (
          <label className="text-sm">
            <span className="mb-1 block text-slate-400">Сравнение</span>
            <select
              className="input"
              value={compare}
              onChange={(e) =>
                setParams({ compare: e.target.value as AnalyticsCompareMode })
              }
            >
              <option value="prev">Прошлый период</option>
              <option value="yoy">Год назад</option>
            </select>
          </label>
        )}
        <div className="flex flex-wrap items-center gap-1 self-end pb-1">
          <PeriodSpinner
            busy={
              loading &&
              tab !== 'memberships' &&
              !!(
                (tab === 'club' && club) ||
                (tab === 'finance' && finance) ||
                (tab === 'staff' && staffView) ||
                (tab === 'nomenclature' && nomenclature) ||
                (tab === 'market' && market)
              )
            }
          />
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={setThisMonth}
          >
            Этот месяц
          </button>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => setPreset(7)}
          >
            7 дн.
          </button>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => setPreset(30)}
          >
            30 дн.
          </button>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => setPreset(90)}
          >
            90 дн.
          </button>
        </div>
        {tab !== 'market' &&
          tab !== 'memberships' &&
          tab !== 'nomenclature' && (
          <PayVisibilityToggle show={showPay} onChange={setShowPay} />
        )}
      </div>

      {tab !== 'memberships' && tab !== 'finance' && (
        <AnalyticsFiltersBar
          value={filters}
          onChange={(patch) => {
            if (
              patch.segment === '' &&
              patch.employee === '' &&
              patch.performer === '' &&
              patch.product === '' &&
              patch.payment === '' &&
              patch.q === ''
            ) {
              setParams({
                segment: undefined,
                employee: undefined,
                performer: undefined,
                product: undefined,
                payment: undefined,
                q: undefined,
              });
              return;
            }
            setParams(patch);
          }}
          sellerOptions={
            staffAll?.rows
              .filter((r) => r.employeeExternalId)
              .map((r) => ({
                id: r.employeeExternalId!,
                name: r.name,
              })) ?? []
          }
          performerOptions={
            staffAll?.rows
              .filter(
                (r) =>
                  r.employeeExternalId &&
                  (r.department === 'PT_TRAINER' ||
                    r.department === 'SPECIALIST' ||
                    r.department === 'GROUP_TRAINER'),
              )
              .map((r) => ({
                id: r.employeeExternalId!,
                name: r.name,
              })) ?? []
          }
        />
      )}
      {tab === 'memberships' &&
        (filters.segment ||
          filters.employee ||
          filters.performer ||
          filters.product ||
          filters.payment ||
          filters.q) && (
          <p className="text-xs text-slate-500">
            Фильтры продаж на вкладку «Абонементы» не влияют.
          </p>
        )}

      {error && <p className="text-red-400">{error}</p>}

      {loading &&
        tab !== 'memberships' &&
        !(tab === 'staff' && staffView) &&
        !(tab === 'club' && club) &&
        !(tab === 'finance' && finance) &&
        !(tab === 'market' && market) &&
        !(tab === 'nomenclature' && nomenclature) && (
        <div className="flex justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-fitgo-500 border-t-transparent" />
        </div>
      )}

      {tab === 'finance' && !canSeeFinance && (
        <div className="card text-sm text-slate-400">
          Финансовая аналитика не включена для вашего профиля.
        </div>
      )}

      {tab === 'finance' && canSeeFinance && finance && (
        <RefetchOverlay busy={loading || financeBusy}>
          <FinanceAnalyticsPanel
            report={finance}
            showPay={showPay}
            isSuperAdmin={isSuperAdmin}
            busy={financeBusy}
            onAddExpense={async (body) => {
              const token = getToken();
              if (!token) return;
              setFinanceBusy(true);
              try {
                await api.analyticsFinanceCreateExpense(token, body);
                financeCache.current.clear();
                setFinanceReload((n) => n + 1);
              } finally {
                setFinanceBusy(false);
              }
            }}
            onDeleteExpense={async (id) => {
              const token = getToken();
              if (!token) return;
              setFinanceBusy(true);
              try {
                await api.analyticsFinanceDeleteExpense(token, id);
                financeCache.current.clear();
                setFinanceReload((n) => n + 1);
              } finally {
                setFinanceBusy(false);
              }
            }}
            onAddCategory={async (name) => {
              const token = getToken();
              if (!token) return;
              setFinanceBusy(true);
              try {
                await api.analyticsFinanceCreateCategory(token, { name });
                financeCache.current.clear();
                setFinanceReload((n) => n + 1);
              } finally {
                setFinanceBusy(false);
              }
            }}
            onSaveSettings={async (body) => {
              const token = getToken();
              if (!token) return;
              setFinanceBusy(true);
              try {
                await api.analyticsFinancePutSettings(token, body);
                financeCache.current.clear();
                setFinanceReload((n) => n + 1);
              } finally {
                setFinanceBusy(false);
              }
            }}
          />
        </RefetchOverlay>
      )}

      {tab === 'memberships' && isSuperAdmin && (
        <MembershipEfficiencyPanel
          from={from}
          to={to}
          onError={setError}
        />
      )}
      {tab === 'memberships' && !isSuperAdmin && (
        <div className="card text-sm text-slate-400">
          Раздел «Абонементы» пока только для супер-админа.
        </div>
      )}

      {tab === 'club' && club && (
        <RefetchOverlay busy={loading}>
          <ClubAnalyticsPanel
            report={club}
            showPay={showPay}
            onFilterSegment={(segment) => setParams({ segment })}
          />
        </RefetchOverlay>
      )}

      {tab === 'nomenclature' && nomenclature && (
        <RefetchOverlay busy={loading}>
          <NomenclatureAnalyticsPanel
            report={nomenclature}
            onPickSegment={(segment) => setParams({ segment })}
            onPickProduct={(product) => setParams({ product })}
            onPickEmployee={(employee) => setParams({ employee })}
          />
        </RefetchOverlay>
      )}

      {tab === 'market' && market && (
        <RefetchOverlay busy={loading}>
          <MarketPricingPanel
            report={market}
            onReload={() => {
              marketCache.current.clear();
              setMarketReload((n) => n + 1);
            }}
          />
          <p className="mt-2 text-sm">
            <button
              type="button"
              className="text-fitgo-400 hover:underline"
              onClick={() =>
                setParams({ tab: 'nomenclature', segment: 'shop' })
              }
            >
              Топ продаж магазина → Номенклатура
            </button>
          </p>
        </RefetchOverlay>
      )}

      {tab === 'staff' && staffView && (
        <RefetchOverlay busy={loading}>
          <StaffAnalyticsTable
            report={staffView}
            department={department}
            onDepartmentChange={(d) => setParams({ department: d })}
            onExport={onExport}
            exporting={exporting}
            showPay={showPay}
            managerEfficiency={
              department === 'ALL' || department === 'MANAGER'
                ? managerEff
                : null
            }
            managerLoading={
              (department === 'ALL' || department === 'MANAGER') &&
              managerLoading
            }
          />
        </RefetchOverlay>
      )}
    </div>
  );
}

export default function SuperAdminAnalyticsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-fitgo-500 border-t-transparent" />
        </div>
      }
    >
      <AnalyticsInner />
    </Suspense>
  );
}
