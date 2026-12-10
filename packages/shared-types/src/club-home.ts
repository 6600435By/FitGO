/** Club home «Обзор» for /super-admin (manager + super-admin). */

export type ClubHomePreset =
  | 'mtd'
  | 'prev-month'
  | 'qtd'
  | 'prev-quarter'
  | 'ytd'
  | 'month'
  | 'custom';

export type ClubHomePeriodStatus = 'open' | 'closed';

export type ClubHomeCompareKey = 'prev' | 'yoy';

export type ClubHomeSeriesGrain = 'day' | 'week' | 'month';

export type ClubHomeSalesMixKey =
  | 'membership'
  | 'training'
  | 'spa'
  | 'solarium'
  | 'shop'
  | 'corporate';

export interface ClubHomePeriod {
  preset: ClubHomePreset;
  from: string;
  to: string;
  label: string;
  status: ClubHomePeriodStatus;
  /** Days with data in the selected window (inclusive). */
  elapsedDays: number;
  /** Calendar length of the bucket (month/quarter/year days); equals elapsedDays when closed. */
  bucketDays: number;
  /** Today in Europe/Minsk (always). */
  asOf: string;
}

export interface ClubHomeCompareWindow {
  key: ClubHomeCompareKey;
  from: string;
  to: string;
  label: string;
  covered: boolean;
  hint?: string | null;
}

export interface ClubHomeMetricCompare {
  key: ClubHomeCompareKey;
  value: number | null;
  deltaAbs: number | null;
  /** Percent to 0.1, null when base missing / zero and current ≠ 0. */
  deltaPct: number | null;
  /** Why value is н/д (e.g. cache starts later). */
  hint?: string | null;
}

export interface ClubHomePace {
  perDay: number;
  projected: number;
  versusFullPrevAbs?: number | null;
  versusFullPrevPct?: number | null;
}

export interface ClubHomeMetric {
  value: number;
  unavailable?: boolean;
  hint?: string | null;
  compares: ClubHomeMetricCompare[];
  pace?: ClubHomePace | null;
}

export interface ClubHomePayments {
  cashMinor: number;
  cardMinor: number;
  corpoMinor: number;
  otherMinor: number;
  refundsMinor: number;
}

export interface ClubHomeSeriesPoint {
  label: string;
  /** Start day of the bucket (YYYY-MM-DD). */
  from: string;
  to: string;
  revenueMinor: number;
  visits: number;
  compareRevenueMinor: number | null;
  compareVisits: number | null;
  /** True for weekend days when grain=day. */
  weekend?: boolean;
  /** True when this day is asOf and period is open. */
  isToday?: boolean;
}

export interface ClubHomeSeries {
  grain: ClubHomeSeriesGrain;
  /** Which compare window the pale bars use. */
  compareKey: ClubHomeCompareKey;
  points: ClubHomeSeriesPoint[];
}

export interface ClubHomeSegment {
  key: ClubHomeSalesMixKey;
  label: string;
  amountMinor: number;
  share: number;
  compares: ClubHomeMetricCompare[];
}

export interface ClubHomeMover {
  key: ClubHomeSalesMixKey;
  label: string;
  deltaAbsMinor: number;
  direction: 'up' | 'down';
  compareKey: ClubHomeCompareKey;
}

export interface ClubHomeOnShiftRow {
  userId: string;
  name: string;
  role: string;
  startAt: string;
  endAt: string;
}

export interface ClubHomeNow {
  onShift: ClubHomeOnShiftRow[];
  openTasks: number;
  overdue: number;
  unassigned: number;
  rework: number;
  birthdayToday: number;
}

export interface ClubHomeCoverage {
  revenueSince: string | null;
  visitsSince: string | null;
}

export interface ClubHomeNarrative {
  severity: 'critical' | 'warning' | 'info' | 'success';
  text: string;
}

export interface ClubHomeReport {
  currency: string;
  period: ClubHomePeriod;
  compares: ClubHomeCompareWindow[];
  narrative: ClubHomeNarrative | null;
  revenue: ClubHomeMetric;
  visits: ClubHomeMetric;
  payments: ClubHomePayments;
  series: ClubHomeSeries;
  segments: ClubHomeSegment[];
  movers: ClubHomeMover[];
  now: ClubHomeNow;
  coverage: ClubHomeCoverage;
}
