import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FitgoAnalyticsHttpProvider } from '@fitgo/1c-adapter';
import {
  MembershipStatus,
  type ClubHomeCompareKey,
  type ClubHomeCompareWindow,
  type ClubHomeMetric,
  type ClubHomeMetricCompare,
  type ClubHomeMover,
  type ClubHomePace,
  type ClubHomePeriod,
  type ClubHomeReport,
  type ClubHomeSegment,
  type ClubHomeSeries,
  type ClubHomeSeriesPoint,
  type GrowthInsight,
} from '@fitgo/shared-types';
import {
  AdminTaskStatus,
  AvailabilityBlockStatus,
  OnexClassKind,
  OnexClassMemberAttendance,
  OnexClassStatus,
  PersonalBookingStatus,
  Role,
  SpaBookingStatus,
  StaffShiftTrack,
} from '@prisma/client';
import {
  classifySaleType,
  loadPayrollSegmentSets,
} from '../admin-sales/admin-sales-segments';
import { ClubRevenueService } from '../admin-sales/club-revenue.service';
import { addDaysIso, daysInclusive } from '../analytics/analytics-period';
import type { JwtPayload } from '../auth/jwt.strategy';
import { requireClubId } from '../auth/require-club-id';
import { FitnessService } from '../fitness/fitness.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  metricDelta,
  resolveClubHomePeriod,
  type ClubHomePeriodQuery,
} from './club-home-period';

const CLUB_TZ = 'Europe/Minsk';

type SegmentSets = {
  massage: Set<string>;
  training: Set<string>;
  membership: Set<string>;
  shop: Set<string>;
  solarium: Set<string>;
};

type SalesMixKey =
  | 'membership'
  | 'training'
  | 'spa'
  | 'solarium'
  | 'shop'
  | 'corporate';

const SALES_MIX_LABEL: Record<SalesMixKey, string> = {
  membership: 'Абонементы',
  training: 'Тренировки',
  spa: 'СПА',
  solarium: 'Солярий',
  shop: 'Магазин',
  corporate: 'Корпо',
};

@Injectable()
export class SuperAdminAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fitness: FitnessService,
    private readonly revenue: ClubRevenueService,
    private readonly config: ConfigService,
  ) {}

  async getAnalytics(user: JwtPayload, periodDays = 30) {
    const clubId = requireClubId(user);
    const now = new Date();
    const periodStart = new Date(now);
    periodStart.setDate(periodStart.getDate() - periodDays);
    const prevStart = new Date(periodStart);
    prevStart.setDate(prevStart.getDate() - periodDays);

    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
    });

    const [visits, visitsPrev, reports, reportsPrev, ptCompleted, tasks, groupBookings] =
      await Promise.all([
        this.prisma.clubVisit.count({
          where: { user: { clubId: clubId }, visitedAt: { gte: periodStart } },
        }),
        this.prisma.clubVisit.count({
          where: {
            user: { clubId: clubId },
            visitedAt: { gte: prevStart, lt: periodStart },
          },
        }),
        this.prisma.dailyReport.findMany({
          where: { clubId: clubId, date: { gte: periodStart } },
        }),
        this.prisma.dailyReport.findMany({
          where: {
            clubId: clubId,
            date: { gte: prevStart, lt: periodStart },
          },
        }),
        this.prisma.personalTrainingBooking.count({
          where: {
            trainer: { clubId: clubId },
            status: PersonalBookingStatus.COMPLETED,
            endAt: { gte: periodStart },
          },
        }),
        this.prisma.adminTask.findMany({ where: { clubId: clubId } }),
        this.prisma.groupClassBooking.findMany({
          where: {
            client: { clubId: clubId },
            startAt: { gte: periodStart },
          },
        }),
      ]);

    const revenue = reports.reduce((sum, r) => sum + r.revenue, 0);
    const revenuePrev = reportsPrev.reduce((sum, r) => sum + r.revenue, 0);

    let activeMemberships = 0;
    let expiringSoon = 0;
    const provider = this.fitness.getProvider();
    const clients = await this.prisma.user.findMany({
      where: { clubId: clubId, roles: { some: { role: Role.CLIENT } } },
    });

    for (const client of clients) {
      if (!client.externalId) continue;
      const membership = await provider.getMembership(client.externalId);
      if (membership?.status === MembershipStatus.ACTIVE) {
        activeMemberships++;
        const daysLeft = Math.floor(
          (new Date(membership.validUntil).getTime() - now.getTime()) / 86400000,
        );
        if (daysLeft <= 7 && daysLeft >= 0) expiringSoon++;
      }
    }

    const trainerRankings = await this.buildTrainerRankings(clubId, periodStart);
    const groupDirectionLoad = this.buildGroupLoad(groupBookings);

    const doneTasks = tasks.filter((t) => t.status === AdminTaskStatus.DONE);
    const adminTasksDoneRate =
      tasks.length > 0 ? Math.round((doneTasks.length / tasks.length) * 100) : 100;

    const insights = this.buildInsights({
      expiringSoon,
      revenue,
      revenuePrev,
      visits,
      visitsPrev,
      trainerRankings,
      groupDirectionLoad,
      tasks,
      now,
    });

    return {
      periodDays,
      kpis: {
        visits,
        visitsPrev,
        activeMemberships,
        expiringSoon,
        revenue,
        revenuePrev,
        personalSessionsCompleted: ptCompleted,
        adminTasksDoneRate,
      },
      trainerRankings,
      groupDirectionLoad,
      insights,
      integrationHealth: {
        provider: process.env.FITNESS_PROVIDER ?? 'mock',
        clubExternalId: club?.externalId ?? null,
        ok: this.isIntegrationHealthy(club?.externalId),
      },
    };
  }

  private async buildTrainerRankings(clubId: string, since: Date) {
    const trainers = await this.prisma.user.findMany({
      where: { clubId, roles: { some: { role: Role.TRAINER } } },
    });

    const rankings = await Promise.all(
      trainers.map(async (trainer) => {
        const [completedPt, clientIds] = await Promise.all([
          this.prisma.personalTrainingBooking.count({
            where: {
              trainerId: trainer.id,
              status: PersonalBookingStatus.COMPLETED,
              endAt: { gte: since },
            },
          }),
          this.prisma.personalTrainingBooking.findMany({
            where: { trainerId: trainer.id },
            distinct: ['clientId'],
            select: { clientId: true },
          }),
        ]);

        const score = completedPt * 2 + clientIds.length;
        return {
          trainerId: trainer.id,
          name: `${trainer.firstName} ${trainer.lastName}`.trim(),
          score,
          completedPt,
          activeClients: clientIds.length,
        };
      }),
    );

    return rankings.sort((a, b) => b.score - a.score);
  }

  private buildGroupLoad(
    bookings: Array<{ title: string }>,
  ): Array<{ title: string; bookings: number; loadPercent: number }> {
    const counts = new Map<string, number>();
    for (const b of bookings) {
      counts.set(b.title, (counts.get(b.title) ?? 0) + 1);
    }
    const max = Math.max(1, ...counts.values(), 1);
    return [...counts.entries()]
      .map(([title, count]) => ({
        title,
        bookings: count,
        loadPercent: Math.round((count / max) * 100),
      }))
      .sort((a, b) => b.bookings - a.bookings)
      .slice(0, 10);
  }

  private buildInsights(input: {
    expiringSoon: number;
    revenue: number;
    revenuePrev: number;
    visits: number;
    visitsPrev: number;
    trainerRankings: Array<{ name: string; completedPt: number }>;
    groupDirectionLoad: Array<{ title: string; loadPercent: number }>;
    tasks: Array<{ status: AdminTaskStatus; dueAt: Date | null }>;
    now: Date;
  }): GrowthInsight[] {
    const insights: GrowthInsight[] = [];

    if (input.expiringSoon >= 5) {
      insights.push({
        severity: 'warning',
        title: 'Много истекающих абонементов',
        body: `${input.expiringSoon} абонементов истекают в ближайшие 7 дней.`,
        action: 'Запустите кампанию продления через админов',
      });
    }

    if (input.revenuePrev > 0 && input.revenue < input.revenuePrev * 0.85) {
      insights.push({
        severity: 'critical',
        title: 'Снижение выручки',
        body: `Выручка за период на ${Math.round((1 - input.revenue / input.revenuePrev) * 100)}% ниже предыдущего.`,
        action: 'Проверьте DailyReport.problems и воронку',
      });
    }

    if (input.visitsPrev > 0 && input.visits < input.visitsPrev * 0.9) {
      insights.push({
        severity: 'warning',
        title: 'Меньше визитов',
        body: 'Посещаемость ниже прошлого периода.',
        action: 'Активируйте push-напоминания неактивным клиентам',
      });
    }

    const idleTrainer = input.trainerRankings.find((t) => t.completedPt === 0);
    if (idleTrainer) {
      insights.push({
        severity: 'info',
        title: 'Тренер без PT',
        body: `${idleTrainer.name} не провёл персональных тренировок за период.`,
        action: 'Проверьте график work slots',
      });
    }

    const lowLoad = input.groupDirectionLoad.find((g) => g.loadPercent < 40);
    if (lowLoad) {
      insights.push({
        severity: 'info',
        title: 'Низкая загрузка направления',
        body: `«${lowLoad.title}» — низкий спрос.`,
        action: 'Пересмотрите расписание или промо',
      });
    }

    const overdue = input.tasks.filter(
      (t) =>
        t.status !== AdminTaskStatus.DONE &&
        t.status !== AdminTaskStatus.CANCELLED &&
        t.dueAt &&
        t.dueAt < input.now,
    ).length;
    if (overdue > 0) {
      insights.push({
        severity: 'warning',
        title: 'Просроченные задачи админов',
        body: `${overdue} задач просрочено.`,
        action: 'Откройте раздел задач',
      });
    }

    return insights.slice(0, 8);
  }

  async getClubOverview(
    user: JwtPayload,
    query: ClubHomePeriodQuery = {},
  ): Promise<ClubHomeReport> {
    const clubId = requireClubId(user);
    const resolved = resolveClubHomePeriod(query);
    const { period, compares: compareDefs } = resolved;

    const safe = async <T>(
      label: string,
      fn: () => Promise<T>,
      fallback: T,
    ): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        // One broken subquery must not blank the whole home page.
        console.error(
          `[overview] ${label}:`,
          err instanceof Error ? err.message : err,
        );
        return fallback;
      }
    };

    const emptyWindow = {
      totalMinor: 0,
      payments: {
        cashMinor: 0,
        cardMinor: 0,
        corpoMinor: 0,
        otherMinor: 0,
        refundsMinor: 0,
      },
      byDay: new Map<string, number>(),
    };
    const emptyVisitsWin = {
      count: null as number | null,
      hint: 'Не удалось загрузить визиты' as string | null,
      byDay: new Map<string, number>(),
    };
    const emptyMix = (
      ['membership', 'training', 'spa', 'solarium', 'shop', 'corporate'] as const
    ).map((key) => ({
      key,
      label: SALES_MIX_LABEL[key],
      amountMinor: 0,
      share: 0,
    }));

    const prevDef = compareDefs.find((c) => c.key === 'prev');
    const yoyDef = compareDefs.find((c) => c.key === 'yoy');

    const [
      revenueCur,
      revenuePrev,
      revenueYoy,
      revenueFullPrev,
      visitsCur,
      visitsPrev,
      visitsYoy,
      mixCur,
      mixPrev,
      mixYoy,
      onShift,
      taskStats,
      birthdayToday,
      club,
      coverage,
    ] = await Promise.all([
      safe(
        'revenueCur',
        () => this.revenue.cashRevenueWindow(clubId, period.from, period.to),
        emptyWindow,
      ),
      safe(
        'revenuePrev',
        () =>
          prevDef
            ? this.revenue.cashRevenueWindow(clubId, prevDef.from, prevDef.to)
            : Promise.resolve(emptyWindow),
        emptyWindow,
      ),
      safe(
        'revenueYoy',
        () =>
          yoyDef
            ? this.revenue.cashRevenueWindow(clubId, yoyDef.from, yoyDef.to)
            : Promise.resolve(emptyWindow),
        emptyWindow,
      ),
      safe(
        'revenueFullPrev',
        () => {
          const full = resolved.fullPrevMonth ?? resolved.fullPrevQuarter;
          if (!full || period.status !== 'open') {
            return Promise.resolve(null as number | null);
          }
          return this.revenue.cashRevenueMinor(clubId, full.from, full.to);
        },
        null as number | null,
      ),
      safe(
        'visitsCur',
        () => this.uniqueClientDays(clubId, period.from, period.to),
        emptyVisitsWin,
      ),
      safe(
        'visitsPrev',
        () =>
          prevDef
            ? this.uniqueClientDays(clubId, prevDef.from, prevDef.to)
            : Promise.resolve(emptyVisitsWin),
        emptyVisitsWin,
      ),
      safe(
        'visitsYoy',
        () =>
          yoyDef
            ? this.uniqueClientDays(clubId, yoyDef.from, yoyDef.to)
            : Promise.resolve(emptyVisitsWin),
        emptyVisitsWin,
      ),
      safe('mixCur', () => this.salesMix(clubId, period.from, period.to), emptyMix),
      safe(
        'mixPrev',
        () =>
          prevDef
            ? this.salesMix(clubId, prevDef.from, prevDef.to)
            : Promise.resolve(emptyMix),
        emptyMix,
      ),
      safe(
        'mixYoy',
        () =>
          yoyDef
            ? this.salesMix(clubId, yoyDef.from, yoyDef.to)
            : Promise.resolve(emptyMix),
        emptyMix,
      ),
      safe('onShift', () => this.onShiftToday(clubId, period.asOf), []),
      safe('taskStats', () => this.taskAttentionStats(clubId), {
        openTasks: 0,
        overdue: 0,
        unassigned: 0,
        rework: 0,
      }),
      safe(
        'birthdayToday',
        () =>
          this.prisma.adminTask.count({
            where: {
              clubId,
              source: 'BIRTHDAY',
              status: {
                in: [AdminTaskStatus.OPEN, AdminTaskStatus.IN_PROGRESS],
              },
            },
          }),
        0,
      ),
      safe(
        'club',
        () =>
          this.prisma.club.findUnique({
            where: { id: clubId },
            select: { currency: true },
          }),
        null,
      ),
      safe('coverage', () => this.overviewCoverage(clubId), {
        revenueSince: null,
        visitsSince: null,
      }),
    ]);

    const compareWindows: ClubHomeCompareWindow[] = compareDefs.map((c) => {
      const since = coverage.revenueSince;
      const covered = !since || since <= c.from;
      return {
        key: c.key,
        from: c.from,
        to: c.to,
        label: c.label,
        covered,
        hint: covered ? null : `В кэше с ${since}`,
      };
    });

    const buildMetricCompares = (
      current: number,
      prevVal: number | null,
      yoyVal: number | null,
      kind: 'revenue' | 'visits',
    ): ClubHomeMetricCompare[] => {
      const out: ClubHomeMetricCompare[] = [];
      for (const w of compareWindows) {
        const since =
          kind === 'visits' ? coverage.visitsSince : coverage.revenueSince;
        const covered = !since || since <= w.from;
        const raw = w.key === 'prev' ? prevVal : yoyVal;
        if (!covered) {
          out.push({
            key: w.key,
            value: null,
            deltaAbs: null,
            deltaPct: null,
            hint:
              kind === 'visits'
                ? `Визиты в кэше с ${since}`
                : `Выручка в кэше с ${since}`,
          });
          continue;
        }
        if (raw == null) {
          out.push({
            key: w.key,
            value: null,
            deltaAbs: null,
            deltaPct: null,
            hint:
              kind === 'visits'
                ? 'Нет данных визитов за окно'
                : 'Нет данных выручки за окно',
          });
          continue;
        }
        const { deltaAbs, deltaPct } = metricDelta(current, raw);
        out.push({
          key: w.key,
          value: raw,
          deltaAbs,
          deltaPct,
          hint: null,
        });
      }
      return out;
    };

    const visitsAvailable = visitsCur.count != null;
    const revenueMetric: ClubHomeMetric = {
      value: revenueCur.totalMinor,
      compares: buildMetricCompares(
        revenueCur.totalMinor,
        prevDef ? revenuePrev.totalMinor : null,
        yoyDef ? revenueYoy.totalMinor : null,
        'revenue',
      ),
      pace: buildPace({
        period,
        current: revenueCur.totalMinor,
        fullPrev: revenueFullPrev,
        fullPrevYtdEnd: resolved.fullPrevYtdEnd ?? null,
      }),
    };

    const visitsMetric: ClubHomeMetric = {
      value: visitsCur.count ?? 0,
      unavailable: !visitsAvailable,
      hint: visitsCur.hint ?? null,
      compares: visitsAvailable
        ? buildMetricCompares(
            visitsCur.count ?? 0,
            prevDef ? visitsPrev.count : null,
            yoyDef ? visitsYoy.count : null,
            'visits',
          )
        : compareWindows.map((w) => ({
            key: w.key,
            value: null,
            deltaAbs: null,
            deltaPct: null,
            hint: visitsCur.hint ?? 'Визиты недоступны',
          })),
      // Unique client-days pace is hard to read — revenue only.
      pace: null,
    };

    const seriesCompareKey: ClubHomeCompareKey =
      prevDef != null ? 'prev' : 'yoy';
    const seriesCompareRev =
      seriesCompareKey === 'prev' ? revenuePrev.byDay : revenueYoy.byDay;
    const seriesCompareVis =
      seriesCompareKey === 'prev' ? visitsPrev.byDay : visitsYoy.byDay;
    const seriesCompareFrom =
      seriesCompareKey === 'prev' ? prevDef?.from : yoyDef?.from;
    const seriesCompareTo =
      seriesCompareKey === 'prev' ? prevDef?.to : yoyDef?.to;

    const series = buildHomeSeries({
      from: period.from,
      to: period.to,
      asOf: period.asOf,
      status: period.status,
      revenueByDay: revenueCur.byDay,
      visitsByDay: visitsCur.byDay,
      compareRevenueByDay: seriesCompareRev,
      compareVisitsByDay: seriesCompareVis,
      compareFrom: seriesCompareFrom ?? null,
      compareTo: seriesCompareTo ?? null,
      compareKey: seriesCompareKey,
    });

    const prevMixMap = new Map(mixPrev.map((s) => [s.key, s.amountMinor]));
    const yoyMixMap = new Map(mixYoy.map((s) => [s.key, s.amountMinor]));
    const segments: ClubHomeSegment[] = mixCur.map((s) => {
      const compares: ClubHomeMetricCompare[] = [];
      for (const w of compareWindows) {
        const since = coverage.revenueSince;
        const covered = !since || since <= w.from;
        const raw =
          w.key === 'prev'
            ? (prevMixMap.get(s.key) ?? 0)
            : (yoyMixMap.get(s.key) ?? 0);
        if (!covered) {
          compares.push({
            key: w.key,
            value: null,
            deltaAbs: null,
            deltaPct: null,
            hint: `Выручка в кэше с ${since}`,
          });
          continue;
        }
        const { deltaAbs, deltaPct } = metricDelta(s.amountMinor, raw);
        compares.push({
          key: w.key,
          value: raw,
          deltaAbs,
          deltaPct,
          hint: null,
        });
      }
      return {
        key: s.key,
        label: s.label,
        amountMinor: s.amountMinor,
        share: s.share,
        compares,
      };
    });

    const movers = buildMovers(segments, seriesCompareKey);

    const narrative = buildOverviewNarrative({
      revenue: revenueMetric,
      visits: visitsMetric,
      movers,
      compareWindows,
    });

    return {
      currency: club?.currency ?? 'BYN',
      period,
      compares: compareWindows,
      narrative,
      revenue: revenueMetric,
      visits: visitsMetric,
      payments: revenueCur.payments,
      series,
      segments,
      movers,
      now: {
        onShift,
        openTasks: taskStats.openTasks,
        overdue: taskStats.overdue,
        unassigned: taskStats.unassigned,
        rework: taskStats.rework,
        birthdayToday,
      },
      coverage,
    };
  }

  private async overviewCoverage(clubId: string) {
    const [rev, visit] = await Promise.all([
      this.prisma.clubRevenueEntry.findFirst({
        where: { clubId, isActive: true },
        orderBy: { paidAt: 'asc' },
        select: { paidAt: true, occurredAt: true },
      }),
      this.prisma.clubHallVisit.findFirst({
        where: { clubId, isActive: true },
        orderBy: { visitDate: 'asc' },
        select: { visitDate: true },
      }),
    ]);
    const revDate = rev?.paidAt ?? rev?.occurredAt ?? null;
    return {
      revenueSince: revDate ? moscowDayKey(revDate) : null,
      visitsSince: visit?.visitDate?.slice(0, 10) ?? null,
    };
  }

  private async taskAttentionStats(clubId: string) {
    const rows = await this.prisma.adminTask.findMany({
      where: {
        clubId,
        status: { in: [AdminTaskStatus.OPEN, AdminTaskStatus.IN_PROGRESS] },
      },
      select: {
        dueAt: true,
        nextActionAt: true,
        assigneeId: true,
        reworkCount: true,
      },
    });
    const now = Date.now();
    let overdue = 0;
    let unassigned = 0;
    let rework = 0;
    for (const t of rows) {
      if (
        (t.dueAt && t.dueAt.getTime() < now) ||
        (t.nextActionAt && t.nextActionAt.getTime() < now)
      ) {
        overdue += 1;
      }
      if (!t.assigneeId) unassigned += 1;
      if ((t.reworkCount ?? 0) > 0) rework += 1;
    }
    return {
      openTasks: rows.length,
      overdue,
      unassigned,
      rework,
    };
  }

  private async onShiftToday(clubId: string, date: string) {
    const from = new Date(`${date}T00:00:00.000Z`);
    const to = new Date(`${date}T23:59:59.999Z`);
    const rows = await this.prisma.staffShift.findMany({
      where: { clubId, date: { gte: from, lte: to } },
      include: {
        user: {
          select: {
            firstName: true,
            lastName: true,
            groupPrograms: true,
            roles: { select: { role: true } },
          },
        },
      },
      orderBy: { startAt: 'asc' },
    });
    const roster = rows.map((row) => ({
      userId: row.userId,
      name: `${row.user.lastName} ${row.user.firstName}`.trim(),
      role: shiftRoleLabel(row.track, row.user),
      startAt: row.startAt.toISOString(),
      endAt: row.endAt.toISOString(),
    }));
    const spa = await this.spaOnShift(clubId, date, new Set(roster.map((r) => r.userId)));
    return [...roster, ...spa].sort((a, b) => a.startAt.localeCompare(b.startAt));
  }

  /**
   * SPA is not a StaffShift track. Published availability blocks are the
   * working hours for that day; the weekly slot is the fallback template.
   */
  private async spaOnShift(clubId: string, date: string, already: Set<string>) {
    const dayStart = new Date(minskLocalIso(date, '00:00'));
    const dayEnd = new Date(minskLocalIso(date, '23:59'));
    const specialist = {
      clubId,
      isActive: true,
      roles: { some: { role: Role.SPECIALIST } },
    };
    const blocks = await this.prisma.specialistAvailabilityBlock.findMany({
      where: {
        status: AvailabilityBlockStatus.PUBLISHED,
        startAt: { lt: dayEnd },
        endAt: { gt: dayStart },
        specialist,
      },
      include: {
        specialist: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { startAt: 'asc' },
    });
    const listed = new Set(already);
    const out: Array<{
      userId: string;
      name: string;
      role: string;
      startAt: string;
      endAt: string;
    }> = [];
    for (const block of blocks) {
      if (listed.has(block.specialistId)) continue;
      listed.add(block.specialistId);
      out.push({
        userId: block.specialistId,
        name: `${block.specialist.lastName} ${block.specialist.firstName}`.trim(),
        role: 'СПА',
        startAt: block.startAt.toISOString(),
        endAt: block.endAt.toISOString(),
      });
    }
    const slots = await this.prisma.specialistWorkSlot.findMany({
      where: { dayOfWeek: minskWeekday(date), specialist },
      include: {
        specialist: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    for (const slot of slots) {
      if (listed.has(slot.specialistId)) continue;
      listed.add(slot.specialistId);
      const startAt = minskLocalIso(date, slot.startTime);
      let endAt = minskLocalIso(date, slot.endTime);
      if (endAt <= startAt) {
        const end = new Date(endAt);
        end.setUTCDate(end.getUTCDate() + 1);
        endAt = end.toISOString();
      }
      out.push({
        userId: slot.specialistId,
        name: `${slot.specialist.lastName} ${slot.specialist.firstName}`.trim(),
        role: 'СПА',
        startAt,
        endAt,
      });
    }
    return out;
  }

  private async salesMix(clubId: string, fromIso: string, toIso: string) {
    const from = new Date(`${fromIso}T00:00:00.000Z`);
    const to = new Date(`${toIso}T23:59:59.999Z`);
    // paidAt — same cash/card window as club revenue / payroll motivation.
    const [sales, corpo, payrollSegs] = await Promise.all([
      this.prisma.saleTransaction.findMany({
        where: {
          clubId,
          isActive: true,
          paidAt: { gte: from, lte: to },
        },
        select: {
          amount: true,
          cash: true,
          card: true,
          cashless: true,
          personalAccount: true,
          paymentMethod: true,
          saleType: true,
          productName: true,
        },
      }),
      this.prisma.clubRevenueManualEntry.aggregate({
        where: {
          clubId,
          kind: 'corpo',
          entryDate: { gte: from, lte: to },
        },
        _sum: { amountMinor: true },
      }),
      loadPayrollSegmentSets(this.config),
    ]);
    const segments: SegmentSets | null = payrollSegs
      ? {
          massage: payrollSegs.spa,
          membership: payrollSegs.membership,
          shop: payrollSegs.shop,
          solarium: payrollSegs.solarium,
          training: payrollSegs.training,
        }
      : null;
    const minor: Record<SalesMixKey, number> = {
      membership: 0,
      training: 0,
      spa: 0,
      solarium: 0,
      shop: 0,
      corporate: corpo._sum.amountMinor ?? 0,
    };
    for (const row of sales) {
      const key = salesMixKey(row.saleType, row.productName, segments);
      if (!key) continue;
      const cash = Number(row.cash) || 0;
      const card = Number(row.card) || 0;
      const cashless = Number(row.cashless) || 0;
      const pa = Number(row.personalAccount) || 0;
      const split = cash + card + cashless + pa;
      const major =
        split > 0.009 ? cash + card + pa : Number(row.amount) || 0;
      if (major <= 0) continue;
      minor[key] += Math.round(major * 100);
    }
    const total = Object.values(minor).reduce((s, n) => s + n, 0);
    const keys: SalesMixKey[] = [
      'membership',
      'training',
      'spa',
      'solarium',
      'shop',
      'corporate',
    ];
    return keys.map((key) => ({
      key,
      label: SALES_MIX_LABEL[key],
      amountMinor: minor[key],
      share: total > 0 ? minor[key] / total : 0,
    }));
  }

  /**
   * Unique (clientExternalId, calendar day) across hall entries + PT/SPA.
   * Primary: Postgres after club sync. Analytics /stats/visits = hall fallback only.
   */
  private async visitCounts(
    clubId: string,
    current: { from: string; to: string },
    prevMonth: { from: string; to: string },
    prevYear: { from: string; to: string },
  ) {
    const [currentCount, prevMonthCount, prevYearCount] = await Promise.all([
      this.uniqueClientDays(clubId, current.from, current.to),
      this.uniqueClientDays(clubId, prevMonth.from, prevMonth.to),
      this.uniqueClientDays(clubId, prevYear.from, prevYear.to),
    ]);

    if (
      currentCount.count == null &&
      prevMonthCount.count == null &&
      prevYearCount.count == null
    ) {
      return {
        available: false,
        current: null,
        prevMonth: null,
        prevYear: null,
        hint:
          currentCount.hint ??
          prevMonthCount.hint ??
          prevYearCount.hint ??
          'Визиты ещё не в кэше FitGO — дождитесь «Обновить из 1С» / ночной выгрузки. Для fallback зала: шаблон GET /v1/stats/visits в FitGOAnalytics.',
      };
    }

    return {
      available: true,
      current: currentCount.count,
      prevMonth: prevMonthCount.count,
      prevYear: prevYearCount.count,
      hint: null as string | null,
    };
  }

  private async uniqueClientDays(
    clubId: string,
    from: string,
    to: string,
  ): Promise<{
    count: number | null;
    hint: string | null;
    byDay: Map<string, number>;
  }> {
    const keys = new Set<string>();
    const emptyByDay = () => new Map<string, number>();
    const byDayFromKeys = (set: Set<string>) => {
      const map = new Map<string, number>();
      for (const key of set) {
        const day = key.split('|')[1];
        if (!day) continue;
        map.set(day, (map.get(day) ?? 0) + 1);
      }
      return map;
    };
    const rangeStart = new Date(`${from}T00:00:00+03:00`);
    const rangeEnd = new Date(`${to}T23:59:59.999+03:00`);

    const hallRows = await this.prisma.clubHallVisit.findMany({
      where: {
        clubId,
        isActive: true,
        visitDate: { gte: from, lte: to },
        clientExternalId: { not: null },
      },
      select: { clientExternalId: true, visitDate: true },
    });
    for (const row of hallRows) {
      const id = row.clientExternalId?.trim();
      if (!id) continue;
      keys.add(`${id}|${row.visitDate.slice(0, 10)}`);
    }
    const hallFromCache = hallRows.length > 0;

    const [onexSessions, ptSales, spaBookings, ptBookings] = await Promise.all([
      this.prisma.onexClassSession.findMany({
        where: {
          clubId,
          isActive: true,
          kind: { in: [OnexClassKind.PT, OnexClassKind.SPA] },
          startAt: { gte: rangeStart, lte: rangeEnd },
          status: { not: OnexClassStatus.CANCELLED },
        },
        select: {
          startAt: true,
          members: {
            where: {
              cancelled: false,
              attendance: OnexClassMemberAttendance.ATTENDED,
            },
            select: { externalId: true },
          },
        },
      }),
      this.prisma.trainerPtSale.findMany({
        where: {
          clubId,
          isActive: true,
          occurredAt: { gte: rangeStart, lte: rangeEnd },
        },
        select: {
          externalId: true,
          clientName: true,
          bookingRef: true,
          occurredAt: true,
        },
      }),
      this.prisma.spaBooking.findMany({
        where: {
          clubId,
          status: { not: SpaBookingStatus.CANCELLED },
          startAt: { gte: rangeStart, lte: rangeEnd },
          OR: [
            { status: SpaBookingStatus.COMPLETED },
            { consumedInCrmAt: { not: null } },
          ],
        },
        select: {
          clientExternalId: true,
          clientId: true,
          startAt: true,
          client: { select: { externalId: true } },
        },
      }),
      this.prisma.personalTrainingBooking.findMany({
        where: {
          status: PersonalBookingStatus.COMPLETED,
          startAt: { gte: rangeStart, lte: rangeEnd },
          trainer: { clubId },
        },
        select: {
          startAt: true,
          client: { select: { externalId: true } },
        },
      }),
    ]);

    for (const session of onexSessions) {
      const day = moscowDayKey(session.startAt);
      for (const m of session.members) {
        const id = m.externalId?.trim();
        if (!id) continue;
        keys.add(`${id}|${day}`);
      }
    }

    for (const sale of ptSales) {
      const day = moscowDayKey(sale.occurredAt);
      const name = (sale.clientName ?? '').trim().toLowerCase();
      const id =
        (sale.bookingRef?.trim() ? `bref:${sale.bookingRef.trim()}` : '') ||
        (name ? `name:${name}` : '') ||
        `ptsale:${sale.externalId}`;
      keys.add(`${id}|${day}`);
    }

    for (const spa of spaBookings) {
      const day = moscowDayKey(spa.startAt);
      const id =
        spa.clientExternalId?.trim() ||
        spa.client?.externalId?.trim() ||
        (spa.clientId ? `uid:${spa.clientId}` : '');
      if (!id) continue;
      keys.add(`${id}|${day}`);
    }

    for (const pt of ptBookings) {
      const day = moscowDayKey(pt.startAt);
      const id = pt.client?.externalId?.trim() || '';
      if (!id) continue;
      keys.add(`${id}|${day}`);
    }

    const serviceOnlySize = (() => {
      // Approx PT/SPA contribution when hall cache empty (Analytics hall is a scalar).
      const serviceKeys = new Set<string>();
      for (const session of onexSessions) {
        const day = moscowDayKey(session.startAt);
        for (const m of session.members) {
          const id = m.externalId?.trim();
          if (id) serviceKeys.add(`${id}|${day}`);
        }
      }
      for (const sale of ptSales) {
        const day = moscowDayKey(sale.occurredAt);
        const name = (sale.clientName ?? '').trim().toLowerCase();
        const id =
          (sale.bookingRef?.trim() ? `bref:${sale.bookingRef.trim()}` : '') ||
          (name ? `name:${name}` : '') ||
          `ptsale:${sale.externalId}`;
        serviceKeys.add(`${id}|${day}`);
      }
      for (const spa of spaBookings) {
        const day = moscowDayKey(spa.startAt);
        const id =
          spa.clientExternalId?.trim() ||
          spa.client?.externalId?.trim() ||
          (spa.clientId ? `uid:${spa.clientId}` : '');
        if (id) serviceKeys.add(`${id}|${day}`);
      }
      for (const pt of ptBookings) {
        const day = moscowDayKey(pt.startAt);
        const id = pt.client?.externalId?.trim() || '';
        if (id) serviceKeys.add(`${id}|${day}`);
      }
      return serviceKeys.size;
    })();

    if (hallFromCache || keys.size > 0) {
      // Prefer full union from cache when hall rows exist.
      if (hallFromCache) {
        return {
          count: keys.size,
          hint: null,
          byDay: byDayFromKeys(keys),
        };
      }
      // No hall rows but PT/SPA present — try Analytics hall add-on.
      const provider = this.analyticsProvider();
      if (provider) {
        try {
          const hall = await provider.getVisitCount({ from, to });
          if (hall != null) {
            // Scalar hall add-on — daily series only from service keys.
            return {
              count: hall + serviceOnlySize,
              hint: null,
              byDay: byDayFromKeys(keys),
            };
          }
        } catch {
          /* fall through */
        }
      }
      return {
        count: keys.size,
        hint: null,
        byDay: byDayFromKeys(keys),
      };
    }

    // Empty cache: hall-only Analytics fallback.
    const provider = this.analyticsProvider();
    if (!provider) {
      return {
        count: null,
        hint: 'Нет кэша визитов и нет FitGO Analytics (FORMA_ANALYTICS_URL).',
        byDay: emptyByDay(),
      };
    }
    try {
      const hall = await provider.getVisitCount({ from, to });
      if (hall == null) {
        return {
          count: null,
          hint: '1С не вернула число визитов зала.',
          byDay: emptyByDay(),
        };
      }
      return { count: hall, hint: null, byDay: emptyByDay() };
    } catch {
      return {
        count: null,
        hint: 'В публикации analytics нет GET /v1/stats/visits (Документ.Посещение). Добавьте шаблон StatsVisits и обновите модули продаж.',
        byDay: emptyByDay(),
      };
    }
  }

  private analyticsProvider(): FitgoAnalyticsHttpProvider | null {
    const baseUrl = this.config.get<string>('FORMA_ANALYTICS_URL')?.trim();
    const apiKey = this.config.get<string>('FORMA_API_KEY')?.trim();
    const basicAuth = this.config.get<string>('FORMA_BASIC_AUTH')?.trim();
    if (!baseUrl || !apiKey || !basicAuth) return null;
    return new FitgoAnalyticsHttpProvider({ baseUrl, apiKey, basicAuth });
  }

  private isIntegrationHealthy(clubExternalId?: string | null) {
    const provider = process.env.FITNESS_PROVIDER ?? 'mock';
    if (provider === 'mock') return true;
    return !!clubExternalId;
  }
}

function buildPace(input: {
  period: ClubHomePeriod;
  current: number;
  fullPrev: number | null;
  fullPrevYtdEnd: string | null;
}): ClubHomePace | null {
  if (input.period.status !== 'open') return null;
  if (
    input.period.preset !== 'mtd' &&
    input.period.preset !== 'month' &&
    input.period.preset !== 'qtd' &&
    input.period.preset !== 'ytd'
  ) {
    return null;
  }
  const days = Math.max(1, input.period.elapsedDays);
  const perDay = Math.round(input.current / days);
  const projected = Math.round(perDay * input.period.bucketDays);
  if (input.period.preset === 'ytd') {
    return { perDay, projected };
  }
  if (input.fullPrev == null) {
    return { perDay, projected };
  }
  const { deltaAbs, deltaPct } = metricDelta(projected, input.fullPrev);
  return {
    perDay,
    projected,
    versusFullPrevAbs: deltaAbs,
    versusFullPrevPct: deltaPct,
  };
}

function weekdayMinsk(iso: string): number {
  // 0=Mon .. 6=Sun
  const d = new Date(`${iso}T12:00:00+03:00`);
  const js = d.getUTCDay(); // 0=Sun
  return js === 0 ? 6 : js - 1;
}

function dayLabel(iso: string) {
  const day = Number(iso.slice(8));
  return String(day);
}

function buildHomeSeries(input: {
  from: string;
  to: string;
  asOf: string;
  status: 'open' | 'closed';
  revenueByDay: Map<string, number>;
  visitsByDay: Map<string, number>;
  compareRevenueByDay: Map<string, number>;
  compareVisitsByDay: Map<string, number>;
  compareFrom: string | null;
  compareTo: string | null;
  compareKey: ClubHomeCompareKey;
}): ClubHomeSeries {
  const len = daysInclusive(input.from, input.to);
  const grain = len <= 45 ? 'day' : len <= 120 ? 'week' : 'month';
  const points: ClubHomeSeriesPoint[] = [];

  if (grain === 'day') {
    let cursor = input.from;
    let offset = 0;
    while (cursor <= input.to) {
      const compareDay =
        input.compareFrom != null
          ? addDaysIso(input.compareFrom, offset)
          : null;
      const compareOk =
        compareDay != null &&
        input.compareTo != null &&
        compareDay <= input.compareTo;
      points.push({
        label: dayLabel(cursor),
        from: cursor,
        to: cursor,
        revenueMinor: input.revenueByDay.get(cursor) ?? 0,
        visits: input.visitsByDay.get(cursor) ?? 0,
        compareRevenueMinor: compareOk
          ? (input.compareRevenueByDay.get(compareDay!) ?? 0)
          : null,
        compareVisits: compareOk
          ? (input.compareVisitsByDay.get(compareDay!) ?? 0)
          : null,
        weekend: weekdayMinsk(cursor) >= 5,
        isToday: input.status === 'open' && cursor === input.asOf,
      });
      cursor = addDaysIso(cursor, 1);
      offset += 1;
    }
  } else if (grain === 'week') {
    let cursor = input.from;
    let offset = 0;
    while (cursor <= input.to) {
      const end = (() => {
        let e = cursor;
        let n = 0;
        while (n < 6 && addDaysIso(e, 1) <= input.to) {
          e = addDaysIso(e, 1);
          n += 1;
        }
        return e;
      })();
      const days = daysInclusive(cursor, end);
      let rev = 0;
      let vis = 0;
      let cmpRev: number | null = input.compareFrom != null ? 0 : null;
      let cmpVis: number | null = input.compareFrom != null ? 0 : null;
      for (let i = 0; i < days; i++) {
        const day = addDaysIso(cursor, i);
        rev += input.revenueByDay.get(day) ?? 0;
        vis += input.visitsByDay.get(day) ?? 0;
        if (input.compareFrom != null && input.compareTo != null) {
          const cd = addDaysIso(input.compareFrom, offset + i);
          if (cd <= input.compareTo) {
            cmpRev = (cmpRev ?? 0) + (input.compareRevenueByDay.get(cd) ?? 0);
            cmpVis = (cmpVis ?? 0) + (input.compareVisitsByDay.get(cd) ?? 0);
          }
        }
      }
      points.push({
        label: dayLabel(cursor),
        from: cursor,
        to: end,
        revenueMinor: rev,
        visits: vis,
        compareRevenueMinor: cmpRev,
        compareVisits: cmpVis,
        isToday:
          input.status === 'open' &&
          cursor <= input.asOf &&
          end >= input.asOf,
      });
      cursor = addDaysIso(end, 1);
      offset += days;
    }
  } else {
    // month grain
    let cursor = input.from;
    while (cursor <= input.to) {
      const y = Number(cursor.slice(0, 4));
      const m = Number(cursor.slice(5, 7));
      const monthEnd = `${y}-${String(m).padStart(2, '0')}-${String(
        new Date(Date.UTC(y, m, 0)).getUTCDate(),
      ).padStart(2, '0')}`;
      const end = monthEnd < input.to ? monthEnd : input.to;
      let rev = 0;
      let vis = 0;
      let d = cursor;
      while (d <= end) {
        rev += input.revenueByDay.get(d) ?? 0;
        vis += input.visitsByDay.get(d) ?? 0;
        d = addDaysIso(d, 1);
      }
      // Compare by same month offset from compareFrom
      let cmpRev: number | null = null;
      let cmpVis: number | null = null;
      if (input.compareFrom != null && input.compareTo != null) {
        const monthsFromStart =
          (y - Number(input.from.slice(0, 4))) * 12 +
          (m - Number(input.from.slice(5, 7)));
        const cy = Number(input.compareFrom.slice(0, 4));
        const cm = Number(input.compareFrom.slice(5, 7));
        const total = cy * 12 + (cm - 1) + monthsFromStart;
        const cmpY = Math.floor(total / 12);
        const cmpM = (total % 12) + 1;
        const cmpStart = `${cmpY}-${String(cmpM).padStart(2, '0')}-01`;
        const cmpMonthEnd = `${cmpY}-${String(cmpM).padStart(2, '0')}-${String(
          new Date(Date.UTC(cmpY, cmpM, 0)).getUTCDate(),
        ).padStart(2, '0')}`;
        const cmpEnd =
          cmpMonthEnd < input.compareTo ? cmpMonthEnd : input.compareTo;
        if (cmpStart <= input.compareTo) {
          cmpRev = 0;
          cmpVis = 0;
          let cd = cmpStart < input.compareFrom ? input.compareFrom : cmpStart;
          while (cd <= cmpEnd) {
            cmpRev += input.compareRevenueByDay.get(cd) ?? 0;
            cmpVis += input.compareVisitsByDay.get(cd) ?? 0;
            cd = addDaysIso(cd, 1);
          }
        }
      }
      const monthNames = [
        'янв',
        'фев',
        'мар',
        'апр',
        'май',
        'июн',
        'июл',
        'авг',
        'сен',
        'окт',
        'ноя',
        'дек',
      ];
      points.push({
        label: monthNames[m - 1] ?? cursor.slice(5, 7),
        from: cursor,
        to: end,
        revenueMinor: rev,
        visits: vis,
        compareRevenueMinor: cmpRev,
        compareVisits: cmpVis,
      });
      cursor = addDaysIso(end, 1);
    }
  }

  return {
    grain,
    compareKey: input.compareKey,
    points,
  };
}

function buildMovers(
  segments: ClubHomeSegment[],
  compareKey: ClubHomeCompareKey,
): ClubHomeMover[] {
  const scored = segments
    .map((s) => {
      const cmp = s.compares.find((c) => c.key === compareKey);
      const delta = cmp?.deltaAbs ?? 0;
      return {
        key: s.key,
        label: s.label,
        deltaAbsMinor: delta,
        direction: (delta >= 0 ? 'up' : 'down') as 'up' | 'down',
        compareKey,
      };
    })
    .filter((m) => m.deltaAbsMinor !== 0)
    .sort((a, b) => Math.abs(b.deltaAbsMinor) - Math.abs(a.deltaAbsMinor));
  return scored.slice(0, 3);
}

function buildOverviewNarrative(input: {
  revenue: ClubHomeMetric;
  visits: ClubHomeMetric;
  movers: ClubHomeMover[];
  compareWindows: ClubHomeCompareWindow[];
}): ClubHomeReport['narrative'] {
  const prevWin = input.compareWindows.find((c) => c.key === 'prev');
  if (prevWin && !prevWin.covered) return null;
  const revPrev = input.revenue.compares.find((c) => c.key === 'prev');
  const visPrev = input.visits.compares.find((c) => c.key === 'prev');
  // Prefer prev; fall back to yoy for YTD
  const revCmp =
    revPrev ?? input.revenue.compares.find((c) => c.key === 'yoy');
  const visCmp =
    visPrev ?? input.visits.compares.find((c) => c.key === 'yoy');
  if (!revCmp || revCmp.deltaPct == null) return null;

  const revPct = revCmp.deltaPct;
  const visPct =
    input.visits.unavailable || visCmp?.deltaPct == null
      ? null
      : visCmp.deltaPct;

  if (visPct != null && revPct <= -8 && visPct <= -8) {
    return {
      severity: 'critical',
      text: 'Слабее и по деньгам, и по визитам к прошлому окну.',
    };
  }
  if (revPct >= 8 && visPct != null && visPct <= -5) {
    return {
      severity: 'warning',
      text: 'Деньги растут при меньшей посещаемости.',
    };
  }
  if (revPct <= -8 && visPct != null && visPct >= 5) {
    return {
      severity: 'warning',
      text: 'Визиты растут, а выручка отстаёт.',
    };
  }
  if (revPct >= 8 && (visPct == null || visPct >= 0)) {
    return {
      severity: 'success',
      text: 'Период сильнее прошлого окна по выручке.',
    };
  }
  const top = input.movers[0];
  if (top && Math.abs(top.deltaAbsMinor) >= 10000) {
    const sign = top.direction === 'up' ? 'растёт' : 'падает';
    return {
      severity: 'info',
      text: `Главный сдвиг в составе: ${top.label} ${sign}.`,
    };
  }
  if (Math.abs(revPct) < 3 && (visPct == null || Math.abs(visPct) < 3)) {
    return {
      severity: 'info',
      text: 'Без заметного отклонения от прошлого окна.',
    };
  }
  return null;
}

function minskParts(d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLUB_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');
  return { year: get('year'), month: get('month'), day: get('day') };
}

/** Calendar day YYYY-MM-DD in club TZ (Europe/Minsk). */
function moscowDayKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CLUB_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function isoDate(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function lastDayOfMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function periodToDay(year: number, month: number, day: number) {
  const end = Math.min(day, lastDayOfMonth(year, month));
  return { from: isoDate(year, month, 1), to: isoDate(year, month, end) };
}

function shiftRoleLabel(
  track: StaffShiftTrack,
  user: { groupPrograms: boolean; roles: Array<{ role: Role }> },
) {
  if (track === StaffShiftTrack.TECH) return 'Техперсонал';
  if (track === StaffShiftTrack.TRAINER) {
    return user.groupPrograms ? 'Тренер ГП' : 'Тренер';
  }
  if (user.roles.some((r) => r.role === Role.MANAGER)) return 'Управляющий';
  return 'Администратор';
}

function normNom(name: string) {
  return name
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/gi, '');
}

function excludedFromSalesMix(name: string) {
  const n = name.toLowerCase();
  return (
    n.includes('прочие поступления') ||
    n.includes('взнос на лицевой') ||
    n.includes('начисление на лс') ||
    n.includes('оплата от клиента') ||
    n.includes('сгорание лицевого')
  );
}

/**
 * App segments win (Магазин / Спа / Солярий / Абонементы / Тренировки).
 * Aligns with payroll classifySaleType + club cash revenue period.
 */
function salesMixKey(
  saleType: string,
  productName: string | null,
  segments: SegmentSets | null,
): SalesMixKey | null {
  const name = productName ?? '';
  if (excludedFromSalesMix(name)) return null;
  const key = normNom(name);
  if (segments && key) {
    if (segments.shop.has(key)) return 'shop';
    if (segments.massage.has(key)) return 'spa';
    if (segments.solarium.has(key)) return 'solarium';
    if (segments.training.has(key)) return 'training';
    if (segments.membership.has(key)) return 'membership';
  }
  if (/корпор/.test(name.toLowerCase())) return 'corporate';
  const payroll = segments
    ? {
        membership: segments.membership,
        spa: segments.massage,
        shop: segments.shop,
        solarium: segments.solarium,
        training: segments.training,
        reformerPersonal: new Set<string>(),
        reformerGroup: new Set<string>(),
      }
    : null;
  const bucket = classifySaleType(saleType, productName, payroll);
  if (bucket === 'shop') return 'shop';
  if (bucket === 'massage') return 'spa';
  if (bucket === 'solarium') return 'solarium';
  if (bucket === 'training') return 'training';
  if (bucket === 'membership') return 'membership';
  if (saleType.toLowerCase() === 'training') return 'training';
  return null;
}

function minskWeekday(isoDate: string) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const noonMinsk = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1, 9));
  const wd = new Intl.DateTimeFormat('en-US', {
    timeZone: CLUB_TZ,
    weekday: 'short',
  }).format(noonMinsk);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd);
}

/** Europe/Minsk is UTC+3 all year. */
function minskLocalIso(isoDate: string, hhmm: string) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  return new Date(
    Date.UTC(y!, (m ?? 1) - 1, d ?? 1, (h ?? 0) - 3, min ?? 0, 0),
  ).toISOString();
}
