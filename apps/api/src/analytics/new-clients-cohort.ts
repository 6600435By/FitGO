/**
 * Club new-client cohort from 1C registration date.
 * Pure helpers — join registrations with sales / hall visits in memory.
 */

import { isAllsportsPartnerProductName } from '@fitgo/shared-types';

export type CohortRegistration = {
  clientExternalId: string;
  registeredAt: Date;
  clientName: string | null;
  phone: string | null;
  source: string | null;
  channel: string | null;
  authorExternalId: string | null;
  authorName: string | null;
  /** Empty = card has no structural unit in 1C. */
  clubUnitId?: string | null;
};

export type CohortSale = {
  clientExternalId: string;
  soldAt: Date;
  amount: number;
  segment: string;
  /** Product title from 1C — used to detect zero Allsports partner SKUs. */
  productName?: string | null;
};

export type CohortVisit = {
  clientExternalId: string;
  visitAt: Date;
};

/** Active (non-EXPIRED) membership snapshot client ids as of "now". */
export type CohortActiveMembership = {
  clientExternalId: string;
};

export type CohortCallbackReason = 'no_purchase' | 'no_visit';

export type CohortCallbackRow = {
  clientExternalId: string;
  name: string | null;
  phone: string | null;
  registeredAt: string;
  firstVisitAt: string | null;
  firstPaidAt: string | null;
  duplicatePhone: boolean;
  /** One or both: no_visit and/or no_purchase. */
  reasons: CohortCallbackReason[];
};

export type CohortBucket = {
  key: string;
  label: string;
  count: number;
};

export type CohortSegmentCount = {
  segment: string;
  label: string;
  count: number;
};

export type CohortAttributionRow = {
  key: string;
  label: string;
  registered: number;
  purchasedAny: number;
  purchasedMembership: number;
};

export type NewClientsCohortResult = {
  registered: number;
  visited: number;
  purchasedAny: number;
  purchasedMembership: number;
  /** Cohort clients with any Allsports partner sale (0 BYN) after registration. */
  purchasedAllsports: number;
  returned14: number;
  returned30: number;
  /** Still in club at day 30 among matured ≥30. */
  retained30: number;
  /** Still in club at day 90 among matured ≥90. */
  retained90: number;
  matured90: number;
  /** Clients with age < 30d — excluded from 30-day denominators. */
  immature30: number;
  immature14: number;
  immature90: number;
  matured30: number;
  purchasedAnyMatured30: number;
  purchasedMembershipMatured30: number;
  /** Cohort rows with empty clubUnitId. */
  withoutUnit: number;
  medianDaysToVisit: number | null;
  medianDaysToPurchase: number | null;
  daysToPurchaseBuckets: CohortBucket[];
  firstPurchaseBySegment: CohortSegmentCount[];
  bySource: CohortAttributionRow[];
  byAuthor: CohortAttributionRow[];
  callbackList: CohortCallbackRow[];
  callbackTotal: number;
  callbackReasonCounts: {
    noVisit: number;
    noPurchase: number;
    both: number;
  };
};

const MS_DAY = 86_400_000;

export const ALLSPORTS_PARTNER_SEGMENT = 'allsports_partner';

const SEG_LABEL: Record<string, string> = {
  membership: 'Абонементы',
  training: 'ПТ / тренинги',
  reformers: 'Реформеры',
  spa: 'СПА',
  solarium: 'Солярий',
  shop: 'Магазин',
  corporate: 'Корпо',
  other: 'Прочее',
  unclassified: 'Не разнесено',
  [ALLSPORTS_PARTNER_SEGMENT]: 'Allsports (партнёр)',
};

const PURCHASE_BUCKETS: Array<{
  key: string;
  label: string;
  test: (days: number | null, purchased: boolean) => boolean;
}> = [
  { key: 'same_day', label: 'В тот же день', test: (d, p) => p && d === 0 },
  {
    key: '1_7',
    label: '1–7 дней',
    test: (d, p) => p && d != null && d >= 1 && d <= 7,
  },
  {
    key: '8_30',
    label: '8–30 дней',
    test: (d, p) => p && d != null && d >= 8 && d <= 30,
  },
  {
    key: '31_90',
    label: '31–90 дней',
    test: (d, p) => p && d != null && d >= 31 && d <= 90,
  },
  {
    key: 'after_90',
    label: 'Позже 90',
    test: (d, p) => p && d != null && d > 90,
  },
  {
    key: 'none',
    label: 'Не купил',
    test: (_d, p) => !p,
  },
];

/** Paid cash sale OR zero Allsports partner SKU (partner pays monthly). */
export function isCohortQualifyingSale(sale: CohortSale): boolean {
  if (!sale.clientExternalId) return false;
  if (sale.amount > 0) return true;
  if (sale.amount !== 0) return false;
  return isAllsportsPartnerProductName(sale.productName);
}

export function cohortSaleSegment(sale: CohortSale): string {
  if (sale.amount <= 0 && isAllsportsPartnerProductName(sale.productName)) {
    return ALLSPORTS_PARTNER_SEGMENT;
  }
  return sale.segment;
}

export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / MS_DAY);
}

export function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 10) / 10;
  }
  return sorted[mid]!;
}

/** Calendar day N days after `from` (local date parts). */
export function addCalendarDays(from: Date, days: number): Date {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
}

type ClientJourney = {
  reg: CohortRegistration;
  ageDays: number;
  firstVisitAt: Date | null;
  daysToVisit: number | null;
  firstPaidAt: Date | null;
  daysToPurchase: number | null;
  firstSegment: string | null;
  purchasedAny: boolean;
  purchasedMembership: boolean;
  purchasedAllsports: boolean;
  returned14: boolean;
  returned30: boolean;
  retained30: boolean;
  retained90: boolean;
};

function buildJourneys(
  registrations: CohortRegistration[],
  sales: CohortSale[],
  visits: CohortVisit[],
  asOf: Date,
  activeMembershipIds: Set<string>,
): ClientJourney[] {
  const salesByClient = new Map<string, CohortSale[]>();
  for (const s of sales) {
    if (!isCohortQualifyingSale(s)) continue;
    const list = salesByClient.get(s.clientExternalId) ?? [];
    list.push(s);
    salesByClient.set(s.clientExternalId, list);
  }
  for (const list of salesByClient.values()) {
    list.sort((a, b) => a.soldAt.getTime() - b.soldAt.getTime());
  }

  const visitsByClient = new Map<string, Date[]>();
  for (const v of visits) {
    if (!v.clientExternalId) continue;
    const list = visitsByClient.get(v.clientExternalId) ?? [];
    list.push(v.visitAt);
    visitsByClient.set(v.clientExternalId, list);
  }
  for (const list of visitsByClient.values()) {
    list.sort((a, b) => a.getTime() - b.getTime());
  }

  return registrations.map((reg) => {
    const ageDays = daysBetween(reg.registeredAt, asOf);
    const clientSales = (salesByClient.get(reg.clientExternalId) ?? []).filter(
      (s) => s.soldAt.getTime() >= startOfDay(reg.registeredAt).getTime(),
    );
    const firstPaid = clientSales[0] ?? null;
    const firstSegment = firstPaid ? cohortSaleSegment(firstPaid) : null;
    const partnerSale =
      clientSales.find(
        (s) => cohortSaleSegment(s) === ALLSPORTS_PARTNER_SEGMENT,
      ) ?? null;
    const membershipSale =
      clientSales.find(
        (s) =>
          s.amount > 0 && cohortSaleSegment(s) === 'membership',
      ) ?? null;

    const hallVisits = (
      visitsByClient.get(reg.clientExternalId) ?? []
    ).filter((d) => d.getTime() >= startOfDay(reg.registeredAt).getTime());

    // Any Allsports partner sale without turnstile still counts as a club visit
    // for the funnel (service was rendered). Do not invent hall rows for heatmap,
    // and do not treat ordinary cash sales as visits.
    let firstVisit = hallVisits[0] ?? null;
    if (!firstVisit && partnerSale) {
      firstVisit = partnerSale.soldAt;
    }

    let returned14 = false;
    let returned30 = false;
    if (hallVisits.length > 0) {
      const firstHall = hallVisits[0]!;
      for (let i = 1; i < hallVisits.length; i++) {
        const gap = daysBetween(firstHall, hallVisits[i]!);
        if (gap > 0 && gap <= 14) returned14 = true;
        if (gap > 0 && gap <= 30) returned30 = true;
      }
    }

    const day30 = addCalendarDays(reg.registeredAt, 30);
    const day90 = addCalendarDays(reg.registeredAt, 90);
    const hasActiveMem = activeMembershipIds.has(reg.clientExternalId);
    // Retention: visit in last 30d before the slice, excluding registration day
    // (first-day walk-in alone ≠ still in club at day 30/90).
    const regDay = startOfDay(reg.registeredAt);

    return {
      reg,
      ageDays,
      firstVisitAt: firstVisit,
      daysToVisit: firstVisit ? daysBetween(reg.registeredAt, firstVisit) : null,
      firstPaidAt: firstPaid?.soldAt ?? null,
      daysToPurchase: firstPaid
        ? daysBetween(reg.registeredAt, firstPaid.soldAt)
        : null,
      firstSegment,
      purchasedAny: Boolean(firstPaid),
      purchasedMembership: Boolean(membershipSale),
      purchasedAllsports: Boolean(partnerSale),
      returned14,
      returned30,
      retained30:
        ageDays >= 30 &&
        (hasActiveMem ||
          hasVisitInWindow(hallVisits, day30, 30, regDay)),
      retained90:
        ageDays >= 90 &&
        (hasActiveMem ||
          hasVisitInWindow(hallVisits, day90, 30, regDay)),
    };
  });
}

/**
 * Visit in [sliceAt - windowDays, sliceAt], optionally after `afterExclusive`
 * (registration day does not count toward retention).
 */
function hasVisitInWindow(
  visits: Date[],
  sliceAt: Date,
  windowDays: number,
  afterExclusive?: Date,
): boolean {
  const end = startOfDay(sliceAt);
  const start = addCalendarDays(end, -windowDays);
  const after = afterExclusive ? startOfDay(afterExclusive) : null;
  for (const v of visits) {
    const day = startOfDay(v);
    if (after && day.getTime() <= after.getTime()) continue;
    if (day.getTime() >= start.getTime() && day.getTime() <= end.getTime()) {
      return true;
    }
  }
  return false;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function toIsoDay(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function attribution(
  journeys: ClientJourney[],
  keyOf: (j: ClientJourney) => string | null,
): CohortAttributionRow[] {
  const map = new Map<string, CohortAttributionRow>();
  for (const j of journeys) {
    const raw = keyOf(j)?.trim();
    const key = raw && raw.length > 0 ? raw : '(не указан)';
    const row = map.get(key) ?? {
      key,
      label: key,
      registered: 0,
      purchasedAny: 0,
      purchasedMembership: 0,
    };
    row.registered += 1;
    if (j.purchasedAny) row.purchasedAny += 1;
    if (j.purchasedMembership) row.purchasedMembership += 1;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => b.registered - a.registered);
}

export function buildNewClientsCohort(params: {
  registrations: CohortRegistration[];
  sales: CohortSale[];
  visits: CohortVisit[];
  asOf: Date;
  /** Clients with non-EXPIRED membership snapshot (as of now). */
  activeMemberships?: CohortActiveMembership[];
  /** Max callback rows. */
  callbackLimit?: number;
}): NewClientsCohortResult {
  const { registrations, sales, visits, asOf } = params;
  const callbackLimit = params.callbackLimit ?? 200;
  const activeMembershipIds = new Set(
    (params.activeMemberships ?? []).map((m) => m.clientExternalId),
  );
  const journeys = buildJourneys(
    registrations,
    sales,
    visits,
    asOf,
    activeMembershipIds,
  );

  const phoneCounts = new Map<string, number>();
  for (const j of journeys) {
    const p = j.reg.phone?.trim();
    if (!p) continue;
    phoneCounts.set(p, (phoneCounts.get(p) ?? 0) + 1);
  }

  const matured30 = journeys.filter((j) => j.ageDays >= 30);
  const matured14 = journeys.filter((j) => j.ageDays >= 14);
  const matured90 = journeys.filter((j) => j.ageDays >= 90);

  const daysToVisit = journeys
    .map((j) => j.daysToVisit)
    .filter((d): d is number => d != null);
  const daysToPurchase = journeys
    .map((j) => j.daysToPurchase)
    .filter((d): d is number => d != null);

  const daysToPurchaseBuckets: CohortBucket[] = PURCHASE_BUCKETS.map((b) => ({
    key: b.key,
    label: b.label,
    count: matured30.filter((j) =>
      b.test(j.daysToPurchase, j.purchasedAny),
    ).length,
  }));

  const segMap = new Map<string, number>();
  for (const j of journeys) {
    if (!j.firstSegment || !j.purchasedAny) continue;
    segMap.set(j.firstSegment, (segMap.get(j.firstSegment) ?? 0) + 1);
  }
  const firstPurchaseBySegment: CohortSegmentCount[] = [...segMap.entries()]
    .map(([segment, count]) => ({
      segment,
      label: SEG_LABEL[segment] ?? segment,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  const callbackCandidates = journeys
    .map((j) => {
      const reasons: CohortCallbackReason[] = [];
      if (!j.firstVisitAt) reasons.push('no_visit');
      if (!j.purchasedAny) reasons.push('no_purchase');
      if (reasons.length === 0) return null;
      const phone = j.reg.phone?.trim() || null;
      return {
        clientExternalId: j.reg.clientExternalId,
        name: j.reg.clientName,
        phone,
        registeredAt: toIsoDay(j.reg.registeredAt),
        firstVisitAt: j.firstVisitAt ? toIsoDay(j.firstVisitAt) : null,
        firstPaidAt: j.firstPaidAt ? toIsoDay(j.firstPaidAt) : null,
        duplicatePhone: Boolean(phone && (phoneCounts.get(phone) ?? 0) > 1),
        reasons,
      } satisfies CohortCallbackRow;
    })
    .filter((r): r is CohortCallbackRow => r != null);

  let noVisit = 0;
  let noPurchase = 0;
  let both = 0;
  for (const row of callbackCandidates) {
    const hasVisit = row.reasons.includes('no_visit');
    const hasPurchase = row.reasons.includes('no_purchase');
    if (hasVisit && hasPurchase) both += 1;
    else if (hasVisit) noVisit += 1;
    else if (hasPurchase) noPurchase += 1;
  }

  return {
    registered: journeys.length,
    visited: journeys.filter((j) => j.firstVisitAt).length,
    purchasedAny: journeys.filter((j) => j.purchasedAny).length,
    purchasedMembership: journeys.filter((j) => j.purchasedMembership).length,
    purchasedAllsports: journeys.filter((j) => j.purchasedAllsports).length,
    returned14: matured14.filter((j) => j.returned14).length,
    returned30: matured30.filter((j) => j.returned30).length,
    retained30: matured30.filter((j) => j.retained30).length,
    retained90: matured90.filter((j) => j.retained90).length,
    matured90: matured90.length,
    immature30: journeys.length - matured30.length,
    immature14: journeys.length - matured14.length,
    immature90: journeys.length - matured90.length,
    matured30: matured30.length,
    purchasedAnyMatured30: matured30.filter((j) => j.purchasedAny).length,
    purchasedMembershipMatured30: matured30.filter((j) => j.purchasedMembership)
      .length,
    withoutUnit: journeys.filter((j) => !j.reg.clubUnitId?.trim()).length,
    medianDaysToVisit: median(daysToVisit),
    medianDaysToPurchase: median(daysToPurchase),
    daysToPurchaseBuckets,
    firstPurchaseBySegment,
    bySource: attribution(journeys, (j) => j.reg.source ?? j.reg.channel),
    byAuthor: attribution(journeys, (j) => j.reg.authorName),
    callbackList: callbackCandidates.slice(0, callbackLimit),
    callbackTotal: callbackCandidates.length,
    callbackReasonCounts: { noVisit, noPurchase, both },
  };
}

export function conversionPct(numer: number, denom: number): number | null {
  if (denom <= 0) return null;
  return Math.round((numer / denom) * 1000) / 10;
}
