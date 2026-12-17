/** Club finance analytics — P&L-style report for /super-admin/analytics?tab=finance. */

import type { AnalyticInsight, AnalyticMetric, AnalyticsCompareMode } from './analytics';
import type { ClubPayrollSectionId } from './payroll';
import type { StaffPayTrack } from './staff-pay';

/** System expense category codes (manual entry + later bank mapping). */
export type FinanceExpenseCode =
  | 'rent'
  | 'building_ops'
  | 'fszn'
  | 'belgosstrakh'
  | 'income_tax_payroll'
  | 'benefits_sick'
  | 'acquiring'
  | 'bank_fees'
  | 'accounting'
  | 'telecom'
  | 'marketing'
  | 'software'
  | 'water'
  | 'goods_supplies'
  | 'repair'
  | 'other_opex'
  | 'dividends'
  | 'dividend_tax'
  | 'capex'
  | 'own_transfer';

export type FinanceExpenseBucket = 'club_cost' | 'below_result';

export interface FinanceExpenseCategoryDef {
  code: FinanceExpenseCode;
  label: string;
  bucket: FinanceExpenseBucket;
  /** Always reimbursable (benefits / sick leave). */
  reimbursable?: boolean;
}

/** Fixed catalog — custom club categories are separate records. */
export const FINANCE_EXPENSE_CATEGORIES: FinanceExpenseCategoryDef[] = [
  { code: 'rent', label: 'Аренда', bucket: 'club_cost' },
  { code: 'building_ops', label: 'Эксплуатация здания', bucket: 'club_cost' },
  { code: 'fszn', label: 'ФСЗН', bucket: 'club_cost' },
  { code: 'belgosstrakh', label: 'Белгосстрах', bucket: 'club_cost' },
  {
    code: 'income_tax_payroll',
    label: 'Подоходный с зарплаты',
    bucket: 'club_cost',
  },
  {
    code: 'benefits_sick',
    label: 'Пособия и больничные',
    bucket: 'club_cost',
    reimbursable: true,
  },
  { code: 'acquiring', label: 'Эквайринг', bucket: 'club_cost' },
  { code: 'bank_fees', label: 'Банковские комиссии', bucket: 'club_cost' },
  { code: 'accounting', label: 'Бухгалтерия', bucket: 'club_cost' },
  { code: 'telecom', label: 'Связь', bucket: 'club_cost' },
  { code: 'marketing', label: 'Реклама и сайт', bucket: 'club_cost' },
  { code: 'software', label: 'ПО и сертификаты', bucket: 'club_cost' },
  { code: 'water', label: 'Вода', bucket: 'club_cost' },
  {
    code: 'goods_supplies',
    label: 'Товары и расходники',
    bucket: 'club_cost',
  },
  { code: 'repair', label: 'Ремонт и обслуживание', bucket: 'club_cost' },
  { code: 'other_opex', label: 'Прочие операционные', bucket: 'club_cost' },
  { code: 'dividends', label: 'Дивиденды', bucket: 'below_result' },
  {
    code: 'dividend_tax',
    label: 'Налог с дивидендов',
    bucket: 'below_result',
  },
  {
    code: 'capex',
    label: 'Оборудование и капремонт',
    bucket: 'below_result',
  },
  {
    code: 'own_transfer',
    label: 'Перевод между своими счетами',
    bucket: 'below_result',
  },
];

export const FINANCE_EXPENSE_CODE_SET = new Set<string>(
  FINANCE_EXPENSE_CATEGORIES.map((c) => c.code),
);

export function financeCategoryByCode(
  code: string,
): FinanceExpenseCategoryDef | undefined {
  return FINANCE_EXPENSE_CATEGORIES.find((c) => c.code === code);
}

export interface FinanceAnalyticsSettings {
  /** USN rate percent (default 6). Estimate per period revenue. */
  usnRatePct: number;
  /** FOT share of revenue — warning threshold. */
  fotShareWarnPct: number;
  /** FOT share of revenue — critical threshold. */
  fotShareCriticalPct: number;
}

export function defaultFinanceAnalyticsSettings(): FinanceAnalyticsSettings {
  return {
    usnRatePct: 6,
    fotShareWarnPct: 45,
    fotShareCriticalPct: 55,
  };
}

export interface FinanceExpenseEntryDto {
  id: string;
  entryDate: string;
  /** System code or null when customCategoryId is set. */
  code: FinanceExpenseCode | null;
  customCategoryId: string | null;
  customCategoryName: string | null;
  label: string;
  bucket: FinanceExpenseBucket;
  reimbursable: boolean;
  amountMinor: number;
  note: string | null;
  isCash: boolean;
  createdById: string;
  createdAt: string;
}

export interface FinanceCustomCategoryDto {
  id: string;
  name: string;
  bucket: FinanceExpenseBucket;
  reimbursable: boolean;
  createdAt: string;
}

export interface FinanceRevenueSegmentRow {
  key: string;
  label: string;
  amountMinor: number;
  share: number;
  compareAmountMinor: number | null;
  deltaPct: number | null;
}

export interface FinanceFotSectionRow {
  id: ClubPayrollSectionId;
  label: string;
  baseSalaryMinor: number;
  motivationMinor: number;
  bonusMinor: number;
  fineMinor: number;
  totalEarnedMinor: number;
  shareOfFot: number;
}

export interface FinanceFotTrackRow {
  track: StaffPayTrack;
  label: string;
  totalEarnedMinor: number;
  shareOfFot: number;
}

export interface FinanceExpenseAggRow {
  /** System code or `custom:<id>`. */
  key: string;
  label: string;
  bucket: FinanceExpenseBucket;
  reimbursable: boolean;
  amountMinor: number;
  compareAmountMinor: number | null;
  deltaPct: number | null;
  entryCount: number;
}

export type FinanceDirectionKey =
  | 'pt'
  | 'reformers'
  | 'spa'
  | 'gym'
  | 'shop'
  | 'corporate';

export interface FinanceDirectionRow {
  key: FinanceDirectionKey;
  label: string;
  revenueMinor: number;
  costMinor: number | null;
  resultMinor: number | null;
  /** Shop has revenue only — no COGS. */
  costUnavailable?: boolean;
  hint?: string;
}

export interface FinanceWaterfall {
  revenueMinor: number;
  fotMinor: number;
  afterFotMinor: number;
  clubExpensesMinor: number;
  reimbursableMinor: number;
  usnMinor: number;
  usnEstimate: boolean;
  resultMinor: number;
  belowResultMinor: number;
}

export interface FinanceAnalyticsReport {
  from: string;
  to: string;
  compareFrom: string;
  compareTo: string;
  compareMode: AnalyticsCompareMode;
  currency: string;
  settings: FinanceAnalyticsSettings;
  /** Defaults used until club saves settings. */
  settingsAreDefault: boolean;
  includePay: boolean;
  revenue: AnalyticMetric;
  refunds: AnalyticMetric;
  debtOutstanding: AnalyticMetric;
  byPayment: {
    cashMinor: number;
    cardMinor: number;
    cashlessMinor: number;
    personalAccountMinor: number;
    corpoMinor: number;
    otherMinor: number;
  };
  bySegment: FinanceRevenueSegmentRow[];
  segmentGapMinor: number;
  fot: AnalyticMetric | null;
  fotShareOfRevenuePct: AnalyticMetric | null;
  fotPaidMinor: AnalyticMetric | null;
  fotSections: FinanceFotSectionRow[];
  fotTracks: FinanceFotTrackRow[];
  fotComposition: {
    baseSalaryMinor: number;
    motivationMinor: number;
    bonusMinor: number;
    fineMinor: number;
  } | null;
  expensesClub: FinanceExpenseAggRow[];
  expensesBelow: FinanceExpenseAggRow[];
  expenseEntries: FinanceExpenseEntryDto[];
  customCategories: FinanceCustomCategoryDto[];
  directions: FinanceDirectionRow[];
  waterfall: FinanceWaterfall;
  compareWaterfall: FinanceWaterfall | null;
  insights: AnalyticInsight[];
}

export interface CreateFinanceExpenseDto {
  entryDate: string;
  amountMinor: number;
  code?: FinanceExpenseCode;
  customCategoryId?: string;
  note?: string;
  isCash?: boolean;
}

export interface UpdateFinanceExpenseDto {
  entryDate?: string;
  amountMinor?: number;
  code?: FinanceExpenseCode | null;
  customCategoryId?: string | null;
  note?: string | null;
  isCash?: boolean;
}

export interface CreateFinanceCustomCategoryDto {
  name: string;
  bucket?: FinanceExpenseBucket;
  reimbursable?: boolean;
}

export interface UpdateFinanceAnalyticsSettingsDto {
  usnRatePct?: number;
  fotShareWarnPct?: number;
  fotShareCriticalPct?: number;
}

export const FINANCE_TRACK_LABEL: Record<StaffPayTrack, string> = {
  ADMIN: 'Админы',
  MANAGER: 'Управление',
  GROUP_TRAINER: 'Групповые',
  SPA: 'SPA',
  TECH: 'Техперсонал',
  PT: 'ПТ',
  CLUB: 'Тренеры клуб',
  REFORMER: 'Реформеры',
};
