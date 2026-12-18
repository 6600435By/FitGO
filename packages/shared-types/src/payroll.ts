/** Work units, rates, and payroll period package. */

import type { TrustBand, TrustResolution } from './trust';

export type WorkUnitKind = 'SPA' | 'PT' | 'GROUP' | 'SHIFT';

/** 25th advance vs 15th month settlement (trainer/self payroll UI). */
export type WorkUnitPayWave = 'ADVANCE' | 'SETTLEMENT';

export type MotivationRateKind =
  | 'SPA_SERVICE'
  | 'SPA_KIND'
  | 'PT'
  | 'GROUP';

export type MotivationRateType =
  | 'PERCENT_OF_PRICE'
  | 'FIXED_PER_SESSION'
  | 'FIXED_PER_ATTENDEE';

export interface WorkUnit {
  id: string;
  kind: WorkUnitKind;
  performerId: string;
  title: string;
  occurredAt: string;
  quantity: number;
  priceMinor?: number;
  /**
   * Employee share for this line from motivation (PT / SPA / GROUP).
   * Null/omitted when not applicable or no price basis.
   */
  earnMinor?: number;
  /** Motivation % applied to price (when rate is percent-of-price). */
  ratePercent?: number;
  /** Booking-control opaque key (`1c:…`, `sale:PT:…`, …). */
  sessionKey?: string;
  /** ClubRevenueEntry.externalId when a reception/sale doc is linked. */
  saleExternalId?: string;
  /**
   * When the visit is a pack/абонемент write-off, ISO timestamp of the
   * matching pack sale (for «Продажа» deep-link date filter).
   * For late-pay units: calendar timestamp of the original visit (not cash day).
   */
  saleOccurredAt?: string;
  /**
   * Trusted earn for a visit paid in a later month (payment-month report).
   * UI shows these under «Оплачено за прошлый период», not in the main list.
   */
  latePayPriorPeriod?: boolean;
  /** Club day YYYY-MM-DD of the visit when {@link latePayPriorPeriod}. */
  visitDay?: string;
  /** Club day YYYY-MM-DD of the settling payment when {@link latePayPriorPeriod}. */
  paidDay?: string;
  /** Gift PT: counts toward volume tiers, not paid. */
  isComplimentary?: boolean;
  trustBand: TrustBand;
  trustResolution: TrustResolution;
  /**
   * Human-readable reasons for the trust band (payroll UI tooltip).
   * Empty / omitted when band is GREEN and the line is in payroll → UI shows «В расчёте».
   */
  trustHints?: string[];
  payrollTrusted: boolean;
  clientName?: string;
  serviceId?: string;
  sessionId?: string;
  /** Forma / 1C room title for GROUP units. */
  roomTitle?: string;
  roomKey?: import('./staff-pay').GroupRoomKey;
  /** 1C nomenclature UUID for the class service (АСД matching). */
  serviceExternalId?: string;
  /** True when session is «АСД группа» (nomenclature or title). */
  isAsd?: boolean;
  /**
   * GROUP paid as PT ladder % of attended one-shot sales (e.g. «Делай тело»).
   * `priceMinor` = sale base sum; does not count toward PT volume; settles on 15th.
   */
  isPaidVisitGroup?: boolean;
  /** SPA «Allsports БИОИМПЕДАНС» — fixed spaPartnerRateMinor. */
  isSpaAllSportsBioimpedance?: boolean;
  /**
   * SPA write-off from club membership (VIP / Все включено) → spaQuotaRates.
   * False for multi-visit massage/training blocks → spaSoldPercent × unit.
   * Omitted for cash / partner one-shots.
   */
  spaMembershipQuota?: boolean;
  /**
   * How SPA block unit price was recovered when 1C member lacked packageAmount.
   * SALE = document amount / N; CATALOG = 1C catalog × (1 − block discount).
   */
  spaBlockPriceSource?: 'SALE' | 'CATALOG';
  /** PT «Занятие с тренером ALL SPORTS» — fixed ptAllSportsRateMinor. */
  isPtAllSports?: boolean;
  /** Individual reformer session (nomenclature in segment). */
  isReformerPersonal?: boolean;
  /** SPA partner channel, e.g. ALLSPORTS (legacy toggle; pay uses nomenclature). */
  partnerSource?: string;
  /**
   * Pay wave for self-service ZП: ADVANCE = 25th (days 1–15 GP/SPA/TECH),
   * SETTLEMENT = 15th (PT, reformer, days 16+). Omitted when staff is not on advance.
   */
  payWave?: WorkUnitPayWave;
}

/** One dated motivation version (for card hint / payroll split). */
export interface StaffCompensationRateVersion {
  effectiveFrom: string;
  payChips?: string[];
}

export interface StaffCompensationDto {
  id: string;
  userId: string;
  userName: string;
  baseSalaryMinor: number;
  currency: string;
  effectiveFrom: string;
  payProfile?: import('./staff-pay').StaffPayProfile;
  payChips?: string[];
  /**
   * All dated versions ascending (card hint: previous / current / future).
   * Profile fields on this DTO are the scheme as of today.
   */
  rateVersions?: StaffCompensationRateVersion[];
}

/** Club-wide default motivation scheme for one pay track (new hires). */
export interface StaffPayTemplateDto {
  track: import('./staff-pay').StaffPayTrack;
  label: string;
  baseSalaryMinor: number;
  payProfile: import('./staff-pay').StaffPayTrackSlice;
  payChips: string[];
  updatedAt: string;
}

export interface StaffPaySummary {
  userId: string;
  name: string;
  roles: string[];
  track?: import('./staff-pay').StaffPayTrack;
  payChips: string[];
  baseSalaryMinor: number;
  currency: string;
  employmentKind?: import('./staff-pay').StaffEmploymentKind;
  /** True when staff is excluded from payroll motivation / club report. */
  excludeFromPayrollMotivation?: boolean;
}

export interface MotivationRateDto {
  id: string;
  kind: MotivationRateKind;
  serviceId?: string;
  rateType: MotivationRateType;
  rateValue: number;
  currency: string;
  effectiveFrom: string;
}

export interface PayrollAdjustmentDto {
  id: string;
  userId: string;
  amountMinor: number;
  reason: string;
  periodFrom: string;
  periodTo: string;
  createdAt: string;
  /** Set when original period was locked and adjustment moved to open period. */
  redirectedFrom?: string;
}

/** ADMIN/MANAGER: contribution to motivationMinor by sales category. */
export interface MotivationCategoryBreakdown {
  membershipMinor: number;
  /** saleType massage (UI label: Спа). */
  spaMinor: number;
  solariumMinor: number;
  shopMinor: number;
  corporateMinor: number;
}

/** GROUP_TRAINER: trusted group classes in the period. */
export interface GroupPayrollStats {
  classCount: number;
  attendeeTotal: number;
  /** attendeeTotal / classCount, or 0 when no classes. */
  avgPeople: number;
}

/** PT / CLUB: conducted sessions and ladder % used for motivation. */
export interface PtPayrollStats {
  /** Trusted PT units in period (gifts count toward the ladder). */
  sessionCount: number;
  /** resolvePtPercent(sessionCount) from the trainer's PT/CLUB tiers. */
  percent: number;
}

/**
 * Confirmed (PAID) payouts whose wave window overlaps the summary period.
 * All amounts are fact (карта + касса), not accrued totalMinor.
 */
export interface PayrollPaidPayoutsSummary {
  /** Fact: card + cash on ADVANCE_HALF. */
  advanceMinor: number;
  advanceCardMinor: number;
  /** actualCash (or cash) on ADVANCE_HALF. */
  advanceCashMinor: number;
  /** Fact: card + cash on MONTH_SETTLEMENT. */
  settlementMinor: number;
  settlementCardMinor: number;
  settlementCashMinor: number;
  /** Card + cash across all PAID waves in the period. */
  totalPaidMinor: number;
}

/** Fact money handed over on a confirmed/draft payout row. */
export function payoutFactPaidMinor(p: {
  cardTransferMinor: number;
  actualCashMinor?: number | null;
  cashMinor?: number | null;
}): number {
  const cash = p.actualCashMinor ?? p.cashMinor ?? 0;
  return Math.round(p.cardTransferMinor) + Math.round(cash);
}

export interface PayrollPeriodSummary {
  from: string;
  to: string;
  performerId: string;
  performerName: string;
  openExceptions: number;
  greenCount: number;
  resolvedCount: number;
  workUnits: WorkUnit[];
  baseSalaryMinor: number;
  motivationMinor: number;
  adjustmentsMinor: number;
  /** Premia / fines for the period. */
  adjustments: PayrollAdjustmentDto[];
  /** Motivation scheme chips for payslip. */
  payChips: string[];
  totalMinor: number;
  currency: string;
  canLock: boolean;
  locked: boolean;
  anomalyHints: string[];
  /** Confirmed payouts overlapping [from, to] (аванс / расчёт). */
  paidPayouts?: PayrollPaidPayoutsSummary;
  /**
   * Prior 15th underpay carried into this period (not inside totalMinor).
   * Admin report shows «Перенос» beside the header; not double-added to totals.
   */
  carryInMinor?: number;
  /** Named late-pay / SPA lines inside {@link carryInMinor}. */
  carryInLines?: PayrollCarryLine[];
  /** ADMIN/MANAGER attributed sales bases (when sales % applies). */
  sales?: StaffSalesBreakdown;
  /** ADMIN/MANAGER: how motivationMinor splits across categories. */
  motivationBreakdown?: MotivationCategoryBreakdown;
  /** GROUP_TRAINER: trusted GROUP units summary. */
  groupStats?: GroupPayrollStats;
  /** PT / CLUB: sessions conducted and % of paid PT. */
  ptStats?: PtPayrollStats;
}

/** Staff personal debt as club client in 1C (ФИО + phone). */
export interface PayrollStaffDebtLine {
  occurredAt: string;
  productName: string;
  amountMinor: number;
}

export interface PayrollStaffDebt {
  amountMinor: number;
  currency: string;
  lines: PayrollStaffDebtLine[];
  source: '1c' | 'cache' | 'none';
  clientName?: string;
  clientExternalId?: string;
}

/**
 * Self-service preview of the 25th advance wave for the month of `from`.
 * Shown when the employee is on advance (fixed card and/or session accrual).
 */
export interface PayrollAdvanceBreakdown {
  /** Employee participates in the 25th wave. */
  eligible: boolean;
  /** GP / SPA / TECH: sessions 1–15 accrue; false = card-only (admin / staff PT / reformer-only). */
  accruesFromSessions: boolean;
  periodFrom: string;
  periodTo: string;
  usesFixedAdvance: boolean;
  /** Profile «Выплата аванса на карту». */
  fixedAdvanceMinor: number;
  /** Motivation from advance-eligible work in 1–15 (0 when card-only). */
  accrualMinor: number;
  /** Wave total: max(accrual, card). */
  earnedMinor: number;
  /** Portion to card. */
  cardMinor: number;
  /** Remainder from cash desk. */
  cashMinor: number;
  /** Trusted ADVANCE-tagged units inside the selected overview period. */
  advanceUnitCount: number;
  /** Sum of earnMinor on those ADVANCE units. */
  advanceEarnMinor: number;
  hints: string[];
}

/**
 * Self-service payroll overview for admin / trainer / SPA specialist.
 * Debt is display-only (not deducted from totalMinor).
 */
export interface PayrollSelfOverview {
  summary: PayrollPeriodSummary;
  staffDebt: PayrollStaffDebt;
  payoutsInPeriod: PayrollPayoutDto[];
  /**
   * Prior under/over from last settlement (+ недоплата / − переплата).
   * Used in «остаток ≈ начислено − выплачено + перенос».
   */
  carryInMinor: number;
  /** Unpaid late-pay lines in the staff balance (client + service). */
  carryInLines?: PayrollCarryLine[];
  /**
   * Trusted late-pay units earned in this period (visit in a prior month).
   * UI: «Оплачено за прошлый период» — already inside summary.totalMinor.
   */
  latePayLines?: PayrollCarryLine[];
  /** Work units that are not payrollTrusted (need confirmation). */
  unconfirmedCount: number;
  /** PT/SPA sessions with payment DEBT in the period. */
  unpaidCount: number;
  /** Admin only: open sales debt attributed to this admin. */
  unpaidSalesMinor?: number;
  /** 25th advance preview for the month of the selected period (when eligible). */
  advance?: PayrollAdvanceBreakdown;
  /** Deep-link bases for hints (role-specific). */
  links: {
    bookingControl: string;
    sales?: string;
  };
}

/** 25th: advance for days 1–15; 15th: settlement for previous month. */
export type PayrollPayoutKind = 'ADVANCE_HALF' | 'MONTH_SETTLEMENT';

export type PayrollPayoutStatus = 'DRAFT' | 'PAID' | 'VOID';

export interface PayrollPayoutDto {
  id: string;
  userId: string;
  userName: string;
  kind: PayrollPayoutKind;
  periodFrom: string;
  periodTo: string;
  earnedMinor: number;
  priorPaidMinor: number;
  totalMinor: number;
  cardTransferMinor: number;
  cashMinor: number;
  actualCashMinor: number;
  carryInMinor: number;
  carryOutMinor: number;
  /** Unpaid late-pay lines entering this settlement (JSON on PayrollPayout). */
  carryInLines?: PayrollCarryLine[];
  /** Uncovered late-pay lines after this settlement. */
  carryOutLines?: PayrollCarryLine[];
  currency: string;
  status: PayrollPayoutStatus;
  paidAt?: string;
  note?: string;
  createdAt: string;
  /** Optimistic lock for concurrent draft/confirm saves. */
  updatedAt?: string;
  /** Last writer (draft/confirm); used for conflict hints. */
  updatedById?: string;
}

export interface PayrollPayoutPresenceEditor {
  editorId: string;
  editorName: string;
  rowUserId?: string;
  heartbeatAt: string;
}

export interface PayrollPayoutPresence {
  selfEditorId: string;
  editors: PayrollPayoutPresenceEditor[];
}

/**
 * One confirmed 15th settlement in the carry chain (newest first).
 * Remainder = к выплате − (карта+касса) of that wave.
 */
export type PayrollCarryLinkKind = 'UNDERPAY' | 'OVERPAY' | 'CLOSED';

export interface PayrollCarryChainLink {
  periodFrom: string;
  periodTo: string;
  /** Snapshot «к выплате» for that wave (paid + carryOut). */
  payableMinor: number;
  /** Fact card + cash. */
  paidMinor: number;
  /** + недоплата / − переплата after that wave. */
  carryOutMinor: number;
  kind: PayrollCarryLinkKind;
}

/**
 * One unpaid late-pay (or prior carry) line on the 15th settlement sheet.
 * Survives across months until card+cash covers it.
 */
export interface PayrollCarryLine {
  /** Stable id (sale UUID / ptlate:… / spalate:…). */
  id: string;
  kind: 'PT' | 'SPA';
  visitDay: string;
  paidDay: string;
  clientName?: string;
  serviceName: string;
  earnMinor: number;
}

/**
 * Drill-down for «перенос» on the payout sheet.
 * Built from PAID MONTH_SETTLEMENT rows only (no new table).
 */
export interface PayrollCarryBreakdown {
  /** Carry applied on this sheet. */
  carryInMinor: number;
  /**
   * Last prior PAID settlement carryOut (`null` = no prior PAID settlement).
   * May differ from carryInMinor when a draft snapshotted an older balance.
   */
  priorSettlementCarryOutMinor: number | null;
  /** True when sheet carryIn ≠ last prior PAID carryOut. */
  snapshotMismatch: boolean;
  /** Up to 6 prior PAID settlements, newest first. */
  chain: PayrollCarryChainLink[];
  /** Unpaid late-pay / prior carry lines entering this wave (client + service). */
  carryInLines?: PayrollCarryLine[];
  /**
   * Remainder after card+cash: uncovered late-pay lines (+ orphan amount in
   * carryOutMinor − sum(lines) when pennies have no client).
   */
  carryOutLines?: PayrollCarryLine[];
}

export interface PayrollPayoutPreview {
  kind: PayrollPayoutKind;
  periodFrom: string;
  periodTo: string;
  performerId: string;
  performerName: string;
  /** Roles that use fixed advance on 25th. */
  usesFixedAdvance: boolean;
  fixedAdvanceMinor: number;
  earnedMinor: number;
  /**
   * Amount deducted from month earned on settlement (fact card+cash of ADVANCE_HALF).
   * On ADVANCE_HALF waves this is 0. Kept on the payout snapshot after confirm.
   */
  priorPaidMinor: number;
  /** Fact: card + cash on confirmed ADVANCE_HALF for the month (UI «Аванс»). */
  priorAdvancePaidMinor: number;
  priorAdvanceCardMinor: number;
  priorAdvanceCashMinor: number;
  /**
   * Wave remainder before carry.
   * Settlement: max(0, earned − advance fact). Advance: earned for 1–15.
   */
  totalMinor: number;
  /**
   * Prior under/over from a previous settlement (+ недоплата / − переплата).
   * Applied only on MONTH_SETTLEMENT; advance waves ignore carry.
   */
  carryInMinor: number;
  carryHint?: string;
  /** Drill-down for carryIn (settlement only). */
  carryBreakdown?: PayrollCarryBreakdown;
  /**
   * Late-pay lines earned in this payment month (from summary), before cover.
   * Not duplicated in «Итого» of the next month — only via carry when unpaid.
   */
  latePayLines?: PayrollCarryLine[];
  /** Prior uncovered lines entering this wave. */
  carryInLines?: PayrollCarryLine[];
  /** totalMinor + carryIn (carry only on 15th) — к выплате. */
  payableMinor: number;
  /**
   * Staff personal debt as club client (ClubRevenue unpaid cache).
   * Display-only — not deducted from payableMinor.
   */
  staffDebtMinor: number;
  currency: string;
  /** Existing paid payout for this window (blocks duplicate). */
  existingPayout?: PayrollPayoutDto;
  summary: PayrollPeriodSummary;
  hints: string[];
}

/**
 * Split an ADVANCE_HALF wave: card advance is a share of the same earned amount
 * (not an add-on). Earned is at least the profile card amount so a filled
 * «Выплата аванса на карту» always appears in the 25th report.
 *
 * cash = earned − card; when accrual is below card, earned = card and cash = 0.
 */
export function splitAdvanceWave(input: {
  accrualMinor: number;
  cardAdvanceMinor: number;
}): {
  earnedMinor: number;
  cardMinor: number;
  cashMinor: number;
} {
  const accrual = Math.max(0, Math.round(input.accrualMinor));
  const cardAdvance = Math.max(0, Math.round(input.cardAdvanceMinor));
  const earnedMinor = Math.max(accrual, cardAdvance);
  const cardMinor = Math.min(cardAdvance, earnedMinor);
  return {
    earnedMinor,
    cardMinor,
    cashMinor: earnedMinor - cardMinor,
  };
}

/**
 * 15th settlement: к выплате = заработано − аванс (факт) + перенос.
 * Advance under/over is absorbed by deducting fact, not by a separate Δ.
 */
export function settlementRemainderMinor(input: {
  earnedMinor: number;
  advancePaidFactMinor: number;
  carryInMinor: number;
}): { totalMinor: number; payableMinor: number } {
  const earned = Math.max(0, Math.round(input.earnedMinor));
  const advanceFact = Math.max(0, Math.round(input.advancePaidFactMinor));
  const carryIn = Math.round(input.carryInMinor);
  const totalMinor = Math.max(0, earned - advanceFact);
  return { totalMinor, payableMinor: totalMinor + carryIn };
}

/**
 * Max card+cash above «к выплате» without a bonus (cash rounding). 15 BYN.
 * Larger overpay only via «Премия» (raises accrued / payable).
 */
export const PAYOUT_OVERPAY_TOLERANCE_MINOR = 15_00;

/** True when card+cash exceeds payable by more than the rounding tolerance. */
export function isPayoutOverTolerance(
  payableMinor: number,
  paidMinor: number,
  toleranceMinor: number = PAYOUT_OVERPAY_TOLERANCE_MINOR,
): boolean {
  return Math.round(paidMinor) - Math.round(payableMinor) > toleranceMinor;
}

/**
 * Carry-in for a 15th settlement.
 *
 * Always the prior PAID settlement's carryOut (+ недоплата / − переплата).
 * Draft/PAID snapshots and live staff balance must not override that — a
 * draft that froze an old −123 while October closed at 0 would otherwise
 * keep deducting forever.
 *
 * `null` prior = no confirmed 15th before this wave → 0 (legacy advance
 * balance pollution is dropped by the caller before invoke).
 *
 * `existing` / `liveBalanceMinor` kept for call-site compatibility; unused.
 */
export function resolveSettlementCarryInMinor(input: {
  liveBalanceMinor: number;
  existing?: {
    carryInMinor: number;
    carryOutMinor: number;
  } | null;
  /**
   * Prior month settlement carryOut (`null` = no prior PAID settlement row).
   * `0` means prior wave closed with no remainder.
   */
  priorSettlementCarryOutMinor: number | null;
}): number {
  void input.liveBalanceMinor;
  void input.existing;
  if (input.priorSettlementCarryOutMinor === null) {
    return 0;
  }
  return Math.round(input.priorSettlementCarryOutMinor);
}

/**
 * Card / cash shown on the payout sheet.
 * A saved DRAFT (manager typed card or cash) replaces the profile prefill.
 * PAID keeps the recorded split (UI locks fields until «Изменить» → amend).
 * With no saved row, 25th prefills card from «Выплата аванса на карту».
 */
export function resolvePayoutFormSplit(input: {
  kind: PayrollPayoutKind;
  payableMinor: number;
  fixedAdvanceMinor: number;
  saved?: {
    status: PayrollPayoutStatus;
    cardTransferMinor: number;
    actualCashMinor: number;
  } | null;
}): { cardMinor: number; cashMinor: number; manual: boolean } {
  const saved = input.saved;
  if (saved && (saved.status === 'DRAFT' || saved.status === 'PAID')) {
    return {
      cardMinor: saved.cardTransferMinor,
      cashMinor: saved.actualCashMinor,
      manual: saved.status === 'DRAFT',
    };
  }
  const suggested = Math.max(0, Math.round(input.payableMinor));
  const cardMinor =
    input.kind === 'ADVANCE_HALF' && input.fixedAdvanceMinor > 0
      ? Math.min(Math.max(0, Math.round(input.fixedAdvanceMinor)), suggested)
      : 0;
  return {
    cardMinor,
    cashMinor: suggested - cardMinor,
    manual: false,
  };
}

/** Calendar helpers for Belarus club pay waves. */
export function advanceHalfRange(year: number, month: number): {
  from: string;
  to: string;
} {
  const m = String(month).padStart(2, '0');
  return { from: `${year}-${m}-01`, to: `${year}-${m}-15` };
}

export function monthSettlementRange(year: number, month: number): {
  from: string;
  to: string;
} {
  /** Settlement on 15th of `month` pays for previous calendar month. */
  const d = new Date(Date.UTC(year, month - 1, 1));
  d.setUTCMonth(d.getUTCMonth() - 1);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return {
    from: `${y}-${mm}-01`,
    to: `${y}-${mm}-${String(last).padStart(2, '0')}`,
  };
}

/** True when [from, to] is the 1st through last day of one calendar month. */
export function isFullCalendarMonth(from: string, to: string): boolean {
  const y = Number(from.slice(0, 4));
  const m = Number(from.slice(5, 7));
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    return false;
  }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return (
    from === `${y}-${mm}-01` &&
    to === `${y}-${mm}-${String(last).padStart(2, '0')}`
  );
}

/**
 * Settlement accrual window (full calendar month) → advance half 1–15
 * of the same month. Null when the range is not a full month.
 */
export function advanceHalfInsideMonth(
  periodFrom: string,
  periodTo: string,
): { from: string; to: string } | null {
  if (!isFullCalendarMonth(periodFrom, periodTo)) return null;
  const y = Number(periodFrom.slice(0, 4));
  const m = Number(periodFrom.slice(5, 7));
  return advanceHalfRange(y, m);
}

/**
 * Advance half 1–15 → full calendar month of the same month (settlement
 * accrual window). Null when the range is not exactly days 1–15.
 */
export function settlementMonthInsideAdvanceHalf(
  periodFrom: string,
  periodTo: string,
): { from: string; to: string } | null {
  const y = Number(periodFrom.slice(0, 4));
  const m = Number(periodFrom.slice(5, 7));
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    return null;
  }
  const mm = String(m).padStart(2, '0');
  if (periodFrom !== `${y}-${mm}-01` || periodTo !== `${y}-${mm}-15`) {
    return null;
  }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    from: `${y}-${mm}-01`,
    to: `${y}-${mm}-${String(last).padStart(2, '0')}`,
  };
}

/**
 * When reopening MONTH_SETTLEMENT to DRAFT, drop the period lock only if no
 * PAID ADVANCE_HALF occupies the exact same dates (shared lock key).
 */
export function shouldDropPeriodLockOnSettlementReopen(input: {
  settlementFrom: string;
  settlementTo: string;
  paidAdvances: Array<{ periodFrom: string; periodTo: string }>;
}): boolean {
  return !input.paidAdvances.some(
    (a) =>
      a.periodFrom === input.settlementFrom &&
      a.periodTo === input.settlementTo,
  );
}

export interface TrustExceptionItem {
  id: string;
  kind: WorkUnitKind | 'GROUP_SESSION';
  title: string;
  performerName: string;
  clientName?: string;
  startAt: string;
  trustBand: TrustBand;
  trustReasons: string[];
  baselineCount?: number;
  attendedCount?: number;
}

/** Attributed sales used for ADMIN / manager motivation. */
export interface StaffSalesBreakdown {
  membershipMinor: number;
  /** Massage + solarium (kept for % calc; equals massageMinor + solariumMinor when split known). */
  extraServicesMinor: number;
  /** saleType massage / spa products; optional when source has no split. */
  massageMinor?: number;
  solariumMinor?: number;
  shopMinor: number;
  corporateMinor: number;
  /** True when membership/extra/shop came from cached SaleTransaction (or live fallback). */
  fromAnalytics: boolean;
  /** Source used for membership/extra/shop. */
  source?: 'cache' | 'analytics' | 'none';
  hint?: string;
}

export interface PayrollCorporateSaleDto {
  id: string;
  userId: string;
  userName: string;
  periodFrom: string;
  periodTo: string;
  amountMinor: number;
  note?: string;
}

export type ClubPayrollSectionId =
  | 'MANAGER'
  | 'ADMIN'
  | 'TRAINER'
  | 'SPECIALIST'
  | 'TECH'
  | 'EXTERNAL';

export interface ClubPayrollRow {
  userId: string;
  name: string;
  section: ClubPayrollSectionId;
  roles: string[];
  track?: import('./staff-pay').StaffPayTrack;
  employmentKind: import('./staff-pay').StaffEmploymentKind;
  baseSalaryMinor: number;
  motivationMinor: number;
  /** Positive adjustments. */
  bonusMinor: number;
  /** Absolute value of negative adjustments. */
  fineMinor: number;
  adjustmentsMinor: number;
  totalEarnedMinor: number;
  /** ADVANCE_HALF paid in period. */
  advancePaidMinor: number;
  /** Card transfers in period. */
  cardPaidMinor: number;
  /** MONTH_SETTLEMENT paid in period (ЗП 15-го). */
  settlementPaidMinor: number;
  /** Card + actual cash paid in period. */
  periodPaidTotalMinor: number;
  /** Accrued payout totals (legacy). */
  priorPaidMinor: number;
  toPayMinor: number;
  openExceptions: number;
  locked: boolean;
  currency: string;
  payChips: string[];
  anomalyHints: string[];
  sales?: StaffSalesBreakdown;
  /** ADMIN/MANAGER: how motivationMinor splits across categories. */
  motivationBreakdown?: MotivationCategoryBreakdown;
  workUnitCounts: {
    spa: number;
    pt: number;
    group: number;
    shiftHours: number;
  };
  /** PT / CLUB ladder used for this row (when applicable). */
  ptStats?: PtPayrollStats;
}

export interface ClubPayrollReport {
  from: string;
  to: string;
  currency: string;
  sections: Array<{
    id: ClubPayrollSectionId;
    label: string;
    rows: ClubPayrollRow[];
    totals: {
      baseSalaryMinor: number;
      motivationMinor: number;
      bonusMinor: number;
      fineMinor: number;
      totalEarnedMinor: number;
      toPayMinor: number;
    };
  }>;
  grandTotalMinor: number;
}

/**
 * Same calendar day-of-month range one month earlier.
 * Day is clamped to the previous month's length (31 Mar → 28/29 Feb).
 */
export function sameSlicePreviousMonth(
  from: string,
  to: string,
): { from: string; to: string } {
  const shift = (iso: string): string => {
    const [y, m, d] = iso.split('-').map(Number);
    const year = y ?? 1970;
    const month = m ?? 1;
    const day = d ?? 1;
    const prevMonthIndex = month - 2; // 0-based, may be -1
    const anchor = new Date(Date.UTC(year, prevMonthIndex, 1));
    const last = new Date(
      Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0),
    ).getUTCDate();
    const clamped = Math.min(day, last);
    const yy = anchor.getUTCFullYear();
    const mm = String(anchor.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(clamped).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  };
  return { from: shift(from), to: shift(to) };
}
