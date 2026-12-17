import type { WorkUnit } from '@fitgo/shared-types';
import { namesMatch, serviceNamesMatch } from '../booking-control/spa-document-match';

/** SPA / PT debt row: shown in period detail, never counted in ЗП totals. */
export const PAYROLL_DEBT_HINT = 'Долг, в расчёт не входит';
/** Manager/SA permanently removed the unit from payroll. */
export const PAYROLL_EXCLUDED_HINT = 'Снято с ЗП';
/**
 * Visit in this period was settled later — earn belongs to the payment month.
 * Used for SPA and PT. Prefix so UI / demotion can match without parsing the date.
 */
export const PAYROLL_PAID_LATER_HINT_PREFIX =
  'Оплачено позже, в расчёте месяца оплаты';

/** @deprecated alias — use {@link PAYROLL_PAID_LATER_HINT_PREFIX} */
export const PAYROLL_SPA_PAID_LATER_HINT_PREFIX =
  PAYROLL_PAID_LATER_HINT_PREFIX;

/**
 * Trusted earn line for a visit whose club month is before the report period
 * (payment-month late-pay unit). Hidden from the main PT/SPA list; shown in
 * «Оплачено за прошлый период».
 */
export function isPriorPeriodLatePayUnit(
  u: WorkUnit,
  periodFromIso: string,
): boolean {
  if (!u.payrollTrusted) return false;
  const id = String(u.id ?? '');
  if (id.startsWith('spalate:') || id.startsWith('ptlate:')) return true;
  if (!u.saleOccurredAt) return false;
  const visitMonth = u.saleOccurredAt.slice(0, 10).slice(0, 7);
  const periodMonth = periodFromIso.slice(0, 7);
  return Boolean(visitMonth && periodMonth && visitMonth < periodMonth);
}

/** Same-visit window: FitGO booking vs 1C Onex often differ by a few minutes. */
export const SPA_VISIT_COVER_WINDOW_MS = 90 * 60 * 1000;

export function normalizePayrollClientKey(
  name: string | null | undefined,
): string {
  return (name ?? '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
}

/** Same person: exact key or FIO soft-match («Петров Андрей» ≈ «Петров Андрей Юрьевич»). */
export function payrollClientNamesMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const ka = normalizePayrollClientKey(a);
  const kb = normalizePayrollClientKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  return namesMatch(a, b);
}

export function spaUnitHasDebtHint(u: WorkUnit): boolean {
  return Boolean(u.trustHints?.includes(PAYROLL_DEBT_HINT));
}

function looksMembershipSpa(u: WorkUnit): boolean {
  if (u.spaMembershipQuota) return true;
  return /\(абонемент\)/i.test(u.title ?? '');
}

/**
 * True when an existing SPA unit is the same visit (client + close start).
 * Used so FitGO DEBT stubs do not duplicate a 1C write-off / paid sibling.
 */
export function spaUnitCoversVisit(
  units: WorkUnit[],
  clientName: string | null | undefined,
  startAt: Date,
  opts?: { onlyTrusted?: boolean; excludeId?: string },
): boolean {
  if (!normalizePayrollClientKey(clientName)) return false;
  const t = startAt.getTime();
  for (const u of units) {
    if (u.kind !== 'SPA') continue;
    if (opts?.excludeId && u.id === opts.excludeId) continue;
    if (opts?.onlyTrusted && !u.payrollTrusted) continue;
    if (!payrollClientNamesMatch(u.clientName, clientName)) continue;
    const ut = new Date(u.occurredAt).getTime();
    if (Number.isFinite(ut) && Math.abs(ut - t) <= SPA_VISIT_COVER_WINDOW_MS) {
      return true;
    }
  }
  return false;
}

/** Prefer paid/trusted Onex (or linked) over FitGO unpaid debt twin. */
export function preferSpaPayrollUnit(a: WorkUnit, b: WorkUnit): WorkUnit {
  if (a.payrollTrusted !== b.payrollTrusted) {
    return a.payrollTrusted ? a : b;
  }
  const aDebt = spaUnitHasDebtHint(a);
  const bDebt = spaUnitHasDebtHint(b);
  if (aDebt !== bDebt) return aDebt ? b : a;
  const aMem = looksMembershipSpa(a);
  const bMem = looksMembershipSpa(b);
  if (aMem !== bMem) return aMem ? a : b;
  const aOnex = a.id.startsWith('onex:');
  const bOnex = b.id.startsWith('onex:');
  // Prefer the row that still carries a sale / pack link for «Продажа».
  const aSale = Boolean(a.saleExternalId?.trim());
  const bSale = Boolean(b.saleExternalId?.trim());
  if (aSale !== bSale) return aSale ? a : b;
  // Prefer concrete FitGO booking id over synthetic onex: when equal trust.
  if (aOnex !== bOnex) return aOnex ? b : a;
  return a;
}

/**
 * Determine if two SPA work units are true duplicates (e.g. FitGO debt stub vs 1C visit).
 * Distinct 1C sessions, distinct sales, or different services for the same client must NOT be dropped.
 */
export function areSpaUnitsDuplicates(a: WorkUnit, b: WorkUnit): boolean {
  if (a.id === b.id) return true;
  if (a.sessionKey && b.sessionKey && a.sessionKey === b.sessionKey) return true;

  const aDebt = !a.payrollTrusted || spaUnitHasDebtHint(a);
  const bDebt = !b.payrollTrusted || spaUnitHasDebtHint(b);

  // Unpaid/debt stub vs trusted visit for the same client and time -> duplicate
  if (aDebt !== bDebt) {
    return true;
  }

  // Two distinct 1C sessions (different Onex / session IDs) -> both are legitimate appointments
  const aOnex = a.id.startsWith('onex:') || Boolean(a.sessionId);
  const bOnex = b.id.startsWith('onex:') || Boolean(b.sessionId);
  if (aOnex && bOnex) {
    return false;
  }

  // Two retail sales -> different lines
  if (a.id.startsWith('revsale:') && b.id.startsWith('revsale:')) {
    return false;
  }

  // Both are trusted: if services differ, they are distinct procedures (e.g. back massage + face massage)
  if (a.payrollTrusted && b.payrollTrusted && !aDebt && !bDebt) {
    if (a.title && b.title && !serviceNamesMatch(a.title, b.title)) {
      return false;
    }
  }

  // Both trusted with same service: one is FitGO booking and one is 1C session/sale
  if ((aOnex && !bOnex) || (!aOnex && bOnex)) {
    return true;
  }
  const aSale = a.id.startsWith('revsale:') || Boolean(a.saleExternalId?.trim());
  const bSale = b.id.startsWith('revsale:') || Boolean(b.saleExternalId?.trim());
  if ((aSale && !bSale) || (!aSale && bSale)) {
    return true;
  }

  return false;
}

/**
 * Collapse SPA twins (same client + close time): keep one unit.
 * Drops FitGO «не оплачено» when 1C already has the membership/block write-off.
 * Never drops distinct 1C sessions or different services.
 */
export function dedupeSpaPayrollUnits(units: WorkUnit[]): WorkUnit[] {
  const spaIdx: number[] = [];
  for (let i = 0; i < units.length; i++) {
    if (units[i]?.kind === 'SPA') spaIdx.push(i);
  }
  if (spaIdx.length < 2) return units;

  const drop = new Set<number>();
  for (let a = 0; a < spaIdx.length; a++) {
    const ia = spaIdx[a]!;
    if (drop.has(ia)) continue;
    const ua = units[ia]!;
    if (!normalizePayrollClientKey(ua.clientName)) continue;
    const ta = new Date(ua.occurredAt).getTime();
    if (!Number.isFinite(ta)) continue;
    for (let b = a + 1; b < spaIdx.length; b++) {
      const ib = spaIdx[b]!;
      if (drop.has(ib)) continue;
      const ub = units[ib]!;
      if (!payrollClientNamesMatch(ua.clientName, ub.clientName)) continue;
      const tb = new Date(ub.occurredAt).getTime();
      if (!Number.isFinite(tb)) continue;
      if (Math.abs(ta - tb) > SPA_VISIT_COVER_WINDOW_MS) continue;
      if (!areSpaUnitsDuplicates(ua, ub)) continue;
      const keep = preferSpaPayrollUnit(ua, ub);
      if (keep === ua) drop.add(ib);
      else {
        drop.add(ia);
        break;
      }
    }
  }
  if (drop.size === 0) return units;
  return units.filter((_, i) => !drop.has(i));
}
