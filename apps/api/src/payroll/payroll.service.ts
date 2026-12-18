import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  allPaySlices,
  advanceHalfRange,
  DEFAULT_GROUP_RATE_TIERS,
  DEFAULT_PT_TIERS,
  DEFAULT_REFORMER_RATE_TIERS,
  monthSettlementRange,
  shouldDropPeriodLockOnSettlementReopen,
  payProfileForAdvanceHalf,
  payProfileForCalculation,
  payProfileSummary,
  resolveFixedAdvanceMinor,
  isPayoutOverTolerance,
  PAYOUT_OVERPAY_TOLERANCE_MINOR,
  resolveSettlementCarryInMinor,
  settlementRemainderMinor,
  splitAdvanceWave,
  isAsdGroupSession,
  isComplimentarySessionTitle,
  classifyPtSessionOrigin,
  isMultiVisitPackSale,
  isOneShotSalePaymentBasis,
  isPaidVisitGroupSession,
  isPtAllSportsSession,
  extractPackDateIsoFromBasis,
  isPlaceholderClassEmployeeName,
  isSpaAllSportsBioimpedance,
  isSpaLikeSessionTitle,
  isSpaStaffTimeBlock,
  SPA_BOOKING_EXCLUDE_TIME_BLOCK,
  resolveGroupRoomKey,
  resolveGroupSessionRateMinor,
  resolvePackageUnitPriceMinor,
  resolvePaidVisitGroupEarnMinor,
  resolvePtPercent,
  sliceForTrack,
  TRAINER_GROUP_TRACK,
  trainerPayFlags,
  type TrainerGroupId,
  inferPaymentFromBasis,
  fitgoSessionKey,
  isSessionPayrollEligible,
  onexSessionKey,
  paymentCountsForMoney,
  paymentCountsForVolume,
  saleSessionKey,
  sameSlicePreviousMonth,
  type ClubPayrollReport,
  type ClubPayrollRow,
  type ClubPayrollSectionId,
  type MotivationRateDto,
  type PayrollAdjustmentDto,
  type PayrollCorporateSaleDto,
  type PayrollPeriodSummary,
  type PayrollPaidPayoutsSummary,
  type PayrollCarryBreakdown,
  type PayrollCarryChainLink,
  type PayrollPayoutDto,
  type PayrollPayoutKind,
  type PayrollAdvanceBreakdown,
  type PayrollPayoutPreview,
  type PayrollSelfOverview,
  type PayrollStaffDebt,
  type StaffCompensationDto,
  type StaffDepartment,
  type StaffEmploymentKind,
  type StaffPayProfile,
  type StaffPaySummary,
  type StaffPayTemplateDto,
  type StaffPayTrack,
  type MotivationCategoryBreakdown,
  type StaffPayTrackSlice,
  type StaffSalesBreakdown,
  type WorkUnit,
  bookingControlHasControlWork,
  bookingControlInPayrollCalc,
  isMembershipIncludedSpaTitle,
  worstTrustBand,
} from '@fitgo/shared-types';
import type { TrustBand as SharedTrustBand } from '@fitgo/shared-types';
import {
  isSpaVipMembershipQuota,
  resolveSpaSessionEarnMinor,
} from './spa-membership-quota';
import {
  GroupClassSessionStatus,
  MotivationRateKind,
  MotivationRateType,
  PayrollPayoutKind as PrismaPayoutKind,
  PayrollPayoutStatus,
  PersonalBookingStatus,
  Role,
  StaffEmploymentKind as PrismaEmploymentKind,
} from '@prisma/client';
import type { JwtPayload } from '../auth/jwt.strategy';
import { requireClubId } from '../auth/require-club-id';
import { GroupSessionService } from '../group-session/group-session.service';
import { PrismaService } from '../prisma/prisma.service';
import { ServiceUsageService } from '../service-usage/service-usage.service';
import { StaffRosterService } from '../staff-roster/staff-roster.service';
import { AdminSalesService } from '../admin-sales/admin-sales.service';
import { ClubRevenueService } from '../admin-sales/club-revenue.service';
import { ClassSessionsSyncService } from '../class-sync/class-sessions-sync.service';
import { BookingControlService } from '../booking-control/booking-control.service';
import {
  expandTakenPtDocIds,
  isPtControlEraBooking,
  ptDocIdAliases,
} from '../booking-control/pt-document-match';
import { FeaturesService } from '../features/features.service';
import { FitnessService } from '../fitness/fitness.service';
import { isPersonalPtBooking } from '../trainer/pt-flow.util';
import { normalizePhone } from '../common/phone.util';
import { isCollectibleClientDebt } from '../admin-sales/club-revenue-debt';
import {
  createAnalyticsProvider,
  fetchStaffSalesFromAnalytics,
} from './payroll-sales.helper';
import {
  isLikelyTrainingProductName,
  isReformerPersonalNomenclature,
  loadPayrollSegmentSets,
} from '../admin-sales/admin-sales-segments';
import {
  clubRevenueHasPaidMoney,
  clubRevenueIsDebtWriteOff,
  dropPrePayOnPaymentEpochPtSales,
  loadPackSalesForUnitPrice,
  loadTrainerPtSalesFromRevenue,
  matchPackSaleForUnitPrice,
  mergeTrainerPtSaleRows,
  overlayPtSaleDebtFromRevenue,
  overlayPtSalePaidFromRevenue,
  saleDocumentIdFromPtExternalId,
  trainerPtSaleDocKey,
  type TrainerPtSaleRow,
} from '../admin-sales/trainer-pt-sales-from-revenue';
import { preferredSaleBasisId } from '../admin-sales/payment-basis-products';
import {
  collapseSpaSalesByLine,
  saleAmountMajor,
  saleIsPaid,
  saleLineTotalMajor,
  saleSearchWindow,
  serviceNamesMatch,
  spaAnchoredLineKeys,
  spaRetailLineHasAnchor,
  spaSaleLineKey,
  type SpaSaleCandidate,
} from '../booking-control/spa-document-match';
import {
  buildPacksSameDayMap,
  loadSpaBlockSales,
  resolveSpaBlockUnitPrice,
  resolveSpaCatalogUnitMinor,
  type SpaBlockSaleDoc,
} from './spa-block-unit-price';
import {
  addCalendarDays,
  clubDayIso,
  dateOnly,
  isBeforePayOnPaymentEpoch,
  localMonthStartIso,
  localTodayIso,
  rateChangeHintText,
  utcDateKey,
} from './payroll-dates';
import {
  PAYROLL_DEBT_HINT,
  PAYROLL_EXCLUDED_HINT,
  PAYROLL_PAID_LATER_HINT_PREFIX,
  PAYROLL_SPA_PAID_LATER_HINT_PREFIX,
  dedupeSpaPayrollUnits,
  payrollClientNamesMatch,
  spaUnitCoversVisit,
} from './spa-payroll-debt';
import {
  carryLinesFromLatePayUnits,
  coverLatePayWithPayment,
  latePayEarnSumMinor,
  latePayServiceTitle,
  mergeCarryLines,
  ordinaryPayableForCover,
  parseCarryLines,
  settlePaidCarryOutMinor,
} from './late-pay-carry';

function asPayProfile(raw: unknown): StaffPayProfile | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as StaffPayProfile;
  if (!p.track) return undefined;
  return p;
}

/** Append a payroll trust hint and raise the band (worst wins). */
function pushWorkUnitTrust(
  u: WorkUnit,
  band: SharedTrustBand,
  hint: string,
): void {
  const hints = u.trustHints ? [...u.trustHints] : [];
  if (!hints.includes(hint)) hints.push(hint);
  u.trustHints = hints;
  u.trustBand = worstTrustBand([u.trustBand, band]);
}

/** Mark SPA line as unpaid debt — visible «не в ЗП», not paid. */
function markSpaUnitAsUnpaidDebt(u: WorkUnit): void {
  u.payrollTrusted = false;
  pushWorkUnitTrust(u, 'RED', PAYROLL_DEBT_HINT);
}

/** Default / payment / catalog hints after remark and GROUP gates. */
function finalizeWorkUnitTrust(u: WorkUnit): void {
  if (u.spaBlockPriceSource === 'CATALOG') {
    pushWorkUnitTrust(u, 'AMBER', 'Цена из каталога, сверьте оплату');
  }
  if (u.isComplimentary) {
    if (!u.trustHints?.length) u.trustHints = [];
    return;
  }
  if (u.payrollTrusted) {
    if (!u.trustHints?.length) u.trustHints = ['В расчёте'];
    return;
  }
  if (!u.trustHints?.length) {
    pushWorkUnitTrust(u, 'AMBER', 'Не в расчёте');
  }
}

/** Inclusive calendar months that overlap [from, to] (ISO dates). */
function calendarMonthsOverlapping(
  from: string,
  to: string,
): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  if (!fy || !fm || !ty || !tm) return out;
  let y = fy;
  let m = fm;
  while (y < ty || (y === ty && m <= tm)) {
    const monthFrom = `${y}-${String(m).padStart(2, '0')}-01`;
    const lastDay = new Date(y, m, 0).getDate();
    const monthTo = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    out.push({ from: monthFrom, to: monthTo });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Split [from, to] into inclusive chunks of at most `maxDays` (ISO dates). */
function splitInclusiveDayChunks(
  from: string,
  to: string,
  maxDays: number,
): Array<{ from: string; to: string }> {
  if (from > to) return [];
  const span = Math.max(1, maxDays);
  const out: Array<{ from: string; to: string }> = [];
  let cursor = from;
  while (cursor <= to) {
    const chunkToRaw = addCalendarDays(cursor, span - 1);
    const chunkTo = chunkToRaw <= to ? chunkToRaw : to;
    out.push({ from: cursor, to: chunkTo });
    cursor = addCalendarDays(chunkTo, 1);
  }
  return out;
}

type GroupSessionEarnRow = {
  earnMinor: number;
  quantity: number;
  title: string;
  trainerUserId: string;
  occurredAt: string;
  roomTitle?: string;
  sessionKey: string;
};

/**
 * Club-only trainers (Роль/схема = только «Тренеры клуб») are not paid in FitGO.
 * Keep them if they also have ГП / штат / реформер or another payroll role.
 */
function isClubTrainerOnlyPayrollSkip(user: {
  roles: readonly { role: Role }[] | readonly string[];
  groupPrograms?: boolean | null;
  trainerStaff?: boolean | null;
  trainerClub?: boolean | null;
  trainerReformers?: boolean | null;
  trainerGroupsSet?: boolean | null;
}): boolean {
  const roles = user.roles.map((r) =>
    typeof r === 'string' ? r : r.role,
  );
  const flags = trainerPayFlags({
    roles,
    groupPrograms: user.groupPrograms,
    trainerStaff: user.trainerStaff,
    trainerClub: user.trainerClub,
    trainerReformers: user.trainerReformers,
    trainerGroupsSet: user.trainerGroupsSet,
  });
  if (!flags.isTrainer) return false;
  if (!flags.club || flags.gp || flags.staff || flags.reformers) return false;
  const roleSet = new Set(roles.map(String));
  const hasOtherPayRole =
    roleSet.has(Role.ADMIN) ||
    roleSet.has(Role.MANAGER) ||
    roleSet.has(Role.SPECIALIST) ||
    roleSet.has(Role.TECH);
  return !hasOtherPayRole;
}

/** 1C employee codes as stored on User (externalId and/or employeeCode). */
function staffEmployeeCodes(user: {
  externalId?: string | null;
  employeeCode?: string | null;
}): string[] {
  const out = new Set<string>();
  for (const raw of [user.externalId, user.employeeCode]) {
    const t = raw?.trim();
    if (!t) continue;
    out.add(t);
    const stripped = t.replace(/^0+/, '');
    if (stripped) out.add(stripped);
  }
  return [...out];
}

function codesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? '').trim();
  const y = (b ?? '').trim();
  if (!x || !y) return false;
  if (x === y) return true;
  const xs = x.replace(/^0+/, '');
  const ys = y.replace(/^0+/, '');
  return Boolean(xs && ys && xs === ys);
}

function saleMatchesTrainer(
  sale: TrainerPtSaleRow,
  codes: string[],
  performerName: string,
): boolean {
  if (sale.employeeCode && codes.some((c) => codesMatch(c, sale.employeeCode))) {
    return true;
  }
  const saleName = (sale.employeeName ?? '').trim().toLowerCase();
  const name = performerName.trim().toLowerCase();
  return Boolean(name && saleName && name === saleName);
}

/** Partner bio row — flag, title, or AllSports partnerSource. */
function workUnitIsSpaPartnerBio(u: WorkUnit): boolean {
  if (u.isSpaAllSportsBioimpedance) return true;
  if (
    isSpaAllSportsBioimpedance({
      serviceExternalId: u.serviceExternalId,
      title: u.title,
    })
  ) {
    return true;
  }
  return (
    u.partnerSource?.toUpperCase() === 'ALLSPORTS' &&
    /биоимпеданс|bio.?imped/i.test(u.title ?? '')
  );
}

export function revenueMatchesSpaPerformer(
  sale: {
    performerExternalId?: string | null;
    performerName?: string | null;
    employeeExternalId?: string | null;
    employeeName?: string | null;
  },
  codes: string[],
  performerName: string,
): boolean {
  const rawPerfName = (sale.performerName ?? '').trim();
  const perfNameUsable = !isPlaceholderClassEmployeeName(rawPerfName);
  // Prefer Исполнитель (line), not manager/author on the document header.
  if (
    perfNameUsable &&
    sale.performerExternalId &&
    codes.some((c) => codesMatch(c, sale.performerExternalId))
  ) {
    return true;
  }
  const perfName = rawPerfName.toLowerCase();
  const name = performerName.trim().toLowerCase();
  if (perfNameUsable && name && perfName) {
    if (name === perfName || perfName.startsWith(name.split(' ')[0]!)) {
      return true;
    }
    const wantParts = name.split(' ').filter(Boolean);
    if (
      wantParts.length >= 2 &&
      wantParts.every((part) => perfName.includes(part))
    ) {
      return true;
    }
  }
  // Fallback when 1C left performer empty / «Универсальный» — only if
  // employee (author) is the specialist.
  if (!sale.performerExternalId?.trim() || !perfNameUsable) {
    if (
      sale.employeeExternalId &&
      codes.some((c) => codesMatch(c, sale.employeeExternalId))
    ) {
      return true;
    }
    const rawEmpName = (sale.employeeName ?? '').trim();
    const empNameUsable = !isPlaceholderClassEmployeeName(rawEmpName);
    if (empNameUsable && name && rawEmpName) {
      const empLower = rawEmpName.toLowerCase();
      if (empLower === name || empLower.startsWith(name.split(' ')[0]!)) {
        return true;
      }
      const wantParts = name.split(' ').filter(Boolean);
      if (
        wantParts.length >= 2 &&
        wantParts.every((part) => empLower.includes(part))
      ) {
        return true;
      }
    }
  }
  return false;
}

const SECTION_LABELS: Record<ClubPayrollSectionId, string> = {
  MANAGER: 'Управляющий',
  ADMIN: 'Администраторы',
  TRAINER: 'Тренеры (ПТ / ГП)',
  SPECIALIST: 'SPA',
  TECH: 'Техперсонал',
  EXTERNAL: 'Сторонние специалисты',
};

const PAY_TRACK_LABELS: Record<StaffPayTrack, string> = {
  ADMIN: 'Админы',
  MANAGER: 'Управляющие',
  GROUP_TRAINER: 'Тренеры ГП',
  SPA: 'SPA',
  TECH: 'Техперсонал',
  PT: 'Тренеры штат',
  CLUB: 'Тренеры клуб',
  REFORMER: 'Реформеры',
};

const ALL_PAY_TRACKS: StaffPayTrack[] = [
  'ADMIN',
  'MANAGER',
  'GROUP_TRAINER',
  'SPA',
  'TECH',
  'PT',
  'CLUB',
  'REFORMER',
];

function isPayTrack(value: string): value is StaffPayTrack {
  return (ALL_PAY_TRACKS as string[]).includes(value);
}

/** Overlay selected track slices from source onto target (multi-role safe). */
function mergePayTracks(
  target: StaffPayProfile | undefined,
  source: StaffPayProfile,
  tracks: StaffPayTrack[],
): StaffPayProfile {
  const primary = target?.track ?? tracks[0] ?? source.track;
  const byTrack: NonNullable<StaffPayProfile['byTrack']> = {
    ...(target?.byTrack ?? {}),
  };
  if (target) {
    const { byTrack: _b, ...flat } = target;
    byTrack[target.track] = flat;
  }
  for (const track of tracks) {
    const slice = sliceForTrack(source, track);
    byTrack[track] = { ...slice, track };
  }
  const primarySlice = byTrack[primary] ?? sliceForTrack(source, primary);
  return {
    ...primarySlice,
    track: primary,
    byTrack,
  };
}

const CLUB_SUMMARY_CACHE_TTL_MS = 60_000;
const CLUB_SUMMARY_CONCURRENCY = 5;
/** Keep «Рассчитать» amounts for draft/confirm without full recompute. */
const PAYOUT_PREVIEW_CACHE_TTL_MS = 180_000;
/** Row / sheet presence lease expires without heartbeat. */
const PAYROLL_EDIT_LEASE_TTL_MS = 45_000;

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]!);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

@Injectable()
export class PayrollService {
  /** One DB pull per club+period while club summary loops trainers. */
  private readonly ptSalesPeriodCache = new Map<
    string,
    Promise<TrainerPtSaleRow[]>
  >();

  /** Club payroll summary cache — avoids 4× recompute from analytics. */
  private readonly clubSummaryCache = new Map<
    string,
    { at: number; value: Promise<ClubPayrollReport> }
  >();

  /** Full payout preview after «Рассчитать» — reused by draft/confirm/reopen. */
  private readonly payoutPreviewCache = new Map<
    string,
    { at: number; preview: PayrollPayoutPreview }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly serviceUsage: ServiceUsageService,
    private readonly groupSessions: GroupSessionService,
    private readonly staffRoster: StaffRosterService,
    private readonly adminSales: AdminSalesService,
    private readonly clubRevenue: ClubRevenueService,
    private readonly classSessionsSync: ClassSessionsSyncService,
    private readonly bookingControl: BookingControlService,
    private readonly fitness: FitnessService,
    private readonly config: ConfigService,
    private readonly features: FeaturesService,
  ) {}

  async listWorkUnits(
    clubId: string,
    performerId: string,
    from: string,
    to: string,
  ): Promise<WorkUnit[]> {
    const fromD = new Date(`${from}T00:00:00`);
    const toD = new Date(`${to}T23:59:59.999`);
    const units: WorkUnit[] = [];
    const remarkKeys: string[] = [];

    const performer = await this.prisma.user.findFirst({
      where: { id: performerId, clubId },
      include: { roles: true },
    });
    const performerCodes = performer ? staffEmployeeCodes(performer) : [];
    const performerName = performer
      ? `${performer.lastName} ${performer.firstName}`.trim()
      : '';
    const payFlags = performer
      ? trainerPayFlags({
          roles: performer.roles.map((r) => r.role),
          groupPrograms: performer.groupPrograms,
          trainerStaff: performer.trainerStaff,
          trainerClub: performer.trainerClub,
          trainerReformers: performer.trainerReformers,
          trainerGroupsSet: performer.trainerGroupsSet,
        })
      : null;
    const needsPtSales =
      !!payFlags?.isTrainer &&
      (!!payFlags.staff || !!payFlags.club || !!payFlags.reformers);
    const isSpecialist = Boolean(
      performer?.roles.some((r) => r.role === Role.SPECIALIST),
    );
    // Pack unit = sale/N when class sync left packageAmount empty.
    // Trainers (PT packs) + SPA specialists (massage blocks).
    const needsPackUnitSales = !!payFlags?.isTrainer || isSpecialist;
    const payrollSegments = await loadPayrollSegmentSets(this.config);

    const performerOr =
      performerCodes.length > 0 || performerName
        ? {
            OR: [
              ...performerCodes.map((c) => ({ employeeExternalId: c })),
              ...(performerName
                ? [
                    { employeeName: performerName },
                    ...(performer
                      ? [
                          {
                            employeeName: {
                              startsWith: `${performer.lastName} ${performer.firstName}`,
                            },
                          },
                          {
                            employeeName: {
                              startsWith: `${performer.firstName} ${performer.lastName}`,
                            },
                          },
                        ]
                      : []),
                  ]
                : []),
            ],
          }
        : { employeeExternalId: '__none__' };

    // Pack sales lookback: unit = sale/N when class members lack packageAmount.
    const packSalesForUnit =
      performer && needsPackUnitSales
        ? await loadPackSalesForUnitPrice(this.prisma, clubId, fromD, toD)
        : [];
    // Massage SaleTransaction docs for SPA block write-offs (sale lives on
    // «Продажа», not on ЧленствоПакетУслуг — member packageAmount is empty).
    const spaBlockSales: SpaBlockSaleDoc[] =
      performer && isSpecialist
        ? await loadSpaBlockSales(this.prisma, clubId, fromD, toD)
        : [];
    const spaCatalogCache = new Map<string, number | undefined>();
    const resolveSpaCatalogCached = async (
      serviceExternalId?: string | null,
      serviceId?: string | null,
    ): Promise<number | undefined> => {
      const key = `${serviceExternalId ?? ''}|${serviceId ?? ''}`;
      if (spaCatalogCache.has(key)) return spaCatalogCache.get(key);
      const v = await resolveSpaCatalogUnitMinor(this.prisma, clubId, {
        serviceExternalId,
        serviceId,
      });
      spaCatalogCache.set(key, v);
      return v;
    };

    // ── SPA from 1C (Onex) — FitGO-only never pays ─────────────────────────
    const onexSpa = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        kind: 'SPA',
        status: { not: 'CANCELLED' },
        isActive: true,
        startAt: { gte: fromD, lte: toD },
        ...performerOr,
      },
      include: { members: true },
      orderBy: { startAt: 'asc' },
    });
    const spaPacksSameDay = buildPacksSameDayMap(
      onexSpa.flatMap((o) =>
        o.members
          .filter((m) => !m.cancelled)
          .map((m) => ({
            clientName: m.clientName,
            paymentBasis: m.paymentBasis,
            packageDocId: m.packageDocId,
          })),
      ),
    );
    const spaFitgoRefs = [
      ...new Set(
        onexSpa
          .map((o) => o.fitgoBookingRef?.trim())
          .filter((v): v is string => Boolean(v)),
      ),
    ];
    const spaCrmRefs = [
      ...new Set(
        onexSpa.flatMap((o) =>
          [o.externalId, o.number].filter((v): v is string => Boolean(v?.trim())),
        ),
      ),
    ];
    const spaBookingsMatched =
      spaFitgoRefs.length || spaCrmRefs.length
        ? await this.prisma.spaBooking.findMany({
            where: {
              clubId,
              specialistId: performerId,
              ...SPA_BOOKING_EXCLUDE_TIME_BLOCK,
              OR: [
                ...(spaFitgoRefs.length
                  ? [{ id: { in: spaFitgoRefs } }]
                  : []),
                ...(spaCrmRefs.length
                  ? [{ crmDocRef: { in: spaCrmRefs } }]
                  : []),
              ],
            },
            include: { service: true, client: true },
          })
        : [];
    const spaBookingById = new Map(
      spaBookingsMatched.map((b) => [b.id, b] as const),
    );
    const spaBookingByCrm = new Map<string, (typeof spaBookingsMatched)[number]>();
    for (const b of spaBookingsMatched) {
      const ref = b.crmDocRef?.trim();
      if (ref && !spaBookingByCrm.has(ref)) spaBookingByCrm.set(ref, b);
    }
    /** Sale-doc bases already covered by Onex / linked FitGO SPA visits. */
    const spaVisitSaleBases = new Set<string>();
    /**
     * Exact nomenclature lines (basis#product) a visit already pays for.
     * A second line of the same document is still an own retail unit.
     */
    const spaVisitSaleLines = new Set<string>();
    for (const o of onexSpa) {
      if (o.startAt.getTime() > Date.now()) continue;
      const key = onexSessionKey(o.externalId);
      remarkKeys.push(key);
      const primary = o.members.find((m) => !m.cancelled) ?? o.members[0];
      const matched =
        (o.fitgoBookingRef
          ? spaBookingById.get(o.fitgoBookingRef)
          : undefined) ??
        spaBookingByCrm.get(o.externalId) ??
        (o.number ? spaBookingByCrm.get(o.number) : undefined);
      if (matched?.id) {
        remarkKeys.push(fitgoSessionKey('SPA', matched.id));
      }
      const serviceExternalId =
        o.serviceExternalId ?? matched?.service.externalId ?? undefined;
      const bioimpedance = isSpaAllSportsBioimpedance({
        serviceExternalId,
        title: o.title,
      });
      const payment = bioimpedance
        ? 'PARTNER'
        : inferPaymentFromBasis(primary?.paymentBasis);
      const writeOffOrigin = classifyPtSessionOrigin({
        paymentBasis: primary?.paymentBasis,
        sessionTitle: o.title,
        packageQty: primary?.packageQty,
      });
      const isServiceBlock = writeOffOrigin === 'BLOCK';
      const spaBlockHasPackageAmount =
        (primary?.packageAmountMinor ?? 0) > 0;
      // Block write-offs: 1C often sends catalog one-shot unit (60) while the
      // money lives on Продажа (450 for 10 → 45). Only trust packageAmount/N.
      let unitFromPackage =
        isServiceBlock && !spaBlockHasPackageAmount
          ? undefined
          : resolvePackageUnitPriceMinor({
              unitPriceMinor: primary?.unitPriceMinor,
              packageAmountMinor: primary?.packageAmountMinor,
              packageQty: primary?.packageQty,
              paymentBasis: primary?.paymentBasis,
              sessionTitle: o.title,
            });
      let packSaleExt: string | undefined;
      let packSaleAt: string | undefined;
      // ClubRevenue «Блок массажа 10» is an umbrella SKU — same name for лицо
      // and классика; picking max(day) underpays one of them. Service-line
      // SaleTransaction matching below handles SPA blocks instead.
      if (primary?.clientName && !isServiceBlock) {
        const packMatch = matchPackSaleForUnitPrice(
          packSalesForUnit,
          primary.clientName,
          primary.paymentBasis,
          o.title,
        );
        if (packMatch) {
          unitFromPackage = packMatch.unitPriceMinor;
          packSaleExt = packMatch.externalId;
          packSaleAt = packMatch.occurredAt;
        }
      }
      const packDateIso = extractPackDateIsoFromBasis(primary?.paymentBasis);
      let priceMinor = isServiceBlock
        ? unitFromPackage
        : (unitFromPackage ??
          matched?.priceMinor ??
          matched?.service.priceMinor ??
          undefined);
      let spaBlockPriceSource: WorkUnit['spaBlockPriceSource'];
      let trustBand: WorkUnit['trustBand'] = 'GREEN';
      // Block: prefer SaleTransaction/N; else catalog −% when no packageAmount.
      if (isServiceBlock && !bioimpedance && primary?.clientName) {
        const clientKey = `${primary.clientName
          .trim()
          .toLowerCase()
          .replace(/ё/g, 'е')
          .replace(/\s+/g, ' ')}|${packDateIso ?? ''}`;
        const catalogUnitMinor = await resolveSpaCatalogCached(
          serviceExternalId,
          matched?.serviceId,
        );
        const blockMatch = resolveSpaBlockUnitPrice({
          sales: spaBlockSales,
          clientName: primary.clientName,
          paymentBasis: primary.paymentBasis,
          sessionTitle: o.title,
          packsSameDay: spaPacksSameDay.get(clientKey) ?? 1,
          catalogUnitMinor,
          serviceExternalId,
        });
        if (blockMatch?.source === 'SALE') {
          priceMinor = blockMatch.unitPriceMinor;
          spaBlockPriceSource = 'SALE';
          packSaleExt = blockMatch.externalId ?? packSaleExt;
          packSaleAt = blockMatch.occurredAt ?? packSaleAt;
        } else if (
          !(priceMinor != null && priceMinor > 0) &&
          blockMatch
        ) {
          priceMinor = blockMatch.unitPriceMinor;
          spaBlockPriceSource = blockMatch.source;
          trustBand = 'AMBER';
        }
      }
      const partner =
        payment === 'PARTNER' || bioimpedance
          ? 'ALLSPORTS'
          : matched?.partnerSource ?? undefined;
      const isPackage =
        (primary?.paySource ?? '').toUpperCase() === 'PACKAGE' ||
        payment === 'QUOTA';
      // VIP-included → spaQuotaRates. Ignore catalog unitPrice from 1C (else %).
      const isMembershipQuota = isSpaVipMembershipQuota({
        writeOffOrigin,
        sessionTitle: o.title,
        payment,
        paySource: primary?.paySource,
        isServiceBlock,
        bioimpedance,
      });
      if (isMembershipQuota) {
        priceMinor = 0;
      }
      const packageTitleSuffix = isMembershipQuota
        ? ' (абонемент)'
        : isServiceBlock
          ? ' (блок)'
          : isPackage
            ? ' (абонемент)'
            : '';
      const spaMoneyOk = paymentCountsForMoney(payment) || bioimpedance;
      const spaUnit: WorkUnit = {
        id: matched?.id ?? `onex:${o.id}`,
        kind: 'SPA',
        performerId,
        title:
          !bioimpedance && packageTitleSuffix
            ? `${o.title || 'SPA'}${packageTitleSuffix}`
            : o.title,
        occurredAt: o.startAt.toISOString(),
        quantity: 1,
        priceMinor,
        trustBand,
        trustResolution: 'NONE',
        payrollTrusted: spaMoneyOk,
        clientName: primary?.clientName,
        serviceId: matched?.serviceId,
        serviceExternalId,
        partnerSource: partner,
        isSpaAllSportsBioimpedance: bioimpedance,
        spaMembershipQuota: isMembershipQuota || undefined,
        spaBlockPriceSource,
        sessionId: o.id,
        sessionKey: key,
        saleExternalId:
          packSaleExt ||
          matched?.linkedSaleExternalId?.trim() ||
          undefined,
        saleOccurredAt:
          packSaleAt ||
          (packDateIso ? `${packDateIso}T12:00:00.000Z` : undefined),
      };
      if (!spaMoneyOk) {
        pushWorkUnitTrust(
          spaUnit,
          'RED',
          payment === 'DEBT'
            ? 'Долг, в расчёт не входит'
            : 'Оплата не в расчёте',
        );
      } else if (o.status !== 'COMPLETED') {
        const memberAttended =
          primary?.attendance === 'ATTENDED' ||
          (o.attendedCount ?? 0) > 0 ||
          (o.headerAttendedCount ?? 0) > 0;
        if (!memberAttended) {
          spaUnit.payrollTrusted = false;
          pushWorkUnitTrust(
            spaUnit,
            'AMBER',
            'Статус в 1С: Запланировано (не Выполнено)',
          );
        }
      }
      units.push(spaUnit);
      const pkgDoc = primary?.packageDocId?.trim();
      if (pkgDoc) spaVisitSaleBases.add(pkgDoc.toLowerCase());
      for (const ext of [
        packSaleExt,
        matched?.linkedSaleExternalId?.trim(),
      ]) {
        if (!ext) continue;
        spaVisitSaleBases.add(
          preferredSaleBasisId({ externalId: ext, documentId: null }),
        );
      }
    }

    // ── SPA from linked reception sales (no 1C visit / onex row) ────────────
    const spaPaidViaOnex = new Set(
      units.filter((u) => u.kind === 'SPA').map((u) => u.id),
    );
    // Include DEBT / PENDING so unpaid sales appear as «не в ЗП» (not paid).
    const linkedSpaBookings = await this.prisma.spaBooking.findMany({
      where: {
        clubId,
        specialistId: performerId,
        startAt: { gte: fromD, lte: toD },
        status: { not: 'CANCELLED' },
        ...SPA_BOOKING_EXCLUDE_TIME_BLOCK,
        OR: [
          { linkedSaleExternalId: { not: null } },
          { crmDocRef: { not: null } },
        ],
      },
      include: { service: true, client: true },
    });
    const linkedSaleExts = [
      ...new Set(
        linkedSpaBookings
          .map((b) => b.linkedSaleExternalId?.trim())
          .filter((v): v is string => Boolean(v)),
      ),
    ];
    const linkedSales =
      linkedSaleExts.length > 0
        ? await this.prisma.clubRevenueEntry.findMany({
            where: {
              clubId,
              externalId: { in: linkedSaleExts },
              isActive: true,
            },
          })
        : [];
    const linkedSaleByExt = new Map(
      linkedSales.map((s) => [s.externalId, s] as const),
    );
    for (const b of linkedSpaBookings) {
      if (spaPaidViaOnex.has(b.id)) continue;
      // Visit already in units (matched onex) — do not pay twice from the sale.
      if (
        b.crmDocRef?.trim() &&
        onexSpa.some(
          (o) =>
            o.externalId === b.crmDocRef || o.number === b.crmDocRef,
        )
      ) {
        continue;
      }
      if (!b.linkedSaleExternalId?.trim()) {
        const clientName = b.client
          ? `${b.client.lastName} ${b.client.firstName}`.trim()
          : b.guestName ?? undefined;
        if (spaUnitCoversVisit(units, clientName, b.startAt)) continue;
        const isQuota =
          b.paymentType === 'QUOTA' ||
          isMembershipIncludedSpaTitle(b.service?.name);
        const spaUnit: WorkUnit = {
          id: b.id,
          kind: 'SPA',
          performerId,
          title: isQuota
            ? `${b.service?.name || 'SPA'} (абонемент)`
            : b.service?.name || 'SPA',
          occurredAt: b.startAt.toISOString(),
          quantity: 1,
          priceMinor: isQuota
            ? 0
            : (b.priceMinor ?? b.service?.priceMinor ?? undefined),
          trustBand: 'GREEN',
          trustResolution: 'NONE',
          payrollTrusted: true,
          clientName,
          serviceId: b.serviceId,
          serviceExternalId: b.service?.externalId ?? undefined,
          partnerSource: b.partnerSource ?? undefined,
          sessionKey: fitgoSessionKey('SPA', b.id),
          spaMembershipQuota: isQuota || undefined,
        };
        units.push(spaUnit);
        remarkKeys.push(fitgoSessionKey('SPA', b.id));
        spaPaidViaOnex.add(b.id);
        continue;
      }
      const saleExt = b.linkedSaleExternalId!.trim();
      spaVisitSaleBases.add(
        preferredSaleBasisId({ externalId: saleExt, documentId: null }),
      );
      const sale = linkedSaleByExt.get(saleExt);
      if (!sale) continue;
      spaVisitSaleLines.add(
        spaSaleLineKey({
          externalId: sale.externalId,
          documentId: sale.documentId,
          productExternalId: sale.productExternalId,
          productName: sale.productName,
        }),
      );
      const bioimpedance = isSpaAllSportsBioimpedance({
        serviceExternalId: b.service.externalId,
        title: b.service.name,
      });
      // Multi-visit pack sale («Блок массажа 10») is not SPA motivation —
      // only conducted write-offs pay (pack amount / N). Never show pack
      // purchases themselves as «не оплачено» in employee ЗП.
      if (isMultiVisitPackSale(sale.productName)) continue;
      const clientName = b.client
        ? `${b.client.lastName} ${b.client.firstName}`.trim()
        : b.guestName ?? undefined;
      const partnerSource =
        bioimpedance || b.partnerSource?.toUpperCase() === 'ALLSPORTS'
          ? 'ALLSPORTS'
          : b.partnerSource ?? undefined;
      // Debt / unpaid: never pay SPA from saleAmount — except СписаниеЗадолженности
      // (debt_writeoff): specialist gets % from the written-off amount.
      const debtWriteOff = clubRevenueIsDebtWriteOff(sale);
      const unpaidSale =
        !clubRevenueHasPaidMoney(sale) && !bioimpedance && !debtWriteOff;
      if (unpaidSale) {
        // 1C visit / paid sibling already covers this slot — no debt twin.
        if (spaUnitCoversVisit(units, clientName, b.startAt)) continue;
        const debtMajor =
          Number(sale.saleAmount) || Number(sale.amount) || 0;
        const priceMinor =
          debtMajor >= 0.01
            ? Math.round(debtMajor * 100)
            : (b.priceMinor ?? b.service.priceMinor ?? undefined);
        const spaUnit: WorkUnit = {
          id: b.id,
          kind: 'SPA',
          performerId,
          title: b.service.name,
          occurredAt: b.startAt.toISOString(),
          quantity: 1,
          priceMinor,
          trustBand: 'RED',
          trustResolution: 'NONE',
          payrollTrusted: false,
          clientName,
          serviceId: b.serviceId,
          serviceExternalId: b.service.externalId ?? undefined,
          partnerSource,
          isSpaAllSportsBioimpedance: bioimpedance,
          sessionKey: fitgoSessionKey('SPA', b.id),
          saleExternalId: saleExt,
        };
        markSpaUnitAsUnpaidDebt(spaUnit);
        units.push(spaUnit);
        remarkKeys.push(fitgoSessionKey('SPA', b.id));
        spaPaidViaOnex.add(b.id);
        continue;
      }
      const amountMajor = debtWriteOff
        ? Number(sale.saleAmount) || 0
        : Number(sale.paidAmount) ||
          Number(sale.personalAccount) ||
          (Number(sale.cash) || 0) +
            (Number(sale.card) || 0) +
            (Number(sale.cashless) || 0) ||
          0;
      // Free AllSports биоимпеданс: 0 BYN in 1C, pay spaPartnerRateMinor from profile.
      if (amountMajor < 0.01 && !bioimpedance) continue;
      const priceMinor = Math.round(amountMajor * 100);
      units.push({
        id: b.id,
        kind: 'SPA',
        performerId,
        title: b.service.name,
        occurredAt: b.startAt.toISOString(),
        quantity: 1,
        priceMinor,
        trustBand: 'GREEN',
        trustResolution: 'NONE',
        payrollTrusted: true,
        clientName,
        serviceId: b.serviceId,
        serviceExternalId: b.service.externalId ?? undefined,
        partnerSource,
        isSpaAllSportsBioimpedance: bioimpedance,
        sessionKey: fitgoSessionKey('SPA', b.id),
        saleExternalId: saleExt,
      });
      remarkKeys.push(fitgoSessionKey('SPA', b.id));
      spaPaidViaOnex.add(b.id);
    }

    // FitGO SPA AllSports биоимпеданс без onex / без денежной продажи в 1С.
    const partnerSpaBookings = await this.prisma.spaBooking.findMany({
      where: {
        clubId,
        specialistId: performerId,
        startAt: { gte: fromD, lte: toD },
        status: { not: 'CANCELLED' },
        ...SPA_BOOKING_EXCLUDE_TIME_BLOCK,
      },
      include: { service: true, client: true },
    });
    for (const b of partnerSpaBookings) {
      if (isSpaStaffTimeBlock(b)) continue;
      if (spaPaidViaOnex.has(b.id)) continue;
      const bioimpedance = isSpaAllSportsBioimpedance({
        serviceExternalId: b.service.externalId,
        title: b.service.name,
      });
      if (!bioimpedance) continue;
      const clientName = b.client
        ? `${b.client.lastName} ${b.client.firstName}`.trim()
        : b.guestName ?? undefined;
      units.push({
        id: b.id,
        kind: 'SPA',
        performerId,
        title: b.service.name,
        occurredAt: b.startAt.toISOString(),
        quantity: 1,
        priceMinor: 0,
        trustBand: 'GREEN',
        trustResolution: 'NONE',
        payrollTrusted: true,
        clientName,
        serviceId: b.serviceId,
        serviceExternalId: b.service.externalId ?? undefined,
        partnerSource: 'ALLSPORTS',
        isSpaAllSportsBioimpedance: true,
        sessionKey: fitgoSessionKey('SPA', b.id),
        saleExternalId: b.linkedSaleExternalId?.trim() || undefined,
      });
      remarkKeys.push(fitgoSessionKey('SPA', b.id));
      spaPaidViaOnex.add(b.id);
    }

    // FitGO SPA with DEBT / PENDING — show in ЗП as «не в ЗП» (never pay).
    // Do NOT overlay onto units already built from a 1C visit: Onex paymentBasis
    // (VIP/абонемент / оплачено) wins over a stale SpaBooking.paymentStatus=DEBT.
    // Pack / quota visits are funded by write-offs — never list pack sales here.
    for (const b of partnerSpaBookings) {
      if (
        b.paymentStatus !== 'DEBT' &&
        b.paymentStatus !== 'PENDING_PAYMENT'
      ) {
        continue;
      }
      const bioimpedance = isSpaAllSportsBioimpedance({
        serviceExternalId: b.service.externalId,
        title: b.service.name,
      });
      if (bioimpedance) continue;
      // Already have an Onex / linked unit for this booking — leave it alone.
      if (spaPaidViaOnex.has(b.id)) continue;
      if (
        b.crmDocRef?.trim() &&
        onexSpa.some(
          (o) =>
            o.externalId === b.crmDocRef || o.number === b.crmDocRef,
        )
      ) {
        continue;
      }
      // Quota / package debit — motivation comes from 1C write-off, not debt.
      if (b.paymentType === 'QUOTA' || b.membershipPackageId) continue;
      const clientName = b.client
        ? `${b.client.lastName} ${b.client.firstName}`.trim()
        : b.guestName ?? undefined;
      // Same client + close time already in units (Onex block write-off etc.).
      if (spaUnitCoversVisit(units, clientName, b.startAt)) continue;
      const linkedExt = b.linkedSaleExternalId?.trim();
      if (linkedExt) {
        const linkedSale = await this.prisma.clubRevenueEntry.findFirst({
          where: { clubId, externalId: linkedExt, isActive: true },
          select: { productName: true },
        });
        // Linked «Блок массажа 10» is not an unpaid retail SPA line.
        if (isMultiVisitPackSale(linkedSale?.productName)) continue;
      }
      const spaUnit: WorkUnit = {
        id: b.id,
        kind: 'SPA',
        performerId,
        title: b.service.name,
        occurredAt: b.startAt.toISOString(),
        quantity: 1,
        priceMinor: b.priceMinor ?? b.service.priceMinor ?? undefined,
        trustBand: 'RED',
        trustResolution: 'NONE',
        payrollTrusted: false,
        clientName,
        serviceId: b.serviceId,
        serviceExternalId: b.service.externalId ?? undefined,
        partnerSource: b.partnerSource ?? undefined,
        sessionKey: fitgoSessionKey('SPA', b.id),
        saleExternalId: linkedExt || undefined,
      };
      markSpaUnitAsUnpaidDebt(spaUnit);
      units.push(spaUnit);
      remarkKeys.push(fitgoSessionKey('SPA', b.id));
      spaPaidViaOnex.add(b.id);
    }

    // Free AllSports биоимпеданс from ClubRevenue by Исполнитель (sale alone).
    // Sale doc has manager + performer; motivation goes to performer, not author.
    if (isSpecialist) {
      const bioRevenue = await this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          occurredAt: { gte: fromD, lte: toD },
          OR: [
            { productName: { contains: 'биоимпеданс', mode: 'insensitive' } },
            { productName: { contains: 'bioimped', mode: 'insensitive' } },
          ],
        },
      });
      const takenSaleExt = new Set(
        units
          .filter((u) => u.kind === 'SPA' && u.saleExternalId)
          .map((u) => u.saleExternalId!.trim()),
      );
      for (const sale of bioRevenue) {
        if (
          !isSpaAllSportsBioimpedance({
            serviceExternalId: sale.productExternalId,
            title: sale.productName,
          })
        ) {
          continue;
        }
        if (!revenueMatchesSpaPerformer(sale, performerCodes, performerName)) {
          continue;
        }
        const money =
          Math.abs(Number(sale.saleAmount) || 0) +
          Math.abs(Number(sale.paidAmount) || 0) +
          Math.abs(Number(sale.amount) || 0) +
          Math.abs(Number(sale.cash) || 0) +
          Math.abs(Number(sale.card) || 0) +
          Math.abs(Number(sale.cashless) || 0) +
          Math.abs(Number(sale.personalAccount) || 0);
        // Paid bioimpedance (rare) is handled via linked SpaBooking / onex %.
        if (money > 0.01) continue;
        const saleExt = sale.externalId?.trim();
        if (saleExt && takenSaleExt.has(saleExt)) continue;
        const unitId = `revbio:${saleExt || sale.id}`;
        if (spaPaidViaOnex.has(unitId)) continue;
        units.push({
          id: unitId,
          kind: 'SPA',
          performerId,
          title: sale.productName || 'Allsports БИОИМПЕДАНС',
          occurredAt: sale.occurredAt.toISOString(),
          quantity: 1,
          priceMinor: 0,
          trustBand: 'GREEN',
          trustResolution: 'NONE',
          payrollTrusted: true,
          clientName: sale.clientName ?? undefined,
          serviceExternalId: sale.productExternalId ?? undefined,
          partnerSource: 'ALLSPORTS',
          isSpaAllSportsBioimpedance: true,
          sessionKey: fitgoSessionKey('SPA', unitId),
          saleExternalId: saleExt || undefined,
        });
        remarkKeys.push(fitgoSessionKey('SPA', unitId));
        spaPaidViaOnex.add(unitId);
        if (saleExt) takenSaleExt.add(saleExt);
      }

      // Paid / written-off SPA retail sales (Продажа with Исполнитель, no
      // Документ.Занятие). Collapse mixed pays by sale-doc basis — never emit
      // one ЗП row per payment registrar UUID (Ходанович-style splits).
      const spaRetailRevenue = await this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          occurredAt: { gte: fromD, lte: toD },
          operationType: {
            in: ['sale', 'payment', 'unpaid', 'debt_writeoff'],
          },
        },
      });
      const spaRetailCandidates: SpaSaleCandidate[] = [];
      for (const sale of spaRetailRevenue) {
        const product = sale.productName ?? '';
        if (!isSpaLikeSessionTitle(product)) continue;
        if (isMultiVisitPackSale(product)) continue;
        if (
          isSpaAllSportsBioimpedance({
            serviceExternalId: sale.productExternalId,
            title: product,
          })
        ) {
          continue;
        }
        if (!revenueMatchesSpaPerformer(sale, performerCodes, performerName)) {
          continue;
        }
        if (isPlaceholderClassEmployeeName(sale.performerName)) continue;
        if (!sale.performerName?.trim() && !sale.performerExternalId?.trim()) {
          continue;
        }
        spaRetailCandidates.push({
          externalId: sale.externalId || sale.id,
          documentId: sale.documentId,
          occurredAt: sale.occurredAt,
          paidAt: sale.paidAt,
          productName: product,
          productExternalId: sale.productExternalId,
          clientExternalId: sale.clientExternalId,
          clientName: sale.clientName,
          performerExternalId: sale.performerExternalId,
          performerName: sale.performerName,
          saleAmount: Number(sale.saleAmount) || 0,
          paidAmount: Number(sale.paidAmount) || 0,
          operationType: sale.operationType ?? 'sale',
          cash: sale.cash,
          card: sale.card,
          cashless: sale.cashless,
          personalAccount: sale.personalAccount,
        });
      }
      // One unit per nomenclature line — two procedures in one document are
      // two paid visits, not a single max-amount row.
      const collapsedSpaRetail = collapseSpaSalesByLine(spaRetailCandidates);
      const spaRetailAnchors = spaAnchoredLineKeys(spaRetailCandidates);
      const seenSpaRetailLines = new Set<string>();
      for (const sale of collapsedSpaRetail) {
        const product = sale.productName ?? '';
        const debtWriteOff =
          (sale.operationType ?? '').toLowerCase() === 'debt_writeoff';
        const paid = saleIsPaid(sale) || debtWriteOff;
        const op = (sale.operationType ?? '').toLowerCase();
        // Open unpaid without money stays visible as debt via overlay below;
        // earn only settled / written-off lines here.
        if (!paid && op === 'unpaid') continue;
        if (!paid && op !== 'sale') continue;
        const saleExt = sale.externalId?.trim();
        const docKey = preferredSaleBasisId({
          externalId: sale.externalId,
          documentId: sale.documentId ?? null,
        });
        const lineKey = spaSaleLineKey(sale);
        if (!lineKey || seenSpaRetailLines.has(lineKey)) continue;
        // Debt-repayment cash slices without a sale/write-off in this period
        // are not new SPA visits (wrong amounts in ЗП).
        if (!spaRetailLineHasAnchor(sale, spaRetailAnchors)) continue;
        if (spaVisitSaleLines.has(lineKey)) continue;
        // Basis covered by a visit whose exact line is unknown (pack docs) —
        // suppress the whole document, otherwise only the paid line.
        if (
          spaVisitSaleBases.has(docKey) &&
          ![...spaVisitSaleLines].some((k) => k.startsWith(`${docKey}#`))
        ) {
          continue;
        }
        if (saleExt && takenSaleExt.has(saleExt)) continue;
        // Visit already in ЗП for this client+service (mixed pays land on
        // other days — do not invent retail twins by payment date).
        const saleAt = sale.occurredAt;
        const coveredByVisit = units.some((u) => {
          if (u.kind !== 'SPA' || !u.payrollTrusted) return false;
          if (!payrollClientNamesMatch(u.clientName, sale.clientName)) {
            return false;
          }
          if (!serviceNamesMatch(u.title, product)) return false;
          const visitAt = new Date(u.occurredAt);
          if (!Number.isFinite(visitAt.getTime())) return false;
          const { from, to } = saleSearchWindow(visitAt);
          return saleAt >= from && saleAt <= to;
        });
        if (coveredByVisit) continue;
        // Price of this line only — a mixed payment of a two-line document
        // must not push the other line's money onto this unit.
        const amountMajor = saleLineTotalMajor(sale) || saleAmountMajor(sale);
        if (amountMajor <= 0.009 && !debtWriteOff) continue;
        const unitId = `revsale:${lineKey}`;
        if (spaPaidViaOnex.has(unitId)) continue;
        const priceMinor = Math.round(amountMajor * 100);
        const sessionKey = saleSessionKey('SPA', lineKey);
        const spaUnit: WorkUnit = {
          id: unitId,
          kind: 'SPA',
          performerId,
          title: product || 'SPA',
          occurredAt: sale.occurredAt.toISOString(),
          quantity: 1,
          priceMinor,
          trustBand: 'GREEN',
          trustResolution: 'NONE',
          payrollTrusted: paid,
          clientName: sale.clientName ?? undefined,
          serviceExternalId: sale.productExternalId ?? undefined,
          sessionKey,
          saleExternalId: saleExt || docKey,
        };
        if (!paid) {
          markSpaUnitAsUnpaidDebt(spaUnit);
        }
        units.push(spaUnit);
        remarkKeys.push(sessionKey);
        spaPaidViaOnex.add(unitId);
        seenSpaRetailLines.add(lineKey);
        spaVisitSaleLines.add(lineKey);
        if (saleExt) takenSaleExt.add(saleExt);
      }

      // ClubRevenue unpaid (scope=debt): only overlay visits that already
      // point at that sale id. Do not invent debt rows / day+client matches —
      // that flooded ЗП and attached wrong «Продажа» links (бар/ЛС).
      const unpaidSpaRevenue = await this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          operationType: 'unpaid',
          occurredAt: { gte: fromD, lte: toD },
        },
      });
      for (const sale of unpaidSpaRevenue) {
        if (!isCollectibleClientDebt(sale)) continue;
        if (clubRevenueHasPaidMoney(sale)) continue;
        if (clubRevenueIsDebtWriteOff(sale)) continue;
        const product = sale.productName ?? '';
        if (!isSpaLikeSessionTitle(product)) continue;
        if (isMultiVisitPackSale(product)) continue;
        if (!revenueMatchesSpaPerformer(sale, performerCodes, performerName)) {
          continue;
        }
        const saleExt = sale.externalId?.trim();
        if (!saleExt) continue;
        for (const u of units) {
          if (
            u.kind === 'SPA' &&
            u.payrollTrusted &&
            !u.spaMembershipQuota &&
            !u.spaBlockPriceSource &&
            !/\(блок\)\s*$/i.test(u.title ?? '') &&
            u.saleExternalId?.trim() === saleExt
          ) {
            markSpaUnitAsUnpaidDebt(u);
          }
        }
      }
    }

    // Drop FitGO «не оплачено» twins next to 1C block write-offs / paid SPA.
    {
      const deduped = dedupeSpaPayrollUnits(units);
      if (deduped !== units) {
        units.length = 0;
        units.push(...deduped);
      }
    }

    // ── SPA late debt pay: like PT — earn in the month of paidAt, not visit ──
    // Visit month keeps a visible non-earning line; payment month gets one trusted row.
    if (isSpecialist) {
      await this.applySpaLateDebtPayToUnits({
        clubId,
        performerId,
        from,
        to,
        fromD,
        toD,
        units,
        performerCodes,
        performerName,
        spaPaidViaOnex,
        spaVisitSaleLines,
        remarkKeys,
      });
    }

    // ── FitGO PT under trainer_pt_control (confirmed + linked doc → payroll) ─
    const ptControlOn = await this.features.isEnabled('trainer_pt_control');
    /** Control-era FitGO booking ids — Onex/sale must not also pay these. */
    const fitgoPtControlIds = new Set<string>();
    /** Linked 1C doc aliases already paid via FitGO booking. */
    const fitgoLinkedPtDocIds = new Set<string>();
    /** day|client already covered by a FitGO PT payroll unit. */
    const fitgoPtPaidDayClient = new Set<string>();

    if (ptControlOn && performer) {
      const fitgoPts = await this.prisma.personalTrainingBooking.findMany({
        where: {
          trainerId: performerId,
          startAt: { gte: fromD, lte: toD },
          status: {
            in: [
              PersonalBookingStatus.CONFIRMED,
              PersonalBookingStatus.COMPLETED,
            ],
          },
          isComplimentary: false,
        },
        include: { client: true },
      });
      // Late debt pay: session last month, ClubRevenue.paidAt in this period.
      const paidInPeriod = await this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          paidAt: { gte: fromD, lte: toD },
          OR: [
            { operationType: 'payment' },
            { operationType: 'sale' },
          ],
        },
        select: { documentId: true, externalId: true, paidAt: true },
        take: 2000,
      });
      const paidDocIds = [
        ...new Set(
          paidInPeriod
            .flatMap((r) => [r.documentId, r.externalId])
            .filter((id): id is string => Boolean(id?.trim())),
        ),
      ];
      const latePaidBookings =
        paidDocIds.length === 0
          ? []
          : await this.prisma.personalTrainingBooking.findMany({
              where: {
                trainerId: performerId,
                startAt: { lt: fromD },
                linkedDocExternalId: { in: paidDocIds },
                status: {
                  in: [
                    PersonalBookingStatus.CONFIRMED,
                    PersonalBookingStatus.COMPLETED,
                  ],
                },
                isComplimentary: false,
              },
              include: { client: true },
            });
      const fitgoPtsById = new Map(fitgoPts.map((b) => [b.id, b]));
      for (const b of latePaidBookings) {
        if (!fitgoPtsById.has(b.id)) fitgoPtsById.set(b.id, b);
      }
      const controlBookings = [...fitgoPtsById.values()].filter(
        (b) =>
          isPtControlEraBooking(b.createdAt) &&
          !isPersonalPtBooking(
            { ptFlow: b.ptFlow },
            {
              trainerClub: performer.trainerClub,
              trainerStaff: performer.trainerStaff,
            },
          ),
      );
      // NO_PHONE must not own the hour (would suppress a real 1C visit) or earn.
      for (const b of controlBookings) {
        if (
          b.clientIssue === 'NO_PHONE' ||
          (!b.client.phoneNormalized && !b.client.phone)
        ) {
          continue;
        }
        fitgoPtControlIds.add(b.id);
      }

      if (controlBookings.length > 0) {
        const approvals = await this.prisma.sessionApproval.findMany({
          where: {
            clubId,
            kind: 'PT',
            bookingId: { in: controlBookings.map((b) => b.id) },
          },
        });
        const approvalByBooking = new Map(
          approvals.map((a) => [a.bookingId, a] as const),
        );
        const linkedIds = controlBookings
          .map((b) => b.linkedDocExternalId)
          .filter((id): id is string => Boolean(id));
        const salesForAliases =
          linkedIds.length === 0
            ? []
            : await this.prisma.trainerPtSale.findMany({
                where: {
                  clubId,
                  isActive: true,
                  OR: linkedIds.flatMap((id) => [
                    { externalId: id },
                    { docRef: id },
                  ]),
                },
                select: {
                  externalId: true,
                  docRef: true,
                  paymentStatus: true,
                },
              });
        const linkedExpanded = expandTakenPtDocIds(linkedIds, salesForAliases);
        for (const id of linkedExpanded) fitgoLinkedPtDocIds.add(id);
        const salePayByDoc = new Map<string, string>();
        for (const s of salesForAliases) {
          const status = (s.paymentStatus ?? '').toUpperCase();
          for (const a of ptDocIdAliases({
            externalId: s.externalId,
            docRef: s.docRef,
          })) {
            salePayByDoc.set(a, status);
          }
        }

        for (const b of controlBookings) {
          if (
            b.clientIssue === 'NO_PHONE' ||
            (!b.client.phoneNormalized && !b.client.phone)
          ) {
            continue;
          }
          const approval = approvalByBooking.get(b.id);
          const eligible = approval
            ? isSessionPayrollEligible(approval)
            : false;
          if (!eligible || !b.linkedDocExternalId) continue;
          const clientName =
            `${b.client.lastName} ${b.client.firstName}`.trim();
          const day = clubDayIso(b.startAt);
          const dayClient = `${day}|${clientName.toLowerCase()}`;
          const unpaidLinked = ptDocIdAliases({
            externalId: b.linkedDocExternalId,
            docRef: b.linkedDocExternalId,
          }).some((a) => salePayByDoc.get(a) === 'DEBT');
          const sk = fitgoSessionKey('PT', b.id);
          remarkKeys.push(sk);
          const fitgoUnit: WorkUnit = {
            id: b.id,
            kind: 'PT',
            performerId,
            title: 'Персональная тренировка',
            occurredAt: b.startAt.toISOString(),
            quantity: 1,
            priceMinor: b.priceMinor ?? undefined,
            trustBand: unpaidLinked ? 'RED' : 'GREEN',
            trustResolution: 'NONE',
            payrollTrusted: !unpaidLinked,
            clientName,
            sessionKey: sk,
            saleExternalId: b.linkedDocExternalId,
          };
          if (unpaidLinked) {
            markSpaUnitAsUnpaidDebt(fitgoUnit);
          } else {
            fitgoPtPaidDayClient.add(dayClient);
          }
          units.push(fitgoUnit);
        }
      }
    }

    // ── PT from 1C class docs (block/package → unitPriceMinor = blockPrice/N) ─
    // SOLARIUM never enters trainer payroll (admin % of paid solarium sales only).
    const onexPt = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        kind: 'PT',
        status: { not: 'CANCELLED' },
        isActive: true,
        startAt: { gte: fromD, lte: toD },
        ...performerOr,
      },
      include: { members: true },
      orderBy: { startAt: 'asc' },
    });
    // SPA-like PT rows (massage stored as kind=PT) share pack-day counts.
    for (const [k, n] of buildPacksSameDayMap(
      onexPt.flatMap((o) =>
        o.members
          .filter((m) => !m.cancelled)
          .map((m) => ({
            clientName: m.clientName,
            paymentBasis: m.paymentBasis,
            packageDocId: m.packageDocId,
          })),
      ),
    )) {
      spaPacksSameDay.set(k, Math.max(spaPacksSameDay.get(k) ?? 0, n));
    }
    // Load sales early: skip multi-visit packs in sale pay; also fill unit = sale/N
    // when class members lack packageAmount (legacy sync).
    const trainerPtSales =
      performer && needsPtSales
        ? await this.loadTrainerPtSalesForPeriod(clubId, from, to)
        : [];
    const coveredSaleDays = new Set<string>();
    for (const o of onexPt) {
      if (o.startAt.getTime() > Date.now()) continue;
      const key = onexSessionKey(o.externalId);
      remarkKeys.push(key);
      const primary = o.members.find((m) => !m.cancelled) ?? o.members[0];
      const serviceExternalIdEarly = o.serviceExternalId ?? undefined;
      const bioimpedanceEarly = isSpaAllSportsBioimpedance({
        serviceExternalId: serviceExternalIdEarly,
        title: o.title,
      });
      // Free AllSports биоимпеданс: never treat as gift PT even if basis has «беспл.»
      const payment = bioimpedanceEarly
        ? 'PARTNER'
        : inferPaymentFromBasis(primary?.paymentBasis);
      const paySource = (primary?.paySource ?? '').toUpperCase();
      let matched = await this.prisma.personalTrainingBooking.findFirst({
        where: {
          trainerId: performerId,
          OR: [
            { crmDocRef: o.externalId },
            ...(o.number ? [{ crmDocRef: o.number }] : []),
            ...(o.externalId
              ? [{ linkedDocExternalId: o.externalId }]
              : []),
            ...(o.number ? [{ linkedDocExternalId: o.number }] : []),
          ],
        },
        include: { client: true },
      });
      if (!matched && ptControlOn && fitgoPtControlIds.size > 0) {
        const dayStart = new Date(o.startAt);
        dayStart.setHours(0, 0, 0, 0);
        const dayEnd = new Date(o.startAt);
        dayEnd.setHours(23, 59, 59, 999);
        const byDay = await this.prisma.personalTrainingBooking.findMany({
          where: {
            trainerId: performerId,
            id: { in: [...fitgoPtControlIds] },
            startAt: { gte: dayStart, lte: dayEnd },
            status: {
              in: [
                PersonalBookingStatus.CONFIRMED,
                PersonalBookingStatus.COMPLETED,
              ],
            },
          },
          include: { client: true },
        });
        if (byDay.length === 1) {
          matched = byDay[0]!;
        } else {
          const windowMs = 3 * 60_000;
          const byTime = byDay.find(
            (b) =>
              Math.abs(b.startAt.getTime() - o.startAt.getTime()) <= windowMs,
          );
          if (byTime) matched = byTime;
        }
      }
      // trainer_pt_control owns this session — paid via FitGO unit above (or waiting).
      if (ptControlOn && matched && fitgoPtControlIds.has(matched.id)) {
        continue;
      }
      const isGift =
        !bioimpedanceEarly &&
        (payment === 'GIFT' ||
          matched?.isComplimentary === true ||
          isComplimentarySessionTitle(o.title) ||
          isComplimentarySessionTitle(primary?.paymentBasis));
      const writeOffOriginEarly = classifyPtSessionOrigin({
        paymentBasis: primary?.paymentBasis,
        sessionTitle: o.title,
        packageQty: primary?.packageQty,
        isComplimentary: isGift,
      });
      const isServiceBlockEarly = writeOffOriginEarly === 'BLOCK';
      const asSpaEarly =
        isSpecialist &&
        (bioimpedanceEarly || isSpaLikeSessionTitle(o.title));
      const spaBlockHasPackageAmountEarly =
        (primary?.packageAmountMinor ?? 0) > 0;
      // SPA-like block as PT: ignore bare 1C catalog unit (same as kind=SPA).
      let unitFromPackage =
        asSpaEarly &&
        isServiceBlockEarly &&
        !spaBlockHasPackageAmountEarly
          ? undefined
          : resolvePackageUnitPriceMinor({
              unitPriceMinor: primary?.unitPriceMinor,
              packageAmountMinor: primary?.packageAmountMinor,
              packageQty: primary?.packageQty,
              paymentBasis: primary?.paymentBasis,
              sessionTitle: o.title,
            });
      let packSaleExt: string | undefined;
      let packSaleAt: string | undefined;
      // PT training packs: ClubRevenue sale/N. SPA-like massage stored as PT:
      // skip umbrella pack match (same as kind=SPA path).
      if (primary?.clientName && !(asSpaEarly && isServiceBlockEarly)) {
        const packMatch = matchPackSaleForUnitPrice(
          packSalesForUnit,
          primary.clientName,
          primary.paymentBasis,
          o.title,
        );
        if (packMatch) {
          unitFromPackage = packMatch.unitPriceMinor;
          packSaleExt = packMatch.externalId;
          packSaleAt = packMatch.occurredAt;
        }
      }
      const packDateIso = extractPackDateIsoFromBasis(primary?.paymentBasis);
      // Package/block write-offs pay from unit price; one-time cash sales pay via sale lines below
      const isPackage = paySource === 'PACKAGE' || payment === 'QUOTA';
      const trusted =
        paymentCountsForVolume(payment) &&
        (isGift ||
          (isPackage && paymentCountsForMoney(payment)) ||
          (!isPackage &&
            paySource !== 'SALE' &&
            paymentCountsForMoney(payment) &&
            (unitFromPackage != null || (matched?.priceMinor ?? 0) > 0)));
      const priceMinor = isGift
        ? 0
        : asSpaEarly && isServiceBlockEarly
          ? unitFromPackage
          : (unitFromPackage ?? matched?.priceMinor ?? undefined);
      const roomTitle = o.roomTitle ?? undefined;
      const roomKey = resolveGroupRoomKey(roomTitle);
      const serviceExternalId = serviceExternalIdEarly;
      const isPtAllSports = isPtAllSportsSession({
        serviceExternalId,
        title: o.title,
      });
      const isReformerPersonal =
        isReformerPersonalNomenclature(
          o.title,
          serviceExternalId,
          payrollSegments,
        ) || roomKey === 'REFORMER';
      // 1C often stores massage / биоимпеданс as kind=PT — pay via SPA scheme.
      const asSpa =
        isSpecialist &&
        !isReformerPersonal &&
        (bioimpedanceEarly || isSpaLikeSessionTitle(o.title));
      const bioimpedance = asSpa && bioimpedanceEarly;
      const writeOffOrigin = writeOffOriginEarly;
      const isServiceBlock = writeOffOrigin === 'BLOCK';
      let spaPriceMinor = priceMinor;
      let spaBlockPriceSource: WorkUnit['spaBlockPriceSource'];
      let trustBand: WorkUnit['trustBand'] = 'GREEN';
      if (
        asSpa &&
        isServiceBlock &&
        !bioimpedance &&
        !isGift &&
        primary?.clientName
      ) {
        const clientKey = `${primary.clientName
          .trim()
          .toLowerCase()
          .replace(/ё/g, 'е')
          .replace(/\s+/g, ' ')}|${packDateIso ?? ''}`;
        const catalogUnitMinor = await resolveSpaCatalogCached(
          serviceExternalId,
          undefined,
        );
        const blockMatch = resolveSpaBlockUnitPrice({
          sales: spaBlockSales,
          clientName: primary.clientName,
          paymentBasis: primary.paymentBasis,
          sessionTitle: o.title,
          packsSameDay: spaPacksSameDay.get(clientKey) ?? 1,
          catalogUnitMinor,
          serviceExternalId,
        });
        if (blockMatch?.source === 'SALE') {
          spaPriceMinor = blockMatch.unitPriceMinor;
          spaBlockPriceSource = 'SALE';
          packSaleExt = blockMatch.externalId ?? packSaleExt;
          packSaleAt = blockMatch.occurredAt ?? packSaleAt;
        } else if (
          !(spaPriceMinor != null && spaPriceMinor > 0) &&
          blockMatch
        ) {
          spaPriceMinor = blockMatch.unitPriceMinor;
          spaBlockPriceSource = blockMatch.source;
          trustBand = 'AMBER';
        }
      }
      // VIP-included → spaQuotaRates. Ignore catalog unitPrice from 1C (else %).
      const isMembershipQuota =
        asSpa &&
        isSpaVipMembershipQuota({
          writeOffOrigin,
          sessionTitle: o.title,
          payment,
          paySource: primary?.paySource,
          isServiceBlock,
          bioimpedance: Boolean(bioimpedance),
        });
      if (isMembershipQuota) {
        spaPriceMinor = 0;
      }
      const packageTitleSuffix = isMembershipQuota
        ? ' (абонемент)'
        : isServiceBlock
          ? ' (блок)'
          : ' (абонемент)';
      const ptSpaTrusted = Boolean(
        asSpa ? paymentCountsForMoney(payment) || bioimpedance : trusted,
      );
      const ptSpaUnit: WorkUnit = {
        id: matched?.id ?? `onex:${o.id}`,
        kind: asSpa ? 'SPA' : 'PT',
        performerId,
        title: isGift
          ? 'Подарочная ПТ'
          : isPackage
            ? `${o.title || (asSpa ? 'SPA' : 'ПТ')}${packageTitleSuffix}`
            : o.title || (asSpa ? 'SPA' : 'Персональная тренировка'),
        occurredAt: o.startAt.toISOString(),
        quantity: 1,
        priceMinor: asSpa ? spaPriceMinor : priceMinor,
        isComplimentary: isGift,
        trustBand,
        trustResolution: 'NONE',
        payrollTrusted: ptSpaTrusted,
        clientName:
          primary?.clientName ??
          (matched
            ? `${matched.client.lastName} ${matched.client.firstName}`.trim()
            : undefined),
        sessionId: o.id,
        sessionKey: key,
        roomTitle: asSpa ? undefined : roomTitle,
        roomKey: asSpa ? undefined : roomKey,
        serviceExternalId,
        isAsd: asSpa
          ? false
          : isAsdGroupSession({
              serviceExternalId,
              title: o.title,
            }),
        isPtAllSports: asSpa ? false : isPtAllSports,
        isReformerPersonal: asSpa ? false : isReformerPersonal,
        isSpaAllSportsBioimpedance: bioimpedance || undefined,
        spaMembershipQuota: asSpa ? isMembershipQuota || undefined : undefined,
        spaBlockPriceSource: asSpa ? spaBlockPriceSource : undefined,
        saleExternalId: packSaleExt || undefined,
        saleOccurredAt:
          packSaleAt ||
          (packDateIso ? `${packDateIso}T12:00:00.000Z` : undefined),
      };
      if (!ptSpaTrusted && !isGift) {
        pushWorkUnitTrust(
          ptSpaUnit,
          'RED',
          payment === 'DEBT'
            ? 'Долг, в расчёт не входит'
            : 'Оплата не в расчёте',
        );
      } else if (o.status !== 'COMPLETED') {
        const memberAttended =
          primary?.attendance === 'ATTENDED' ||
          (o.attendedCount ?? 0) > 0 ||
          (o.headerAttendedCount ?? 0) > 0;
        if (!memberAttended && !isGift) {
          ptSpaUnit.payrollTrusted = false;
          pushWorkUnitTrust(
            ptSpaUnit,
            'AMBER',
            'Статус в 1С: Запланировано (не Выполнено)',
          );
        }
      }
      // Personal reformer before pay-on-payment epoch: already settled as debt.
      if (isReformerPersonal && isBeforePayOnPaymentEpoch(o.startAt)) {
        continue;
      }
      units.push(ptSpaUnit);
      if (
        trusted &&
        !asSpa &&
        isPackage &&
        (priceMinor ?? 0) > 0 &&
        primary?.clientName
      ) {
        coveredSaleDays.add(
          `${clubDayIso(o.startAt)}|${primary.clientName.trim().toLowerCase()}`,
        );
      }
    }

    // ── One-time PT from 1C sale lines (Исполнитель + сумма) × PT% ───────────
    // Match by employeeCode (1C) — User.externalId is often empty for trainers.
    // «Занятие с тренером ALL SPORTS»: fixed ptAllSportsRateMinor (not PT%),
    // when sold in 1C with Исполнитель — even if amount is 0 (partner).
    const ptSaleUnitKeys = new Map<string, string>();
    const seenPtSaleUnits = new Set<string>();
    // Only units that already earn the ALL SPORTS fix (trusted, not gift).
    const coveredAllSportsKeys = new Set(
      units
        .filter(
          (u) =>
            u.kind === 'PT' &&
            u.isPtAllSports &&
            u.payrollTrusted &&
            !u.isComplimentary,
        )
        .map((u) => {
          const day = clubDayIso(u.occurredAt);
          const client = (u.clientName ?? '').trim().toLowerCase();
          return `${day}|${client}`;
        }),
    );
    for (const sale of trainerPtSales) {
      if (!saleMatchesTrainer(sale, performerCodes, performerName)) continue;
      const isPaid = (sale.paymentStatus ?? '').toUpperCase() === 'PAID';
      const amountMinor = Math.round((Number(sale.amount) || 0) * 100);
      const isPtAllSports = isPtAllSportsSession({
        title: sale.serviceName,
        serviceName: sale.serviceName,
      });
      // Ordinary paid one-shots need money; ALL SPORTS pays the profile fix even at 0 BYN.
      // Unpaid (DEBT) still appear as «не в ЗП» — same idea as SPA debt stubs.
      if (isPaid && !isPtAllSports && amountMinor <= 0) continue;
      const day = sale.occurredAt ? clubDayIso(sale.occurredAt) : '';
      const clientNorm = (sale.clientName ?? '').trim().toLowerCase();
      const clientKey = `${day}|${clientNorm}`;
      if (isPaid && coveredSaleDays.has(clientKey)) continue;
      if (isPaid && isPtAllSports && coveredAllSportsKeys.has(clientKey)) continue;
      // Multi-visit packs (N ПТ, реформер N, …) — only conducted write-offs.
      if (!isPtAllSports && isMultiVisitPackSale(sale.serviceName, sale.quantity))
        continue;
      // Massage / SPA one-shots are paid via SPA scheme, not PT%.
      if (isSpaLikeSessionTitle(sale.serviceName)) continue;
      // «Делай тело» etc. — paid via GROUP paid-visit ladder, not ptsale.
      if (isPaidVisitGroupSession({ title: sale.serviceName })) continue;

      const aliases = ptDocIdAliases({
        externalId: sale.externalId,
        docRef: sale.docRef,
      });
      if (ptControlOn && isPaid) {
        if (fitgoPtPaidDayClient.has(clientKey)) continue;
        if (aliases.some((a) => fitgoLinkedPtDocIds.has(a))) continue;
      }

      // Unpaid: overlay debt onto FitGO / Onex twin when present (no double row).
      if (!isPaid) {
        const existing = units.find(
          (u) =>
            u.kind === 'PT' &&
            clubDayIso(u.occurredAt) === day &&
            (u.clientName ?? '').trim().toLowerCase() === clientNorm,
        );
        if (existing) {
          markSpaUnitAsUnpaidDebt(existing);
          if (!existing.saleExternalId) {
            existing.saleExternalId =
              (sale.externalId || sale.docRef || '').trim() || undefined;
          }
          if ((existing.priceMinor ?? 0) <= 0 && amountMinor > 0) {
            existing.priceMinor = amountMinor;
          }
          continue;
        }
        if (ptControlOn && aliases.some((a) => fitgoLinkedPtDocIds.has(a))) {
          // FitGO owns the doc but unit was not emitted (not eligible) — skip twin.
          continue;
        }
      }

      const docKey =
        trainerPtSaleDocKey(sale) ||
        sale.externalId ||
        `${day}-${sale.clientName}`;
      const unitId = `ptsale:${docKey}`;
      if (seenPtSaleUnits.has(unitId)) continue;
      seenPtSaleUnits.add(unitId);
      const sk = saleSessionKey('PT', docKey);
      remarkKeys.push(sk);
      const isReformerPersonal = isReformerPersonalNomenclature(
        sale.serviceName,
        null,
        payrollSegments,
      );
      const ptSaleUnit: WorkUnit = {
        id: unitId,
        kind: 'PT',
        performerId,
        title: `${sale.serviceName || 'Разовая ПТ'} (продажа)`,
        occurredAt: sale.occurredAt?.includes('T')
          ? sale.occurredAt
          : `${day}T12:00:00.000Z`,
        quantity: 1,
        priceMinor: amountMinor > 0 ? amountMinor : undefined,
        trustBand: isPaid ? 'GREEN' : 'RED',
        trustResolution: 'NONE',
        payrollTrusted: isPaid,
        clientName: sale.clientName,
        isPtAllSports,
        isReformerPersonal: isPtAllSports ? false : isReformerPersonal,
        sessionKey: sk,
        saleExternalId:
          (sale.externalId || sale.docRef || docKey || '').trim() || undefined,
      };
      if (!isPaid) {
        markSpaUnitAsUnpaidDebt(ptSaleUnit);
      }
      units.push(ptSaleUnit);
      ptSaleUnitKeys.set(unitId, sk);
      if (isPaid && isPtAllSports) coveredAllSportsKeys.add(clientKey);
    }

    // One-shot PT is paid from sale lines; Onex SALE write-offs stay untrusted
    // twins — drop them when a ptsale (paid or debt) covers the same day+client
    // so «Не в ЗП» is not flooded with duplicates of paid sales.
    const ptSaleDayClients = new Set(
      units
        .filter((u) => u.kind === 'PT' && String(u.id).startsWith('ptsale:'))
        .map(
          (u) =>
            `${clubDayIso(u.occurredAt)}|${(u.clientName ?? '').trim().toLowerCase()}`,
        ),
    );
    if (ptSaleDayClients.size > 0) {
      for (let i = units.length - 1; i >= 0; i--) {
        const u = units[i]!;
        if (u.kind !== 'PT' || u.payrollTrusted) continue;
        if (String(u.id).startsWith('ptsale:')) continue;
        const key = `${clubDayIso(u.occurredAt)}|${(u.clientName ?? '').trim().toLowerCase()}`;
        if (ptSaleDayClients.has(key)) units.splice(i, 1);
      }
    }

    // ── PT late debt pay: earn in payment month (control keeps sale day) ──
    if (needsPtSales && performer) {
      await this.applyPtLateDebtPayToUnits({
        clubId,
        performerId,
        fromD,
        toD,
        units,
        performerCodes,
        performerName,
        remarkKeys,
      });
    }

    // ── GROUP from journal + Onex fallback (dedupe) ─────────────────────────
    await this.groupSessions.promoteAutoReady(clubId, fromD, toD);

    const groups = await this.prisma.groupClassSession.findMany({
      where: {
        clubId,
        trainerId: performerId,
        startAt: { gte: fromD, lte: toD },
        status: {
          in: [
            GroupClassSessionStatus.AUTO_READY,
            GroupClassSessionStatus.APPROVED,
            GroupClassSessionStatus.LOCKED,
          ],
        },
      },
      orderBy: { startAt: 'asc' },
    });
    for (const s of groups) {
      const key = onexSessionKey(s.appointmentId);
      remarkKeys.push(key);
      const qty = s.approvedAttendedCount ?? 0;
      const trusted =
        qty > 0 &&
        (s.status === GroupClassSessionStatus.APPROVED ||
          s.status === GroupClassSessionStatus.AUTO_READY ||
          s.status === GroupClassSessionStatus.LOCKED);
      const roomTitle = s.roomTitle ?? undefined;
      const serviceExternalId = s.serviceExternalId ?? undefined;
      units.push({
        id: s.id,
        kind: 'GROUP',
        performerId,
        title: s.title,
        occurredAt: s.startAt.toISOString(),
        quantity: qty,
        trustBand: 'GREEN',
        trustResolution: 'NONE',
        payrollTrusted: Boolean(trusted),
        sessionId: s.id,
        sessionKey: key,
        roomTitle,
        roomKey: resolveGroupRoomKey(roomTitle),
        serviceExternalId,
        isAsd: isAsdGroupSession({
          serviceExternalId,
          title: s.title,
        }),
        isPaidVisitGroup: isPaidVisitGroupSession({
          serviceExternalId,
          title: s.title,
        }),
      });
    }

    if (performer) {
      const seenAppt = new Set(groups.map((g) => g.appointmentId));
      const onex = await this.prisma.onexClassSession.findMany({
        where: {
          clubId,
          kind: 'GROUP',
          status: 'COMPLETED',
          isActive: true,
          startAt: { gte: fromD, lte: toD },
          ...performerOr,
        },
        orderBy: { startAt: 'asc' },
      });
      for (const o of onex) {
        if (seenAppt.has(o.externalId)) continue;
        const qty = Math.max(o.attendedCount, o.headerAttendedCount ?? 0);
        if (qty <= 0) continue;
        const key = onexSessionKey(o.externalId);
        remarkKeys.push(key);
        const roomTitle = o.roomTitle ?? undefined;
        const serviceExternalId = o.serviceExternalId ?? undefined;
        units.push({
          id: `onex:${o.id}`,
          kind: 'GROUP',
          performerId,
          title: o.title,
          occurredAt: o.startAt.toISOString(),
          quantity: qty,
          trustBand: 'GREEN',
          trustResolution: 'NONE',
          payrollTrusted: true,
          sessionId: o.id,
          sessionKey: key,
          roomTitle,
          roomKey: resolveGroupRoomKey(roomTitle),
          serviceExternalId,
          isAsd: isAsdGroupSession({
            serviceExternalId,
            title: o.title,
          }),
          isPaidVisitGroup: isPaidVisitGroupSession({
            serviceExternalId,
            title: o.title,
          }),
        });
      }
    }

    await this.enrichPaidVisitGroupUnits(clubId, units, groups);

    // Open / excluded remarks hold payroll; GROUP needs dual approval
    const uniqueRemarkKeys = [...new Set(remarkKeys)];
    const [openKeys, excludedKeys] = await Promise.all([
      this.bookingControl.openRemarkKeys(clubId, uniqueRemarkKeys),
      this.bookingControl.excludedRemarkKeys(clubId, uniqueRemarkKeys),
    ]);
    const approvedGroupKeys =
      await this.bookingControl.approvedGroupSessionKeys(
        clubId,
        uniqueRemarkKeys,
      );
    const unitKey = new Map<string, string>();
    for (const [id, sk] of ptSaleUnitKeys) unitKey.set(id, sk);
    for (const o of onexSpa) {
      const sk = onexSessionKey(o.externalId);
      unitKey.set(`onex:${o.id}`, sk);
      for (const u of units) {
        if (u.kind === 'SPA' && u.sessionId === o.id) unitKey.set(u.id, sk);
      }
    }
    for (const o of onexPt) {
      const sk = onexSessionKey(o.externalId);
      unitKey.set(`onex:${o.id}`, sk);
      for (const u of units) {
        if (u.kind === 'PT' && u.sessionId === o.id) unitKey.set(u.id, sk);
      }
    }
    for (const g of groups) {
      unitKey.set(g.id, onexSessionKey(g.appointmentId));
    }
    const onexGroupIds = units
      .filter((u) => u.kind === 'GROUP' && String(u.id).startsWith('onex:'))
      .map((u) => u.sessionId!)
      .filter(Boolean);
    if (onexGroupIds.length) {
      const onexGroupRows = await this.prisma.onexClassSession.findMany({
        where: { id: { in: onexGroupIds } },
        select: { id: true, externalId: true },
      });
      for (const o of onexGroupRows) {
        unitKey.set(`onex:${o.id}`, onexSessionKey(o.externalId));
      }
    }

    // ── Reconcile with Booking Control («В расчет ЗП») ─────────────────────
    // Both screens must use one shared source of truth so numbers always match.
    // Every session counted in «В расчет ЗП» must appear in payroll lines,
    // or be shown in «Требует внимания» / «Не в ЗП» with a clear reason. Never silently drop a session.
    try {
      const controlItems = await this.bookingControl.list(clubId, {
        from,
        to,
        performerId,
        skipExternal: true,
      });
      const nowMs = Date.now();
      const inPayrollItems = controlItems.filter((i) =>
        bookingControlInPayrollCalc(i, nowMs),
      );

      if (inPayrollItems.length > 0) {
        const representedKeys = new Set<string>();
        for (const u of units) {
          if (u.sessionKey?.trim()) representedKeys.add(u.sessionKey.trim());
          if (u.id?.trim()) representedKeys.add(u.id.trim());
          if (u.sessionId?.trim()) {
            representedKeys.add(u.sessionId.trim());
            representedKeys.add(onexSessionKey(u.sessionId.trim()));
          }
          if (u.saleExternalId?.trim()) {
            representedKeys.add(u.saleExternalId.trim());
          }
        }

        for (const item of inPayrollItems) {
          const itemKey = item.sessionKey?.trim();
          const itemFitgoId = item.fitgoBookingId?.trim();
          const itemOnexId = itemKey?.startsWith('1c:')
            ? itemKey.slice(3)
            : undefined;

          const isRepresented =
            (itemKey && representedKeys.has(itemKey)) ||
            (itemFitgoId && representedKeys.has(itemFitgoId)) ||
            (itemOnexId && representedKeys.has(itemOnexId)) ||
            (itemFitgoId &&
              representedKeys.has(fitgoSessionKey('SPA', itemFitgoId))) ||
            (itemFitgoId &&
              representedKeys.has(fitgoSessionKey('PT', itemFitgoId)));

          if (isRepresented) continue;

          // Missing session from Booking Control «В расчет ЗП»: add to work units!
          const isQuota =
            item.payment === 'QUOTA' ||
            isMembershipIncludedSpaTitle(item.title) ||
            /\(абонемент\)/i.test(item.title);
          const isGift = item.payment === 'GIFT';
          const isBio = isSpaAllSportsBioimpedance({ title: item.title });

          const titleWithSuffix =
            isQuota && !item.title.includes('(абонемент)')
              ? `${item.title} (абонемент)`
              : item.title || 'SPA';

          const reconciledUnit: WorkUnit = {
            id: itemFitgoId ?? itemKey ?? `ctrl:${Date.now()}`,
            kind:
              item.kind === 'PT' && !isSpaLikeSessionTitle(item.title)
                ? 'PT'
                : 'SPA',
            performerId,
            title: titleWithSuffix,
            occurredAt: item.startAt,
            quantity: item.arrivedCount > 0 ? item.arrivedCount : 1,
            priceMinor:
              isQuota || isGift || isBio ? 0 : (item.priceMinor ?? 0),
            trustBand: 'GREEN',
            trustResolution: 'NONE',
            payrollTrusted: true,
            clientName: item.clientName,
            sessionId: itemOnexId,
            sessionKey: itemKey,
            isComplimentary: isGift || undefined,
            spaMembershipQuota: isQuota || undefined,
            partnerSource:
              item.payment === 'PARTNER' || isBio ? 'ALLSPORTS' : undefined,
            isSpaAllSportsBioimpedance: isBio || undefined,
            trustHints: ['В расчёте (контроль занятий)'],
          };

          units.push(reconciledUnit);
          if (itemKey) {
            representedKeys.add(itemKey);
            unitKey.set(reconciledUnit.id, itemKey);
          }
          if (itemFitgoId) representedKeys.add(itemFitgoId);
          if (itemOnexId) representedKeys.add(itemOnexId);
        }
      }
    } catch {
      // Best-effort: keep raw units if control list fails
    }

    for (const u of units) {
      const sk = unitKey.get(u.id) ?? u.sessionKey;
      if (sk && !u.sessionKey) u.sessionKey = sk;
      const remarkAliases = [sk, u.sessionKey].filter(
        (k): k is string => Boolean(k),
      );
      if (
        u.kind === 'SPA' &&
        u.id &&
        !String(u.id).startsWith('onex:') &&
        !String(u.id).startsWith('revbio:') &&
        !String(u.id).startsWith('debt:')
      ) {
        remarkAliases.push(fitgoSessionKey('SPA', u.id));
      }
      if (remarkAliases.some((k) => excludedKeys.has(k))) {
        u.payrollTrusted = false;
        pushWorkUnitTrust(u, 'RED', PAYROLL_EXCLUDED_HINT);
      } else if (remarkAliases.some((k) => openKeys.has(k))) {
        u.payrollTrusted = false;
        pushWorkUnitTrust(u, 'RED', 'Открыто замечание');
      }
      if (u.kind === 'GROUP') {
        if (!sk || !approvedGroupKeys.has(sk)) {
          u.payrollTrusted = false;
          pushWorkUnitTrust(u, 'AMBER', 'Групповое не подтверждено');
        }
      }
    }

    // SPA dual-approve stays in Контроль for ops, but does not gate ЗП:
    // completed 1C visits must pay unless an open remark holds them (above).
    for (const u of units) {
      if (u.kind === 'SPA' && workUnitIsSpaPartnerBio(u)) {
        u.isSpaAllSportsBioimpedance = true;
      }
      finalizeWorkUnitTrust(u);
    }

    return units.sort(
      (a, b) =>
        new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    );
  }

  /**
   * SPA debt settled after the visit month: demote visit-month earn and emit
   * one trusted unit in the payment month (rate day = club day of paidAt).
   */
  private async applySpaLateDebtPayToUnits(input: {
    clubId: string;
    performerId: string;
    from: string;
    to: string;
    fromD: Date;
    toD: Date;
    units: WorkUnit[];
    performerCodes: string[];
    performerName: string;
    spaPaidViaOnex: Set<string>;
    spaVisitSaleLines: Set<string>;
    remarkKeys: string[];
  }): Promise<void> {
    const {
      clubId,
      performerId,
      fromD,
      toD,
      units,
      performerCodes,
      performerName,
      spaPaidViaOnex,
      spaVisitSaleLines,
      remarkKeys,
    } = input;

    const isRetailSpaProduct = (product: string, productExternalId?: string | null) => {
      if (!isSpaLikeSessionTitle(product)) return false;
      if (isMultiVisitPackSale(product)) return false;
      if (
        isSpaAllSportsBioimpedance({
          serviceExternalId: productExternalId,
          title: product,
        })
      ) {
        return false;
      }
      return true;
    };

    const skipSpaLateUnit = (u: WorkUnit) =>
      u.kind !== 'SPA' ||
      Boolean(u.spaMembershipQuota) ||
      Boolean(u.isSpaAllSportsBioimpedance) ||
      Boolean(u.spaBlockPriceSource) ||
      /\(блок\)\s*$/i.test(u.title ?? '') ||
      /\(абонемент\)/i.test(u.title ?? '');

    const paidAtNoonIso = (paidAt: Date) =>
      dateOnly(clubDayIso(paidAt)).toISOString();

    const toCandidate = (
      sale: {
        id?: string;
        externalId?: string | null;
        documentId?: string | null;
        occurredAt: Date;
        paidAt?: Date | null;
        productName?: string | null;
        productExternalId?: string | null;
        clientExternalId?: string | null;
        clientName?: string | null;
        performerExternalId?: string | null;
        performerName?: string | null;
        saleAmount?: number | null;
        paidAmount?: number | null;
        operationType?: string | null;
        cash?: number | null;
        card?: number | null;
        cashless?: number | null;
        personalAccount?: number | null;
      },
      paidAt: Date,
    ): SpaSaleCandidate | null => {
      const product = sale.productName ?? '';
      if (!isRetailSpaProduct(product, sale.productExternalId)) return null;
      if (!revenueMatchesSpaPerformer(sale, performerCodes, performerName)) {
        return null;
      }
      if (isPlaceholderClassEmployeeName(sale.performerName)) return null;
      if (!sale.performerName?.trim() && !sale.performerExternalId?.trim()) {
        return null;
      }
      return {
        externalId: sale.externalId || sale.id || '',
        documentId: sale.documentId,
        occurredAt: sale.occurredAt,
        paidAt,
        productName: product,
        productExternalId: sale.productExternalId,
        clientExternalId: sale.clientExternalId,
        clientName: sale.clientName,
        performerExternalId: sale.performerExternalId,
        performerName: sale.performerName,
        saleAmount: Number(sale.saleAmount) || 0,
        paidAmount: Number(sale.paidAmount) || 0,
        operationType: sale.operationType ?? 'sale',
        cash: sale.cash,
        card: sale.card,
        cashless: sale.cashless,
        personalAccount: sale.personalAccount,
      };
    };

    const lastName = performerName.trim().split(/\s+/)[0] ?? '';
    const performerRevenueOr: Array<Record<string, unknown>> = [];
    if (performerCodes.length > 0) {
      performerRevenueOr.push({ performerExternalId: { in: performerCodes } });
      performerRevenueOr.push({ employeeExternalId: { in: performerCodes } });
    }
    if (lastName) {
      performerRevenueOr.push({
        performerName: { contains: lastName, mode: 'insensitive' },
      });
      performerRevenueOr.push({
        employeeName: { contains: lastName, mode: 'insensitive' },
      });
    }
    const performerScope =
      performerRevenueOr.length > 0 ? { OR: performerRevenueOr } : {};

    const exactPaidAt = (
      map: Map<string, Date>,
      ...ids: Array<string | null | undefined>
    ): Date | undefined => {
      for (const id of ids) {
        const t = id?.trim();
        if (t && map.has(t)) return map.get(t);
      }
      return undefined;
    };

    // ── Demote visit-month earn when settled after this period ─────────────
    const afterPayRows = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        isActive: true,
        paidAt: { gt: toD },
        ...performerScope,
      },
    });
    const afterPayIds = [
      ...new Set(
        afterPayRows
          .flatMap((r) => [r.documentId?.trim(), r.externalId?.trim()])
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const paidAtAfterByBasis = new Map<string, Date>();
    for (const r of afterPayRows) {
      if (!r.paidAt || r.paidAt.getTime() <= toD.getTime()) continue;
      for (const id of [r.documentId?.trim(), r.externalId?.trim()]) {
        if (!id) continue;
        const prev = paidAtAfterByBasis.get(id);
        if (!prev || r.paidAt > prev) paidAtAfterByBasis.set(id, r.paidAt);
      }
    }
    const afterAnchors =
      afterPayIds.length === 0
        ? []
        : await this.prisma.clubRevenueEntry.findMany({
            where: {
              clubId,
              isActive: true,
              occurredAt: { lte: toD },
              operationType: { in: ['sale', 'unpaid', 'debt_writeoff'] },
              OR: [
                { documentId: { in: afterPayIds } },
                { externalId: { in: afterPayIds } },
              ],
            },
          });
    const demoteCandidates: SpaSaleCandidate[] = [];
    for (const sale of afterAnchors) {
      const paidAt = exactPaidAt(
        paidAtAfterByBasis,
        preferredSaleBasisId({
          externalId: sale.externalId,
          documentId: sale.documentId,
        }),
        sale.externalId,
        sale.documentId,
      );
      if (!paidAt || paidAt.getTime() <= toD.getTime()) continue;
      const c = toCandidate(sale, paidAt);
      if (c) demoteCandidates.push(c);
    }
    for (const sale of afterPayRows) {
      if (!sale.occurredAt || sale.occurredAt.getTime() > toD.getTime()) continue;
      if (!sale.paidAt || sale.paidAt.getTime() <= toD.getTime()) continue;
      const c = toCandidate(sale, sale.paidAt);
      if (c) demoteCandidates.push(c);
    }
    const demoteCollapsed = collapseSpaSalesByLine(demoteCandidates);
    const demoteBySaleId = new Map<string, Date>();
    const demoteVisits: Array<{
      clientName?: string | null;
      productName?: string | null;
      visitDay: string;
      paidAt: Date;
    }> = [];
    for (const sale of demoteCollapsed) {
      const debtWriteOff =
        (sale.operationType ?? '').toLowerCase() === 'debt_writeoff';
      if (!saleIsPaid(sale) && !debtWriteOff) continue;
      const paidAt = sale.paidAt;
      if (!paidAt || paidAt.getTime() <= toD.getTime()) continue;
      for (const id of [
        sale.externalId?.trim(),
        sale.documentId?.trim(),
        preferredSaleBasisId({
          externalId: sale.externalId,
          documentId: sale.documentId ?? null,
        }),
      ]) {
        if (id) demoteBySaleId.set(id, paidAt);
      }
      demoteVisits.push({
        clientName: sale.clientName,
        productName: sale.productName,
        visitDay: clubDayIso(sale.occurredAt),
        paidAt,
      });
    }

    for (const u of units) {
      if (skipSpaLateUnit(u)) continue;
      let paidAt: Date | undefined;
      const saleExt = u.saleExternalId?.trim();
      if (saleExt) paidAt = demoteBySaleId.get(saleExt);
      if (!paidAt) {
        const unitDay = clubDayIso(u.occurredAt);
        const unitTitle = (u.title ?? '').replace(
          /\s*·\s*визит\s+\d{4}-\d{2}-\d{2}\s*$/i,
          '',
        );
        for (const v of demoteVisits) {
          if (v.visitDay !== unitDay) continue;
          if (!payrollClientNamesMatch(u.clientName, v.clientName)) continue;
          if (!serviceNamesMatch(unitTitle, v.productName)) continue;
          paidAt = v.paidAt;
          break;
        }
      }
      if (!paidAt) continue;
      u.payrollTrusted = false;
      u.earnMinor = undefined;
      u.ratePercent = undefined;
      pushWorkUnitTrust(
        u,
        'AMBER',
        `${PAYROLL_PAID_LATER_HINT_PREFIX}: ${clubDayIso(paidAt)}`,
      );
    }

    // ── Emit earn in payment month for older fully settled SPA debt ────────
    const lateRowsRaw = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        isActive: true,
        AND: [
          {
            OR: [
              { paidAt: { gte: fromD, lte: toD } },
              {
                operationType: 'debt_writeoff',
                occurredAt: { gte: fromD, lte: toD },
              },
            ],
          },
          ...(performerRevenueOr.length > 0
            ? [{ OR: performerRevenueOr }]
            : []),
        ],
      },
    });
    const lateRows = lateRowsRaw.filter((sale) =>
      isRetailSpaProduct(sale.productName ?? '', sale.productExternalId),
    );
    const payBasisIds = [
      ...new Set(
        lateRows
          .flatMap((r) => [r.documentId?.trim(), r.externalId?.trim()])
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const paidAtByBasis = new Map<string, Date>();
    for (const r of lateRows) {
      const at =
        r.paidAt ??
        ((r.operationType ?? '').toLowerCase() === 'debt_writeoff'
          ? r.occurredAt
          : null);
      if (!at || at < fromD || at > toD) continue;
      for (const id of [r.documentId?.trim(), r.externalId?.trim()]) {
        if (!id) continue;
        const prev = paidAtByBasis.get(id);
        if (!prev || at > prev) paidAtByBasis.set(id, at);
      }
    }

    const olderSales =
      payBasisIds.length === 0
        ? []
        : await this.prisma.clubRevenueEntry.findMany({
            where: {
              clubId,
              isActive: true,
              occurredAt: { lt: fromD },
              operationType: { in: ['sale', 'unpaid', 'debt_writeoff'] },
              OR: [
                { documentId: { in: payBasisIds } },
                { externalId: { in: payBasisIds } },
              ],
            },
          });

    const lateCandidates: SpaSaleCandidate[] = [];
    for (const sale of olderSales) {
      const paidAt = exactPaidAt(
        paidAtByBasis,
        preferredSaleBasisId({
          externalId: sale.externalId,
          documentId: sale.documentId,
        }),
        sale.externalId,
        sale.documentId,
      );
      if (!paidAt) continue;
      const c = toCandidate(sale, paidAt);
      if (c) lateCandidates.push(c);
    }
    for (const sale of lateRows) {
      if (!sale.occurredAt || sale.occurredAt.getTime() >= fromD.getTime()) {
        continue;
      }
      const paidAt =
        sale.paidAt ??
        ((sale.operationType ?? '').toLowerCase() === 'debt_writeoff'
          ? sale.occurredAt
          : null);
      if (!paidAt || paidAt < fromD || paidAt > toD) continue;
      const c = toCandidate(sale, paidAt);
      if (c) lateCandidates.push(c);
    }

    const collapsed = collapseSpaSalesByLine(lateCandidates);
    const emitDocIds = [
      ...new Set(
        collapsed
          .flatMap((s) => [s.externalId?.trim(), s.documentId?.trim()])
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const pushLateBookingUnit = async (docIds: string[]) => {
      if (docIds.length === 0) return;
      const lateBookings = await this.prisma.spaBooking.findMany({
        where: {
          clubId,
          specialistId: performerId,
          startAt: { lt: fromD },
          linkedSaleExternalId: { in: docIds },
          status: { not: 'CANCELLED' },
          paymentType: { not: 'QUOTA' },
          membershipPackageId: null,
        },
        include: { service: true, client: true },
      });
      for (const b of lateBookings) {
        if (isSpaStaffTimeBlock(b)) continue;
        const linked = b.linkedSaleExternalId?.trim();
        if (!linked) continue;
        if (
          spaPaidViaOnex.has(b.id) ||
          spaPaidViaOnex.has(`spalate:${linked}`) ||
          spaPaidViaOnex.has(`spalate:bk:${b.id}`)
        ) {
          continue;
        }
        if (
          units.some(
            (u) =>
              u.kind === 'SPA' &&
              u.payrollTrusted &&
              (u.saleExternalId?.trim() === linked ||
                String(u.id) === `spalate:bk:${b.id}`),
          )
        ) {
          continue;
        }
        const bioimpedance = isSpaAllSportsBioimpedance({
          serviceExternalId: b.service.externalId,
          title: b.service.name,
        });
        if (bioimpedance) continue;
        const paySale = collapsed.find(
          (s) =>
            s.externalId?.trim() === linked ||
            s.documentId?.trim() === linked,
        );
        const paidAt =
          paySale?.paidAt ??
          exactPaidAt(paidAtByBasis, linked) ??
          (paySale &&
          (paySale.operationType ?? '').toLowerCase() === 'debt_writeoff'
            ? paySale.occurredAt
            : null);
        if (!paidAt || paidAt < fromD || paidAt > toD) continue;
        if (paySale) {
          const debtWriteOff =
            (paySale.operationType ?? '').toLowerCase() === 'debt_writeoff';
          if (!saleIsPaid(paySale) && !debtWriteOff) continue;
        }
        const clientName = b.client
          ? `${b.client.lastName} ${b.client.firstName}`.trim()
          : b.guestName ?? undefined;
        const visitDay = clubDayIso(b.startAt);
        const unitId = `spalate:bk:${b.id}`;
        const priceMinor = b.priceMinor ?? b.service.priceMinor ?? undefined;
        if (!priceMinor || priceMinor <= 0) continue;
        const paidDay = clubDayIso(paidAt);
        units.push({
          id: unitId,
          kind: 'SPA',
          performerId,
          title: `${b.service.name} · визит ${visitDay}`,
          occurredAt: paidAtNoonIso(paidAt),
          quantity: 1,
          priceMinor,
          trustBand: 'GREEN',
          trustResolution: 'NONE',
          payrollTrusted: true,
          latePayPriorPeriod: true,
          visitDay,
          paidDay,
          clientName,
          serviceId: b.serviceId,
          serviceExternalId: b.service.externalId ?? undefined,
          sessionKey: fitgoSessionKey('SPA', unitId),
          saleExternalId: linked,
          saleOccurredAt: b.startAt.toISOString(),
          trustHints: [`Визит ${visitDay}, оплата ${paidDay}`],
        });
        remarkKeys.push(fitgoSessionKey('SPA', unitId));
        spaPaidViaOnex.add(unitId);
        spaPaidViaOnex.add(b.id);
        spaPaidViaOnex.add(`spalate:${linked}`);
      }
    };

    if (!collapsed.length) {
      await pushLateBookingUnit(payBasisIds);
      return;
    }

    const seenLate = new Set<string>();
    for (const sale of collapsed) {
      const product = sale.productName ?? '';
      const debtWriteOff =
        (sale.operationType ?? '').toLowerCase() === 'debt_writeoff';
      if (!saleIsPaid(sale) && !debtWriteOff) continue;
      const saleExt = sale.externalId?.trim();
      const docKey = preferredSaleBasisId({
        externalId: sale.externalId,
        documentId: sale.documentId ?? null,
      });
      const lineKey = spaSaleLineKey(sale);
      if (!lineKey || seenLate.has(lineKey)) continue;
      if (spaVisitSaleLines.has(lineKey)) continue;
      if (
        saleExt &&
        units.some(
          (u) =>
            u.kind === 'SPA' &&
            u.payrollTrusted &&
            u.saleExternalId?.trim() === saleExt &&
            !String(u.id).startsWith('spalate:'),
        )
      ) {
        continue;
      }
      if (
        saleExt &&
        (spaPaidViaOnex.has(`spalate:${saleExt}`) ||
          spaPaidViaOnex.has(`revsale:${lineKey}`))
      ) {
        continue;
      }
      const amountMajor = saleLineTotalMajor(sale) || saleAmountMajor(sale);
      if (amountMajor <= 0.009 && !debtWriteOff) continue;
      const paidAt =
        sale.paidAt ?? (debtWriteOff ? sale.occurredAt : null);
      if (!paidAt || paidAt < fromD || paidAt > toD) continue;
      const visitDay = clubDayIso(sale.occurredAt);
      const paidDay = clubDayIso(paidAt);
      const unitId = `spalate:${lineKey}`;
      if (spaPaidViaOnex.has(unitId)) continue;
      const priceMinor = Math.round(amountMajor * 100);
      units.push({
        id: unitId,
        kind: 'SPA',
        performerId,
        title: `${product || 'SPA'} · визит ${visitDay}`,
        occurredAt: paidAtNoonIso(paidAt),
        quantity: 1,
        priceMinor,
        trustBand: 'GREEN',
        trustResolution: 'NONE',
        payrollTrusted: true,
        latePayPriorPeriod: true,
        visitDay,
        paidDay,
        clientName: sale.clientName ?? undefined,
        serviceExternalId: sale.productExternalId ?? undefined,
        sessionKey: saleSessionKey('SPA', unitId),
        saleExternalId: saleExt || docKey,
        saleOccurredAt: sale.occurredAt.toISOString(),
        trustHints: [`Визит ${visitDay}, оплата ${paidDay}`],
      });
      remarkKeys.push(saleSessionKey('SPA', unitId));
      spaPaidViaOnex.add(unitId);
      if (saleExt) spaPaidViaOnex.add(`spalate:${saleExt}`);
      seenLate.add(lineKey);
      spaVisitSaleLines.add(lineKey);
    }

    await pushLateBookingUnit(emitDocIds);
  }

  /**
   * PT debt settled after the visit month: demote visit-month earn and emit
   * one trusted unit in the payment month. Control keeps sale-day via
   * resolvePtCashOccurredAt — this path is payroll-only (ptlate:…).
   */
  private async applyPtLateDebtPayToUnits(input: {
    clubId: string;
    performerId: string;
    fromD: Date;
    toD: Date;
    units: WorkUnit[];
    performerCodes: string[];
    performerName: string;
    remarkKeys: string[];
  }): Promise<void> {
    const {
      clubId,
      performerId,
      fromD,
      toD,
      units,
      performerCodes,
      performerName,
      remarkKeys,
    } = input;

    const isRetailPtProduct = (product: string) => {
      const looksPt =
        isLikelyTrainingProductName(product) ||
        /тренер|персональн|\bпт\b|занятие с/i.test(product);
      if (!looksPt) return false;
      if (isMultiVisitPackSale(product)) return false;
      if (isSpaLikeSessionTitle(product)) return false;
      if (isPaidVisitGroupSession({ title: product })) return false;
      return true;
    };

    const paidAtNoonIso = (paidAt: Date) =>
      dateOnly(clubDayIso(paidAt)).toISOString();

    const lastName = performerName.trim().split(/\s+/)[0] ?? '';
    const performerRevenueOr: Array<Record<string, unknown>> = [];
    if (performerCodes.length > 0) {
      performerRevenueOr.push({ performerExternalId: { in: performerCodes } });
      performerRevenueOr.push({ employeeExternalId: { in: performerCodes } });
    }
    if (lastName) {
      performerRevenueOr.push({
        performerName: { contains: lastName, mode: 'insensitive' },
      });
      performerRevenueOr.push({
        employeeName: { contains: lastName, mode: 'insensitive' },
      });
    }
    const performerScope =
      performerRevenueOr.length > 0 ? { OR: performerRevenueOr } : {};

    const rememberPaidAt = (
      map: Map<string, Date>,
      paidAt: Date,
      ...ids: Array<string | null | undefined>
    ) => {
      for (const id of ids) {
        const t = id?.trim().toLowerCase();
        if (!t) continue;
        const prev = map.get(t);
        if (!prev || paidAt > prev) map.set(t, paidAt);
      }
    };

    const exactPaidAt = (
      map: Map<string, Date>,
      ...ids: Array<string | null | undefined>
    ): Date | undefined => {
      for (const id of ids) {
        const t = id?.trim().toLowerCase();
        if (t && map.has(t)) return map.get(t);
      }
      return undefined;
    };

    // ── Demote visit-month earn when settled after this period ─────────────
    const afterPayRows = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        isActive: true,
        paidAt: { gt: toD },
        ...performerScope,
      },
    });
    const paidAtAfterByBasis = new Map<string, Date>();
    const paidAmtAfterByBasis = new Map<string, number>();
    for (const r of afterPayRows) {
      if (!r.paidAt || r.paidAt.getTime() <= toD.getTime()) continue;
      if (!clubRevenueHasPaidMoney(r)) continue;
      const product = r.productName ?? '';
      const isPt =
        (r.saleType ?? '').toLowerCase() === 'training' ||
        isLikelyTrainingProductName(product);
      if (!isPt || !isRetailPtProduct(product)) continue;
      const basis = preferredSaleBasisId({
        externalId: r.externalId,
        documentId: r.documentId,
      });
      rememberPaidAt(
        paidAtAfterByBasis,
        r.paidAt,
        basis,
        r.documentId,
        r.externalId,
      );
      const payAmt =
        Number(r.paidAmount) ||
        Number(r.personalAccount) ||
        (Number(r.cash) || 0) +
          (Number(r.card) || 0) +
          (Number(r.cashless) || 0) ||
        0;
      if (basis && /^[0-9a-f-]{36}$/i.test(basis)) {
        const b = basis.toLowerCase();
        paidAmtAfterByBasis.set(
          b,
          Math.round(((paidAmtAfterByBasis.get(b) ?? 0) + payAmt) * 100) / 100,
        );
      }
    }

    for (const u of units) {
      if (u.kind !== 'PT' || !u.payrollTrusted) continue;
      if (u.isComplimentary) continue;
      if (String(u.id).startsWith('ptlate:')) continue;
      const saleExt = u.saleExternalId?.trim();
      const aliases = [
        saleExt,
        saleExt?.split(/[:#]/)[0],
        saleDocumentIdFromPtExternalId(saleExt),
      ];
      const paidAt = exactPaidAt(paidAtAfterByBasis, ...aliases);
      if (!paidAt) continue;
      // Full cover when we know both sides.
      const uuid = aliases
        .map((a) => a?.trim().toLowerCase())
        .find((a) => a && paidAmtAfterByBasis.has(a));
      if (uuid) {
        const covered = paidAmtAfterByBasis.get(uuid) ?? 0;
        const due = (u.priceMinor ?? 0) / 100;
        if (due > 0.01 && covered + 0.01 < due) continue;
      }
      u.payrollTrusted = false;
      u.earnMinor = undefined;
      u.ratePercent = undefined;
      pushWorkUnitTrust(
        u,
        'AMBER',
        `${PAYROLL_PAID_LATER_HINT_PREFIX}: ${clubDayIso(paidAt)}`,
      );
    }

    // ── Emit earn in payment month for older fully settled PT debt ────────
    const lateRowsRaw = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        isActive: true,
        AND: [
          {
            OR: [
              { paidAt: { gte: fromD, lte: toD } },
              {
                operationType: 'debt_writeoff',
                occurredAt: { gte: fromD, lte: toD },
              },
            ],
          },
          ...(performerRevenueOr.length > 0
            ? [{ OR: performerRevenueOr }]
            : []),
        ],
      },
    });
    const paidAtByBasis = new Map<string, Date>();
    const paidAmtByBasis = new Map<string, number>();
    const payBasisIds: string[] = [];
    for (const r of lateRowsRaw) {
      const debtWriteOff =
        (r.operationType ?? '').toLowerCase() === 'debt_writeoff';
      const paidAt =
        r.paidAt ?? (debtWriteOff ? r.occurredAt : null);
      if (!paidAt || paidAt < fromD || paidAt > toD) continue;
      if (!debtWriteOff && !clubRevenueHasPaidMoney(r)) continue;
      const product = r.productName ?? '';
      const isPt =
        (r.saleType ?? '').toLowerCase() === 'training' ||
        isLikelyTrainingProductName(product);
      if (!isPt || !isRetailPtProduct(product)) continue;
      // Performer only — cashier (employee without performer) does not create a line.
      if (
        !r.performerExternalId?.trim() &&
        !r.performerName?.trim()
      ) {
        continue;
      }
      if (
        !saleMatchesTrainer(
          {
            occurredAt: r.occurredAt.toISOString(),
            amount: 0,
            employeeCode: r.performerExternalId ?? undefined,
            employeeName: r.performerName ?? undefined,
          },
          performerCodes,
          performerName,
        )
      ) {
        continue;
      }
      const basis = preferredSaleBasisId({
        externalId: r.externalId,
        documentId: r.documentId,
      });
      rememberPaidAt(
        paidAtByBasis,
        paidAt,
        basis,
        r.documentId,
        r.externalId,
      );
      const payAmt =
        Number(r.paidAmount) ||
        Number(r.personalAccount) ||
        (Number(r.cash) || 0) +
          (Number(r.card) || 0) +
          (Number(r.cashless) || 0) ||
        0;
      if (basis) {
        payBasisIds.push(basis);
        if (/^[0-9a-f-]{36}$/i.test(basis)) {
          const b = basis.toLowerCase();
          paidAmtByBasis.set(
            b,
            Math.round(((paidAmtByBasis.get(b) ?? 0) + payAmt) * 100) / 100,
          );
        }
      }
      if (r.documentId?.trim()) payBasisIds.push(r.documentId.trim());
      if (r.externalId?.trim()) payBasisIds.push(r.externalId.trim());
    }
    const uniquePayIds = [...new Set(payBasisIds.map((x) => x.trim()).filter(Boolean))];
    if (uniquePayIds.length === 0) return;

    const olderSales = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        isActive: true,
        occurredAt: { lt: fromD },
        operationType: { in: ['sale', 'unpaid', 'debt_writeoff'] },
        OR: [
          { documentId: { in: uniquePayIds } },
          { externalId: { in: uniquePayIds } },
        ],
      },
    });

    // Also TrainerPtSale rows before period (visit stubs).
    const olderPtSales = await this.prisma.trainerPtSale.findMany({
      where: {
        clubId,
        isActive: true,
        occurredAt: { lt: fromD },
        OR: [
          { saleDocumentId: { in: uniquePayIds } },
          { externalId: { in: uniquePayIds } },
          {
            saleDocumentId: {
              in: uniquePayIds
                .map((id) => id.toLowerCase())
                .filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
            },
          },
        ],
      },
    });

    type LatePtAnchor = {
      basis: string;
      visitAt: Date;
      productName: string;
      clientName?: string;
      amountMajor: number;
      employeeCode?: string;
      employeeName?: string;
    };
    const anchors = new Map<string, LatePtAnchor>();

    for (const sale of olderSales) {
      const product = sale.productName ?? '';
      const isPt =
        (sale.saleType ?? '').toLowerCase() === 'training' ||
        isLikelyTrainingProductName(product);
      if (!isPt || !isRetailPtProduct(product)) continue;
      if (isBeforePayOnPaymentEpoch(sale.occurredAt)) continue;
      const basis = preferredSaleBasisId({
        externalId: sale.externalId,
        documentId: sale.documentId,
      });
      if (!basis) continue;
      const paidAt = exactPaidAt(
        paidAtByBasis,
        basis,
        sale.externalId,
        sale.documentId,
      );
      if (!paidAt || paidAt < fromD || paidAt > toD) continue;
      const amountMajor =
        Number(sale.saleAmount) || Number(sale.amount) || 0;
      const key = basis.toLowerCase();
      const prev = anchors.get(key);
      if (!prev || sale.occurredAt < prev.visitAt) {
        anchors.set(key, {
          basis: key,
          visitAt: sale.occurredAt,
          productName: product || 'ПТ',
          clientName: sale.clientName ?? undefined,
          amountMajor: amountMajor > 0 ? amountMajor : prev?.amountMajor ?? 0,
          // Performer only — never fall back to cashier employee*.
          employeeCode: sale.performerExternalId ?? undefined,
          employeeName: sale.performerName ?? undefined,
        });
      } else if (amountMajor > prev.amountMajor) {
        prev.amountMajor = amountMajor;
      }
    }

    for (const sale of olderPtSales) {
      const product = sale.serviceName ?? '';
      if (product && !isRetailPtProduct(product) && !isLikelyTrainingProductName(product)) {
        continue;
      }
      if (isBeforePayOnPaymentEpoch(sale.occurredAt)) continue;
      const basis =
        (sale.saleDocumentId ?? '').trim().toLowerCase() ||
        saleDocumentIdFromPtExternalId(sale.externalId) ||
        preferredSaleBasisId({
          externalId: sale.externalId,
          documentId: sale.saleDocumentId,
        });
      if (!basis) continue;
      const paidAt = exactPaidAt(
        paidAtByBasis,
        basis,
        sale.externalId,
        sale.saleDocumentId,
      );
      if (!paidAt || paidAt < fromD || paidAt > toD) continue;
      if (
        !saleMatchesTrainer(
          {
            occurredAt: sale.occurredAt.toISOString(),
            amount: sale.amount,
            employeeCode: sale.employeeCode ?? undefined,
            employeeName: sale.employeeName ?? undefined,
          },
          performerCodes,
          performerName,
        )
      ) {
        continue;
      }
      const key = basis.toLowerCase();
      const amountMajor = Number(sale.amount) || 0;
      const prev = anchors.get(key);
      if (!prev || sale.occurredAt < prev.visitAt) {
        anchors.set(key, {
          basis: key,
          visitAt: sale.occurredAt,
          productName: product || 'ПТ',
          clientName: sale.clientName ?? undefined,
          amountMajor: amountMajor > 0 ? amountMajor : prev?.amountMajor ?? 0,
          employeeCode: sale.employeeCode ?? undefined,
          employeeName: sale.employeeName ?? undefined,
        });
      } else if (amountMajor > prev.amountMajor) {
        prev.amountMajor = amountMajor;
      }
    }

    const seenLate = new Set(
      units
        .filter((u) => u.kind === 'PT' && String(u.id).startsWith('ptlate:'))
        .map((u) => u.saleExternalId?.trim().toLowerCase() || u.id),
    );

    for (const anchor of anchors.values()) {
      // Sale UUID required — no key → no earn and no carry.
      if (!/^[0-9a-f-]{36}$/i.test(anchor.basis)) continue;
      if (!anchor.employeeCode?.trim() && !anchor.employeeName?.trim()) {
        continue;
      }
      if (
        !saleMatchesTrainer(
          {
            occurredAt: anchor.visitAt.toISOString(),
            amount: anchor.amountMajor,
            employeeCode: anchor.employeeCode,
            employeeName: anchor.employeeName,
          },
          performerCodes,
          performerName,
        )
      ) {
        continue;
      }
      const paidAt = exactPaidAt(paidAtByBasis, anchor.basis);
      if (!paidAt || paidAt < fromD || paidAt > toD) continue;
      const isPtAllSports = isPtAllSportsSession({
        title: anchor.productName,
        serviceName: anchor.productName,
      });
      // Full payment only (UUID key).
      const covered = paidAmtByBasis.get(anchor.basis.toLowerCase()) ?? 0;
      if (
        !isPtAllSports &&
        anchor.amountMajor > 0.01 &&
        covered + 0.01 < anchor.amountMajor
      ) {
        continue;
      }
      if (units.some(
        (u) =>
          u.kind === 'PT' &&
          u.payrollTrusted &&
          (u.saleExternalId?.trim().toLowerCase() === anchor.basis ||
            String(u.id).startsWith(`ptlate:${anchor.basis}`)),
      )) {
        continue;
      }
      if (seenLate.has(anchor.basis)) continue;
      const priceMinor = Math.round(anchor.amountMajor * 100);
      // All Sports zero-price still pays scheme fix; other zero sales skip.
      if (priceMinor <= 0 && !isPtAllSports) continue;
      const visitDay = clubDayIso(anchor.visitAt);
      const paidDay = clubDayIso(paidAt);
      const unitId = `ptlate:${anchor.basis}`;
      units.push({
        id: unitId,
        kind: 'PT',
        performerId,
        title: `${anchor.productName || 'ПТ'} · визит ${visitDay}`,
        occurredAt: paidAtNoonIso(paidAt),
        quantity: 1,
        priceMinor: Math.max(0, priceMinor),
        trustBand: 'GREEN',
        trustResolution: 'NONE',
        payrollTrusted: true,
        latePayPriorPeriod: true,
        visitDay,
        paidDay,
        clientName: anchor.clientName,
        isPtAllSports,
        sessionKey: saleSessionKey('PT', unitId),
        saleExternalId: anchor.basis,
        saleOccurredAt: anchor.visitAt.toISOString(),
        trustHints: [`Визит ${visitDay}, оплата ${paidDay}`],
      });
      remarkKeys.push(saleSessionKey('PT', unitId));
      seenLate.add(anchor.basis);
    }
  }

  async getPeriodSummary(
    clubId: string,
    performerId: string,
    from: string,
    to: string,
    opts?: {
      /**
       * ADVANCE_HALF: GP-only group rates (no reformer/PT); monthly оклад is
       * never prorated into the 25th wave (paid only on 15th settlement).
       */
      forAdvanceHalf?: boolean;
      /** Skip monthly оклад without applying the advance-half track filter. */
      skipMonthlyOklad?: boolean;
      /** Payout sheet light path — openExceptions unused, skip booking-control list. */
      skipOpenControl?: boolean;
      /** Shared club rates for batch / club-summary (avoids N× listRates). */
      rates?: MotivationRateDto[];
    },
  ): Promise<PayrollPeriodSummary> {
    this.assertPeriod(from, to);
    const performer = await this.prisma.user.findFirst({
      where: { id: performerId, clubId },
      include: { roles: true },
    });
    if (!performer) throw new NotFoundException('Сотрудник не найден');
    const trainerFlags = trainerPayFlags({
      roles: performer.roles.map((r) => r.role),
      groupPrograms: performer.groupPrograms,
      trainerStaff: performer.trainerStaff,
      trainerClub: performer.trainerClub,
      trainerReformers: performer.trainerReformers,
      trainerGroupsSet: performer.trainerGroupsSet,
    });

    const workUnitsRaw = await this.listWorkUnits(
      clubId,
      performerId,
      from,
      to,
    );
    // Paid-visit groups (Делай тело) settle on the 15th with PT ladder — not in
    // the 25th advance wave (advance profile also strips PT/CLUB slices).
    const workUnits = opts?.forAdvanceHalf
      ? workUnitsRaw.filter((u) => !u.isPaidVisitGroup)
      : workUnitsRaw;

    // Same «На контроле» count as Booking Control for this performer/period
    // (unpaid / not-in-1C / journal / remarks / overdue approval) — not only
    // CONFIRMED_BY_PERFORMER trust rows (that under-counted vs Контроль).
    const openTotal = opts?.skipOpenControl
      ? 0
      : await this.countOpenControlPending(
          clubId,
          performerId,
          from,
          to,
        );

    const trusted = workUnits.filter((u) => u.payrollTrusted);
    const greenCount = trusted.filter((u) => u.trustBand === 'GREEN').length;
    const resolvedCount = trusted.filter(
      (u) => u.trustResolution === 'RESOLVED',
    ).length;

    const timeline = await this.loadCompensationTimeline(
      clubId,
      performerId,
      from,
      to,
    );
    const compensation =
      this.pickCompensationRow(timeline, to) ??
      (await this.resolveCompensation(clubId, performerId, from, to));
    const profileForDay = (isoDay: string) =>
      this.profileFromCompensationRow(
        this.pickCompensationRow(timeline, isoDay) ?? compensation,
        trainerFlags,
        opts,
      );
    // Chips / aggregated sales / stats: scheme at period end.
    const profile = profileForDay(to);
    const rates = opts?.rates ?? (await this.listRates(clubId));
    const sales = await this.resolveStaffSales(
      clubId,
      performerId,
      from,
      to,
      profile,
    );
    const motivationMinor = this.calcMotivationVersioned(
      trusted,
      rates,
      profileForDay,
      sales,
      profile,
    );
    this.annotateUnitEarningsVersioned(
      workUnits,
      rates,
      profileForDay,
    );
    const motivationBreakdown = profile
      ? this.calcMotivationBreakdownFromProfile(profile, sales)
      : undefined;
    const groupTrusted = trusted.filter((u) => u.kind === 'GROUP');
    const groupStats =
      groupTrusted.length > 0 ||
      allPaySlices(profile).some(
        (s) => s.track === 'GROUP_TRAINER' || s.track === 'REFORMER',
      )
        ? (() => {
            const classCount = groupTrusted.length;
            const attendeeTotal = groupTrusted.reduce(
              (s, u) => s + u.quantity,
              0,
            );
            return {
              classCount,
              attendeeTotal,
              avgPeople:
                classCount > 0
                  ? Math.round((attendeeTotal / classCount) * 10) / 10
                  : 0,
            };
          })()
        : undefined;
    const ptSlice = allPaySlices(profile).find(
      (s) => s.track === 'PT' || s.track === 'CLUB',
    );
    const ptStats = ptSlice
      ? (() => {
          const ptUnits = trusted.filter((x) => {
            if (x.kind !== 'PT' || x.isPtAllSports) return false;
            const dayProfile = profileForDay(x.occurredAt.slice(0, 10));
            const dayHasReformer = allPaySlices(dayProfile).some(
              (s) => s.track === 'REFORMER',
            );
            if (dayHasReformer && x.isReformerPersonal) return false;
            if (dayHasReformer && x.roomKey === 'REFORMER') return false;
            if (x.roomKey === 'REFORMER' && x.isReformerPersonal) return false;
            return true;
          });
          // Ladder % display: end-of-period tiers × full-period volume.
          return {
            sessionCount: ptUnits.length,
            percent: resolvePtPercent(ptUnits.length, ptSlice.ptPercentTiers),
          };
        })()
      : undefined;
    const adjustments = await this.listAdjustments(clubId, performerId, from, to);
    const adjustmentsMinor = adjustments.reduce((s, a) => s + a.amountMinor, 0);

    // Calendar math from ISO — never local T00:00:00 (Minsk shifts @db.Date).
    const fromD = dateOnly(from);
    const toD = dateOnly(to);
    const monthDays = (() => {
      const y = Number(from.slice(0, 4));
      const m = Number(from.slice(5, 7));
      return new Date(Date.UTC(y, m, 0)).getUTCDate();
    })();
    const slices = allPaySlices(profile);
    // Monthly оклад → only MONTH_SETTLEMENT (15th). ADVANCE_HALF pays hours /
    // SPA% / GP rates for days 1–15, never a prorated share of оклад.
    const skipMonthlyOklad =
      Boolean(opts?.forAdvanceHalf) || Boolean(opts?.skipMonthlyOklad);
    let baseSalaryMinor =
      compensation && !skipMonthlyOklad
        ? this.prorateBaseSalaryMinor(timeline, from, to, monthDays)
        : 0;
    const hasPtAnywhere = timeline.some((row) => {
      const p = this.profileFromCompensationRow(row, trainerFlags, opts);
      return allPaySlices(p).some((s) => s.track === 'PT');
    });
    const hasHourlyDeskAnywhere = timeline.some((row) => {
      const p = this.profileFromCompensationRow(row, trainerFlags, opts);
      return allPaySlices(p).some(
        (s) =>
          s.track !== 'PT' &&
          s.track !== 'CLUB' &&
          typeof s.hourlyRateMinor === 'number' &&
          s.hourlyRateMinor > 0,
      );
    });
    const hasPt = hasPtAnywhere || slices.some((s) => s.track === 'PT');
    const hasHourlyDesk =
      hasHourlyDeskAnywhere ||
      slices.some(
        (s) =>
          s.track !== 'PT' &&
          s.track !== 'CLUB' &&
          typeof s.hourlyRateMinor === 'number' &&
          s.hourlyRateMinor > 0,
      );
    if (hasHourlyDesk) {
      const hours = await this.staffRoster.hourlySummary(
        clubId,
        performerId,
        from,
        to,
      );
      for (const s of hours.shifts) {
        const day = (s.startAt || '').slice(0, 10) || from;
        const dayProfile = profileForDay(day);
        const deskRate =
          (dayProfile
            ? sliceForTrack(dayProfile, 'ADMIN').hourlyRateMinor ||
              sliceForTrack(dayProfile, 'TECH').hourlyRateMinor ||
              sliceForTrack(dayProfile, 'GROUP_TRAINER').hourlyRateMinor
            : 0) ||
          hours.hourlyRateMinor ||
          0;
        const mins = s.minutes + (s.overtimeMinutes ?? 0);
        const pay = Math.round((mins / 60) * deskRate);
        baseSalaryMinor += pay;
        workUnits.push({
          id: s.id,
          kind: 'SHIFT',
          performerId,
          title: `Смена ${s.track}${s.overtimeMinutes ? ` (+${s.overtimeMinutes} мин)` : ''}`,
          occurredAt: s.startAt,
          quantity: Number((mins / 60).toFixed(2)),
          priceMinor: pay,
          trustBand: 'GREEN',
          trustResolution: 'NONE',
          trustHints: ['В расчёте'],
          payrollTrusted: true,
        });
      }
      workUnits.sort(
        (a, b) =>
          new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
      );
    }
    // Staff PT: duty hours from График (StaffShift track=TRAINER), not from
    // approved TrainerDaySheet (legacy; often empty → 0 despite roster + rate).
    if (hasPt) {
      const hours = await this.staffRoster.hourlySummary(
        clubId,
        performerId,
        from,
        to,
      );
      const alreadyShiftIds = new Set(
        workUnits.filter((u) => u.kind === 'SHIFT').map((u) => u.id),
      );
      let addedTrainerPay = 0;
      for (const s of hours.shifts) {
        if (s.track !== 'TRAINER' || alreadyShiftIds.has(s.id)) continue;
        const day = (s.startAt || '').slice(0, 10) || from;
        const dayProfile = profileForDay(day);
        const ptHourly =
          (dayProfile
            ? sliceForTrack(dayProfile, 'PT').hourlyRateMinor ||
              dayProfile.hourlyRateMinor
            : 0) || 0;
        if (ptHourly <= 0) continue;
        const mins = s.minutes + (s.overtimeMinutes ?? 0);
        const pay = Math.round((mins / 60) * ptHourly);
        addedTrainerPay += pay;
        workUnits.push({
          id: s.id,
          kind: 'SHIFT',
          performerId,
          title: `Смена TRAINER${s.overtimeMinutes ? ` (+${s.overtimeMinutes} мин)` : ''}`,
          occurredAt: s.startAt,
          quantity: Number((mins / 60).toFixed(2)),
          priceMinor: pay,
          trustBand: 'GREEN',
          trustResolution: 'NONE',
          trustHints: ['В расчёте'],
          payrollTrusted: true,
        });
      }
      if (addedTrainerPay > 0) {
        baseSalaryMinor += addedTrainerPay;
        workUnits.sort(
          (a, b) =>
            new Date(a.occurredAt).getTime() -
            new Date(b.occurredAt).getTime(),
        );
      }
    }

    const locked = await this.prisma.payrollPeriodLock.findUnique({
      where: {
        clubId_userId_periodFrom_periodTo: {
          clubId,
          userId: performerId,
          periodFrom: fromD,
          periodTo: toD,
        },
      },
    });

    const anomalyHints: string[] = [];
    if (!compensation) {
      anomalyHints.push(
        'Нет сохранённой схемы мотивации — задайте ставки в Staff',
      );
    } else if (!hasHourlyDesk && !hasPt && motivationMinor === 0) {
      anomalyHints.push(
        'Ставка за час / мотивация не заданы или нет проверенных работ за период',
      );
    }
    const spaBlockCatalog = workUnits.filter(
      (u) => u.kind === 'SPA' && u.spaBlockPriceSource === 'CATALOG',
    ).length;
    if (spaBlockCatalog > 0) {
      anomalyHints.push(
        `SPA из блока по каталогу: ${spaBlockCatalog} — продажи нет в периоде, проверьте оплату`,
      );
    }
    const spaBlockNoUnit = workUnits.filter(
      (u) =>
        u.kind === 'SPA' &&
        u.spaMembershipQuota === false &&
        !(u.priceMinor != null && u.priceMinor > 0) &&
        !u.isSpaAllSportsBioimpedance,
    ).length;
    if (spaBlockNoUnit > 0) {
      anomalyHints.push(
        `SPA из блока без цены: ${spaBlockNoUnit} визитов (нет продажи и каталожной цены)`,
      );
    }
    const splitHint = this.rateChangeHint(timeline, from, to);
    if (splitHint) anomalyHints.push(splitHint);
    if (sales.hint) anomalyHints.push(sales.hint);

    if (slices.some((s) => s.track === 'ADMIN')) {
      const debt = await this.countOpenSellerDebts(clubId, performerId, to);
      if (debt.count > 0) {
        anomalyHints.push(
          `Долг продавца: ${debt.count} поз. на ${(debt.amountMinor / 100).toFixed(2)} BYN — в мотивацию не входит до оплаты (см. «Мои долги»)`,
        );
      }
    }

    const staffAddedGroups = trusted.filter(
      (u) => u.kind === 'GROUP' && u.trustResolution === 'RESOLVED',
    ).length;
    if (staffAddedGroups > 0) {
      anomalyHints.push(
        `Групповых сессий с принятыми исключениями: ${staffAddedGroups}`,
      );
    }
    const amberResolved = resolvedCount;
    if (amberResolved > 3) {
      anomalyHints.push(`Много RESOLVED исключений: ${amberResolved}`);
    }

    let outBase = baseSalaryMinor;
    let outMotivation = motivationMinor;
    if (performer.excludeFromPayrollMotivation) {
      outBase = 0;
      outMotivation = 0;
      anomalyHints.push('Без мотивации — исключён из расчёта ЗП');
    }

    const paidPayouts = await this.sumPaidPayoutsForPeriod(
      clubId,
      performerId,
      from,
      to,
    );

    const priorCarry = opts?.forAdvanceHalf
      ? null
      : await this.findPriorSettlement(clubId, performerId, from);

    return {
      from,
      to,
      performerId,
      performerName: `${performer.lastName} ${performer.firstName}`.trim(),
      openExceptions: openTotal,
      greenCount,
      resolvedCount,
      workUnits,
      baseSalaryMinor: outBase,
      motivationMinor: outMotivation,
      adjustmentsMinor,
      adjustments: adjustments.map((a) => ({
        id: a.id,
        userId: a.userId,
        amountMinor: a.amountMinor,
        reason: a.reason,
        periodFrom: a.periodFrom.toISOString().slice(0, 10),
        periodTo: a.periodTo.toISOString().slice(0, 10),
        createdAt: a.createdAt.toISOString(),
      })),
      payChips: payProfileSummary(profile),
      totalMinor: outBase + outMotivation + adjustmentsMinor,
      currency: compensation?.currency ?? 'BYN',
      canLock: openTotal === 0 && !locked,
      locked: Boolean(locked),
      anomalyHints,
      paidPayouts,
      ...(priorCarry && priorCarry.carryOutMinor !== 0
        ? {
            carryInMinor: priorCarry.carryOutMinor,
            ...(priorCarry.carryOutLines.length
              ? { carryInLines: priorCarry.carryOutLines }
              : {}),
          }
        : {}),
      ...(allPaySlices(profile).some(
        (s) => s.track === 'ADMIN' || s.track === 'MANAGER',
      )
        ? { sales, motivationBreakdown }
        : {}),
      ...(groupStats ? { groupStats } : {}),
      ...(ptStats ? { ptStats } : {}),
    };
  }

  /**
   * PAID waves whose [periodFrom, periodTo] overlaps the selected summary range.
   * Overlap (not strict containment) covers legacy day−1 date rows.
   */
  private async sumPaidPayoutsForPeriod(
    clubId: string,
    userId: string,
    from: string,
    to: string,
  ): Promise<PayrollPaidPayoutsSummary> {
    const empty: PayrollPaidPayoutsSummary = {
      advanceMinor: 0,
      advanceCardMinor: 0,
      advanceCashMinor: 0,
      settlementMinor: 0,
      settlementCardMinor: 0,
      settlementCashMinor: 0,
      totalPaidMinor: 0,
    };
    const rows = await this.prisma.payrollPayout.findMany({
      where: {
        clubId,
        userId,
        status: PayrollPayoutStatus.PAID,
        periodFrom: { lte: dateOnly(to) },
        periodTo: { gte: dateOnly(from) },
      },
      select: {
        kind: true,
        totalMinor: true,
        cardTransferMinor: true,
        cashMinor: true,
        actualCashMinor: true,
      },
    });
    if (!rows.length) return empty;

    let advanceMinor = 0;
    let advanceCardMinor = 0;
    let advanceCashMinor = 0;
    let settlementMinor = 0;
    let settlementCardMinor = 0;
    let settlementCashMinor = 0;
    let totalPaidMinor = 0;

    for (const p of rows) {
      const cash = p.actualCashMinor ?? p.cashMinor;
      const paid = p.cardTransferMinor + cash;
      totalPaidMinor += paid;
      if (p.kind === PrismaPayoutKind.ADVANCE_HALF) {
        // Fact handed over — same basis as settlement «к выплате».
        advanceMinor += paid;
        advanceCardMinor += p.cardTransferMinor;
        advanceCashMinor += cash;
      } else {
        settlementMinor += paid;
        settlementCardMinor += p.cardTransferMinor;
        settlementCashMinor += cash;
      }
    }

    return {
      advanceMinor,
      advanceCardMinor,
      advanceCashMinor,
      settlementMinor,
      settlementCardMinor,
      settlementCashMinor,
      totalPaidMinor,
    };
  }

  /**
   * Compact payroll line for booking-control «На проверке» banner.
   * Totals still exclude held units; line shows annotated earn for context.
   */
  async holdPreviewForSession(
    clubId: string,
    sessionKey: string,
  ): Promise<{
    line: string;
    held: boolean;
    earnMinor?: number;
    ratePercent?: number;
    priceMinor?: number;
  } | null> {
    const key = sessionKey?.trim();
    if (!key) return null;
    const detail = await this.bookingControl.detail(clubId, key);
    let performerId = detail.performerId;
    if (!performerId && detail.fitgoBookingId && detail.kind === 'SPA') {
      const b = await this.prisma.spaBooking.findFirst({
        where: { id: detail.fitgoBookingId, clubId },
        select: { specialistId: true },
      });
      performerId = b?.specialistId;
    }
    if (!performerId && detail.kind === 'SPA' && detail.source === '1C') {
      const parsed = key.startsWith('1c:') ? key.slice(3) : null;
      if (parsed) {
        const onex = await this.prisma.onexClassSession.findFirst({
          where: { clubId, externalId: parsed, isActive: true },
          select: { employeeExternalId: true, employeeName: true },
        });
        if (onex?.employeeExternalId) {
          const u = await this.prisma.user.findFirst({
            where: {
              clubId,
              OR: [
                { externalId: onex.employeeExternalId },
                { employeeCode: onex.employeeExternalId },
              ],
            },
            select: { id: true },
          });
          performerId = u?.id;
        }
      }
    }
    if (!performerId) return null;

    const day = detail.startAt.slice(0, 10);
    const summary = await this.getPeriodSummary(
      clubId,
      performerId,
      day,
      day,
    );
    const aliases = new Set<string>([detail.sessionKey, key].filter(Boolean));
    if (detail.fitgoBookingId) {
      aliases.add(fitgoSessionKey('SPA', detail.fitgoBookingId));
      aliases.add(fitgoSessionKey('PT', detail.fitgoBookingId));
    }
    const unit = summary.workUnits.find(
      (u) => u.sessionKey && aliases.has(u.sessionKey),
    );
    if (!unit) {
      // Fallback from detail fields when unit not in payroll day window.
      const when = new Date(detail.startAt).toLocaleString('ru-RU', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Minsk',
      });
      const price =
        detail.priceMinor != null
          ? `${(detail.priceMinor / 100).toFixed(2)} BYN`
          : '—';
      const who = detail.clientName?.trim() || detail.performerName;
      return {
        line: `${when}\t${detail.kind}\t${detail.title}${
          who ? ` · ${who}` : ''
        }\t1\t${price}`,
        held: Boolean(detail.remark?.status === 'OPEN'),
        priceMinor: detail.priceMinor ?? undefined,
      };
    }

    const when = new Date(unit.occurredAt).toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Minsk',
    });
    const price =
      unit.priceMinor != null
        ? `${(unit.priceMinor / 100).toFixed(2)} BYN`
        : '—';
    let earn = '—';
    if (unit.earnMinor != null) {
      if (unit.ratePercent != null && (unit.priceMinor ?? 0) > 0) {
        earn = `${unit.ratePercent}% · ${(unit.earnMinor / 100).toFixed(2)} BYN`;
      } else {
        earn = `${(unit.earnMinor / 100).toFixed(2)} BYN`;
      }
    }
    const who = unit.clientName?.trim() || detail.clientName?.trim();
    const title = who ? `${unit.title} · ${who}` : unit.title;
    const held =
      !unit.payrollTrusted ||
      Boolean(detail.remark?.status === 'OPEN') ||
      (unit.trustHints ?? []).some((h) => /замечание/i.test(h));
    return {
      line: `${when}\t${unit.kind}\t${title}\t${unit.quantity}\t${price}\t${earn}`,
      held,
      earnMinor: unit.earnMinor,
      ratePercent: unit.ratePercent,
      priceMinor: unit.priceMinor,
    };
  }

  async lockPeriod(
    actor: JwtPayload,
    performerId: string,
    from: string,
    to: string,
  ) {
    const clubId = requireClubId(actor);
    const summary = await this.getPeriodSummary(clubId, performerId, from, to);
    if (!summary.canLock) {
      throw new BadRequestException(
        summary.locked
          ? 'Период уже зафиксирован'
          : `Сначала закройте очередь админа: открытых исключений ${summary.openExceptions}`,
      );
    }
    const fromD = dateOnly(from);
    const toD = dateOnly(to);
    await this.prisma.payrollPeriodLock.create({
      data: {
        clubId,
        userId: performerId,
        periodFrom: fromD,
        periodTo: toD,
        lockedById: actor.sub,
      },
    });
    await this.prisma.groupClassSession.updateMany({
      where: {
        clubId,
        trainerId: performerId,
        startAt: { gte: fromD, lte: new Date(`${to}T23:59:59`) },
        status: {
          in: [
            GroupClassSessionStatus.APPROVED,
            GroupClassSessionStatus.AUTO_READY,
          ],
        },
      },
      data: { status: GroupClassSessionStatus.LOCKED },
    });
    await this.classSessionsSync
      .markPayrollLocked(clubId, performerId, from, to)
      .catch(() => undefined);
    this.invalidateClubSummaryCache(clubId);
    this.invalidatePayoutPreviewCache(clubId, performerId);
    return this.getPeriodSummary(clubId, performerId, from, to);
  }

  /**
   * Preview a club pay wave.
   * - ADVANCE_HALF (25th): default days 1–15 (override via periodFrom/To).
   *   Admins, staff-only PT, reformer-only → card advance only (0 = pay nothing).
   *   TECH / SPA / GP → period accrual; card is a share of earned (max(accrual, card)).
   *   Manager with card > 0 → card only; otherwise motivation for the range.
   *   Monthly оклад is never included in advance — paid only on the 15th.
   * - MONTH_SETTLEMENT (15th): previous calendar month minus paid ADVANCE_HALF.
   *
   * `opts.light` — batch sheet: skip full period summary when the wave is
   * card-only (fixed advance), and omit work-unit payloads from the response.
   */
  async previewPayout(
    clubId: string,
    userId: string,
    kind: PayrollPayoutKind,
    year: number,
    month: number,
    opts?: {
      periodFrom?: string;
      periodTo?: string;
      light?: boolean;
      /** Reuse cached preview from «Рассчитать» when still fresh. */
      preferCache?: boolean;
      rates?: MotivationRateDto[];
    },
  ): Promise<PayrollPayoutPreview> {
    if (month < 1 || month > 12) {
      throw new BadRequestException('Месяц 1–12');
    }

    const defaultRange =
      kind === 'ADVANCE_HALF'
        ? advanceHalfRange(year, month)
        : monthSettlementRange(year, month);

    const range = {
      from: opts?.periodFrom?.trim() || defaultRange.from,
      to: opts?.periodTo?.trim() || defaultRange.to,
    };
    this.assertPeriod(range.from, range.to);

    if (opts?.preferCache) {
      const cached = this.getCachedPayoutPreview(
        clubId,
        userId,
        kind,
        range.from,
        range.to,
      );
      if (cached) {
        return opts.light ? this.slimPayoutPreview(cached) : cached;
      }
    }

    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      include: { roles: true },
    });
    if (!user) throw new NotFoundException('Сотрудник не найден');

    const roles = user.roles.map((r) => r.role);
    const performerName = `${user.lastName} ${user.firstName}`.trim();

    // Card advance = version active on the wave date (period end), not a
    // future raise scheduled after the wave.
    const waveCompensation = await this.getActiveCompensation(
      clubId,
      userId,
      range.to,
    );
    const currency = waveCompensation?.currency ?? 'BYN';
    const resolvedFixedAdvance = resolveFixedAdvanceMinor(
      asPayProfile(waveCompensation?.payProfile),
      roles.map(String),
      { trainerStaff: Boolean(user.trainerStaff) },
    );
    const staffOnly =
      Boolean(user.trainerStaff) && !user.groupPrograms;
    const reformerOnly =
      Boolean(user.trainerReformers) &&
      !user.groupPrograms &&
      !user.trainerStaff;
    // Card-only on 25th (no period motivation in earned).
    const usesFixedAdvance =
      kind === 'ADVANCE_HALF' &&
      (roles.includes(Role.ADMIN) ||
        staffOnly ||
        reformerOnly ||
        (resolvedFixedAdvance > 0 && roles.includes(Role.MANAGER)));
    const useAdvanceHalfAccrual =
      kind === 'ADVANCE_HALF' &&
      !usesFixedAdvance &&
      (roles.includes(Role.TECH) ||
        roles.includes(Role.SPECIALIST) ||
        Boolean(user.groupPrograms));
    const fixedAdvanceMinor = resolvedFixedAdvance;

    const periodOverridden =
      range.from !== defaultRange.from || range.to !== defaultRange.to;
    // Default 25th card-only wave does not need work units / sales / hours.
    const skipHeavySummary =
      Boolean(opts?.light) &&
      kind === 'ADVANCE_HALF' &&
      usesFixedAdvance &&
      !periodOverridden;

    const hints: string[] = [];
    let earnedMinor = 0;
    const summaryOpts = skipHeavySummary
      ? undefined
      : {
          ...(useAdvanceHalfAccrual
            ? { forAdvanceHalf: true as const }
            : kind === 'ADVANCE_HALF'
              ? { skipMonthlyOklad: true as const }
              : {}),
          ...(opts?.light ? { skipOpenControl: true as const } : {}),
          ...(opts?.rates ? { rates: opts.rates } : {}),
        };
    const summary = skipHeavySummary
      ? this.emptyPayoutSummary(userId, performerName, range, currency)
      : await this.getPeriodSummary(
          clubId,
          userId,
          range.from,
          range.to,
          summaryOpts,
        );

    if (kind === 'ADVANCE_HALF' && !periodOverridden) {
      const accrualMinor = usesFixedAdvance ? 0 : summary.totalMinor;
      const split = splitAdvanceWave({
        accrualMinor,
        cardAdvanceMinor: fixedAdvanceMinor,
      });
      earnedMinor = split.earnedMinor;
      if (usesFixedAdvance) {
        if (fixedAdvanceMinor <= 0) {
          hints.push(
            'Выплата аванса на карту не задана в мотивации — сумма 0',
          );
        } else {
          hints.push(
            '25-е: фиксированный аванс на карту из мотивации (вычитается 15-го)',
          );
        }
      } else {
        hints.push(
          `Аванс 25-е: начисление за ${range.from}–${range.to}` +
            (fixedAdvanceMinor > 0
              ? `; на карту ${(fixedAdvanceMinor / 100).toFixed(2)}, остаток из кассы`
              : ''),
        );
        hints.push('Оклад в аванс не входит — выплачивается 15-го при расчёте ЗП');
        if (Boolean(user.groupPrograms) && Boolean(user.trainerReformers)) {
          hints.push(
            'ГП + реформеры: в аванс только занятия как тренер ГП (без зала реформеров)',
          );
        }
      }
    } else {
      earnedMinor = summary.totalMinor;
      if (kind === 'ADVANCE_HALF') {
        hints.push(
          `Период изменён (${range.from}–${range.to}): начисление по мотивации` +
            (fixedAdvanceMinor > 0
              ? `; карта ${(fixedAdvanceMinor / 100).toFixed(2)}`
              : ''),
        );
        hints.push('Оклад в аванс не входит — выплачивается 15-го при расчёте ЗП');
        if (fixedAdvanceMinor > 0) {
          earnedMinor = splitAdvanceWave({
            accrualMinor: summary.totalMinor,
            cardAdvanceMinor: fixedAdvanceMinor,
          }).earnedMinor;
        }
      }
    }

    let priorPaidMinor = 0;
    let priorAdvancePaidMinor = 0;
    let priorAdvanceCardMinor = 0;
    let priorAdvanceCashMinor = 0;
    let advancePriors: Array<{
      cardTransferMinor: number;
      cashMinor: number;
      actualCashMinor: number | null;
      carryInMinor: number;
      carryOutMinor: number;
    }> = [];
    if (kind === 'MONTH_SETTLEMENT') {
      const y = Number(range.from.slice(0, 4));
      const m = Number(range.from.slice(5, 7));
      const mm = String(m).padStart(2, '0');
      const monthStart = `${y}-${mm}-01`;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const monthEnd = `${y}-${mm}-${String(last).padStart(2, '0')}`;
      // Overlap the calendar month (not strict containment): older rows written
      // with local T00:00:00 in Europe/Minsk could store periodFrom as day−1.
      advancePriors = await this.prisma.payrollPayout.findMany({
        where: {
          clubId,
          userId,
          kind: PrismaPayoutKind.ADVANCE_HALF,
          status: PayrollPayoutStatus.PAID,
          periodFrom: { lte: dateOnly(monthEnd) },
          periodTo: { gte: dateOnly(monthStart) },
        },
        orderBy: { periodFrom: 'asc' },
      });
      // Settlement deducts fact (card + cash), not accrued ADVANCE_HALF.totalMinor.
      for (const p of advancePriors) {
        const cash = p.actualCashMinor ?? p.cashMinor;
        priorAdvanceCardMinor += p.cardTransferMinor;
        priorAdvanceCashMinor += cash;
        priorAdvancePaidMinor += p.cardTransferMinor + cash;
      }
      priorPaidMinor = priorAdvancePaidMinor;
      if (priorAdvancePaidMinor > 0) {
        hints.push(
          `Вычтен аванс 25-е (факт карта+касса) за ${monthStart}–${monthEnd}: ${(priorAdvancePaidMinor / 100).toFixed(2)}`,
        );
      } else {
        hints.push('Аванс 25-е за этот месяц ещё не зафиксирован');
      }
    }

    const existing = await this.findPayoutForWave(
      clubId,
      userId,
      kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT,
      range.from,
      range.to,
    );

    const balance = await this.prisma.payrollStaffBalance.findUnique({
      where: { clubId_userId: { clubId, userId } },
    });
    // Carry only on 15th = prior PAID settlement carryOut (not draft snap /
    // live balance). Legacy advance carryOut pollution only clears the hint.
    let carryInMinor = 0;
    let carryHint = balance?.hint ?? undefined;
    let carryInLines: import('@fitgo/shared-types').PayrollCarryLine[] = [];
    let latePayLines: import('@fitgo/shared-types').PayrollCarryLine[] = [];
    let carryOutLinesPreview: import('@fitgo/shared-types').PayrollCarryLine[] =
      [];
    if (kind === 'MONTH_SETTLEMENT') {
      const bal = balance?.balanceMinor ?? 0;
      const firstAdvance = advancePriors[0];
      if (
        firstAdvance &&
        firstAdvance.carryOutMinor !== 0 &&
        bal === firstAdvance.carryOutMinor
      ) {
        carryHint = undefined;
      }
      const priorSettlement = await this.findPriorSettlement(
        clubId,
        userId,
        range.from,
      );
      const priorCarryOut =
        priorSettlement !== null ? priorSettlement.carryOutMinor : null;
      carryInMinor = resolveSettlementCarryInMinor({
        liveBalanceMinor: 0,
        existing: existing
          ? {
              carryInMinor: existing.carryInMinor ?? 0,
              carryOutMinor: existing.carryOutMinor ?? 0,
            }
          : null,
        priorSettlementCarryOutMinor: priorCarryOut,
      });
      carryInLines = priorSettlement?.carryOutLines ?? [];
      latePayLines = carryLinesFromLatePayUnits(
        summary.workUnits ?? [],
        range.from,
      );
      if (priorSettlement && carryInMinor !== 0) {
        carryHint = `с расчёта ${priorSettlement.periodFrom}–${priorSettlement.periodTo}`;
      } else if (carryInMinor === 0) {
        carryHint = undefined;
      }
      if (carryInMinor !== 0) {
        const sign = carryInMinor > 0 ? '+' : '';
        hints.push(
          carryHint
            ? `Перенос остатка ${sign}${(carryInMinor / 100).toFixed(2)} ${carryHint}`
            : `Перенос остатка с прошлой выплаты: ${sign}${(carryInMinor / 100).toFixed(2)}`,
        );
      }
      if (latePayLines.length > 0) {
        hints.push(
          `Оплачено за прошлый период: ${latePayLines.length} поз. на ${(latePayEarnSumMinor(latePayLines) / 100).toFixed(2)}`,
        );
      }
    }

    const remainder =
      kind === 'MONTH_SETTLEMENT'
        ? settlementRemainderMinor({
            earnedMinor,
            advancePaidFactMinor: priorAdvancePaidMinor,
            carryInMinor,
          })
        : {
            totalMinor: Math.max(0, earnedMinor),
            payableMinor: Math.max(0, earnedMinor),
          };
    let totalMinor = remainder.totalMinor;
    let payableMinor = remainder.payableMinor;

    // Ordinary = month without late-pay / named carry-in lines. Anonymous
    // orphan (carryIn − Σ lines) joins ordinary; prior overpay credits paid.
    const latePaySum = latePayEarnSumMinor(latePayLines);
    const carryInLinesSum = latePayEarnSumMinor(carryInLines);
    const coverSplit = ordinaryPayableForCover({
      totalMinor,
      latePaySumMinor: latePaySum,
      carryInMinor,
      carryInLinesSumMinor: carryInLinesSum,
    });
    const ordinaryPayableMinor = coverSplit.ordinaryPayableMinor;
    const linesToCover = mergeCarryLines(carryInLines, latePayLines);

    // Sync payout snap when carry-in or late-pay lines disagree with stored.
    // DRAFT: fix snap only. PAID: recalc carryOut with settlePaidCarryOutMinor
    // so visit-month demotion never invents overpay.
    let existingForPreview = existing;
    const storedCarryIn = Math.round(existing?.carryInMinor ?? 0);
    const storedCarryOutLines = parseCarryLines(
      (existing as { carryOutLines?: unknown } | null)?.carryOutLines,
    );
    const needsCarrySync =
      kind === 'MONTH_SETTLEMENT' &&
      existing &&
      (storedCarryIn !== Math.round(carryInMinor) ||
        latePayLines.length > 0 ||
        linesToCover.length > 0);
    if (needsCarrySync && existing) {
      if (existing.status === PayrollPayoutStatus.DRAFT) {
        existingForPreview = await this.prisma.payrollPayout.update({
          where: { id: existing.id },
          data: {
            carryInMinor,
            carryInLines: carryInLines as object[],
            totalMinor,
            earnedMinor,
            priorPaidMinor,
          },
          include: { user: true },
        });
        hints.push('Перенос черновика синхронизирован с прошлым расчётом 15-го');
      } else if (existing.status === PayrollPayoutStatus.PAID) {
        const factPaid =
          existing.cardTransferMinor +
          (existing.actualCashMinor ?? existing.cashMinor);
        const covered = coverLatePayWithPayment({
          ordinaryPayableMinor,
          lines: linesToCover,
          paidMinor: factPaid + coverSplit.paidCreditMinor,
        });
        const liveCarryOut = covered.carryOutMinor;
        const healedCarryOut = settlePaidCarryOutMinor({
          storedCarryOutMinor: existing.carryOutMinor ?? 0,
          liveCarryOutMinor: liveCarryOut,
        });
        // If we refused to shrink (visit demotion), keep prior lines when live shrank.
        carryOutLinesPreview =
          healedCarryOut === liveCarryOut
            ? covered.uncoveredLines
            : storedCarryOutLines.length > 0
              ? storedCarryOutLines
              : covered.uncoveredLines;
        const waveLabel = 'расчёта 15-е';
        const healedHint =
          healedCarryOut === 0
            ? null
            : healedCarryOut > 0
              ? `недоплата ${(healedCarryOut / 100).toFixed(2)} с ${waveLabel} ${range.from}–${range.to}`
              : `переплата ${(Math.abs(healedCarryOut) / 100).toFixed(2)} с ${waveLabel} ${range.from}–${range.to}`;
        // Do not rewrite earned/total on PAID when visit-month demotion shrunk
        // the live report — sheet «к выплате» must not invent overpay.
        const demotedVisitMonth = earnedMinor < (existing.earnedMinor ?? 0);
        existingForPreview = await this.prisma.payrollPayout.update({
          where: { id: existing.id },
          data: {
            carryInMinor,
            carryInLines: carryInLines as object[],
            carryOutMinor: healedCarryOut,
            carryOutLines: carryOutLinesPreview as object[],
            ...(demotedVisitMonth
              ? {}
              : { totalMinor, earnedMinor, priorPaidMinor }),
          },
          include: { user: true },
        });
        await this.prisma.payrollStaffBalance.upsert({
          where: { clubId_userId: { clubId, userId } },
          create: {
            clubId,
            userId,
            balanceMinor: healedCarryOut,
            hint: healedHint,
          },
          update: {
            balanceMinor: healedCarryOut,
            hint: healedHint,
          },
        });
        hints.push(
          'Перенос выплаты синхронизирован с прошлым расчётом 15-го — баланс пересчитан',
        );
      }
    }

    // PAID sheet: never show «к выплате» below fact+carryOut after demotion.
    if (
      existingForPreview?.status === PayrollPayoutStatus.PAID &&
      kind === 'MONTH_SETTLEMENT'
    ) {
      const snap = existingForPreview;
      const factPaid =
        snap.cardTransferMinor + (snap.actualCashMinor ?? snap.cashMinor);
      const snapPayable = factPaid + Math.max(0, snap.carryOutMinor ?? 0);
      if (earnedMinor < (snap.earnedMinor ?? 0) || payableMinor < snapPayable) {
        earnedMinor = Math.max(earnedMinor, snap.earnedMinor ?? 0);
        totalMinor = Math.max(totalMinor, snap.totalMinor ?? 0);
        payableMinor = Math.max(payableMinor, snapPayable);
      }
    }

    // Live payable always; PAID card/cash amend only via explicit UI «Изменить».
    if (existingForPreview?.status === PayrollPayoutStatus.PAID) {
      hints.push(
        'Выплата подтверждена — правка карты/кассы через «Изменить» (остаток пересчитается)',
      );
      if (
        kind === 'MONTH_SETTLEMENT' &&
        existingForPreview.priorPaidMinor !== priorAdvancePaidMinor
      ) {
        hints.push(
          'Аванс изменён после расчёта — перепроверьте карту/кассу 15-го',
        );
      }
    }

    // If this is an advance preview and settlement for the month is already PAID,
    // warn that changing advance fact will shift the 15th remainder.
    if (
      kind === 'ADVANCE_HALF' &&
      existingForPreview?.status === PayrollPayoutStatus.PAID
    ) {
      const y = Number(range.from.slice(0, 4));
      const m = Number(range.from.slice(5, 7));
      const settlementRange = monthSettlementRange(y, m);
      const settlement = await this.findPayoutForWave(
        clubId,
        userId,
        PrismaPayoutKind.MONTH_SETTLEMENT,
        settlementRange.from,
        settlementRange.to,
      );
      if (settlement?.status === PayrollPayoutStatus.PAID) {
        hints.push(
          'Расчёт 15-го уже выплачен — после правки аванса перепроверьте его карту/кассу',
        );
      }
    }

    const staffDebtMinor = await this.staffDebtMinorForPayout(clubId, userId);

    const carryBreakdown =
      kind === 'MONTH_SETTLEMENT'
        ? await this.buildCarryBreakdown(
            clubId,
            userId,
            range.from,
            carryInMinor,
            {
              carryInLines,
              carryOutLines: carryOutLinesPreview,
            },
          )
        : undefined;

    const preview: PayrollPayoutPreview = {
      kind,
      periodFrom: range.from,
      periodTo: range.to,
      performerId: userId,
      performerName,
      usesFixedAdvance,
      fixedAdvanceMinor,
      earnedMinor,
      priorPaidMinor,
      priorAdvancePaidMinor,
      priorAdvanceCardMinor,
      priorAdvanceCashMinor,
      totalMinor,
      carryInMinor,
      carryHint,
      carryBreakdown,
      latePayLines: kind === 'MONTH_SETTLEMENT' ? latePayLines : undefined,
      carryInLines: kind === 'MONTH_SETTLEMENT' ? carryInLines : undefined,
      payableMinor,
      staffDebtMinor,
      currency: summary.currency,
      existingPayout: existingForPreview
        ? this.mapPayout(existingForPreview)
        : undefined,
      summary,
      hints,
    };
    this.setCachedPayoutPreview(clubId, userId, kind, range.from, range.to, preview);
    return opts?.light ? this.slimPayoutPreview(preview) : preview;
  }

  async previewPayoutBatch(
    clubId: string,
    kind: PayrollPayoutKind,
    year: number,
    month: number,
    opts?: {
      periodFrom?: string;
      periodTo?: string;
      department?: ClubPayrollSectionId | 'ALL' | 'MANAGER';
      userIds?: string[];
    },
  ): Promise<PayrollPayoutPreview[]> {
    const staff = await this.listStaffPaySummaries(clubId);
    const dept = opts?.department ?? 'ALL';
    const idSet = opts?.userIds?.length ? new Set(opts.userIds) : null;
    const filtered = staff.filter((s) => {
      if (idSet && !idSet.has(s.userId)) return false;
      if (!idSet) {
        const section = this.sectionForStaff(
          s.employmentKind ?? 'STAFF',
          s.roles,
          s.track,
        );
        if (dept === 'ALL') return true;
        if (dept === 'MANAGER') {
          return s.roles.includes('MANAGER');
        }
        if (dept === 'ADMIN') {
          return section === 'ADMIN' && !s.roles.includes('MANAGER');
        }
        return section === dept;
      }
      return true;
    });
    // One rates pull for the whole sheet (each preview otherwise hits listRates).
    const rates = await this.listRates(clubId);
    // Parallel + light payload: «Все» for a busy month otherwise times out
    // (gateway 502 → «Не удалось выполнить действие»).
    return mapPool(filtered, CLUB_SUMMARY_CONCURRENCY, async (s) => {
      try {
        return await this.previewPayout(clubId, s.userId, kind, year, month, {
          periodFrom: opts?.periodFrom,
          periodTo: opts?.periodTo,
          light: true,
          rates,
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Ошибка расчёта сотрудника';
        const range =
          kind === 'ADVANCE_HALF'
            ? advanceHalfRange(year, month)
            : monthSettlementRange(year, month);
        const from = opts?.periodFrom?.trim() || range.from;
        const to = opts?.periodTo?.trim() || range.to;
        return {
          kind,
          periodFrom: from,
          periodTo: to,
          performerId: s.userId,
          performerName: s.name,
          usesFixedAdvance: false,
          fixedAdvanceMinor: 0,
          earnedMinor: 0,
          priorPaidMinor: 0,
          priorAdvancePaidMinor: 0,
          priorAdvanceCardMinor: 0,
          priorAdvanceCashMinor: 0,
          totalMinor: 0,
          carryInMinor: 0,
          payableMinor: 0,
          staffDebtMinor: 0,
          currency: 'BYN',
          summary: this.emptyPayoutSummary(s.userId, s.name, { from, to }, 'BYN'),
          hints: [`Не удалось рассчитать: ${msg}`],
        };
      }
    });
  }

  /** Minimal summary for card-only / failed batch rows (no work units). */
  private emptyPayoutSummary(
    performerId: string,
    performerName: string,
    range: { from: string; to: string },
    currency: string,
  ): PayrollPeriodSummary {
    return {
      from: range.from,
      to: range.to,
      performerId,
      performerName,
      openExceptions: 0,
      greenCount: 0,
      resolvedCount: 0,
      workUnits: [],
      baseSalaryMinor: 0,
      motivationMinor: 0,
      adjustmentsMinor: 0,
      adjustments: [],
      payChips: [],
      totalMinor: 0,
      currency,
      canLock: true,
      locked: false,
      paidPayouts: {
        advanceMinor: 0,
        advanceCardMinor: 0,
        advanceCashMinor: 0,
        settlementMinor: 0,
        settlementCardMinor: 0,
        settlementCashMinor: 0,
        totalPaidMinor: 0,
      },
      anomalyHints: [],
    };
  }

  /** Drop bulky fields the payouts table never renders. */
  private slimPayoutPreview(
    preview: PayrollPayoutPreview,
  ): PayrollPayoutPreview {
    const { sales: _sales, motivationBreakdown: _mb, ...rest } =
      preview.summary;
    return {
      ...preview,
      summary: {
        ...rest,
        workUnits: [],
        adjustments: [],
      },
    };
  }

  /**
   * Remember card/cash typed on the payout sheet.
   * DRAFT: does not mark paid / does not move staff balance until confirm.
   * PAID: amends the recorded split in place (live payable + staff balance on 15th).
   */
  async savePayoutDraft(
    actor: JwtPayload,
    input: {
      userId: string;
      kind: PayrollPayoutKind;
      year: number;
      month: number;
      periodFrom?: string;
      periodTo?: string;
      cardTransferMinor?: number;
      actualCashMinor?: number;
      /** Optimistic lock — ISO timestamp of last known payout.updatedAt. */
      expectedUpdatedAt?: string;
    },
  ): Promise<PayrollPayoutDto> {
    const clubId = requireClubId(actor);
    await this.assertPayoutRowEditable(
      clubId,
      actor.sub,
      input.kind,
      input.year,
      input.month,
      input.userId,
      input.periodFrom,
      input.periodTo,
    );
    const preview = await this.previewPayout(
      clubId,
      input.userId,
      input.kind,
      input.year,
      input.month,
      {
        periodFrom: input.periodFrom,
        periodTo: input.periodTo,
        light: true,
        preferCache: true,
      },
    );
    const kind =
      input.kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT;
    const existing = await this.findPayoutForWave(
      clubId,
      input.userId,
      kind,
      preview.periodFrom,
      preview.periodTo,
    );
    if (existing?.status === PayrollPayoutStatus.PAID) {
      throw new BadRequestException(
        'Выплата уже подтверждена — измените через «Изменить» → «Сохранить», либо верните в черновик',
      );
    }
    if (existing && input.expectedUpdatedAt) {
      await this.assertPayoutNotStale(existing, input.expectedUpdatedAt);
    }

    const card = Math.max(0, Math.round(input.cardTransferMinor ?? 0));
    const actualCash = Math.round(
      input.actualCashMinor ?? preview.payableMinor - card,
    );
    const periodFrom = dateOnly(preview.periodFrom);
    const periodTo = dateOnly(preview.periodTo);
    const data = {
      periodFrom,
      periodTo,
      earnedMinor: preview.earnedMinor,
      priorPaidMinor: preview.priorPaidMinor,
      totalMinor: preview.totalMinor,
      cardTransferMinor: card,
      cashMinor: preview.payableMinor - card,
      actualCashMinor: actualCash,
      carryInMinor: preview.carryInMinor,
      carryOutMinor: preview.payableMinor - (card + actualCash),
      currency: preview.currency,
      status: PayrollPayoutStatus.DRAFT,
      paidAt: null,
      note: null as string | null,
      createdById: actor.sub,
    };

    // Draft / «Сохранено» must not leave a hard period lock — otherwise Staff
    // rates fail with «период закрыт» while the employee report still shows open.
    const clearDraftLocks = async () => {
      await this.prisma.payrollPeriodLock.deleteMany({
        where: {
          clubId,
          userId: input.userId,
          periodFrom,
          periodTo,
        },
      });
    };

    if (existing) {
      const row = await this.prisma.payrollPayout.update({
        where: { id: existing.id },
        data,
        include: { user: true },
      });
      await clearDraftLocks();
      // Draft card/cash does not change club PAID totals — keep summary cache.
      return this.mapPayout(row);
    }

    try {
      const row = await this.prisma.payrollPayout.create({
        data: {
          clubId,
          userId: input.userId,
          kind,
          ...data,
        },
        include: { user: true },
      });
      await clearDraftLocks();
      return this.mapPayout(row);
    } catch (e) {
      if (
        typeof e === 'object' &&
        e !== null &&
        'code' in e &&
        (e as { code?: string }).code === 'P2002'
      ) {
        throw new BadRequestException('Эта выплата уже зафиксирована');
      }
      throw e;
    }
  }

  /**
   * Confirm (or amend) a wave payout. Re-confirming a PAID row updates card/cash
   * from live payable. Staff balance moves only on MONTH_SETTLEMENT (15th).
   */
  async confirmPayout(
    actor: JwtPayload,
    input: {
      userId: string;
      kind: PayrollPayoutKind;
      year: number;
      month: number;
      periodFrom?: string;
      periodTo?: string;
      cardTransferMinor?: number;
      actualCashMinor?: number;
      note?: string;
      expectedUpdatedAt?: string;
    },
  ): Promise<PayrollPayoutDto> {
    const clubId = requireClubId(actor);
    await this.assertPayoutRowEditable(
      clubId,
      actor.sub,
      input.kind,
      input.year,
      input.month,
      input.userId,
      input.periodFrom,
      input.periodTo,
    );
    const preview = await this.previewPayout(
      clubId,
      input.userId,
      input.kind,
      input.year,
      input.month,
      {
        periodFrom: input.periodFrom,
        periodTo: input.periodTo,
        light: true,
        preferCache: true,
      },
    );
    const card = Math.max(0, Math.round(input.cardTransferMinor ?? 0));
    const suggestedCash = preview.payableMinor - card;
    const actualCash =
      input.actualCashMinor !== undefined && input.actualCashMinor !== null
        ? Math.round(input.actualCashMinor)
        : suggestedCash;
    if (actualCash < 0) {
      throw new BadRequestException('Сумма из кассы не может быть отрицательной');
    }
    const payable = preview.payableMinor;
    const paid = card + actualCash;
    if (isPayoutOverTolerance(payable, paid)) {
      throw new BadRequestException(
        `Карта+касса (${(paid / 100).toFixed(2)}) больше «к выплате» (${(payable / 100).toFixed(2)}) более чем на ${(PAYOUT_OVERPAY_TOLERANCE_MINOR / 100).toFixed(2)} BYN (округление). Чтобы выдать больше — добавьте премию.`,
      );
    }
    const kind =
      input.kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT;
    const isSettlement = kind === PrismaPayoutKind.MONTH_SETTLEMENT;

    const latePayLines = preview.latePayLines ?? [];
    const carryInLines = preview.carryInLines ?? [];
    const latePaySum = latePayEarnSumMinor(latePayLines);
    const carryInLinesSum = latePayEarnSumMinor(carryInLines);
    const coverSplit = ordinaryPayableForCover({
      totalMinor: preview.totalMinor,
      latePaySumMinor: latePaySum,
      carryInMinor: preview.carryInMinor ?? 0,
      carryInLinesSumMinor: carryInLinesSum,
    });
    const linesToCover = mergeCarryLines(carryInLines, latePayLines);
    const periodFrom = dateOnly(preview.periodFrom);
    const periodTo = dateOnly(preview.periodTo);
    const existing = await this.findPayoutForWave(
      clubId,
      input.userId,
      kind,
      preview.periodFrom,
      preview.periodTo,
    );
    if (existing && input.expectedUpdatedAt) {
      await this.assertPayoutNotStale(existing, input.expectedUpdatedAt);
    }
    const amendingPaid = existing?.status === PayrollPayoutStatus.PAID;
    const covered = isSettlement
      ? coverLatePayWithPayment({
          ordinaryPayableMinor: coverSplit.ordinaryPayableMinor,
          lines: linesToCover,
          paidMinor: paid + coverSplit.paidCreditMinor,
        })
      : {
          uncoveredLines: [] as import('@fitgo/shared-types').PayrollCarryLine[],
          carryOutMinor: 0,
          orphanMinor: 0,
        };
    const liveCarryOut = isSettlement ? covered.carryOutMinor : 0;
    const storedCarryOutLines = parseCarryLines(
      (existing as { carryOutLines?: unknown } | null)?.carryOutLines,
    );
    const carryOutMinor = isSettlement
      ? amendingPaid
        ? settlePaidCarryOutMinor({
            storedCarryOutMinor: existing?.carryOutMinor ?? 0,
            liveCarryOutMinor: liveCarryOut,
          })
        : liveCarryOut
      : 0;
    const carryOutLines = isSettlement
      ? carryOutMinor === liveCarryOut
        ? covered.uncoveredLines
        : storedCarryOutLines.length > 0
          ? storedCarryOutLines
          : covered.uncoveredLines
      : [];
    const carryInLinesSnap = isSettlement ? carryInLines : [];

    const waveLabel =
      input.kind === 'ADVANCE_HALF' ? 'аванса 25-е' : 'расчёта 15-е';
    const carryHint =
      !isSettlement || carryOutMinor === 0
        ? null
        : carryOutMinor > 0
          ? `недоплата ${(carryOutMinor / 100).toFixed(2)} с ${waveLabel} ${preview.periodFrom}–${preview.periodTo}`
          : `переплата ${(Math.abs(carryOutMinor) / 100).toFixed(2)} с ${waveLabel} ${preview.periodFrom}–${preview.periodTo}`;
    const data = {
      earnedMinor: preview.earnedMinor,
      priorPaidMinor: preview.priorPaidMinor,
      totalMinor: preview.totalMinor,
      cardTransferMinor: card,
      cashMinor: suggestedCash,
      actualCashMinor: actualCash,
      carryInMinor: preview.carryInMinor,
      // Advance: do not park under/over in staff balance (fact deducted on 15th).
      carryOutMinor: isSettlement ? carryOutMinor : 0,
      carryInLines: isSettlement ? (carryInLinesSnap as object[]) : undefined,
      carryOutLines: isSettlement ? (carryOutLines as object[]) : undefined,
      currency: preview.currency,
      status: PayrollPayoutStatus.PAID,
      paidAt: amendingPaid ? (existing.paidAt ?? new Date()) : new Date(),
      note: input.note?.trim() || null,
      createdById: actor.sub,
    };

    const row = await this.prisma.$transaction(async (tx) => {
      const payout = existing
        ? await tx.payrollPayout.update({
            where: { id: existing.id },
            data: { periodFrom, periodTo, ...data },
            include: { user: true },
          })
        : await tx.payrollPayout.create({
            data: {
              clubId,
              userId: input.userId,
              kind,
              periodFrom,
              periodTo,
              ...data,
            },
            include: { user: true },
          });

      if (isSettlement) {
        await tx.payrollStaffBalance.upsert({
          where: { clubId_userId: { clubId, userId: input.userId } },
          create: {
            clubId,
            userId: input.userId,
            balanceMinor: carryOutMinor,
            hint: carryHint,
          },
          update: {
            balanceMinor: carryOutMinor,
            hint: carryHint,
          },
        });
      }

      await tx.payrollPeriodLock.upsert({
        where: {
          clubId_userId_periodFrom_periodTo: {
            clubId,
            userId: input.userId,
            periodFrom,
            periodTo,
          },
        },
        create: {
          clubId,
          userId: input.userId,
          periodFrom,
          periodTo,
          lockedById: actor.sub,
        },
        update: { lockedAt: new Date(), lockedById: actor.sub },
      });

      return payout;
    });

    this.invalidateClubSummaryCache(clubId);
    this.invalidatePayoutPreviewCache(clubId, input.userId);
    return this.mapPayout(row);
  }

  /**
   * Undo accidental PAID → DRAFT. Restores staff balance to this wave's
   * carryIn (state before the payment was applied) and drops the period lock.
   */
  async reopenPayoutToDraft(
    actor: JwtPayload,
    input: {
      userId: string;
      kind: PayrollPayoutKind;
      year: number;
      month: number;
      periodFrom?: string;
      periodTo?: string;
    },
  ): Promise<PayrollPayoutDto> {
    const clubId = requireClubId(actor);
    await this.assertPayoutRowEditable(
      clubId,
      actor.sub,
      input.kind,
      input.year,
      input.month,
      input.userId,
      input.periodFrom,
      input.periodTo,
    );
    const preview = await this.previewPayout(
      clubId,
      input.userId,
      input.kind,
      input.year,
      input.month,
      {
        periodFrom: input.periodFrom,
        periodTo: input.periodTo,
        light: true,
        preferCache: true,
      },
    );
    const kind =
      input.kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT;
    const existing = await this.findPayoutForWave(
      clubId,
      input.userId,
      kind,
      preview.periodFrom,
      preview.periodTo,
    );
    if (!existing || existing.status !== PayrollPayoutStatus.PAID) {
      throw new BadRequestException('Нет подтверждённой выплаты для возврата в черновик');
    }
    if (existing.kind !== kind) {
      throw new BadRequestException('Тип выплаты не совпадает с запросом');
    }
    const periodFrom = dateOnly(preview.periodFrom);
    const periodTo = dateOnly(preview.periodTo);
    const restoreBalance = existing.carryInMinor ?? 0;
    const isSettlement = kind === PrismaPayoutKind.MONTH_SETTLEMENT;
    const restoreHint =
      isSettlement && restoreBalance !== 0
        ? `восстановлен перенос до выплаты ${preview.periodFrom}–${preview.periodTo}`
        : null;

    // Keep period lock when a PAID advance occupies the exact same dates
    // (shared unique key) — reopen settlement must not undo advance.
    let dropLock = true;
    if (isSettlement) {
      const paidAdvancesSameRange = await this.prisma.payrollPayout.findMany({
        where: {
          clubId,
          userId: input.userId,
          kind: PrismaPayoutKind.ADVANCE_HALF,
          status: PayrollPayoutStatus.PAID,
          periodFrom,
          periodTo,
        },
        select: { periodFrom: true, periodTo: true },
      });
      dropLock = shouldDropPeriodLockOnSettlementReopen({
        settlementFrom: preview.periodFrom,
        settlementTo: preview.periodTo,
        paidAdvances: paidAdvancesSameRange.map((a) => ({
          periodFrom: utcDateKey(a.periodFrom),
          periodTo: utcDateKey(a.periodTo),
        })),
      });
    }

    const row = await this.prisma.$transaction(async (tx) => {
      const payout = await tx.payrollPayout.update({
        where: { id: existing.id },
        data: {
          status: PayrollPayoutStatus.DRAFT,
          paidAt: null,
          // Keep typed card/cash; recalculate remainder vs live payable.
          carryInMinor: preview.carryInMinor,
          carryOutMinor: preview.payableMinor -
            (existing.cardTransferMinor +
              (existing.actualCashMinor ?? existing.cashMinor)),
          totalMinor: preview.totalMinor,
          earnedMinor: preview.earnedMinor,
          priorPaidMinor: preview.priorPaidMinor,
        },
        include: { user: true },
      });

      if (isSettlement) {
        await tx.payrollStaffBalance.upsert({
          where: { clubId_userId: { clubId, userId: input.userId } },
          create: {
            clubId,
            userId: input.userId,
            balanceMinor: restoreBalance,
            hint: restoreHint,
          },
          update: {
            balanceMinor: restoreBalance,
            hint: restoreHint,
          },
        });
      }

      if (dropLock) {
        await tx.payrollPeriodLock.deleteMany({
          where: {
            clubId,
            userId: input.userId,
            periodFrom,
            periodTo,
          },
        });
      }

      return payout;
    });

    this.invalidateClubSummaryCache(clubId);
    this.invalidatePayoutPreviewCache(clubId, input.userId);
    return this.mapPayout(row);
  }

  async confirmPayoutBatch(
    actor: JwtPayload,
    input: {
      kind: PayrollPayoutKind;
      year: number;
      month: number;
      periodFrom?: string;
      periodTo?: string;
      items: Array<{
        userId: string;
        cardTransferMinor?: number;
        actualCashMinor?: number;
        note?: string;
        expectedUpdatedAt?: string;
      }>;
    },
  ): Promise<PayrollPayoutDto[]> {
    return mapPool(input.items, CLUB_SUMMARY_CONCURRENCY, async (item) =>
      this.confirmPayout(actor, {
        userId: item.userId,
        kind: input.kind,
        year: input.year,
        month: input.month,
        periodFrom: input.periodFrom,
        periodTo: input.periodTo,
        cardTransferMinor: item.cardTransferMinor,
        actualCashMinor: item.actualCashMinor,
        note: item.note,
        expectedUpdatedAt: item.expectedUpdatedAt,
      }),
    );
  }

  async listPayouts(
    clubId: string,
    userId: string,
  ): Promise<PayrollPayoutDto[]> {
    const rows = await this.prisma.payrollPayout.findMany({
      where: { clubId, userId, status: PayrollPayoutStatus.PAID },
      include: { user: true },
      orderBy: [{ periodFrom: 'desc' }, { kind: 'asc' }],
      take: 24,
    });
    return rows.map((r) => this.mapPayout(r));
  }

  /** Latest PAID 15th settlement strictly before this period (for carry). */
  private async findPriorSettlement(
    clubId: string,
    userId: string,
    beforePeriodFromIso: string,
  ): Promise<{
    carryOutMinor: number;
    carryOutLines: import('@fitgo/shared-types').PayrollCarryLine[];
    periodFrom: string;
    periodTo: string;
  } | null> {
    const before = dateOnly(beforePeriodFromIso);
    const row = await this.prisma.payrollPayout.findFirst({
      where: {
        clubId,
        userId,
        kind: PrismaPayoutKind.MONTH_SETTLEMENT,
        status: PayrollPayoutStatus.PAID,
        periodFrom: { lt: before },
      },
      orderBy: { periodFrom: 'desc' },
      select: {
        carryOutMinor: true,
        carryOutLines: true,
        periodFrom: true,
        periodTo: true,
      },
    });
    if (!row) return null;
    return {
      carryOutMinor: row.carryOutMinor,
      carryOutLines: parseCarryLines(row.carryOutLines),
      periodFrom: utcDateKey(row.periodFrom),
      periodTo: utcDateKey(row.periodTo),
    };
  }

  private async findPriorSettlementCarryOut(
    clubId: string,
    userId: string,
    beforePeriodFromIso: string,
  ): Promise<number | null> {
    const row = await this.findPriorSettlement(
      clubId,
      userId,
      beforePeriodFromIso,
    );
    return row ? row.carryOutMinor : null;
  }

  /**
   * Up to 6 prior PAID 15th settlements (newest first) for «перенос» drill-down.
   */
  private async buildCarryBreakdown(
    clubId: string,
    userId: string,
    beforePeriodFromIso: string,
    carryInMinor: number,
    lines?: {
      carryInLines?: import('@fitgo/shared-types').PayrollCarryLine[];
      carryOutLines?: import('@fitgo/shared-types').PayrollCarryLine[];
    },
  ): Promise<PayrollCarryBreakdown> {
    const before = dateOnly(beforePeriodFromIso);
    const rows = await this.prisma.payrollPayout.findMany({
      where: {
        clubId,
        userId,
        kind: PrismaPayoutKind.MONTH_SETTLEMENT,
        status: PayrollPayoutStatus.PAID,
        periodFrom: { lt: before },
      },
      orderBy: { periodFrom: 'desc' },
      take: 6,
      select: {
        periodFrom: true,
        periodTo: true,
        cardTransferMinor: true,
        cashMinor: true,
        actualCashMinor: true,
        carryOutMinor: true,
      },
    });
    const chain: PayrollCarryChainLink[] = rows.map((r) => {
      const paidMinor =
        r.cardTransferMinor + (r.actualCashMinor ?? r.cashMinor);
      const carryOutMinor = r.carryOutMinor ?? 0;
      const payableMinor = paidMinor + carryOutMinor;
      const kind =
        carryOutMinor > 0
          ? ('UNDERPAY' as const)
          : carryOutMinor < 0
            ? ('OVERPAY' as const)
            : ('CLOSED' as const);
      return {
        periodFrom: utcDateKey(r.periodFrom),
        periodTo: utcDateKey(r.periodTo),
        payableMinor,
        paidMinor,
        carryOutMinor,
        kind,
      };
    });
    const priorSettlementCarryOutMinor =
      chain.length > 0 ? chain[0]!.carryOutMinor : null;
    const snapshotMismatch =
      priorSettlementCarryOutMinor !== null &&
      Math.round(carryInMinor) !== Math.round(priorSettlementCarryOutMinor);
    return {
      carryInMinor: Math.round(carryInMinor),
      priorSettlementCarryOutMinor,
      snapshotMismatch,
      chain,
      carryInLines: lines?.carryInLines,
      carryOutLines: lines?.carryOutLines,
    };
  }

  /**
   * Find a payout for a wave window. Also matches legacy rows written with
   * local `T00:00:00` in Europe/Minsk (stored as calendar day−1 on `@db.Date`).
   */
  private async findPayoutForWave(
    clubId: string,
    userId: string,
    kind: PrismaPayoutKind,
    periodFromIso: string,
    periodToIso: string,
  ) {
    const exactFrom = dateOnly(periodFromIso);
    const exactTo = dateOnly(periodToIso);
    const exact = await this.prisma.payrollPayout.findFirst({
      where: {
        clubId,
        userId,
        kind,
        periodFrom: exactFrom,
        periodTo: exactTo,
        status: { in: [PayrollPayoutStatus.PAID, PayrollPayoutStatus.DRAFT] },
      },
      include: { user: true },
    });
    if (exact) return exact;

    const legacyFrom = dateOnly(addCalendarDays(periodFromIso, -1));
    const legacyTo = dateOnly(addCalendarDays(periodToIso, -1));
    return this.prisma.payrollPayout.findFirst({
      where: {
        clubId,
        userId,
        kind,
        periodFrom: legacyFrom,
        periodTo: legacyTo,
        status: { in: [PayrollPayoutStatus.PAID, PayrollPayoutStatus.DRAFT] },
      },
      include: { user: true },
    });
  }

  private mapPayout(row: {
    id: string;
    userId: string;
    kind: PrismaPayoutKind;
    periodFrom: Date;
    periodTo: Date;
    earnedMinor: number;
    priorPaidMinor: number;
    totalMinor: number;
    cardTransferMinor: number;
    cashMinor: number;
    actualCashMinor?: number;
    carryInMinor?: number;
    carryOutMinor?: number;
    carryInLines?: unknown;
    carryOutLines?: unknown;
    currency: string;
    status: PayrollPayoutStatus;
    paidAt: Date | null;
    note: string | null;
    createdAt: Date;
    updatedAt?: Date;
    createdById?: string;
    user: { firstName: string; lastName: string };
  }): PayrollPayoutDto {
    const carryInLines = parseCarryLines(row.carryInLines);
    const carryOutLines = parseCarryLines(row.carryOutLines);
    return {
      id: row.id,
      userId: row.userId,
      userName: `${row.user.lastName} ${row.user.firstName}`.trim(),
      kind: row.kind as PayrollPayoutKind,
      periodFrom: row.periodFrom.toISOString().slice(0, 10),
      periodTo: row.periodTo.toISOString().slice(0, 10),
      earnedMinor: row.earnedMinor,
      priorPaidMinor: row.priorPaidMinor,
      totalMinor: row.totalMinor,
      cardTransferMinor: row.cardTransferMinor,
      cashMinor: row.cashMinor,
      actualCashMinor: row.actualCashMinor ?? row.cashMinor,
      carryInMinor: row.carryInMinor ?? 0,
      carryOutMinor: row.carryOutMinor ?? 0,
      carryInLines: carryInLines.length ? carryInLines : undefined,
      carryOutLines: carryOutLines.length ? carryOutLines : undefined,
      currency: row.currency,
      status: row.status as PayrollPayoutDto['status'],
      paidAt: row.paidAt?.toISOString(),
      note: row.note ?? undefined,
      createdAt: row.createdAt.toISOString(),
      updatedAt: (row.updatedAt ?? row.createdAt).toISOString(),
      updatedById: row.createdById,
    };
  }

  async upsertCompensation(
    actor: JwtPayload,
    input: {
      userId: string;
      baseSalaryMinor: number;
      currency?: string;
      effectiveFrom: string;
      payProfile?: StaffPayProfile;
    },
  ): Promise<StaffCompensationDto> {
    const clubId = requireClubId(actor);
    const row = await this.prisma.staffCompensation.create({
      data: {
        clubId,
        userId: input.userId,
        baseSalaryMinor: input.baseSalaryMinor,
        currency: input.currency ?? 'BYN',
        effectiveFrom: dateOnly(input.effectiveFrom),
        ...(input.payProfile
          ? { payProfile: input.payProfile as object }
          : {}),
      },
      include: { user: true },
    });
    const profile = asPayProfile(row.payProfile);
    return {
      id: row.id,
      userId: row.userId,
      userName: `${row.user.lastName} ${row.user.firstName}`.trim(),
      baseSalaryMinor: row.baseSalaryMinor,
      currency: row.currency,
      effectiveFrom: input.effectiveFrom,
      payProfile: profile,
      payChips: payProfileSummary(profile),
    };
  }

  async getStaffPayProfile(
    clubId: string,
    userId: string,
  ): Promise<StaffCompensationDto | null> {
    const rows = await this.prisma.staffCompensation.findMany({
      where: { clubId, userId },
      include: { user: true },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
    });
    if (!rows.length) return null;
    const today = localTodayIso();
    const asOf =
      this.pickCompensationRow(rows, today) ?? rows[rows.length - 1]!;
    const profile = asPayProfile(asOf.payProfile);
    const rateVersions = rows.map((r) => {
      const p = asPayProfile(r.payProfile);
      return {
        effectiveFrom: utcDateKey(r.effectiveFrom),
        payChips: payProfileSummary(p),
      };
    });
    // Collapse same-day duplicates (keep last by createdAt — already ascending).
    const deduped: typeof rateVersions = [];
    for (const v of rateVersions) {
      const last = deduped[deduped.length - 1];
      if (last && last.effectiveFrom === v.effectiveFrom) {
        deduped[deduped.length - 1] = v;
      } else {
        deduped.push(v);
      }
    }
    return {
      id: asOf.id,
      userId: asOf.userId,
      userName: `${asOf.user.lastName} ${asOf.user.firstName}`.trim(),
      baseSalaryMinor: asOf.baseSalaryMinor,
      currency: asOf.currency,
      effectiveFrom: utcDateKey(asOf.effectiveFrom),
      payProfile: profile,
      payChips: payProfileSummary(profile),
      rateVersions: deduped,
    };
  }

  async saveStaffPayProfile(
    actor: JwtPayload,
    input: {
      userId: string;
      baseSalaryMinor?: number;
      payProfile: StaffPayProfile;
      effectiveFrom?: string;
    },
  ): Promise<StaffCompensationDto> {
    const clubId = requireClubId(actor);
    const latest = await this.prisma.staffCompensation.findFirst({
      where: { clubId, userId: input.userId },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    let payProfile = input.payProfile;
    const slices = allPaySlices(payProfile);
    if (
      slices.some((s) => s.track === 'GROUP_TRAINER') &&
      !sliceForTrack(payProfile, 'GROUP_TRAINER').groupRateTiers?.length
    ) {
      const packed = { ...payProfile };
      const gt = sliceForTrack(packed, 'GROUP_TRAINER');
      const withTiers = {
        ...gt,
        groupRateTiers: DEFAULT_GROUP_RATE_TIERS.map((t) => ({ ...t })),
      };
      if (packed.track === 'GROUP_TRAINER') {
        payProfile = { ...packed, ...withTiers, byTrack: packed.byTrack };
      } else {
        payProfile = {
          ...packed,
          byTrack: {
            ...(packed.byTrack ?? {}),
            GROUP_TRAINER: withTiers,
          },
        };
      }
    }
    const baseSalaryMinor =
      input.baseSalaryMinor ?? latest?.baseSalaryMinor ?? 0;

    // Dated version: same day updates that row; new day creates a version.
    // Default (no date) = 1st of current month so a correction covers the open period.
    const effectiveFrom = input.effectiveFrom?.trim() || localMonthStartIso();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
      throw new BadRequestException('effectiveFrom: YYYY-MM-DD');
    }
    await this.assertCompensationDateOpen(
      clubId,
      input.userId,
      effectiveFrom,
    );

    const fromDate = dateOnly(effectiveFrom);
    const sameDay = await this.prisma.staffCompensation.findFirst({
      where: {
        clubId,
        userId: input.userId,
        effectiveFrom: fromDate,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (sameDay) {
      await this.prisma.staffCompensation.update({
        where: { id: sameDay.id },
        data: {
          baseSalaryMinor,
          payProfile: payProfile as object,
        },
      });
    } else {
      await this.prisma.staffCompensation.create({
        data: {
          clubId,
          userId: input.userId,
          baseSalaryMinor,
          currency: latest?.currency ?? 'BYN',
          effectiveFrom: fromDate,
          payProfile: payProfile as object,
        },
      });
    }
    // "Действует с D" means this scheme from D forward — drop later unlocked
    // versions so an accidental mid-month row (e.g. 14.10) no longer overrides.
    await this.supersedeLaterCompensationVersions(
      clubId,
      input.userId,
      effectiveFrom,
    );
    const dto = await this.getStaffPayProfile(clubId, input.userId);
    if (!dto) throw new NotFoundException('Сотрудник не найден');
    this.invalidateClubSummaryCache(clubId);
    this.invalidatePayoutPreviewCache(clubId, input.userId);
    return dto;
  }

  /**
   * Delete compensation versions after `effectiveFrom` that sit on open
   * (unlocked) days. Hard-locked period versions are kept.
   * ADVANCE_HALF locks do not protect versions — оклад is not in advance.
   */
  private async supersedeLaterCompensationVersions(
    clubId: string,
    userId: string,
    effectiveFrom: string,
  ) {
    const later = await this.prisma.staffCompensation.findMany({
      where: {
        clubId,
        userId,
        effectiveFrom: { gt: dateOnly(effectiveFrom) },
      },
      select: { id: true, effectiveFrom: true },
    });
    for (const row of later) {
      const iso = utcDateKey(row.effectiveFrom);
      const frozen = await this.compensationDayFrozen(clubId, userId, iso);
      if (frozen.frozen) continue;
      await this.prisma.staffCompensation.delete({ where: { id: row.id } });
    }
  }

  /**
   * Refuse saving a rate into a hard-locked day (month settlement / full
   * confirm). Paid ADVANCE_HALF alone must not block — оклад is paid on the
   * 15th, and clubs need to correct rates after the 25th advance wave.
   */
  private async assertCompensationDateOpen(
    clubId: string,
    userId: string,
    effectiveFrom: string,
  ) {
    const frozen = await this.compensationDayFrozen(
      clubId,
      userId,
      effectiveFrom,
    );
    if (!frozen.frozen || !frozen.until) return;
    const openFrom = (() => {
      const next = dateOnly(frozen.until);
      next.setUTCDate(next.getUTCDate() + 1);
      return utcDateKey(next);
    })();
    throw new BadRequestException(
      `Период до ${frozen.until} закрыт — ставка с ${effectiveFrom} недоступна. Выберите дату с ${openFrom}.`,
    );
  }

  /**
   * Hard freeze for rate versions — must match employee-report «Период закрыт»:
   * - paid MONTH_SETTLEMENT covering the day, or
   * - an explicit period lock that is not merely the ADVANCE_HALF wave.
   * ADVANCE_HALF / «Сохранено» (DRAFT) must not block Staff rate corrections.
   */
  private async compensationDayFrozen(
    clubId: string,
    userId: string,
    isoDay: string,
  ): Promise<{ frozen: boolean; until?: string }> {
    const day = dateOnly(isoDay);

    const monthSettled = await this.prisma.payrollPayout.findFirst({
      where: {
        clubId,
        userId,
        status: PayrollPayoutStatus.PAID,
        kind: PrismaPayoutKind.MONTH_SETTLEMENT,
        periodFrom: { lte: day },
        periodTo: { gte: day },
      },
      orderBy: { periodTo: 'desc' },
    });
    if (monthSettled) {
      return { frozen: true, until: utcDateKey(monthSettled.periodTo) };
    }

    // «Сохранено» (DRAFT) settlement covering this day: drop a stale lock on
    // the same wave (confirm → draft without lock cleanup) so rates can be
    // fixed while the report still shows «Период открыт». Keep the lock when
    // a PAID advance shares the exact same dates (shared unique key).
    const openDraft = await this.prisma.payrollPayout.findFirst({
      where: {
        clubId,
        userId,
        status: PayrollPayoutStatus.DRAFT,
        kind: PrismaPayoutKind.MONTH_SETTLEMENT,
        periodFrom: { lte: day },
        periodTo: { gte: day },
      },
      select: { periodFrom: true, periodTo: true },
    });
    if (openDraft) {
      const paidAdvanceSameRange = await this.prisma.payrollPayout.findFirst({
        where: {
          clubId,
          userId,
          status: PayrollPayoutStatus.PAID,
          kind: PrismaPayoutKind.ADVANCE_HALF,
          periodFrom: openDraft.periodFrom,
          periodTo: openDraft.periodTo,
        },
        select: { id: true },
      });
      if (!paidAdvanceSameRange) {
        await this.prisma.payrollPeriodLock.deleteMany({
          where: {
            clubId,
            userId,
            periodFrom: openDraft.periodFrom,
            periodTo: openDraft.periodTo,
          },
        });
      }
    }

    const locks = await this.prisma.payrollPeriodLock.findMany({
      where: {
        clubId,
        userId,
        periodFrom: { lte: day },
        periodTo: { gte: day },
      },
      orderBy: { periodTo: 'desc' },
    });
    if (!locks.length) return { frozen: false };

    const advances = await this.prisma.payrollPayout.findMany({
      where: {
        clubId,
        userId,
        status: PayrollPayoutStatus.PAID,
        kind: PrismaPayoutKind.ADVANCE_HALF,
      },
      select: { periodFrom: true, periodTo: true },
    });

    const hardLocks = locks.filter((locked) => {
      const from = utcDateKey(locked.periodFrom);
      const to = utcDateKey(locked.periodTo);
      // Advance wave locks never freeze оклад / motivation edits.
      if (
        advances.some((a) => {
          const af = utcDateKey(a.periodFrom);
          const at = utcDateKey(a.periodTo);
          return from >= af && to <= at;
        })
      ) {
        return false;
      }
      // Same-range DRAFT settlement ⇒ period still open for corrections.
      if (
        openDraft &&
        from === utcDateKey(openDraft.periodFrom) &&
        to === utcDateKey(openDraft.periodTo)
      ) {
        return false;
      }
      // Any DRAFT settlement covering this day ⇒ allow rate fix (UI open).
      if (openDraft) return false;
      return true;
    });

    if (!hardLocks.length) return { frozen: false };
    return { frozen: true, until: utcDateKey(hardLocks[0]!.periodTo) };
  }

  async listPayTemplates(clubId: string): Promise<StaffPayTemplateDto[]> {
    const rows = await this.prisma.staffPayTemplate.findMany({
      where: { clubId },
      orderBy: { track: 'asc' },
    });
    return rows
      .filter((row) => isPayTrack(row.track))
      .map((row) => this.mapPayTemplate(row));
  }

  /**
   * Save club default for one track from a staff card.
   * Does not change other employees — only the template used on new hires.
   */
  async savePayTemplate(
    actor: JwtPayload,
    input: {
      track: StaffPayTrack;
      baseSalaryMinor?: number;
      payProfile: StaffPayProfile | StaffPayTrackSlice;
      label?: string;
    },
  ): Promise<StaffPayTemplateDto> {
    const clubId = requireClubId(actor);
    if (!isPayTrack(input.track)) {
      throw new BadRequestException('Неизвестная схема мотивации');
    }
    const slice = sliceForTrack(
      'byTrack' in input.payProfile
        ? (input.payProfile as StaffPayProfile)
        : { ...(input.payProfile as StaffPayTrackSlice), track: input.track },
      input.track,
    );
    const { byTrack: _b, ...flat } = slice as StaffPayProfile;
    const paySlice: StaffPayTrackSlice = { ...flat, track: input.track };
    const includeSalary =
      input.track === 'PT' ||
      input.track === 'ADMIN' ||
      input.track === 'MANAGER';
    const baseSalaryMinor = includeSalary
      ? Math.max(0, Math.round(input.baseSalaryMinor ?? 0))
      : 0;
    const row = await this.prisma.staffPayTemplate.upsert({
      where: { clubId_track: { clubId, track: input.track } },
      create: {
        clubId,
        track: input.track,
        label: input.label?.trim() || PAY_TRACK_LABELS[input.track],
        baseSalaryMinor,
        payProfile: paySlice as object,
      },
      update: {
        label: input.label?.trim() || PAY_TRACK_LABELS[input.track],
        baseSalaryMinor,
        payProfile: paySlice as object,
      },
    });
    return this.mapPayTemplate(row);
  }

  /**
   * Apply club templates to one user (merge tracks). Does not touch other staff.
   */
  async applyPayTemplatesToUser(
    actor: JwtPayload,
    userId: string,
    tracks?: StaffPayTrack[],
    effectiveFrom?: string,
  ): Promise<StaffCompensationDto> {
    const clubId = requireClubId(actor);
    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      include: { roles: true },
    });
    if (!user) throw new NotFoundException('Сотрудник не найден');

    const wanted =
      tracks?.length && tracks.every(isPayTrack)
        ? tracks
        : this.defaultTracksForUser(user);
    if (!wanted.length) {
      throw new BadRequestException('Нет схем для применения шаблона');
    }

    const templates = await this.prisma.staffPayTemplate.findMany({
      where: { clubId, track: { in: wanted } },
    });
    if (!templates.length) {
      throw new BadRequestException(
        'Нет сохранённых шаблонов для выбранных схем. Сохраните шаблон на карточке сотрудника.',
      );
    }

    const existing = await this.getStaffPayProfile(clubId, userId);
    let merged: StaffPayProfile | undefined = existing?.payProfile;
    let baseSalaryMinor = existing?.baseSalaryMinor ?? 0;
    for (const row of templates) {
      if (!isPayTrack(row.track)) continue;
      const slice = row.payProfile as unknown as StaffPayTrackSlice;
      const asProfile: StaffPayProfile = { ...slice, track: row.track };
      merged = mergePayTracks(merged, asProfile, [row.track]);
      if (
        row.track === 'PT' ||
        row.track === 'ADMIN' ||
        row.track === 'MANAGER'
      ) {
        baseSalaryMinor = row.baseSalaryMinor;
      }
    }
    if (!merged) {
      throw new BadRequestException('Шаблон пуст');
    }
    return this.saveStaffPayProfile(actor, {
      userId,
      baseSalaryMinor,
      payProfile: merged,
      effectiveFrom,
    });
  }

  /** Tracks to seed for a newly created / synced user. */
  defaultTracksForUser(user: {
    roles: Array<{ role: Role }>;
    groupPrograms?: boolean | null;
    trainerStaff?: boolean | null;
    trainerClub?: boolean | null;
    trainerReformers?: boolean | null;
    trainerGroupsSet?: boolean | null;
  }): StaffPayTrack[] {
    const roles = user.roles.map((r) => r.role);
    const tracks: StaffPayTrack[] = [];
    if (roles.includes(Role.MANAGER)) tracks.push('MANAGER');
    if (roles.includes(Role.ADMIN)) tracks.push('ADMIN');
    if (roles.includes(Role.SPECIALIST)) tracks.push('SPA');
    if (roles.includes(Role.TECH)) tracks.push('TECH');
    if (roles.includes(Role.TRAINER)) {
      const flags = trainerPayFlags({
        roles: roles.map(String),
        groupPrograms: user.groupPrograms,
        trainerStaff: user.trainerStaff,
        trainerClub: user.trainerClub,
        trainerReformers: user.trainerReformers,
        trainerGroupsSet: user.trainerGroupsSet,
      });
      if (flags.gp) tracks.push('GROUP_TRAINER');
      if (flags.staff) tracks.push('PT');
      if (flags.club) tracks.push('CLUB');
      if (flags.reformers) tracks.push('REFORMER');
    }
    return tracks;
  }

  /**
   * Apply templates after sync/create without JWT actor (system path).
   * No-op when no templates match.
   */
  async applyPayTemplatesForNewUser(
    clubId: string,
    userId: string,
    tracks?: StaffPayTrack[],
  ): Promise<boolean> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      include: { roles: true },
    });
    if (!user) return false;
    const wanted = tracks?.length
      ? tracks.filter(isPayTrack)
      : this.defaultTracksForUser(user);
    if (!wanted.length) return false;
    const templates = await this.prisma.staffPayTemplate.findMany({
      where: { clubId, track: { in: wanted } },
    });
    if (!templates.length) return false;

    let merged: StaffPayProfile | undefined;
    let baseSalaryMinor = 0;
    for (const row of templates) {
      if (!isPayTrack(row.track)) continue;
      const slice = row.payProfile as unknown as StaffPayTrackSlice;
      const asProfile: StaffPayProfile = { ...slice, track: row.track };
      merged = mergePayTracks(merged, asProfile, [row.track]);
      if (
        row.track === 'PT' ||
        row.track === 'ADMIN' ||
        row.track === 'MANAGER'
      ) {
        baseSalaryMinor = row.baseSalaryMinor;
      }
    }
    if (!merged) return false;
    // Month start — same default as manual save — so a mid-month hire
    // does not create a "с 14.10" version that later overrides 01.10.
    await this.prisma.staffCompensation.create({
      data: {
        clubId,
        userId,
        baseSalaryMinor,
        currency: 'BYN',
        effectiveFrom: dateOnly(localMonthStartIso()),
        payProfile: merged as object,
      },
    });
    return true;
  }

  private mapPayTemplate(row: {
    track: string;
    label: string | null;
    baseSalaryMinor: number;
    payProfile: unknown;
    updatedAt: Date;
  }): StaffPayTemplateDto {
    const track = isPayTrack(row.track) ? row.track : 'PT';
    const slice = {
      ...(row.payProfile as StaffPayTrackSlice),
      track,
    };
    return {
      track,
      label: row.label?.trim() || PAY_TRACK_LABELS[track],
      baseSalaryMinor: row.baseSalaryMinor,
      payProfile: slice,
      payChips: payProfileSummary({ ...slice, track }),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /**
   * Copy source pay slices (+ base salary) to peers in the given departments.
   * Merges only the matching track(s) so multi-role peers keep other schemes.
   */
  async copyStaffPayProfile(
    actor: JwtPayload,
    sourceUserId: string,
    departments: StaffDepartment[],
    tracks?: StaffPayTrack[],
    trainerGroups?: TrainerGroupId[],
    effectiveFrom?: string,
  ): Promise<{ copied: number; skipped: number }> {
    const clubId = requireClubId(actor);
    const source = await this.getStaffPayProfile(clubId, sourceUserId);
    if (!source?.payProfile) {
      throw new BadRequestException('Сначала сохраните мотивацию у источника');
    }
    const fromDate = effectiveFrom?.trim() || localMonthStartIso();
    if (trainerGroups?.length) {
      const allowed: TrainerGroupId[] = ['GP', 'STAFF', 'CLUB', 'REFORMER'];
      const groups = [...new Set(trainerGroups)].filter((g): g is TrainerGroupId =>
        allowed.includes(g),
      );
      if (!groups.length) {
        throw new BadRequestException('Укажите группу тренеров');
      }
      const copiedIds = new Set<string>();
      const ordered = (
        ['GP', 'CLUB', 'STAFF', 'REFORMER'] as TrainerGroupId[]
      ).filter((g) => groups.includes(g));
      for (const group of ordered) {
        const track = TRAINER_GROUP_TRACK[group];
        const peers = await this.prisma.user.findMany({
          where: {
            clubId,
            isActive: true,
            id: { not: sourceUserId },
            roles: { some: { role: Role.TRAINER } },
            ...(group === 'GP' ? { groupPrograms: true } : {}),
            ...(group === 'CLUB' ? { trainerClub: true } : {}),
            ...(group === 'REFORMER' ? { trainerReformers: true } : {}),
            ...(group === 'STAFF'
              ? {
                  OR: [
                    { trainerStaff: true },
                    {
                      trainerGroupsSet: false,
                      groupPrograms: false,
                      trainerStaff: false,
                      trainerClub: false,
                      trainerReformers: false,
                    },
                  ],
                }
              : {}),
          },
          select: { id: true },
        });
        for (const peer of peers) {
          const existing = await this.getStaffPayProfile(clubId, peer.id);
          const merged = mergePayTracks(
            existing?.payProfile,
            source.payProfile,
            [track],
          );
          await this.saveStaffPayProfile(actor, {
            userId: peer.id,
            baseSalaryMinor:
              group === 'STAFF'
                ? source.baseSalaryMinor
                : (existing?.baseSalaryMinor ?? 0),
            effectiveFrom: fromDate,
            payProfile: merged,
          });
          copiedIds.add(peer.id);
        }
      }
      return { copied: copiedIds.size, skipped: 0 };
    }
    if (!departments.length) {
      throw new BadRequestException('Укажите подразделение для копирования');
    }
    const roleMap: Record<StaffDepartment, Role> = {
      ADMIN: Role.ADMIN,
      MANAGER: Role.MANAGER,
      TRAINER: Role.TRAINER,
      SPECIALIST: Role.SPECIALIST,
      TECH: Role.TECH,
      EXTERNAL: Role.SPECIALIST,
    };
    const roles = departments.map((d) => roleMap[d]);
    const tracksToCopy: StaffPayTrack[] =
      tracks?.length
        ? tracks
        : departments.flatMap((d) =>
            d === 'ADMIN'
              ? (['ADMIN'] as StaffPayTrack[])
              : d === 'MANAGER'
                ? (['MANAGER'] as StaffPayTrack[])
                : d === 'SPECIALIST'
                  ? (['SPA'] as StaffPayTrack[])
                  : d === 'TECH'
                    ? (['TECH'] as StaffPayTrack[])
                    : (['PT', 'GROUP_TRAINER'] as StaffPayTrack[]),
          );

    const peers = await this.prisma.user.findMany({
      where: {
        clubId,
        isActive: true,
        archivedAt: null,
        id: { not: sourceUserId },
        roles: { some: { role: { in: roles } } },
      },
      select: { id: true },
    });
    let copied = 0;
    for (const peer of peers) {
      const existing = await this.getStaffPayProfile(clubId, peer.id);
      const merged = mergePayTracks(
        existing?.payProfile,
        source.payProfile,
        tracksToCopy,
      );
      await this.saveStaffPayProfile(actor, {
        userId: peer.id,
        baseSalaryMinor: source.baseSalaryMinor,
        effectiveFrom: fromDate,
        payProfile: merged,
      });
      copied += 1;
    }
    return { copied, skipped: 0 };
  }

  async listStaffPaySummaries(
    clubId: string,
    opts?: { excludeClubTrainerOnly?: boolean },
  ): Promise<StaffPaySummary[]> {
    const users = await this.prisma.user.findMany({
      where: {
        clubId,
        isActive: true,
        archivedAt: null,
        roles: {
          some: {
            role: {
              in: [
                Role.SPECIALIST,
                Role.TECH,
                Role.TRAINER,
                Role.ADMIN,
                Role.MANAGER,
              ],
            },
          },
        },
      },
      include: { roles: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const eligible = (
      opts?.excludeClubTrainerOnly
        ? users.filter((u) => !isClubTrainerOnlyPayrollSkip(u))
        : users
    ).filter((u) => !u.excludeFromPayrollMotivation);
    const today = localTodayIso();
    const comps = await this.prisma.staffCompensation.findMany({
      where: {
        clubId,
        userId: { in: eligible.map((u) => u.id) },
        effectiveFrom: { lte: dateOnly(today) },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const latest = new Map<string, (typeof comps)[0]>();
    for (const c of comps) {
      if (!latest.has(c.userId)) latest.set(c.userId, c);
    }
    return eligible.map((u) => {
      const c = latest.get(u.id);
      const profile = asPayProfile(c?.payProfile);
      const roles = u.roles.map((r) => r.role);
      const track =
        profile?.track ??
        (roles.includes(Role.MANAGER)
          ? ('MANAGER' as StaffPayTrack)
          : roles.includes(Role.SPECIALIST)
            ? ('SPA' as StaffPayTrack)
            : roles.includes(Role.TECH)
              ? ('TECH' as StaffPayTrack)
              : roles.includes(Role.TRAINER)
                ? ('PT' as StaffPayTrack)
                : roles.includes(Role.ADMIN)
                  ? ('ADMIN' as StaffPayTrack)
                  : undefined);
      return {
        userId: u.id,
        name: `${u.lastName} ${u.firstName}`.trim(),
        roles,
        track,
        payChips: payProfileSummary(
          profile ?? (track ? { track } : undefined),
        ),
        baseSalaryMinor: c?.baseSalaryMinor ?? 0,
        currency: c?.currency ?? 'BYN',
        employmentKind:
          u.employmentKind === PrismaEmploymentKind.EXTERNAL
            ? 'EXTERNAL'
            : 'STAFF',
        excludeFromPayrollMotivation: u.excludeFromPayrollMotivation ?? false,
      };
    });
  }

  async listCompensations(clubId: string): Promise<StaffCompensationDto[]> {
    const rows = await this.prisma.staffCompensation.findMany({
      where: { clubId },
      include: { user: true },
      orderBy: { effectiveFrom: 'desc' },
      take: 200,
    });
    return rows.map((r) => {
      const profile = asPayProfile(r.payProfile);
      return {
        id: r.id,
        userId: r.userId,
        userName: `${r.user.lastName} ${r.user.firstName}`.trim(),
        baseSalaryMinor: r.baseSalaryMinor,
        currency: r.currency,
        effectiveFrom: utcDateKey(r.effectiveFrom),
        payProfile: profile,
        payChips: payProfileSummary(profile),
      };
    });
  }

  async upsertRate(
    actor: JwtPayload,
    input: {
      kind: MotivationRateKind;
      serviceId?: string;
      rateType: MotivationRateType;
      rateValue: number;
      currency?: string;
      effectiveFrom: string;
    },
  ): Promise<MotivationRateDto> {
    const clubId = requireClubId(actor);
    const row = await this.prisma.motivationRate.create({
      data: {
        clubId,
        kind: input.kind,
        serviceId: input.serviceId,
        rateType: input.rateType,
        rateValue: input.rateValue,
        currency: input.currency ?? 'BYN',
        effectiveFrom: dateOnly(input.effectiveFrom),
      },
    });
    return {
      id: row.id,
      kind: row.kind,
      serviceId: row.serviceId ?? undefined,
      rateType: row.rateType,
      rateValue: row.rateValue,
      currency: row.currency,
      effectiveFrom: input.effectiveFrom,
    };
  }

  async listRates(clubId: string): Promise<MotivationRateDto[]> {
    const rows = await this.prisma.motivationRate.findMany({
      where: { clubId },
      orderBy: { effectiveFrom: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      serviceId: r.serviceId ?? undefined,
      rateType: r.rateType,
      rateValue: r.rateValue,
      currency: r.currency,
      effectiveFrom: utcDateKey(r.effectiveFrom),
    }));
  }

  async addAdjustment(
    actor: JwtPayload,
    input: {
      userId: string;
      amountMinor: number;
      reason: string;
      periodFrom: string;
      periodTo: string;
    },
  ): Promise<PayrollAdjustmentDto> {
    const clubId = requireClubId(actor);
    if (!input.reason?.trim()) {
      throw new BadRequestException('Укажите причину корректировки');
    }
    const amountMinor = this.assertAdjustmentAmount(input.amountMinor);
    this.assertPeriod(input.periodFrom, input.periodTo);

    const periodFrom = input.periodFrom;
    const periodTo = input.periodTo;
    const reason = input.reason.trim();

    const locked = await this.prisma.payrollPeriodLock.findUnique({
      where: {
        clubId_userId_periodFrom_periodTo: {
          clubId,
          userId: input.userId,
          periodFrom: dateOnly(periodFrom),
          periodTo: dateOnly(periodTo),
        },
      },
    });

    if (locked) {
      throw new BadRequestException(
        `Период ${periodFrom}–${periodTo} закрыт. Откройте его или добавьте премию в открытый месяц`,
      );
    }

    const row = await this.prisma.payrollAdjustment.create({
      data: {
        clubId,
        userId: input.userId,
        amountMinor,
        reason,
        periodFrom: dateOnly(periodFrom),
        periodTo: dateOnly(periodTo),
        createdById: actor.sub,
      },
    });
    this.invalidateClubSummaryCache(clubId);
    this.invalidatePayoutPreviewCache(clubId, input.userId);
    return {
      id: row.id,
      userId: row.userId,
      amountMinor: row.amountMinor,
      reason: row.reason,
      periodFrom,
      periodTo,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async updateAdjustment(
    actor: JwtPayload,
    id: string,
    input: { amountMinor?: number; reason?: string },
  ): Promise<PayrollAdjustmentDto> {
    const clubId = requireClubId(actor);
    const existing = await this.prisma.payrollAdjustment.findFirst({
      where: { id, clubId },
    });
    if (!existing) throw new NotFoundException('Корректировка не найдена');
    if (input.reason !== undefined && !input.reason.trim()) {
      throw new BadRequestException('Укажите причину корректировки');
    }
    const amountMinor =
      input.amountMinor !== undefined
        ? this.assertAdjustmentAmount(input.amountMinor)
        : undefined;
    const row = await this.prisma.payrollAdjustment.update({
      where: { id },
      data: {
        ...(amountMinor !== undefined ? { amountMinor } : {}),
        ...(input.reason !== undefined
          ? { reason: input.reason.trim() }
          : {}),
      },
    });
    this.invalidateClubSummaryCache(clubId);
    this.invalidatePayoutPreviewCache(clubId, existing.userId);
    return {
      id: row.id,
      userId: row.userId,
      amountMinor: row.amountMinor,
      reason: row.reason,
      periodFrom: row.periodFrom.toISOString().slice(0, 10),
      periodTo: row.periodTo.toISOString().slice(0, 10),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async deleteAdjustment(actor: JwtPayload, id: string) {
    const clubId = requireClubId(actor);
    const existing = await this.prisma.payrollAdjustment.findFirst({
      where: { id, clubId },
    });
    if (!existing) throw new NotFoundException('Корректировка не найдена');
    await this.prisma.payrollAdjustment.delete({ where: { id } });
    this.invalidateClubSummaryCache(clubId);
    this.invalidatePayoutPreviewCache(clubId, existing.userId);
    return { success: true };
  }

  async listStaffForPayroll(clubId: string) {
    return this.listStaffPaySummaries(clubId);
  }

  async listSelfForPayroll(
    clubId: string,
    userId: string,
  ): Promise<StaffPaySummary[]> {
    const all = await this.listStaffPaySummaries(clubId);
    const self = all.find((s) => s.userId === userId);
    if (self) return [self];
    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      include: { roles: true },
    });
    if (!user) return [];
    return [
      {
        userId: user.id,
        name: `${user.lastName} ${user.firstName}`.trim(),
        roles: user.roles.map((r) => r.role),
        track: 'ADMIN',
        payChips: payProfileSummary({ track: 'ADMIN' }),
        baseSalaryMinor: 0,
        currency: 'BYN',
        employmentKind:
          user.employmentKind === PrismaEmploymentKind.EXTERNAL
            ? 'EXTERNAL'
            : 'STAFF',
      },
    ];
  }

  /**
   * Resolve staff → 1C client card (phone / FIO) and load personal debt.
   * Display-only; does not affect payroll total.
   */
  async resolveStaffClientDebt(
    clubId: string,
    userId: string,
  ): Promise<PayrollStaffDebt> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        phoneNormalized: true,
        staffClientExternalId: true,
        externalId: true,
      },
    });
    if (!user) {
      return { amountMinor: 0, currency: 'BYN', lines: [], source: 'none' };
    }

    const fio = `${user.lastName} ${user.firstName}`.trim();
    let clientExt = user.staffClientExternalId?.trim() || null;

    if (!clientExt) {
      const phone =
        user.phoneNormalized?.trim() ||
        (user.phone ? normalizePhone(user.phone) : '');
      const provider = this.fitness.getProvider();
      if (phone && provider.findClientByPhone) {
        try {
          const hit = await Promise.race([
            provider.findClientByPhone(phone),
            new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), 5_000),
            ),
          ]);
          if (hit?.externalId) {
            clientExt = hit.externalId;
          }
        } catch {
          /* ignore */
        }
      }
      if (!clientExt) {
        const nameHit = await this.prisma.clubRevenueEntry.findFirst({
          where: {
            clubId,
            isActive: true,
            operationType: 'unpaid',
            clientExternalId: { not: null },
            OR: [
              { clientName: { equals: fio, mode: 'insensitive' } },
              {
                clientName: {
                  equals: `${fio} (Сотрудник)`,
                  mode: 'insensitive',
                },
              },
              {
                clientName: {
                  contains: `${user.lastName} ${user.firstName}`,
                  mode: 'insensitive',
                },
              },
            ],
          },
          select: { clientExternalId: true, clientName: true },
          orderBy: { occurredAt: 'desc' },
        });
        if (nameHit?.clientExternalId) {
          clientExt = nameHit.clientExternalId;
        }
      }
      if (clientExt) {
        await this.prisma.user
          .update({
            where: { id: user.id },
            data: { staffClientExternalId: clientExt },
          })
          .catch(() => undefined);
      }
    }

    const unpaidRows = clientExt
      ? await this.prisma.clubRevenueEntry.findMany({
          where: {
            clubId,
            isActive: true,
            operationType: 'unpaid',
            clientExternalId: clientExt,
          },
          orderBy: { occurredAt: 'desc' },
          take: 40,
        })
      : [];

    const collectible = unpaidRows.filter((r) =>
      isCollectibleClientDebt({
        externalId: r.externalId,
        productName: r.productName,
      }),
    );
    const cacheMinor = Math.round(
      collectible.reduce((s, r) => s + Math.abs(r.amount || r.saleAmount || 0), 0) *
        100,
    );
    const lines = collectible.map((r) => ({
      occurredAt: r.occurredAt.toISOString(),
      productName: r.productName?.trim() || 'Долг',
      amountMinor: Math.round(Math.abs(r.amount || r.saleAmount || 0) * 100),
    }));

    if (!clientExt) {
      return {
        amountMinor: cacheMinor,
        currency: 'BYN',
        lines,
        source: cacheMinor > 0 ? 'cache' : 'none',
        clientName: fio,
      };
    }

    let amountMinor = cacheMinor;
    let source: PayrollStaffDebt['source'] = cacheMinor > 0 ? 'cache' : 'none';
    try {
      // Short race — overview also skips live PT sales / booking 1C.
      const membership = await Promise.race([
        this.fitness.getProvider().getMembership(clientExt),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
      ]);
      if (membership && membership.debtAmount != null) {
        amountMinor = Math.round(Math.abs(Number(membership.debtAmount)) * 100);
        source = '1c';
      }
    } catch {
      /* keep cache */
    }

    return {
      amountMinor,
      currency: 'BYN',
      lines,
      source,
      clientName: fio,
      clientExternalId: clientExt,
    };
  }

  /**
   * Fast staff debt for payout batch: ClubRevenue unpaid only (no live 1C).
   * Display-only — does not change payableMinor.
   */
  private async staffDebtMinorForPayout(
    clubId: string,
    userId: string,
  ): Promise<number> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      select: {
        firstName: true,
        lastName: true,
        staffClientExternalId: true,
      },
    });
    if (!user) return 0;

    const fio = `${user.lastName} ${user.firstName}`.trim();
    const clientExt = user.staffClientExternalId?.trim() || null;
    const unpaidRows = clientExt
      ? await this.prisma.clubRevenueEntry.findMany({
          where: {
            clubId,
            isActive: true,
            operationType: 'unpaid',
            clientExternalId: clientExt,
          },
          select: {
            externalId: true,
            productName: true,
            amount: true,
            saleAmount: true,
          },
          take: 40,
        })
      : await this.prisma.clubRevenueEntry.findMany({
          where: {
            clubId,
            isActive: true,
            operationType: 'unpaid',
            clientExternalId: { not: null },
            OR: [
              { clientName: { equals: fio, mode: 'insensitive' } },
              {
                clientName: {
                  equals: `${fio} (Сотрудник)`,
                  mode: 'insensitive',
                },
              },
            ],
          },
          select: {
            externalId: true,
            productName: true,
            amount: true,
            saleAmount: true,
          },
          take: 40,
        });

    return Math.round(
      unpaidRows
        .filter((r) =>
          isCollectibleClientDebt({
            externalId: r.externalId,
            productName: r.productName,
          }),
        )
        .reduce((s, r) => s + Math.abs(r.amount || r.saleAmount || 0), 0) * 100,
    );
  }

  async getSelfOverview(
    user: JwtPayload,
    from: string,
    to: string,
  ): Promise<PayrollSelfOverview> {
    const clubId = requireClubId(user);
    this.assertPeriod(from, to);

    const dbUser = await this.prisma.user.findFirst({
      where: { id: user.sub, clubId },
      include: { roles: true },
    });
    if (!dbUser) throw new NotFoundException('Сотрудник не найден');

    const roles = new Set(dbUser.roles.map((r) => r.role));
    const isAdmin = roles.has(Role.ADMIN);
    const isSpecialist = roles.has(Role.SPECIALIST);
    const isTrainer = roles.has(Role.TRAINER);
    if (
      isTrainer &&
      !dbUser.groupPrograms &&
      !dbUser.trainerStaff &&
      !dbUser.trainerReformers
    ) {
      throw new ForbiddenException(
        'Расчёт ЗП доступен тренерам ГП, реформеров и штатным ПТ',
      );
    }
    if (!isAdmin && !isSpecialist && !isTrainer) {
      throw new ForbiddenException('Нет доступа к расчёту ЗП');
    }

    const [
      summary,
      staffDebt,
      allPayouts,
      unpaidItems,
      unpaidSalesMinor,
    ] = await Promise.all([
        this.getPeriodSummary(clubId, user.sub, from, to),
        this.resolveStaffClientDebt(clubId, user.sub),
        this.listPayouts(clubId, user.sub),
        this.bookingControl
          .list(clubId, {
            from,
            to,
            restrictPerformerId: user.sub,
            payment: 'DEBT',
            skipExternal: true,
          })
          .catch(() => []),
        // Seller debt from ClubRevenue unpaid (enriched seller), not stale ST.
        isAdmin
          ? this.adminSales
              .sellerOpenUnpaidMinor(clubId, user.sub, to)
              .catch(() => 0)
          : Promise.resolve(undefined as number | undefined),
      ]);

    const fromT = new Date(`${from}T00:00:00`).getTime();
    const toT = new Date(`${to}T23:59:59.999`).getTime();
    const payoutsInPeriod = allPayouts.filter((p) => {
      const a = new Date(`${p.periodFrom}T00:00:00`).getTime();
      const b = new Date(`${p.periodTo}T23:59:59.999`).getTime();
      return a <= toT && b >= fromT;
    });

    // Staff must not see units managers permanently removed from payroll.
    summary.workUnits = summary.workUnits.filter(
      (u) => !u.trustHints?.includes(PAYROLL_EXCLUDED_HINT),
    );

    // Debt rows are shown as «не в ЗП» but are not «needs confirmation».
    const unconfirmedCount = summary.workUnits.filter(
      (u) =>
        !u.payrollTrusted &&
        !u.trustHints?.includes(PAYROLL_DEBT_HINT),
    ).length;
    const unpaidCount = unpaidItems.filter(
      (i) => i.kind === 'PT' || i.kind === 'SPA',
    ).length;

    const bookingControl = isAdmin
      ? '/admin/booking-control'
      : isSpecialist
        ? '/specialist/my-sessions'
        : '/trainer/my-sessions';

    const advance = await this.buildSelfAdvanceBreakdown(
      clubId,
      dbUser,
      summary,
      from,
    );

    const latePayLines = carryLinesFromLatePayUnits(
      summary.workUnits,
      from,
    );
    // Prior settlement only (strictly before this period) — never this month's
    // own carryOut, or late-pay lines would double with «Перенос».
    const priorSettlement = await this.findPriorSettlement(
      clubId,
      user.sub,
      from,
    );
    // Prefer prior PAID settlement; summary already mirrors it. Never use live
    // staff balance here — after this month is paid it holds this month's
    // carryOut and would double late-pay with «начислено + перенос».
    const carryInMinor = priorSettlement
      ? priorSettlement.carryOutMinor
      : (summary.carryInMinor ?? 0);
    const carryInLines = priorSettlement?.carryOutLines?.length
      ? priorSettlement.carryOutLines
      : summary.carryInLines;

    return {
      summary,
      staffDebt,
      payoutsInPeriod,
      carryInMinor,
      carryInLines:
        carryInLines && carryInLines.length ? carryInLines : undefined,
      latePayLines: latePayLines.length ? latePayLines : undefined,
      unconfirmedCount,
      unpaidCount,
      unpaidSalesMinor:
        unpaidSalesMinor != null && unpaidSalesMinor > 0
          ? unpaidSalesMinor
          : undefined,
      advance,
      links: {
        bookingControl,
        sales: isAdmin ? '/admin/sales' : undefined,
      },
    };
  }

  /**
   * Sale card for self-payroll peek: only when `externalId` is linked to a
   * work unit of this performer in [from, to] (or sale day within padded range).
   */
  async getLinkedSaleDetail(
    clubId: string,
    performerId: string,
    externalId: string,
    from: string,
    to: string,
  ) {
    this.assertPeriod(from, to);
    const id = externalId.trim();
    if (!id) throw new BadRequestException('externalId required');

    const units = await this.listWorkUnits(clubId, performerId, from, to);
    const linked = units.some(
      (u) => (u.saleExternalId ?? '').trim() === id,
    );
    if (!linked) {
      throw new ForbiddenException('Продажа не связана с вашими работами');
    }
    return this.clubRevenue.detail(clubId, id);
  }

  private isAdvanceHalfClubDay(occurredAt: string): boolean {
    const day = Number(clubDayIso(occurredAt).slice(8, 10));
    return day >= 1 && day <= 15;
  }

  /**
   * Units that accrue on the 25th under forAdvanceHalf (GP hall / SPA / TECH).
   * PT and reformer settle on the 15th.
   */
  private unitAccruesInAdvanceHalf(
    u: WorkUnit,
    opts: { gp: boolean; spa: boolean; tech: boolean },
  ): boolean {
    // Paid-visit groups (Делай тело) settle on the 15th with PT ladder %.
    if (u.isPaidVisitGroup) return false;
    if (u.kind === 'GROUP' && u.roomKey !== 'REFORMER' && opts.gp) return true;
    if (u.kind === 'SPA' && opts.spa) return true;
    if (u.kind === 'SHIFT' && opts.tech) return true;
    return false;
  }

  /**
   * Fill `priceMinor` on paid-visit GROUP units from Onex roster one-shot sales,
   * with ClubRevenue fallback by packageDocId when unitPriceMinor is missing.
   */
  private async enrichPaidVisitGroupUnits(
    clubId: string,
    units: WorkUnit[],
    journalGroups: Array<{ id: string; appointmentId: string }>,
  ): Promise<void> {
    const targets = units.filter(
      (u) => u.kind === 'GROUP' && u.isPaidVisitGroup,
    );
    if (!targets.length) return;

    const journalApptById = new Map(
      journalGroups.map((g) => [g.id, g.appointmentId]),
    );
    const onexIds = new Set<string>();
    const apptIds = new Set<string>();
    for (const u of targets) {
      if (String(u.id).startsWith('onex:') && u.sessionId) {
        onexIds.add(u.sessionId);
      } else if (u.sessionId) {
        const appt = journalApptById.get(u.sessionId);
        if (appt) apptIds.add(appt);
      }
    }

    if (!onexIds.size && !apptIds.size) {
      for (const u of targets) {
        u.trustHints = [
          ...(u.trustHints ?? []),
          'Нет состава 1С для суммы продаж',
        ];
      }
      return;
    }
    const onexSessions = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        OR: [
          ...(onexIds.size ? [{ id: { in: [...onexIds] } }] : []),
          ...(apptIds.size ? [{ externalId: { in: [...apptIds] } }] : []),
        ],
      },
      include: {
        members: {
          select: {
            attendance: true,
            paymentBasis: true,
            unitPriceMinor: true,
            packageDocId: true,
          },
        },
      },
    });
    if (!onexSessions.length) {
      for (const u of targets) {
        u.trustHints = [
          ...(u.trustHints ?? []),
          'Нет состава 1С для суммы продаж',
        ];
      }
      return;
    }

    const byId = new Map(onexSessions.map((s) => [s.id, s]));
    const byAppt = new Map(onexSessions.map((s) => [s.externalId, s]));

    type MemberRow = {
      attendance: string;
      paymentBasis: string | null;
      unitPriceMinor: number | null;
      packageDocId: string | null;
    };
    const needRevenueDocs = new Set<string>();
    const memberBags = new Map<string, MemberRow[]>();

    for (const u of targets) {
      const session = String(u.id).startsWith('onex:')
        ? byId.get(u.sessionId ?? '')
        : byAppt.get(journalApptById.get(u.sessionId ?? '') ?? '');
      if (!session) {
        u.trustHints = [
          ...(u.trustHints ?? []),
          'Нет состава 1С для суммы продаж',
        ];
        continue;
      }
      const members = session.members as MemberRow[];
      memberBags.set(u.id, members);
      for (const m of members) {
        if ((m.attendance ?? '').toUpperCase() !== 'ATTENDED') continue;
        if (!isOneShotSalePaymentBasis(m.paymentBasis)) continue;
        // Always resolve ClubRevenue for one-shot docs — even when unitPriceMinor
        // is set — so unpaid debt is excluded from the % base.
        const doc = (m.packageDocId ?? '').trim().toLowerCase();
        if (doc) needRevenueDocs.add(doc);
      }
    }

    const revenueByDoc = new Map<
      string,
      { amountMinor: number; unpaid: boolean }
    >();
    if (needRevenueDocs.size) {
      const docs = [...needRevenueDocs];
      const rows = await this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          OR: [{ documentId: { in: docs } }, { externalId: { in: docs } }],
        },
        select: {
          documentId: true,
          externalId: true,
          operationType: true,
          amount: true,
          saleAmount: true,
          paidAmount: true,
          cash: true,
          card: true,
          cashless: true,
          personalAccount: true,
        },
      });
      for (const e of rows) {
        const keys = [
          (e.documentId ?? '').trim().toLowerCase(),
          (e.externalId ?? '').trim().toLowerCase().split(/[:#]/)[0] ?? '',
        ].filter(Boolean);
        const op = (e.operationType ?? '').toLowerCase();
        const unpaid = op === 'unpaid' || op === 'debt_writeoff';
        const paid = clubRevenueHasPaidMoney(e) && !unpaid;
        const major =
          (Number(e.paidAmount) || 0) > 0.01
            ? Number(e.paidAmount)
            : (Number(e.amount) || 0) > 0.01
              ? Number(e.amount)
              : Number(e.saleAmount) || 0;
        const amountMinor = Math.round(major * 100);
        for (const k of keys) {
          if (!needRevenueDocs.has(k)) continue;
          const prev = revenueByDoc.get(k);
          if (paid && amountMinor > 0) {
            revenueByDoc.set(k, { amountMinor, unpaid: false });
          } else if (unpaid && !(prev && !prev.unpaid)) {
            revenueByDoc.set(k, { amountMinor: 0, unpaid: true });
          }
        }
      }
    }

    for (const u of targets) {
      const members = memberBags.get(u.id);
      if (!members) continue;
      let base = 0;
      let missingSale = 0;
      let unpaidSale = 0;
      let saleExternalId: string | undefined;
      for (const m of members) {
        if ((m.attendance ?? '').toUpperCase() !== 'ATTENDED') continue;
        if (!isOneShotSalePaymentBasis(m.paymentBasis)) continue;
        const doc = (m.packageDocId ?? '').trim().toLowerCase();
        const rev = doc ? revenueByDoc.get(doc) : undefined;
        if (rev?.unpaid) {
          unpaidSale += 1;
          continue;
        }
        let p = Math.round(Number(m.unitPriceMinor) || 0);
        if (p <= 0 && rev && rev.amountMinor > 0) {
          p = rev.amountMinor;
        }
        if (p > 0) {
          base += p;
          if (doc) saleExternalId = saleExternalId ?? doc;
        } else {
          missingSale += 1;
        }
      }
      u.priceMinor = base > 0 ? base : 0;
      if (saleExternalId) u.saleExternalId = saleExternalId;
      const hints: string[] = [...(u.trustHints ?? [])];
      if (missingSale > 0) {
        hints.push(
          missingSale === 1
            ? 'Нет суммы продажи'
            : `Нет суммы продажи (${missingSale})`,
        );
      }
      if (unpaidSale > 0) {
        hints.push(
          unpaidSale === 1
            ? 'Продажа в долге — не в базе %'
            : `Продажи в долге (${unpaidSale}) — не в базе %`,
        );
      }
      if (hints.length) u.trustHints = hints;
    }
  }

  /**
   * Tag work units ADVANCE/SETTLEMENT and return 25th-wave preview for the
   * month of `from` when the employee is on advance.
   */
  private async buildSelfAdvanceBreakdown(
    clubId: string,
    dbUser: {
      id: string;
      roles: { role: Role }[];
      groupPrograms: boolean | null;
      trainerStaff: boolean | null;
      trainerReformers: boolean | null;
    },
    summary: PayrollPeriodSummary,
    from: string,
  ): Promise<PayrollAdvanceBreakdown | undefined> {
    const roleSet = new Set(dbUser.roles.map((r) => r.role));

    const year = Number(from.slice(0, 4));
    const month = Number(from.slice(5, 7));
    if (!year || !month || month < 1 || month > 12) return undefined;

    const preview = await this.previewPayout(
      clubId,
      dbUser.id,
      'ADVANCE_HALF',
      year,
      month,
    );

    const usesFixedAdvance = preview.usesFixedAdvance;
    const accruesFromSessions =
      !usesFixedAdvance &&
      (roleSet.has(Role.TECH) ||
        roleSet.has(Role.SPECIALIST) ||
        Boolean(dbUser.groupPrograms));

    // GP/SPA/TECH always see the wave; card-only roles only when card > 0.
    const eligible =
      accruesFromSessions || preview.fixedAdvanceMinor > 0;

    if (!eligible) return undefined;

    const accrualMinor = usesFixedAdvance ? 0 : preview.summary.totalMinor;
    const split = splitAdvanceWave({
      accrualMinor,
      cardAdvanceMinor: preview.fixedAdvanceMinor,
    });

    const tagOpts = {
      gp: Boolean(dbUser.groupPrograms),
      spa: roleSet.has(Role.SPECIALIST),
      tech: roleSet.has(Role.TECH),
    };

    let advanceUnitCount = 0;
    let advanceEarnMinor = 0;
    for (const u of summary.workUnits) {
      if (
        accruesFromSessions &&
        this.isAdvanceHalfClubDay(u.occurredAt) &&
        this.unitAccruesInAdvanceHalf(u, tagOpts)
      ) {
        u.payWave = 'ADVANCE';
        if (u.payrollTrusted) {
          advanceUnitCount += 1;
          advanceEarnMinor += u.earnMinor ?? 0;
        }
      } else {
        u.payWave = 'SETTLEMENT';
      }
    }

    return {
      eligible: true,
      accruesFromSessions,
      periodFrom: preview.periodFrom,
      periodTo: preview.periodTo,
      usesFixedAdvance,
      fixedAdvanceMinor: preview.fixedAdvanceMinor,
      accrualMinor,
      earnedMinor: split.earnedMinor,
      cardMinor: split.cardMinor,
      cashMinor: split.cashMinor,
      advanceUnitCount,
      advanceEarnMinor,
      hints: preview.hints,
    };
  }

  /** Rows in Booking Control «На контроле» for this staff member and period. */
  private async countOpenControlPending(
    clubId: string,
    performerId: string,
    from: string,
    to: string,
  ): Promise<number> {
    const items = await this.bookingControl.list(clubId, {
      from,
      to,
      performerId,
      skipExternal: true,
    });
    const now = Date.now();
    return items.filter((i) => bookingControlHasControlWork(i, now)).length;
  }

  private async resolveCompensation(
    clubId: string,
    userId: string,
    from: string,
    to: string,
  ) {
    // Prefer rate active by period end (chips / sales fallback).
    const byEnd = await this.getActiveCompensation(clubId, userId, to);
    if (byEnd) return byEnd;
    const byStart = await this.getActiveCompensation(clubId, userId, from);
    if (byStart) return byStart;
    // Last resort: any latest profile for this staff member.
    return this.prisma.staffCompensation.findFirst({
      where: { clubId, userId },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
  }

  private async getActiveCompensation(
    clubId: string,
    userId: string,
    asOf: string,
  ) {
    return this.prisma.staffCompensation.findFirst({
      where: {
        clubId,
        userId,
        effectiveFrom: { lte: dateOnly(asOf) },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
  }

  /** All versions that can apply inside [from, to] (includes the one active at from). */
  private async loadCompensationTimeline(
    clubId: string,
    userId: string,
    from: string,
    to: string,
  ) {
    const rows = await this.prisma.staffCompensation.findMany({
      where: {
        clubId,
        userId,
        effectiveFrom: { lte: dateOnly(to) },
      },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
    });
    void from;
    return rows;
  }

  private pickCompensationRow<
    T extends { effectiveFrom: Date; createdAt?: Date },
  >(rows: T[], asOf: string): T | undefined {
    let best: T | undefined;
    for (const row of rows) {
      if (utcDateKey(row.effectiveFrom) > asOf) break;
      best = row;
    }
    return best;
  }

  private profileFromCompensationRow(
    row: { payProfile: unknown } | null | undefined,
    trainerFlags: ReturnType<typeof trainerPayFlags>,
    opts?: { forAdvanceHalf?: boolean },
  ): StaffPayProfile | undefined {
    const raw = asPayProfile(row?.payProfile);
    if (!raw) return undefined;
    return opts?.forAdvanceHalf
      ? payProfileForAdvanceHalf(raw, trainerFlags)
      : payProfileForCalculation(raw, trainerFlags);
  }

  /** Prorate base salary across days when the monthly amount changes mid-period. */
  private prorateBaseSalaryMinor(
    rows: Array<{ effectiveFrom: Date; baseSalaryMinor: number }>,
    from: string,
    to: string,
    monthDays: number,
  ): number {
    if (!rows.length || monthDays <= 0) return 0;
    let total = 0;
    const fromD = new Date(`${from}T00:00:00`);
    const toD = new Date(`${to}T00:00:00`);
    for (
      let d = new Date(fromD);
      d.getTime() <= toD.getTime();
      d.setDate(d.getDate() + 1)
    ) {
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const row = this.pickCompensationRow(rows, iso);
      if (!row) continue;
      total += row.baseSalaryMinor / monthDays;
    }
    return Math.round(total);
  }

  /** Hint when two+ rate versions apply inside the payroll period. */
  private rateChangeHint(
    rows: Array<{ effectiveFrom: Date }>,
    from: string,
    to: string,
  ): string | undefined {
    return rateChangeHintText(
      rows.map((r) => utcDateKey(r.effectiveFrom)),
      from,
      to,
    );
  }

  private async listAdjustments(
    clubId: string,
    userId: string,
    from: string,
    to: string,
  ) {
    return this.prisma.payrollAdjustment.findMany({
      where: {
        clubId,
        userId,
        periodFrom: { lte: dateOnly(to) },
        periodTo: { gte: dateOnly(from) },
      },
    });
  }

  /**
   * Paid one-time PT sales for the payroll period.
   * Prefer TrainerPtSale (club-sync); live 1C only via refreshTrainerPtSalesLive.
   * Memoized so club summary does not re-query DB per trainer.
   */
  private loadTrainerPtSalesForPeriod(
    clubId: string,
    from: string,
    to: string,
  ): Promise<TrainerPtSaleRow[]> {
    const key = `${clubId}|${from}|${to}`;
    let pending = this.ptSalesPeriodCache.get(key);
    if (!pending) {
      pending = this.loadTrainerPtSalesFromDb(clubId, from, to).finally(() => {
        setTimeout(() => this.ptSalesPeriodCache.delete(key), 120_000);
      });
      this.ptSalesPeriodCache.set(key, pending);
    }
    return pending;
  }

  /** Explicit refresh path (sync button / payroll 1C refresh). */
  async refreshTrainerPtSalesLive(
    clubId: string,
    from: string,
    to: string,
  ): Promise<TrainerPtSaleRow[]> {
    const key = `${clubId}|${from}|${to}`;
    const fromD = new Date(`${from}T00:00:00.000`);
    const toD = new Date(`${to}T23:59:59.999`);
    const pending = this.fetchTrainerPtSalesLive(from, to)
      .then(async (live) => {
        if (live.length === 0) {
          return this.loadTrainerPtSalesFromDb(clubId, from, to);
        }
        // Live Integration can still mark DEBT as PAID — same ClubRevenue
        // unpaid overlay as DB path (all trainers after «Обновить из 1С»).
        if (Number.isNaN(fromD.getTime()) || Number.isNaN(toD.getTime())) {
          return live;
        }
        return overlayPtSaleDebtFromRevenue(
          this.prisma,
          clubId,
          fromD,
          toD,
          live,
        );
      })
      .finally(() => {
        setTimeout(() => this.ptSalesPeriodCache.delete(key), 120_000);
      });
    this.ptSalesPeriodCache.set(key, pending);
    this.invalidateClubSummaryCache(clubId);
    this.invalidatePayoutPreviewCache(clubId);
    return pending;
  }

  private async fetchTrainerPtSalesLive(
    from: string,
    to: string,
  ): Promise<TrainerPtSaleRow[]> {
    const provider = this.fitness.getProvider();
    const fn = provider.getTrainerPtSales;
    if (!fn) return [];
    try {
      const rows = await Promise.race([
        fn.call(provider, { from, to }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('trainer-pt-sales timeout')),
            45_000,
          ),
        ),
      ]);
      if (!Array.isArray(rows)) return [];
      return rows.map((r) => ({
        externalId: r.externalId,
        clientName: r.clientName,
        serviceName: r.serviceName,
        occurredAt: r.occurredAt,
        amount: r.amount,
        quantity:
          r.quantity != null && Number(r.quantity) > 0
            ? Math.round(Number(r.quantity))
            : undefined,
        employeeCode: r.employeeCode,
        employeeName: r.employeeName,
        docRef: r.docRef,
        paymentStatus: r.paymentStatus,
      }));
    } catch {
      return [];
    }
  }

  private async loadTrainerPtSalesFromDb(
    clubId: string,
    from: string,
    to: string,
  ): Promise<TrainerPtSaleRow[]> {
    const fromD = new Date(`${from}T00:00:00.000`);
    const toD = new Date(`${to}T23:59:59.999`);
    if (Number.isNaN(fromD.getTime()) || Number.isNaN(toD.getTime())) {
      return [];
    }
    const rows = await this.prisma.trainerPtSale.findMany({
      where: {
        clubId,
        isActive: true,
        occurredAt: { gte: fromD, lte: toD },
      },
      orderBy: { occurredAt: 'asc' },
    });
    const fromPt: TrainerPtSaleRow[] = rows
      .filter((r) => !isPaidVisitGroupSession({ title: r.serviceName }))
      .map((r) => ({
        externalId: r.externalId,
        saleDocumentId:
          r.saleDocumentId ??
          saleDocumentIdFromPtExternalId(r.externalId) ??
          undefined,
        clientName: r.clientName ?? undefined,
        serviceName: r.serviceName ?? undefined,
        occurredAt: r.occurredAt.toISOString(),
        amount: r.amount,
        employeeCode: r.employeeCode ?? undefined,
        employeeName: r.employeeName ?? undefined,
        docRef: r.docRef ?? undefined,
        paymentStatus: r.paymentStatus ?? undefined,
      }));
    // Analytics cash sales: Исполнитель → performer*. Merge so motivation
    // works even if /trainer-pt-sales is stale.
    const fromRevenue = await loadTrainerPtSalesFromRevenue(
      this.prisma,
      clubId,
      fromD,
      toD,
    );
    const merged = mergeTrainerPtSaleRows(fromPt, fromRevenue);
    // Late card payment of an earlier sale: mark PAID without a second visit.
    const withPaid = await overlayPtSalePaidFromRevenue(
      this.prisma,
      clubId,
      fromD,
      toD,
      merged,
    );
    // Integration may mark unpaid PT as PAID when debt remainder is missing —
    // ClubRevenue unpaid wins so debt never enters ЗП.
    const withDebt = await overlayPtSaleDebtFromRevenue(
      this.prisma,
      clubId,
      fromD,
      toD,
      withPaid,
    );
    // Pre-2026-10-01 one-shots already settled as debt before the app.
    return dropPrePayOnPaymentEpochPtSales(withDebt);
  }

  /**
   * PT work units in [from, to] with earnMinor from the calendar-month ladder
   * (full month volume), matching ЗП when the report period is a partial month.
   */
  async listPtUnitsWithMonthLadder(
    clubId: string,
    performerId: string,
    from: string,
    to: string,
  ): Promise<{
    units: WorkUnit[];
    profile?: StaffPayProfile;
    ladderPercent: number | null;
  }> {
    this.assertPeriod(from, to);
    const performer = await this.prisma.user.findFirst({
      where: { id: performerId, clubId },
      include: { roles: true },
    });
    if (!performer) throw new NotFoundException('Сотрудник не найден');
    const trainerFlags = trainerPayFlags({
      roles: performer.roles.map((r) => r.role),
      groupPrograms: performer.groupPrograms,
      trainerStaff: performer.trainerStaff,
      trainerClub: performer.trainerClub,
      trainerReformers: performer.trainerReformers,
      trainerGroupsSet: performer.trainerGroupsSet,
    });
    const compensation = await this.resolveCompensation(
      clubId,
      performerId,
      from,
      to,
    );
    const profile = payProfileForCalculation(
      asPayProfile(compensation?.payProfile),
      trainerFlags,
    );
    const rates = await this.listRates(clubId);
    const months = calendarMonthsOverlapping(from, to);
    const out: WorkUnit[] = [];
    let ladderPercent: number | null = null;
    const hasReformerScheme = allPaySlices(profile).some(
      (s) => s.track === 'REFORMER',
    );
    const ptSlice = allPaySlices(profile).find(
      (s) => s.track === 'PT' || s.track === 'CLUB',
    );

    for (const m of months) {
      const monthUnits = await this.listWorkUnits(
        clubId,
        performerId,
        m.from,
        m.to,
      );
      this.annotateUnitEarnings(monthUnits, rates, profile);
      if (ptSlice) {
        const trustedPt = monthUnits.filter(
          (x) =>
            x.payrollTrusted &&
            x.kind === 'PT' &&
            !x.isPtAllSports &&
            !(hasReformerScheme && x.isReformerPersonal) &&
            !(hasReformerScheme && x.roomKey === 'REFORMER') &&
            !(x.roomKey === 'REFORMER' && x.isReformerPersonal),
        );
        const pct = resolvePtPercent(
          trustedPt.length,
          ptSlice.ptPercentTiers,
        );
        if (ladderPercent == null || pct > ladderPercent) {
          ladderPercent = pct;
        }
      }
      for (const u of monthUnits) {
        if (u.kind !== 'PT') continue;
        const day = u.occurredAt.slice(0, 10);
        if (day >= from && day <= to) out.push(u);
      }
    }
    out.sort(
      (a, b) =>
        new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    );
    return { units: out, profile, ladderPercent };
  }

  /**
   * Club-wide GROUP session earnings for membership efficiency.
   * Key = 1C appointment / Onex externalId (without `1c:` prefix).
   * Period must be ≤31 days (same as payroll UI).
   */
  async listGroupSessionEarningsForClub(
    clubId: string,
    from: string,
    to: string,
  ): Promise<Map<string, GroupSessionEarnRow>> {
    this.assertPeriod(from, to);
    return this.listGroupSessionEarningsForClubRange(clubId, from, to);
  }

  /**
   * Same as {@link listGroupSessionEarningsForClub} but accepts multi-month
   * ranges. Staff / rates / compensation timeline load once; work units are
   * fetched in ≤31-day chunks (assertPeriod limit inside listWorkUnits).
   */
  async listGroupSessionEarningsForClubRange(
    clubId: string,
    from: string,
    to: string,
  ): Promise<Map<string, GroupSessionEarnRow>> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      throw new BadRequestException('from/to YYYY-MM-DD');
    }
    const fromMs = Date.parse(`${from}T00:00:00`);
    const toMs = Date.parse(`${to}T00:00:00`);
    if (Number.isNaN(fromMs) || Number.isNaN(toMs) || toMs < fromMs) {
      throw new BadRequestException('Некорректный период');
    }

    const staff = await this.listStaffPaySummaries(clubId, {
      excludeClubTrainerOnly: true,
    });
    const groupStaff = staff.filter(
      (s) =>
        s.track === 'GROUP_TRAINER' ||
        s.track === 'REFORMER' ||
        s.roles.includes('TRAINER'),
    );
    const rates = await this.listRates(clubId);
    const chunks = splitInclusiveDayChunks(from, to, 31);
    const performers = await this.prisma.user.findMany({
      where: { clubId, id: { in: groupStaff.map((s) => s.userId) } },
      include: { roles: true },
    });
    const performerById = new Map(performers.map((u) => [u.id, u]));

    type PartialEarn = Map<string, GroupSessionEarnRow>;
    const runOne = async (s: (typeof groupStaff)[number]): Promise<PartialEarn> => {
      const local = new Map<string, GroupSessionEarnRow>();
      const performer = performerById.get(s.userId);
      if (!performer) return local;
      const trainerFlags = trainerPayFlags({
        roles: performer.roles.map((r) => r.role),
        groupPrograms: performer.groupPrograms,
        trainerStaff: performer.trainerStaff,
        trainerClub: performer.trainerClub,
        trainerReformers: performer.trainerReformers,
        trainerGroupsSet: performer.trainerGroupsSet,
      });
      if (!trainerFlags.gp && !trainerFlags.reformers) return local;

      let profileForDay:
        | ((isoDay: string) => StaffPayProfile | undefined)
        | null = null;

      for (const chunk of chunks) {
        const units = await this.listWorkUnits(
          clubId,
          s.userId,
          chunk.from,
          chunk.to,
        );
        const groupUnits = units.filter((u) => u.kind === 'GROUP');
        if (!groupUnits.length) continue;

        if (!profileForDay) {
          const timeline = await this.loadCompensationTimeline(
            clubId,
            s.userId,
            from,
            to,
          );
          const compensation =
            this.pickCompensationRow(timeline, to) ??
            (await this.resolveCompensation(clubId, s.userId, from, to));
          profileForDay = (isoDay: string) =>
            this.profileFromCompensationRow(
              this.pickCompensationRow(timeline, isoDay) ?? compensation,
              trainerFlags,
            );
        }

        this.annotateUnitEarningsVersioned(groupUnits, rates, profileForDay);

        for (const u of groupUnits) {
          const sk = u.sessionKey ?? '';
          const externalId = sk.startsWith('1c:') ? sk.slice(3) : sk;
          if (!externalId) continue;
          const prev = local.get(externalId);
          const earn = u.earnMinor ?? 0;
          if (prev && prev.earnMinor >= earn) continue;
          local.set(externalId, {
            earnMinor: earn,
            quantity: u.quantity,
            title: u.title,
            trainerUserId: s.userId,
            occurredAt: u.occurredAt,
            roomTitle: u.roomTitle,
            sessionKey: sk,
          });
        }
      }
      return local;
    };

    // Bound concurrency so we don't stampede Postgres on cold analytics.
    const CONCURRENCY = 4;
    const out = new Map<string, GroupSessionEarnRow>();
    for (let i = 0; i < groupStaff.length; i += CONCURRENCY) {
      const batch = groupStaff.slice(i, i + CONCURRENCY);
      const parts = await Promise.all(batch.map(runOne));
      for (const part of parts) {
        for (const [k, v] of part) {
          const prev = out.get(k);
          if (!prev || v.earnMinor >= prev.earnMinor) out.set(k, v);
        }
      }
    }
    return out;
  }

  /**
   * PT ladder for paid-visit groups.
   * With staff/club slice — that trainer's tiers × real PT volume.
   * Without — club default tiers and volume 0 (first step, usually 50%).
   */
  private paidVisitGroupLadder(
    profile: StaffPayProfile | undefined,
    ptMonthCount: number,
  ): {
    tiers: { minSessions: number; percent: number }[];
    ptSessionCountInMonth: number;
  } {
    const ptSlice = allPaySlices(profile).find(
      (s) => s.track === 'PT' || s.track === 'CLUB',
    );
    if (ptSlice?.ptPercentTiers?.length) {
      return {
        tiers: ptSlice.ptPercentTiers,
        ptSessionCountInMonth: ptMonthCount,
      };
    }
    return {
      tiers: DEFAULT_PT_TIERS.map((t) => ({ ...t })),
      ptSessionCountInMonth: 0,
    };
  }

  /**
   * Fill earnMinor / ratePercent on PT+SPA+GROUP lines for the payroll table.
   * Only payrollTrusted rows get earn (demoted «оплачено позже» stay empty).
   * Demoted visits still count toward PT volume so PAID month ladder % holds.
   */
  private annotateUnitEarnings(
    units: WorkUnit[],
    rates: MotivationRateDto[],
    profile?: StaffPayProfile,
  ): void {
    const countsForPtVolume = (u: WorkUnit) =>
      u.payrollTrusted ||
      Boolean(
        u.trustHints?.some((h) =>
          h.startsWith(PAYROLL_PAID_LATER_HINT_PREFIX),
        ),
      );

    if (!profile) {
      for (const u of units) {
        if (u.kind !== 'SPA' && u.kind !== 'PT' && u.kind !== 'GROUP') continue;
        if (!u.payrollTrusted) continue;
        if (u.isComplimentary) continue;
        const rate = this.pickRate(u, rates);
        if (!rate) continue;
        if (rate.rateType === 'PERCENT_OF_PRICE' && (u.priceMinor ?? 0) > 0) {
          u.ratePercent = rate.rateValue;
          u.earnMinor = Math.round((u.priceMinor! * rate.rateValue) / 100);
        } else if (rate.rateType === 'FIXED_PER_SESSION') {
          u.earnMinor = rate.rateValue;
        } else if (rate.rateType === 'FIXED_PER_ATTENDEE') {
          u.earnMinor = rate.rateValue * u.quantity;
        }
      }
      return;
    }

    const slices = allPaySlices(profile);
    const hasReformerScheme = slices.some((s) => s.track === 'REFORMER');
    const asdRateMinor = Math.max(
      0,
      ...slices.map((s) => s.asdGroupRateMinor ?? 0),
    );
    const paidAsdIds = new Set<string>();
    const ptAllSportsRate = Math.max(
      0,
      ...slices
        .filter((s) => s.track === 'PT' || s.track === 'CLUB')
        .map((s) => s.ptAllSportsRateMinor ?? 0),
    );
    const paidPtAllSportsIds = new Set<string>();
    const isPtLadderUnit = (u: WorkUnit) => {
      if (u.kind !== 'PT' || u.isPtAllSports) return false;
      if (hasReformerScheme && u.isReformerPersonal) return false;
      if (hasReformerScheme && u.roomKey === 'REFORMER') return false;
      if (u.roomKey === 'REFORMER' && u.isReformerPersonal) return false;
      return true;
    };
    const ptMonthCount = units.filter(
      (u) => countsForPtVolume(u) && isPtLadderUnit(u),
    ).length;
    const paidVisitLadder = this.paidVisitGroupLadder(profile, ptMonthCount);

    if (asdRateMinor > 0) {
      for (const u of units) {
        if (!u.payrollTrusted) continue;
        if (!u.isAsd || u.quantity < 1) continue;
        if (paidAsdIds.has(u.id)) continue;
        paidAsdIds.add(u.id);
        u.earnMinor = asdRateMinor;
      }
    }

    if (ptAllSportsRate > 0) {
      for (const u of units) {
        if (!u.payrollTrusted) continue;
        if (u.kind !== 'PT' || !u.isPtAllSports || u.isComplimentary) continue;
        if (paidPtAllSportsIds.has(u.id)) continue;
        paidPtAllSportsIds.add(u.id);
        u.earnMinor = ptAllSportsRate;
      }
    }

    for (const u of units) {
      if (!u.payrollTrusted) continue;
      if (u.kind !== 'GROUP' || !u.isPaidVisitGroup || u.isAsd) continue;
      const earned = resolvePaidVisitGroupEarnMinor({
        priceMinor: u.priceMinor,
        ptSessionCountInMonth: paidVisitLadder.ptSessionCountInMonth,
        tiers: paidVisitLadder.tiers,
      });
      if (earned.earnMinor > 0 || (u.priceMinor ?? 0) > 0) {
        u.ratePercent = earned.ratePercent;
        u.earnMinor = earned.earnMinor;
      }
    }

    for (const slice of slices) {
      if (slice.track === 'GROUP_TRAINER') {
        for (const u of units.filter((x) => x.kind === 'GROUP' && x.payrollTrusted)) {
          if (u.isAsd) continue;
          if (u.isPaidVisitGroup) continue;
          if (u.roomKey === 'REFORMER') continue;
          const hasTiers = (slice.groupRateTiers?.length ?? 0) > 0;
          let pay = 0;
          if (hasTiers || u.roomKey) {
            pay = resolveGroupSessionRateMinor(
              u.quantity,
              u.roomKey,
              slice.groupRateTiers,
              {
                rateMinor: slice.groupSessionRateMinor,
                minAttendees: slice.groupMinAttendees,
              },
            );
          } else {
            const min = slice.groupMinAttendees ?? 1;
            if (u.quantity >= min) pay = slice.groupSessionRateMinor ?? 0;
          }
          if (slice.groupPerAttendeeMinor) {
            pay += slice.groupPerAttendeeMinor * u.quantity;
          }
          if (pay > 0) u.earnMinor = pay;
        }
      }

      if (slice.track === 'REFORMER') {
        const tiers =
          (slice.groupRateTiers?.filter((t) => t.roomKey === 'REFORMER')
            ?.length ?? 0) > 0
            ? slice.groupRateTiers
            : DEFAULT_REFORMER_RATE_TIERS;
        for (const u of units.filter(
          (x) =>
            x.kind === 'GROUP' &&
            x.roomKey === 'REFORMER' &&
            x.payrollTrusted,
        )) {
          if (u.isAsd) continue;
          if (u.quantity < 1) continue;
          const pay = resolveGroupSessionRateMinor(
            u.quantity,
            'REFORMER',
            tiers,
          );
          if (pay > 0) u.earnMinor = pay;
        }

        const refPct = slice.reformerPersonalPercent ?? 0;
        if (refPct > 0) {
          for (const u of units.filter(
            (x) =>
              x.payrollTrusted &&
              x.kind === 'PT' &&
              (x.isReformerPersonal || x.roomKey === 'REFORMER') &&
              !x.isComplimentary &&
              !x.isPtAllSports,
          )) {
            const price = u.priceMinor ?? 0;
            if (price > 0) {
              u.ratePercent = refPct;
              u.earnMinor = Math.round((price * refPct) / 100);
            }
          }
        }
      }

      if (slice.track === 'SPA') {
        for (const u of units.filter(
          (x) => x.kind === 'SPA' && x.payrollTrusted,
        )) {
          const partnerBio = workUnitIsSpaPartnerBio(u);
          if (u.isComplimentary && !partnerBio) continue;
          if (partnerBio) {
            u.isSpaAllSportsBioimpedance = true;
            if (slice.spaPartnerRateMinor) {
              u.earnMinor = slice.spaPartnerRateMinor;
            }
            continue;
          }
          const spaEarn = resolveSpaSessionEarnMinor({
            spaMembershipQuota: u.spaMembershipQuota,
            priceMinor: u.priceMinor,
            title: u.title,
            serviceId: u.serviceId,
            spaSoldPercent: slice.spaSoldPercent,
            spaQuotaRates: slice.spaQuotaRates,
          });
          if (spaEarn.ratePercent != null) u.ratePercent = spaEarn.ratePercent;
          if (spaEarn.earnMinor != null) u.earnMinor = spaEarn.earnMinor;
        }
      }

      if (slice.track === 'PT' || slice.track === 'CLUB') {
        const ptFilter = (x: WorkUnit) =>
          x.kind === 'PT' &&
          !x.isPtAllSports &&
          !(hasReformerScheme && x.isReformerPersonal) &&
          !(hasReformerScheme && x.roomKey === 'REFORMER') &&
          !(x.roomKey === 'REFORMER' && x.isReformerPersonal);
        // Ladder % from volume incl. demoted paid-later; earn only on trusted.
        const pct = resolvePtPercent(
          units.filter((x) => countsForPtVolume(x) && ptFilter(x)).length,
          slice.ptPercentTiers,
        );
        const catalog = slice.ptSessionPriceMinor ?? 0;
        for (const u of units.filter((x) => x.payrollTrusted && ptFilter(x))) {
          if (u.isComplimentary) continue;
          const price =
            u.priceMinor != null && u.priceMinor > 0 ? u.priceMinor : catalog;
          if (price > 0) {
            u.ratePercent = pct;
            u.earnMinor = Math.round((price * pct) / 100);
          }
        }
      }
    }
  }

  private calcMotivation(
    units: WorkUnit[],
    rates: MotivationRateDto[],
    profile?: StaffPayProfile,
    periodFrom?: string,
    sales?: StaffSalesBreakdown,
  ): number {
    if (profile) {
      return this.calcMotivationFromProfile(
        units,
        profile,
        periodFrom,
        sales,
      );
    }
    let total = 0;
    for (const u of units) {
      if (!u.payrollTrusted) continue;
      const rate = this.pickRate(u, rates);
      if (!rate) continue;
      if (rate.rateType === 'FIXED_PER_ATTENDEE') {
        total += rate.rateValue * u.quantity;
      } else if (rate.rateType === 'FIXED_PER_SESSION') {
        total += rate.rateValue;
      } else if (rate.rateType === 'PERCENT_OF_PRICE' && u.priceMinor != null) {
        total += Math.round((u.priceMinor * rate.rateValue) / 100);
      }
    }
    return total;
  }

  /**
   * Motivation with dated rate versions: each session/shift uses the scheme
   * active on its day. PT ladder volume is period-wide; % and catalog price
   * come from that day's version. Aggregated admin/manager sales use salesProfile.
   */
  private calcMotivationVersioned(
    units: WorkUnit[],
    rates: MotivationRateDto[],
    profileForDay: (isoDay: string) => StaffPayProfile | undefined,
    sales?: StaffSalesBreakdown,
    salesProfile?: StaffPayProfile,
  ): number {
    const trusted = units.filter((u) => u.payrollTrusted);
    if (!trusted.length && !sales) {
      return this.calcMotivation(units, rates, undefined);
    }
    let total = 0;
    if (salesProfile && sales) {
      for (const slice of allPaySlices(salesProfile)) {
        if (slice.track !== 'ADMIN' && slice.track !== 'MANAGER') continue;
        const cat = this.adminManagerCategoryContributions(slice, sales);
        total +=
          cat.membershipMinor +
          cat.spaMinor +
          cat.solariumMinor +
          cat.shopMinor +
          cat.corporateMinor;
      }
    }

    const paidAsdIds = new Set<string>();
    const paidPtAllSportsIds = new Set<string>();

    const isPtLadderUnit = (u: WorkUnit, dayProfile?: StaffPayProfile) => {
      if (u.kind !== 'PT' || u.isPtAllSports) return false;
      const hasReformer = allPaySlices(dayProfile).some(
        (s) => s.track === 'REFORMER',
      );
      if (hasReformer && u.isReformerPersonal) return false;
      if (hasReformer && u.roomKey === 'REFORMER') return false;
      if (u.roomKey === 'REFORMER' && u.isReformerPersonal) return false;
      return true;
    };

    const ptLadderUnits = trusted.filter((u) =>
      isPtLadderUnit(u, profileForDay(u.occurredAt.slice(0, 10))),
    );
    const ptMonthCount = ptLadderUnits.length;

    for (const u of trusted) {
      const day = u.occurredAt.slice(0, 10);
      const profile = profileForDay(day);
      if (!profile) {
        const rate = this.pickRate(u, rates);
        if (!rate) continue;
        if (rate.rateType === 'FIXED_PER_ATTENDEE') {
          total += rate.rateValue * u.quantity;
        } else if (rate.rateType === 'FIXED_PER_SESSION') {
          total += rate.rateValue;
        } else if (
          rate.rateType === 'PERCENT_OF_PRICE' &&
          u.priceMinor != null
        ) {
          total += Math.round((u.priceMinor * rate.rateValue) / 100);
        }
        continue;
      }
      const slices = allPaySlices(profile);
      const asdRateMinor = Math.max(
        0,
        ...slices.map((s) => s.asdGroupRateMinor ?? 0),
      );
      if (asdRateMinor > 0 && u.isAsd && u.quantity >= 1 && !paidAsdIds.has(u.id)) {
        paidAsdIds.add(u.id);
        total += asdRateMinor;
      }
      const ptAllSportsRate = Math.max(
        0,
        ...slices
          .filter((s) => s.track === 'PT' || s.track === 'CLUB')
          .map((s) => s.ptAllSportsRateMinor ?? 0),
      );
      if (
        ptAllSportsRate > 0 &&
        u.kind === 'PT' &&
        u.isPtAllSports &&
        !u.isComplimentary &&
        !paidPtAllSportsIds.has(u.id)
      ) {
        paidPtAllSportsIds.add(u.id);
        total += ptAllSportsRate;
      }

      if (u.kind === 'GROUP' && u.isPaidVisitGroup && !u.isAsd) {
        const ladder = this.paidVisitGroupLadder(profile, ptMonthCount);
        total += resolvePaidVisitGroupEarnMinor({
          priceMinor: u.priceMinor,
          ptSessionCountInMonth: ladder.ptSessionCountInMonth,
          tiers: ladder.tiers,
        }).earnMinor;
      }

      for (const slice of slices) {
        if (slice.track === 'GROUP_TRAINER' && u.kind === 'GROUP') {
          if (u.isAsd) continue;
          if (u.isPaidVisitGroup) continue;
          if (u.roomKey === 'REFORMER') continue;
          const hasTiers = (slice.groupRateTiers?.length ?? 0) > 0;
          if (hasTiers || u.roomKey) {
            total += resolveGroupSessionRateMinor(
              u.quantity,
              u.roomKey,
              slice.groupRateTiers,
              {
                rateMinor: slice.groupSessionRateMinor,
                minAttendees: slice.groupMinAttendees,
              },
            );
          } else {
            const min = slice.groupMinAttendees ?? 1;
            if (u.quantity >= min) total += slice.groupSessionRateMinor ?? 0;
          }
          if (slice.groupPerAttendeeMinor) {
            total += slice.groupPerAttendeeMinor * u.quantity;
          }
        }

        if (slice.track === 'REFORMER') {
          if (u.kind === 'GROUP' && u.roomKey === 'REFORMER') {
            if (!u.isAsd && u.quantity >= 1) {
              const tiers =
                (slice.groupRateTiers?.filter((t) => t.roomKey === 'REFORMER')
                  ?.length ?? 0) > 0
                  ? slice.groupRateTiers
                  : DEFAULT_REFORMER_RATE_TIERS;
              total += resolveGroupSessionRateMinor(
                u.quantity,
                'REFORMER',
                tiers,
              );
            }
          }
          if (
            u.kind === 'PT' &&
            (u.isReformerPersonal || u.roomKey === 'REFORMER') &&
            !u.isComplimentary &&
            !u.isPtAllSports
          ) {
            const refPct = slice.reformerPersonalPercent ?? 0;
            const price = u.priceMinor ?? 0;
            if (refPct > 0 && price > 0) {
              total += Math.round((price * refPct) / 100);
            }
          }
        }

        if (slice.track === 'SPA' && u.kind === 'SPA') {
          if (workUnitIsSpaPartnerBio(u) && slice.spaPartnerRateMinor) {
            total += slice.spaPartnerRateMinor;
          } else if (!workUnitIsSpaPartnerBio(u)) {
            const spaEarn = resolveSpaSessionEarnMinor({
              spaMembershipQuota: u.spaMembershipQuota,
              priceMinor: u.priceMinor,
              title: u.title,
              serviceId: u.serviceId,
              spaSoldPercent: slice.spaSoldPercent,
              spaQuotaRates: slice.spaQuotaRates,
            });
            if (spaEarn.earnMinor != null) total += spaEarn.earnMinor;
          }
        }

        if (
          (slice.track === 'PT' || slice.track === 'CLUB') &&
          isPtLadderUnit(u, profile) &&
          !u.isComplimentary
        ) {
          const pct = resolvePtPercent(ptMonthCount, slice.ptPercentTiers);
          const catalog = slice.ptSessionPriceMinor ?? 0;
          const price =
            u.priceMinor != null && u.priceMinor > 0 ? u.priceMinor : catalog;
          if (price > 0) {
            total += Math.round((price * pct) / 100);
          }
        }
      }
    }
    return total;
  }

  private annotateUnitEarningsVersioned(
    units: WorkUnit[],
    rates: MotivationRateDto[],
    profileForDay: (isoDay: string) => StaffPayProfile | undefined,
  ): void {
    const countsForPtVolume = (u: WorkUnit) =>
      u.payrollTrusted ||
      Boolean(
        u.trustHints?.some((h) =>
          h.startsWith(PAYROLL_PAID_LATER_HINT_PREFIX),
        ),
      );
    const isPtLadderUnit = (u: WorkUnit, dayProfile?: StaffPayProfile) => {
      if (u.kind !== 'PT' || u.isPtAllSports) return false;
      const hasReformer = allPaySlices(dayProfile).some(
        (s) => s.track === 'REFORMER',
      );
      if (hasReformer && u.isReformerPersonal) return false;
      if (hasReformer && u.roomKey === 'REFORMER') return false;
      if (u.roomKey === 'REFORMER' && u.isReformerPersonal) return false;
      return true;
    };
    const ptMonthCount = units.filter(
      (u) =>
        countsForPtVolume(u) &&
        isPtLadderUnit(u, profileForDay(u.occurredAt.slice(0, 10))),
    ).length;
    const paidAsdIds = new Set<string>();
    const paidPtAllSportsIds = new Set<string>();

    for (const u of units) {
      if (u.kind !== 'SPA' && u.kind !== 'PT' && u.kind !== 'GROUP') continue;
      if (!u.payrollTrusted) continue;
      const partnerBio = workUnitIsSpaPartnerBio(u);
      if (u.isComplimentary && !partnerBio) continue;
      const day = u.occurredAt.slice(0, 10);
      const profile = profileForDay(day);
      if (!profile) {
        const rate = this.pickRate(u, rates);
        if (!rate) continue;
        if (rate.rateType === 'PERCENT_OF_PRICE' && (u.priceMinor ?? 0) > 0) {
          u.ratePercent = rate.rateValue;
          u.earnMinor = Math.round((u.priceMinor! * rate.rateValue) / 100);
        } else if (rate.rateType === 'FIXED_PER_SESSION') {
          u.earnMinor = rate.rateValue;
        } else if (rate.rateType === 'FIXED_PER_ATTENDEE') {
          u.earnMinor = rate.rateValue * u.quantity;
        }
        continue;
      }
      const slices = allPaySlices(profile);
      const asdRateMinor = Math.max(
        0,
        ...slices.map((s) => s.asdGroupRateMinor ?? 0),
      );
      if (asdRateMinor > 0 && u.isAsd && u.quantity >= 1 && !paidAsdIds.has(u.id)) {
        paidAsdIds.add(u.id);
        u.earnMinor = asdRateMinor;
      }
      const ptAllSportsRate = Math.max(
        0,
        ...slices
          .filter((s) => s.track === 'PT' || s.track === 'CLUB')
          .map((s) => s.ptAllSportsRateMinor ?? 0),
      );
      if (
        ptAllSportsRate > 0 &&
        u.kind === 'PT' &&
        u.isPtAllSports &&
        !paidPtAllSportsIds.has(u.id)
      ) {
        paidPtAllSportsIds.add(u.id);
        u.earnMinor = ptAllSportsRate;
      }

      if (u.kind === 'GROUP' && u.isPaidVisitGroup && !u.isAsd) {
        const ladder = this.paidVisitGroupLadder(profile, ptMonthCount);
        const earned = resolvePaidVisitGroupEarnMinor({
          priceMinor: u.priceMinor,
          ptSessionCountInMonth: ladder.ptSessionCountInMonth,
          tiers: ladder.tiers,
        });
        if (earned.earnMinor > 0 || (u.priceMinor ?? 0) > 0) {
          u.ratePercent = earned.ratePercent;
          u.earnMinor = earned.earnMinor;
        }
      }

      for (const slice of slices) {
        if (slice.track === 'GROUP_TRAINER' && u.kind === 'GROUP') {
          if (u.isAsd || u.isPaidVisitGroup || u.roomKey === 'REFORMER') continue;
          const hasTiers = (slice.groupRateTiers?.length ?? 0) > 0;
          let pay = 0;
          if (hasTiers || u.roomKey) {
            pay = resolveGroupSessionRateMinor(
              u.quantity,
              u.roomKey,
              slice.groupRateTiers,
              {
                rateMinor: slice.groupSessionRateMinor,
                minAttendees: slice.groupMinAttendees,
              },
            );
          } else {
            const min = slice.groupMinAttendees ?? 1;
            if (u.quantity >= min) pay = slice.groupSessionRateMinor ?? 0;
          }
          if (slice.groupPerAttendeeMinor) {
            pay += slice.groupPerAttendeeMinor * u.quantity;
          }
          if (pay > 0) u.earnMinor = pay;
        }
        if (slice.track === 'REFORMER') {
          if (u.kind === 'GROUP' && u.roomKey === 'REFORMER' && !u.isAsd) {
            if (u.quantity >= 1) {
              const tiers =
                (slice.groupRateTiers?.filter((t) => t.roomKey === 'REFORMER')
                  ?.length ?? 0) > 0
                  ? slice.groupRateTiers
                  : DEFAULT_REFORMER_RATE_TIERS;
              const pay = resolveGroupSessionRateMinor(
                u.quantity,
                'REFORMER',
                tiers,
              );
              if (pay > 0) u.earnMinor = pay;
            }
          }
          if (
            u.kind === 'PT' &&
            (u.isReformerPersonal || u.roomKey === 'REFORMER') &&
            !u.isPtAllSports
          ) {
            const refPct = slice.reformerPersonalPercent ?? 0;
            const price = u.priceMinor ?? 0;
            if (refPct > 0 && price > 0) {
              u.ratePercent = refPct;
              u.earnMinor = Math.round((price * refPct) / 100);
            }
          }
        }
        if (slice.track === 'SPA' && u.kind === 'SPA') {
          if (partnerBio) {
            u.isSpaAllSportsBioimpedance = true;
            if (slice.spaPartnerRateMinor) {
              u.earnMinor = slice.spaPartnerRateMinor;
            }
          } else {
            const spaEarn = resolveSpaSessionEarnMinor({
              spaMembershipQuota: u.spaMembershipQuota,
              priceMinor: u.priceMinor,
              title: u.title,
              serviceId: u.serviceId,
              spaSoldPercent: slice.spaSoldPercent,
              spaQuotaRates: slice.spaQuotaRates,
            });
            if (spaEarn.ratePercent != null) u.ratePercent = spaEarn.ratePercent;
            if (spaEarn.earnMinor != null) u.earnMinor = spaEarn.earnMinor;
          }
        }
        if (
          (slice.track === 'PT' || slice.track === 'CLUB') &&
          isPtLadderUnit(u, profile)
        ) {
          const pct = resolvePtPercent(ptMonthCount, slice.ptPercentTiers);
          const catalog = slice.ptSessionPriceMinor ?? 0;
          const price =
            u.priceMinor != null && u.priceMinor > 0 ? u.priceMinor : catalog;
          if (price > 0) {
            u.ratePercent = pct;
            u.earnMinor = Math.round((price * pct) / 100);
          }
        }
      }
    }
  }

  private calcMotivationFromProfile(
    units: WorkUnit[],
    profile: StaffPayProfile,
    periodFrom?: string,
    sales?: StaffSalesBreakdown,
  ): number {
    let total = 0;
    const trusted = units.filter((u) => u.payrollTrusted);
    const slices = allPaySlices(profile);
    const hasReformerScheme = slices.some((s) => s.track === 'REFORMER');
    const asdRateMinor = Math.max(
      0,
      ...slices.map((s) => s.asdGroupRateMinor ?? 0),
    );
    const paidAsdIds = new Set<string>();
    const paidPtAllSportsIds = new Set<string>();

    // «АСД группа»: once per session if GP or staff scheme carries a rate.
    if (asdRateMinor > 0) {
      for (const u of trusted) {
        if (!u.isAsd || u.quantity < 1) continue;
        if (paidAsdIds.has(u.id)) continue;
        paidAsdIds.add(u.id);
        total += asdRateMinor;
      }
    }

    // PT ALL SPORTS fix — once per conducted session from any PT/CLUB slice that carries a rate.
    const ptAllSportsRate = Math.max(
      0,
      ...slices
        .filter((s) => s.track === 'PT' || s.track === 'CLUB')
        .map((s) => s.ptAllSportsRateMinor ?? 0),
    );
    if (ptAllSportsRate > 0) {
      for (const u of trusted) {
        if (u.kind !== 'PT' || !u.isPtAllSports || u.isComplimentary) continue;
        if (paidPtAllSportsIds.has(u.id)) continue;
        paidPtAllSportsIds.add(u.id);
        total += ptAllSportsRate;
      }
    }

    const isPtLadderUnit = (u: WorkUnit) => {
      if (u.kind !== 'PT' || u.isPtAllSports) return false;
      if (hasReformerScheme && u.isReformerPersonal) return false;
      if (hasReformerScheme && u.roomKey === 'REFORMER') return false;
      if (u.roomKey === 'REFORMER' && u.isReformerPersonal) return false;
      return true;
    };
    const ptMonthCount = trusted.filter((u) => isPtLadderUnit(u)).length;
    const paidVisitLadder = this.paidVisitGroupLadder(profile, ptMonthCount);
    for (const u of trusted) {
      if (u.kind !== 'GROUP' || !u.isPaidVisitGroup || u.isAsd) continue;
      total += resolvePaidVisitGroupEarnMinor({
        priceMinor: u.priceMinor,
        ptSessionCountInMonth: paidVisitLadder.ptSessionCountInMonth,
        tiers: paidVisitLadder.tiers,
      }).earnMinor;
    }

    for (const slice of slices) {
      if (
        (slice.track === 'ADMIN' || slice.track === 'MANAGER') &&
        sales
      ) {
        const cat = this.adminManagerCategoryContributions(slice, sales);
        total +=
          cat.membershipMinor +
          cat.spaMinor +
          cat.solariumMinor +
          cat.shopMinor +
          cat.corporateMinor;
      }

      if (slice.track === 'GROUP_TRAINER') {
        for (const u of trusted.filter((x) => x.kind === 'GROUP')) {
          if (u.isAsd) continue; // already paid via asdGroupRateMinor
          if (u.isPaidVisitGroup) continue;
          // Reformer room group classes pay via REFORMER track only.
          if (u.roomKey === 'REFORMER') continue;
          const hasTiers = (slice.groupRateTiers?.length ?? 0) > 0;
          if (hasTiers || u.roomKey) {
            total += resolveGroupSessionRateMinor(
              u.quantity,
              u.roomKey,
              slice.groupRateTiers,
              {
                rateMinor: slice.groupSessionRateMinor,
                minAttendees: slice.groupMinAttendees,
              },
            );
          } else {
            const min = slice.groupMinAttendees ?? 1;
            if (u.quantity < min) continue;
            total += slice.groupSessionRateMinor ?? 0;
          }
          if (slice.groupPerAttendeeMinor) {
            total += slice.groupPerAttendeeMinor * u.quantity;
          }
        }
      }

      if (slice.track === 'REFORMER') {
        const tiers =
          (slice.groupRateTiers?.filter((t) => t.roomKey === 'REFORMER')
            ?.length ?? 0) > 0
            ? slice.groupRateTiers
            : DEFAULT_REFORMER_RATE_TIERS;
        for (const u of trusted.filter(
          (x) => x.kind === 'GROUP' && x.roomKey === 'REFORMER',
        )) {
          if (u.isAsd) continue;
          if (u.quantity < 1) continue;
          total += resolveGroupSessionRateMinor(
            u.quantity,
            'REFORMER',
            tiers,
          );
        }

        const refPct = slice.reformerPersonalPercent ?? 0;
        if (refPct > 0) {
          for (const u of trusted.filter(
            (x) =>
              x.kind === 'PT' &&
              (x.isReformerPersonal || x.roomKey === 'REFORMER') &&
              !x.isComplimentary &&
              !x.isPtAllSports,
          )) {
            const price = u.priceMinor ?? 0;
            if (price > 0) {
              total += Math.round((price * refPct) / 100);
            }
          }
        }
      }

      if (slice.track === 'SPA') {
        for (const u of trusted.filter((x) => x.kind === 'SPA')) {
          if (workUnitIsSpaPartnerBio(u)) {
            if (slice.spaPartnerRateMinor) total += slice.spaPartnerRateMinor;
            continue;
          }
          const spaEarn = resolveSpaSessionEarnMinor({
            spaMembershipQuota: u.spaMembershipQuota,
            priceMinor: u.priceMinor,
            title: u.title,
            serviceId: u.serviceId,
            spaSoldPercent: slice.spaSoldPercent,
            spaQuotaRates: slice.spaQuotaRates,
          });
          if (spaEarn.earnMinor != null) total += spaEarn.earnMinor;
        }
      }

      if (slice.track === 'PT' || slice.track === 'CLUB') {
        // Exclude ALL SPORTS (fixed rate) and reformer personal (REFORMER track %).
        const ptUnits = trusted.filter(
          (x) =>
            x.kind === 'PT' &&
            !x.isPtAllSports &&
            !(hasReformerScheme && x.isReformerPersonal) &&
            !(hasReformerScheme && x.roomKey === 'REFORMER') &&
            // Legacy: room-based reformer exclusion when reformer scheme absent
            // but still tagged as reformer room (avoid double-count with old GP %).
            !(x.roomKey === 'REFORMER' && x.isReformerPersonal),
        );
        const monthCount = ptUnits.length;
        const pct = resolvePtPercent(monthCount, slice.ptPercentTiers);
        const catalog = slice.ptSessionPriceMinor ?? 0;
        for (const u of ptUnits) {
          if (u.isComplimentary) continue;
          const price =
            u.priceMinor != null && u.priceMinor > 0 ? u.priceMinor : catalog;
          if (price > 0) {
            total += Math.round((price * pct) / 100);
          }
        }
      }
    }

    void periodFrom;
    return total;
  }

  /**
   * Split ADMIN/MANAGER motivation into category contributions.
   * Massage+solarium share one %; split proportionally by sales bases.
   */
  private adminManagerCategoryContributions(
    slice: StaffPayTrackSlice,
    sales: StaffSalesBreakdown,
  ): MotivationCategoryBreakdown {
    const membershipMinor = slice.membershipSalesPercent
      ? Math.round((sales.membershipMinor * slice.membershipSalesPercent) / 100)
      : 0;
    const shopMinor =
      slice.track === 'ADMIN' && slice.shopSalesPercent
        ? Math.round((sales.shopMinor * slice.shopSalesPercent) / 100)
        : 0;
    const corporateMinor = slice.corporateSalesPercent
      ? Math.round((sales.corporateMinor * slice.corporateSalesPercent) / 100)
      : 0;

    const extraTotal = slice.extraSalesPercent
      ? Math.round(
          (sales.extraServicesMinor * slice.extraSalesPercent) / 100,
        )
      : 0;
    const massageBase = sales.massageMinor ?? 0;
    const solariumBase = sales.solariumMinor ?? 0;
    const splitKnown =
      sales.massageMinor != null || sales.solariumMinor != null;
    const splitBase = massageBase + solariumBase;
    let spaMinor = 0;
    let solariumMinor = 0;
    if (extraTotal > 0) {
      if (splitKnown && splitBase > 0) {
        spaMinor = Math.round((extraTotal * massageBase) / splitBase);
        solariumMinor = extraTotal - spaMinor;
      } else {
        // Analytics fallback has no massage/solarium split — attribute to Спа.
        spaMinor = extraTotal;
      }
    }

    return {
      membershipMinor,
      spaMinor,
      solariumMinor,
      shopMinor,
      corporateMinor,
    };
  }

  private calcMotivationBreakdownFromProfile(
    profile: StaffPayProfile,
    sales: StaffSalesBreakdown,
  ): MotivationCategoryBreakdown | undefined {
    const deskSlices = allPaySlices(profile).filter(
      (s) => s.track === 'ADMIN' || s.track === 'MANAGER',
    );
    if (deskSlices.length === 0) return undefined;

    const out: MotivationCategoryBreakdown = {
      membershipMinor: 0,
      spaMinor: 0,
      solariumMinor: 0,
      shopMinor: 0,
      corporateMinor: 0,
    };
    for (const slice of deskSlices) {
      const cat = this.adminManagerCategoryContributions(slice, sales);
      out.membershipMinor += cat.membershipMinor;
      out.spaMinor += cat.spaMinor;
      out.solariumMinor += cat.solariumMinor;
      out.shopMinor += cat.shopMinor;
      out.corporateMinor += cat.corporateMinor;
    }
    return out;
  }

  private async countOpenSellerDebts(
    clubId: string,
    userId: string,
    asOfYmd: string,
  ): Promise<{ count: number; amountMinor: number }> {
    // Same source as admin «Неоплаченные» / self-payroll — all open debts.
    const debt = await this.adminSales.sellerOpenUnpaid(
      clubId,
      userId,
      asOfYmd,
    );
    return {
      count: debt.lines.length,
      amountMinor: debt.unpaidMinor,
    };
  }

  private async resolveStaffSales(
    clubId: string,
    userId: string,
    from: string,
    to: string,
    profile?: StaffPayProfile,
  ): Promise<StaffSalesBreakdown> {
    const needsSales = allPaySlices(profile).some(
      (s) =>
        (s.track === 'ADMIN' || s.track === 'MANAGER') &&
        ((s.membershipSalesPercent ?? 0) > 0 ||
          (s.extraSalesPercent ?? 0) > 0 ||
          (s.shopSalesPercent ?? 0) > 0 ||
          (s.corporateSalesPercent ?? 0) > 0),
    );

    const corporate = await this.prisma.payrollCorporateSale.findFirst({
      where: {
        clubId,
        userId,
        periodFrom: new Date(`${from}T00:00:00`),
        periodTo: new Date(`${to}T00:00:00`),
      },
    });
    const corporateMinor = corporate?.amountMinor ?? 0;

    if (!needsSales) {
      return {
        membershipMinor: 0,
        extraServicesMinor: 0,
        massageMinor: 0,
        solariumMinor: 0,
        shopMinor: 0,
        corporateMinor,
        fromAnalytics: false,
      };
    }

    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      select: { employeeCode: true },
    });

    const cached = await this.adminSales.paidBreakdownForPayroll(
      clubId,
      userId,
      from,
      to,
    );
    if (cached.source === 'cache') {
      return {
        membershipMinor: cached.membershipMinor,
        extraServicesMinor: cached.extraServicesMinor,
        massageMinor: cached.massageMinor ?? 0,
        solariumMinor: cached.solariumMinor ?? 0,
        shopMinor: cached.shopMinor,
        corporateMinor,
        fromAnalytics: true,
        source: 'cache',
        hint: cached.hint,
      };
    }

    const provider = createAnalyticsProvider({
      baseUrl: this.config.get<string>('FORMA_ANALYTICS_URL'),
      apiKey: this.config.get<string>('FORMA_API_KEY'),
      basicAuth: this.config.get<string>('FORMA_BASIC_AUTH'),
    });

    if (!provider) {
      return {
        membershipMinor: 0,
        extraServicesMinor: 0,
        massageMinor: 0,
        solariumMinor: 0,
        shopMinor: 0,
        corporateMinor,
        fromAnalytics: false,
        source: 'none',
        hint:
          cached.hint ??
          'Продажи 1С не подключены (FORMA_ANALYTICS_URL) — % от продаж = 0, корпо учитывается вручную',
      };
    }

    const remote = await fetchStaffSalesFromAnalytics(provider, {
      from,
      to,
      employeeExternalId: user?.employeeCode,
    });

    return {
      membershipMinor: remote?.membershipMinor ?? 0,
      extraServicesMinor: remote?.extraServicesMinor ?? 0,
      massageMinor: remote?.massageMinor,
      solariumMinor: remote?.solariumMinor,
      shopMinor: remote?.shopMinor ?? 0,
      corporateMinor,
      fromAnalytics: remote?.fromAnalytics ?? false,
      source: remote?.fromAnalytics ? 'analytics' : 'none',
      hint: remote?.hint ?? cached.hint,
    };
  }

  private pickRate(u: WorkUnit, rates: MotivationRateDto[]) {
    if (u.kind === 'SPA') {
      return (
        rates.find(
          (r) =>
            r.kind === 'SPA_SERVICE' &&
            r.serviceId &&
            r.serviceId === u.serviceId,
        ) ?? rates.find((r) => r.kind === 'SPA_KIND')
      );
    }
    if (u.kind === 'PT') return rates.find((r) => r.kind === 'PT');
    return rates.find((r) => r.kind === 'GROUP');
  }

  private assertPeriod(from: string, to: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      throw new BadRequestException('from/to YYYY-MM-DD');
    }
    const fromMs = Date.parse(`${from}T00:00:00`);
    const toMs = Date.parse(`${to}T00:00:00`);
    if (toMs < fromMs) throw new BadRequestException('Некорректный период');
    const days = Math.floor((toMs - fromMs) / 86400000) + 1;
    if (days > 31) {
      throw new BadRequestException('Период не больше 31 дня');
    }
  }

  /** Reject null/NaN from JSON so Prisma does not 500 as «через минуту». */
  private assertAdjustmentAmount(raw: unknown): number {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n === 0) {
      throw new BadRequestException(
        'Укажите сумму премии или штрафа в копейках (не ноль)',
      );
    }
    return n;
  }

  private sectionForStaff(
    employmentKind: StaffEmploymentKind,
    roles: string[],
    track?: StaffPayTrack,
  ): ClubPayrollSectionId {
    if (employmentKind === 'EXTERNAL') return 'EXTERNAL';
    if (roles.includes('MANAGER') || track === 'MANAGER') return 'MANAGER';
    if (roles.includes('ADMIN') || track === 'ADMIN') return 'ADMIN';
    if (roles.includes('SPECIALIST') || track === 'SPA') return 'SPECIALIST';
    if (roles.includes('TECH') || track === 'TECH') return 'TECH';
    return 'TRAINER';
  }

  invalidateClubSummaryCache(clubId?: string) {
    if (!clubId) {
      this.clubSummaryCache.clear();
      return;
    }
    const prefix = `${clubId}|`;
    for (const key of this.clubSummaryCache.keys()) {
      if (key.startsWith(prefix)) this.clubSummaryCache.delete(key);
    }
  }

  private payoutPreviewCacheKey(
    clubId: string,
    userId: string,
    kind: PayrollPayoutKind,
    from: string,
    to: string,
  ) {
    return `${clubId}|${userId}|${kind}|${from}|${to}`;
  }

  private getCachedPayoutPreview(
    clubId: string,
    userId: string,
    kind: PayrollPayoutKind,
    from: string,
    to: string,
  ): PayrollPayoutPreview | null {
    const key = this.payoutPreviewCacheKey(clubId, userId, kind, from, to);
    const hit = this.payoutPreviewCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > PAYOUT_PREVIEW_CACHE_TTL_MS) {
      this.payoutPreviewCache.delete(key);
      return null;
    }
    return hit.preview;
  }

  private setCachedPayoutPreview(
    clubId: string,
    userId: string,
    kind: PayrollPayoutKind,
    from: string,
    to: string,
    preview: PayrollPayoutPreview,
  ) {
    const key = this.payoutPreviewCacheKey(clubId, userId, kind, from, to);
    this.payoutPreviewCache.set(key, { at: Date.now(), preview });
  }

  invalidatePayoutPreviewCache(clubId?: string, userId?: string) {
    if (!clubId) {
      this.payoutPreviewCache.clear();
      return;
    }
    const prefix = userId ? `${clubId}|${userId}|` : `${clubId}|`;
    for (const key of this.payoutPreviewCache.keys()) {
      if (key.startsWith(prefix)) this.payoutPreviewCache.delete(key);
    }
  }

  private waveRangeForLease(
    kind: PayrollPayoutKind,
    year: number,
    month: number,
    periodFrom?: string,
    periodTo?: string,
  ) {
    const defaultRange =
      kind === 'ADVANCE_HALF'
        ? advanceHalfRange(year, month)
        : monthSettlementRange(year, month);
    const from = periodFrom?.trim() || defaultRange.from;
    const to = periodTo?.trim() || defaultRange.to;
    this.assertPeriod(from, to);
    return { from, to };
  }

  private async editorDisplayName(userId: string): Promise<string> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true },
    });
    if (!u) return 'сотрудник';
    return `${u.firstName} ${u.lastName}`.trim() || 'сотрудник';
  }

  private async assertPayoutNotStale(
    existing: { updatedAt: Date; createdById: string; id: string },
    expectedUpdatedAt: string,
  ) {
    const expectedMs = Date.parse(expectedUpdatedAt);
    if (Number.isNaN(expectedMs)) return;
    if (existing.updatedAt.getTime() === expectedMs) return;
    const name = await this.editorDisplayName(existing.createdById);
    throw new ConflictException(
      `${name} уже сохранил(а) эту строку. Показаны актуальные суммы.`,
    );
  }

  private async assertPayoutRowEditable(
    clubId: string,
    editorId: string,
    kind: PayrollPayoutKind,
    year: number,
    month: number,
    rowUserId: string,
    periodFrom?: string,
    periodTo?: string,
  ) {
    const range = this.waveRangeForLease(
      kind,
      year,
      month,
      periodFrom,
      periodTo,
    );
    const prismaKind =
      kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT;
    const cutoff = new Date(Date.now() - PAYROLL_EDIT_LEASE_TTL_MS);
    const holder = await this.prisma.payrollEditLease.findFirst({
      where: {
        clubId,
        kind: prismaKind,
        periodFrom: dateOnly(range.from),
        periodTo: dateOnly(range.to),
        rowUserId,
        editorId: { not: editorId },
        heartbeatAt: { gte: cutoff },
      },
    });
    if (!holder) return;
    throw new ConflictException(`Строку редактирует ${holder.editorName}.`);
  }

  async heartbeatPayoutPresence(
    actor: JwtPayload,
    input: {
      kind: PayrollPayoutKind;
      year: number;
      month: number;
      periodFrom?: string;
      periodTo?: string;
      /** Focused payout row; omit/null = sheet presence only. */
      rowUserId?: string | null;
    },
  ) {
    const clubId = requireClubId(actor);
    const range = this.waveRangeForLease(
      input.kind,
      input.year,
      input.month,
      input.periodFrom,
      input.periodTo,
    );
    const prismaKind =
      input.kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT;
    const editorName = await this.editorDisplayName(actor.sub);
    const rowUserId = input.rowUserId?.trim() || null;
    const now = new Date();
    await this.prisma.payrollEditLease.upsert({
      where: {
        clubId_kind_periodFrom_periodTo_editorId: {
          clubId,
          kind: prismaKind,
          periodFrom: dateOnly(range.from),
          periodTo: dateOnly(range.to),
          editorId: actor.sub,
        },
      },
      create: {
        clubId,
        kind: prismaKind,
        periodFrom: dateOnly(range.from),
        periodTo: dateOnly(range.to),
        editorId: actor.sub,
        editorName,
        rowUserId,
        heartbeatAt: now,
      },
      update: {
        editorName,
        rowUserId,
        heartbeatAt: now,
      },
    });
    return this.listPayoutPresence(actor, {
      kind: input.kind,
      year: input.year,
      month: input.month,
      periodFrom: input.periodFrom,
      periodTo: input.periodTo,
    });
  }

  async leavePayoutPresence(
    actor: JwtPayload,
    input: {
      kind: PayrollPayoutKind;
      year: number;
      month: number;
      periodFrom?: string;
      periodTo?: string;
    },
  ) {
    const clubId = requireClubId(actor);
    const range = this.waveRangeForLease(
      input.kind,
      input.year,
      input.month,
      input.periodFrom,
      input.periodTo,
    );
    const prismaKind =
      input.kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT;
    await this.prisma.payrollEditLease.deleteMany({
      where: {
        clubId,
        kind: prismaKind,
        periodFrom: dateOnly(range.from),
        periodTo: dateOnly(range.to),
        editorId: actor.sub,
      },
    });
    return { ok: true as const };
  }

  async listPayoutPresence(
    actor: JwtPayload,
    input: {
      kind: PayrollPayoutKind;
      year: number;
      month: number;
      periodFrom?: string;
      periodTo?: string;
    },
  ) {
    const clubId = requireClubId(actor);
    const range = this.waveRangeForLease(
      input.kind,
      input.year,
      input.month,
      input.periodFrom,
      input.periodTo,
    );
    const prismaKind =
      input.kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT;
    const cutoff = new Date(Date.now() - PAYROLL_EDIT_LEASE_TTL_MS);
    await this.prisma.payrollEditLease.deleteMany({
      where: {
        clubId,
        kind: prismaKind,
        periodFrom: dateOnly(range.from),
        periodTo: dateOnly(range.to),
        heartbeatAt: { lt: cutoff },
      },
    });
    const rows = await this.prisma.payrollEditLease.findMany({
      where: {
        clubId,
        kind: prismaKind,
        periodFrom: dateOnly(range.from),
        periodTo: dateOnly(range.to),
        heartbeatAt: { gte: cutoff },
      },
      orderBy: { heartbeatAt: 'desc' },
    });
    return {
      selfEditorId: actor.sub,
      editors: rows.map((r) => ({
        editorId: r.editorId,
        editorName: r.editorName,
        rowUserId: r.rowUserId ?? undefined,
        heartbeatAt: r.heartbeatAt.toISOString(),
      })),
    };
  }

  /** Cheap poll of saved card/cash without recomputing the month. */
  async listPayoutsForWave(
    actor: JwtPayload,
    input: {
      kind: PayrollPayoutKind;
      year: number;
      month: number;
      periodFrom?: string;
      periodTo?: string;
    },
  ): Promise<PayrollPayoutDto[]> {
    const clubId = requireClubId(actor);
    const range = this.waveRangeForLease(
      input.kind,
      input.year,
      input.month,
      input.periodFrom,
      input.periodTo,
    );
    const prismaKind =
      input.kind === 'ADVANCE_HALF'
        ? PrismaPayoutKind.ADVANCE_HALF
        : PrismaPayoutKind.MONTH_SETTLEMENT;
    const rows = await this.prisma.payrollPayout.findMany({
      where: {
        clubId,
        kind: prismaKind,
        periodFrom: dateOnly(range.from),
        periodTo: dateOnly(range.to),
        status: { in: [PayrollPayoutStatus.DRAFT, PayrollPayoutStatus.PAID] },
      },
      include: { user: true },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((r) => this.mapPayout(r));
  }

  async getClubSummary(
    clubId: string,
    from: string,
    to: string,
    department?: ClubPayrollSectionId | 'ALL' | 'MANAGER',
  ): Promise<ClubPayrollReport> {
    this.assertPeriod(from, to);
    // Cache only the full club report; department filters slice in memory.
    const cacheKey = `${clubId}|${from}|${to}`;
    const cached = this.clubSummaryCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CLUB_SUMMARY_CACHE_TTL_MS) {
      const full = await cached.value;
      return this.filterClubSummaryByDepartment(full, department);
    }

    const value = this.computeClubSummary(clubId, from, to).finally(() => {
      setTimeout(() => {
        const cur = this.clubSummaryCache.get(cacheKey);
        if (cur?.value === value) this.clubSummaryCache.delete(cacheKey);
      }, CLUB_SUMMARY_CACHE_TTL_MS);
    });
    this.clubSummaryCache.set(cacheKey, { at: Date.now(), value });
    const full = await value;
    return this.filterClubSummaryByDepartment(full, department);
  }

  private filterClubSummaryByDepartment(
    report: ClubPayrollReport,
    department?: ClubPayrollSectionId | 'ALL' | 'MANAGER',
  ): ClubPayrollReport {
    if (!department || department === 'ALL') return report;
    // MANAGER and ADMIN are distinct sections (managers no longer hide inside ADMIN).
    const sections = report.sections.filter((s) => s.id === department);
    const rows = sections.flatMap((s) => s.rows);
    return {
      ...report,
      sections,
      grandTotalMinor: rows.reduce((a, r) => a + r.totalEarnedMinor, 0),
    };
  }

  private async computeClubSummary(
    clubId: string,
    from: string,
    to: string,
  ): Promise<ClubPayrollReport> {
    const staff = await this.listStaffPaySummaries(clubId, {
      excludeClubTrainerOnly: true,
    });
    const periodFrom = new Date(`${from}T00:00:00`);
    const periodTo = new Date(`${to}T23:59:59`);
    const clubRates = await this.listRates(clubId);
    const rows: ClubPayrollRow[] = await mapPool(
      staff,
      CLUB_SUMMARY_CONCURRENCY,
      async (s) => {
      const [summary, payouts] = await Promise.all([
        this.getPeriodSummary(clubId, s.userId, from, to, {
          rates: clubRates,
        }),
        this.prisma.payrollPayout.findMany({
          where: {
            clubId,
            userId: s.userId,
            status: PayrollPayoutStatus.PAID,
            periodFrom: { gte: periodFrom },
            periodTo: { lte: periodTo },
          },
        }),
      ]);
      const advancePaidMinor = payouts
        .filter((p) => p.kind === PrismaPayoutKind.ADVANCE_HALF)
        .reduce((a, p) => {
          const cash = p.actualCashMinor ?? p.cashMinor;
          return a + p.cardTransferMinor + cash;
        }, 0);
      const settlementPaidMinor = payouts
        .filter((p) => p.kind === PrismaPayoutKind.MONTH_SETTLEMENT)
        .reduce((a, p) => {
          const cash = p.actualCashMinor ?? p.cashMinor;
          return a + p.cardTransferMinor + cash;
        }, 0);
      const cardPaidMinor = payouts.reduce(
        (a, p) => a + p.cardTransferMinor,
        0,
      );
      const periodPaidTotalMinor = payouts.reduce((a, p) => {
        const cash = p.actualCashMinor ?? p.cashMinor;
        return a + p.cardTransferMinor + cash;
      }, 0);
      // Fact paid across waves (same basis as employee «остаток»).
      const priorPaidMinor = periodPaidTotalMinor;
      const bonusMinor = summary.adjustments
        .filter((a) => a.amountMinor > 0)
        .reduce((a, x) => a + x.amountMinor, 0);
      const fineMinor = Math.abs(
        summary.adjustments
          .filter((a) => a.amountMinor < 0)
          .reduce((a, x) => a + x.amountMinor, 0),
      );
      const employmentKind = s.employmentKind ?? 'STAFF';
      const section = this.sectionForStaff(employmentKind, s.roles, s.track);
      const sales = summary.sales;

      return {
        userId: s.userId,
        name: s.name,
        section,
        roles: s.roles,
        track: s.track,
        employmentKind,
        baseSalaryMinor: summary.baseSalaryMinor,
        motivationMinor: summary.motivationMinor,
        bonusMinor,
        fineMinor,
        adjustmentsMinor: summary.adjustmentsMinor,
        totalEarnedMinor: summary.totalMinor,
        advancePaidMinor,
        cardPaidMinor,
        settlementPaidMinor,
        periodPaidTotalMinor,
        priorPaidMinor,
        toPayMinor: Math.max(0, summary.totalMinor - periodPaidTotalMinor),
        openExceptions: summary.openExceptions,
        locked: summary.locked,
        currency: summary.currency,
        payChips: summary.payChips,
        anomalyHints: summary.anomalyHints,
        sales,
        ...(summary.motivationBreakdown
          ? { motivationBreakdown: summary.motivationBreakdown }
          : {}),
        workUnitCounts: {
          spa: summary.workUnits.filter(
            (u) => u.kind === 'SPA' && u.payrollTrusted,
          ).length,
          pt: summary.workUnits.filter(
            (u) => u.kind === 'PT' && u.payrollTrusted,
          ).length,
          group: summary.workUnits.filter(
            (u) => u.kind === 'GROUP' && u.payrollTrusted,
          ).length,
          shiftHours: summary.workUnits
            .filter((u) => u.kind === 'SHIFT')
            .reduce((a, u) => a + u.quantity, 0),
        },
        ...(summary.ptStats ? { ptStats: summary.ptStats } : {}),
      };
      },
    );

    const sectionIds: ClubPayrollSectionId[] = [
      'MANAGER',
      'ADMIN',
      'TRAINER',
      'SPECIALIST',
      'TECH',
      'EXTERNAL',
    ];
    const sections = sectionIds
      .map((id) => {
        const sectionRows = rows.filter((r) => r.section === id);
        const totals = {
          baseSalaryMinor: sectionRows.reduce(
            (a, r) => a + r.baseSalaryMinor,
            0,
          ),
          motivationMinor: sectionRows.reduce(
            (a, r) => a + r.motivationMinor,
            0,
          ),
          bonusMinor: sectionRows.reduce((a, r) => a + r.bonusMinor, 0),
          fineMinor: sectionRows.reduce((a, r) => a + r.fineMinor, 0),
          totalEarnedMinor: sectionRows.reduce(
            (a, r) => a + r.totalEarnedMinor,
            0,
          ),
          toPayMinor: sectionRows.reduce((a, r) => a + r.toPayMinor, 0),
        };
        return {
          id,
          label: SECTION_LABELS[id],
          rows: sectionRows,
          totals,
        };
      })
      .filter((s) => s.rows.length > 0);

    return {
      from,
      to,
      currency: rows[0]?.currency ?? 'BYN',
      sections,
      grandTotalMinor: rows.reduce((a, r) => a + r.totalEarnedMinor, 0),
    };
  }

  async exportClubSummaryXlsx(
    clubId: string,
    from: string,
    to: string,
    department?: ClubPayrollSectionId | 'ALL' | 'MANAGER',
    picture = false,
  ): Promise<Buffer> {
    if (picture) {
      return this.exportClubPictureXlsx(clubId, from, to, department);
    }
    const ExcelJS = await import('exceljs');
    const report = await this.getClubSummary(clubId, from, to, department);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('ЗП');
    ws.addRow([
      'Подразделение',
      'ФИО',
      'ПТ шт',
      'ПТ %',
      'База',
      'Мотивация',
      'Премии',
      'Штрафы',
      'Начислено',
      'Аванс',
      'Карта',
      'ЗП 15',
      'Выплачено',
      'К выдаче',
      'Исключения',
      'Комментарий',
    ]);
    for (const section of report.sections) {
      for (const r of section.rows) {
        ws.addRow([
          section.label,
          r.name,
          r.ptStats?.sessionCount ?? r.workUnitCounts.pt,
          r.ptStats?.percent ?? '',
          r.baseSalaryMinor / 100,
          r.motivationMinor / 100,
          r.bonusMinor / 100,
          r.fineMinor / 100,
          r.totalEarnedMinor / 100,
          r.advancePaidMinor / 100,
          r.cardPaidMinor / 100,
          r.settlementPaidMinor / 100,
          r.periodPaidTotalMinor / 100,
          r.toPayMinor / 100,
          r.openExceptions,
          [...r.anomalyHints, ...r.payChips].join('; '),
        ]);
      }
      ws.addRow([
        `${section.label} итого`,
        '',
        '',
        '',
        section.totals.baseSalaryMinor / 100,
        section.totals.motivationMinor / 100,
        section.totals.bonusMinor / 100,
        section.totals.fineMinor / 100,
        section.totals.totalEarnedMinor / 100,
        '',
        '',
        '',
        '',
        section.totals.toPayMinor / 100,
      ]);
    }
    ws.addRow([]);
    ws.addRow(['Всего начислено', report.grandTotalMinor / 100]);
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  private sectionPaidMinor(rows: ClubPayrollRow[]): number {
    return rows.reduce((a, r) => a + r.periodPaidTotalMinor, 0);
  }

  private deltaPct(current: number, previous: number): number | null {
    if (previous === 0) return current === 0 ? 0 : null;
    return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
  }

  async exportClubPictureXlsx(
    clubId: string,
    from: string,
    to: string,
    department?: ClubPayrollSectionId | 'ALL' | 'MANAGER',
  ): Promise<Buffer> {
    const ExcelJS = await import('exceljs');
    const cmp = sameSlicePreviousMonth(from, to);
    const [cur, prev] = await Promise.all([
      this.getClubSummary(clubId, from, to, department),
      this.getClubSummary(clubId, cmp.from, cmp.to, department),
    ]);
    const wb = new ExcelJS.Workbook();
    const prevBySection = new Map(prev.sections.map((s) => [s.id, s]));
    const prevByUser = new Map(
      prev.sections.flatMap((s) => s.rows.map((r) => [r.userId, r] as const)),
    );

    const wsSummary = wb.addWorksheet('Сводка');
    wsSummary.addRow([
      'Период',
      `${from} — ${to}`,
      'Сравнение',
      `${cmp.from} — ${cmp.to}`,
    ]);
    wsSummary.addRow([]);
    wsSummary.addRow([
      'Подразделение',
      'Люди',
      'База',
      'Мотивация',
      'Премии',
      'Штрафы',
      'Начислено',
      'Выплачено',
      'К выдаче',
      'База прошл.',
      'Мотивация прошл.',
      'Премии прошл.',
      'Штрафы прошл.',
      'Начислено прошл.',
      'Выплачено прошл.',
      'К выдаче прошл.',
      'Δ% начислено',
    ]);
    for (const section of cur.sections) {
      const p = prevBySection.get(section.id);
      const paid = this.sectionPaidMinor(section.rows);
      const paidPrev = p ? this.sectionPaidMinor(p.rows) : 0;
      const earnedPrev = p?.totals.totalEarnedMinor ?? 0;
      wsSummary.addRow([
        section.label,
        section.rows.length,
        section.totals.baseSalaryMinor / 100,
        section.totals.motivationMinor / 100,
        section.totals.bonusMinor / 100,
        section.totals.fineMinor / 100,
        section.totals.totalEarnedMinor / 100,
        paid / 100,
        section.totals.toPayMinor / 100,
        (p?.totals.baseSalaryMinor ?? 0) / 100,
        (p?.totals.motivationMinor ?? 0) / 100,
        (p?.totals.bonusMinor ?? 0) / 100,
        (p?.totals.fineMinor ?? 0) / 100,
        earnedPrev / 100,
        paidPrev / 100,
        (p?.totals.toPayMinor ?? 0) / 100,
        this.deltaPct(section.totals.totalEarnedMinor, earnedPrev) ?? '',
      ]);
    }
    const paidCur = this.sectionPaidMinor(cur.sections.flatMap((s) => s.rows));
    const paidPrev = this.sectionPaidMinor(prev.sections.flatMap((s) => s.rows));
    const toPayCur = cur.sections.reduce((a, s) => a + s.totals.toPayMinor, 0);
    const toPayPrev = prev.sections.reduce((a, s) => a + s.totals.toPayMinor, 0);
    wsSummary.addRow([
      'Всего',
      cur.sections.reduce((a, s) => a + s.rows.length, 0),
      '',
      '',
      '',
      '',
      cur.grandTotalMinor / 100,
      paidCur / 100,
      toPayCur / 100,
      '',
      '',
      '',
      '',
      prev.grandTotalMinor / 100,
      paidPrev / 100,
      toPayPrev / 100,
      this.deltaPct(cur.grandTotalMinor, prev.grandTotalMinor) ?? '',
    ]);

    const wsStaff = wb.addWorksheet('Сотрудники');
    wsStaff.addRow([
      'Подразделение',
      'ФИО',
      'ПТ шт',
      'ПТ %',
      'ГП',
      'SPA',
      'Часы смены',
      'База',
      'Мотивация',
      'Премии',
      'Штрафы',
      'Начислено',
      'Выплачено',
      'К выдаче',
      'Начислено прошл.',
      'Δ% начислено',
    ]);
    for (const section of cur.sections) {
      for (const r of section.rows) {
        const p = prevByUser.get(r.userId);
        const earnedPrev = p?.totalEarnedMinor ?? 0;
        wsStaff.addRow([
          section.label,
          r.name,
          r.ptStats?.sessionCount ?? r.workUnitCounts.pt,
          r.ptStats?.percent ?? '',
          r.workUnitCounts.group,
          r.workUnitCounts.spa,
          r.workUnitCounts.shiftHours,
          r.baseSalaryMinor / 100,
          r.motivationMinor / 100,
          r.bonusMinor / 100,
          r.fineMinor / 100,
          r.totalEarnedMinor / 100,
          r.periodPaidTotalMinor / 100,
          r.toPayMinor / 100,
          earnedPrev / 100,
          this.deltaPct(r.totalEarnedMinor, earnedPrev) ?? '',
        ]);
      }
    }

    const wsSales = wb.addWorksheet('Продажи');
    wsSales.addRow([
      'Подразделение',
      'ФИО',
      'Абон. база',
      'Абон. мотивация',
      'SPA база',
      'SPA мотивация',
      'Солярий база',
      'Солярий мотивация',
      'Магазин база',
      'Магазин мотивация',
      'Корпо база',
      'Корпо мотивация',
      'Абон. база прошл.',
      'Абон. мотивация прошл.',
      'SPA база прошл.',
      'SPA мотивация прошл.',
      'Солярий база прошл.',
      'Солярий мотивация прошл.',
      'Магазин база прошл.',
      'Магазин мотивация прошл.',
      'Корпо база прошл.',
      'Корпо мотивация прошл.',
    ]);
    for (const section of cur.sections) {
      if (section.id !== 'MANAGER' && section.id !== 'ADMIN') continue;
      for (const r of section.rows) {
        const p = prevByUser.get(r.userId);
        wsSales.addRow([
          section.label,
          r.name,
          (r.sales?.membershipMinor ?? 0) / 100,
          (r.motivationBreakdown?.membershipMinor ?? 0) / 100,
          (r.sales?.massageMinor ?? 0) / 100,
          (r.motivationBreakdown?.spaMinor ?? 0) / 100,
          (r.sales?.solariumMinor ?? 0) / 100,
          (r.motivationBreakdown?.solariumMinor ?? 0) / 100,
          (r.sales?.shopMinor ?? 0) / 100,
          (r.motivationBreakdown?.shopMinor ?? 0) / 100,
          (r.sales?.corporateMinor ?? 0) / 100,
          (r.motivationBreakdown?.corporateMinor ?? 0) / 100,
          (p?.sales?.membershipMinor ?? 0) / 100,
          (p?.motivationBreakdown?.membershipMinor ?? 0) / 100,
          (p?.sales?.massageMinor ?? 0) / 100,
          (p?.motivationBreakdown?.spaMinor ?? 0) / 100,
          (p?.sales?.solariumMinor ?? 0) / 100,
          (p?.motivationBreakdown?.solariumMinor ?? 0) / 100,
          (p?.sales?.shopMinor ?? 0) / 100,
          (p?.motivationBreakdown?.shopMinor ?? 0) / 100,
          (p?.sales?.corporateMinor ?? 0) / 100,
          (p?.motivationBreakdown?.corporateMinor ?? 0) / 100,
        ]);
      }
    }

    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  async upsertCorporateSale(
    actor: JwtPayload,
    input: {
      userId: string;
      periodFrom: string;
      periodTo: string;
      amountMinor: number;
      note?: string;
    },
  ): Promise<PayrollCorporateSaleDto> {
    const clubId = requireClubId(actor);
    this.assertPeriod(input.periodFrom, input.periodTo);
    const user = await this.prisma.user.findFirst({
      where: { id: input.userId, clubId },
    });
    if (!user) throw new NotFoundException('Сотрудник не найден');
    const row = await this.prisma.payrollCorporateSale.upsert({
      where: {
        clubId_userId_periodFrom_periodTo: {
          clubId,
          userId: input.userId,
          periodFrom: new Date(`${input.periodFrom}T00:00:00`),
          periodTo: new Date(`${input.periodTo}T00:00:00`),
        },
      },
      create: {
        clubId,
        userId: input.userId,
        periodFrom: new Date(`${input.periodFrom}T00:00:00`),
        periodTo: new Date(`${input.periodTo}T00:00:00`),
        amountMinor: input.amountMinor,
        note: input.note?.trim() || null,
        createdById: actor.sub,
      },
      update: {
        amountMinor: input.amountMinor,
        note: input.note?.trim() || null,
      },
      include: { user: true },
    });
    return {
      id: row.id,
      userId: row.userId,
      userName: `${row.user.lastName} ${row.user.firstName}`.trim(),
      periodFrom: input.periodFrom,
      periodTo: input.periodTo,
      amountMinor: row.amountMinor,
      note: row.note ?? undefined,
    };
  }

  async listCorporateSales(
    clubId: string,
    from: string,
    to: string,
  ): Promise<PayrollCorporateSaleDto[]> {
    const rows = await this.prisma.payrollCorporateSale.findMany({
      where: {
        clubId,
        periodFrom: { gte: new Date(`${from}T00:00:00`) },
        periodTo: { lte: new Date(`${to}T23:59:59`) },
      },
      include: { user: true },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      userName: `${r.user.lastName} ${r.user.firstName}`.trim(),
      periodFrom: r.periodFrom.toISOString().slice(0, 10),
      periodTo: r.periodTo.toISOString().slice(0, 10),
      amountMinor: r.amountMinor,
      note: r.note ?? undefined,
    }));
  }

  async setEmploymentKind(
    actor: JwtPayload,
    userId: string,
    employmentKind: StaffEmploymentKind,
  ) {
    const clubId = requireClubId(actor);
    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
    });
    if (!user) throw new NotFoundException('Сотрудник не найден');
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        employmentKind:
          employmentKind === 'EXTERNAL'
            ? PrismaEmploymentKind.EXTERNAL
            : PrismaEmploymentKind.STAFF,
      },
    });
    return { userId, employmentKind };
  }

  async setMotivationExclusion(
    actor: JwtPayload,
    userId: string,
    excludeFromPayrollMotivation: boolean,
  ) {
    const clubId = requireClubId(actor);
    const user = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      include: { roles: true },
    });
    if (!user) throw new NotFoundException('Сотрудник не найден');
    if (excludeFromPayrollMotivation) {
      const isManager = user.roles.some((r) => r.role === Role.MANAGER);
      const isClubTrainer = Boolean(user.trainerClub);
      if (!isManager && !isClubTrainer) {
        throw new BadRequestException(
          'Без мотивации только для управляющего или тренера клуба',
        );
      }
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { excludeFromPayrollMotivation },
    });
    return { userId, excludeFromPayrollMotivation };
  }

  async setSpaPartnerSource(
    actor: JwtPayload,
    bookingId: string,
    partnerSource: string | null,
  ) {
    const clubId = requireClubId(actor);
    const booking = await this.prisma.spaBooking.findFirst({
      where: { id: bookingId, clubId },
    });
    if (!booking) throw new NotFoundException('Запись SPA не найдена');
    const normalized =
      partnerSource?.trim().toUpperCase() === 'ALLSPORTS'
        ? 'ALLSPORTS'
        : partnerSource?.trim()
          ? partnerSource.trim().toUpperCase()
          : null;
    await this.prisma.spaBooking.update({
      where: { id: bookingId },
      data: { partnerSource: normalized },
    });
    return { id: bookingId, partnerSource: normalized };
  }
}
