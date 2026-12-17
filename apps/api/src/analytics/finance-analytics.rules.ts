/**
 * Pure finance analytics rules — USN, waterfall, insights.
 * Run tests: cd apps/api && npx ts-node --transpile-only -r tsconfig-paths/register src/analytics/finance-analytics.rules.test.ts
 */
import type {
  AnalyticInsight,
  FinanceAnalyticsSettings,
  FinanceDirectionRow,
  FinanceExpenseAggRow,
  FinanceExpenseBucket,
  FinanceExpenseCategoryDef,
  FinanceExpenseCode,
  FinanceWaterfall,
} from '@fitgo/shared-types';
import {
  defaultFinanceAnalyticsSettings,
  financeCategoryByCode,
  FINANCE_EXPENSE_CATEGORIES,
} from '@fitgo/shared-types';
import { deltaPct } from './analytics-period';

export function mergeFinanceSettings(
  partial: Partial<FinanceAnalyticsSettings> | null | undefined,
): { settings: FinanceAnalyticsSettings; settingsAreDefault: boolean } {
  const base = defaultFinanceAnalyticsSettings();
  if (!partial || Object.keys(partial).length === 0) {
    return { settings: base, settingsAreDefault: true };
  }
  const settings: FinanceAnalyticsSettings = {
    usnRatePct:
      typeof partial.usnRatePct === 'number' && partial.usnRatePct >= 0
        ? partial.usnRatePct
        : base.usnRatePct,
    fotShareWarnPct:
      typeof partial.fotShareWarnPct === 'number' && partial.fotShareWarnPct >= 0
        ? partial.fotShareWarnPct
        : base.fotShareWarnPct,
    fotShareCriticalPct:
      typeof partial.fotShareCriticalPct === 'number' &&
      partial.fotShareCriticalPct >= 0
        ? partial.fotShareCriticalPct
        : base.fotShareCriticalPct,
  };
  return { settings, settingsAreDefault: false };
}

export function usnEstimateMinor(
  revenueMinor: number,
  usnRatePct: number,
): number {
  if (revenueMinor <= 0 || usnRatePct <= 0) return 0;
  return Math.round((revenueMinor * usnRatePct) / 100);
}

export function buildWaterfall(input: {
  revenueMinor: number;
  fotMinor: number;
  clubExpensesMinor: number;
  reimbursableMinor: number;
  usnRatePct: number;
  belowResultMinor: number;
}): FinanceWaterfall {
  const usnMinor = usnEstimateMinor(input.revenueMinor, input.usnRatePct);
  const afterFotMinor = input.revenueMinor - input.fotMinor;
  const resultMinor =
    afterFotMinor - input.clubExpensesMinor - usnMinor;
  return {
    revenueMinor: input.revenueMinor,
    fotMinor: input.fotMinor,
    afterFotMinor,
    clubExpensesMinor: input.clubExpensesMinor,
    reimbursableMinor: input.reimbursableMinor,
    usnMinor,
    usnEstimate: true,
    resultMinor,
    belowResultMinor: input.belowResultMinor,
  };
}

export function resolveExpenseMeta(input: {
  code: string | null;
  customName: string | null;
  customBucket: FinanceExpenseBucket | null;
  customReimbursable: boolean | null;
}): {
  label: string;
  bucket: FinanceExpenseBucket;
  reimbursable: boolean;
  def: FinanceExpenseCategoryDef | null;
} {
  if (input.code) {
    const def = financeCategoryByCode(input.code);
    if (def) {
      return {
        label: def.label,
        bucket: def.bucket,
        reimbursable: Boolean(def.reimbursable),
        def,
      };
    }
  }
  return {
    label: (input.customName ?? '').trim() || 'Своя статья',
    bucket: input.customBucket ?? 'club_cost',
    reimbursable: Boolean(input.customReimbursable),
    def: null,
  };
}

export function emptyExpenseAggRows(
  bucket: FinanceExpenseBucket,
): FinanceExpenseAggRow[] {
  return FINANCE_EXPENSE_CATEGORIES.filter((c) => c.bucket === bucket).map(
    (c) => ({
      key: c.code,
      label: c.label,
      bucket: c.bucket,
      reimbursable: Boolean(c.reimbursable),
      amountMinor: 0,
      compareAmountMinor: 0,
      deltaPct: 0,
      entryCount: 0,
    }),
  );
}

export function aggregateExpenseRows(
  entries: Array<{
    key: string;
    label: string;
    bucket: FinanceExpenseBucket;
    reimbursable: boolean;
    amountMinor: number;
  }>,
  compareByKey: Map<string, number>,
  bucket: FinanceExpenseBucket,
): FinanceExpenseAggRow[] {
  const base = emptyExpenseAggRows(bucket);
  const byKey = new Map(base.map((r) => [r.key, { ...r }]));
  for (const e of entries) {
    if (e.bucket !== bucket) continue;
    const cur = byKey.get(e.key) ?? {
      key: e.key,
      label: e.label,
      bucket: e.bucket,
      reimbursable: e.reimbursable,
      amountMinor: 0,
      compareAmountMinor: null as number | null,
      deltaPct: null as number | null,
      entryCount: 0,
    };
    cur.amountMinor += e.amountMinor;
    cur.entryCount += 1;
    byKey.set(e.key, cur);
  }
  const rows = [...byKey.values()].map((r) => {
    const cmp = compareByKey.has(r.key)
      ? (compareByKey.get(r.key) ?? 0)
      : r.key.startsWith('custom:')
        ? (compareByKey.get(r.key) ?? null)
        : 0;
    return {
      ...r,
      compareAmountMinor: cmp,
      deltaPct: cmp == null ? null : deltaPct(r.amountMinor, cmp),
    };
  });
  // System zeros first (catalog order), then custom with amounts.
  const systemOrder = new Map(
    FINANCE_EXPENSE_CATEGORIES.map((c, i) => [c.code, i]),
  );
  rows.sort((a, b) => {
    const ai = systemOrder.get(a.key as FinanceExpenseCode);
    const bi = systemOrder.get(b.key as FinanceExpenseCode);
    if (ai != null && bi != null) return ai - bi;
    if (ai != null) return -1;
    if (bi != null) return 1;
    return b.amountMinor - a.amountMinor;
  });
  return rows;
}

export function buildFinanceInsights(input: {
  settings: FinanceAnalyticsSettings;
  settingsAreDefault: boolean;
  revenueMinor: number;
  revenueDeltaPct: number | null;
  fotMinor: number | null;
  fotSharePct: number | null;
  fotShareDeltaPct: number | null;
  fotPaidMinor: number | null;
  refundsMinor: number;
  refundsDeltaPct: number | null;
  debtMinor: number;
  debtDeltaPct: number | null;
  resultAfterFotMinor: number | null;
  resultAfterFotDeltaPct: number | null;
  directions: FinanceDirectionRow[];
  segmentDeltas: Array<{ label: string; deltaPct: number | null }>;
}): AnalyticInsight[] {
  const out: AnalyticInsight[] = [];
  const {
    settings,
    revenueDeltaPct,
    fotSharePct,
    fotShareDeltaPct,
    fotMinor,
    fotPaidMinor,
    resultAfterFotMinor,
    resultAfterFotDeltaPct,
  } = input;

  if (fotSharePct != null && fotMinor != null) {
    const orient = input.settingsAreDefault
      ? ` Стартовый ориентир ${settings.fotShareWarnPct}% / ${settings.fotShareCriticalPct}%.`
      : '';
    if (fotSharePct >= settings.fotShareCriticalPct) {
      out.push({
        severity: 'critical',
        title: 'ФОТ критически высокий',
        body: `Доля ФОТ ${fotSharePct}% выручки.${orient}`,
        action: 'Проверьте ставки и загрузку персонала',
      });
    } else if (fotSharePct >= settings.fotShareWarnPct) {
      out.push({
        severity: 'warning',
        title: 'ФОТ выше цели',
        body: `Доля ФОТ ${fotSharePct}% выручки.${orient}`,
        action: 'Сверьте ведомость и выручку',
      });
    }
    if (
      fotShareDeltaPct != null &&
      fotShareDeltaPct > 0 &&
      revenueDeltaPct != null &&
      revenueDeltaPct < 0
    ) {
      out.push({
        severity: 'warning',
        title: 'ФОТ растёт при падении выручки',
        body: `Доля ФОТ +${fotShareDeltaPct} п.п., выручка ${revenueDeltaPct}%.`,
      });
    }
  }

  if (revenueDeltaPct != null && revenueDeltaPct <= -15) {
    out.push({
      severity: 'critical',
      title: 'Снижение выручки',
      body: `Выручка на ${Math.abs(revenueDeltaPct)}% ниже сравнения.`,
      action: 'Сверьте сегменты и возвраты',
    });
  } else if (revenueDeltaPct != null && revenueDeltaPct >= 10) {
    out.push({
      severity: 'success',
      title: 'Рост выручки',
      body: `Выручка +${revenueDeltaPct}% к сравнению.`,
    });
  }

  for (const seg of input.segmentDeltas) {
    if (seg.deltaPct != null && seg.deltaPct <= -15) {
      out.push({
        severity: 'warning',
        title: `Просадка: ${seg.label}`,
        body: `Сегмент ${seg.deltaPct}% к сравнению.`,
      });
    }
  }

  for (const d of input.directions) {
    if (d.resultMinor != null && d.resultMinor < 0 && d.costMinor != null) {
      out.push({
        severity: 'critical',
        title: `Убыток: ${d.label}`,
        body: `Начисление больше выручки направления.`,
      });
    }
  }

  if (
    input.refundsDeltaPct != null &&
    input.refundsDeltaPct >= 20 &&
    input.refundsMinor > 0
  ) {
    out.push({
      severity: 'warning',
      title: 'Рост возвратов',
      body: `Возвраты +${input.refundsDeltaPct}% к сравнению.`,
    });
  }

  if (input.debtDeltaPct != null && input.debtDeltaPct >= 15) {
    out.push({
      severity: 'warning',
      title: 'Рост долга клиентов',
      body: `Открытый долг +${input.debtDeltaPct}% к сравнению.`,
    });
  }

  if (
    fotMinor != null &&
    fotPaidMinor != null &&
    fotMinor > 0
  ) {
    const paidShare = Math.round((fotPaidMinor / fotMinor) * 1000) / 10;
    if (paidShare < 50) {
      out.push({
        severity: 'warning',
        title: 'Мало выплачено к начисленному',
        body: `Выплачено ${paidShare}% от начисленного ФОТ за период.`,
      });
    } else if (fotPaidMinor > fotMinor * 1.05) {
      out.push({
        severity: 'warning',
        title: 'Выплачено больше начисленного',
        body: `Выплаты превышают начисление ФОТ за период.`,
      });
    }
  }

  if (
    fotShareDeltaPct != null &&
    fotShareDeltaPct < 0 &&
    revenueDeltaPct != null &&
    revenueDeltaPct >= 0
  ) {
    out.push({
      severity: 'success',
      title: 'Доля ФОТ снизилась',
      body: `ФОТ ${fotShareDeltaPct} п.п. при выручке не ниже сравнения.`,
    });
  }

  if (
    resultAfterFotMinor != null &&
    resultAfterFotDeltaPct != null &&
    resultAfterFotDeltaPct >= 10
  ) {
    out.push({
      severity: 'success',
      title: 'Рост результата после ФОТ',
      body: `Результат после ФОТ +${resultAfterFotDeltaPct}%.`,
    });
  }

  // Prefer problems: critical → warning → success → info
  const rank = (s: AnalyticInsight['severity']) =>
    s === 'critical' ? 0 : s === 'warning' ? 1 : s === 'success' ? 2 : 3;
  out.sort((a, b) => rank(a.severity) - rank(b.severity));
  return out.slice(0, 8);
}

export function fotSharePct(
  fotMinor: number,
  revenueMinor: number,
): number {
  if (revenueMinor <= 0) return 0;
  return Math.round((fotMinor / revenueMinor) * 1000) / 10;
}
