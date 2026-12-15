import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  ClubSyncProfile,
  ClubSyncRunStatus,
  ClubSyncTrigger,
  Prisma,
} from '@prisma/client';
import {
  GROUP_SCHEDULE_HORIZON_DAYS,
  LIGHT_CLASS_SESSIONS_LOOKBACK_DAYS,
  LIGHT_GROUP_ROSTER_AHEAD_DAYS,
} from '@fitgo/shared-types';
import { AdminSalesSyncService } from '../admin-sales/admin-sales-sync.service';
import { ClubRevenueSyncService } from '../admin-sales/club-revenue-sync.service';
import { ClassSessionsSyncService } from '../class-sync/class-sessions-sync.service';
import { HallVisitsSyncService } from '../class-sync/hall-visits-sync.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminTasksSchedulerService } from '../super-admin/admin-tasks-scheduler.service';
import { DiscrepancyTasksService } from '../discrepancies/discrepancy-tasks.service';
import {
  MEMBERSHIP_LIMITS,
  MembershipSnapshotSyncService,
} from './membership-snapshot-sync.service';
import { ClientRegistrationsSyncService } from './client-registrations-sync.service';
import { MembersSummarySyncService } from './members-summary-sync.service';
import {
  addMoscowDays,
  isMoscowNightWindow,
  moscowDayKey,
} from './moscow-time';
import { ScheduleSlotsSyncService } from './schedule-slots-sync.service';
import { SpecialistDebtSyncService } from './specialist-debt-sync.service';
import { TrainerPtSalesSyncService } from './trainer-pt-sales-sync.service';

const ORPHAN_MS = 3 * 60 * 1000;
const HEARTBEAT_MS = 20_000;
const MANUAL_COOLDOWN_MS = 10 * 60 * 1000;
/**
 * Manual/AUTO LIGHT must finish before staff hammer 1C again.
 * −5…+5 class_sessions + sales/revenue need headroom beyond the old 3 min.
 */
const LIGHT_RUN_BUDGET_MS = 5 * 60 * 1000;
/** Nightly FULL has the whole night window; hard cap avoids orphan forever. */
const FULL_RUN_BUDGET_MS = 40 * 60 * 1000;
/** TODAY profile: classes + visits + slots for one day. */
const TODAY_RUN_BUDGET_MS = 60 * 1000;
/**
 * Do not start a step with a useless sliver of budget (e.g. 12s) — that only
 * produces «Step timed out» noise. Skip instead; next LIGHT/FULL will catch up.
 */
const MIN_STEP_BUDGET_MS = 45 * 1000;
/** Min gap between AUTO TODAY retries after FAILED/PARTIAL (same Moscow day). */
const TODAY_FAILURE_COOLDOWN_MS = 25 * 60 * 1000;

export type SyncStepResult = {
  resource: string;
  from?: string;
  to?: string;
  rows?: number;
  error?: string;
  skipped?: boolean;
};

export type StartSyncResult =
  | {
      status: 'started';
      runId: string;
    }
  | {
      status: 'running';
      runId: string;
      startedAt: string;
      triggeredByUserId: string | null;
    }
  | {
      status: 'cooldown';
      until: string;
      reason: 'manual_cooldown' | 'night_window';
    }
  | {
      status: 'already_nightly';
      nightKey: string;
    };

@Injectable()
export class ClubSyncOrchestrator {
  private readonly logger = new Logger(ClubSyncOrchestrator.name);
  /** Runs whose execute() lives in this process. Survives neither restart nor crash. */
  private readonly activeRunIds = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly salesSync: AdminSalesSyncService,
    private readonly revenueSync: ClubRevenueSyncService,
    private readonly classSessions: ClassSessionsSyncService,
    private readonly hallVisits: HallVisitsSyncService,
    private readonly scheduleSlots: ScheduleSlotsSyncService,
    private readonly ptSales: TrainerPtSalesSyncService,
    private readonly specialistDebts: SpecialistDebtSyncService,
    private readonly memberships: MembershipSnapshotSyncService,
    private readonly membersSummary: MembersSummarySyncService,
    private readonly clientRegistrations: ClientRegistrationsSyncService,
  ) {}

  /**
   * Mark stuck RUNNING rows as FAILED. Clears nightKey for nightly retry.
   * @param aggressive — also fail RUNNING this process does not own (for
   *   start/boot only). Status polls must stay non-aggressive: they run
   *   every 5s and were aborting live LIGHT syncs after 30s.
   */
  async reclaimOrphan(
    clubId: string,
    opts?: { aggressive?: boolean },
  ): Promise<void> {
    const cutoff = new Date(Date.now() - ORPHAN_MS);
    const active = [...this.activeRunIds];
    const byHeartbeat = await this.prisma.clubSyncRun.updateMany({
      where: {
        clubId,
        status: ClubSyncRunStatus.RUNNING,
        heartbeatAt: { lt: cutoff },
        ...(active.length > 0 ? { id: { notIn: active } } : {}),
      },
      data: {
        status: ClubSyncRunStatus.FAILED,
        finishedAt: new Date(),
        lastError: 'Orphaned RUNNING — heartbeat stale (>3 min)',
        nightKey: null,
      },
    });
    if (byHeartbeat.count > 0) {
      this.logger.warn(
        `Reclaimed ${byHeartbeat.count} heartbeat-stale RUNNING club=${clubId}`,
      );
    }

    if (!opts?.aggressive) return;

    const running = await this.getRunning(clubId);
    if (!running || this.activeRunIds.has(running.id)) return;

    const unowned = await this.prisma.clubSyncRun.updateMany({
      where: { id: running.id, status: ClubSyncRunStatus.RUNNING },
      data: {
        status: ClubSyncRunStatus.FAILED,
        finishedAt: new Date(),
        lastError: 'Orphaned RUNNING — no worker after API restart',
        nightKey: null,
      },
    });
    if (unowned.count > 0) {
      this.logger.warn(
        `Reclaimed unowned RUNNING run=${running.id} club=${clubId}`,
      );
    }
  }

  /**
   * Boot only: RUNNING from a previous process. Skips activeRunIds so a
   * late boot reclaim cannot kill a sync that already started.
   */
  async reclaimAllOrphans(): Promise<void> {
    const active = [...this.activeRunIds];
    const result = await this.prisma.clubSyncRun.updateMany({
      where: {
        status: ClubSyncRunStatus.RUNNING,
        ...(active.length > 0 ? { id: { notIn: active } } : {}),
      },
      data: {
        status: ClubSyncRunStatus.FAILED,
        finishedAt: new Date(),
        lastError: 'Orphaned RUNNING — API process restarted',
        nightKey: null,
      },
    });
    if (result.count > 0) {
      this.logger.warn(`Boot: reclaimed ${result.count} RUNNING sync(s)`);
    }
  }

  async getRunning(clubId: string) {
    return this.prisma.clubSyncRun.findFirst({
      where: { clubId, status: ClubSyncRunStatus.RUNNING },
      orderBy: { startedAt: 'desc' },
    });
  }

  async lastSuccessfulManual(clubId: string) {
    return this.prisma.clubSyncRun.findFirst({
      where: {
        clubId,
        trigger: ClubSyncTrigger.MANUAL,
        status: {
          in: [ClubSyncRunStatus.SUCCESS, ClubSyncRunStatus.PARTIAL],
        },
      },
      orderBy: { finishedAt: 'desc' },
    });
  }

  async lastSuccessfulToday(clubId: string) {
    return this.prisma.clubSyncRun.findFirst({
      where: {
        clubId,
        profile: ClubSyncProfile.TODAY,
        status: {
          in: [ClubSyncRunStatus.SUCCESS, ClubSyncRunStatus.PARTIAL],
        },
      },
      orderBy: { finishedAt: 'desc' },
    });
  }

  /**
   * Fire-and-forget today-only sync for staff screens.
   * At most one successful AUTO TODAY per club per Moscow day.
   * Skips night window and when another sync is already RUNNING.
   * Fast-path checks avoid reclaimOrphan on every list GET.
   */
  ensureFreshToday(clubId: string): void {
    void this.ensureFreshTodayAsync(clubId).catch((err) => {
      this.logger.warn(
        `ensureFreshToday ${clubId}: ${err instanceof Error ? err.message : err}`,
      );
    });
  }

  private async ensureFreshTodayAsync(clubId: string): Promise<void> {
    if (isMoscowNightWindow()) return;

    const today = moscowDayKey();
    // Fast path: already have a good TODAY run finished on this Moscow day.
    const lastOk = await this.prisma.clubSyncRun.findFirst({
      where: {
        clubId,
        profile: ClubSyncProfile.TODAY,
        status: {
          in: [ClubSyncRunStatus.SUCCESS, ClubSyncRunStatus.PARTIAL],
        },
        finishedAt: { not: null },
      },
      orderBy: { finishedAt: 'desc' },
    });
    if (lastOk?.finishedAt && moscowDayKey(lastOk.finishedAt) === today) {
      return;
    }

    // LIGHT/FULL already covered today — skip extra TODAY (trainers open schedule
    // after hourly; afternoon freshness stays on the next LIGHT).
    const lastBroad = await this.prisma.clubSyncRun.findFirst({
      where: {
        clubId,
        profile: { in: [ClubSyncProfile.LIGHT, ClubSyncProfile.FULL] },
        status: {
          in: [ClubSyncRunStatus.SUCCESS, ClubSyncRunStatus.PARTIAL],
        },
        finishedAt: { not: null },
      },
      orderBy: { finishedAt: 'desc' },
    });
    if (
      lastBroad?.finishedAt &&
      moscowDayKey(lastBroad.finishedAt) === today
    ) {
      return;
    }

    // Fast path: recent FAILED/PARTIAL — do not reclaim on every screen open.
    const lastAny = await this.prisma.clubSyncRun.findFirst({
      where: {
        clubId,
        profile: ClubSyncProfile.TODAY,
        status: {
          in: [
            ClubSyncRunStatus.SUCCESS,
            ClubSyncRunStatus.PARTIAL,
            ClubSyncRunStatus.FAILED,
          ],
        },
        finishedAt: { not: null },
      },
      orderBy: { finishedAt: 'desc' },
    });
    if (
      lastAny?.finishedAt &&
      (lastAny.status === ClubSyncRunStatus.FAILED ||
        lastAny.status === ClubSyncRunStatus.PARTIAL) &&
      Date.now() < lastAny.finishedAt.getTime() + TODAY_FAILURE_COOLDOWN_MS
    ) {
      return;
    }

    await this.reclaimOrphan(clubId, { aggressive: true });
    const running = await this.getRunning(clubId);
    if (running) return;

    await this.start(clubId, {
      trigger: ClubSyncTrigger.AUTO,
      profile: ClubSyncProfile.TODAY,
    });
  }

  /**
   * Try to start a sync. Returns immediately; work runs in background.
   * DB partial unique on RUNNING(clubId) is the real lock.
   */
  async start(
    clubId: string,
    opts: {
      trigger: ClubSyncTrigger;
      profile: ClubSyncProfile;
      userId?: string | null;
      /** Skip cooldown / night checks (used by nightly scheduler). */
      force?: boolean;
    },
  ): Promise<StartSyncResult> {
    await this.reclaimOrphan(clubId, { aggressive: true });

    const running = await this.getRunning(clubId);
    if (running) {
      return {
        status: 'running',
        runId: running.id,
        startedAt: running.startedAt.toISOString(),
        triggeredByUserId: running.triggeredByUserId,
      };
    }

    if (!opts.force && opts.trigger === ClubSyncTrigger.MANUAL) {
      if (isMoscowNightWindow()) {
        return {
          status: 'cooldown',
          until: new Date(Date.now() + 60_000).toISOString(),
          reason: 'night_window',
        };
      }
      const last = await this.lastSuccessfulManual(clubId);
      if (last?.finishedAt) {
        const until = last.finishedAt.getTime() + MANUAL_COOLDOWN_MS;
        if (Date.now() < until) {
          return {
            status: 'cooldown',
            until: new Date(until).toISOString(),
            reason: 'manual_cooldown',
          };
        }
      }
    }

    const nightKey =
      opts.trigger === ClubSyncTrigger.NIGHTLY ? moscowDayKey() : null;

    if (nightKey) {
      // Truncated-by-04:00 PARTIAL (legacy) must not block catch-up / retry.
      await this.prisma.clubSyncRun.updateMany({
        where: {
          clubId,
          nightKey,
          status: ClubSyncRunStatus.PARTIAL,
          lastError: { contains: 'Night window ended' },
        },
        data: { nightKey: null },
      });
      // Only SUCCESS/PARTIAL count as "done tonight". FAILED (incl. orphan)
      // must not block retry — free their nightKey for @@unique([clubId, nightKey]).
      const existingNight = await this.prisma.clubSyncRun.findFirst({
        where: {
          clubId,
          nightKey,
          status: {
            in: [ClubSyncRunStatus.SUCCESS, ClubSyncRunStatus.PARTIAL],
          },
        },
      });
      if (existingNight) {
        return { status: 'already_nightly', nightKey };
      }
      await this.prisma.clubSyncRun.updateMany({
        where: {
          clubId,
          nightKey,
          status: ClubSyncRunStatus.FAILED,
        },
        data: { nightKey: null },
      });
    }

    let run;
    try {
      run = await this.prisma.clubSyncRun.create({
        data: {
          clubId,
          trigger: opts.trigger,
          profile: opts.profile,
          status: ClubSyncRunStatus.RUNNING,
          triggeredByUserId: opts.userId ?? null,
          nightKey,
          heartbeatAt: new Date(),
          steps: [],
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const again = await this.getRunning(clubId);
        if (again) {
          return {
            status: 'running',
            runId: again.id,
            startedAt: again.startedAt.toISOString(),
            triggeredByUserId: again.triggeredByUserId,
          };
        }
        if (nightKey) {
          return { status: 'already_nightly', nightKey };
        }
      }
      throw err;
    }

    // Register before scheduling execute so boot/status reclaim cannot race.
    this.activeRunIds.add(run.id);
    void this.execute(run.id, clubId, opts.profile, opts.trigger).catch(
      (err) => {
        this.logger.error(
          `Club sync execute unhandled club=${clubId} run=${run.id}`,
          err instanceof Error ? err.stack : err,
        );
      },
    );
    return { status: 'started', runId: run.id };
  }

  private async execute(
    runId: string,
    clubId: string,
    profile: ClubSyncProfile,
    trigger: ClubSyncTrigger,
  ) {
    this.activeRunIds.add(runId);
    const steps: SyncStepResult[] = [];
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    const stopHeartbeat = () => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    };

    heartbeatTimer = setInterval(() => {
      void this.prisma.clubSyncRun
        .update({
          where: { id: runId },
          data: { heartbeatAt: new Date() },
        })
        .catch(() => undefined);
    }, HEARTBEAT_MS);

    try {
      const today = moscowDayKey();
      const isFull = profile === ClubSyncProfile.FULL;
      const isToday = profile === ClubSyncProfile.TODAY;
      const deadline =
        Date.now() +
        (isFull
          ? FULL_RUN_BUDGET_MS
          : isToday
            ? TODAY_RUN_BUDGET_MS
            : LIGHT_RUN_BUDGET_MS);

      const schedFrom = today;
      const schedTo = isToday
        ? today
        : addMoscowDays(
            today,
            isFull ? GROUP_SCHEDULE_HORIZON_DAYS : LIGHT_GROUP_ROSTER_AHEAD_DAYS,
          );
      // LIGHT: class-sessions −5d…+5d — SPA/salon write-offs are often
      // posted or backdated a few days later; −1 left recent visits out of
      // Контроль/ЗП until FULL. Hall visits stay on a tighter window.
      const classFrom = isToday
        ? today
        : isFull
          ? undefined
          : addMoscowDays(today, -LIGHT_CLASS_SESSIONS_LOOKBACK_DAYS);
      const classTo = isToday
        ? today
        : isFull
          ? undefined
          : addMoscowDays(today, LIGHT_GROUP_ROSTER_AHEAD_DAYS);
      const visitsFrom = isToday
        ? today
        : isFull
          ? undefined
          : addMoscowDays(today, -1);
      const visitsTo = isToday
        ? today
        : isFull
          ? undefined
          : addMoscowDays(today, 1);

      const runStep = async (
        resource: string,
        fn: () => Promise<{ rows?: number; from?: string; to?: string }>,
      ) => {
        // Night window only gates *starting* a NIGHTLY run (scheduler). Once
        // started, finish within FULL_RUN_BUDGET_MS — aborting at 04:00 left
        // PARTIAL + nightKey and blocked same-night retry / catch-up.
        const remaining = deadline - Date.now();
        if (remaining < MIN_STEP_BUDGET_MS) {
          steps.push({
            resource,
            skipped: true,
            error: 'Run budget exceeded',
          });
          await this.prisma.clubSyncRun.update({
            where: { id: runId },
            data: { steps, heartbeatAt: new Date() },
          });
          return;
        }
        try {
          let timeoutId: ReturnType<typeof setTimeout> | undefined;
          const work = fn();
          // If budget wins the race, a late reject from work must not crash Nest.
          void work.catch(() => undefined);
          const res = await Promise.race([
            work,
            new Promise<never>((_, reject) => {
              timeoutId = setTimeout(
                () =>
                  reject(
                    new Error(
                      `Step timed out (run budget, ${Math.round(remaining / 1000)}s left)`,
                    ),
                  ),
                remaining,
              );
            }),
          ]).finally(() => {
            if (timeoutId !== undefined) clearTimeout(timeoutId);
          });
          steps.push({
            resource,
            from: res.from,
            to: res.to,
            rows: res.rows ?? 0,
          });
          await this.prisma.clubSyncRun.update({
            where: { id: runId },
            data: { steps, heartbeatAt: new Date() },
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.error(
            `Sync step ${resource} failed club=${clubId}: ${msg}`,
          );
          steps.push({ resource, error: msg });
          await this.prisma.clubSyncRun.update({
            where: { id: runId },
            data: { steps, heartbeatAt: new Date() },
          });
        }
      };

      if (isToday) {
        await runStep('class_sessions', async () => {
          const r = await this.classSessions.syncClub(clubId, {
            from: today,
            to: today,
          });
          if (r.endpointMissing) {
            throw new Error('GET /v1/class-sessions not published (1C)');
          }
          return {
            rows: r.sessionsUpserted,
            from: r.from,
            to: r.to,
          };
        });

        await runStep('hall_visits', async () => {
          const r = await this.hallVisits.syncClub(clubId, {
            from: today,
            to: today,
          });
          if (r.endpointMissing) {
            throw new Error('GET /v1/visits (club) not published (1C)');
          }
          return { rows: r.upserted, from: r.from, to: r.to };
        });

        await runStep('schedule_slots', async () => {
          const r = await this.scheduleSlots.syncClub(clubId, {
            from: today,
            to: today,
          });
          return { rows: r.upserted, from: r.from, to: r.to };
        });
      } else {
        const runClassSessions = async () => {
          // LIGHT: −5…+5 + open FitGO booking days (admin cancel in 1C →
          // clear GroupClassBooking). Must run early — sales/revenue often
          // burn the LIGHT budget before the near window finishes.
          // FULL: operational window via syncClub() when classFrom/to unset.
          const r =
            isFull || !classFrom || !classTo
              ? await this.classSessions.syncClub(clubId, {
                  from: classFrom,
                  to: classTo,
                })
              : await this.classSessions.syncClubOpenBookingDays(clubId, {
                  nearFrom: classFrom,
                  nearTo: classTo,
                });
          if (r.endpointMissing) {
            throw new Error('GET /v1/class-sessions not published (1C)');
          }
          return {
            rows: r.sessionsUpserted,
            from: r.from,
            to: r.to,
          };
        };

        const runHallVisits = async () => {
          const r = await this.hallVisits.syncClub(clubId, {
            from: visitsFrom,
            to: visitsTo,
          });
          if (r.endpointMissing) {
            throw new Error('GET /v1/visits (club) not published (1C)');
          }
          return { rows: r.upserted, from: r.from, to: r.to };
        };

        const runScheduleSlots = async () => {
          const r = await this.scheduleSlots.syncClub(clubId, {
            from: schedFrom,
            to: schedTo,
          });
          return { rows: r.upserted, from: r.from, to: r.to };
        };

        // LIGHT: ops first (Контроль / расписание), then heavy sales.
        // FULL: sales/revenue first (60d), then class_sessions + visits/slots.
        if (!isFull) {
          await runStep('class_sessions', runClassSessions);
          await runStep('hall_visits', runHallVisits);
          await runStep('schedule_slots', runScheduleSlots);
        }

        await runStep('admin_sales', async () => {
          if (isFull) {
            // 60-day lookback — late/free 1C lines (e.g. :free bio) outside
            // the LIGHT 2-day overlap must still land in ClubRevenueEntry.
            const r = await this.salesSync.syncClub(clubId, 'full');
            return { rows: r.upserted, from: r.from, to: r.to };
          }
          const r = await this.salesSync.syncClubQuick(clubId);
          return { rows: r.upserted, from: r.from, to: r.to };
        });

        await runStep('club_revenue', async () => {
          if (isFull) {
            const r = await this.revenueSync.syncClub(clubId, 'full');
            return { rows: r.upserted, from: r.from, to: r.to };
          }
          const r = await this.revenueSync.syncClubQuick(clubId);
          return { rows: r.upserted, from: r.from, to: r.to };
        });

        if (isFull) {
          await runStep('class_sessions', runClassSessions);
          await runStep('hall_visits', runHallVisits);
          await runStep('schedule_slots', runScheduleSlots);
        }

        // Full: ~1.5 months so «ЗП по тренерам» can fall back to DB when live 1C is slow.
        const ptFrom = isFull
          ? addMoscowDays(today, -45)
          : addMoscowDays(today, -1);
        const ptTo = today;

        await runStep('trainer_pt_sales', async () => {
          const r = await this.ptSales.syncClub(clubId, {
            from: ptFrom,
            to: ptTo,
          });
          return { rows: r.upserted, from: r.from, to: r.to };
        });

        await runStep('members_summary', async () => {
          const r = await this.membersSummary.syncClub(clubId, {
            from: addMoscowDays(today, isFull ? -31 : -7),
            to: today,
          });
          return { rows: r.upserted, from: r.from, to: r.to };
        });

        await runStep('client_registrations', async () => {
          const existing = await this.prisma.clubClientRegistration.count({
            where: { clubId },
          });
          const forceBackfill = isFull || existing === 0;
          const r = await this.clientRegistrations.syncClub(clubId, {
            forceBackfill,
          });
          // Soft skip until Analytics template is published — do not fail the run.
          return {
            rows: r.upserted,
            from: r.from,
            to: r.to,
            skipped: r.endpointMissing || undefined,
            error: r.endpointMissing
              ? 'GET /v1/clients/registered not published (1C)'
              : undefined,
          };
        });

        if (isFull) {
          await runStep('specialist_debts', async () => {
            const r = await this.specialistDebts.syncClub(clubId, {
              from: ptFrom,
              to: ptTo,
            });
            return { rows: r.upserted, from: r.from, to: r.to };
          });

          await runStep('membership_snapshots', async () => {
            const r = await this.memberships.syncClub(clubId, {
              limit: MEMBERSHIP_LIMITS.FULL,
            });
            return { rows: r.upserted };
          });

          await runStep('admin_tasks', async () => {
            const adminTasks = this.moduleRef.get(AdminTasksSchedulerService, {
              strict: false,
            });
            if (!adminTasks?.generateForClub) {
              return { rows: 0 };
            }
            const club = await this.prisma.club.findUnique({
              where: { id: clubId },
              select: { externalId: true },
            });
            const r = await adminTasks.generateForClub(
              clubId,
              club?.externalId ?? null,
              today,
            );
            return {
              rows:
                (r?.debt ?? 0) +
                (r?.membership ?? 0) +
                (r?.installment ?? 0) +
                (r?.birthday ?? 0) +
                (r?.confirmation ?? 0) +
                (r?.ptNoPerformer ?? 0),
            };
          });

          await runStep('discrepancy_tasks', async () => {
            const discrepancyTasks = this.moduleRef.get(
              DiscrepancyTasksService,
              { strict: false },
            );
            if (!discrepancyTasks?.runAuto) {
              return { rows: 0 };
            }
            const r = await discrepancyTasks.runAuto(clubId);
            return { rows: r.created };
          });

          await runStep('provided_discounts', async () => {
            const { PricingAnalyticsService } = await import(
              '../analytics/pricing-analytics.service'
            );
            const pricing = this.moduleRef.get(PricingAnalyticsService, {
              strict: false,
            });
            if (!pricing?.syncDiscountMonthsForClub) {
              return { rows: 0 };
            }
            const thisMonth = today.slice(0, 7);
            const prevDay = addMoscowDays(today, -32);
            const prevMonth = prevDay.slice(0, 7);
            const months = [...new Set([prevMonth, thisMonth])];
            const r = await pricing.syncDiscountMonthsForClub(clubId, months);
            if (r.error) {
              throw new Error(r.error);
            }
            return { rows: r.rows, from: months[0], to: months[months.length - 1] };
          });
        }

        // Warm installments cache so analytics does not cold-hit 1C.
        try {
          const { ClubAnalyticsService } = await import(
            '../analytics/club-analytics.service'
          );
          const clubAnalytics = this.moduleRef.get(ClubAnalyticsService, {
            strict: false,
          });
          clubAnalytics?.warmInstallmentsCache?.(clubId);
        } catch {
          /* analytics module may be unavailable in tests */
        }
      }

      const failed = steps.filter((s) => s.error && !s.skipped);
      const skipped = steps.filter((s) => s.skipped);
      const status =
        failed.length === 0 && skipped.length === 0
          ? ClubSyncRunStatus.SUCCESS
          : failed.length === steps.length
            ? ClubSyncRunStatus.FAILED
            : ClubSyncRunStatus.PARTIAL;

      const firstIssue = failed[0] ?? skipped[0];
      const lastError = firstIssue?.error
        ? `${firstIssue.resource}: ${firstIssue.error}`
        : null;

      stopHeartbeat();
      await this.prisma.clubSyncRun.update({
        where: { id: runId },
        data: {
          status,
          finishedAt: new Date(),
          heartbeatAt: new Date(),
          steps,
          lastError,
          // Free night slot so cron can retry a total failure before 04:00.
          ...(status === ClubSyncRunStatus.FAILED ? { nightKey: null } : {}),
        },
      });
      this.logger.log(
        `Club sync ${clubId} ${profile}/${trigger} → ${status} (${steps.length} steps)`,
      );
    } catch (err) {
      stopHeartbeat();
      const msg = err instanceof Error ? err.message : String(err);
      await this.prisma.clubSyncRun.update({
        where: { id: runId },
        data: {
          status: ClubSyncRunStatus.FAILED,
          finishedAt: new Date(),
          lastError: msg,
          steps,
          nightKey: null,
        },
      });
      this.logger.error(`Club sync ${clubId} crashed: ${msg}`);
    } finally {
      stopHeartbeat();
      this.activeRunIds.delete(runId);
    }
  }
}

export { MANUAL_COOLDOWN_MS };
