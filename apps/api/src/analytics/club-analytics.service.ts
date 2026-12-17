import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  FitgoAnalyticsHttpProvider,
  type FitgoInstallmentSale,
} from '@fitgo/1c-adapter';
import type {
  AnalyticInsight,
  AnalyticsCompareMode,
  ClubAnalyticsMoney,
  ClubAnalyticsNewClientsCohort,
  ClubAnalyticsReport,
  ClubWorkingHours,
} from '@fitgo/shared-types';
import {
  DEFAULT_CLUB_WORKING_HOURS,
  DAY_OF_WEEK_KEYS,
  inferPaymentFromBasis,
  isAllsportsPartnerProductName,
  isComplimentarySessionTitle,
  isMultiVisitPackSale,
  isPtAllSportsSession,
  isReformerHallSession,
  isReformerPersonalTitle,
  isSpaLikeSessionTitle,
} from '@fitgo/shared-types';
import {
  OnexClassKind,
  OnexClassStatus,
  PersonalBookingStatus,
} from '@prisma/client';
import { loadPayrollSegmentSets } from '../admin-sales/admin-sales-segments';
import {
  isCollectibleClientDebt,
  isStaffDebtorName,
} from '../admin-sales/club-revenue-debt';
import { ClubRevenueService } from '../admin-sales/club-revenue.service';
import { isExcludedFromPtBookingControl } from '../admin-sales/trainer-pt-sales-from-revenue';
import type { JwtPayload } from '../auth/jwt.strategy';
import { requireClubId } from '../auth/require-club-id';
import { BookingControlService } from '../booking-control/booking-control.service';
import { PrismaService } from '../prisma/prisma.service';
import { PayrollService } from '../payroll/payroll.service';
import {
  appliedFilters,
  filtersCacheKey,
  parseAnalyticsFilters,
  type AnalyticsMoneyFilters,
} from './analytics-filters';
import {
  ANALYTICS_SEG_LABEL,
  ANALYTICS_SEG_PREFER,
  aggregateAnalyticsMoney,
  classifyAnalyticsSegment,
} from './analytics-money';
import { buildCapacityResolver } from './capacity-resolve';
import { classifySpaPaymentBucket } from './staff-analytics.helpers';
import {
  assertPeriod,
  deltaPct,
  metric,
  minskParts,
  rangeBounds,
  resolveCompareRange,
  weekBuckets,
} from './analytics-period';
import {
  buildNewClientsCohort,
  conversionPct,
  isCohortQualifyingSale,
  type CohortRegistration,
  type CohortSale,
  type CohortVisit,
} from './new-clients-cohort';

const INSTALLMENTS_CACHE_TTL_MS = 15 * 60 * 1000;
const REPORT_CACHE_TTL_MS = 3 * 60 * 1000;

@Injectable()
export class ClubAnalyticsService {
  private readonly logger = new Logger(ClubAnalyticsService.name);

  /** clubId → cached installments snapshot (15 min, single-flight). */
  private readonly installmentsCache = new Map<
    string,
    {
      at: number;
      value: Promise<ClubAnalyticsMoney['installments']>;
    }
  >();

  /** clubId|period|flags → report (2–5 min). */
  private readonly reportCache = new Map<
    string,
    { at: number; value: Promise<ClubAnalyticsReport> }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly revenue: ClubRevenueService,
    private readonly payroll: PayrollService,
    private readonly config: ConfigService,
    private readonly bookingControl: BookingControlService,
  ) {}

  async getClubReport(
    user: JwtPayload,
    params: {
      from: string;
      to: string;
      compare?: AnalyticsCompareMode;
      cmpFrom?: string;
      cmpTo?: string;
      includePay?: boolean;
      segment?: string;
      employee?: string;
      performer?: string;
      product?: string;
      payment?: string;
      q?: string;
    },
  ): Promise<ClubAnalyticsReport> {
    const clubId = requireClubId(user);
    assertPeriod(params.from, params.to);
    const compareMode: AnalyticsCompareMode = params.compare ?? 'prev';
    const { compareFrom, compareTo } = resolveCompareRange(
      params.from,
      params.to,
      compareMode,
      params.cmpFrom,
      params.cmpTo,
    );
    const filters = parseAnalyticsFilters(params);
    const cacheKey = [
      clubId,
      params.from,
      params.to,
      compareFrom,
      compareTo,
      compareMode,
      params.includePay ? 'pay' : 'nopay',
      filtersCacheKey(filters),
    ].join('|');
    const cached = this.reportCache.get(cacheKey);
    if (cached && Date.now() - cached.at < REPORT_CACHE_TTL_MS) {
      return cached.value;
    }
    // Single-flight: cache the in-flight promise, but drop it immediately on
    // failure so a pool timeout / 1C blip does not stick as 500 for the TTL.
    const value = this.buildClubReport(clubId, {
      ...params,
      compareMode,
      compareFrom,
      compareTo,
      filters,
    })
      .then((report) => {
        setTimeout(() => {
          const cur = this.reportCache.get(cacheKey);
          if (cur?.value === value) this.reportCache.delete(cacheKey);
        }, REPORT_CACHE_TTL_MS);
        return report;
      })
      .catch((err) => {
        const cur = this.reportCache.get(cacheKey);
        if (cur?.value === value) this.reportCache.delete(cacheKey);
        this.logger.error(
          `getClubReport failed ${cacheKey}: ${err instanceof Error ? err.message : err}`,
        );
        throw err;
      });
    this.reportCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }

  private async buildClubReport(
    clubId: string,
    params: {
      from: string;
      to: string;
      compareMode: AnalyticsCompareMode;
      compareFrom: string;
      compareTo: string;
      includePay?: boolean;
      filters?: AnalyticsMoneyFilters;
    },
  ): Promise<ClubAnalyticsReport> {
    const { compareFrom, compareTo, compareMode } = params;
    const filters = params.filters ?? {};

    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { currency: true, externalId: true, workingHours: true },
    });

    const workingHours =
      (club?.workingHours as ClubWorkingHours | null) ??
      DEFAULT_CLUB_WORKING_HOURS;

    // Wave 1: DB aggregates (no booking-control fan-out).
    const [
      moneyCur,
      moneyCmp,
      membersCur,
      membersCmp,
      visitsCur,
      visitsCmp,
      dataSince,
      visitCoverage,
      fot,
      installments,
      debtSnap,
      cohortCur,
      cohortCmp,
    ] = await Promise.all([
      this.moneyBlock(clubId, params.from, params.to, filters),
      this.moneyBlock(clubId, compareFrom, compareTo, filters),
      this.membersBlock(clubId, params.from, params.to),
      this.membersBlock(clubId, compareFrom, compareTo),
      this.visitsBlock(clubId, params.from, params.to, workingHours),
      this.visitsBlock(clubId, compareFrom, compareTo, workingHours),
      this.earliestSaleDate(clubId),
      this.visitCoverageBounds(clubId),
      params.includePay
        ? this.fotBlock(clubId, params.from, params.to, compareFrom, compareTo)
        : Promise.resolve(null),
      this.installmentsSnapshot(clubId),
      this.debtSnapshot(clubId),
      this.newClientsCohortBlock(clubId, params.from, params.to, {
        includeAllsportsChannel: true,
      }),
      this.newClientsCohortBlock(clubId, compareFrom, compareTo),
    ]);

    // Wave 2: services DB block + booking-control rankings (PT KPI aligned to
    // ranking session rows). Sequential to spare the Prisma pool.
    const [servicesCur, servicesCmp] = await Promise.all([
      this.servicesBlock(clubId, params.from, params.to),
      this.servicesBlock(clubId, compareFrom, compareTo),
    ]);
    // Rankings + PT KPI: same universe as Персонал ПТ (занятия + разовые SALE).
    const {
      trainerRankings,
      trainerRankingsPt,
      trainerRankingsGroup,
      ptClubTotals,
    } = await this.trainerRankings(clubId, params.from, params.to);
    // Prefer club-wide totals from the same pass as the rating table.
    servicesCur.pt.completed = ptClubTotals.completed;
    servicesCur.pt.giftSharePct = ptClubTotals.giftSharePct;

    const moneyCompareOk =
      !dataSince || dataSince <= compareFrom;
    const visitsCompareOk =
      !visitCoverage.since ||
      (visitCoverage.since <= compareFrom &&
        (!visitCoverage.until || visitCoverage.until >= compareTo));
    const compareCovered = moneyCompareOk && visitsCompareOk;
    const compareHint = !moneyCompareOk
      ? `Сравнение выручки н/д — в кэше с ${dataSince}`
      : !visitsCompareOk
        ? `Сравнение визитов н/д — проходы в кэше с ${visitCoverage.since ?? '—'}`
        : undefined;

    const cmpSegMap = new Map(
      moneyCmp.bySegment.map((s) => [s.key, s.amountMinor]),
    );
    const bySegment = moneyCur.bySegment.map((s) => {
      const compareAmountMinor = moneyCompareOk
        ? (cmpSegMap.get(s.key) ?? 0)
        : null;
      return {
        ...s,
        compareAmountMinor,
        deltaPct: moneyCompareOk
          ? deltaPct(s.amountMinor, compareAmountMinor)
          : null,
      };
    });

    const money: ClubAnalyticsMoney = {
      revenue: metric(moneyCur.revenueMinor, moneyCmp.revenueMinor, {
        unit: 'money' as const,
        trend: moneyCur.revenueTrend,
        unavailable: false,
        skipCompare: !moneyCompareOk,
        hint: !moneyCompareOk
          ? `В кэше выручки с ${dataSince}`
          : moneyCur.segmentGapMinor !== 0
            ? `Сегменты: расхождение ${Math.round(moneyCur.segmentGapMinor / 100)} BYN`
            : undefined,
      }),
      byPayment: moneyCur.byPayment,
      bySegment,
      segmentSumMinor: moneyCur.segmentSumMinor,
      segmentGapMinor: moneyCur.segmentGapMinor,
      avgCheck: metric(moneyCur.avgCheckMinor, moneyCmp.avgCheckMinor, {
        unit: 'money' as const,
        skipCompare: !moneyCompareOk,
      }),
      refunds: metric(moneyCur.refundsMinor, moneyCmp.refundsMinor, {
        unit: 'money' as const,
        skipCompare: !moneyCompareOk,
      }),
      debtOutstanding: metric(debtSnap.totalMinor, null, {
        unit: 'money' as const,
        skipCompare: true,
        hint: 'Открытый долг по неоплаченным продажам (на сегодня)',
      }),
      debtBreakdown: {
        clientsMinor: debtSnap.clientsMinor,
        staffMinor: debtSnap.staffMinor,
        clientsBySegment: debtSnap.clientsBySegment,
        staffBySegment: debtSnap.staffBySegment,
      },
      installments,
    };

    const stockHint = 'Нет сводки абонементов — опубликуйте scope=members';
    const stockCompareOk =
      membersCur.stockAvailable &&
      membersCmp.stockAvailable &&
      membersCur.stockExactAsOf &&
      membersCmp.stockExactAsOf;
    const stockCompareHint =
      membersCur.stockAvailable && !stockCompareOk
        ? 'Сравнение н/д — нет сводки абонементов на дату конца периода'
        : undefined;
    const members = {
      active: metric(membersCur.active, membersCmp.active, {
        unit: 'count',
        unavailable: !membersCur.stockAvailable,
        skipCompare: !stockCompareOk,
        hint: !membersCur.stockAvailable
          ? stockHint
          : stockCompareHint,
      }),
      newClients: metric(membersCur.newClients, membersCmp.newClients, {
        unit: 'count',
        hint: dataSince
          ? `Первый оплаченный абонемент (или после паузы >400 дн.). История с ${dataSince}`
          : 'Первый оплаченный абонемент — нет кэша продаж',
      }),
      renewals: metric(membersCur.renewals, membersCmp.renewals, {
        unit: 'count',
      }),
      renewalRate: metric(membersCur.renewalRatePct, membersCmp.renewalRatePct, {
        unit: 'percent',
        unavailable: !membersCur.renewalRateAvailable,
        hint: !membersCur.renewalRateAvailable
          ? 'Нет закончившихся абонементов за период'
          : undefined,
      }),
      churn: metric(membersCur.churn, membersCmp.churn, {
        unit: 'count',
        unavailable: !membersCur.churnAvailable,
        skipCompare: !stockCompareOk,
        hint: !membersCur.churnAvailable
          ? stockHint
          : stockCompareHint,
      }),
      frozen: metric(membersCur.frozen, membersCmp.frozen, {
        unit: 'count',
        unavailable: !membersCur.stockAvailable,
        skipCompare: !stockCompareOk,
        hint: !membersCur.stockAvailable
          ? stockHint
          : stockCompareHint,
      }),
      expiring7: metric(membersCur.expiring7, membersCmp.expiring7, {
        unit: 'count',
        unavailable: !membersCur.stockAvailable,
        skipCompare: !stockCompareOk,
        hint: !membersCur.stockAvailable
          ? stockHint
          : stockCompareHint,
      }),
      expiring30: metric(membersCur.expiring30, membersCmp.expiring30, {
        unit: 'count',
        unavailable: !membersCur.stockAvailable,
        skipCompare: !stockCompareOk,
        hint: !membersCur.stockAvailable
          ? stockHint
          : stockCompareHint,
      }),
    };

    const visits = {
      total: metric(visitsCur.total, visitsCmp.total, {
        unit: 'count',
        trend: visitsCur.trend,
        skipCompare: !visitsCompareOk,
        hint: 'Проходы в зал (ClubHallVisit)',
      }),
      uniqueClients: metric(visitsCur.unique, visitsCmp.unique, {
        unit: 'count',
        skipCompare: !visitsCompareOk,
      }),
      avgPerActiveMembership: metric(
        visitsCur.avgPerActive,
        visitsCmp.avgPerActive,
        {
          unit: 'count',
          unavailable: !visitsCur.avgPerActiveAvailable,
          hint: !visitsCur.avgPerActiveAvailable
            ? 'Нет числа активных абонементов'
            : undefined,
        },
      ),
      sleeping: metric(visitsCur.sleeping, visitsCmp.sleeping, {
        unit: 'count',
        unavailable: !visitsCur.sleepingAvailable,
        hint: !visitsCur.sleepingAvailable
          ? 'Нет снимков активных абонементов'
          : undefined,
      }),
      heatmap: visitsCur.heatmap,
      heatmapHours: visitsCur.heatmapHours,
      heatmapDays: visitsCur.heatmapDays,
    };

    const services = {
      group: {
        sessions: metric(
          servicesCur.group.sessions,
          servicesCmp.group.sessions,
          { unit: 'count' },
        ),
        avgFillPct: metric(
          servicesCur.group.avgFillPct,
          servicesCmp.group.avgFillPct,
          {
            unit: 'percent',
            unavailable: servicesCur.group.fillUnavailable,
            hint: servicesCur.group.fillUnavailable
              ? 'н/д — нет вместимости занятий'
              : undefined,
          },
        ),
        topDirections: servicesCur.group.topDirections,
        bottomDirections: servicesCur.group.bottomDirections,
      },
      pt: {
        completed: metric(
          servicesCur.pt.completed,
          servicesCmp.pt.completed,
          { unit: 'count' },
        ),
        giftSharePct: metric(
          servicesCur.pt.giftSharePct,
          servicesCmp.pt.giftSharePct,
          { unit: 'percent' },
        ),
      },
      spa: {
        completed: metric(
          servicesCur.spa.completed,
          servicesCmp.spa.completed,
          { unit: 'count' },
        ),
        quota: servicesCur.spa.quota,
        paid: servicesCur.spa.paid,
        allsports: servicesCur.spa.allsports,
        unknown: servicesCur.spa.unknown,
      },
      groupOps: servicesCur.groupOps,
    };

    const insights = this.buildInsights({
      money,
      members,
      visits,
      services,
    });

    const providerRaw = (
      this.config.get<string>('FITNESS_PROVIDER') ??
      process.env.FITNESS_PROVIDER ??
      ''
    ).trim();
    const analyticsUrl = this.config
      .get<string>('FORMA_ANALYTICS_URL')
      ?.trim();
    const providerLabel = providerRaw
      ? providerRaw
      : analyticsUrl
        ? 'forma'
        : 'не настроен';

    return {
      from: params.from,
      to: params.to,
      compareFrom,
      compareTo,
      compareMode,
      currency: club?.currency ?? 'BYN',
      dataSince,
      appliedFilters: appliedFilters(filters),
      coverage: {
        revenueSince: dataSince,
        visitsSince: visitCoverage.since,
        visitsUntil: visitCoverage.until,
        revenueSyncedAt: visitCoverage.revenueSyncedAt,
        visitsSyncedAt: visitCoverage.visitsSyncedAt,
        membersSource: membersCur.stockSource,
        membersPartial: membersCur.stockSource === 'snapshots',
        compareCovered,
        compareHint,
      },
      money,
      members,
      newClientsCohort: this.assembleNewClientsCohort(cohortCur, cohortCmp),
      visits,
      services,
      fot,
      insights,
      trainerRankings,
      trainerRankingsPt,
      trainerRankingsGroup,
      groupPrograms: servicesCur.groupPrograms,
      integrationHealth: {
        provider: providerLabel,
        clubExternalId: club?.externalId ?? null,
        ok: Boolean(club?.externalId) && Boolean(analyticsUrl || providerRaw === 'forma'),
      },
    };
  }

  private async visitCoverageBounds(clubId: string): Promise<{
    since: string | null;
    until: string | null;
    visitsSyncedAt: string | null;
    revenueSyncedAt: string | null;
  }> {
    const [firstVisit, lastVisit, lastVisitSync, lastRevSync] =
      await Promise.all([
        this.prisma.clubHallVisit.findFirst({
          where: { clubId, isActive: true },
          orderBy: { visitDate: 'asc' },
          select: { visitDate: true },
        }),
        this.prisma.clubHallVisit.findFirst({
          where: { clubId, isActive: true },
          orderBy: { visitDate: 'desc' },
          select: { visitDate: true, syncedAt: true },
        }),
        this.prisma.clubHallVisit.findFirst({
          where: { clubId, isActive: true },
          orderBy: { syncedAt: 'desc' },
          select: { syncedAt: true },
        }),
        this.prisma.clubRevenueEntry.findFirst({
          where: { clubId, isActive: true },
          orderBy: { syncedAt: 'desc' },
          select: { syncedAt: true },
        }),
      ]);
    return {
      since: firstVisit?.visitDate ?? null,
      until: lastVisit?.visitDate ?? null,
      visitsSyncedAt: lastVisitSync?.syncedAt?.toISOString() ?? null,
      revenueSyncedAt: lastRevSync?.syncedAt?.toISOString() ?? null,
    };
  }

  private async earliestSaleDate(clubId: string): Promise<string | null> {
    const [sale, rev] = await Promise.all([
      this.prisma.saleTransaction.findFirst({
        where: { clubId, isActive: true },
        orderBy: { soldAt: 'asc' },
        select: { soldAt: true },
      }),
      this.prisma.clubRevenueEntry.findFirst({
        where: { clubId, isActive: true },
        orderBy: { occurredAt: 'asc' },
        select: { occurredAt: true },
      }),
    ]);
    const dates = [sale?.soldAt, rev?.occurredAt]
      .filter((d): d is Date => Boolean(d))
      .map((d) => d.toISOString().slice(0, 10));
    if (!dates.length) return null;
    return dates.sort()[0] ?? null;
  }

  private analyticsProvider(): FitgoAnalyticsHttpProvider | null {
    const baseUrl = this.config.get<string>('FORMA_ANALYTICS_URL')?.trim();
    const apiKey = this.config.get<string>('FORMA_API_KEY')?.trim() ?? '';
    const basicAuth =
      this.config.get<string>('FORMA_BASIC_AUTH')?.trim() ?? '';
    if (!baseUrl || !apiKey) return null;
    return new FitgoAnalyticsHttpProvider({ baseUrl, apiKey, basicAuth });
  }

  /**
   * Snapshot of open installment schedules from 1C (Minsk calendar).
   * Cached 15 min per club with single-flight; failures return null.
   */
  private async installmentsSnapshot(
    clubId: string,
  ): Promise<ClubAnalyticsMoney['installments']> {
    const cached = this.installmentsCache.get(clubId);
    if (cached && Date.now() - cached.at < INSTALLMENTS_CACHE_TTL_MS) {
      return cached.value;
    }
    const value = this.fetchInstallmentsSnapshot().finally(() => {
      setTimeout(() => {
        const cur = this.installmentsCache.get(clubId);
        if (cur?.value === value) this.installmentsCache.delete(clubId);
      }, INSTALLMENTS_CACHE_TTL_MS);
    });
    this.installmentsCache.set(clubId, { at: Date.now(), value });
    return value;
  }

  /** Warm cache during club sync so analytics UI hits 1C less often. */
  warmInstallmentsCache(clubId: string): void {
    void this.installmentsSnapshot(clubId).catch((err) => {
      this.logger.warn(
        `warmInstallmentsCache ${clubId}: ${err instanceof Error ? err.message : err}`,
      );
    });
  }

  private async fetchInstallmentsSnapshot(): Promise<
    ClubAnalyticsMoney['installments']
  > {
    const provider = this.analyticsProvider();
    if (!provider?.getInstallments) return null;
    try {
      const rows = await provider.getInstallments();
      if (rows == null) {
        this.logger.warn(
          'Installments snapshot unavailable (1C scope=installments / ПолучитьРассрочки)',
        );
        return null;
      }
      return aggregateInstallments(rows);
    } catch (err) {
      this.logger.warn(
        `Installments snapshot failed: ${err instanceof Error ? err.message : err}`,
      );
      return null;
    }
  }

  /** Open collectible unpaid sales — snapshot (not period-bound). */
  private async debtSnapshot(clubId: string) {
    const payrollSegs = await loadPayrollSegmentSets(this.config);
    const rows = await this.prisma.clubRevenueEntry.findMany({
      where: { clubId, isActive: true, operationType: 'unpaid' },
      select: {
        externalId: true,
        productName: true,
        productExternalId: true,
        saleType: true,
        clientName: true,
        saleAmount: true,
        amount: true,
      },
    });
    const emptySeg = (): Record<string, number> => {
      const o: Record<string, number> = {};
      for (const k of ANALYTICS_SEG_PREFER) o[k] = 0;
      o.unclassified = 0;
      return o;
    };
    const clientsSeg = emptySeg();
    const staffSeg = emptySeg();
    let clientsMinor = 0;
    let staffMinor = 0;
    for (const r of rows) {
      if (!isCollectibleClientDebt(r)) continue;
      const minor = Math.round((Number(r.saleAmount || r.amount) || 0) * 100);
      if (minor <= 0) continue;
      const seg = classifyAnalyticsSegment(
        r.saleType,
        r.productName,
        r.productExternalId,
        payrollSegs,
      );
      const key =
        seg === 'corporate' || seg === 'other' ? 'unclassified' : seg;
      if (isStaffDebtorName(r.clientName)) {
        staffMinor += minor;
        staffSeg[key] = (staffSeg[key] ?? 0) + minor;
      } else {
        clientsMinor += minor;
        clientsSeg[key] = (clientsSeg[key] ?? 0) + minor;
      }
    }
    const toList = (
      map: Record<string, number>,
    ): Array<{ key: string; label: string; amountMinor: number }> => {
      const list: Array<{ key: string; label: string; amountMinor: number }> =
        ANALYTICS_SEG_PREFER.map((key) => ({
          key,
          label: ANALYTICS_SEG_LABEL[key] ?? key,
          amountMinor: map[key] ?? 0,
        }));
      const unc = map.unclassified ?? 0;
      if (unc > 0) {
        list.push({
          key: 'unclassified',
          label: ANALYTICS_SEG_LABEL.unclassified,
          amountMinor: unc,
        });
      }
      return list;
    };
    return {
      clientsMinor,
      staffMinor,
      totalMinor: clientsMinor + staffMinor,
      clientsBySegment: toList(clientsSeg),
      staffBySegment: toList(staffSeg),
    };
  }

  /** Public money aggregate for finance analytics (same rules as club tab). */
  async moneyAgg(
    clubId: string,
    from: string,
    to: string,
    filters: AnalyticsMoneyFilters = {},
  ) {
    return this.moneyBlock(clubId, from, to, filters);
  }

  /** Open client+staff debt snapshot (same as club analytics). */
  async openDebtMinor(clubId: string): Promise<number> {
    const snap = await this.debtSnapshot(clubId);
    return snap.totalMinor;
  }

  private async moneyBlock(
    clubId: string,
    from: string,
    to: string,
    filters: AnalyticsMoneyFilters = {},
  ) {
    const { start, end } = rangeBounds(from, to);
    const [receipts, manuals, payrollSegs, payrollCorpo] = await Promise.all([
      this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          OR: [
            {
              operationType: { in: ['payment', 'refund'] },
              paidAt: { gte: start, lte: end },
            },
            {
              operationType: {
                in: ['personal_deposit', 'personal_credit', 'personal_burn'],
              },
              occurredAt: { gte: start, lte: end },
            },
            {
              operationType: 'sale',
              paidAt: { gte: start, lte: end },
              paidAmount: { gt: 0 },
            },
          ],
        },
        select: {
          externalId: true,
          documentId: true,
          operationType: true,
          occurredAt: true,
          paidAt: true,
          amount: true,
          cash: true,
          card: true,
          cashless: true,
          personalAccount: true,
          refundAmount: true,
          paidAmount: true,
          saleType: true,
          productName: true,
          productExternalId: true,
          clientName: true,
          clientExternalId: true,
          employeeExternalId: true,
          employeeName: true,
          performerExternalId: true,
          performerName: true,
        },
      }),
      this.prisma.clubRevenueManualEntry.findMany({
        where: {
          clubId,
          kind: 'other',
          entryDate: { gte: start, lte: end },
        },
        select: { kind: true, amountMinor: true, entryDate: true },
      }),
      loadPayrollSegmentSets(this.config),
      // Period fully inside [from, to] — same rule as payroll listCorporateSales.
      this.prisma.payrollCorporateSale.findMany({
        where: {
          clubId,
          periodFrom: { gte: new Date(`${from}T00:00:00`) },
          periodTo: { lte: new Date(`${to}T23:59:59`) },
        },
        select: { amountMinor: true },
      }),
    ]);

    const payrollCorporateMinor = payrollCorpo.reduce(
      (s, r) => s + (r.amountMinor || 0),
      0,
    );

    return aggregateAnalyticsMoney({
      from,
      to,
      receipts,
      manuals,
      payrollCorporateMinor,
      payrollSegs,
      filters,
    });
  }

  /**
   * Stock counters: ClubMembersSummary when present and non-empty;
   * otherwise ClubMembershipSnapshot (ACTIVE/FROZEN as in СтатусЧленстваJSON).
   * Zero-all summary rows (failed/unpublished scope=members) do not block fallback.
   * `exactAsOf` is true only when the summary row is for `to` itself — required
   * for period comparison (stale lte-to snapshots must not inflate deltas).
   */
  private async resolveMembersStock(clubId: string, from: string, to: string) {
    const exactSummary = await this.prisma.clubMembersSummary.findUnique({
      where: { clubId_asOfDate: { clubId, asOfDate: to } },
    });
    let summary = exactSummary;
    let exactAsOf = !!exactSummary;
    if (!summary) {
      summary = await this.prisma.clubMembersSummary.findFirst({
        where: { clubId, asOfDate: { lte: to } },
        orderBy: { asOfDate: 'desc' },
      });
      exactAsOf = false;
    }

    const summaryEmpty =
      !!summary &&
      summary.active === 0 &&
      summary.frozen === 0 &&
      summary.expiring7 === 0 &&
      summary.expiring30 === 0 &&
      summary.endedInPeriod === 0;

    if (summary && !summaryEmpty) {
      const ids = Array.isArray(summary.endedClientIds)
        ? (summary.endedClientIds as string[])
        : [];
      return {
        available: true as const,
        exactAsOf,
        active: summary.active,
        frozen: summary.frozen,
        expiring7: summary.expiring7,
        expiring30: summary.expiring30,
        expiredInPeriod: summary.endedInPeriod,
        expiredClients: new Set(ids.filter(Boolean)),
        source: 'summary' as const,
      };
    }

    const snapshots = await this.prisma.clubMembershipSnapshot.findMany({
      where: { clubId },
      select: {
        clientExternalId: true,
        status: true,
        endDate: true,
      },
    });
    if (!snapshots.length) {
      return {
        available: false as const,
        exactAsOf: false,
        active: 0,
        frozen: 0,
        expiring7: 0,
        expiring30: 0,
        expiredInPeriod: 0,
        expiredClients: new Set<string>(),
        source: 'none' as const,
      };
    }

    let active = 0;
    let frozen = 0;
    let expiring7 = 0;
    let expiring30 = 0;
    let expiredInPeriod = 0;
    const expiredClients = new Set<string>();
    for (const s of snapshots) {
      const st = (s.status ?? '').toUpperCase();
      const isFrozen = st.includes('FREEZ') || st.includes('ЗАМОРОЗ');
      const isExpired =
        st.includes('EXPIRED') ||
        st.includes('ИСТЕК') ||
        st.includes('ЗАКРЫТ') ||
        st.includes('ПРОСРОЧ') ||
        st.includes('АРХИВ') ||
        st.includes('НЕДЕЙСТВ');
      const isActive =
        !isFrozen &&
        !isExpired &&
        (st === 'ACTIVE' ||
          st.includes('ACTIVE') ||
          st.includes('АКТИВ') ||
          st.includes('ДЕЙСТВ'));
      if (isFrozen) frozen++;
      else if (isActive) {
        active++;
        if (s.endDate) {
          const end = s.endDate.slice(0, 10);
          if (end >= to && end <= addDaysLocal(to, 7)) expiring7++;
          if (end >= to && end <= addDaysLocal(to, 30)) expiring30++;
        }
      }
      if (s.endDate) {
        const end = s.endDate.slice(0, 10);
        if (end >= from && end <= to) {
          expiredInPeriod++;
          expiredClients.add(s.clientExternalId);
        }
      }
    }
    return {
      available: true as const,
      // Snapshots are a live catalog as of "now", not a dated summary for `to`.
      exactAsOf: false,
      active,
      frozen,
      expiring7,
      expiring30,
      expiredInPeriod,
      expiredClients,
      source: 'snapshots' as const,
    };
  }

  private assembleNewClientsCohort(
    cur: Awaited<ReturnType<ClubAnalyticsService['newClientsCohortBlock']>>,
    cmp: Awaited<ReturnType<ClubAnalyticsService['newClientsCohortBlock']>>,
  ): ClubAnalyticsNewClientsCohort {
    const emptyMetric = (unit: 'count' | 'percent') =>
      metric(0, null, { unit, unavailable: true });

    if (!cur.available) {
      return {
        available: false,
        unavailableHint:
          cur.unavailableHint ??
          'Нет выгрузки регистраций — опубликуйте GET /v1/clients/registered',
        registered: emptyMetric('count'),
        purchaseConversionPct: emptyMetric('percent'),
        membershipConversionPct: emptyMetric('percent'),
        retained30Pct: emptyMetric('percent'),
        retained90Pct: emptyMetric('percent'),
        medianDaysToVisit: emptyMetric('count'),
        medianDaysToPurchase: emptyMetric('count'),
        immature30: 0,
        immature90: 0,
        matured30: 0,
        matured90: 0,
        withoutUnit: 0,
        funnel: {
          registered: 0,
          visited: 0,
          purchasedAny: 0,
          purchasedMembership: 0,
          purchasedAllsports: 0,
          returned30: 0,
          retained30: 0,
          retained90: 0,
        },
        daysToPurchaseBuckets: [],
        firstPurchaseBySegment: [],
        bySource: [],
        byAuthor: [],
        allsportsChannel: {
          totalClients: 0,
          newClients: 0,
          withHallVisit: 0,
        },
        callbackList: [],
        callbackTotal: 0,
        callbackReasonCounts: { noVisit: 0, noPurchase: 0, both: 0 },
      };
    }

    const curPurchasePct = conversionPct(
      cur.cohort.purchasedAnyMatured30,
      cur.cohort.matured30,
    );
    const cmpPurchasePct = cmp.available
      ? conversionPct(
          cmp.cohort.purchasedAnyMatured30,
          cmp.cohort.matured30,
        )
      : null;
    const curMemPct = conversionPct(
      cur.cohort.purchasedMembershipMatured30,
      cur.cohort.matured30,
    );
    const cmpMemPct = cmp.available
      ? conversionPct(
          cmp.cohort.purchasedMembershipMatured30,
          cmp.cohort.matured30,
        )
      : null;
    const curRet30 = conversionPct(
      cur.cohort.retained30,
      cur.cohort.matured30,
    );
    const cmpRet30 = cmp.available
      ? conversionPct(cmp.cohort.retained30, cmp.cohort.matured30)
      : null;
    const curRet90 = conversionPct(
      cur.cohort.retained90,
      cur.cohort.matured90,
    );
    const cmpRet90 = cmp.available
      ? conversionPct(cmp.cohort.retained90, cmp.cohort.matured90)
      : null;

    const matureHint =
      cur.cohort.immature30 > 0
        ? `Среди созревших (≥30 дн.). Ещё рано: ${cur.cohort.immature30}`
        : 'Среди созревших (≥30 дн. с регистрации)';

    const withoutHint =
      cur.cohort.withoutUnit > 0
        ? `Без структурной единицы в карточке: ${cur.cohort.withoutUnit}`
        : undefined;

    return {
      available: true,
      unavailableHint: null,
      registered: metric(
        cur.cohort.registered,
        cmp.available ? cmp.cohort.registered : null,
        {
          unit: 'count',
          hint: [
            'По дате регистрации в 1С (карточка контрагента)',
            withoutHint,
          ]
            .filter(Boolean)
            .join('. '),
        },
      ),
      purchaseConversionPct: metric(curPurchasePct ?? 0, cmpPurchasePct, {
        unit: 'percent',
        unavailable: cur.cohort.matured30 === 0,
        hint: matureHint,
      }),
      membershipConversionPct: metric(curMemPct ?? 0, cmpMemPct, {
        unit: 'percent',
        unavailable: cur.cohort.matured30 === 0,
        hint: matureHint,
      }),
      retained30Pct: metric(curRet30 ?? 0, cmpRet30, {
        unit: 'percent',
        unavailable: cur.cohort.matured30 === 0,
        hint: 'Визит за 30 дн. до среза или активный абонемент сейчас',
      }),
      retained90Pct: metric(curRet90 ?? 0, cmpRet90, {
        unit: 'percent',
        unavailable: cur.cohort.matured90 === 0,
        hint:
          cur.cohort.immature90 > 0
            ? `Среди созревших ≥90 дн. Ещё рано: ${cur.cohort.immature90}`
            : 'Визит за 30 дн. до 90-го дня или активный абонемент сейчас',
      }),
      medianDaysToVisit: metric(
        cur.cohort.medianDaysToVisit ?? 0,
        cmp.available ? cmp.cohort.medianDaysToVisit : null,
        {
          unit: 'count',
          unavailable: cur.cohort.medianDaysToVisit == null,
          hint: 'Медиана дней от регистрации до первого прохода',
        },
      ),
      medianDaysToPurchase: metric(
        cur.cohort.medianDaysToPurchase ?? 0,
        cmp.available ? cmp.cohort.medianDaysToPurchase : null,
        {
          unit: 'count',
          unavailable: cur.cohort.medianDaysToPurchase == null,
          hint: 'Медиана дней от регистрации до первой оплаты',
        },
      ),
      immature30: cur.cohort.immature30,
      immature90: cur.cohort.immature90,
      matured30: cur.cohort.matured30,
      matured90: cur.cohort.matured90,
      withoutUnit: cur.cohort.withoutUnit,
      funnel: {
        registered: cur.cohort.registered,
        visited: cur.cohort.visited,
        purchasedAny: cur.cohort.purchasedAny,
        purchasedMembership: cur.cohort.purchasedMembership,
        purchasedAllsports: cur.cohort.purchasedAllsports,
        returned30: cur.cohort.returned30,
        retained30: cur.cohort.retained30,
        retained90: cur.cohort.retained90,
      },
      daysToPurchaseBuckets: cur.cohort.daysToPurchaseBuckets,
      firstPurchaseBySegment: cur.cohort.firstPurchaseBySegment,
      bySource: cur.cohort.bySource,
      byAuthor: cur.cohort.byAuthor,
      allsportsChannel: cur.allsportsChannel ?? {
        totalClients: 0,
        newClients: 0,
        withHallVisit: 0,
      },
      callbackList: cur.cohort.callbackList,
      callbackTotal: cur.cohort.callbackTotal,
      callbackReasonCounts: cur.cohort.callbackReasonCounts,
    };
  }

  private async newClientsCohortBlock(
    clubId: string,
    from: string,
    to: string,
    opts?: { includeAllsportsChannel?: boolean },
  ) {
    const includeAllsportsChannel = opts?.includeAllsportsChannel === true;
    const emptyChannel = {
      totalClients: 0,
      newClients: 0,
      withHallVisit: 0,
    };
    const { start, end } = rangeBounds(from, to);
    // Observe behavior until today (Minsk), not period end — purchase after
    // `to` still counts for a cohort registered inside the period.
    const todayKey = minskParts();
    const todayIso = `${todayKey.year}-${String(todayKey.month).padStart(2, '0')}-${String(todayKey.day).padStart(2, '0')}`;
    const asOf = new Date(`${todayIso}T23:59:59.999+03:00`);
    const observeEnd = asOf > end ? asOf : end;

    const regCount = await this.prisma.clubClientRegistration.count({
      where: { clubId },
    });
    if (regCount === 0) {
      return {
        available: false as const,
        unavailableHint:
          'Нет выгрузки регистраций — опубликуйте GET /v1/clients/registered и обновите из 1С',
        allsportsChannel: emptyChannel,
        cohort: buildNewClientsCohort({
          registrations: [],
          sales: [],
          visits: [],
          asOf,
        }),
      };
    }

    const registrationsRaw = await this.prisma.clubClientRegistration.findMany({
      where: {
        clubId,
        registeredAt: { gte: start, lte: end },
      },
      select: {
        clientExternalId: true,
        registeredAt: true,
        clientName: true,
        phone: true,
        source: true,
        channel: true,
        authorExternalId: true,
        authorName: true,
        clubUnitId: true,
      },
    });

    const registrations: CohortRegistration[] = registrationsRaw.map((r) => ({
      clientExternalId: r.clientExternalId,
      registeredAt: r.registeredAt,
      clientName: r.clientName,
      phone: r.phone,
      source: r.source,
      channel: r.channel,
      authorExternalId: r.authorExternalId,
      authorName: r.authorName,
      clubUnitId: r.clubUnitId,
    }));

    const clientIds = registrations.map((r) => r.clientExternalId);
    if (clientIds.length === 0) {
      return {
        available: true as const,
        unavailableHint: null as string | null,
        allsportsChannel: includeAllsportsChannel
          ? await this.allsportsChannelBlock(clubId, from, to)
          : emptyChannel,
        cohort: buildNewClientsCohort({
          registrations: [],
          sales: [],
          visits: [],
          asOf,
        }),
      };
    }

    const earliestReg = registrations.reduce(
      (min, r) => (r.registeredAt < min ? r.registeredAt : min),
      registrations[0]!.registeredAt,
    );
    const earliestDay = earliestReg.toISOString().slice(0, 10);

    const payrollSegs = await loadPayrollSegmentSets(this.config);
    const [salesRaw, visitsRaw, activeSnaps, allsportsChannel] =
      await Promise.all([
        this.prisma.saleTransaction.findMany({
          where: {
            clubId,
            isActive: true,
            paidAt: { not: null },
            clientExternalId: { in: clientIds },
            soldAt: { gte: earliestReg, lte: observeEnd },
            OR: [{ amount: { gt: 0 } }, { amount: 0 }],
          },
          select: {
            clientExternalId: true,
            soldAt: true,
            amount: true,
            productName: true,
            productExternalId: true,
            saleType: true,
          },
        }),
        this.prisma.clubHallVisit.findMany({
          where: {
            clubId,
            isActive: true,
            clientExternalId: { in: clientIds },
            visitDate: {
              gte: earliestDay,
              lte: todayIso,
            },
          },
          select: {
            clientExternalId: true,
            visitDate: true,
            checkIn: true,
          },
        }),
        this.prisma.clubMembershipSnapshot.findMany({
          where: {
            clubId,
            clientExternalId: { in: clientIds },
            OR: [
              { status: null },
              { status: { not: 'EXPIRED' } },
            ],
          },
          select: { clientExternalId: true, status: true },
        }),
        includeAllsportsChannel
          ? this.allsportsChannelBlock(clubId, from, to)
          : Promise.resolve(emptyChannel),
      ]);

    const sales: CohortSale[] = salesRaw
      .filter((s): s is typeof s & { clientExternalId: string } =>
        Boolean(s.clientExternalId),
      )
      .map((s) => ({
        clientExternalId: s.clientExternalId,
        soldAt: s.soldAt,
        amount: s.amount,
        productName: s.productName,
        segment: classifyAnalyticsSegment(
          s.saleType ?? undefined,
          s.productName,
          s.productExternalId,
          payrollSegs,
        ),
      }))
      .filter(isCohortQualifyingSale);

    const visits: CohortVisit[] = visitsRaw
      .filter((v): v is typeof v & { clientExternalId: string } =>
        Boolean(v.clientExternalId),
      )
      .map((v) => ({
        clientExternalId: v.clientExternalId,
        visitAt:
          v.checkIn && !Number.isNaN(v.checkIn.getTime())
            ? v.checkIn
            : new Date(`${v.visitDate}T12:00:00+03:00`),
      }));

    const activeMemberships = activeSnaps
      .filter((s) => {
        const st = (s.status ?? '').toUpperCase();
        return st !== 'EXPIRED';
      })
      .map((s) => ({ clientExternalId: s.clientExternalId }));

    return {
      available: true as const,
      unavailableHint: null as string | null,
      allsportsChannel,
      cohort: buildNewClientsCohort({
        registrations,
        sales,
        visits,
        asOf,
        activeMemberships,
        callbackLimit: 200,
      }),
    };
  }

  /**
   * Unique clients with a zero Allsports partner sale in [from, to].
   * New = registration date also in the period; hall = turnstile in period.
   */
  private async allsportsChannelBlock(
    clubId: string,
    from: string,
    to: string,
  ): Promise<{
    totalClients: number;
    newClients: number;
    withHallVisit: number;
  }> {
    const { start, end } = rangeBounds(from, to);
    const partnerSales = await this.prisma.saleTransaction.findMany({
      where: {
        clubId,
        isActive: true,
        paidAt: { not: null },
        amount: 0,
        soldAt: { gte: start, lte: end },
        clientExternalId: { not: null },
      },
      select: {
        clientExternalId: true,
        productName: true,
      },
    });
    const clientIds = [
      ...new Set(
        partnerSales
          .filter((s) => isAllsportsPartnerProductName(s.productName))
          .map((s) => s.clientExternalId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (clientIds.length === 0) {
      return { totalClients: 0, newClients: 0, withHallVisit: 0 };
    }

    const [newRegs, hallRows] = await Promise.all([
      this.prisma.clubClientRegistration.findMany({
        where: {
          clubId,
          clientExternalId: { in: clientIds },
          registeredAt: { gte: start, lte: end },
        },
        select: { clientExternalId: true },
      }),
      this.prisma.clubHallVisit.findMany({
        where: {
          clubId,
          isActive: true,
          clientExternalId: { in: clientIds },
          visitDate: { gte: from, lte: to },
        },
        select: { clientExternalId: true },
        distinct: ['clientExternalId'],
      }),
    ]);

    return {
      totalClients: clientIds.length,
      newClients: new Set(newRegs.map((r) => r.clientExternalId)).size,
      withHallVisit: hallRows.filter((h) => h.clientExternalId).length,
    };
  }

  private async membersBlock(clubId: string, from: string, to: string) {
    const stock = await this.resolveMembersStock(clubId, from, to);

    const { start, end } = rangeBounds(from, to);
    const payrollSegs = await loadPayrollSegmentSets(this.config);
    const memSales = await this.membershipSalesViaSegments(
      clubId,
      start,
      end,
      payrollSegs,
    );

    const clientIds = [
      ...new Set(
        memSales
          .map((s) => s.clientExternalId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    // Prior membership sales only (not shop/SPA) so a water bottle does not
    // turn a first membership into a "renewal".
    const priorMemSales =
      clientIds.length === 0
        ? []
        : await this.membershipSalesViaSegments(
            clubId,
            new Date(0),
            new Date(start.getTime() - 1),
            payrollSegs,
            clientIds,
          );
    const lastPrior = new Map<string, Date>();
    for (const p of priorMemSales) {
      if (!p.clientExternalId) continue;
      const prev = lastPrior.get(p.clientExternalId);
      if (!prev || p.soldAt > prev) {
        lastPrior.set(p.clientExternalId, p.soldAt);
      }
    }

    // Unique clients in period: first membership sale decides new vs renewal.
    const firstSaleByClient = new Map<
      string,
      { soldAt: Date }
    >();
    for (const sale of memSales) {
      const cid = sale.clientExternalId;
      if (!cid) continue;
      const prev = firstSaleByClient.get(cid);
      if (!prev || sale.soldAt < prev.soldAt) {
        firstSaleByClient.set(cid, { soldAt: sale.soldAt });
      }
    }

    let newClients = 0;
    let renewals = 0;
    const renewedClients = new Set<string>();
    for (const [cid, sale] of firstSaleByClient) {
      const prior = lastPrior.get(cid);
      if (!prior) {
        newClients++;
      } else {
        const gapDays =
          (sale.soldAt.getTime() - prior.getTime()) / 86400000;
        if (gapDays <= 400) {
          renewals++;
          renewedClients.add(cid);
        } else {
          newClients++;
        }
      }
    }

    // Renewal rate: among memberships that ended in the period, share of
    // clients who also bought a membership in the same period (≤ 100%).
    let renewedExpired = 0;
    for (const cid of stock.expiredClients) {
      if (firstSaleByClient.has(cid)) renewedExpired++;
    }

    let churn = 0;
    for (const cid of stock.expiredClients) {
      if (!firstSaleByClient.has(cid)) churn++;
    }

    const renewalRateAvailable = stock.available && stock.expiredInPeriod > 0;
    const renewalRatePct = renewalRateAvailable
      ? Math.min(
          100,
          Math.round((renewedExpired / stock.expiredInPeriod) * 1000) / 10,
        )
      : 0;

    return {
      active: stock.active,
      frozen: stock.frozen,
      expiring7: stock.expiring7,
      expiring30: stock.expiring30,
      newClients,
      renewals,
      renewalRatePct,
      churn,
      stockAvailable: stock.available,
      stockExactAsOf: stock.exactAsOf,
      stockSource: stock.source,
      renewalRateAvailable,
      churnAvailable: stock.available,
    };
  }

  private async membershipSalesViaSegments(
    clubId: string,
    start: Date,
    end: Date,
    payrollSegs: Awaited<ReturnType<typeof loadPayrollSegmentSets>>,
    clientExternalIds?: string[],
  ) {
    const all = await this.prisma.saleTransaction.findMany({
      where: {
        clubId,
        isActive: true,
        paidAt: { not: null },
        soldAt: { gte: start, lte: end },
        ...(clientExternalIds?.length
          ? { clientExternalId: { in: clientExternalIds } }
          : {}),
      },
      select: {
        clientExternalId: true,
        soldAt: true,
        amount: true,
        productName: true,
        productExternalId: true,
        saleType: true,
      },
    });
    const withoutZeroAllsports = all.filter(
      (s) =>
        !(
          s.amount === 0 && isAllsportsPartnerProductName(s.productName)
        ),
    );
    if (!payrollSegs) {
      return withoutZeroAllsports.filter(
        (s) =>
          /абонемент|membership|abon/i.test(s.productName ?? '') ||
          /абонемент|membership|abon/i.test(s.saleType ?? ''),
      );
    }
    return withoutZeroAllsports.filter((s) => {
      // Analytics membership only — exclude reformers that sit in membership 1C set.
      const seg = classifyAnalyticsSegment(
        s.saleType ?? undefined,
        s.productName,
        s.productExternalId,
        payrollSegs,
      );
      return seg === 'membership';
    });
  }

  private async visitsBlock(
    clubId: string,
    from: string,
    to: string,
    workingHours: ClubWorkingHours,
  ) {
    const [hall, stock, activeSnaps] = await Promise.all([
      this.prisma.clubHallVisit.findMany({
        where: {
          clubId,
          isActive: true,
          visitDate: { gte: from, lte: to },
        },
        select: { clientExternalId: true, visitDate: true, checkIn: true },
      }),
      this.resolveMembersStock(clubId, from, to),
      this.prisma.clubMembershipSnapshot.findMany({
        where: {
          clubId,
          OR: [
            { status: { equals: 'ACTIVE', mode: 'insensitive' } },
            { status: { contains: 'ACTIVE', mode: 'insensitive' } },
            { status: { contains: 'актив', mode: 'insensitive' } },
          ],
          NOT: [
            { status: { contains: 'не актив', mode: 'insensitive' } },
            { status: { contains: 'неактив', mode: 'insensitive' } },
          ],
        },
        select: { clientExternalId: true },
      }),
    ]);

    const byDay = new Map<string, number>();
    const unique = new Set<string>();
    const heatmap: number[][] = Array.from({ length: 7 }, () =>
      Array.from({ length: 24 }, () => 0),
    );

    for (const v of hall) {
      byDay.set(v.visitDate, (byDay.get(v.visitDate) ?? 0) + 1);
      if (v.clientExternalId) unique.add(v.clientExternalId);
      if (v.checkIn) {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Europe/Minsk',
          weekday: 'short',
          hour: 'numeric',
          hour12: false,
        }).formatToParts(v.checkIn);
        const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
        const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
        const dayIdx = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(
          wd,
        );
        if (dayIdx >= 0 && hour >= 0 && hour < 24) {
          heatmap[dayIdx]![hour]! += 1;
        }
      }
    }

    const { heatmapHours, heatmapDays } = resolveHeatmapWindow(
      workingHours,
      heatmap,
    );

    const activeIds = new Set(activeSnaps.map((s) => s.clientExternalId));
    const sleepingAvailable = activeIds.size > 0;
    const visitedRecently = new Set(
      (
        await this.prisma.clubHallVisit.findMany({
          where: {
            clubId,
            isActive: true,
            visitDate: { gte: addDaysLocal(to, -14), lte: to },
            clientExternalId: { not: null },
          },
          select: { clientExternalId: true },
          distinct: ['clientExternalId'],
        })
      )
        .map((v) => v.clientExternalId)
        .filter((id): id is string => Boolean(id)),
    );
    let sleeping = 0;
    if (sleepingAvailable) {
      for (const id of activeIds) {
        if (!visitedRecently.has(id)) sleeping++;
      }
    }

    const total = hall.length;
    const avgPerActiveAvailable = stock.available && stock.active > 0;
    const avgPerActive = avgPerActiveAvailable
      ? Math.round((total / stock.active) * 10) / 10
      : 0;

    return {
      total,
      unique: unique.size,
      avgPerActive,
      avgPerActiveAvailable,
      sleeping,
      sleepingAvailable,
      heatmap,
      heatmapHours,
      heatmapDays,
      trend: weekBuckets(from, to, byDay),
    };
  }

  private async servicesBlock(clubId: string, from: string, to: string) {
    const { start, end } = rangeBounds(from, to);

    const [sessions, scheduleSlots, fitgoPt] = await Promise.all([
      this.prisma.onexClassSession.findMany({
        where: {
          clubId,
          isActive: true,
          kind: {
            in: [OnexClassKind.GROUP, OnexClassKind.PT, OnexClassKind.SPA],
          },
          startAt: { gte: start, lte: end },
          status: {
            in: [OnexClassStatus.COMPLETED, OnexClassStatus.CANCELLED],
          },
        },
        select: {
          kind: true,
          title: true,
          status: true,
          attendedCount: true,
          bookedCount: true,
          externalId: true,
          number: true,
          capacity: true,
          serviceExternalId: true,
          startAt: true,
          members: {
            select: {
              cancelled: true,
              paymentBasis: true,
              paySource: true,
              attendance: true,
              externalId: true,
            },
          },
        },
      }),
      this.prisma.clubScheduleSlot.findMany({
        where: { clubId, startAt: { gte: start, lte: end } },
        select: {
          externalId: true,
          capacity: true,
          startAt: true,
          title: true,
        },
      }),
      this.prisma.personalTrainingBooking.findMany({
        where: {
          trainer: { clubId },
          status: PersonalBookingStatus.COMPLETED,
          startAt: { gte: start, lte: end },
        },
        select: {
          crmDocRef: true,
          isComplimentary: true,
        },
      }),
    ]);

    const resolveCapacity = buildCapacityResolver(scheduleSlots);
    const groupSessions = sessions.filter((s) => s.kind === OnexClassKind.GROUP);
    const completed = groupSessions.filter(
      (s) => s.status === OnexClassStatus.COMPLETED,
    );
    const cancelledGroup = groupSessions.filter(
      (s) => s.status === OnexClassStatus.CANCELLED,
    );
    let fillSum = 0;
    let fillN = 0;
    let bookedTotal = 0;
    let attendedTotal = 0;
    const byTitle = new Map<
      string,
      {
        sessions: number;
        cancelled: number;
        booked: number;
        attended: number;
        fill: number;
        fillN: number;
        unique: Set<string>;
      }
    >();
    for (const s of completed) {
      const cap = resolveCapacity(s);
      // Cap at 100% so overbooked classes don't inflate club avg fill.
      const fill = cap > 0 ? Math.min(100, (s.attendedCount / cap) * 100) : 0;
      if (cap > 0) {
        fillSum += fill;
        fillN++;
      }
      bookedTotal += s.bookedCount;
      attendedTotal += s.attendedCount;
      const cur = byTitle.get(s.title) ?? {
        sessions: 0,
        cancelled: 0,
        booked: 0,
        attended: 0,
        fill: 0,
        fillN: 0,
        unique: new Set<string>(),
      };
      cur.sessions++;
      cur.booked += s.bookedCount;
      cur.attended += s.attendedCount;
      if (cap > 0) {
        cur.fill += fill;
        cur.fillN++;
      }
      for (const m of s.members) {
        if (!m.cancelled && m.externalId) cur.unique.add(m.externalId);
      }
      byTitle.set(s.title, cur);
    }
    for (const s of cancelledGroup) {
      const cur = byTitle.get(s.title) ?? {
        sessions: 0,
        cancelled: 0,
        booked: 0,
        attended: 0,
        fill: 0,
        fillN: 0,
        unique: new Set<string>(),
      };
      cur.cancelled++;
      byTitle.set(s.title, cur);
    }
    const directions = [...byTitle.entries()]
      .map(([title, v]) => ({
        title,
        sessions: v.sessions,
        avgAttended:
          v.sessions > 0 ? Math.round((v.attended / v.sessions) * 10) / 10 : 0,
        fillPct: v.fillN > 0 ? Math.round(v.fill / v.fillN) : 0,
      }))
      .sort((a, b) => b.sessions - a.sessions);
    const topDirections = directions.slice(0, 5);
    const bottomDirections = [...directions]
      .filter((d) => d.sessions >= 2)
      .sort((a, b) => a.fillPct - b.fillPct)
      .slice(0, 5);
    const groupPrograms = [...byTitle.entries()]
      .map(([title, v]) => {
        const totalSlots = v.sessions + v.cancelled;
        return {
          title,
          sessions: v.sessions,
          cancelledSessions: v.cancelled,
          bookedTotal: v.booked,
          attendedTotal: v.attended,
          uniqueClients: v.unique.size,
          fillPct: v.fillN > 0 ? Math.round(v.fill / v.fillN) : null,
          cancelRatePct:
            totalSlots > 0
              ? Math.round((v.cancelled / totalSlots) * 1000) / 10
              : null,
        };
      })
      .sort((a, b) => (b.fillPct ?? -1) - (a.fillPct ?? -1));
    const noShowPct =
      bookedTotal > 0
        ? Math.round(
            (Math.max(0, bookedTotal - attendedTotal) / bookedTotal) * 1000,
          ) / 10
        : null;
    const attendancePct =
      bookedTotal > 0
        ? Math.round((attendedTotal / bookedTotal) * 1000) / 10
        : null;
    const totalGroupSlots = completed.length + cancelledGroup.length;
    const cancelRatePct =
      totalGroupSlots > 0
        ? Math.round((cancelledGroup.length / totalGroupSlots) * 1000) / 10
        : null;

    // Same exclusions as booking-control PT list (SPA-like, solarium, gym).
    const onexPtCompleted = sessions.filter(
      (s) =>
        s.kind === OnexClassKind.PT &&
        s.status === OnexClassStatus.COMPLETED &&
        !isExcludedFromPtBookingControl(s.title),
    );
    const coveredCrm = new Set<string>();
    let gift = 0;
    for (const s of onexPtCompleted) {
      coveredCrm.add(s.externalId);
      if (s.number) coveredCrm.add(s.number);
      const primary = s.members.find((m) => !m.cancelled) ?? s.members[0];
      const payment = inferPaymentFromBasis(primary?.paymentBasis);
      if (
        payment === 'GIFT' ||
        isComplimentarySessionTitle(s.title) ||
        isComplimentarySessionTitle(primary?.paymentBasis)
      ) {
        gift++;
      }
    }
    // FitGO-only PT not already counted via 1C class doc.
    let fitgoOnly = 0;
    for (const b of fitgoPt) {
      const ref = b.crmDocRef?.trim();
      if (ref && coveredCrm.has(ref)) continue;
      fitgoOnly++;
      if (b.isComplimentary) gift++;
    }
    const ptCompletedCount = onexPtCompleted.length + fitgoOnly;
    const giftSharePct =
      ptCompletedCount > 0
        ? Math.round((gift / ptCompletedCount) * 1000) / 10
        : 0;

    const spaCompleted = sessions.filter(
      (s) =>
        s.status === OnexClassStatus.COMPLETED &&
        (s.kind === OnexClassKind.SPA ||
          (s.kind === OnexClassKind.PT && isSpaLikeSessionTitle(s.title))),
    );
    let quota = 0;
    let paid = 0;
    let allsports = 0;
    let unknown = 0;
    for (const s of spaCompleted) {
      const primary = s.members.find((m) => !m.cancelled) ?? s.members[0];
      const bucket = classifySpaPaymentBucket({
        paymentBasis: primary?.paymentBasis,
        paySource: primary?.paySource,
        serviceExternalId: s.serviceExternalId,
        serviceTitle: s.title,
      });
      if (bucket === 'PARTNER') allsports++;
      else if (bucket === 'QUOTA') quota++;
      else if (bucket === 'PAID') paid++;
      else unknown++;
    }

    return {
      group: {
        sessions: completed.length,
        avgFillPct: fillN > 0 ? Math.round(fillSum / fillN) : 0,
        fillUnavailable: fillN === 0 && completed.length > 0,
        topDirections,
        bottomDirections,
      },
      groupOps: {
        sessionsConducted: completed.length,
        cancelledSessions: cancelledGroup.length,
        bookedTotal,
        attendedTotal,
        avgFillPct: fillN > 0 ? Math.round(fillSum / fillN) : null,
        attendancePct,
        noShowPct,
        cancelRatePct,
        fillUnavailable: fillN === 0 && completed.length > 0,
      },
      groupPrograms,
      pt: {
        completed: ptCompletedCount,
        giftSharePct,
      },
      spa: {
        completed: spaCompleted.length,
        quota,
        paid,
        allsports,
        unknown,
      },
    };
  }

  private async fotBlock(
    clubId: string,
    from: string,
    to: string,
    compareFrom: string,
    compareTo: string,
  ) {
    try {
      const [cur, cmp, revenueMinor, revenueCmp, staffCount] = await Promise.all([
        this.payroll.getClubSummary(clubId, from, to),
        this.payroll.getClubSummary(clubId, compareFrom, compareTo),
        this.revenue.cashRevenueMinor(clubId, from, to),
        this.revenue.cashRevenueMinor(clubId, compareFrom, compareTo),
        this.prisma.user.count({
          where: {
            clubId,
            isActive: true,
            archivedAt: null,
            roles: {
              some: {
                role: {
                  in: ['ADMIN', 'MANAGER', 'TRAINER', 'SPECIALIST', 'TECH'],
                },
              },
            },
          },
        }),
      ]);
      const fotMinor = cur.grandTotalMinor;
      const fotCmp = cmp.grandTotalMinor;
      const share =
        revenueMinor > 0
          ? Math.round((fotMinor / revenueMinor) * 1000) / 10
          : 0;
      const shareCmp =
        revenueCmp > 0
          ? Math.round((fotCmp / revenueCmp) * 1000) / 10
          : 0;
      const perStaff =
        staffCount > 0 ? Math.round(revenueMinor / staffCount) : 0;
      return {
        fotMinor: metric(fotMinor, fotCmp, { unit: 'money' as const }),
        fotShareOfRevenuePct: metric(share, shareCmp, {
          unit: 'percent' as const,
        }),
        revenuePerStaffMinor: metric(perStaff, null, {
          unit: 'money' as const,
        }),
      };
    } catch {
      return null;
    }
  }

  private async trainerRankings(clubId: string, from: string, to: string) {
    const items = await this.bookingControl.list(clubId, {
      from,
      to,
      kind: 'ALL',
      status: 'ALL',
      skipExternal: true,
    });

    const { start: fromD, end: toD } = rangeBounds(from, to);
    const slots = await this.prisma.clubScheduleSlot.findMany({
      where: {
        clubId,
        startAt: { gte: fromD, lte: toD },
        capacity: { gt: 0 },
      },
      select: {
        externalId: true,
        capacity: true,
        startAt: true,
        title: true,
      },
    });
    const resolveCap = buildCapacityResolver(slots);
    const groupSessions = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        isActive: true,
        kind: OnexClassKind.GROUP,
        startAt: { gte: fromD, lte: toD },
      },
      select: {
        externalId: true,
        capacity: true,
        startAt: true,
        title: true,
        employeeExternalId: true,
        employeeName: true,
        status: true,
      },
    });
    const capByExt = new Map<string, number>();
    for (const s of groupSessions) {
      const cap = resolveCap(s);
      if (cap > 0) capByExt.set(s.externalId, cap);
    }

    type PtAcc = {
      trainerId: string;
      name: string;
      completed: number;
      paid: number;
      debt: number;
      gift: number;
      reformerPersonal: number;
      giftClients: Set<string>;
      paidAfterGift: Set<string>;
      clients: Set<string>;
      amountMinor: number;
    };
    type GpAcc = {
      trainerId: string;
      name: string;
      sessions: number;
      cancelled: number;
      bookedTotal: number;
      arrivedTotal: number;
      fillSum: number;
      fillN: number;
      reformerGroup: number;
      clients: Set<string>;
    };
    const ptByKey = new Map<string, PtAcc>();
    const gpByKey = new Map<string, GpAcc>();

    const trainerKey = (performerId?: string, performerName?: string) =>
      performerId || performerName || 'unknown';

    let ptClubCompleted = 0;
    let ptClubGift = 0;

    // Same as Персонал: class/FitGO first, then one-shot SALE (dedupe day+client / doc).
    const coveredCrm = new Set<string>();
    const coveredDayClient = new Set<string>();
    const markDayClient = (
      trainerKeyVal: string,
      startAt: string,
      clientName: string | null | undefined,
    ) => {
      const name = clientName?.trim().toLowerCase();
      if (!name || name === '—') return;
      const day = startAt.slice(0, 10);
      coveredDayClient.add(`${trainerKeyVal}|${day}|${name}`);
    };

    const bumpPt = (
      i: (typeof items)[number],
      key: string,
      opts: { countSession: boolean; addAmount: boolean },
    ) => {
      const cur = ptByKey.get(key) ?? {
        trainerId: i.performerId || key,
        name: i.performerName || '—',
        completed: 0,
        paid: 0,
        debt: 0,
        gift: 0,
        reformerPersonal: 0,
        giftClients: new Set<string>(),
        paidAfterGift: new Set<string>(),
        clients: new Set<string>(),
        amountMinor: 0,
      };
      if (opts.addAmount) {
        cur.amountMinor += i.priceMinor ?? 0;
      }
      if (opts.countSession) {
        cur.completed++;
        ptClubCompleted++;
        const isGift =
          i.payment === 'GIFT' || isComplimentarySessionTitle(i.title);
        const client = i.clientName?.trim().toLowerCase() || '';
        if (isGift) {
          cur.gift++;
          ptClubGift++;
          if (client) cur.giftClients.add(client);
        } else if (i.payment === 'PAID' || i.payment === 'QUOTA') {
          cur.paid++;
          if (client && cur.giftClients.has(client)) {
            cur.paidAfterGift.add(client);
          }
        } else if (i.payment === 'DEBT' || i.payment === 'UNKNOWN') {
          cur.debt++;
        }
        if (isReformerPersonalTitle(i.title)) cur.reformerPersonal++;
        if (i.clientName) cur.clients.add(i.clientName);
      }
      ptByKey.set(key, cur);
    };

    for (const i of items) {
      if (i.kind === 'PT' && i.status === 'COMPLETED' && i.source !== 'SALE') {
        const key = trainerKey(i.performerId, i.performerName);
        bumpPt(i, key, { countSession: true, addAmount: true });
        if (i.number) coveredCrm.add(i.number.trim());
        if (i.sessionKey.startsWith('1c:')) {
          coveredCrm.add(i.sessionKey.slice(3));
        }
        markDayClient(key, i.startAt, i.clientName);
      }
    }

    for (const i of items) {
      if (i.kind !== 'PT' || i.status !== 'COMPLETED' || i.source !== 'SALE') {
        continue;
      }
      // Align with staff analytics / payroll: skip packs and AllSports.
      if (isMultiVisitPackSale(i.title)) continue;
      if (isPtAllSportsSession({ serviceName: i.title })) continue;
      const key = trainerKey(i.performerId, i.performerName);
      const doc = (i.number || '').trim();
      const saleIdMatch = /^sale:PT:(.+)$/i.exec(i.sessionKey);
      const saleId = saleIdMatch
        ? decodeURIComponent(saleIdMatch[1]).trim()
        : '';
      if (doc && coveredCrm.has(doc)) continue;
      if (saleId && coveredCrm.has(saleId)) continue;
      const clientName = i.clientName?.trim().toLowerCase() || '';
      const day = i.startAt.slice(0, 10);
      if (
        clientName &&
        clientName !== '—' &&
        coveredDayClient.has(`${key}|${day}|${clientName}`)
      ) {
        // Class already counted this visit — keep SALE in amount only.
        bumpPt(i, key, { countSession: false, addAmount: true });
        continue;
      }
      bumpPt(i, key, { countSession: true, addAmount: true });
      if (doc) coveredCrm.add(doc);
      if (saleId) coveredCrm.add(saleId);
      markDayClient(key, i.startAt, i.clientName);
    }

    for (const i of items) {
      if (i.kind === 'GROUP') {
        const key = trainerKey(i.performerId, i.performerName);
        const cur = gpByKey.get(key) ?? {
          trainerId: i.performerId || key,
          name: i.performerName || '—',
          sessions: 0,
          cancelled: 0,
          bookedTotal: 0,
          arrivedTotal: 0,
          fillSum: 0,
          fillN: 0,
          reformerGroup: 0,
          clients: new Set<string>(),
        };
        if (i.status === 'CANCELLED') {
          cur.cancelled++;
        } else if (i.status === 'COMPLETED') {
          cur.sessions++;
          if (isReformerHallSession(i.roomTitle, i.title)) {
            cur.reformerGroup++;
          }
          cur.bookedTotal += i.bookedCount ?? 0;
          cur.arrivedTotal += i.arrivedCount ?? i.attendeeCount ?? 0;
          const ext = i.sessionKey.startsWith('1c:')
            ? i.sessionKey.slice(3)
            : i.sessionKey;
          const cap = capByExt.get(ext) ?? 0;
          if (cap > 0) {
            const arrived = i.arrivedCount ?? i.attendeeCount ?? 0;
            cur.fillSum += Math.min(100, Math.round((arrived / cap) * 100));
            cur.fillN++;
          }
          if (i.clientName) cur.clients.add(i.clientName);
        }
        gpByKey.set(key, cur);
      }
    }

    const trainerRankingsPt = [...ptByKey.values()]
      .filter((t) => t.completed > 0)
      .map((t) => {
        const gifted = t.giftClients.size;
        const converted = t.paidAfterGift.size;
        return {
          trainerId: t.trainerId,
          name: t.name,
          score: t.completed * 2 + t.clients.size,
          completed: t.completed,
          paid: t.paid,
          debt: t.debt,
          gift: t.gift,
          activeClients: t.clients.size,
          amountMinor: t.amountMinor,
          giftToPaidPct:
            gifted > 0
              ? Math.round((converted / gifted) * 1000) / 10
              : null,
          reformerPersonal:
            t.reformerPersonal > 0 ? t.reformerPersonal : undefined,
        };
      })
      .sort(
        (a, b) =>
          b.completed - a.completed || b.amountMinor - a.amountMinor,
      )
      .slice(0, 10);

    const trainerRankingsGroup = [...gpByKey.values()]
      .map((t) => {
        const denom = t.sessions + t.cancelled;
        return {
          trainerId: t.trainerId,
          name: t.name,
          score: t.sessions * 2 + (t.fillN > 0 ? t.fillSum / t.fillN : 0),
          sessions: t.sessions,
          bookedTotal: t.bookedTotal,
          arrivedTotal: t.arrivedTotal,
          avgFillPct: t.fillN > 0 ? Math.round(t.fillSum / t.fillN) : null,
          cancelRatePct:
            denom > 0 ? Math.round((t.cancelled / denom) * 100) : null,
          activeClients: t.clients.size,
          reformerGroup:
            t.reformerGroup > 0 ? t.reformerGroup : undefined,
        };
      })
      .sort(
        (a, b) =>
          b.sessions - a.sessions ||
          (b.avgFillPct ?? 0) - (a.avgFillPct ?? 0),
      )
      .slice(0, 10);

    // Legacy combined shape (PT-only metrics) for older clients.
    const trainerRankings = trainerRankingsPt.map((t) => ({
      trainerId: t.trainerId,
      name: t.name,
      score: t.score,
      completedPt: t.completed,
      paidPt: t.paid,
      debtPt: t.debt,
      activeClients: t.activeClients,
      amountMinor: t.amountMinor,
    }));

    const giftSharePct =
      ptClubCompleted > 0
        ? Math.round((ptClubGift / ptClubCompleted) * 1000) / 10
        : 0;

    return {
      trainerRankings,
      trainerRankingsPt,
      trainerRankingsGroup,
      ptClubTotals: { completed: ptClubCompleted, giftSharePct },
    };
  }

  private buildInsights(input: {
    money: ClubAnalyticsReport['money'];
    members: ClubAnalyticsReport['members'];
    visits: ClubAnalyticsReport['visits'];
    services: ClubAnalyticsReport['services'];
  }): AnalyticInsight[] {
    const out: AnalyticInsight[] = [];
    const revDelta = input.money.revenue.deltaPct;
    if (revDelta != null && revDelta <= -15) {
      out.push({
        severity: 'critical',
        title: 'Снижение выручки',
        body: `Выручка на ${Math.abs(revDelta)}% ниже сравниваемого периода.`,
        action: 'Сверьте сегменты продаж и возвраты',
      });
    } else if (revDelta != null && revDelta >= 10) {
      out.push({
        severity: 'success',
        title: 'Рост выручки',
        body: `Выручка +${revDelta}% к сравниваемому периоду.`,
      });
    }
    if (
      !input.members.renewalRate.unavailable &&
      (input.members.renewalRate.value ?? 0) < 60 &&
      input.members.renewals.compareValue != null
    ) {
      out.push({
        severity: 'warning',
        title: 'Низкий % продлений',
        body: `Процент продлений ${input.members.renewalRate.value}%. Цель ≥ 60%.`,
        action: 'Проверьте воронку задач на продление',
      });
    }
    if (
      !input.visits.sleeping.unavailable &&
      (input.visits.sleeping.deltaPct ?? 0) > 20
    ) {
      out.push({
        severity: 'warning',
        title: 'Рост «спящих»',
        body: `Активные абонементы без визитов 14+ дней: ${input.visits.sleeping.value}.`,
        action: 'Запустите кампанию возврата',
      });
    }
    if (
      input.visits.total.compareValue != null &&
      input.visits.total.value > (input.visits.total.compareValue ?? 0) &&
      (input.visits.total.deltaPct ?? 0) >= 15
    ) {
      out.push({
        severity: 'success',
        title: 'Рекорд посещаемости',
        body: `Визиты +${input.visits.total.deltaPct}% к сравниваемому периоду.`,
      });
    }
    if (
      !input.members.expiring7.unavailable &&
      (input.members.expiring7.value ?? 0) >= 5
    ) {
      out.push({
        severity: 'warning',
        title: 'Истекают абонементы',
        body: `${input.members.expiring7.value} абонементов истекают в ближайшие 7 дней.`,
        action: 'Назначьте задачи админам',
      });
    }
    const lowDir = input.services.group.bottomDirections[0];
    if (lowDir && lowDir.fillPct < 40) {
      out.push({
        severity: 'info',
        title: 'Низкая заполняемость',
        body: `«${lowDir.title}» — заполняемость ${lowDir.fillPct}%.`,
        action: 'Пересмотрите расписание или промо',
      });
    }
    return out.slice(0, 8);
  }

  async getNomenclatureReport(
    user: JwtPayload,
    params: {
      from: string;
      to: string;
      compare?: AnalyticsCompareMode;
      cmpFrom?: string;
      cmpTo?: string;
      segment?: string;
      employee?: string;
      performer?: string;
      product?: string;
      payment?: string;
      q?: string;
    },
  ) {
    const clubId = requireClubId(user);
    assertPeriod(params.from, params.to);
    const compareMode: AnalyticsCompareMode = params.compare ?? 'prev';
    const { compareFrom, compareTo } = resolveCompareRange(
      params.from,
      params.to,
      compareMode,
      params.cmpFrom,
      params.cmpTo,
    );
    const filters = parseAnalyticsFilters(params);
    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { currency: true },
    });
    const [cur, cmp, dataSince, visitCoverage] = await Promise.all([
      this.moneyBlock(clubId, params.from, params.to, filters),
      this.moneyBlock(clubId, compareFrom, compareTo, filters),
      this.earliestSaleDate(clubId),
      this.visitCoverageBounds(clubId),
    ]);
    const moneyCompareOk = !dataSince || dataSince <= compareFrom;
    const cmpByKey = new Map<string, number>();
    for (const p of cmp.products) {
      const key =
        (p.productExternalId ?? '').trim().toLowerCase() ||
        `name:${p.productName.trim().toLowerCase()}`;
      cmpByKey.set(key, p.amountMinor);
    }

    const { SHOP_TOP_N } = await import('./pricing-analytics.rules');

    const bySeg = new Map<string, typeof cur.products>();
    for (const p of cur.products) {
      const list = bySeg.get(p.segment) ?? [];
      list.push(p);
      bySeg.set(p.segment, list);
    }
    // Always include empty preferred segments when filtering all.
    for (const key of ANALYTICS_SEG_PREFER) {
      if (!filters.segment && !bySeg.has(key)) bySeg.set(key, []);
    }

    const segments = [...bySeg.entries()]
      .map(([key, products]) => {
        const sorted = [...products].sort(
          (a, b) => b.amountMinor - a.amountMinor,
        );
        const segTotal = sorted.reduce((s, p) => s + p.amountMinor, 0);
        let shopRemainder: {
          productCount: number;
          amountMinor: number;
          shareOfSegment: number;
        } | null = null;
        let visible = sorted;
        let shopTopShare: number | null = null;
        if (key === 'shop' && !filters.product && sorted.length > SHOP_TOP_N) {
          visible = sorted.slice(0, SHOP_TOP_N);
          const rest = sorted.slice(SHOP_TOP_N);
          const remMinor = rest.reduce((s, p) => s + p.amountMinor, 0);
          shopRemainder = {
            productCount: rest.length,
            amountMinor: remMinor,
            shareOfSegment: segTotal > 0 ? remMinor / segTotal : 0,
          };
          const topMinor = visible.reduce((s, p) => s + p.amountMinor, 0);
          shopTopShare = segTotal > 0 ? topMinor / segTotal : 0;
        }
        return {
          key,
          label: ANALYTICS_SEG_LABEL[key] ?? key,
          amountMinor: segTotal,
          share: cur.revenueMinor > 0 ? segTotal / cur.revenueMinor : 0,
          products: visible.map((p) => {
            const pid =
              (p.productExternalId ?? '').trim().toLowerCase() ||
              `name:${p.productName.trim().toLowerCase()}`;
            const prev = cmpByKey.get(pid) ?? 0;
            const deltaPct =
              moneyCompareOk && prev > 0
                ? Math.round(((p.amountMinor - prev) / prev) * 1000) / 10
                : moneyCompareOk && prev === 0 && p.amountMinor > 0
                  ? null
                  : moneyCompareOk
                    ? 0
                    : null;
            const topSellers = [...p.sellers.entries()]
              .map(([id, v]) => ({
                employeeExternalId: id === 'none' ? null : id,
                employeeName: v.name,
                amountMinor: v.minor,
              }))
              .sort((a, b) => b.amountMinor - a.amountMinor)
              .slice(0, 3);
            return {
              productExternalId: p.productExternalId,
              productName: p.productName,
              segment: key,
              segmentLabel: ANALYTICS_SEG_LABEL[key] ?? key,
              amountMinor: p.amountMinor,
              shareOfSegment: segTotal > 0 ? p.amountMinor / segTotal : 0,
              lines: p.lines,
              docs: p.docs.size,
              avgCheckMinor:
                p.docs.size > 0 ? Math.round(p.amountMinor / p.docs.size) : 0,
              deltaPct,
              topSellers,
            };
          }),
          shopRemainder,
          shopTopShareOfSegment: shopTopShare,
        };
      })
      .filter((s) => s.amountMinor > 0 || !filters.segment)
      .sort((a, b) => b.amountMinor - a.amountMinor);

    return {
      from: params.from,
      to: params.to,
      compareFrom,
      compareTo,
      compareMode,
      currency: club?.currency ?? 'BYN',
      dataSince,
      appliedFilters: appliedFilters(filters),
      coverage: {
        revenueSince: dataSince,
        visitsSince: visitCoverage.since,
        visitsUntil: visitCoverage.until,
        revenueSyncedAt: visitCoverage.revenueSyncedAt,
        visitsSyncedAt: visitCoverage.visitsSyncedAt,
        membersSource: 'none' as const,
        membersPartial: false,
        compareCovered: moneyCompareOk,
        compareHint: moneyCompareOk
          ? undefined
          : `Сравнение н/д — в кэше с ${dataSince}`,
      },
      segments,
      revenueMinor: cur.revenueMinor,
    };
  }
}

function addDaysLocal(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseHour(hhmm: string | undefined): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2})/.exec(hhmm);
  if (!m) return null;
  const h = Number(m[1]);
  return h >= 0 && h <= 23 ? h : null;
}

/** Inclusive open hours + open weekdays from Club.workingHours; fallback to hours with visits. */
function resolveHeatmapWindow(
  hours: ClubWorkingHours,
  heatmap: number[][],
): { heatmapHours: { from: number; to: number }; heatmapDays: number[] } {
  let minH = 24;
  let maxH = -1;
  const openDays: number[] = [];
  for (let di = 0; di < 7; di++) {
    const key = DAY_OF_WEEK_KEYS[di]!;
    const day = hours[key];
    if (!day || day.closed) continue;
    openDays.push(di);
    const open = parseHour(day.open);
    const close = parseHour(day.close);
    if (open != null) minH = Math.min(minH, open);
    if (close != null) {
      // close 23:00 → include hour 22; close 23:30 → include 23
      const lastHour = close > 0 && /:00$/.test(day.close)
        ? close - 1
        : close;
      maxH = Math.max(maxH, Math.min(23, Math.max(0, lastHour)));
    }
  }

  if (minH > maxH) {
    // No club hours — use hours that actually have visits
    for (let di = 0; di < 7; di++) {
      for (let h = 0; h < 24; h++) {
        if ((heatmap[di]?.[h] ?? 0) > 0) {
          minH = Math.min(minH, h);
          maxH = Math.max(maxH, h);
          if (!openDays.includes(di)) openDays.push(di);
        }
      }
    }
  }

  if (minH > maxH) {
    return { heatmapHours: { from: 7, to: 22 }, heatmapDays: [0, 1, 2, 3, 4, 5, 6] };
  }
  openDays.sort((a, b) => a - b);
  return {
    heatmapHours: { from: minH, to: maxH },
    heatmapDays: openDays.length ? openDays : [0, 1, 2, 3, 4, 5, 6],
  };
}

/** Aggregate open installment schedules into Debitorka sub-metrics (amounts → minor). */
export function aggregateInstallments(
  rows: FitgoInstallmentSale[],
  now = new Date(),
): NonNullable<ClubAnalyticsMoney['installments']> {
  const { year, month, day } = minskParts(now);
  const todayIso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const monthEndDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(monthEndDay).padStart(2, '0')}`;

  let dueThisMonth = 0;
  let soldTotal = 0;
  let overdue = 0;

  for (const row of rows) {
    soldTotal += Number(row.total || 0);
    for (const p of row.payments ?? []) {
      const planAmt = Number(p.planAmount || 0);
      const factAmt = Number(p.factAmount || 0);
      const paid = factAmt >= planAmt && planAmt > 0;
      if (paid) continue;
      const rem = Math.max(0, planAmt - factAmt);
      if (rem <= 0) continue;
      const planIso = String(p.planDate ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(planIso)) continue;
      if (planIso >= monthStart && planIso <= monthEnd) {
        dueThisMonth += rem;
      }
      if (planIso < todayIso) {
        overdue += rem;
      }
    }
  }

  return {
    dueThisMonthMinor: Math.round(dueThisMonth * 100),
    soldTotalMinor: Math.round(soldTotal * 100),
    overdueMinor: Math.round(overdue * 100),
  };
}
