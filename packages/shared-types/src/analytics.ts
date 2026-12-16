/** Club + staff analytics reports for /super-admin/analytics. */

/**
 * Zero-price Allsports partner SKUs from 1C (partner pays monthly → corpo).
 * Matches bioimpedance, reformer, and «олл спортс Allsports» pack / group.
 */
export function isAllsportsPartnerProductName(
  productName: string | null | undefined,
): boolean {
  const s = (productName ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return false;
  const hasAllsports = /allsports|all\s*sports/.test(s);
  const hasOllSport = /олл\s*спорт|ол\s*спорт/.test(s);
  const hasBio = /биоимпеданс|bio.?imped|биоимп/.test(s);
  if (hasBio && (hasAllsports || hasOllSport)) return true;
  if (!hasAllsports && !hasOllSport) return false;
  if (/реформер|reformer/.test(s)) return true;
  // Pack / group: both «олл спортс» and Allsports (incl. typo «гупповое»).
  if (hasOllSport && hasAllsports) return true;
  return false;
}

export type AnalyticsCompareMode = 'prev' | 'yoy' | 'custom';

export type AnalyticsDepartment =
  | 'ALL'
  | 'ADMIN'
  | 'GROUP_TRAINER'
  | 'PT_TRAINER'
  | 'SPECIALIST'
  | 'TECH'
  | 'MANAGER';

export type KpiFlagSeverity = 'problem' | 'achievement' | 'info';

export interface KpiFlag {
  id: string;
  severity: KpiFlagSeverity;
  label: string;
  reason: string;
}

/** Metric with optional comparison and sparkline points. */
export interface AnalyticMetric {
  value: number;
  compareValue?: number | null;
  deltaPct?: number | null;
  /** Chronological sparkline values (oldest → newest). */
  trend?: number[];
  unit?: 'count' | 'money' | 'percent' | 'hours';
  hint?: string;
  /** When true, UI shows «н/д» instead of the numeric value. */
  unavailable?: boolean;
}

export interface AnalyticInsight {
  severity: 'critical' | 'warning' | 'info' | 'success';
  title: string;
  body: string;
  action?: string;
}

export interface ClubAnalyticsMoney {
  revenue: AnalyticMetric;
  byPayment: {
    cashMinor: number;
    cardMinor: number;
    cashlessMinor: number;
    personalAccountMinor: number;
    corpoMinor: number;
    otherMinor: number;
  };
  bySegment: Array<{
    key: string;
    label: string;
    amountMinor: number;
    share: number;
    /** Same segment sum for compare window (prev / yoy). */
    compareAmountMinor?: number | null;
    deltaPct?: number | null;
  }>;
  /** Sum of bySegment amounts (before refunds). */
  segmentSumMinor: number;
  /** money-in − segmentSum; non-zero means classification gap. */
  segmentGapMinor: number;
  avgCheck: AnalyticMetric;
  refunds: AnalyticMetric;
  debtOutstanding: AnalyticMetric;
  /** Snapshot open debt split (not period-bound). */
  debtBreakdown: {
    clientsMinor: number;
    staffMinor: number;
    /** Per-segment open debt for clients (always-show keys + optional unclassified). */
    clientsBySegment: Array<{
      key: string;
      label: string;
      amountMinor: number;
    }>;
    /** Per-segment open debt for staff. */
    staffBySegment: Array<{
      key: string;
      label: string;
      amountMinor: number;
    }>;
  };
  /**
   * Open installment schedules from 1C Analytics `scope=installments`.
   * Snapshot (not period-bound). Null when Analytics is unavailable.
   */
  installments: {
    /** Unpaid plan amount with planDate in the current calendar month (Minsk). */
    dueThisMonthMinor: number;
    /** Sum of open installment sale totals (full schedule). */
    soldTotalMinor: number;
    /** Unpaid plan amount with planDate before today (Minsk). */
    overdueMinor: number;
  } | null;
}

/** Money filters applied to club / staff / nomenclature reports. */
export interface AnalyticsAppliedFilters {
  segment: string | null;
  employee: string | null;
  performer: string | null;
  product: string | null;
  payment: string | null;
  q: string | null;
  active: boolean;
}

export interface AnalyticsDataCoverage {
  revenueSince: string | null;
  visitsSince: string | null;
  visitsUntil: string | null;
  revenueSyncedAt: string | null;
  visitsSyncedAt: string | null;
  membersSource: 'summary' | 'snapshots' | 'none';
  membersPartial: boolean;
  compareCovered: boolean;
  compareHint?: string;
}

export interface NomenclatureProductRow {
  productExternalId: string | null;
  productName: string;
  segment: string;
  segmentLabel: string;
  amountMinor: number;
  shareOfSegment: number;
  lines: number;
  docs: number;
  avgCheckMinor: number;
  deltaPct: number | null;
  topSellers: Array<{
    employeeExternalId: string | null;
    employeeName: string;
    amountMinor: number;
  }>;
}

export interface NomenclatureSegmentBlock {
  key: string;
  label: string;
  amountMinor: number;
  share: number;
  products: NomenclatureProductRow[];
  /** Shop-only: rows beyond top-N rolled up. */
  shopRemainder?: {
    productCount: number;
    amountMinor: number;
    shareOfSegment: number;
  } | null;
  shopTopShareOfSegment?: number | null;
}

export interface NomenclatureAnalyticsReport {
  from: string;
  to: string;
  compareFrom: string;
  compareTo: string;
  compareMode: AnalyticsCompareMode;
  currency: string;
  dataSince: string | null;
  appliedFilters: AnalyticsAppliedFilters;
  coverage: AnalyticsDataCoverage;
  segments: NomenclatureSegmentBlock[];
  revenueMinor: number;
}

export interface ClubAnalyticsMembers {
  active: AnalyticMetric;
  /**
   * Legacy field name kept for API stability.
   * Meaning: first paid membership sale in period (or after >400-day gap).
   * UI label: «Первый абонемент».
   */
  newClients: AnalyticMetric;
  renewals: AnalyticMetric;
  renewalRate: AnalyticMetric;
  churn: AnalyticMetric;
  frozen: AnalyticMetric;
  expiring7: AnalyticMetric;
  expiring30: AnalyticMetric;
}

/** Cohort from 1C Contragent registration date (not first membership sale). */
export interface ClubAnalyticsNewClientsCohort {
  available: boolean;
  /** Hint when cache empty / endpoint not published. */
  unavailableHint?: string | null;
  registered: AnalyticMetric;
  /** Among matured (≥30d): any paid sale after registration. */
  purchaseConversionPct: AnalyticMetric;
  /** Among matured (≥30d): paid membership after registration. */
  membershipConversionPct: AnalyticMetric;
  /** Among matured ≥30: still in club at day 30 (visit in last 30d or active membership). */
  retained30Pct: AnalyticMetric;
  /** Among matured ≥90: still in club at day 90. */
  retained90Pct: AnalyticMetric;
  medianDaysToVisit: AnalyticMetric;
  medianDaysToPurchase: AnalyticMetric;
  immature30: number;
  immature90: number;
  matured30: number;
  matured90: number;
  /** Cards in cohort with empty structural unit. */
  withoutUnit: number;
  funnel: {
    registered: number;
    visited: number;
    purchasedAny: number;
    purchasedMembership: number;
    /** Among purchasedAny: first/partner touch was Allsports zero sale. */
    purchasedAllsports: number;
    /** Second visit ≤30d after first — among matured ≥30. */
    returned30: number;
    retained30: number;
    retained90: number;
  };
  daysToPurchaseBuckets: Array<{ key: string; label: string; count: number }>;
  firstPurchaseBySegment: Array<{
    segment: string;
    label: string;
    count: number;
  }>;
  bySource: Array<{
    key: string;
    label: string;
    registered: number;
    purchasedAny: number;
    purchasedMembership: number;
  }>;
  byAuthor: Array<{
    key: string;
    label: string;
    registered: number;
    purchasedAny: number;
    purchasedMembership: number;
  }>;
  /**
   * Allsports partner channel for the selected period (by zero SKU sale date).
   * Not sourced from 1C «Источник» — nomenclature only.
   */
  allsportsChannel: {
    totalClients: number;
    newClients: number;
    withHallVisit: number;
  };
  callbackList: Array<{
    clientExternalId: string;
    name: string | null;
    phone: string | null;
    registeredAt: string;
    firstVisitAt: string | null;
    firstPaidAt: string | null;
    duplicatePhone: boolean;
    reasons: Array<'no_purchase' | 'no_visit'>;
  }>;
  callbackTotal: number;
  /** Full-list reason tallies (not capped by callbackList length). */
  callbackReasonCounts: {
    noVisit: number;
    noPurchase: number;
    both: number;
  };
}

export interface ClubAnalyticsVisits {
  total: AnalyticMetric;
  uniqueClients: AnalyticMetric;
  avgPerActiveMembership: AnalyticMetric;
  sleeping: AnalyticMetric;
  /** [weekday 0=Mon..6=Sun][hour 0..23] visit counts */
  heatmap: number[][];
  /** Inclusive hour range shown in UI (club working hours or hours with visits). */
  heatmapHours: { from: number; to: number };
  /** Weekday indices 0=Mon..6=Sun that have at least one open day in club hours. */
  heatmapDays: number[];
}

export interface ClubAnalyticsServices {
  group: {
    sessions: AnalyticMetric;
    avgFillPct: AnalyticMetric;
    topDirections: Array<{ title: string; sessions: number; avgAttended: number; fillPct: number }>;
    bottomDirections: Array<{ title: string; sessions: number; avgAttended: number; fillPct: number }>;
  };
  pt: {
    completed: AnalyticMetric;
    giftSharePct: AnalyticMetric;
  };
  spa: {
    completed: AnalyticMetric;
    /** Membership / VIP write-offs only. */
    quota: number;
    /** One-shot sales + massage blocks. */
    paid: number;
    /** Allsports БИОИМПЕДАНС only. */
    allsports: number;
    /** Could not classify payment source. */
    unknown: number;
  };
  /** Group program fill / attendance rollup for club tab. */
  groupOps?: {
    sessionsConducted: number;
    cancelledSessions: number;
    bookedTotal: number;
    attendedTotal: number;
    avgFillPct: number | null;
    attendancePct: number | null;
    noShowPct: number | null;
    cancelRatePct: number | null;
    fillUnavailable: boolean;
  };
}

export interface ClubAnalyticsPayrollFot {
  fotMinor: AnalyticMetric;
  fotShareOfRevenuePct: AnalyticMetric;
  revenuePerStaffMinor: AnalyticMetric;
}

export interface ClubAnalyticsReport {
  from: string;
  to: string;
  compareFrom: string;
  compareTo: string;
  compareMode: AnalyticsCompareMode;
  currency: string;
  /** Earliest sale/revenue cache date — renewals/new clients limited by this. */
  dataSince: string | null;
  appliedFilters?: AnalyticsAppliedFilters;
  coverage?: AnalyticsDataCoverage;
  money: ClubAnalyticsMoney;
  members: ClubAnalyticsMembers;
  /** Registration-date cohort + conversion (null when types older than server). */
  newClientsCohort?: ClubAnalyticsNewClientsCohort;
  visits: ClubAnalyticsVisits;
  services: ClubAnalyticsServices;
  /** Present only when includePay=true and viewer may see payroll. */
  fot?: ClubAnalyticsPayrollFot | null;
  insights: AnalyticInsight[];
  /** @deprecated Prefer trainerRankingsPt + trainerRankingsGroup. */
  trainerRankings: Array<{
    trainerId: string;
    name: string;
    score: number;
    /** Completed PT sessions (legacy name). */
    completedPt: number;
    paidPt: number;
    debtPt: number;
    activeClients: number;
    amountMinor: number;
  }>;
  /** Top PT trainers for the period. */
  trainerRankingsPt: Array<{
    trainerId: string;
    name: string;
    score: number;
    completed: number;
    paid: number;
    debt: number;
    gift: number;
    activeClients: number;
    amountMinor: number;
    giftToPaidPct?: number | null;
    ladderPercent?: number | null;
    ladderRemaining?: number | null;
    reformerPersonal?: number;
  }>;
  /** Top group-program trainers for the period. */
  trainerRankingsGroup: Array<{
    trainerId: string;
    name: string;
    score: number;
    sessions: number;
    bookedTotal: number;
    arrivedTotal: number;
    /** Mean attended/capacity × 100 for sessions with capacity > 0. */
    avgFillPct: number | null;
    cancelRatePct: number | null;
    activeClients: number;
    reformerGroup?: number;
  }>;
  /** Club-wide group programs ranked by fill (top + bottom). */
  groupPrograms?: Array<{
    title: string;
    sessions: number;
    cancelledSessions: number;
    bookedTotal: number;
    attendedTotal: number;
    uniqueClients: number;
    fillPct: number | null;
    cancelRatePct: number | null;
  }>;
  integrationHealth?: {
    provider: string;
    clubExternalId: string | null;
    ok: boolean;
  };
}

export interface StaffPayColumns {
  totalEarnedMinor: number;
  advancePaidMinor: number;
  settlementPaidMinor: number;
  periodPaidTotalMinor: number;
  toPayMinor: number;
  baseSalaryMinor: number;
  motivationMinor: number;
  bonusMinor: number;
  fineMinor: number;
}

export interface AdminStaffKpi {
  kind: 'ADMIN';
  salesBySegment: {
    membershipMinor: number;
    spaMinor: number;
    shopMinor: number;
    corporateMinor: number;
    totalMinor: number;
  };
  salesPerHourMinor: number | null;
  tasksAssigned: number;
  tasksDone: number;
  tasksDonePct: number;
  tasksOverdue: number;
  medianCloseHours: number | null;
  renewalFunnel: Record<string, number>;
  bookingApprovalsGroup: number;
  bookingApprovalsSession: number;
  attendanceMarks: number;
  remarksOpened: number;
  remarksClosed: number;
  approvalSharePct: number | null;
  avgApprovalLagHours: number | null;
}

export interface GroupTrainerProgramKpi {
  title: string;
  sessionsConducted: number;
  cancelledSessions: number;
  bookedTotal: number;
  attendedTotal: number;
  /** Distinct ATTENDED clients on this program in the period. */
  uniqueClients: number;
  cancelRatePct: number | null;
  /** Mean attended/capacity × 100 when capacity known. */
  fillPct: number | null;
}

export interface GroupTrainerStaffKpi {
  kind: 'GROUP_TRAINER';
  sessionsConducted: number;
  /** Sum of bookedCount on completed sessions (1C «Записано»). */
  bookedTotal: number;
  /** Sum of attendedCount on completed sessions (confirmed arrivals). */
  attendedTotal: number;
  /** Distinct ATTENDED clients across completed group sessions in the period. */
  uniqueClients: number;
  avgAttendees: number;
  avgFillPct: number | null;
  /** attended / booked × 100 when booked > 0. */
  attendancePct?: number | null;
  cancelRatePct: number | null;
  noShowPct: number | null;
  cancelledSessions: number;
  /** Sessions per worked hour when hours known. */
  sessionsPerHour?: number | null;
  topDirections: Array<{ title: string; count: number }>;
  /** Per-program breakdown for expandable staff row. */
  programs: GroupTrainerProgramKpi[];
  /** ATTENDED members from unlimited/guest/trial memberships (Абон.). */
  abonVisits: number;
  /** ATTENDED members from visit cards / one-offs / partners (КП). */
  kpVisits: number;
  /** Share of abonVisits among attended; null when no attended members. */
  abonPct: number | null;
  /** Always 100 − abonPct when set. */
  kpPct: number | null;
}

/** Per-client PT breakdown under a trainer row (expand). */
export interface PtTrainerClientKpi {
  clientKey: string;
  name: string;
  /** Completed PT units in the period (sessions + one-shot sales). */
  sessions: number;
  paid: number;
  gift: number;
  debt: number;
  /** Sum of PT sale lines for this client in the period (minor). */
  salesMinor: number;
}

export interface PtTrainerStaffKpi {
  kind: 'PT_TRAINER';
  sessionsConducted: number;
  paidSessions: number;
  giftSessions: number;
  giftSharePct?: number | null;
  /** Distinct clients with ≥1 PT in the selected period (sessions + one-shot sales). */
  uniqueClients: number;
  newClients: number;
  /** New clients with ≥1 paid PT within 30d of first session (incl. first if paid). */
  conversionPct: number | null;
  /** Cohort: first PT 60–150d ago; share with PT in days 60–90 after first. */
  retention90Pct: number | null;
  retentionCohortFrom: string | null;
  retentionCohortTo: string | null;
  activeClients30d: number;
  ptSalesMinor: number;
  /** Sales per completed session. */
  salesPerSessionMinor?: number | null;
  /** @deprecated Not shown — kept optional for older clients. */
  sessionsPerHour?: number | null;
  /**
   * Gift clients in period who later had PAID/QUOTA PT or a training sale
   * (not the 30d new-client conversionPct).
   */
  giftToPaid?: {
    giftedClients: number;
    convertedClients: number;
    pct: number | null;
  };
  /** PT % ladder from payroll-trusted volume in the calendar month of `to`. */
  ladder?: {
    volumeCount: number;
    percent: number;
    remaining: number | null;
    isTop: boolean;
  };
  /** Completed group sessions in reformer hall. */
  reformerGroupSessions?: number;
  /** Completed personal reformer PT (title match). */
  reformerPersonalSessions?: number;
  /** Clients of this trainer in the period (sorted by sessions desc). */
  clients?: PtTrainerClientKpi[];
}

export interface SpaStaffKpi {
  kind: 'SPECIALIST';
  servicesTotal: number;
  quotaCount: number;
  paidCount: number;
  allsportsCount: number;
  unknownPayCount: number;
  newClients: number;
  /** New clients who returned within 60d. */
  repeatPct: number | null;
  /** Massage/SPA ClubRevenue paidAmount for performer in the period (minor). */
  paidRevenueMinor: number;
  /** Revenue per paid+block service (excludes Allsports zeros). */
  revenuePerPaidServiceMinor?: number | null;
  /** Completed services / published availability hours. */
  utilizationPct?: number | null;
  /** ATTENDED SPA members with VIP / «Все включено» payment basis (Абон.). */
  abonVisits: number;
  /** ATTENDED SPA members not on VIP (КП). */
  kpVisits: number;
  abonPct: number | null;
  kpPct: number | null;
  /** Top services by count for this specialist. */
  topServices?: Array<{ title: string; count: number; amountMinor: number }>;
}

export interface TechStaffKpi {
  kind: 'TECH';
  shifts: number;
  overtimeMinutes: number;
}

export interface ManagerStaffKpi {
  kind: 'MANAGER';
  corporateSalesMinor: number;
  motivationSalesMinor: number;
}

export type StaffDepartmentKpi =
  | AdminStaffKpi
  | GroupTrainerStaffKpi
  | PtTrainerStaffKpi
  | SpaStaffKpi
  | TechStaffKpi
  | ManagerStaffKpi;

export interface StaffKpiRow {
  userId: string;
  name: string;
  /** 1C employee UUID or code for sales / booking-control drill-down. */
  employeeExternalId?: string | null;
  department: Exclude<AnalyticsDepartment, 'ALL'>;
  roles: string[];
  hours: number;
  openRemarks: number;
  openExceptions: number;
  flags: KpiFlag[];
  kpi: StaffDepartmentKpi;
  pay?: StaffPayColumns | null;
}

export interface ManagerEfficiencyIndicator {
  id: string;
  label: string;
  /** green | yellow | red */
  status: 'green' | 'yellow' | 'red';
  value: number | string;
  compareValue?: number | string | null;
  hint?: string;
}

export interface ManagerEfficiencyBlock {
  indicators: ManagerEfficiencyIndicator[];
  openBookingControl: number;
  oldestPendingApprovalHours: number | null;
  adminTasksDonePct: number | null;
  openRemarks: number;
  payrollExceptions: number;
}

export interface StaffAnalyticsReport {
  from: string;
  to: string;
  compareFrom?: string;
  compareTo?: string;
  compareMode?: AnalyticsCompareMode;
  currency: string;
  includePay: boolean;
  department: AnalyticsDepartment;
  appliedFilters?: AnalyticsAppliedFilters;
  coverage?: AnalyticsDataCoverage;
  rows: StaffKpiRow[];
  problemCount: number;
  achievementCount: number;
  /** Club-level indicators (SUPER_ADMIN + MANAGER; no foreign pay). */
  managerEfficiency?: ManagerEfficiencyBlock | null;
  /** Club-wide program table for GROUP_TRAINER view. */
  groupProgramsClub?: GroupTrainerProgramKpi[];
  departmentSummary?: {
    group?: {
      sessionsConducted: number;
      avgFillPct: number | null;
      attendancePct: number | null;
      cancelRatePct: number | null;
    };
    pt?: {
      sessionsConducted: number;
      giftSharePct: number | null;
      /** Sum of gift PT across trainers in the filter. */
      giftSessions?: number;
      conversionPct: number | null;
      uniqueClients: number;
    };
    spa?: {
      servicesTotal: number;
      quotaCount: number;
      paidCount: number;
      allsportsCount: number;
      unknownPayCount: number;
      repeatPct: number | null;
    };
  };
  totals: {
    staffCount: number;
    hours: number;
    totalEarnedMinor?: number;
    toPayMinor?: number;
  };
}

/** Topic keys aligned with admin task-topic display filters. */
export type AdminTaskWorkTopic =
  | 'staff_debt'
  | 'client_debt'
  | 'membership'
  | 'installment'
  | 'manager'
  | 'birthday'
  | 'confirmation'
  | 'pt_sale_check'
  | 'other';

export interface AdminTaskWorkQueueAge {
  d0_1: number;
  d2_3: number;
  d4_7: number;
  d8plus: number;
}

/** Snapshot of open queue — independent of selected period. */
export interface AdminTaskWorkSnapshot {
  open: number;
  overdue: number;
  unassigned: number;
  age: AdminTaskWorkQueueAge;
}

export interface AdminTaskWorkFlowMetrics {
  created: AnalyticMetric;
  closed: AnalyticMetric;
  onTimePct: AnalyticMetric;
  medianCloseHours: AnalyticMetric;
}

export interface AdminTaskWorkTopicRow {
  topic: AdminTaskWorkTopic;
  label: string;
  created: number;
  closed: number;
  open: number;
  overdue: number;
  onTimePct: number | null;
}

export interface AdminTaskWorkPersonTask {
  id: string;
  title: string;
  topic: AdminTaskWorkTopic;
  status: 'OPEN' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
  dueAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  overdue: boolean;
}

export interface AdminTaskWorkPersonRow {
  userId: string;
  name: string;
  /** Open + in progress assigned now. */
  openNow: number;
  overdueNow: number;
  closed: number;
  onTimePct: number | null;
  medianCloseHours: number | null;
  /** Median hours from create → first claim / IN_PROGRESS. */
  medianClaimHours: number | null;
  renewalRenewed: number;
  renewalLost: number;
  /** Closed tasks later returned for rework in period. */
  reworkCount: number;
  /** reworkCount / closed when closed > 0. */
  reworkPct: number | null;
  cancelled: number;
  /** 0–100 when closed >= 5; otherwise null («мало данных»). */
  rating: number | null;
  rank: number | null;
  openTasks: AdminTaskWorkPersonTask[];
  closedTasks: AdminTaskWorkPersonTask[];
}

/** Unassigned open queue — shown as «Очередь», excluded from rating. */
export interface AdminTaskWorkUnassignedRow {
  openNow: number;
  overdueNow: number;
  tasks: AdminTaskWorkPersonTask[];
}

/** Person × topic efficiency cell. */
export interface AdminTaskWorkMatrixCell {
  userId: string;
  topic: AdminTaskWorkTopic;
  closed: number;
  onTimePct: number | null;
  medianCloseHours: number | null;
  reworkPct: number | null;
}

export interface AdminTaskWorkReport {
  from: string;
  to: string;
  snapshot: AdminTaskWorkSnapshot;
  flow: AdminTaskWorkFlowMetrics;
  byTopic: AdminTaskWorkTopicRow[];
  byPerson: AdminTaskWorkPersonRow[];
  /** Person × topic matrix for manager control. */
  matrix: AdminTaskWorkMatrixCell[];
  unassigned: AdminTaskWorkUnassignedRow;
  /** Shown in UI so rating is transparent. */
  ratingFormula: string;
}

// ── Membership efficiency (абонементы) ──────────────────────────────────────

export type MembershipEfficiencyBasis = 'ended' | 'active';
export type MembershipEfficiencyView = 'retail' | 'cost';
export type MembershipUtilizationSegment =
  | 'max'
  | 'normal'
  | 'under'
  | 'sleeping';

/** How trainer pay for a GP visit is attributed to a membership. */
export type MembershipGpCostMethod = 'share' | 'marginal';

export type MembershipScenarioKey =
  | 'fact'
  | 'norm'
  | 'full'
  | 'withFixedOverhead';

export type MembershipCostSource = 'payroll' | 'catalog' | 'manual' | 'derived';

/** One membership product family (VIP, Единый, …) — legacy grouping. */
export interface MembershipFamilyConfig {
  id: string;
  label: string;
  /** Case-insensitive substrings matched against productName / paymentBasis. */
  namePatterns: string[];
  /** Fallback term in months when not parsed from title. */
  defaultMonths: number;
  includesGp: boolean;
  includesGym: boolean;
  /** Massage visits included per month of term. */
  massageQuotaPerMonth: number;
  /** Solarium minutes included per month of term. */
  solariumMinutesPerMonth: number;
  /** Personal account credit per month (major currency, e.g. 16 BYN). */
  personalAccountPerMonthMajor: number;
}

/**
 * Per-SKU composition card (1C nomenclature → FitGO profile).
 * Quotas are for the full term unless noted as per-month.
 */
export interface MembershipProductProfileDto {
  id: string;
  clubId: string;
  productExternalId: string;
  name: string;
  /** Soft group for rollup (VIP, Единый, …). */
  groupLabel: string | null;
  termMonths: number;
  accessGp: boolean;
  accessGym: boolean;
  /** null = unlimited GP visits. */
  gpVisitsLimit: number | null;
  ptIncluded: number;
  massageIncluded: number;
  bodyCompositionIncluded: number;
  solariumMinutes: number;
  personalAccountCreditMinor: number;
  /** Override catalog retail; null = use CatalogProduct.priceMinor. */
  retailPriceOverrideMinor: number | null;
  excluded: boolean;
  /** Field names filled automatically from 1C / snapshots. */
  autoFilledFields: string[];
  updatedAt?: string;
  updatedBy?: string | null;
}

export interface MembershipEconomicsSettings {
  families: MembershipFamilyConfig[];
  /** Retail price of one massage (minor). Null = derive from sales. */
  massageRetailMinor: number | null;
  /** Retail price per solarium minute (minor). */
  solariumMinuteRetailMinor: number | null;
  /** Club cost of one massage (minor). Null = SPA motivation rate. */
  massageCostMinor: number | null;
  /** Club cost of body composition analysis (minor). Null = spaQuotaRates. */
  bodyCompositionCostMinor: number | null;
  /** Club cost of one complimentary PT session (minor). Null = payroll. */
  ptGiftCostMinor: number | null;
  /** Club cost per solarium minute (minor). */
  solariumMinuteCostMinor: number | null;
  /** Fraction of PA spend that is club COGS (0–1). */
  personalAccountCogsShare: number;
  /** Variable overhead per visit (minor) — towels, water, cleaning. */
  overheadPerVisitMinor: number;
  /** Alias kept for gym-only variable cost; defaults to overheadPerVisitMinor. */
  gymVisitVariableCostMinor: number;
  /** Fixed overhead per active member per month (minor). */
  fixedOverheadPerMemberMonthMinor: number;
  /**
   * Override admin+manager % of membership sales (0–100).
   * Null = average from active payroll profiles.
   */
  salesCommissionPctOverride: number | null;
  /** Acquiring / payment processing % of paid (0–100). */
  acquiringPct: number;
  /** Tax / VAT-like % of paid (0–100). */
  taxPct: number;
  /** GP visit cost attribution method. */
  gpCostMethod: MembershipGpCostMethod;
  /** Target GP visits per week for utilization index. */
  normVisitsPerWeek: number;
  /** Utilization segment boundaries on index (visits/week ÷ norm). */
  segmentThresholds: {
    max: number;
    normal: number;
    under: number;
  };
  /** Days without visit → sleeping. */
  sleepingDays: number;
}

/** Read-only payroll hints returned with settings / report for UI tips. */
export interface MembershipPayrollHints {
  avgAdminMembershipSalesPct: number | null;
  avgManagerMembershipSalesPct: number | null;
  combinedSalesCommissionPct: number | null;
  spaMassageRateMinor: number | null;
  spaBodyCompositionRateMinor: number | null;
  ptGiftRateMinor: number | null;
  source: MembershipCostSource;
}

export interface MembershipDataQuality {
  /** Share of ATTENDED GROUP visits with packageDocId (0–1). */
  packageDocCoverage: number;
  /**
   * Share of sale-instances with at least one linked visit (0–1).
   * Legacy field name kept for clients; value = visitLinkCoverage.
   */
  saleMatchCoverage: number;
  /** Share of sale-instances with at least one linked visit (0–1). */
  visitLinkCoverage: number;
  /** Share of VIP-like instances with PA credit found (0–1). */
  personalAccountCoverage: number;
  /** Share of sales linked to a discount row (0–1). */
  discountMatchCoverage: number;
  /** Share of GP visits with actual payroll earn (not estimated) (0–1). */
  gpTrainerRateCoverage: number;
  /** Fields / profiles still needing manual composition. */
  profilesNeedingReview: number;
  warning: string | null;
}

export interface MembershipPriceAllocation {
  paidMinor: number;
  personalAccountAllocatedMinor: number;
  massageAllocatedMinor: number;
  solariumAllocatedMinor: number;
  accessMinor: number;
  accessGpMinor: number;
  accessGymMinor: number;
}

export interface MembershipUsageFacts {
  gpVisits: number;
  gymVisits: number;
  ptUsed: number;
  massageUsed: number;
  bodyCompositionUsed: number;
  solariumMinutesUsed: number;
  /** PA spent (positive minor). */
  personalAccountSpentMinor: number;
  /** PA burned / expired (positive minor). */
  personalAccountBurnedMinor: number;
  massageQuota: number;
  ptQuota: number;
  bodyCompositionQuota: number;
  solariumMinutesQuota: number;
  personalAccountCreditedMinor: number;
}

export interface MembershipCostBreakdown {
  salesCommissionMinor: number;
  acquiringMinor: number;
  taxMinor: number;
  trainerMinor: number;
  ptMinor: number;
  massageMinor: number;
  bodyCompositionMinor: number;
  solariumMinor: number;
  personalAccountCogsMinor: number;
  overheadMinor: number;
  fixedOverheadMinor: number;
  totalMinor: number;
  /** Variable costs only (excludes fixed overhead). */
  variableTotalMinor: number;
}

export interface MembershipScenarioResult {
  key: MembershipScenarioKey;
  label: string;
  cost: MembershipCostBreakdown;
  marginMinor: number;
  marginPct: number | null;
  breakevenPriceMinor: number | null;
  maxDiscountPctFromRetail: number | null;
  /** Max GP visits/month before membership becomes loss-making. */
  maxGpVisitsPerMonth: number | null;
}

export interface MembershipFamilyRow {
  familyId: string;
  label: string;
  count: number;
  avgPaidMinor: number;
  avgRetailMinor: number | null;
  avgDiscountPct: number | null;
  soldWithDiscountShare: number | null;
  avgMonths: number;
  avgGpPerMonth: number;
  avgGymPerMonth: number;
  avgGpCostPerVisitMinor: number | null;
  avgTrainerPerVisitMinor: number | null;
  avgMarginPerVisitMinor: number | null;
  marginPct: number | null;
  massageUsePct: number | null;
  ptUsePct: number | null;
  solariumUsePct: number | null;
  personalAccountUsePct: number | null;
  burnedMinor: number;
  burnedPctOfPaid: number | null;
  /** Max GP visits for term before trainer costs wipe variable margin. */
  breakevenVisits: number | null;
  maxGpVisitsPerMonth: number | null;
  breakevenPriceMinor: number | null;
  status: 'green' | 'yellow' | 'red';
}

/** Catalog row: one 1C membership SKU with efficiency metrics. */
export interface MembershipProductCatalogRow {
  productExternalId: string;
  name: string;
  groupLabel: string | null;
  profileId: string | null;
  compositionComplete: boolean;
  autoFilledFields: string[];
  soldCount: number;
  retailPriceMinor: number | null;
  avgPaidMinor: number;
  avgDiscountPct: number | null;
  soldWithDiscountShare: number | null;
  avgMonths: number;
  avgGpPerMonth: number;
  avgGymPerMonth: number;
  ptUsePct: number | null;
  massageUsePct: number | null;
  solariumUsePct: number | null;
  personalAccountUsePct: number | null;
  burnedMinor: number;
  avgTrainerPerVisitMinor: number | null;
  /** Mean trainer accrual per sold membership (all sales, incl. zero GP). */
  avgTrainerCostMinor: number;
  /**
   * Mean trainer GP accrual per membership that had GP visits.
   * Null when no sold memberships with gpVisits > 0.
   */
  avgTrainerCostOnGpMinor: number | null;
  cost: MembershipCostBreakdown;
  marginMinor: number;
  marginPct: number | null;
  scenarios: MembershipScenarioResult[];
  breakevenPriceMinor: number | null;
  maxDiscountPctFromRetail: number | null;
  priceHeadroomPct: number | null;
  breakevenVisits: number | null;
  maxGpVisitsPerMonth: number | null;
  aboveLimitShare: number | null;
  lossOnAboveLimitMinor: number | null;
  status: 'green' | 'yellow' | 'red';
}

export interface MembershipProductsReport {
  from: string;
  to: string;
  basis: MembershipEfficiencyBasis;
  currency: string;
  products: MembershipProductCatalogRow[];
  payrollHints: MembershipPayrollHints;
}

export interface MembershipProductDetail {
  product: MembershipProductCatalogRow;
  profile: MembershipProductProfileDto | null;
  retailPriceMinor: number | null;
  waterfall: MembershipWaterfallStep[];
  servicePromise: MembershipServicePromiseRow[];
  visitDistribution: MembershipVisitBucket[];
  /** Margin by GP visits/month buckets for unlimited products. */
  marginByGpBucket: Array<{
    key: string;
    label: string;
    count: number;
    avgMarginMinor: number;
  }>;
  discounts: MembershipDiscountRow[];
  scenarios: MembershipScenarioResult[];
  gpTrainer: {
    visits: number;
    trainerCostMinor: number;
    avgPerVisitMinor: number | null;
    shareOfPaidPct: number | null;
    estimatedShare: number | null;
    maxGpVisitsPerMonth: number | null;
  };
  currency: string;
}

export interface MembershipDiscountRow {
  discountName: string;
  salesCount: number;
  discountAmountMinor: number;
  avgDiscountPct: number | null;
  avgPaidMinor: number;
  avgRetailMinor: number | null;
  marginMinor: number;
  marginPct: number | null;
  avgGpPerMonth: number | null;
}

export interface MembershipDiscountsReport {
  from: string;
  to: string;
  basis: MembershipEfficiencyBasis;
  currency: string;
  discounts: MembershipDiscountRow[];
  withoutDiscount: {
    salesCount: number;
    avgPaidMinor: number;
    marginPct: number | null;
    avgGpPerMonth: number | null;
  } | null;
}

export interface MembershipVisitBucket {
  key: string;
  label: string;
  count: number;
  /** Inclusive min GP visits/month for this bucket. */
  minPerMonth: number;
  maxPerMonth: number | null;
}

export interface MembershipWaterfallStep {
  key: string;
  label: string;
  /** Signed delta in minor (first step = paid, then negative costs). */
  deltaMinor: number;
  runningMinor: number;
}

export interface MembershipServicePromiseRow {
  key:
    | 'gp'
    | 'gym'
    | 'pt'
    | 'massage'
    | 'bodyComposition'
    | 'solarium'
    | 'personalAccount';
  label: string;
  promisedMinor: number;
  usedMinor: number;
  burnedMinor: number;
  /** Count-based when value is visits/minutes rather than money. */
  promisedQty?: number;
  usedQty?: number;
  burnedQty?: number;
}

export interface MembershipEfficiencyKpis {
  avgPaidMinor: AnalyticMetric;
  revenueMinor: AnalyticMetric;
  soldWithDiscountShare: AnalyticMetric;
  avgDiscountPct: AnalyticMetric;
  marginPct: AnalyticMetric;
  avgGpPerMonth: AnalyticMetric;
  gpCostPerVisitMinor: AnalyticMetric;
  trainerPerVisitMinor: AnalyticMetric;
  marginPerVisitMinor: AnalyticMetric;
  burnedMinor: AnalyticMetric;
  sleepingShare: AnalyticMetric;
}

export interface MembershipEfficiencyReport {
  from: string;
  to: string;
  basis: MembershipEfficiencyBasis;
  view: MembershipEfficiencyView;
  currency: string;
  instanceCount: number;
  kpis: MembershipEfficiencyKpis;
  families: MembershipFamilyRow[];
  /** Top-level product catalog (same period). */
  products: MembershipProductCatalogRow[];
  waterfall: MembershipWaterfallStep[];
  servicePromise: MembershipServicePromiseRow[];
  visitDistribution: MembershipVisitBucket[];
  /** Average max GP visits for term before loss (club). */
  breakevenVisits: number | null;
  insights: AnalyticInsight[];
  dataQuality: MembershipDataQuality;
  settings: MembershipEconomicsSettings;
  payrollHints: MembershipPayrollHints;
  topLossMaking: MembershipProductCatalogRow[];
  topProfitable: MembershipProductCatalogRow[];
}

export interface MembershipClassEfficiencyRow {
  title: string;
  sessions: number;
  avgAttended: number;
  avgFillPct: number | null;
  earnMinor: number;
  economicRevenueMinor: number;
  marginMinor: number;
  marginPerPersonMinor: number | null;
  belowBreakeven: boolean;
  minPeopleForBreakeven: number | null;
}

export interface MembershipTrainerEfficiencyRow {
  trainerId: string;
  name: string;
  sessions: number;
  avgAttended: number;
  avgFillPct: number | null;
  earnMinor: number;
  economicRevenueMinor: number;
  marginMinor: number;
  marginPerPersonMinor: number | null;
  belowBreakevenShare: number | null;
  classes: MembershipClassEfficiencyRow[];
}

export interface MembershipTrainersReport {
  from: string;
  to: string;
  basis: MembershipEfficiencyBasis;
  currency: string;
  trainers: MembershipTrainerEfficiencyRow[];
}

export interface MembershipClientRow {
  clientExternalId: string;
  clientName: string;
  familyId: string;
  familyLabel: string;
  productExternalId: string | null;
  packageDocId: string | null;
  productName: string;
  paidMinor: number;
  retailPriceMinor: number | null;
  discountName: string | null;
  discountAmountMinor: number;
  priceEstimated: boolean;
  startDate: string | null;
  endDate: string | null;
  months: number;
  gpVisits: number;
  gymVisits: number;
  gpPerMonth: number;
  ptUsed: number;
  ptQuota: number;
  segment: MembershipUtilizationSegment;
  massageUsed: number;
  massageQuota: number;
  solariumMinutesUsed: number;
  solariumMinutesQuota: number;
  personalAccountSpentMinor: number;
  personalAccountBurnedMinor: number;
  valueReceivedMinor: number;
  burnedMinor: number;
  gpCostPerVisitMinor: number | null;
  trainerCostMinor: number;
  marginMinor: number;
  lastVisitDate: string | null;
  endsWithin30d: boolean;
}

/** Pure what-if calculator input (shared by API + web). */
export interface MembershipWhatIfInput {
  retailPriceMinor: number;
  paidMinor: number;
  months: number;
  salesCommissionPct: number;
  acquiringPct: number;
  taxPct: number;
  gpVisits: number;
  gymVisits: number;
  avgTrainerPerVisitMinor: number;
  ptUsed: number;
  ptCostMinor: number;
  massageUsed: number;
  massageCostMinor: number;
  bodyCompositionUsed: number;
  bodyCompositionCostMinor: number;
  solariumMinutesUsed: number;
  solariumMinuteCostMinor: number;
  personalAccountSpentMinor: number;
  personalAccountCogsShare: number;
  overheadPerVisitMinor: number;
  fixedOverheadPerMemberMonthMinor: number;
  includeFixedOverhead: boolean;
}

export interface MembershipWhatIfResult {
  cost: MembershipCostBreakdown;
  marginMinor: number;
  marginPct: number | null;
  breakevenPriceMinor: number | null;
  maxDiscountPctFromRetail: number | null;
  maxGpVisitsPerMonth: number | null;
}

export interface MembershipClientsReport {
  from: string;
  to: string;
  basis: MembershipEfficiencyBasis;
  currency: string;
  total: number;
  page: number;
  pageSize: number;
  clients: MembershipClientRow[];
  bySegment: Record<MembershipUtilizationSegment, number>;
}
