import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminTaskStatus,
  AvailabilityBlockStatus,
  GroupClassBookingStatus,
  OnexClassKind,
  OnexClassMemberAttendance,
  OnexClassStatus,
  PersonalBookingOrigin,
  PersonalBookingStatus,
  Prisma,
  Role,
  ServicePaymentStatus,
  ServicePerformanceStatus,
  ServicePresenceStatus,
  ServiceUsageStatus,
  SessionApprovalKind,
  SessionRemarkKind,
  SessionRemarkStatus,
  SpaBookingOrigin,
  SpaBookingStatus,
  SpaOneCLinkStatus,
  SpaPaymentType,
  VisitSource,
  VisitVerification,
} from '@prisma/client';
import { requireClubId } from '../auth/require-club-id';
import { ClubRevenueSyncService } from '../admin-sales/club-revenue-sync.service';
import { ClassSessionsSyncService } from '../class-sync/class-sessions-sync.service';
import { TrainerPtSalesSyncService } from '../club-sync/trainer-pt-sales-sync.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  filterControlByHall,
  fitgoSessionKey,
  groupApprovalLabelRu,
  groupApprovalPayrollEligible,
  groupApprovalPhase,
  classifyPtSessionOrigin,
  extractPackDateIsoFromBasis,
  inferPaymentFromBasis,
  inferPayTag,
  isPlaceholderClassEmployeeName,
  mapOnexStatusToControl,
  normalizeClassEmployeeName,
  onexSessionKey,
  parseSessionKey,
  saleSessionKey,
  sessionApprovalLabelRu,
  sessionApprovalPhase,
  humanDocumentNumber,
  isMultiVisitPackSale,
  isPaidVisitGroupSession,
  isServiceBlockPackageName,
  isSpaAllSportsBioimpedance,
  isSpaLikeSessionTitle,
  isSpaStaffTimeBlock,
  isMembershipIncludedSpaTitle,
  membershipNameFromPaymentBasis,
  resolvePackageUnitPriceMinor,
  SPA_BOOKING_EXCLUDE_TIME_BLOCK,
  spaSettlementLabelRu,
  type BookingControlDetail,
  type BookingControlHistoryEvent,
  type BookingControlKind,
  type BookingControlListItem,
  type BookingControlMember,
  type BookingControlPayTag,
  type BookingControlPayment,
  type BookingControlRemark,
  type BookingControlSource,
  type BookingControlStatus,
  type GroupApprovalPendingTask,
  type GroupApprovalPhase,
  type GroupClassApprovalInfo,
  type SessionApprovalPhase,
  type PtLinkHint,
  type SpaLinkHint,
  type SpaSettlementInfo,
  type SpecialistServiceDebt,
  UserRole,
} from '@fitgo/shared-types';
import {
  canonicalPtDocId,
  expandTakenPtDocIds,
  filterPtSaleCandidatesByLastNameSameDay,
  isUniqueSameDayPtPair,
  matchPtDocument,
  PT_DOC_LOOKAHEAD_DAYS,
  PT_DOC_LOOKBACK_DAYS,
  rankPtSaleCandidates,
  type PtSaleCandidate,
} from './pt-document-match';
import type { JwtPayload } from '../auth/jwt.strategy';
import {
  clubRevenueHasPaidMoney,
  clubRevenueIsDebtWriteOff,
  dropPrePayOnPaymentEpochPtSales,
  isExcludedFromPtBookingControl,
  isGymFloorSessionTitle,
  isHiddenFromTrainerBookingControl,
  isSolariumSessionTitle,
  loadTrainerPtSalesFromRevenue,
  mergeTrainerPtSaleRows,
  overlayPtSaleDebtFromRevenue,
  overlayPtSalePaidFromRevenue,
  saleDocumentIdFromPtExternalId,
  type TrainerPtSaleRow,
} from '../admin-sales/trainer-pt-sales-from-revenue';
import {
  buildPacksSameDayMap,
  loadSpaBlockSales,
  resolveSpaBlockUnitPrice,
  resolveSpaCatalogUnitMinor,
} from '../payroll/spa-block-unit-price';
import { sessionMatchesFlag } from '../discrepancies/discrepancies-predicates';
import { ClientPhoneLookupService } from '../common/client-phone-lookup.service';
import { PtClientCardService } from '../common/pt-client-card.service';
import {
  isCompleteBelarusMobile,
  normalizePhone,
} from '../common/phone.util';
import { FitnessService } from '../fitness/fitness.service';
import { matchOnexToScheduleSlots } from '../club-schedule/trainer-schedule.helpers';
import { SessionApprovalService } from './session-approval.service';
import { ManagerOriginTasksService } from '../admin-tasks/manager-origin-tasks.service';
import {
  canClubTrainerDeletePtBooking,
  isPersonalPtBooking,
} from '../trainer/pt-flow.util';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { allocateStaffLogin } from '../auth/staff-login';
import { preferredSaleBasisId } from '../admin-sales/payment-basis-products';
import {
  awaitingPaymentLabel,
  buildSpaDayMergePairs,
  clientMatchesSale,
  collapseSpaSalesByLine,
  debtSearchWindow,
  autoSaleAsHint,
  filterSpaSaleLinkRows,
  idsMatch,
  isSpaPersonalAccountNoise,
  isSpaSaleLinkableOperation,
  nomenclatureMatches,
  performerMatchesBooking,
  matchSpaSale,
  matchSpaVisitByDay,
  minskDayKey,
  normalizeLabel,
  paidSaleSettlementLabel,
  pickBestServiceByDuration,
  pickCollapsedSpaSaleForLink,
  preferredServiceDurationMin,
  saleAmountMajor,
  saleIsComplimentaryPartner,
  saleIsPaid,
  saleIsSpaLinkCandidate,
  saleLineTotalMajor,
  salePaymentStatus,
  saleSearchWindow,
  saleTakenBlocksSpaLink,
  spaAnchoredLineKeys,
  spaRetailLineHasAnchor,
  spaSaleLineKey,
  namesMatch,
  OTHER_PERFORMER_SETTLEMENT_LABEL,
  serviceNamesMatch,
  serviceNamesMatchForSaleLink,
  toSaleCandidate,
  type SpaBookingMatchInput,
  type SpaOnexCandidate,
  type SpaSaleCandidate,
} from './spa-document-match';
import {
  formatMinskDayShort,
  minskDayBoundsUtc,
  pickEarliestCleanSpaJournalSlot,
} from './spa-journal-slot';

type ListFilters = {
  from: string;
  to: string;
  kind?: BookingControlKind | 'ALL';
  performerId?: string;
  /** When set, only sessions for this performer (own view). */
  restrictPerformerId?: string;
  status?: BookingControlStatus | 'ALL';
  needsReview?: boolean;
  payment?: 'PAID' | 'DEBT' | 'GIFT' | 'ALL';
  /** Optional payTag filter (e.g. SALE / PACKAGE from analytics drill-down). */
  payTag?: string;
  /** Discrepancy deep-link: EXPIRING_PACKAGE | LATE_ADD */
  flag?: 'EXPIRING_PACKAGE' | 'LATE_ADD';
  /** Reformer hall (room/title). */
  hall?: 'REFORMER';
  /** Personal reformer PT only. */
  reformer?: 'personal';
  /** Skip live 1C PT-sales fetch (dashboard KPI / counts). */
  skipExternal?: boolean;
  /** Substring match on clientName (case-insensitive). */
  client?: string;
  /** Exact FitGO client id, or same normalized FIO for guest rows. */
  clientId?: string;
  /** SPA rows not yet linked to 1C (source FITGO). */
  notIn1c?: boolean;
  /** 1C SPA visits with no FitGO journal booking. */
  missingJournal?: boolean;
  /**
   * Drop these kinds after build (trainer own view: SPA / SOLARIUM).
   * Admin / manager / super-admin lists omit this — solarium stays visible.
   */
  excludeKinds?: BookingControlKind[];
  /**
   * Hide FitGO PT with personal («Тренер клуб») ledger flow.
   * Admin list: true. Super-admin / manager analytics: false (tag instead).
   */
  hidePersonalPt?: boolean;
};

@Injectable()
export class BookingControlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fitness: FitnessService,
    private readonly phoneLookup: ClientPhoneLookupService,
    private readonly cards: PtClientCardService,
    private readonly classSessions: ClassSessionsSyncService,
    private readonly trainerPtSalesSync: TrainerPtSalesSyncService,
    private readonly clubRevenueSync: ClubRevenueSyncService,
    private readonly sessionApproval: SessionApprovalService,
    private readonly managerTasks: ManagerOriginTasksService,
  ) {}

  /**
   * Block write-off with an empty package amount: unit = sale total / N.
   * 1C leaves packageAmount empty; the money is on the massage sale.
   */
  private async spaBlockUnitBySessionId(
    clubId: string,
    sessions: Array<{
      id: string;
      title: string;
      kind: string;
      startAt: Date;
      serviceExternalId: string | null;
      members: Array<{
        cancelled: boolean;
        clientName: string;
        paymentBasis: string | null;
        packageDocId: string | null;
        packageAmountMinor: number | null;
        packageQty: number | null;
      }>;
    }>,
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const pending = sessions.filter((s) => {
      if (s.kind !== 'SPA' && !isSpaLikeSessionTitle(s.title)) return false;
      const m = s.members.find((x) => !x.cancelled) ?? s.members[0];
      if (!m?.clientName) return false;
      if ((m.packageAmountMinor ?? 0) > 0) return false;
      return (
        classifyPtSessionOrigin({
          paymentBasis: m.paymentBasis,
          sessionTitle: s.title,
          packageQty: m.packageQty,
        }) === 'BLOCK'
      );
    });
    if (!pending.length) return out;

    let from = pending[0]!.startAt;
    let to = pending[0]!.startAt;
    for (const s of pending) {
      if (s.startAt < from) from = s.startAt;
      if (s.startAt > to) to = s.startAt;
    }
    const sales = await loadSpaBlockSales(this.prisma, clubId, from, to);
    const packsSameDay = buildPacksSameDayMap(
      pending.flatMap((s) => s.members),
    );
    const catalogCache = new Map<string, number | undefined>();
    for (const s of pending) {
      const m = s.members.find((x) => !x.cancelled) ?? s.members[0]!;
      const ext = (s.serviceExternalId ?? '').trim();
      let catalog = catalogCache.get(ext);
      if (catalog === undefined && !catalogCache.has(ext)) {
        catalog = await resolveSpaCatalogUnitMinor(this.prisma, clubId, {
          serviceExternalId: ext || null,
        });
        catalogCache.set(ext, catalog);
      }
      const clientKey = `${m.clientName
        .trim()
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/\s+/g, ' ')}|${extractPackDateIsoFromBasis(m.paymentBasis) ?? ''}`;
      const match = resolveSpaBlockUnitPrice({
        sales,
        clientName: m.clientName,
        paymentBasis: m.paymentBasis,
        sessionTitle: s.title,
        packsSameDay: packsSameDay.get(clientKey) ?? 1,
        catalogUnitMinor: catalog,
        serviceExternalId: ext || null,
      });
      if (match && match.unitPriceMinor > 0) {
        out.set(s.id, match.unitPriceMinor);
      }
    }
    return out;
  }

  async list(
    clubId: string,
    filters: ListFilters,
  ): Promise<BookingControlListItem[]> {
    const fromD = new Date(`${filters.from}T00:00:00`);
    const toD = new Date(`${filters.to}T23:59:59.999`);
    if (Number.isNaN(fromD.getTime()) || Number.isNaN(toD.getTime())) {
      throw new BadRequestException('Некорректные даты from/to');
    }

    const kindFilter =
      filters.kind && filters.kind !== 'ALL'
        ? (filters.kind as OnexClassKind)
        : undefined;

    const performerFilterId =
      filters.restrictPerformerId ?? filters.performerId;

    let performerCodes: string[] = [];
    let performerName: string | undefined;
    let performerUser: { firstName: string; lastName: string } | undefined;
    /** FitGO user id when filter resolved to a staff user (not a raw 1C code). */
    let fitgoPerformerUserId: string | undefined;
    if (performerFilterId) {
      const u = await this.prisma.user.findFirst({
        where: { id: performerFilterId, clubId },
      });
      const codeSet = new Set<string>();
      if (u) {
        fitgoPerformerUserId = u.id;
        performerUser = { firstName: u.firstName, lastName: u.lastName };
        for (const raw of [u.externalId, u.employeeCode]) {
          const t = raw?.trim();
          if (!t) continue;
          codeSet.add(t);
          const stripped = t.replace(/^0+/, '');
          if (stripped) codeSet.add(stripped);
        }
        performerName = `${u.lastName} ${u.firstName}`.trim();
      } else {
        // Deep-link from Нестыковки: 1C employeeExternalId for staff not in FitGO.
        const ext = performerFilterId.trim();
        if (!ext) return [];
        codeSet.add(ext);
        const stripped = ext.replace(/^0+/, '');
        if (stripped) codeSet.add(stripped);
      }
      performerCodes = [...codeSet];
    }

    const wantPtSales = !kindFilter || kindFilter === OnexClassKind.PT;
    const wantSpaSales = !kindFilter || kindFilter === OnexClassKind.SPA;

    const items: BookingControlListItem[] = [];
    const matchedPtIds = new Set<string>();
    const matchedSpaIds = new Set<string>();

    // Parallel DB + optional 1C sales (was sequential; sales alone can take seconds).
    const [onex, openRemarks, staffByExt, allPt, allSpa, ptSales] =
      await Promise.all([
        this.prisma.onexClassSession.findMany({
          where: {
            clubId,
            isActive: true,
            startAt: { gte: fromD, lte: toD },
            // SPA filter also pulls PT: 1C often tags massage as PT until re-sync.
            ...(kindFilter
              ? kindFilter === OnexClassKind.SPA
                ? {
                    kind: {
                      in: [OnexClassKind.SPA, OnexClassKind.PT],
                    },
                  }
                : { kind: kindFilter }
              : {}),
            ...(performerFilterId
              ? performerCodes.length > 0 || performerName
                ? {
                    OR: [
                      ...performerCodes.map((c) => ({
                        employeeExternalId: c,
                      })),
                      ...(performerName
                        ? [
                            { employeeName: performerName },
                            ...(performerUser
                              ? [
                                  {
                                    employeeName: {
                                      startsWith: `${performerUser.lastName} ${performerUser.firstName}`,
                                    },
                                  },
                                  {
                                    employeeName: {
                                      startsWith: `${performerUser.firstName} ${performerUser.lastName}`,
                                    },
                                  },
                                ]
                              : []),
                          ]
                        : []),
                    ],
                  }
                : { employeeExternalId: '__none__' }
              : {}),
          },
          include: { members: true },
          orderBy: { startAt: 'desc' },
        }),
        this.prisma.sessionRemark.findMany({
          where: {
            clubId,
            status: SessionRemarkStatus.OPEN,
          },
          select: { sessionKey: true },
        }),
        this.loadStaffMap(clubId),
        this.prisma.personalTrainingBooking.findMany({
          where: {
            trainer: { clubId },
            status: { not: PersonalBookingStatus.CANCELLED },
            startAt: { gte: fromD, lte: toD },
            ...(fitgoPerformerUserId
              ? { trainerId: fitgoPerformerUserId }
              : performerFilterId
                ? { id: { in: [] } }
                : {}),
          },
          include: {
            client: true,
            trainer: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                externalId: true,
                employeeCode: true,
                trainerClub: true,
                trainerStaff: true,
              },
            },
          },
        }),
        this.prisma.spaBooking.findMany({
          where: {
            clubId,
            status: { not: SpaBookingStatus.CANCELLED },
            startAt: { gte: fromD, lte: toD },
            ...SPA_BOOKING_EXCLUDE_TIME_BLOCK,
            ...(fitgoPerformerUserId
              ? { specialistId: fitgoPerformerUserId }
              : performerFilterId
                ? { id: { in: [] } }
                : {}),
          },
          include: { client: true, specialist: true, service: true },
        }),
        // Always DB (club-sync / refreshFrom1c). skipExternal kept for callers
        // that historically meant «no live 1C» — fetchTrainerPtSales is DB-only.
        wantPtSales
          ? this.fetchTrainerPtSales(clubId, filters.from, filters.to)
          : Promise.resolve([] as SpecialistServiceDebt[]),
      ]);
    const openKeys = new Set(openRemarks.map((r) => r.sessionKey));
    const spaBlockUnitBySession = await this.spaBlockUnitBySessionId(
      clubId,
      onex,
    );

    for (const s of onex) {
      let kind = s.kind as BookingControlKind;
      // 1C Control tags massage / bioimpedance as PT — show and rank as SPA.
      if (kind === 'PT' && isSpaLikeSessionTitle(s.title)) {
        kind = 'SPA';
      }
      // Солярий / тренажёрный зал не смешиваем с ПТ (отдельный kind SOLARIUM остаётся).
      if (kind === 'PT' && isExcludedFromPtBookingControl(s.title)) {
        continue;
      }
      // GROUP «Тренажерный зал» — только аналитика посещений, без контроля/ЗП-подтверждения.
      if (kind === 'GROUP' && isGymFloorSessionTitle(s.title)) {
        continue;
      }
      if (kindFilter && kind !== (kindFilter as BookingControlKind)) {
        continue;
      }
      const sessionKey = onexSessionKey(s.externalId);
      const status = mapOnexStatusToControl(s.status);
      const performerId =
        (s.employeeExternalId && staffByExt.get(s.employeeExternalId)?.id) ||
        s.employeeExternalId?.trim() ||
        undefined;

      const primaryMember = s.members.find((m) => !m.cancelled) ?? s.members[0];
      const payment =
        kind === 'GROUP'
          ? ('N_A' as BookingControlPayment)
          : inferPaymentFromBasis(primaryMember?.paymentBasis);
      const payTag =
        kind === 'PT' || kind === 'SPA'
          ? inferPayTag({
              paySource: primaryMember?.paySource,
              payment,
              source: '1C',
            })
          : undefined;

      let fitgoBookingId: string | undefined;
      let fitgoClientId: string | undefined;
      if (kind === 'PT') {
        const hit = this.matchPtInMemory(
          allPt,
          {
            externalId: s.externalId,
            number: s.number,
            startAt: s.startAt,
            employeeExternalId: s.employeeExternalId,
            employeeName: s.employeeName,
            members: s.members.map((m) => ({
              externalId: m.externalId,
              clientName: m.clientName,
            })),
          },
          primaryMember?.externalId,
        );
        if (hit) {
          fitgoBookingId = hit.id;
          fitgoClientId = hit.clientId;
          matchedPtIds.add(hit.id);
        }
      } else if (kind === 'SPA') {
        const hit = this.matchSpaInMemory(allSpa, s, primaryMember?.externalId);
        if (hit) {
          fitgoBookingId = hit.id;
          fitgoClientId = hit.clientId ?? undefined;
          matchedSpaIds.add(hit.id);
        }
      }

      const memberSnapshot: BookingControlMember[] = s.members.map((m) => ({
        externalId: m.externalId,
        clientName: m.clientName,
        attendance: (m.cancelled
          ? 'CANCELLED'
          : m.attendance) as BookingControlMember['attendance'],
        paymentBasis: m.paymentBasis ?? undefined,
      }));
      if (kind === 'GROUP') {
        this.promoteGroupAttendanceFromHeader(
          memberSnapshot,
          s.headerAttendedCount ?? 0,
          s.status,
        );
      }
      const paidArrived =
        kind !== 'GROUP' && this.paymentImpliesArrived(payment);
      const counts =
        kind === 'GROUP'
          ? this.attendanceCounts(
              memberSnapshot,
              Math.max(s.attendedCount ?? 0, s.headerAttendedCount ?? 0),
            )
          : memberSnapshot.length
            ? this.attendanceCounts(
                memberSnapshot,
                paidArrived ? 1 : 0,
              )
            : this.singleClientCounts(status, {
                arrived:
                  memberSnapshot.some((m) => m.attendance === 'ATTENDED') ||
                  paidArrived ||
                  undefined,
              });

      items.push({
        sessionKey,
        kind,
        source: '1C',
        title: s.title,
        startAt: s.startAt.toISOString(),
        endAt: s.endAt?.toISOString(),
        status,
        performerName: normalizeClassEmployeeName(s.employeeName) || '—',
        performerId: normalizeClassEmployeeName(s.employeeName)
          ? performerId
          : undefined,
        clientName:
          kind === 'GROUP'
            ? undefined
            : primaryMember?.clientName ?? '—',
        clientId: fitgoClientId,
        roomTitle: s.roomTitle ?? undefined,
        number: s.number ?? undefined,
        attendeeCount: counts.arrivedCount,
        bookedCount: counts.bookedCount,
        arrivedCount: counts.arrivedCount,
        noShowCount: counts.noShowCount,
        payment: kind === 'GROUP' ? 'N_A' : payment,
        payTag,
        needsReview: openKeys.has(sessionKey),
        fitgoBookingId,
        priceMinor:
          spaBlockUnitBySession.get(s.id) ??
          resolvePackageUnitPriceMinor({
            unitPriceMinor: primaryMember?.unitPriceMinor,
            packageAmountMinor: primaryMember?.packageAmountMinor,
            packageQty: primaryMember?.packageQty,
            paymentBasis: primaryMember?.paymentBasis,
            sessionTitle: s.title,
          }),
      });
    }

    // One-time PT from 1C sale lines (Исполнитель + сумма), no class doc required
    if (wantPtSales) {
      this.indexTrainerPtSales(ptSales);
      const pendingSaleLinks: Array<{
        bookingId: string;
        docId: string;
        docRef?: string;
      }> = [];
      for (const sale of ptSales) {
        if (isExcludedFromPtBookingControl(sale.serviceName)) {
          continue;
        }
        // «Делай тело» — GROUP paid-visit ladder, not one-shot PT in control.
        if (isPaidVisitGroupSession({ title: sale.serviceName })) {
          continue;
        }
        // Pack sales («5 ПТ», «реформер 8») are not PT appointments — ЗП
        // pays on conducted write-offs only; keep them out of the register.
        if (isMultiVisitPackSale(sale.serviceName)) {
          continue;
        }
        if (
          !this.saleMatchesPerformerFilter(
            sale,
            performerFilterId,
            performerCodes,
            performerName,
            staffByExt,
          )
        ) {
          continue;
        }

        // Same-day journal 1C visit already covers this client+trainer+service → skip SALE twin.
        const journalTwins = items.filter((i) => {
          if (i.kind !== 'PT' || i.source !== '1C') return false;
          if (
            sale.serviceName &&
            i.title &&
            !serviceNamesMatch(i.title, sale.serviceName)
          ) {
            return false;
          }
          return isUniqueSameDayPtPair({
            aStart: new Date(i.startAt),
            bStart: new Date(sale.occurredAt),
            aClientName: i.clientName,
            bClientName: sale.clientName,
            aTrainerName: i.performerName,
            bTrainerCode: sale.employeeCode,
            bTrainerName: sale.employeeName,
          });
        });
        if (journalTwins.length === 1) continue;

        // Pair uniquely with FitGO booking same day → hide FitGO twin, keep SALE.
        const fitgoCandidates = allPt.filter((b) => {
          if (matchedPtIds.has(b.id)) return false;
          if (b.linkedDocExternalId?.trim()) return false;
          const personal = isPersonalPtBooking(
            { ptFlow: b.ptFlow },
            {
              trainerClub: b.trainer.trainerClub,
              trainerStaff: b.trainer.trainerStaff,
            },
          );
          if (personal && !b.isComplimentary) return false;
          return isUniqueSameDayPtPair({
            aStart: b.startAt,
            bStart: new Date(sale.occurredAt),
            aClientExternalId: b.client.externalId,
            aClientName:
              `${b.client.lastName} ${b.client.firstName}`.trim(),
            bClientName: sale.clientName,
            aTrainerCode: b.trainer.employeeCode ?? b.trainer.externalId,
            aTrainerName:
              `${b.trainer.lastName} ${b.trainer.firstName}`.trim(),
            bTrainerCode: sale.employeeCode,
            bTrainerName: sale.employeeName,
          });
        });
        if (fitgoCandidates.length === 1) {
          const hit = fitgoCandidates[0]!;
          matchedPtIds.add(hit.id);
          const docId = canonicalPtDocId(sale) ?? sale.externalId;
          pendingSaleLinks.push({
            bookingId: hit.id,
            docId,
            docRef: sale.docRef ?? undefined,
          });
        }

        const sessionKey = saleSessionKey('PT', sale.docRef || sale.externalId);
        const payment: BookingControlPayment =
          sale.paymentStatus === 'PAID' ? 'PAID' : 'DEBT';
        const performerId =
          (sale.employeeCode && staffByExt.get(sale.employeeCode)?.id) ||
          this.findStaffIdByName(staffByExt, sale.employeeName) ||
          sale.employeeCode?.trim() ||
          undefined;
        const saleCounts = this.singleClientCounts('COMPLETED', {
          arrived: payment === 'PAID',
        });
        items.push({
          sessionKey,
          kind: 'PT',
          source: 'SALE',
          title: sale.serviceName || 'Разовая ПТ (продажа)',
          startAt: this.normalizeOccurredAt(sale.occurredAt),
          status: 'COMPLETED',
          performerName: sale.employeeName?.trim() || '—',
          performerId,
          clientName: sale.clientName || '—',
          number: sale.docRef || undefined,
          attendeeCount: saleCounts.arrivedCount,
          bookedCount: saleCounts.bookedCount,
          arrivedCount: saleCounts.arrivedCount,
          noShowCount: saleCounts.noShowCount,
          payment,
          payTag: 'SALE',
          // Unpaid sale stays visible but does not demand admin confirm.
          needsReview: payment === 'PAID' ? openKeys.has(sessionKey) : false,
          priceMinor: Math.round((Number(sale.amount) || 0) * 100),
        });
      }
      if (pendingSaleLinks.length) {
        await Promise.all(
          pendingSaleLinks.map(({ bookingId, docId, docRef }) =>
            this.prisma.personalTrainingBooking
              .update({
                where: { id: bookingId },
                data: {
                  linkedDocExternalId: docId,
                  ...(docRef ? { crmDocRef: docRef } : {}),
                },
              })
              .catch(() => undefined),
          ),
        );
      }
    }

    // SPA retail Продажа with Исполнитель (no salon visit / onex row).
    // Collapse mixed pays by sale-doc basis; skip when a 1C/FitGO visit already
    // covers the same client+service (else payment days flood «На контроле»).
    if (wantSpaSales) {
      const spaSales = await this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          occurredAt: { gte: fromD, lte: toD },
          operationType: {
            in: ['sale', 'payment', 'unpaid', 'debt_writeoff'],
          },
        },
        orderBy: { occurredAt: 'asc' },
      });
      const existingSpaVisits: Array<{
        clientName?: string | null;
        title: string;
        startAt: string;
      }> = [
        ...items.filter(
          (i) =>
            i.kind === 'SPA' && (i.source === '1C' || i.source === 'FITGO'),
        ),
        // Only an already linked journal card hides the retail twin.
        // An unlinked guest («Лойко Алексей» + списание долга) must not
        // swallow the ClubRevenue row and then show «Нет документа в 1С».
        ...allSpa
          .filter(
            (b) =>
              Boolean(b.linkedSaleExternalId?.trim()) ||
              Boolean(b.crmDocRef?.trim()),
          )
          .map((b) => ({
            clientName: b.client
              ? `${b.client.lastName} ${b.client.firstName}`.trim()
              : b.guestName,
            title: b.service?.name || 'SPA',
            startAt: b.startAt.toISOString(),
          })),
      ];
      const spaRetailCandidates: SpaSaleCandidate[] = [];
      for (const sale of spaSales) {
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
        if (isPlaceholderClassEmployeeName(sale.performerName)) continue;
        if (!sale.performerName?.trim() && !sale.performerExternalId?.trim()) {
          continue;
        }
        const perfOk = this.saleMatchesPerformerFilter(
          {
            externalId: sale.externalId || sale.id,
            clientName: sale.clientName || '',
            serviceName: product,
            occurredAt: sale.occurredAt.toISOString(),
            amount: Number(sale.saleAmount) || Number(sale.paidAmount) || 0,
            currency: 'BYN',
            employeeCode: sale.performerExternalId?.trim() || '',
            employeeName: sale.performerName?.trim() || '',
            docRef:
              preferredSaleBasisId({
                externalId: sale.externalId || sale.id,
                documentId: sale.documentId ?? null,
              }) ||
              sale.documentId?.trim() ||
              sale.externalId ||
              sale.id,
            paymentStatus: 'PAID',
          },
          performerFilterId,
          performerCodes,
          performerName,
          staffByExt,
        );
        if (!perfOk) continue;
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
      // Sale externalIds / lines already attached to a journal booking —
      // the FitGO card carries them, a SALE twin would double the visit.
      const linkedSaleIds = new Set(
        allSpa
          .map((b) => b.linkedSaleExternalId?.trim())
          .filter((x): x is string => Boolean(x)),
      );
      // Journal card with no 1C pointer: if this period already holds exactly
      // one paid / debt-write-off line (client + service + performer), keep
      // it on the card. Same rule as detail auto-link (Loyko 34221, 45 BYN).
      const collapsedForJournal = collapseSpaSalesByLine(spaRetailCandidates);
      const journalLinks: Array<{
        id: string;
        sale: SpaSaleCandidate;
        clientExternalId?: string;
      }> = [];
      for (const b of allSpa) {
        if (b.saleAutoLinkBlocked) continue;
        if (b.linkedSaleExternalId?.trim() || b.crmDocRef?.trim()) continue;
        const result = matchSpaSale({
          booking: this.toSpaMatchInput({
            id: b.id,
            startAt: b.startAt,
            paymentType: b.paymentType,
            guestName: b.guestName,
            clientExternalId: b.clientExternalId,
            client: b.client,
            specialist: b.specialist,
            service: { name: b.service.name, externalId: b.service.externalId },
          }),
          sales: collapsedForJournal,
        });
        if (result.kind !== 'auto' || result.paymentStatus !== 'PAID') continue;
        const clientExternalId = !b.clientExternalId?.trim()
          ? result.sale.clientExternalId?.trim() || undefined
          : undefined;
        journalLinks.push({ id: b.id, sale: result.sale, clientExternalId });
        linkedSaleIds.add(result.sale.externalId);
        b.linkedSaleExternalId = result.sale.externalId;
        b.paymentStatus = ServicePaymentStatus.PAID;
        const amountMinor = Math.round(saleLineTotalMajor(result.sale) * 100);
        if (amountMinor > 0) b.priceMinor = amountMinor;
        if (clientExternalId) b.clientExternalId = clientExternalId;
      }
      if (journalLinks.length) {
        await Promise.all(
          journalLinks.map(async ({ id, sale, clientExternalId }) => {
            const b = allSpa.find((row) => row.id === id);
            if (!b) return;
            const closed = await this.isPayrollPeriodClosed(
              clubId,
              b.startAt,
              b.specialistId,
            );
            if (closed) return;
            const amountMinor = Math.round(saleLineTotalMajor(sale) * 100);
            await this.prisma.spaBooking
              .update({
                where: { id },
                data: {
                  linkedSaleExternalId: sale.externalId,
                  oneCLinkStatus: SpaOneCLinkStatus.LINKED,
                  saleAutoLinkBlocked: false,
                  ...(amountMinor > 0 ? { priceMinor: amountMinor } : {}),
                  ...(clientExternalId ? { clientExternalId } : {}),
                  paymentStatus: ServicePaymentStatus.PAID,
                  paidAt: b.paidAt ?? new Date(),
                  eligibleForMotivation: true,
                },
              })
              .catch(() => undefined);
          }),
        );
      }
      const linkedSaleLineKeys = new Set(
        spaRetailCandidates
          .filter((s) => linkedSaleIds.has(s.externalId))
          .map((s) => spaSaleLineKey(s)),
      );
      const seenSpaSaleLines = new Set<string>();
      const spaRetailAnchors = spaAnchoredLineKeys(spaRetailCandidates);
      // One card per nomenclature line: two SKUs of one document = two rows.
      for (const sale of collapseSpaSalesByLine(spaRetailCandidates)) {
        const product = sale.productName ?? '';
        const lineKey = spaSaleLineKey(sale);
        if (!lineKey || seenSpaSaleLines.has(lineKey)) continue;
        // :cash:Долг: slices for older SPA sales (anchor outside period) must
        // not invent visits — Ходанович classic massages in Oct 2026.
        if (!spaRetailLineHasAnchor(sale, spaRetailAnchors)) continue;
        if (
          linkedSaleIds.has(sale.externalId) ||
          linkedSaleLineKeys.has(lineKey)
        ) {
          continue;
        }
        const startAt = this.normalizeOccurredAt(
          sale.occurredAt.toISOString(),
        );
        // Hide only when a visit of the SAME service covers this client —
        // a second procedure on the same day keeps its own card.
        const coveredByVisit = existingSpaVisits.some((i) => {
          if (!namesMatch(i.clientName, sale.clientName)) return false;
          if (!serviceNamesMatch(i.title, product)) return false;
          const visitAt = new Date(i.startAt);
          if (!Number.isFinite(visitAt.getTime())) return false;
          const { from, to } = saleSearchWindow(visitAt);
          const saleAt = sale.occurredAt;
          return saleAt >= from && saleAt <= to;
        });
        if (coveredByVisit) continue;
        const debtWriteOff =
          (sale.operationType ?? '').toLowerCase() === 'debt_writeoff';
        const paid = saleIsPaid(sale) || debtWriteOff;
        const op = (sale.operationType ?? '').toLowerCase();
        if (!paid && op === 'unpaid') {
          // show unpaid debt
        } else if (!paid && op !== 'sale' && op !== 'unpaid') {
          continue;
        }
        // Price of THIS line — never the tender coverage of the whole document.
        const amountMajor = saleLineTotalMajor(sale);
        if (amountMajor <= 0.009 && !debtWriteOff && paid) continue;
        seenSpaSaleLines.add(lineKey);
        const sessionKey = saleSessionKey('SPA', lineKey);
        const payment: BookingControlPayment = paid ? 'PAID' : 'DEBT';
        const performerId =
          (sale.performerExternalId &&
            staffByExt.get(sale.performerExternalId)?.id) ||
          this.findStaffIdByName(
            staffByExt,
            sale.performerName ?? undefined,
          ) ||
          sale.performerExternalId?.trim() ||
          undefined;
        const saleCounts = this.singleClientCounts('COMPLETED', {
          arrived: payment === 'PAID',
        });
        items.push({
          sessionKey,
          kind: 'SPA',
          source: 'SALE',
          title: product || 'SPA (продажа)',
          startAt,
          status: 'COMPLETED',
          performerName: sale.performerName?.trim() || '—',
          performerId,
          clientName: sale.clientName || '—',
          number: humanDocumentNumber(sale.externalId) || undefined,
          attendeeCount: saleCounts.arrivedCount,
          bookedCount: saleCounts.bookedCount,
          arrivedCount: saleCounts.arrivedCount,
          noShowCount: saleCounts.noShowCount,
          payment,
          payTag: 'SALE',
          needsReview: openKeys.has(sessionKey),
          priceMinor: Math.round(amountMajor * 100),
        });
      }
    }

    // FitGO-only PT/SPA
    if (!kindFilter || kindFilter === OnexClassKind.PT) {
      const visitGluedIds = new Set(
        onex
          .filter((o) => o.kind === OnexClassKind.PT && o.fitgoBookingRef?.trim())
          .map((o) => o.fitgoBookingRef!.trim()),
      );
      for (const b of allPt) {
        if (matchedPtIds.has(b.id)) continue;
        // Already linked to a 1C sale/doc — SALE or journal card is the master.
        if (b.linkedDocExternalId?.trim()) continue;
        const personal = isPersonalPtBooking(
          { ptFlow: b.ptFlow },
          {
            trainerClub: b.trainer.trainerClub,
            trainerStaff: b.trainer.trainerStaff,
          },
        );
        // Gift PT from club trainers stays in admin control even on PERSONAL flow.
        if (personal && filters.hidePersonalPt && !b.isComplimentary) continue;
        if (
          this.onexExistsInMemory(
            onex,
            'PT',
            b.startAt,
            b.trainer.externalId,
            b.client.externalId,
            b.crmDocRef,
            b.id,
          )
        ) {
          continue;
        }
        const sessionKey = fitgoSessionKey('PT', b.id);
        const status: BookingControlStatus =
          b.status === PersonalBookingStatus.CANCELLED
            ? 'CANCELLED'
            : b.status === PersonalBookingStatus.COMPLETED
              ? 'COMPLETED'
              : 'SCHEDULED';
        const payment: BookingControlPayment =
          b.isComplimentary || b.payKind === 'GIFT'
            ? 'GIFT'
            : b.payKind === 'BLOCK'
              ? 'QUOTA'
              : b.paymentStatus === 'PAID'
                ? 'PAID'
                : b.paymentStatus === 'DEBT'
                  ? 'DEBT'
                  : 'UNKNOWN';
        const counts = this.singleClientCounts(status, {
          arrived: this.paymentImpliesArrived(payment),
        });
        const writeOffBasis =
          payment === 'GIFT' ||
          payment === 'QUOTA' ||
          b.origin === PersonalBookingOrigin.CLIENT_BOOKED;
        const visitGlued = visitGluedIds.has(b.id);
        items.push({
          sessionKey,
          kind: 'PT',
          source: 'FITGO',
          title: personal
            ? b.isComplimentary
              ? 'Подарочная ПТ · Тренер клуб'
              : 'Персональная · Тренер клуб'
            : b.isComplimentary
              ? 'Подарочная ПТ'
              : 'Персональная тренировка',
          startAt: b.startAt.toISOString(),
          endAt: b.endAt.toISOString(),
          status,
          performerName: `${b.trainer.lastName} ${b.trainer.firstName}`.trim(),
          performerId: b.trainerId,
          clientName: `${b.client.lastName} ${b.client.firstName}`.trim(),
          clientId: b.clientId,
          attendeeCount: counts.arrivedCount,
          bookedCount: counts.bookedCount,
          arrivedCount: counts.arrivedCount,
          noShowCount: counts.noShowCount,
          payment,
          needsReview: personal ? false : openKeys.has(sessionKey),
          fitgoBookingId: b.id,
          linkedDocExternalId: b.linkedDocExternalId ?? undefined,
          docAutoLinkBlocked: b.docAutoLinkBlocked,
          // Gift/block basis = Onex visit glue; cash = sale line id.
          oneCLinked: Boolean(
            b.linkedDocExternalId ||
              b.crmDocRef ||
              (writeOffBasis && visitGlued),
          ),
          number: b.crmDocRef ?? undefined,
          trainerClubPersonal: personal || undefined,
        });
      }
    }

    // Day-merge: FitGO journal + 1C visit same day (client+specialist).
    // Includes PT-tagged massage (1C often stores SPA as PT until re-sync).
    if (!kindFilter || kindFilter === OnexClassKind.SPA) {
      const matchedOnexExt = new Set(
        items
          .filter((i) => i.kind === 'SPA' && i.source === '1C' && i.fitgoBookingId)
          .map((i) => parseSessionKey(i.sessionKey)?.id)
          .filter((id): id is string => Boolean(id)),
      );
      const dayPairs = buildSpaDayMergePairs({
        bookings: allSpa.map((b) => this.toSpaMatchInput(b)),
        onexSessions: onex
          .filter(
            (o) =>
              o.kind === OnexClassKind.SPA ||
              (o.kind === OnexClassKind.PT && isSpaLikeSessionTitle(o.title)),
          )
          .map((o) => this.toSpaOnexCandidate(o)),
        alreadyMatchedBookingIds: matchedSpaIds,
        alreadyMatchedOnexIds: matchedOnexExt,
      });
      const pendingCrmLinks: Array<{
        bookingId: string;
        onexExternalId: string;
      }> = [];
      for (const pair of dayPairs) {
        matchedSpaIds.add(pair.bookingId);
        const booking = allSpa.find((b) => b.id === pair.bookingId);
        const item = items.find(
          (i) =>
            i.kind === 'SPA' &&
            i.source === '1C' &&
            i.sessionKey === onexSessionKey(pair.onexExternalId),
        );
        if (item) {
          item.fitgoBookingId = pair.bookingId;
          if (booking?.clientId) item.clientId = booking.clientId;
          item.oneCLinked = true;
        }
        if (booking && !booking.crmDocRef) {
          pendingCrmLinks.push(pair);
          booking.crmDocRef = pair.onexExternalId;
        }
      }
      if (pendingCrmLinks.length) {
        await Promise.all(
          pendingCrmLinks.map((pair) =>
            this.prisma.spaBooking
              .update({
                where: { id: pair.bookingId },
                data: {
                  crmDocRef: pair.onexExternalId,
                  oneCLinkStatus: SpaOneCLinkStatus.LINKED,
                },
              })
              .catch(() => undefined),
          ),
        );
      }
    }

    if (!kindFilter || kindFilter === OnexClassKind.SPA) {
      // List skips full settlement; still honour linked 1C sales so a card
      // that shows «Оплачено · списание» is not stuck in «Нет оплаты».
      const linkedSalePay = new Map<string, 'PAID' | 'DEBT'>();
      const linkedIds = [
        ...new Set(
          allSpa
            .map((b) => b.linkedSaleExternalId?.trim())
            .filter((x): x is string => Boolean(x)),
        ),
      ];
      if (linkedIds.length) {
        const linkedRows = await this.prisma.clubRevenueEntry.findMany({
          where: {
            clubId,
            OR: linkedIds.flatMap((id) => {
              const head = (id.split(/[:#]/)[0] ?? '').trim();
              const ors: Array<Record<string, unknown>> = [
                { externalId: id },
              ];
              if (head && /^[0-9a-f-]{36}$/i.test(head)) {
                ors.push({ externalId: { startsWith: `${head}:` } });
                ors.push({ documentId: head });
              }
              return ors;
            }),
          },
          orderBy: [{ isActive: 'desc' }, { occurredAt: 'asc' }],
          take: Math.min(400, linkedIds.length * 12),
        });
        const byBasis = new Map<string, SpaSaleCandidate[]>();
        for (const r of linkedRows) {
          if (
            isSpaPersonalAccountNoise({
              operationType: r.operationType,
              productName: r.productName,
              externalId: r.externalId,
            })
          ) {
            continue;
          }
          if (!isSpaSaleLinkableOperation(r.operationType)) continue;
          if (!r.isActive) continue;
          const c = this.mapRevenueToSaleCandidate(r);
          const basis = preferredSaleBasisId({
            externalId: c.externalId,
            documentId: c.documentId ?? null,
          });
          const list = byBasis.get(basis);
          if (list) list.push(c);
          else byBasis.set(basis, [c]);
        }
        for (const id of linkedIds) {
          const basis = preferredSaleBasisId({
            externalId: id,
            documentId: null,
          });
          const group = byBasis.get(basis) ?? [];
          if (!group.length) continue;
          const collapsed = collapseSpaSalesByLine(group);
          const hit = pickCollapsedSpaSaleForLink(collapsed, id);
          if (!hit) continue;
          linkedSalePay.set(id, salePaymentStatus(hit));
        }
      }
      for (const b of allSpa) {
        if (matchedSpaIds.has(b.id)) continue;
        if (
          this.onexExistsInMemory(
            onex,
            'SPA',
            b.startAt,
            b.specialist.externalId,
            b.client?.externalId ?? b.clientExternalId,
            b.crmDocRef,
            b.id,
          )
        ) {
          continue;
        }
        const sessionKey = fitgoSessionKey('SPA', b.id);
        const status: BookingControlStatus =
          b.status === SpaBookingStatus.CANCELLED
            ? 'CANCELLED'
            : b.status === SpaBookingStatus.COMPLETED
              ? 'COMPLETED'
              : 'SCHEDULED';
        const linkedId = b.linkedSaleExternalId?.trim();
        const linkedPay = linkedId ? linkedSalePay.get(linkedId) : undefined;
        let payment: BookingControlPayment =
          b.partnerSource?.toUpperCase() === 'ALLSPORTS' ||
          isSpaAllSportsBioimpedance({
            serviceExternalId: b.service.externalId,
            title: b.service.name,
          })
            ? 'PARTNER'
            : b.paymentType === 'QUOTA'
              ? 'QUOTA'
              : b.paymentStatus === 'PAID'
                ? 'PAID'
                : b.paymentStatus === 'DEBT'
                  ? 'DEBT'
                  : 'UNKNOWN';
        // Prefer live ClubRevenue over a stale SpaBooking.paymentStatus
        // (link was saved, status never repaired → false «На контроле»).
        if (linkedPay === 'PAID' && payment !== 'PARTNER' && payment !== 'QUOTA') {
          payment = 'PAID';
        } else if (
          linkedPay === 'DEBT' &&
          (payment === 'UNKNOWN' || payment === 'DEBT')
        ) {
          payment = 'DEBT';
        } else if (
          payment === 'UNKNOWN' &&
          linkedId &&
          !linkedPay &&
          b.paymentStatus !== ServicePaymentStatus.DEBT
        ) {
          // Link present, cache miss for this period — do not show «Нет оплаты».
          payment = 'PAID';
        }
        // Badge «нет в 1С» only when there is no visit/sale document pointer.
        // PARTNER without a free-sale link must still show the gap.
        const oneCLinked = Boolean(b.crmDocRef?.trim() || linkedId);
        // Paid sale / partner ⇒ client came (even if booking still SCHEDULED).
        const counts = this.singleClientCounts(status, {
          arrived:
            this.paymentImpliesArrived(payment) ||
            (Boolean(linkedId) && payment === 'PAID'),
        });
        items.push({
          sessionKey,
          kind: 'SPA',
          source: 'FITGO',
          title: b.service.name,
          startAt: b.startAt.toISOString(),
          endAt: b.endAt.toISOString(),
          status,
          performerName:
            `${b.specialist.lastName} ${b.specialist.firstName}`.trim(),
          performerId: b.specialistId,
          clientName: this.spaClientLabel(b),
          clientId: b.clientId ?? undefined,
          attendeeCount: counts.arrivedCount,
          bookedCount: counts.bookedCount,
          arrivedCount: counts.arrivedCount,
          noShowCount: counts.noShowCount,
          payment,
          needsReview: openKeys.has(sessionKey),
          fitgoBookingId: b.id,
          oneCLinked,
          linkedSaleExternalId: b.linkedSaleExternalId ?? undefined,
          priceMinor: b.priceMinor ?? undefined,
        });
      }
    }

    // Drop empty 1C stub twins (Сотрудник «- -», 0 записей) when a real
    // sibling exists at the same title+time — e.g. duplicate «Йога FYSM».
    const ghostDrop = new Set<string>();
    const byTitleStart = new Map<string, BookingControlListItem[]>();
    for (const i of items) {
      if (i.kind !== 'GROUP' || i.source !== '1C') continue;
      const k = `${i.title}\0${i.startAt}`;
      const arr = byTitleStart.get(k);
      if (arr) arr.push(i);
      else byTitleStart.set(k, [i]);
    }
    for (const group of byTitleStart.values()) {
      if (group.length < 2) continue;
      const hasReal = group.some(
        (g) =>
          Boolean(g.performerName) &&
          g.performerName !== '—' &&
          !isPlaceholderClassEmployeeName(g.performerName),
      );
      if (!hasReal) continue;
      for (const g of group) {
        if (
          (g.performerName === '—' ||
            isPlaceholderClassEmployeeName(g.performerName)) &&
          (g.bookedCount ?? 0) === 0 &&
          (g.arrivedCount ?? 0) === 0
        ) {
          ghostDrop.add(g.sessionKey);
        }
      }
    }

    let out =
      ghostDrop.size > 0
        ? items.filter((i) => !ghostDrop.has(i.sessionKey))
        : items;

    // Attach GROUP approval phase / waiting labels
    const groupKeys = out
      .filter((i) => i.kind === 'GROUP' && i.source === '1C')
      .map((i) => i.sessionKey);
    if (groupKeys.length) {
      const approvals = await this.prisma.groupClassApproval.findMany({
        where: { clubId, sessionKey: { in: groupKeys } },
      });
      const byKey = new Map(approvals.map((a) => [a.sessionKey, a]));
      out = out.map((item) => {
        if (item.kind !== 'GROUP' || item.source !== '1C') return item;
        if (item.status === 'CANCELLED') return item;
        if (isGymFloorSessionTitle(item.title)) return item;
        const endMs = item.endAt
          ? new Date(item.endAt).getTime()
          : new Date(item.startAt).getTime();
        // Future scheduled sessions: no approval badge yet
        if (item.status === 'SCHEDULED' && endMs > Date.now()) return item;
        const row = byKey.get(item.sessionKey);
        const phase = groupApprovalPhase({
          trainerApprovedAt: row?.trainerApprovedAt?.toISOString() ?? null,
          adminApprovedAt: row?.adminApprovedAt?.toISOString() ?? null,
          overrideApprovedAt: row?.overrideApprovedAt?.toISOString() ?? null,
        });
        return {
          ...item,
          approvalPhase: phase,
          approvalLabel: groupApprovalLabelRu(phase),
        };
      });
    }

    const ptBookingIds = out
      .filter((i) => i.kind === 'PT' && i.fitgoBookingId)
      .map((i) => i.fitgoBookingId!);
    const spaBookingIds = out
      .filter((i) => i.kind === 'SPA' && i.fitgoBookingId)
      .map((i) => i.fitgoBookingId!);
    // Read-only on list (no upserts) — create approval rows on confirm/detail.
    if (ptBookingIds.length || out.some((i) => i.kind === 'SPA')) {
      const sessionApprovals = await this.prisma.sessionApproval.findMany({
        where: {
          clubId,
          OR: [
            ...(ptBookingIds.length
              ? [{ kind: 'PT' as const, bookingId: { in: ptBookingIds } }]
              : []),
            ...(spaBookingIds.length ||
            out.some((i) => i.kind === 'SPA' && i.source === '1C')
              ? [
                  {
                    kind: 'SPA' as const,
                    bookingId: {
                      in: [
                        ...spaBookingIds,
                        ...out
                          .filter((i) => i.kind === 'SPA' && i.source === '1C')
                          .map((i) => i.sessionKey),
                      ],
                    },
                  },
                ]
              : []),
          ],
        },
      });
      const approvalByKey = new Map(
        sessionApprovals.map((a) => [`${a.kind}:${a.bookingId}`, a]),
      );
      out = out.map((item) => {
        if (item.kind !== 'PT' && item.kind !== 'SPA') return item;
        if (item.kind === 'PT' && !item.fitgoBookingId && item.source !== 'FITGO') {
          return item;
        }
        if (item.status === 'CANCELLED') return item;
        const endMs = item.endAt
          ? new Date(item.endAt).getTime()
          : new Date(item.startAt).getTime();
        if (item.status === 'SCHEDULED' && endMs > Date.now()) return item;
        const row =
          approvalByKey.get(`${item.kind}:${item.fitgoBookingId}`) ??
          (item.kind === 'SPA'
            ? approvalByKey.get(`SPA:${item.sessionKey}`)
            : undefined);
        // PT/SPA without a row still wait for performer (same as SPA onex).
        if (!row && item.kind === 'PT' && !item.fitgoBookingId) return item;
        const phase = row
          ? this.sessionApproval.phase(row)
          : 'PENDING_PERFORMER';
        return {
          ...item,
          approvalPhase: phase,
          approvalLabel:
            item.kind === 'SPA' && phase === 'PENDING_PERFORMER'
              ? 'Ждёт специалиста'
              : item.kind === 'PT' && phase === 'PENDING_PERFORMER'
                ? 'Ждёт тренера'
                : sessionApprovalLabelRu(phase),
        };
      });
    }

    if (filters.status && filters.status !== 'ALL') {
      out = out.filter((i) => i.status === filters.status);
    }
    if (filters.needsReview) {
      out = out.filter(
        (i) =>
          i.needsReview ||
          i.approvalPhase === 'PENDING_TRAINER' ||
          i.approvalPhase === 'PENDING_ADMIN' ||
          i.approvalPhase === 'PENDING_PERFORMER',
      );
    }
    if (filters.payment && filters.payment !== 'ALL') {
      out = out.filter((i) => {
        if (i.kind === 'GROUP') return false;
        if (filters.payment === 'GIFT') return i.payment === 'GIFT';
        if (filters.payment === 'PAID') {
          return (
            i.payment === 'PAID' ||
            i.payment === 'QUOTA' ||
            i.payment === 'PARTNER' ||
            i.payment === 'GIFT'
          );
        }
        return i.payment === 'DEBT' || i.payment === 'UNKNOWN';
      });
    }
    if (filters.payTag?.trim()) {
      const tag = filters.payTag.trim().toUpperCase();
      out = out.filter((i) => (i.payTag ?? '').toUpperCase() === tag);
    }
    if (filters.flag) {
      out = await this.filterByDiscrepancyFlag(clubId, out, filters.flag);
    }
    if (filters.notIn1c) {
      out = out.filter(
        (i) =>
          i.kind === 'SPA' && i.source === 'FITGO' && !i.oneCLinked,
      );
    }
    // Mark 1C SPA without a journal link before optional missingJournal filter.
    out = out.map((i) => {
      if (
        i.kind === 'SPA' &&
        i.source === '1C' &&
        !i.fitgoBookingId
      ) {
        return { ...i, missingJournal: true };
      }
      return i;
    });
    if (filters.missingJournal) {
      out = out.filter((i) => i.missingJournal);
    }
    if (filters.clientId?.trim() || filters.client?.trim()) {
      out = await this.filterByClient(
        clubId,
        out,
        filters.clientId?.trim(),
        filters.client?.trim(),
      );
    }
    if (filters.hall || filters.reformer) {
      out = filterControlByHall(out, filters.hall, filters.reformer);
    }
    if (filters.excludeKinds?.length) {
      const drop = new Set(
        filters.excludeKinds.map((k) => k.toUpperCase()),
      );
      out = out.filter((i) => !drop.has((i.kind ?? '').toUpperCase()));
    }

    return out.sort(
      (a, b) =>
        new Date(b.startAt).getTime() - new Date(a.startAt).getTime(),
    );
  }

  private normalizeClientName(name: string): string {
    return name
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  private async filterByClient(
    _clubId: string,
    items: BookingControlListItem[],
    clientId?: string,
    clientQuery?: string,
  ): Promise<BookingControlListItem[]> {
    let nameNeedle = clientQuery
      ? this.normalizeClientName(clientQuery)
      : '';
    let exactNames = new Set<string>();

    if (clientId) {
      const user = await this.prisma.user.findFirst({
        where: { id: clientId },
        select: { firstName: true, lastName: true },
      });
      if (user) {
        const full = this.normalizeClientName(
          `${user.lastName} ${user.firstName}`,
        );
        if (full) exactNames.add(full);
        const rev = this.normalizeClientName(
          `${user.firstName} ${user.lastName}`,
        );
        if (rev) exactNames.add(rev);
      }
      // Guest bookings under this clientId also match by id.
    }

    return items.filter((i) => {
      if (i.kind === 'GROUP') return false;
      const itemName = this.normalizeClientName(i.clientName ?? '');
      if (clientId) {
        if (i.clientId === clientId) return true;
        if (exactNames.size && itemName && exactNames.has(itemName)) {
          return true;
        }
        return false;
      }
      if (nameNeedle) {
        return itemName.includes(nameNeedle);
      }
      return true;
    });
  }

  private async filterByDiscrepancyFlag(
    clubId: string,
    items: BookingControlListItem[],
    flag: 'EXPIRING_PACKAGE' | 'LATE_ADD',
  ): Promise<BookingControlListItem[]> {
    const onexIds = items
      .map((i) => {
        const m = /^1c:(.+)$/.exec(i.sessionKey);
        return m?.[1];
      })
      .filter((x): x is string => Boolean(x));
    if (!onexIds.length) return [];

    const sessions = await this.prisma.onexClassSession.findMany({
      where: { clubId, externalId: { in: onexIds }, isActive: true },
      include: { members: true },
    });
    const byExt = new Map(sessions.map((s) => [s.externalId, s]));

    let membershipByClient: Map<
      string,
      { clientExternalId: string; packageName?: string | null; endDate?: string | null }
    > | undefined;
    if (flag === 'EXPIRING_PACKAGE') {
      const snaps = await this.prisma.clubMembershipSnapshot.findMany({
        where: { clubId },
        select: {
          clientExternalId: true,
          packageName: true,
          endDate: true,
        },
      });
      membershipByClient = new Map(
        snaps.map((s) => [s.clientExternalId, s]),
      );
    }

    return items.filter((item) => {
      const m = /^1c:(.+)$/.exec(item.sessionKey);
      if (!m) return false;
      const s = byExt.get(m[1]);
      if (!s) return false;
      return sessionMatchesFlag(
        {
          externalId: s.externalId,
          kind: s.kind,
          status: s.status,
          startAt: s.startAt,
          endAt: s.endAt,
          employeeExternalId: s.employeeExternalId,
          employeeName: s.employeeName,
          title: s.title,
          createdAt: s.createdAt,
          members: s.members.map((mem) => ({
            externalId: mem.externalId,
            clientName: mem.clientName,
            attendance: mem.attendance,
            cancelled: mem.cancelled,
            paySource: mem.paySource,
            paymentBasis: mem.paymentBasis,
            bookedAt: mem.bookedAt,
            packageDocId: mem.packageDocId,
            packageValidUntil: mem.packageValidUntil,
            createdAt: mem.createdAt,
            quantity: mem.quantity,
          })),
        },
        flag,
        membershipByClient,
      );
    });
  }

  async detail(
    clubId: string,
    sessionKey: string,
    viewer?: {
      userId: string;
      ownOnly: boolean;
      /** Trainer cabinet: hide SPA / solarium even if 1C performer matches. */
      hideSpaAndSolarium?: boolean;
    },
  ): Promise<BookingControlDetail> {
    const parsed = parseSessionKey(sessionKey);
    if (!parsed) throw new BadRequestException('Некорректный sessionKey');

    if (parsed.source === '1C') {
      // Forma appointment id ≠ 1C document id; trainers get a narrow sync (not 38d).
      const s = await this.findOnexSessionForControl(
        clubId,
        parsed.id,
        viewer?.ownOnly ? 'narrow' : 'wide',
      );
      if (!s) throw new NotFoundException('Занятие не найдено');

      // Always expose the canonical 1C key so approve / remarks stay consistent.
      const canonicalKey = onexSessionKey(s.externalId);
      const remarkKeys =
        canonicalKey === sessionKey
          ? [canonicalKey]
          : [canonicalKey, sessionKey];
      const remarks = await this.prisma.sessionRemark.findMany({
        where: { clubId, sessionKey: { in: remarkKeys } },
        include: this.remarkInclude,
        orderBy: { createdAt: 'desc' },
      });
      const mappedRemarks = remarks.map((r) => this.mapRemark(r));
      const open =
        mappedRemarks.find((r) => r.status === 'OPEN') ??
        mappedRemarks.find((r) => r.status === 'EXCLUDED') ??
        null;

      if (viewer?.ownOnly) {
        await this.assertOwnOnex(clubId, viewer.userId, s);
      }

      let kind = s.kind as BookingControlKind;
      // Same as list: massage / SPA often arrives from 1C as PT.
      if (kind === 'PT' && isSpaLikeSessionTitle(s.title)) {
        kind = 'SPA';
      }
      if (kind === 'PT' && isSolariumSessionTitle(s.title)) {
        kind = 'SOLARIUM';
      }
      if (
        viewer?.hideSpaAndSolarium &&
        isHiddenFromTrainerBookingControl({ kind, title: s.title })
      ) {
        throw new NotFoundException('Занятие не найдено');
      }
      const primary = s.members.find((m) => !m.cancelled) ?? s.members[0];
      const matched =
        kind === 'PT' || kind === 'SPA'
          ? await this.findMatchingFitgoBooking(
              clubId,
              kind,
              s,
              primary?.externalId,
              primary?.clientName,
            )
          : null;

      const members: BookingControlMember[] = s.members.map((m) => ({
        externalId: m.externalId,
        clientName: m.clientName,
        attendance: (m.cancelled
          ? 'CANCELLED'
          : m.attendance) as BookingControlMember['attendance'],
        paymentBasis: m.paymentBasis ?? undefined,
        payment:
          kind === 'GROUP'
            ? undefined
            : inferPaymentFromBasis(m.paymentBasis),
      }));

      let groupHeadcount: number | undefined;
      let counts = {
        bookedCount: 0,
        arrivedCount: 0,
        noShowCount: 0,
      };
      if (kind === 'GROUP') {
        this.promoteGroupAttendanceFromHeader(
          members,
          s.headerAttendedCount,
          s.status,
        );
        counts = this.attendanceCounts(
          members,
          Math.max(s.attendedCount ?? 0, s.headerAttendedCount ?? 0),
        );
        groupHeadcount = counts.arrivedCount;
      } else {
        counts = members.length
          ? this.attendanceCounts(members)
          : this.singleClientCounts(mapOnexStatusToControl(s.status));
      }

      const payment: BookingControlPayment =
        kind === 'GROUP'
          ? 'N_A'
          : inferPaymentFromBasis(primary?.paymentBasis);
      const payTag =
        kind === 'PT' || kind === 'SPA'
          ? inferPayTag({
              paySource: primary?.paySource,
              payment,
              source: '1C',
            })
          : undefined;
      const unitPrice = resolvePackageUnitPriceMinor({
        unitPriceMinor: primary?.unitPriceMinor,
        packageAmountMinor: primary?.packageAmountMinor,
        packageQty: primary?.packageQty,
        paymentBasis: primary?.paymentBasis,
        sessionTitle: s.title,
      });
      const blockUnit =
        kind === 'SPA'
          ? (await this.spaBlockUnitBySessionId(clubId, [s])).get(s.id)
          : undefined;
      const matchedPrice = matched
        ? (matched as { priceMinor?: number | null }).priceMinor ?? undefined
        : undefined;

      const groupApproval =
        kind === 'GROUP' && !isGymFloorSessionTitle(s.title)
          ? await this.loadGroupApprovalInfo(
              clubId,
              canonicalKey,
              members,
              counts.arrivedCount,
              s.payrollLocked,
              sessionKey !== canonicalKey ? sessionKey : undefined,
            )
          : null;
      if (groupApproval) {
        const seen = new Set(groupApproval.trainerSeenClientIds);
        for (const m of members) {
          m.trainerSeen = seen.has(m.externalId);
        }
      }

      let approvalPhase:
        | GroupApprovalPhase
        | SessionApprovalPhase
        | undefined = groupApproval?.phase;
      let approvalLabel = groupApprovalLabelRu(groupApproval?.phase);
      let sessionApprovalNotes:
        | NonNullable<BookingControlDetail['approvalNotes']>
        | undefined;
      let sessionReturnComment: string | undefined;
      let sessionReturnedAt: string | undefined;
      if (kind === 'SPA' || (kind === 'PT' && matched?.id)) {
        const approvalId =
          kind === 'SPA' ? matched?.id ?? canonicalKey : matched!.id;
        const row = await this.prisma.sessionApproval.findUnique({
          where: {
            kind_bookingId: {
              kind:
                kind === 'SPA'
                  ? SessionApprovalKind.SPA
                  : SessionApprovalKind.PT,
              bookingId: approvalId,
            },
          },
        });
        const end = s.endAt ?? s.startAt;
        const controlStatus = mapOnexStatusToControl(s.status);
        const ended = end.getTime() <= Date.now();
        if (
          controlStatus !== 'CANCELLED' &&
          (controlStatus !== 'SCHEDULED' || ended)
        ) {
          const phase: SessionApprovalPhase = row
            ? this.sessionApproval.phase(row)
            : 'PENDING_PERFORMER';
          approvalPhase = phase;
          approvalLabel =
            kind === 'SPA' && phase === 'PENDING_PERFORMER'
              ? 'Ждёт специалиста'
              : kind === 'PT' && phase === 'PENDING_PERFORMER'
                ? 'Ждёт тренера'
                : sessionApprovalLabelRu(phase);
        }
        if (row) {
          sessionReturnComment = row.returnReason ?? undefined;
          sessionReturnedAt = row.returnedAt?.toISOString();
        }
        if (matched?.id) {
          const info = await this.loadSessionApprovalInfo(
            clubId,
            kind === 'SPA' ? 'SPA' : 'PT',
            matched.id,
          );
          sessionApprovalNotes = info.approvalNotes;
          sessionReturnComment =
            info.returnComment ?? sessionReturnComment;
          sessionReturnedAt = info.returnedAt ?? sessionReturnedAt;
        }
      }

      let spaPayment = payment;
      let spaPayTag = payTag;
      let spaSettlement: SpaSettlementInfo | undefined;
      let spaLinkHint: SpaLinkHint | undefined;
      let spaOneCTitle: string | undefined;
      let spaLinkedSaleId: string | undefined;
      let spaServiceId: string | undefined;
      /** FitGO journal card time — 1C visit time is often the slot, not the fact. */
      let spaJournalStartAt: string | undefined;
      let spaJournalEndAt: string | undefined;
      if (kind === 'SPA') {
        const spaBooking =
          matched?.id
            ? await this.prisma.spaBooking.findFirst({
                where: { id: matched.id, clubId },
                include: {
                  client: {
                    select: {
                      externalId: true,
                      firstName: true,
                      lastName: true,
                      phone: true,
                    },
                  },
                  specialist: {
                    select: {
                      externalId: true,
                      employeeCode: true,
                      firstName: true,
                      lastName: true,
                    },
                  },
                  service: {
                    select: { id: true, name: true, externalId: true },
                  },
                },
              })
            : null;
        const settled = await this.resolveSpaSettlement({
          clubId,
          booking: spaBooking
            ? {
                ...spaBooking,
                guestPhone: spaBooking.guestPhone,
              }
            : null,
          onex: s,
          paySource: primary?.paySource,
          paymentBasis: primary?.paymentBasis,
        });
        spaSettlement = settled.settlement;
        spaPayment = settled.payment;
        spaPayTag = settled.payTag;
        spaLinkHint = settled.hint;
        spaOneCTitle = settled.oneCTitle;
        spaLinkedSaleId = settled.linkedSaleExternalId;
        spaServiceId = spaBooking?.serviceId ?? spaBooking?.service?.id;
        if (spaBooking) {
          spaJournalStartAt = spaBooking.startAt.toISOString();
          spaJournalEndAt = spaBooking.endAt.toISOString();
        }
        // Always offer RELINK for admin/manager/SA — wrong auto-match must be
        // replaceable without opening a remark first.
        if (
          spaBooking &&
          spaLinkedSaleId &&
          (!spaLinkHint || spaLinkHint.kind === 'LINKED')
        ) {
          spaLinkHint =
            (await this.buildSpaRelinkHint(clubId, {
              id: spaBooking.id,
              paymentType: spaBooking.paymentType,
              crmDocRef: spaBooking.crmDocRef,
              linkedSaleExternalId: spaLinkedSaleId,
              startAt: spaBooking.startAt,
              clientExternalId: spaBooking.clientExternalId,
              guestName: spaBooking.guestName,
              client: spaBooking.client,
              specialist: spaBooking.specialist,
              service: spaBooking.service,
            })) ?? spaLinkHint;
        }
        // Sale / quota write-off ⇒ client arrived (doc may stay SCHEDULED).
        if (
          this.paymentImpliesArrived(spaPayment) ||
          this.settlementImpliesArrived(spaSettlement.status)
        ) {
          for (const m of members) {
            if (m.attendance === 'EXPECTED') m.attendance = 'ATTENDED';
          }
          counts = this.attendanceCounts(members, 1);
        }
      } else if (kind === 'PT' && this.paymentImpliesArrived(payment)) {
        for (const m of members) {
          if (m.attendance === 'EXPECTED') m.attendance = 'ATTENDED';
        }
        counts = members.length
          ? this.attendanceCounts(members, 1)
          : this.singleClientCounts(mapOnexStatusToControl(s.status), {
              arrived: true,
            });
      }

      const performerName = normalizeClassEmployeeName(s.employeeName) || '—';
      const fitgoBookedAt = matched
        ? (matched as { createdAt: Date }).createdAt?.toISOString?.()
        : undefined;
      const history = await this.buildBookingHistory({
        source: '1C',
        createdAt: matched
          ? (matched as { createdAt?: Date }).createdAt
          : s.startAt,
        bookedByUserId: (matched as { bookedByUserId?: string | null } | null)
          ?.bookedByUserId,
        origin: (matched as { origin?: string | null } | null)?.origin,
        performerName,
        fitgoBookingId: matched?.id,
        kind,
        groupApproval,
        sessionApprovalBookingId:
          kind === 'SPA' || kind === 'PT'
            ? matched?.id ?? canonicalKey
            : undefined,
        sessionApprovalKind:
          kind === 'SPA'
            ? SessionApprovalKind.SPA
            : kind === 'PT'
              ? SessionApprovalKind.PT
              : undefined,
      });
      return {
        sessionKey: canonicalKey,
        kind,
        source: '1C',
        title: s.title,
        // Journal card wins when the visit is adopted — 1C often keeps the
        // reception slot while the specialist moved the card.
        startAt: spaJournalStartAt ?? s.startAt.toISOString(),
        endAt: spaJournalEndAt ?? s.endAt?.toISOString(),
        journalStartAt: spaJournalStartAt,
        journalEndAt: spaJournalEndAt,
        visitStartAt: s.startAt.toISOString(),
        visitEndAt: s.endAt?.toISOString(),
        status: mapOnexStatusToControl(s.status),
        performerName,
        clientName:
          kind === 'GROUP' ? undefined : primary?.clientName ?? '—',
        roomTitle: s.roomTitle ?? undefined,
        number: s.number ?? undefined,
        attendeeCount: groupHeadcount ?? counts.arrivedCount,
        bookedCount: counts.bookedCount,
        arrivedCount: counts.arrivedCount,
        noShowCount: counts.noShowCount,
        payment: spaPayment,
        payTag: spaPayTag,
        needsReview: Boolean(open),
        approvalPhase,
        approvalLabel,
        approvalNotes: sessionApprovalNotes,
        returnComment: sessionReturnComment,
        returnedAt: sessionReturnedAt,
        fitgoBookingId: matched?.id,
        durationMin: s.durationMin ?? undefined,
        members,
        remark: open,
        remarksHistory: mappedRemarks,
        fitgoBookedAt,
        crmDocRef: matched
          ? (matched as { crmDocRef?: string | null }).crmDocRef ??
            s.externalId
          : s.externalId,
        priceMinor:
          blockUnit ??
          spaSettlement?.amountMinor ??
          unitPrice ??
          matchedPrice,
        groupApproval,
        spaSettlement,
        spaLinkHint,
        oneCTitle: spaOneCTitle,
        linkedSaleExternalId: spaLinkedSaleId,
        serviceId: spaServiceId,
        oneCLinked: Boolean(
          spaLinkedSaleId ||
            matched?.crmDocRef ||
            spaSettlement?.status === 'QUOTA_CONSUMED' ||
            spaSettlement?.status === 'AWAITING_PAYMENT' ||
            (spaSettlement?.status === 'PAID' &&
              spaSettlement.source === 'sale'),
        ),
        missingJournal: kind === 'SPA' && !matched?.id,
        history,
      };
    }

    const remarks = await this.prisma.sessionRemark.findMany({
      where: { clubId, sessionKey },
      include: this.remarkInclude,
      orderBy: { createdAt: 'desc' },
    });
    const mappedRemarks = remarks.map((r) => this.mapRemark(r));
    const open =
      mappedRemarks.find((r) => r.status === 'OPEN') ??
      mappedRemarks.find((r) => r.status === 'EXCLUDED') ??
      null;

    if (parsed.source === 'SALE') {
      // SPA retail (sale:SPA:…) — ClubRevenue by sale-doc basis, not TrainerPtSale.
      if (parsed.kind === 'SPA') {
        const spaSale = await this.findSpaRetailSale(clubId, parsed.id);
        if (!spaSale) throw new NotFoundException('Продажа не найдена');
        if (viewer?.ownOnly) {
          await this.assertOwnSpaRetailSale(clubId, viewer.userId, spaSale);
        }
        return this.mapSpaRetailSaleDetail(
          sessionKey,
          spaSale,
          open,
          mappedRemarks,
        );
      }
      // Prefer list cache (no 1C round-trip). Fallback: one ≤30d fetch, never multi-window loops.
      const sale = await this.findTrainerPtSale(clubId, parsed.id);
      if (!sale) throw new NotFoundException('Продажа не найдена');
      if (viewer?.ownOnly) {
        await this.assertOwnSale(clubId, viewer.userId, sale);
      }
      return this.mapSaleDetail(sessionKey, sale, open, mappedRemarks);
    }

    // FitGO-only
    const kind = parsed.kind!;
    if (kind === 'PT') {
      const b = await this.prisma.personalTrainingBooking.findFirst({
        where: { id: parsed.id, trainer: { clubId } },
        include: { client: true, trainer: true },
      });
      if (!b) throw new NotFoundException('Запись не найдена');
      if (viewer?.ownOnly && b.trainerId !== viewer.userId) {
        throw new ForbiddenException('Чужое занятие');
      }
      const status: BookingControlStatus =
        b.status === PersonalBookingStatus.COMPLETED
          ? 'COMPLETED'
          : b.status === PersonalBookingStatus.CANCELLED
            ? 'CANCELLED'
            : 'SCHEDULED';
      const payment: BookingControlPayment =
        b.isComplimentary || b.payKind === 'GIFT'
          ? 'GIFT'
          : b.payKind === 'BLOCK'
            ? 'QUOTA'
            : b.paymentStatus === 'PAID'
              ? 'PAID'
              : b.paymentStatus === 'DEBT'
                ? 'DEBT'
                : 'UNKNOWN';
      const counts = this.singleClientCounts(status, {
        arrived: this.paymentImpliesArrived(payment),
      });
      const approval = await this.loadSessionApprovalInfo(clubId, 'PT', b.id);
      const ended = b.endAt.getTime() <= Date.now();
      const ptPhase =
        status !== 'CANCELLED' && (status !== 'SCHEDULED' || ended)
          ? approval?.phase ?? ('PENDING_PERFORMER' as const)
          : approval?.phase;
      const performerName = `${b.trainer.lastName} ${b.trainer.firstName}`.trim();
      const history = await this.buildBookingHistory({
        source: 'FITGO',
        createdAt: b.createdAt,
        bookedByUserId: b.bookedByUserId,
        origin: b.origin,
        performerName,
        fitgoBookingId: b.id,
        kind: 'PT',
        sessionApprovalBookingId: b.id,
        sessionApprovalKind: SessionApprovalKind.PT,
      });
      const personal = isPersonalPtBooking(
        { ptFlow: b.ptFlow },
        {
          trainerClub: b.trainer.trainerClub,
          trainerStaff: b.trainer.trainerStaff,
        },
      );
      const ptLinkHint = personal
        ? undefined
        : await this.buildPtLinkHint(clubId, b);
      const canTrainerDelete = canClubTrainerDeletePtBooking({
        trainerId: b.trainerId,
        trainerClub: b.trainer.trainerClub,
        isComplimentary: b.isComplimentary,
        origin: b.origin,
        bookedByUserId: b.bookedByUserId,
        status: b.status,
        usageStatus: b.usageStatus,
        endAt: b.endAt,
        arrivedCount: counts.arrivedCount,
        noShowCount: counts.noShowCount,
        linkedDocExternalId: b.linkedDocExternalId ?? b.crmDocRef,
      });
      const writeOffBasis =
        payment === 'GIFT' ||
        payment === 'QUOTA' ||
        b.origin === PersonalBookingOrigin.CLIENT_BOOKED;
      const visitGlued = writeOffBasis
        ? Boolean(
            await this.prisma.onexClassSession.findFirst({
              where: { clubId, fitgoBookingRef: b.id },
              select: { id: true },
            }),
          )
        : false;
      const oneCLinked = Boolean(
        b.linkedDocExternalId || b.crmDocRef || visitGlued,
      );
      const ptExternalIdConflict = personal
        ? undefined
        : await this.cards.conflictForClient({
            clubId,
            client: {
              id: b.client.id,
              firstName: b.client.firstName,
              lastName: b.client.lastName,
              phone: b.client.phone,
              phoneNormalized: b.client.phoneNormalized,
              externalId: b.client.externalId,
            },
          });

      return {
        sessionKey,
        kind: 'PT',
        source: 'FITGO',
        title: b.isComplimentary
          ? 'Подарочная ПТ'
          : 'Персональная тренировка',
        startAt: b.startAt.toISOString(),
        endAt: b.endAt.toISOString(),
        status,
        performerName,
        performerId: b.trainerId,
        clientName: `${b.client.lastName} ${b.client.firstName}`.trim(),
        attendeeCount: counts.arrivedCount,
        bookedCount: counts.bookedCount,
        arrivedCount: counts.arrivedCount,
        noShowCount: counts.noShowCount,
        payment,
        needsReview: Boolean(open),
        fitgoBookingId: b.id,
        approvalPhase: ptPhase,
        approvalLabel:
          ptPhase === 'PENDING_PERFORMER'
            ? 'Ждёт тренера'
            : sessionApprovalLabelRu(ptPhase),
        approvalNotes: approval?.approvalNotes,
        returnComment: approval?.returnComment,
        returnedAt: approval?.returnedAt,
        members: [],
        remark: open,
        remarksHistory: mappedRemarks,
        fitgoBookedAt: b.createdAt.toISOString(),
        crmDocRef: b.crmDocRef ?? undefined,
        linkedDocExternalId: b.linkedDocExternalId ?? undefined,
        docAutoLinkBlocked: b.docAutoLinkBlocked,
        oneCLinked,
        number: b.crmDocRef ?? undefined,
        priceMinor: b.priceMinor ?? undefined,
        history,
        ptLinkHint,
        clientPhone: b.client.phone ?? undefined,
        clientIssue: b.clientIssue,
        ptExternalIdConflict,
        trainerClubPersonal: personal || undefined,
        canTrainerDelete: canTrainerDelete || undefined,
      };
    }

    if (kind === 'SPA') {
      const b = await this.prisma.spaBooking.findFirst({
        where: { id: parsed.id, clubId },
        include: { client: true, specialist: true, service: true },
      });
      if (!b) throw new NotFoundException('Запись не найдена');
      if (isSpaStaffTimeBlock(b)) {
        throw new NotFoundException(
          'Резерв времени специалиста — не в контроле',
        );
      }
      if (viewer?.ownOnly && b.specialistId !== viewer.userId) {
        throw new ForbiddenException('Чужое занятие');
      }
      const status: BookingControlStatus =
        b.status === SpaBookingStatus.COMPLETED
          ? 'COMPLETED'
          : b.status === SpaBookingStatus.CANCELLED
            ? 'CANCELLED'
            : 'SCHEDULED';
      const approval = await this.loadSessionApprovalInfo(clubId, 'SPA', b.id);
      const settled = await this.resolveSpaSettlement({
        clubId,
        booking: {
          id: b.id,
          paymentType: b.paymentType,
          paymentStatus: b.paymentStatus,
          consumedInCrmAt: b.consumedInCrmAt,
          crmDocRef: b.crmDocRef,
          linkedSaleExternalId: b.linkedSaleExternalId,
          saleAutoLinkBlocked: b.saleAutoLinkBlocked,
          startAt: b.startAt,
          partnerSource: b.partnerSource,
          client: b.client,
          clientExternalId: b.clientExternalId,
          oneCLinkStatus: b.oneCLinkStatus,
          manualPaymentConfirmedAt: b.manualPaymentConfirmedAt,
          membershipServiceName: b.membershipServiceName,
          specialist: b.specialist,
          service: b.service,
          guestName: b.guestName,
          guestPhone: b.guestPhone,
        },
      });
      // Paid sale / quota write-off ⇒ прибыло 1 even while status is SCHEDULED.
      const counts = this.singleClientCounts(status, {
        arrived:
          this.paymentImpliesArrived(settled.payment) ||
          this.settlementImpliesArrived(settled.settlement.status),
      });
      const performerName =
        `${b.specialist.lastName} ${b.specialist.firstName}`.trim();
      const history = await this.buildBookingHistory({
        source: 'FITGO',
        createdAt: b.createdAt,
        bookedByUserId: b.bookedByUserId,
        origin: b.origin,
        performerName,
        fitgoBookingId: b.id,
        kind: 'SPA',
        sessionApprovalBookingId: b.id,
        sessionApprovalKind: SessionApprovalKind.SPA,
      });
      const linkedSale =
        settled.linkedSaleExternalId ?? b.linkedSaleExternalId ?? undefined;
      let spaLinkHint = settled.hint;
      // Always offer RELINK when a sale is linked (wrong auto-match).
      if (linkedSale && (!spaLinkHint || spaLinkHint.kind === 'LINKED')) {
        spaLinkHint =
          (await this.buildSpaRelinkHint(clubId, {
            id: b.id,
            paymentType: b.paymentType,
            crmDocRef: b.crmDocRef,
            linkedSaleExternalId: linkedSale,
            startAt: b.startAt,
            clientExternalId: b.clientExternalId,
            guestName: b.guestName,
            client: b.client,
            specialist: b.specialist,
            service: b.service,
          })) ?? spaLinkHint;
      }
      return {
        sessionKey,
        kind: 'SPA',
        source: 'FITGO',
        title: b.service.name,
        startAt: b.startAt.toISOString(),
        endAt: b.endAt.toISOString(),
        status,
        performerName,
        performerId: b.specialistId,
        clientName: this.spaClientLabel(b),
        clientId: b.clientId ?? undefined,
        guestPhone: b.guestPhone ?? b.client?.phone ?? undefined,
        attendeeCount: counts.arrivedCount,
        bookedCount: counts.bookedCount,
        arrivedCount: counts.arrivedCount,
        noShowCount: counts.noShowCount,
        payment: settled.payment,
        payTag: settled.payTag,
        needsReview: Boolean(open),
        fitgoBookingId: b.id,
        approvalPhase: approval?.phase,
        approvalLabel:
          approval?.phase === 'PENDING_PERFORMER'
            ? 'Ждёт специалиста'
            : sessionApprovalLabelRu(approval?.phase),
        approvalNotes: approval?.approvalNotes,
        returnComment: approval?.returnComment,
        returnedAt: approval?.returnedAt,
        members: [],
        remark: open,
        remarksHistory: mappedRemarks,
        fitgoBookedAt: b.createdAt.toISOString(),
        crmDocRef: b.crmDocRef ?? undefined,
        priceMinor:
          settled.settlement.amountMinor ??
          b.priceMinor ??
          b.service.priceMinor ??
          undefined,
        spaSettlement: settled.settlement,
        spaLinkHint,
        oneCTitle: settled.oneCTitle,
        linkedSaleExternalId: linkedSale,
        serviceId: b.serviceId,
        oneCLinked: Boolean(
          linkedSale ||
            b.crmDocRef ||
            settled.settlement.status === 'QUOTA_CONSUMED' ||
            settled.settlement.status === 'AWAITING_PAYMENT' ||
            (settled.settlement.status === 'PAID' &&
              settled.settlement.source === 'sale'),
        ),
        history,
      };
    }

    throw new BadRequestException('Групповые FitGO-only строки не поддерживаются');
  }

  /**
   * Re-pull Документ.Занятие + разовые ПТ + ClubRevenue (SPA sales / write-offs)
   * for the selected period.
   */
  async refreshFrom1c(clubId: string, from: string, to: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      throw new BadRequestException('Некорректные даты from/to');
    }
    if (from > to) {
      throw new BadRequestException('from must be ≤ to');
    }
    let sync: Awaited<ReturnType<ClassSessionsSyncService['syncClub']>>;
    try {
      // ClassSessionsSyncService pulls day-by-day (1C loads all refs in window).
      // Short wait only: hoster WP proxy often kills the HTTP call ~60s, so a
      // 120s lock wait alone caused «Не удалось выполнить действие» on month refresh.
      sync = await this.classSessions.syncClub(clubId, {
        from,
        to,
        waitIfBusyMs: 12_000,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new BadRequestException(
        `Не удалось обновить занятия из 1С: ${msg}`,
      );
    }
    let ptUpserted = 0;
    let ptError: string | undefined;
    try {
      // Same path as club-sync: chunked pull, safe soft-deactivate (no wipe on
      // timeout/empty). Manual upsert alone used to revive rows that nightly
      // FULL then deleted again after a failed /trainer-pt-sales call.
      const pt = await this.trainerPtSalesSync.syncClub(clubId, { from, to });
      ptUpserted = pt.upserted;
      this.ptSalesCache.delete(`${clubId}|${from}|${to}`);
    } catch (e) {
      ptError = e instanceof Error ? e.message : String(e);
    }
    let revenueUpserted = 0;
    let revenueError: string | undefined;
    try {
      // skipDebt: past `to` debt snapshot would revive already-written-off
      // unpaid (e.g. Loyko 13.10 sale written off 22.10). Cash + stub enrich
      // fills «Продажа N…» / performer from /sales for SPA control.
      const rev = await this.clubRevenueSync.syncClubRange(clubId, from, to, {
        skipDebt: true,
        skipChangeLog: true,
      });
      revenueUpserted = rev.upserted;
    } catch (e) {
      revenueError = e instanceof Error ? e.message : String(e);
    }
    const parts: string[] = [];
    if (sync.endpointMissing) {
      parts.push('Шаблон GET /v1/class-sessions ещё не опубликован в 1С.');
    } else if (sync.skippedBusy) {
      parts.push(
        'Синхронизация занятий уже шла в фоне — повторите «Обновить из 1С» через минуту.',
      );
    } else {
      parts.push(`Обновлено занятий: ${sync.sessionsUpserted}.`);
    }
    if (ptError) {
      parts.push(`ПТ из продаж: ошибка (${ptError}).`);
    } else {
      parts.push(`ПТ из продаж: ${ptUpserted}.`);
    }
    if (revenueError) {
      parts.push(`Продажи SPA: ошибка (${revenueError}).`);
    } else {
      parts.push(`Продажи SPA: ${revenueUpserted}.`);
    }
    let spaRelinked = 0;
    try {
      spaRelinked = await this.relinkUnlinkedSpaInRange(clubId, from, to);
      if (spaRelinked > 0) {
        parts.push(`Привязано SPA: ${spaRelinked}.`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      parts.push(`Привязка SPA: ошибка (${msg}).`);
    }
    return {
      ...sync,
      ptSalesUpserted: ptUpserted,
      revenueUpserted,
      spaRelinked,
      message: parts.join(' '),
    };
  }

  /**
   * After 1C refresh: soft-link FitGO SPA rows that still lack crmDocRef / sale.
   * Live phone→1C with short timeout, concurrency 4, one identity per booking.
   */
  private async relinkUnlinkedSpaInRange(
    clubId: string,
    from: string,
    to: string,
  ): Promise<number> {
    const fromAt = new Date(`${from}T00:00:00.000Z`);
    const toAt = new Date(`${to}T23:59:59.999Z`);
    if (Number.isNaN(fromAt.getTime()) || Number.isNaN(toAt.getTime())) {
      return 0;
    }
    await this.syncSpecialistNamesFromOneCSnapshots(clubId, fromAt, toAt);
    const bookings = await this.prisma.spaBooking.findMany({
      where: {
        clubId,
        startAt: { gte: fromAt, lte: toAt },
        status: { not: SpaBookingStatus.CANCELLED },
        saleAutoLinkBlocked: false,
        ...SPA_BOOKING_EXCLUDE_TIME_BLOCK,
        AND: [
          {
            OR: [{ crmDocRef: null }, { crmDocRef: '' }],
          },
          {
            OR: [{ linkedSaleExternalId: null }, { linkedSaleExternalId: '' }],
          },
        ],
      },
      include: {
        client: {
          select: {
            id: true,
            externalId: true,
            firstName: true,
            lastName: true,
            phone: true,
          },
        },
        specialist: {
          select: {
            externalId: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
        service: {
          select: { id: true, name: true, externalId: true },
        },
      },
      orderBy: { startAt: 'asc' },
      take: 250,
    });

    const concurrency = 4;
    let linked = 0;
    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (cursor < bookings.length) {
        const i = cursor;
        cursor += 1;
        const b = bookings[i]!;
        const identity = await this.resolveSpaMatchIdentity(clubId, b, {
          livePhoneLookup: true,
          cacheOnly: false,
          timeoutMs: 2_000,
          allowUserFioWrite: true,
        });
        const matchOpts = {
          identity,
          livePhoneLookup: true,
          timeoutMs: 2_000,
          allowUserFioWrite: true,
        };
        const dayHit = await this.tryLinkSpaVisitByDay(b, clubId, matchOpts);
        if (dayHit && dayHit.payment === 'QUOTA') {
          linked += 1;
          continue;
        }
        const saleHit = await this.tryResolveSpaSale(b, clubId, matchOpts);
        if (
          saleHit &&
          saleHit.settlement.status !== 'NOT_IN_1C' &&
          (saleHit.linkedSaleExternalId ||
            saleHit.settlement.status === 'PAID' ||
            saleHit.settlement.status === 'AWAITING_PAYMENT')
        ) {
          linked += 1;
          continue;
        }
        if (dayHit) linked += 1;
      }
    });
    await Promise.all(workers);
    return linked;
  }

  /**
   * 1C employee FIO is authoritative for staff cards. When a snapshot in the
   * refreshed period has a different name for the same employee code, rename
   * the User card and rewrite Onex / ClubRevenue name snapshots that still
   * carry the old string. SpaBooking rows read the card — no per-row patch.
   */
  private async syncSpecialistNamesFromOneCSnapshots(
    clubId: string,
    fromAt: Date,
    toAt: Date,
  ): Promise<void> {
    const staff = await this.prisma.user.findMany({
      where: {
        clubId,
        OR: [
          { externalId: { not: null } },
          { employeeCode: { not: null } },
        ],
        roles: {
          some: {
            role: {
              in: [Role.SPECIALIST, Role.TRAINER, Role.ADMIN, Role.MANAGER],
            },
          },
        },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        externalId: true,
        employeeCode: true,
      },
      take: 400,
    });
    if (!staff.length) return;

    const codeToStaff = new Map<
      string,
      { id: string; firstName: string; lastName: string; display: string }
    >();
    for (const s of staff) {
      const display = `${s.lastName} ${s.firstName}`.trim();
      const entry = {
        id: s.id,
        firstName: s.firstName,
        lastName: s.lastName,
        display,
      };
      for (const raw of [s.externalId, s.employeeCode]) {
        const t = raw?.trim();
        if (t) codeToStaff.set(t.toLowerCase(), entry);
      }
    }

    const sessions = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        isActive: true,
        startAt: { gte: fromAt, lte: toAt },
        employeeExternalId: { not: null },
        employeeName: { not: null },
      },
      select: {
        employeeExternalId: true,
        employeeName: true,
      },
      take: 2_000,
    });
    const sales = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        isActive: true,
        occurredAt: { gte: fromAt, lte: toAt },
        OR: [
          { performerExternalId: { not: null }, performerName: { not: null } },
          { employeeExternalId: { not: null }, employeeName: { not: null } },
        ],
      },
      select: {
        performerExternalId: true,
        performerName: true,
        employeeExternalId: true,
        employeeName: true,
      },
      take: 2_000,
    });

    type Rename = {
      userId: string;
      oldDisplay: string;
      newFirst: string;
      newLast: string;
      newDisplay: string;
      codes: string[];
    };
    const renames = new Map<string, Rename>();

    const consider = (codeRaw: string | null | undefined, nameRaw: string | null | undefined) => {
      const code = codeRaw?.trim();
      const name = nameRaw?.trim();
      if (!code || !name) return;
      const staffHit = codeToStaff.get(code.toLowerCase());
      if (!staffHit) return;
      const oneCNorm = normalizeLabel(name);
      const appNorm = normalizeLabel(staffHit.display);
      if (!oneCNorm || oneCNorm === appNorm) return;
      const parts = name.split(/\s+/).filter(Boolean);
      if (parts.length < 2) return;
      const newLast = parts[0]!;
      const newFirst = parts.slice(1).join(' ');
      const existing = renames.get(staffHit.id);
      if (existing) {
        existing.codes.push(code);
        return;
      }
      renames.set(staffHit.id, {
        userId: staffHit.id,
        oldDisplay: staffHit.display,
        newFirst,
        newLast,
        newDisplay: `${newLast} ${newFirst}`.trim(),
        codes: [code],
      });
    };

    for (const s of sessions) {
      consider(s.employeeExternalId, s.employeeName);
    }
    for (const s of sales) {
      consider(s.performerExternalId, s.performerName);
      consider(s.employeeExternalId, s.employeeName);
    }

    for (const r of renames.values()) {
      await this.prisma.user
        .update({
          where: { id: r.userId },
          data: { firstName: r.newFirst, lastName: r.newLast },
        })
        .catch(() => undefined);
      await this.prisma.onexClassSession
        .updateMany({
          where: {
            clubId,
            employeeName: r.oldDisplay,
            OR: r.codes.map((c) => ({ employeeExternalId: c })),
          },
          data: { employeeName: r.newDisplay },
        })
        .catch(() => undefined);
      await this.prisma.clubRevenueEntry
        .updateMany({
          where: {
            clubId,
            performerName: r.oldDisplay,
            OR: r.codes.map((c) => ({ performerExternalId: c })),
          },
          data: { performerName: r.newDisplay },
        })
        .catch(() => undefined);
      await this.prisma.clubRevenueEntry
        .updateMany({
          where: {
            clubId,
            employeeName: r.oldDisplay,
            OR: r.codes.map((c) => ({ employeeExternalId: c })),
          },
          data: { employeeName: r.newDisplay },
        })
        .catch(() => undefined);
    }
  }

  /**
   * Mark GROUP roster member arrived / no-show in 1C and mirror locally.
   * Admin / manager / super-admin only (enforced by controller roles).
   */
  async setGroupAttendance(
    clubId: string,
    sessionKey: string,
    clientExternalId: string,
    attendance: 'ATTENDED' | 'NO_SHOW',
  ): Promise<BookingControlDetail> {
    const clientId = clientExternalId?.trim();
    if (!clientId) {
      throw new BadRequestException('Не указан клиент');
    }
    if (attendance !== 'ATTENDED' && attendance !== 'NO_SHOW') {
      throw new BadRequestException('attendance: ATTENDED или NO_SHOW');
    }

    const parsed = parseSessionKey(sessionKey);
    if (!parsed || parsed.source !== '1C') {
      throw new BadRequestException(
        'Явку можно ставить только по занятию из 1С',
      );
    }

    const session = await this.findOnexSessionForControl(
      clubId,
      parsed.id,
      'wide',
    );
    if (!session) throw new NotFoundException('Занятие не найдено');
    if (session.kind !== OnexClassKind.GROUP) {
      throw new BadRequestException(
        'Отметки Прибыл/Не прибыл доступны только для групповых занятий',
      );
    }
    if (session.payrollLocked) {
      throw new BadRequestException(
        'Период ЗП закрыт — явку менять нельзя',
      );
    }

    const member = session.members.find((m) => m.externalId === clientId);
    if (!member) {
      throw new NotFoundException('Клиент не в составе занятия');
    }
    if (member.cancelled) {
      throw new BadRequestException('Строка отменена — явку менять нельзя');
    }

    const provider = this.fitness.getProvider();
    if (!provider.setClassSessionAttendance) {
      throw new BadRequestException(
        'Провайдер 1С не поддерживает запись явки (нужен FitGO HTTP)',
      );
    }

    try {
      await provider.setClassSessionAttendance({
        appointmentId: session.externalId,
        clientExternalId: clientId,
        attendance,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new BadRequestException(
        msg.includes('FitGO 1C API')
          ? msg
          : `Не удалось записать явку в 1С: ${msg}`,
      );
    }

    const dbAttendance =
      attendance === 'ATTENDED'
        ? OnexClassMemberAttendance.ATTENDED
        : OnexClassMemberAttendance.NO_SHOW;

    await this.prisma.onexClassSessionMember.update({
      where: { id: member.id },
      data: { attendance: dbAttendance },
    });

    const members = await this.prisma.onexClassSessionMember.findMany({
      where: { sessionId: session.id },
    });
    const arrivedCount = members.filter(
      (m) =>
        !m.cancelled &&
        m.attendance === OnexClassMemberAttendance.ATTENDED,
    ).length;
    await this.prisma.onexClassSession.update({
      where: { id: session.id },
      data: { attendedCount: arrivedCount },
    });

    return this.detail(clubId, onexSessionKey(session.externalId));
  }

  /**
   * Cancel one GROUP roster row in 1C (free the slot) without closing the class.
   * Mirrors admin task «Исключить»; also drops the client from open BOOKING_CONFIRM.
   */
  async excludeGroupMember(
    clubId: string,
    sessionKey: string,
    clientExternalId: string,
  ): Promise<BookingControlDetail> {
    const clientId = clientExternalId?.trim();
    if (!clientId) {
      throw new BadRequestException('Не указан клиент');
    }

    const parsed = parseSessionKey(sessionKey);
    if (!parsed || parsed.source !== '1C') {
      throw new BadRequestException(
        'Исключение доступно только по занятию из 1С',
      );
    }

    const session = await this.findOnexSessionForControl(
      clubId,
      parsed.id,
      'wide',
    );
    if (!session) throw new NotFoundException('Занятие не найдено');
    if (session.kind !== OnexClassKind.GROUP) {
      throw new BadRequestException(
        'Исключение доступно только для групповых занятий',
      );
    }
    if (session.payrollLocked) {
      throw new BadRequestException(
        'Период ЗП закрыт — состав менять нельзя',
      );
    }

    const member = session.members.find((m) => m.externalId === clientId);
    if (!member) {
      throw new NotFoundException('Клиент не в составе занятия');
    }

    const key = onexSessionKey(session.externalId);

    if (!member.cancelled) {
      const provider = this.fitness.getProvider();
      if (!provider.cancelClassSessionMember) {
        throw new BadRequestException(
          'Провайдер 1С не поддерживает исключение из состава (нужен FitGO HTTP)',
        );
      }

      try {
        await provider.cancelClassSessionMember({
          appointmentId: session.externalId,
          clientExternalId: clientId,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new BadRequestException(
          msg.includes('FitGO 1C') || msg.includes('1C')
            ? msg
            : `Не удалось исключить из 1С: ${msg}`,
        );
      }

      await this.prisma.onexClassSessionMember.update({
        where: { id: member.id },
        data: {
          cancelled: true,
          attendance: OnexClassMemberAttendance.CANCELLED,
        },
      });

      const members = await this.prisma.onexClassSessionMember.findMany({
        where: { sessionId: session.id },
      });
      const arrivedCount = members.filter(
        (m) =>
          !m.cancelled &&
          m.attendance === OnexClassMemberAttendance.ATTENDED,
      ).length;
      await this.prisma.onexClassSession.update({
        where: { id: session.id },
        data: { attendedCount: arrivedCount },
      });
    }

    const approval = await this.findGroupApprovalRow(clubId, key, sessionKey);
    if (approval) {
      const prevSeen = this.parseSeenIds(approval.trainerSeenClientIds);
      const seen = prevSeen.filter((id) => id !== clientId);
      if (seen.length !== prevSeen.length) {
        await this.prisma.groupClassApproval.update({
          where: { id: approval.id },
          data: { trainerSeenClientIds: seen },
        });
      }
    }

    await this.syncBookingConfirmAfterExclude(clubId, key, clientId);
    await this.cancelFitgoGroupBookingAfterExclude(
      clubId,
      session.externalId,
      clientId,
    );

    return this.detail(clubId, key);
  }

  /** Mirror admin exclude into FitGO GP booking + drop orphan PENDING visit. */
  private async cancelFitgoGroupBookingAfterExclude(
    clubId: string,
    appointmentId: string,
    clientExternalId: string,
  ) {
    const client = await this.prisma.user.findFirst({
      where: { clubId, externalId: clientExternalId },
      select: { id: true },
    });
    if (!client) return;

    const booking = await this.prisma.groupClassBooking.findFirst({
      where: {
        clientId: client.id,
        appointmentId,
        status: {
          in: [
            GroupClassBookingStatus.CONFIRMED,
            GroupClassBookingStatus.PENDING_1C,
            GroupClassBookingStatus.COMPLETED,
          ],
        },
      },
      select: { id: true },
    });
    if (!booking) return;

    await this.prisma.groupClassBooking.update({
      where: { id: booking.id },
      data: {
        status: GroupClassBookingStatus.CANCELLED,
        cancelledAt: new Date(),
        usageStatus: 'CANCELLED',
      },
    });
    await this.prisma.clubVisitEvent.deleteMany({
      where: {
        bookingId: booking.id,
        verification: VisitVerification.PENDING,
        source: VisitSource.BOOKING_GROUP,
      },
    });
  }

  /** Drop client from open BOOKING_CONFIRM task for this session (reformer queue). */
  private async syncBookingConfirmAfterExclude(
    clubId: string,
    sessionKey: string,
    clientExternalId: string,
  ) {
    const open = await this.prisma.adminTask.findMany({
      where: {
        clubId,
        source: 'BOOKING_CONFIRM',
        status: {
          in: [AdminTaskStatus.OPEN, AdminTaskStatus.IN_PROGRESS],
        },
      },
      select: {
        id: true,
        title: true,
        status: true,
        completedAt: true,
        meta: true,
      },
      take: 80,
    });
    const task = open.find((t) => {
      const meta = (t.meta ?? {}) as Record<string, unknown>;
      return (
        typeof meta.sessionKey === 'string' &&
        meta.sessionKey.trim() === sessionKey
      );
    });
    if (!task) return;

    const meta = (task.meta ?? {}) as Record<string, unknown>;
    const clients = Array.isArray(meta.clients)
      ? ([...meta.clients] as Array<Record<string, unknown>>)
      : [];
    if (!clients.some((c) => c.externalId === clientExternalId)) return;

    const remaining = clients.filter((c) => c.externalId !== clientExternalId);
    const allConfirmed =
      remaining.length > 0 && remaining.every((c) => c.confirmed === true);
    const noneLeft = remaining.length === 0;

    let nextStatus: AdminTaskStatus = task.status;
    let completedAt: Date | null = task.completedAt;
    if (noneLeft) {
      nextStatus = AdminTaskStatus.CANCELLED;
      completedAt = new Date();
    } else if (allConfirmed) {
      nextStatus = AdminTaskStatus.DONE;
      completedAt = new Date();
    } else if (task.status === AdminTaskStatus.OPEN) {
      nextStatus = AdminTaskStatus.IN_PROGRESS;
    }

    const nextMeta = {
      ...meta,
      clients: remaining,
      phone:
        remaining.find(
          (c) =>
            c.confirmed !== true &&
            typeof c.phone === 'string' &&
            String(c.phone).trim(),
        )?.phone ??
        remaining.find(
          (c) => typeof c.phone === 'string' && String(c.phone).trim(),
        )?.phone ??
        null,
    } as Prisma.InputJsonValue;

    await this.prisma.adminTask.update({
      where: { id: task.id },
      data: {
        meta: nextMeta,
        status: nextStatus,
        completedAt,
        title:
          noneLeft || !/подтвердить\s+\d+/i.test(task.title)
            ? task.title
            : task.title.replace(
                /подтвердить\s+\d+/i,
                `подтвердить ${remaining.length}`,
              ),
      },
    });
  }

  /** Trainer checkmarks (FitGO-only). Changing after admin confirm clears admin approval. */
  async saveTrainerSeen(
    actor: JwtPayload,
    sessionKey: string,
    seenClientIds: string[],
    comment?: string,
  ): Promise<BookingControlDetail> {
    const clubId = requireClubId(actor);
    const session = await this.requireGroupOnex(clubId, sessionKey);
    const key = onexSessionKey(session.externalId);
    await this.assertOwnOnex(clubId, actor.sub, session);
    this.assertGroupEditable(session);

    const allowed = new Set(
      session.members.filter((m) => !m.cancelled).map((m) => m.externalId),
    );
    const clean = [
      ...new Set(
        (seenClientIds ?? [])
          .map((id) => String(id).trim())
          .filter((id) => id && allowed.has(id)),
      ),
    ];

    const existing = await this.findGroupApprovalRow(clubId, key, sessionKey);
    const draftComment = comment?.trim();
    const phase = groupApprovalPhase({
      trainerApprovedAt: existing?.trainerApprovedAt?.toISOString() ?? null,
      adminApprovedAt: existing?.adminApprovedAt?.toISOString() ?? null,
      overrideApprovedAt: existing?.overrideApprovedAt?.toISOString() ?? null,
    });
    // Comment: draft before confirm, or update while waiting for admin.
    const canStoreComment =
      draftComment !== undefined &&
      (!existing?.trainerApprovedAt || phase === 'PENDING_ADMIN');
    const notePatch =
      canStoreComment && draftComment
        ? { trainerComment: draftComment }
        : canStoreComment && draftComment === ''
          ? { trainerComment: null }
          : {};

    const clearAdmin = Boolean(
      existing?.adminApprovedAt || existing?.overrideApprovedAt,
    );

    await this.prisma.groupClassApproval.upsert({
      where: { clubId_sessionKey: { clubId, sessionKey: key } },
      create: {
        clubId,
        sessionKey: key,
        trainerSeenClientIds: clean,
        ...notePatch,
      },
      update: {
        trainerSeenClientIds: clean,
        ...notePatch,
        ...(clearAdmin
          ? {
              adminUserId: null,
              adminName: null,
              adminApprovedAt: null,
              adminComment: null,
              overrideUserId: null,
              overrideName: null,
              overrideApprovedAt: null,
              overrideComment: null,
              returnedByUserId: actor.sub,
              returnedAt: new Date(),
              ...(draftComment
                ? { returnComment: draftComment }
                : {}),
            }
          : {}),
      },
    });

    if (clearAdmin || (canStoreComment && draftComment)) {
      const actorName = await this.actorDisplayName(clubId, actor.sub);
      await this.ensureApprovalNotesMigrated(clubId, key, existing);
      await this.appendApprovalNote(clubId, key, {
        authorId: actor.sub,
        authorName: actorName,
        authorRole: 'TRAINER',
        action: clearAdmin ? 'RETURN' : 'CONFIRM',
        text:
          draftComment ||
          (clearAdmin ? 'Изменены отметки явки' : 'Обновлено тренером'),
      });
    }

    return this.detail(clubId, key, {
      userId: actor.sub,
      ownOnly: true,
    });
  }

  /**
   * Confirm GROUP session.
   * Trainer → PENDING_ADMIN; Admin → APPROVED; SA/Manager → override APPROVED.
   */
  async approveGroup(
    actor: JwtPayload,
    sessionKey: string,
    comment?: string,
  ): Promise<BookingControlDetail> {
    const parsed = parseSessionKey(sessionKey);
    if (
      parsed?.source === 'FITGO' &&
      (parsed.kind === 'PT' || parsed.kind === 'SPA')
    ) {
      return this.approveFitgoBooking(
        actor,
        parsed.kind,
        parsed.id,
        comment,
      );
    }

    const clubId = requireClubId(actor);
    if (parsed?.source === '1C') {
      const onex = await this.findOnexSessionForControl(
        clubId,
        parsed.id,
        'narrow',
      );
      if (onex?.kind === OnexClassKind.SPA) {
        return this.approveSpaFromOnex(actor, onex, comment);
      }
      if (onex?.kind === OnexClassKind.PT) {
        const matched = await this.findMatchingFitgoBooking(
          clubId,
          'PT',
          onex,
          undefined,
        );
        if (matched) {
          return this.approveFitgoBooking(actor, 'PT', matched.id, comment);
        }
        throw new BadRequestException(
          'ПТ из 1С без записи FitGO не требует подтверждения тренера',
        );
      }
    }
    const session = await this.requireGroupOnex(clubId, sessionKey);
    const key = onexSessionKey(session.externalId);
    this.assertGroupEditable(session);
    this.assertSessionEnded(session);

    const roles = actor.roles ?? [];
    const isOverride =
      roles.includes(UserRole.SUPER_ADMIN) ||
      roles.includes(UserRole.MANAGER);
    const isAdmin = roles.includes(UserRole.ADMIN);
    const isTrainer = roles.includes(UserRole.TRAINER);

    if (!isOverride && !isAdmin && !isTrainer) {
      throw new ForbiddenException('Нет прав на подтверждение');
    }

    if (!isOverride && !isAdmin) {
      await this.assertOwnOnex(clubId, actor.sub, session);
    }

    const actorName = await this.actorDisplayName(clubId, actor.sub);
    const note = comment?.trim() || null;
    const now = new Date();

    const existing = await this.findGroupApprovalRow(clubId, key, sessionKey);
    await this.ensureApprovalNotesMigrated(clubId, key, existing);

    if (isOverride) {
      await this.prisma.groupClassApproval.upsert({
        where: { clubId_sessionKey: { clubId, sessionKey: key } },
        create: {
          clubId,
          sessionKey: key,
          overrideUserId: actor.sub,
          overrideName: actorName,
          overrideApprovedAt: now,
          ...(note ? { overrideComment: note } : {}),
          returnedByUserId: null,
          returnedByName: null,
          returnedAt: null,
        },
        update: {
          overrideUserId: actor.sub,
          overrideName: actorName,
          overrideApprovedAt: now,
          ...(note ? { overrideComment: note } : {}),
          returnedByUserId: null,
          returnedByName: null,
          returnedAt: null,
        },
      });
      await this.appendApprovalNote(clubId, key, {
        authorId: actor.sub,
        authorName: actorName,
        authorRole: 'OVERRIDE',
        action: 'CONFIRM',
        text: note,
      });
    } else if (isAdmin) {
      if (!existing?.trainerApprovedAt) {
        throw new BadRequestException(
          'Сначала тренер должен подтвердить занятие',
        );
      }
      if (existing.sessionKey === key) {
        await this.prisma.groupClassApproval.update({
          where: { clubId_sessionKey: { clubId, sessionKey: key } },
          data: {
            adminUserId: actor.sub,
            adminName: actorName,
            adminApprovedAt: now,
            ...(note ? { adminComment: note } : {}),
            returnedByUserId: null,
            returnedByName: null,
            returnedAt: null,
          },
        });
      } else {
        // Alias key (Forma) → create canonical row for admin confirm.
        await this.prisma.groupClassApproval.create({
          data: {
            clubId,
            sessionKey: key,
            trainerUserId: existing.trainerUserId,
            trainerName: existing.trainerName,
            trainerApprovedAt: existing.trainerApprovedAt,
            trainerComment: existing.trainerComment,
            trainerSeenClientIds: this.parseSeenIds(
              existing.trainerSeenClientIds,
            ),
            adminUserId: actor.sub,
            adminName: actorName,
            adminApprovedAt: now,
            ...(note ? { adminComment: note } : {}),
          },
        });
      }
      await this.appendApprovalNote(clubId, key, {
        authorId: actor.sub,
        authorName: actorName,
        authorRole: 'ADMIN',
        action: 'CONFIRM',
        text: note,
      });
    } else {
      // Trainer
      await this.prisma.groupClassApproval.upsert({
        where: { clubId_sessionKey: { clubId, sessionKey: key } },
        create: {
          clubId,
          sessionKey: key,
          trainerUserId: actor.sub,
          trainerName: actorName,
          trainerApprovedAt: now,
          ...(note ? { trainerComment: note } : {}),
          trainerSeenClientIds: existing?.trainerSeenClientIds ?? [],
        },
        update: {
          trainerUserId: actor.sub,
          trainerName: actorName,
          trainerApprovedAt: now,
          ...(note ? { trainerComment: note } : {}),
          // Re-confirm after rework clears prior admin/override stamps
          adminUserId: null,
          adminName: null,
          adminApprovedAt: null,
          overrideUserId: null,
          overrideName: null,
          overrideApprovedAt: null,
          returnedByUserId: null,
          returnedByName: null,
          returnedAt: null,
        },
      });
      await this.appendApprovalNote(clubId, key, {
        authorId: actor.sub,
        authorName: actorName,
        authorRole: 'TRAINER',
        action: 'CONFIRM',
        text: note,
      });
    }

    return this.detail(clubId, key, {
      userId: actor.sub,
      ownOnly: !isOverride && !isAdmin,
    });
  }

  /** Confirm FitGO PT/SPA booking via SessionApproval (performer → admin → payroll). */
  private async approveFitgoBooking(
    actor: JwtPayload,
    kind: 'PT' | 'SPA',
    bookingId: string,
    comment?: string,
  ): Promise<BookingControlDetail> {
    const clubId = requireClubId(actor);
    const roles = actor.roles ?? [];
    const isOverride =
      roles.includes(UserRole.SUPER_ADMIN) ||
      roles.includes(UserRole.MANAGER);
    const isAdmin = roles.includes(UserRole.ADMIN);
    const isPerformer =
      (kind === 'PT' && roles.includes(UserRole.TRAINER)) ||
      (kind === 'SPA' && roles.includes(UserRole.SPECIALIST));

    if (!isOverride && !isAdmin && !isPerformer) {
      throw new ForbiddenException('Нет прав на подтверждение');
    }

    const prismaKind =
      kind === 'PT' ? SessionApprovalKind.PT : SessionApprovalKind.SPA;
    const note = comment?.trim() || null;
    const key = fitgoSessionKey(kind, bookingId);

    if (kind === 'SPA') {
      const booking = await this.prisma.spaBooking.findFirst({
        where: { id: bookingId, clubId },
      });
      if (!booking) throw new NotFoundException('Запись не найдена');
      if (booking.status === SpaBookingStatus.CANCELLED) {
        throw new BadRequestException('Запись отменена');
      }
      this.assertSessionEnded(booking);
    }

    const actorName = await this.actorDisplayName(clubId, actor.sub);
    let noteRole: 'TRAINER' | 'ADMIN' | 'OVERRIDE' = 'TRAINER';

    if (isOverride) {
      await this.sessionApproval.ensureApproval(prismaKind, bookingId, clubId);
      await this.prisma.sessionApproval.update({
        where: {
          kind_bookingId: { kind: prismaKind, bookingId },
        },
        data: {
          overrideApprovedAt: new Date(),
          overrideApprovedById: actor.sub,
          returnedAt: null,
          returnReason: null,
        },
      });
      noteRole = 'OVERRIDE';
    } else if (isAdmin) {
      const row = await this.sessionApproval.ensureApproval(
        prismaKind,
        bookingId,
        clubId,
      );
      if (!row.performerConfirmedAt) {
        throw new BadRequestException(
          'Сначала исполнитель должен подтвердить запись',
        );
      }
      await this.sessionApproval.adminApprove(actor, prismaKind, bookingId);
      noteRole = 'ADMIN';
    } else {
      await this.sessionApproval.confirmPerformer(actor, prismaKind, bookingId);
      noteRole = 'TRAINER';
    }

    await this.appendApprovalNote(clubId, key, {
      authorId: actor.sub,
      authorName: actorName,
      authorRole: noteRole,
      action: 'CONFIRM',
      text: note,
    });

    return this.detail(clubId, key, {
      userId: actor.sub,
      ownOnly: !isOverride && !isAdmin,
    });
  }

  /** 1C SPA session with no FitGO booking: same two-step approval, keyed by 1c:{id}. */
  private async approveSpaFromOnex(
    actor: JwtPayload,
    session: {
      externalId: string;
      number: string | null;
      startAt: Date;
      endAt: Date | null;
      employeeExternalId: string | null;
      title: string;
      payrollLocked: boolean;
    },
    _comment?: string,
  ): Promise<BookingControlDetail> {
    const clubId = requireClubId(actor);
    this.assertGroupEditable(session);
    this.assertSessionEnded(session);

    const matched = await this.findMatchingFitgoBooking(
      clubId,
      'SPA',
      session,
      undefined,
    );
    if (matched) {
      return this.approveFitgoBooking(actor, 'SPA', matched.id, _comment);
    }

    const roles = actor.roles ?? [];
    const isOverride =
      roles.includes(UserRole.SUPER_ADMIN) ||
      roles.includes(UserRole.MANAGER);
    const isAdmin = roles.includes(UserRole.ADMIN);
    const isPerformer = roles.includes(UserRole.SPECIALIST);
    if (!isOverride && !isAdmin && !isPerformer) {
      throw new ForbiddenException('Нет прав на подтверждение');
    }
    if (!isOverride && !isAdmin && session.employeeExternalId) {
      const user = await this.prisma.user.findFirst({
        where: { id: actor.sub, clubId },
        select: { externalId: true },
      });
      if (
        user?.externalId &&
        user.externalId !== session.employeeExternalId
      ) {
        throw new ForbiddenException('Чужое занятие');
      }
    }

    const bookingId = onexSessionKey(session.externalId);
    const now = new Date();
    if (isOverride) {
      await this.prisma.sessionApproval.upsert({
        where: { kind_bookingId: { kind: SessionApprovalKind.SPA, bookingId } },
        create: {
          clubId,
          kind: SessionApprovalKind.SPA,
          bookingId,
          overrideApprovedAt: now,
          overrideApprovedById: actor.sub,
        },
        update: {
          overrideApprovedAt: now,
          overrideApprovedById: actor.sub,
          returnedAt: null,
          returnReason: null,
        },
      });
    } else if (isAdmin) {
      const row = await this.sessionApproval.ensureApproval(
        SessionApprovalKind.SPA,
        bookingId,
        clubId,
      );
      if (!row.performerConfirmedAt) {
        throw new BadRequestException(
          'Сначала специалист должен подтвердить запись',
        );
      }
      await this.sessionApproval.adminApprove(
        actor,
        SessionApprovalKind.SPA,
        bookingId,
      );
    } else {
      await this.prisma.sessionApproval.upsert({
        where: { kind_bookingId: { kind: SessionApprovalKind.SPA, bookingId } },
        create: {
          clubId,
          kind: SessionApprovalKind.SPA,
          bookingId,
          performerConfirmedAt: now,
        },
        update: {
          performerConfirmedAt: now,
          adminApprovedAt: null,
          adminApprovedById: null,
          overrideApprovedAt: null,
          overrideApprovedById: null,
          returnedAt: null,
          returnReason: null,
        },
      });
    }

    return this.detail(clubId, bookingId, {
      userId: actor.sub,
      ownOnly: !isOverride && !isAdmin,
    });
  }

  /**
   * Manager / super-admin: stamp many ended GROUP sessions as trainer or admin.
   * Either stamp makes the session payroll-eligible.
   */
  async bulkApproveGroups(
    actor: JwtPayload,
    input: {
      from: string;
      to: string;
      role: 'trainer' | 'admin';
      sessionKeys: string[];
    },
  ): Promise<{ confirmed: number; skipped: number }> {
    const roles = actor.roles ?? [];
    if (
      !roles.includes(UserRole.SUPER_ADMIN) &&
      !roles.includes(UserRole.MANAGER)
    ) {
      throw new ForbiddenException(
        'Массовое подтверждение доступно управляющему и супер-админу',
      );
    }
    if (input.role !== 'trainer' && input.role !== 'admin') {
      throw new BadRequestException('Укажите подтверждение: тренер или админ');
    }
    const keys = [
      ...new Set(
        (input.sessionKeys ?? []).map((k) => k.trim()).filter(Boolean),
      ),
    ];
    if (!keys.length) {
      throw new BadRequestException('Не выбраны занятия');
    }
    const fromD = new Date(`${input.from.trim()}T00:00:00`);
    const toD = new Date(`${input.to.trim()}T23:59:59.999`);
    if (Number.isNaN(fromD.getTime()) || Number.isNaN(toD.getTime())) {
      throw new BadRequestException('Некорректные даты from/to');
    }

    const clubId = requireClubId(actor);
    const actorName = await this.actorDisplayName(clubId, actor.sub);
    const now = new Date();
    const externalIds = keys
      .map((k) => parseSessionKey(k))
      .filter((p): p is NonNullable<typeof p> => p?.source === '1C')
      .map((p) => p.id);

    const sessions = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        kind: OnexClassKind.GROUP,
        isActive: true,
        externalId: { in: externalIds },
        startAt: { gte: fromD, lte: toD },
      },
    });
    const approvals = await this.prisma.groupClassApproval.findMany({
      where: { clubId, sessionKey: { in: keys } },
    });
    const byExt = new Map(sessions.map((s) => [s.externalId, s]));
    const byKey = new Map(approvals.map((a) => [a.sessionKey, a]));

    let confirmed = 0;
    let skipped = 0;
    for (const key of keys) {
      const parsed = parseSessionKey(key);
      const session =
        parsed?.source === '1C' ? byExt.get(parsed.id) : undefined;
      if (!session) {
        skipped += 1;
        continue;
      }
      if (isGymFloorSessionTitle(session.title)) {
        skipped += 1;
        continue;
      }
      const endedAt = session.endAt ?? session.startAt;
      if (
        session.payrollLocked ||
        session.status === OnexClassStatus.CANCELLED ||
        endedAt > now
      ) {
        skipped += 1;
        continue;
      }
      const row = byKey.get(key);
      if (row?.adminApprovedAt || row?.overrideApprovedAt) {
        skipped += 1;
        continue;
      }

      const clearReturn = {
        returnedByUserId: null,
        returnedByName: null,
        returnedAt: null,
        returnComment: null,
      };

      if (input.role === 'admin') {
        await this.prisma.groupClassApproval.upsert({
          where: { clubId_sessionKey: { clubId, sessionKey: key } },
          create: {
            clubId,
            sessionKey: key,
            adminUserId: actor.sub,
            adminName: actorName,
            adminApprovedAt: now,
            adminComment: 'Массовое подтверждение админом',
          },
          update: {
            adminUserId: actor.sub,
            adminName: actorName,
            adminApprovedAt: now,
            adminComment: 'Массовое подтверждение админом',
            ...clearReturn,
          },
        });
      } else {
        await this.prisma.groupClassApproval.upsert({
          where: { clubId_sessionKey: { clubId, sessionKey: key } },
          create: {
            clubId,
            sessionKey: key,
            trainerUserId: actor.sub,
            trainerName: actorName,
            trainerApprovedAt: now,
            trainerComment: 'Массовое подтверждение тренером',
            overrideUserId: actor.sub,
            overrideName: actorName,
            overrideApprovedAt: now,
            overrideComment: 'Массовое подтверждение тренером',
          },
          update: {
            ...(row?.trainerApprovedAt
              ? {}
              : {
                  trainerUserId: actor.sub,
                  trainerName: actorName,
                  trainerApprovedAt: now,
                  trainerComment: 'Массовое подтверждение тренером',
                }),
            overrideUserId: actor.sub,
            overrideName: actorName,
            overrideApprovedAt: now,
            overrideComment: 'Массовое подтверждение тренером',
            ...clearReturn,
          },
        });
      }
      confirmed += 1;
    }

    return { confirmed, skipped };
  }

  /**
   * Admin / SA / Manager: return GROUP / SPA / PT for rework.
   * - trainer/performer (default): clear performer + admin → PENDING_PERFORMER
   * - admin: keep performer, clear admin → PENDING_ADMIN
   * Works for APPROVED sessions too (admin can send SPA back after dual confirm).
   */
  async returnGroupApproval(
    actor: JwtPayload,
    sessionKey: string,
    comment?: string,
    target: 'trainer' | 'admin' = 'trainer',
  ): Promise<BookingControlDetail> {
    const clubId = requireClubId(actor);
    if (!this.isAdminLike(actor)) {
      throw new ForbiddenException('Только администратор');
    }

    const parsed = parseSessionKey(sessionKey?.trim() ?? '');
    const approvalTarget = target === 'admin' ? 'admin' : 'performer';

    // FitGO SPA / PT
    if (
      parsed?.source === 'FITGO' &&
      (parsed.kind === 'PT' || parsed.kind === 'SPA')
    ) {
      await this.sessionApproval.returnApproval(
        actor,
        parsed.kind === 'PT'
          ? SessionApprovalKind.PT
          : SessionApprovalKind.SPA,
        parsed.id,
        comment,
        approvalTarget,
      );
      return this.detail(clubId, fitgoSessionKey(parsed.kind, parsed.id));
    }

    // 1C SPA / PT matched to FitGO booking
    if (parsed?.source === '1C') {
      const onex = await this.findOnexSessionForControl(
        clubId,
        parsed.id,
        'narrow',
      );
      if (onex?.kind === OnexClassKind.SPA) {
        const matched = await this.findMatchingFitgoBooking(
          clubId,
          'SPA',
          onex,
          undefined,
        );
        if (matched) {
          await this.sessionApproval.returnApproval(
            actor,
            SessionApprovalKind.SPA,
            matched.id,
            comment,
            approvalTarget,
          );
          return this.detail(clubId, sessionKey.trim());
        }
        throw new BadRequestException(
          'SPA из 1С без записи FitGO — верните через задачу сотруднику',
        );
      }
      if (onex?.kind === OnexClassKind.PT) {
        const matched = await this.findMatchingFitgoBooking(
          clubId,
          'PT',
          onex,
          undefined,
        );
        if (matched) {
          await this.sessionApproval.returnApproval(
            actor,
            SessionApprovalKind.PT,
            matched.id,
            comment,
            approvalTarget,
          );
          return this.detail(clubId, sessionKey.trim());
        }
        throw new BadRequestException(
          'ПТ из 1С без записи FitGO нельзя вернуть по цепочке — поставьте задачу сотруднику',
        );
      }
    }

    const session = await this.requireGroupOnex(clubId, sessionKey);
    const key = onexSessionKey(session.externalId);
    this.assertGroupEditable(session);

    const actorName = await this.actorDisplayName(clubId, actor.sub);
    const note = comment?.trim() || null;
    const now = new Date();
    const roles = actor.roles ?? [];
    const authorRole =
      roles.includes(UserRole.SUPER_ADMIN) || roles.includes(UserRole.MANAGER)
        ? ('OVERRIDE' as const)
        : ('ADMIN' as const);

    const existing = await this.findGroupApprovalRow(clubId, key, sessionKey);
    await this.ensureApprovalNotesMigrated(clubId, key, existing);

    if (target === 'admin') {
      if (!existing?.trainerApprovedAt) {
        throw new BadRequestException(
          'Нельзя вернуть администратору: тренер ещё не подтвердил',
        );
      }
    }

    const clearTrainer = target === 'trainer';

    await this.prisma.groupClassApproval.upsert({
      where: { clubId_sessionKey: { clubId, sessionKey: key } },
      create: {
        clubId,
        sessionKey: key,
        returnedByUserId: actor.sub,
        returnedByName: actorName,
        returnedAt: now,
        ...(note ? { returnComment: note } : {}),
      },
      update: {
        ...(clearTrainer
          ? {
              trainerUserId: null,
              trainerName: null,
              trainerApprovedAt: null,
            }
          : {}),
        adminUserId: null,
        adminName: null,
        adminApprovedAt: null,
        overrideUserId: null,
        overrideName: null,
        overrideApprovedAt: null,
        returnedByUserId: actor.sub,
        returnedByName: actorName,
        returnedAt: now,
        ...(note ? { returnComment: note } : {}),
      },
    });
    await this.appendApprovalNote(clubId, key, {
      authorId: actor.sub,
      authorName: actorName,
      authorRole,
      action: 'RETURN',
      text: note
        ? `${target === 'admin' ? 'Админу' : 'Тренеру'}: ${note}`
        : target === 'admin'
          ? 'Админу'
          : 'Тренеру',
    });

    const notifyUserId =
      target === 'trainer'
        ? existing?.trainerUserId ??
          (
            await this.managerTasks.findUserByExternalId(
              clubId,
              session.employeeExternalId,
            )
          )?.id
        : existing?.adminUserId;
    await this.managerTasks.notifyUser(
      notifyUserId,
      actor.sub,
      'На доработку',
      note
        ? `${session.title ?? 'Занятие'}: ${note}`
        : `${session.title ?? 'Занятие'} — верните контроль`,
    );

    return this.detail(clubId, key);
  }

  /**
   * Performer (trainer / specialist) revises a confirmed session.
   * - update: PENDING_ADMIN — refresh stamp + optional comment (admin sees new version)
   * - rereview: APPROVED — required comment, clear admin → PENDING_ADMIN (out of payroll)
   */
  async performerReviseSession(
    actor: JwtPayload,
    sessionKey: string,
    input: { mode: 'update' | 'rereview'; comment?: string },
  ): Promise<BookingControlDetail> {
    const clubId = requireClubId(actor);
    const mode = input.mode;
    if (mode !== 'update' && mode !== 'rereview') {
      throw new BadRequestException('Некорректный режим правки');
    }
    const note = input.comment?.trim() || '';
    if (mode === 'rereview' && note.length < 2) {
      throw new BadRequestException(
        'Укажите комментарий для повторной проверки',
      );
    }

    const parsed = parseSessionKey(sessionKey);
    if (!parsed) throw new BadRequestException('Некорректный ключ записи');

    // FitGO PT / SPA
    if (
      parsed.source === 'FITGO' &&
      (parsed.kind === 'PT' || parsed.kind === 'SPA')
    ) {
      const prismaKind =
        parsed.kind === 'PT'
          ? SessionApprovalKind.PT
          : SessionApprovalKind.SPA;
      await this.sessionApproval.performerRevise(
        actor,
        prismaKind,
        parsed.id,
        { mode, comment: note || undefined },
      );
      const actorName = await this.actorDisplayName(clubId, actor.sub);
      const key = fitgoSessionKey(parsed.kind, parsed.id);
      await this.appendApprovalNote(clubId, key, {
        authorId: actor.sub,
        authorName: actorName,
        authorRole: 'TRAINER',
        action: mode === 'rereview' ? 'RETURN' : 'CONFIRM',
        text:
          note ||
          (mode === 'rereview'
            ? 'Запрос повторной проверки'
            : 'Обновлено исполнителем'),
      });
      return this.detail(clubId, key, {
        userId: actor.sub,
        ownOnly: true,
      });
    }

    // 1C SPA matched to FitGO
    if (parsed.source === '1C') {
      const onex = await this.findOnexSessionForControl(
        clubId,
        parsed.id,
        'narrow',
      );
      if (onex?.kind === OnexClassKind.SPA) {
        this.assertGroupEditable(onex);
        const matched = await this.findMatchingFitgoBooking(
          clubId,
          'SPA',
          onex,
          undefined,
        );
        if (matched) {
          await this.sessionApproval.performerRevise(
            actor,
            SessionApprovalKind.SPA,
            matched.id,
            { mode, comment: note || undefined },
          );
          const actorName = await this.actorDisplayName(clubId, actor.sub);
          const noteKey = fitgoSessionKey('SPA', matched.id);
          await this.appendApprovalNote(clubId, noteKey, {
            authorId: actor.sub,
            authorName: actorName,
            authorRole: 'TRAINER',
            action: mode === 'rereview' ? 'RETURN' : 'CONFIRM',
            text:
              note ||
              (mode === 'rereview'
                ? 'Запрос повторной проверки'
                : 'Обновлено исполнителем'),
          });
          return this.detail(clubId, onexSessionKey(onex.externalId), {
            userId: actor.sub,
            ownOnly: true,
          });
        }
      }

      // GROUP 1C
      if (onex?.kind === OnexClassKind.GROUP) {
        return this.performerReviseGroup(actor, sessionKey, { mode, comment: note });
      }

      // 1C PT matched to FitGO
      if (onex?.kind === OnexClassKind.PT) {
        this.assertGroupEditable(onex);
        const matched = await this.findMatchingFitgoBooking(
          clubId,
          'PT',
          onex,
          undefined,
        );
        if (!matched) {
          throw new BadRequestException(
            'ПТ из 1С без записи FitGO нельзя править по цепочке подтверждения',
          );
        }
        await this.sessionApproval.performerRevise(
          actor,
          SessionApprovalKind.PT,
          matched.id,
          { mode, comment: note || undefined },
        );
        const actorName = await this.actorDisplayName(clubId, actor.sub);
        const noteKey = fitgoSessionKey('PT', matched.id);
        await this.appendApprovalNote(clubId, noteKey, {
          authorId: actor.sub,
          authorName: actorName,
          authorRole: 'TRAINER',
          action: mode === 'rereview' ? 'RETURN' : 'CONFIRM',
          text:
            note ||
            (mode === 'rereview'
              ? 'Запрос повторной проверки'
              : 'Обновлено исполнителем'),
        });
        return this.detail(clubId, onexSessionKey(onex.externalId), {
          userId: actor.sub,
          ownOnly: true,
        });
      }
    }

    throw new BadRequestException('Эту запись нельзя править исполнителем');
  }

  /** GROUP: performer update while PENDING_ADMIN, or rereview after APPROVED. */
  private async performerReviseGroup(
    actor: JwtPayload,
    sessionKey: string,
    input: { mode: 'update' | 'rereview'; comment: string },
  ): Promise<BookingControlDetail> {
    const clubId = requireClubId(actor);
    const session = await this.requireGroupOnex(clubId, sessionKey);
    const key = onexSessionKey(session.externalId);
    await this.assertOwnOnex(clubId, actor.sub, session);
    this.assertGroupEditable(session);

    const existing = await this.findGroupApprovalRow(clubId, key, sessionKey);
    const phase = groupApprovalPhase({
      trainerApprovedAt: existing?.trainerApprovedAt?.toISOString() ?? null,
      adminApprovedAt: existing?.adminApprovedAt?.toISOString() ?? null,
      overrideApprovedAt: existing?.overrideApprovedAt?.toISOString() ?? null,
    });
    const actorName = await this.actorDisplayName(clubId, actor.sub);
    const note = input.comment.trim();
    const now = new Date();

    await this.ensureApprovalNotesMigrated(clubId, key, existing);

    if (input.mode === 'update') {
      if (phase !== 'PENDING_ADMIN') {
        throw new BadRequestException(
          'Обновить можно только занятие, ожидающее администратора',
        );
      }
      if (!existing?.trainerApprovedAt) {
        throw new BadRequestException('Сначала подтвердите занятие');
      }
      await this.prisma.groupClassApproval.update({
        where: { clubId_sessionKey: { clubId, sessionKey: key } },
        data: {
          trainerUserId: actor.sub,
          trainerName: actorName,
          trainerApprovedAt: now,
          ...(note ? { trainerComment: note } : {}),
          returnedByUserId: null,
          returnedByName: null,
          returnedAt: null,
        },
      });
      await this.appendApprovalNote(clubId, key, {
        authorId: actor.sub,
        authorName: actorName,
        authorRole: 'TRAINER',
        action: 'CONFIRM',
        text: note || 'Обновлено тренером',
      });
      return this.detail(clubId, key, {
        userId: actor.sub,
        ownOnly: true,
      });
    }

    // rereview
    if (phase !== 'APPROVED') {
      throw new BadRequestException(
        'Повторную проверку можно запросить только после подтверждения админом',
      );
    }
    if (note.length < 2) {
      throw new BadRequestException(
        'Укажите комментарий для повторной проверки',
      );
    }
    await this.prisma.groupClassApproval.update({
      where: { clubId_sessionKey: { clubId, sessionKey: existing!.sessionKey } },
      data: {
        adminUserId: null,
        adminName: null,
        adminApprovedAt: null,
        adminComment: null,
        overrideUserId: null,
        overrideName: null,
        overrideApprovedAt: null,
        overrideComment: null,
        returnedByUserId: actor.sub,
        returnedByName: actorName,
        returnedAt: now,
        returnComment: note,
        trainerComment: note,
      },
    });
    await this.appendApprovalNote(clubId, key, {
      authorId: actor.sub,
      authorName: actorName,
      authorRole: 'TRAINER',
      action: 'RETURN',
      text: note,
    });
    return this.detail(clubId, key, {
      userId: actor.sub,
      ownOnly: true,
    });
  }

  /**
   * Manager / SA sheet: return control to trainer/admin OR assign a MANAGER task.
   * SALE rows (sale:PT:…) have no approval chain — all targets create tasks.
   */
  async managerRework(
    actor: JwtPayload,
    body: {
      sessionKey: string;
      target: 'trainer' | 'admin' | 'staff';
      assigneeId?: string;
      comment: string;
      dueAt?: string;
    },
  ): Promise<{
    mode: 'approval' | 'task';
    detail?: BookingControlDetail;
    task?: ReturnType<ManagerOriginTasksService['mapAssigneeTask']>;
    warning?: string;
  }> {
    this.managerTasks.assertManagerLike(actor);
    const clubId = requireClubId(actor);
    const comment = body.comment?.trim() ?? '';
    if (comment.length < 2) {
      throw new BadRequestException('Укажите комментарий для доработки');
    }
    const sessionKey = body.sessionKey?.trim();
    if (!sessionKey) throw new BadRequestException('Не указано занятие');

    const detail = await this.detail(clubId, sessionKey);
    const key = detail.sessionKey;
    const parsed = parseSessionKey(key);

    // SALE rows: always a task (no dual-approval chain).
    if (parsed?.source === 'SALE' || body.target === 'staff') {
      let assigneeId = body.assigneeId?.trim() || '';
      if (!assigneeId && body.target === 'trainer') {
        assigneeId =
          (
            await this.managerTasks.findUserByExternalId(
              clubId,
              detail.performerId,
            )
          )?.id ?? '';
      }
      if (!assigneeId && body.target === 'admin') {
        // Prefer author of PT sale document when present on detail.
        const empExt =
          (detail as { employeeExternalId?: string | null }).employeeExternalId ??
          null;
        assigneeId =
          (
            await this.managerTasks.findUserByExternalId(clubId, empExt, [
              Role.ADMIN,
              Role.MANAGER,
            ])
          )?.id ?? '';
      }
      if (!assigneeId) {
        throw new BadRequestException('Выберите сотрудника');
      }

      const openDup = await this.managerTasks.findOpenBySessionKey(
        clubId,
        key,
        assigneeId,
      );
      const warning = openDup.length
        ? 'У этого сотрудника уже есть открытая задача по записи'
        : undefined;

      const when = detail.startAt
        ? new Date(detail.startAt).toLocaleString('ru-RU', {
            timeZone: 'Europe/Minsk',
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          })
        : '';
      const task = await this.managerTasks.createAssignedTask({
        clubId,
        createdById: actor.sub,
        assigneeId,
        title: `Доработка: ${detail.title || detail.clientName || 'запись'}`,
        description: [
          detail.clientName ? `Клиент: ${detail.clientName}` : null,
          when ? `Когда: ${when}` : null,
          detail.performerName ? `Исполнитель: ${detail.performerName}` : null,
          `Карточка: ${key}`,
        ]
          .filter(Boolean)
          .join('\n'),
        comment,
        dueAt: body.dueAt,
        meta: {
          origin: 'booking_control',
          sessionKey: key,
          clientName: detail.clientName ?? null,
          title: detail.title ?? null,
          occurredAt: detail.startAt ?? null,
        },
      });
      return { mode: 'task', task, warning, detail };
    }

    if (body.target === 'trainer' || body.target === 'admin') {
      // FitGO PT/SPA
      if (
        parsed?.source === 'FITGO' &&
        (parsed.kind === 'PT' || parsed.kind === 'SPA')
      ) {
        await this.sessionApproval.returnApproval(
          actor,
          parsed.kind === 'PT'
            ? SessionApprovalKind.PT
            : SessionApprovalKind.SPA,
          parsed.id,
          comment,
          body.target === 'admin' ? 'admin' : 'performer',
        );
        const updated = await this.detail(clubId, key);
        const notifyId =
          body.target === 'trainer'
            ? updated.performerId
            : undefined;
        if (notifyId && /^[a-z0-9]{20,}$/i.test(notifyId)) {
          await this.managerTasks.notifyUser(
            notifyId,
            actor.sub,
            'На доработку',
            `${updated.title}: ${comment}`,
          );
        } else if (body.target === 'trainer' && updated.performerId) {
          const u = await this.managerTasks.findUserByExternalId(
            clubId,
            updated.performerId,
          );
          await this.managerTasks.notifyUser(
            u?.id,
            actor.sub,
            'На доработку',
            `${updated.title}: ${comment}`,
          );
        }
        return { mode: 'approval', detail: updated };
      }

      // 1C SPA/PT via matched FitGO booking — reuse approve routing logic
      if (parsed?.source === '1C') {
        const onex = await this.findOnexSessionForControl(
          clubId,
          parsed.id,
          'narrow',
        );
        if (onex?.kind === OnexClassKind.SPA) {
          const matched = await this.findMatchingFitgoBooking(
            clubId,
            'SPA',
            onex,
            undefined,
          );
          if (matched) {
            await this.sessionApproval.returnApproval(
              actor,
              SessionApprovalKind.SPA,
              matched.id,
              comment,
              body.target === 'admin' ? 'admin' : 'performer',
            );
            return {
              mode: 'approval',
              detail: await this.detail(clubId, key),
            };
          }
        }
        if (onex?.kind === OnexClassKind.PT) {
          const matched = await this.findMatchingFitgoBooking(
            clubId,
            'PT',
            onex,
            undefined,
          );
          if (matched) {
            await this.sessionApproval.returnApproval(
              actor,
              SessionApprovalKind.PT,
              matched.id,
              comment,
              body.target === 'admin' ? 'admin' : 'performer',
            );
            return {
              mode: 'approval',
              detail: await this.detail(clubId, key),
            };
          }
          throw new BadRequestException(
            'ПТ из 1С без записи FitGO нельзя вернуть по цепочке — поставьте задачу сотруднику',
          );
        }
      }

      // GROUP 1C
      const updated = await this.returnGroupApproval(
        actor,
        key,
        comment,
        body.target,
      );
      return { mode: 'approval', detail: updated };
    }

    throw new BadRequestException('Некорректная цель доработки');
  }

  /**
   * Shared admin inbox by kind:
   * - GROUP (default): trainer confirmed, awaits admin
   * - SPA: specialist confirmed, awaits admin
   * - PT: unpaid past sessions (+ optional AWAITING_ADMIN SessionApproval)
   */
  async listPendingAdminApprovals(
    clubId: string,
    from?: string,
    to?: string,
    kind: 'GROUP' | 'SPA' | 'PT' = 'GROUP',
  ): Promise<GroupApprovalPendingTask[]> {
    if (kind === 'SPA') {
      return this.listPendingSpaAdminApprovals(clubId, from, to);
    }
    if (kind === 'PT') {
      return this.listPendingPtAdminTasks(clubId, from, to);
    }
    return this.listPendingGroupAdminApprovals(clubId, from, to);
  }

  private async listPendingGroupAdminApprovals(
    clubId: string,
    from?: string,
    to?: string,
  ): Promise<GroupApprovalPendingTask[]> {
    const fromD = new Date(
      `${from?.trim() || this.ymdDaysAgo(30)}T00:00:00`,
    );
    const toD = new Date(
      `${to?.trim() || this.ymdToday()}T23:59:59.999`,
    );

    const now = new Date();
    const sessions = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        kind: OnexClassKind.GROUP,
        isActive: true,
        status: { not: OnexClassStatus.CANCELLED },
        startAt: { gte: fromD, lte: toD },
        payrollLocked: false,
      },
      include: { members: true },
      orderBy: { startAt: 'desc' },
      take: 200,
    });

    const keys = sessions.map((s) => onexSessionKey(s.externalId));
    const approvals = await this.prisma.groupClassApproval.findMany({
      where: { clubId, sessionKey: { in: keys } },
    });
    const byKey = new Map(approvals.map((a) => [a.sessionKey, a]));

    const out: GroupApprovalPendingTask[] = [];
    for (const s of sessions) {
      if (isGymFloorSessionTitle(s.title)) continue;
      const endedAt = s.endAt ?? s.startAt;
      if (endedAt > now) continue;
      if (s.status === OnexClassStatus.SCHEDULED && endedAt > now) continue;
      const sessionKey = onexSessionKey(s.externalId);
      const row = byKey.get(sessionKey);
      const phase = groupApprovalPhase({
        trainerApprovedAt: row?.trainerApprovedAt?.toISOString() ?? null,
        adminApprovedAt: row?.adminApprovedAt?.toISOString() ?? null,
        overrideApprovedAt: row?.overrideApprovedAt?.toISOString() ?? null,
      });
      if (phase !== 'PENDING_ADMIN') continue;

      const members: BookingControlMember[] = s.members.map((m) => ({
        externalId: m.externalId,
        clientName: m.clientName,
        attendance: (m.cancelled
          ? 'CANCELLED'
          : m.attendance) as BookingControlMember['attendance'],
      }));
      this.promoteGroupAttendanceFromHeader(
        members,
        s.headerAttendedCount ?? 0,
        s.status,
      );
      const counts = this.attendanceCounts(
        members,
        Math.max(s.attendedCount ?? 0, s.headerAttendedCount ?? 0),
      );
      const seenIds = this.parseSeenIds(row?.trainerSeenClientIds);

      out.push({
        sessionKey,
        kind: 'GROUP',
        reason: 'AWAITING_ADMIN',
        title: s.title,
        startAt: s.startAt.toISOString(),
        endAt: s.endAt?.toISOString(),
        performerName: normalizeClassEmployeeName(s.employeeName) || '—',
        trainerName: row?.trainerName ?? undefined,
        trainerApprovedAt: row?.trainerApprovedAt?.toISOString(),
        roomTitle: s.roomTitle ?? undefined,
        number: s.number ?? undefined,
        bookedCount: counts.bookedCount,
        arrivedCount: counts.arrivedCount,
        trainerSeenCount: seenIds.length,
      });
    }
    return out;
  }

  private async listPendingSpaAdminApprovals(
    clubId: string,
    from?: string,
    to?: string,
  ): Promise<GroupApprovalPendingTask[]> {
    const fromD = new Date(
      `${from?.trim() || this.ymdDaysAgo(30)}T00:00:00`,
    );
    const toD = new Date(
      `${to?.trim() || this.ymdToday()}T23:59:59.999`,
    );
    const now = new Date();

    const bookings = await this.prisma.spaBooking.findMany({
      where: {
        clubId,
        status: { not: SpaBookingStatus.CANCELLED },
        startAt: { gte: fromD, lte: toD },
        ...SPA_BOOKING_EXCLUDE_TIME_BLOCK,
      },
      include: {
        specialist: { select: { firstName: true, lastName: true } },
        service: { select: { name: true } },
        client: { select: { firstName: true, lastName: true } },
      },
      orderBy: { startAt: 'desc' },
      take: 200,
    });
    if (!bookings.length) return [];

    const ids = bookings.map((b) => b.id);
    const approvals = await this.prisma.sessionApproval.findMany({
      where: {
        clubId,
        kind: SessionApprovalKind.SPA,
        bookingId: { in: ids },
      },
    });
    const byId = new Map(approvals.map((a) => [a.bookingId, a]));

    const out: GroupApprovalPendingTask[] = [];
    for (const b of bookings) {
      if (b.endAt > now && b.startAt > now) continue;
      const row = byId.get(b.id);
      if (!row) continue;
      const phase = sessionApprovalPhase({
        performerConfirmedAt: row.performerConfirmedAt?.toISOString() ?? null,
        adminApprovedAt: row.adminApprovedAt?.toISOString() ?? null,
        overrideApprovedAt: row.overrideApprovedAt?.toISOString() ?? null,
      });
      if (phase !== 'PENDING_ADMIN') continue;
      const clientName = b.client
        ? `${b.client.lastName} ${b.client.firstName}`.trim()
        : b.guestName?.trim() || undefined;
      out.push({
        sessionKey: fitgoSessionKey('SPA', b.id),
        kind: 'SPA',
        reason: 'AWAITING_ADMIN',
        title: b.service.name,
        startAt: b.startAt.toISOString(),
        endAt: b.endAt.toISOString(),
        performerName:
          `${b.specialist.lastName} ${b.specialist.firstName}`.trim() || '—',
        trainerName: undefined,
        trainerApprovedAt: row.performerConfirmedAt?.toISOString(),
        bookedCount: 1,
        arrivedCount: 1,
        trainerSeenCount: 1,
        clientName,
        paymentStatus: b.paymentStatus,
      });
    }
    return out;
  }

  private async listPendingPtAdminTasks(
    clubId: string,
    from?: string,
    to?: string,
  ): Promise<GroupApprovalPendingTask[]> {
    const fromD = new Date(
      `${from?.trim() || this.ymdDaysAgo(30)}T00:00:00`,
    );
    const toD = new Date(
      `${to?.trim() || this.ymdToday()}T23:59:59.999`,
    );
    const now = new Date();
    const out: GroupApprovalPendingTask[] = [];
    const seen = new Set<string>();

    const unpaid = await this.prisma.personalTrainingBooking.findMany({
      where: {
        trainer: { clubId },
        isComplimentary: false,
        status: { not: PersonalBookingStatus.CANCELLED },
        startAt: { gte: fromD, lte: toD, lt: now },
        paymentStatus: {
          in: [
            ServicePaymentStatus.PENDING_PAYMENT,
            ServicePaymentStatus.DEBT,
          ],
        },
      },
      include: {
        trainer: { select: { firstName: true, lastName: true } },
        client: { select: { firstName: true, lastName: true } },
      },
      orderBy: { startAt: 'desc' },
      take: 200,
    });

    for (const b of unpaid) {
      const sessionKey = fitgoSessionKey('PT', b.id);
      seen.add(sessionKey);
      out.push({
        sessionKey,
        kind: 'PT',
        reason: 'UNPAID',
        title: 'Персональная тренировка',
        startAt: b.startAt.toISOString(),
        endAt: b.endAt.toISOString(),
        performerName:
          `${b.trainer.lastName} ${b.trainer.firstName}`.trim() || '—',
        clientName: `${b.client.lastName} ${b.client.firstName}`.trim(),
        bookedCount: 1,
        arrivedCount: 1,
        trainerSeenCount: 0,
        paymentStatus: b.paymentStatus,
      });
    }

    const awaiting = await this.prisma.sessionApproval.findMany({
      where: {
        clubId,
        kind: SessionApprovalKind.PT,
        performerConfirmedAt: { not: null },
        adminApprovedAt: null,
        overrideApprovedAt: null,
      },
      take: 200,
    });
    if (awaiting.length) {
      const bookingIds = awaiting.map((a) => a.bookingId);
      const bookings = await this.prisma.personalTrainingBooking.findMany({
        where: {
          id: { in: bookingIds },
          startAt: { gte: fromD, lte: toD },
          status: { not: PersonalBookingStatus.CANCELLED },
        },
        include: {
          trainer: { select: { firstName: true, lastName: true } },
          client: { select: { firstName: true, lastName: true } },
        },
      });
      const byId = new Map(bookings.map((b) => [b.id, b]));
      for (const a of awaiting) {
        const b = byId.get(a.bookingId);
        if (!b) continue;
        const sessionKey = fitgoSessionKey('PT', b.id);
        if (seen.has(sessionKey)) {
          const row = out.find((x) => x.sessionKey === sessionKey);
          if (row) {
            row.reason = 'AWAITING_ADMIN';
            row.trainerApprovedAt = a.performerConfirmedAt?.toISOString();
          }
          continue;
        }
        seen.add(sessionKey);
        out.push({
          sessionKey,
          kind: 'PT',
          reason: 'AWAITING_ADMIN',
          title: b.isComplimentary
            ? 'Подарочная ПТ'
            : 'Персональная тренировка',
          startAt: b.startAt.toISOString(),
          endAt: b.endAt.toISOString(),
          performerName:
            `${b.trainer.lastName} ${b.trainer.firstName}`.trim() || '—',
          trainerApprovedAt: a.performerConfirmedAt?.toISOString(),
          clientName: `${b.client.lastName} ${b.client.firstName}`.trim(),
          bookedCount: 1,
          arrivedCount: 1,
          trainerSeenCount: 1,
          paymentStatus: b.paymentStatus,
        });
      }
    }

    out.sort((a, b) => b.startAt.localeCompare(a.startAt));
    return out;
  }

  /** Session keys with payroll-eligible GROUP approval. */
  async approvedGroupSessionKeys(
    clubId: string,
    keys: string[],
  ): Promise<Set<string>> {
    if (!keys.length) return new Set();
    const rows = await this.prisma.groupClassApproval.findMany({
      where: {
        clubId,
        sessionKey: { in: keys },
        OR: [
          { adminApprovedAt: { not: null } },
          { overrideApprovedAt: { not: null } },
        ],
      },
      select: { sessionKey: true },
    });
    return new Set(rows.map((r) => r.sessionKey));
  }

  private readonly remarkInclude = {
    staff: { select: { firstName: true, lastName: true } },
    admin: { select: { firstName: true, lastName: true } },
    assignee: { select: { firstName: true, lastName: true } },
  } as const;

  /** Club admins / managers who can be asked to check a remark. */
  async listRemarkAssignees(
    actor: JwtPayload,
  ): Promise<Array<{ id: string; name: string }>> {
    const clubId = requireClubId(actor);
    if (!this.isAdminLike(actor)) {
      throw new ForbiddenException('Только администратор');
    }
    const rows = await this.prisma.user.findMany({
      where: {
        clubId,
        isActive: true,
        roles: {
          some: { role: { in: [Role.ADMIN, Role.MANAGER] } },
        },
      },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return rows.map((u) => ({
      id: u.id,
      name: `${u.lastName} ${u.firstName}`.trim(),
    }));
  }

  /** Staff for manager rework sheet (admins, trainers, specialists). */
  async listReworkAssignees(actor: JwtPayload) {
    this.managerTasks.assertManagerLike(actor);
    return this.managerTasks.listStaffAssignees(requireClubId(actor));
  }

  async listOpenReworkTasksForSession(actor: JwtPayload, sessionKey: string) {
    this.managerTasks.assertManagerLike(actor);
    const clubId = requireClubId(actor);
    if (!sessionKey?.trim()) {
      throw new BadRequestException('Не указано занятие');
    }
    const detail = await this.detail(clubId, sessionKey.trim());
    const open = await this.managerTasks.findOpenBySessionKey(
      clubId,
      detail.sessionKey,
    );
    return open.map((t) => ({
      id: t.id,
      title: t.title,
      assigneeId: t.assigneeId,
      dueAt: t.dueAt?.toISOString(),
    }));
  }

  async openRemark(
    actor: JwtPayload,
    sessionKey: string,
    comment: string,
    assigneeId?: string | null,
  ): Promise<BookingControlRemark> {
    const clubId = requireClubId(actor);
    const text = comment?.trim();
    if (!text) throw new BadRequestException('Укажите комментарий');
    if (!sessionKey?.trim()) {
      throw new BadRequestException('Не указано занятие');
    }

    const parsed = parseSessionKey(sessionKey);
    if (!parsed) throw new BadRequestException('Некорректный sessionKey');

    // Ensure session exists and actor may comment (own for trainer/specialist).
    // detail() returns the canonical 1C key when Forma id was passed.
    const detail = await this.detail(clubId, sessionKey, {
      userId: actor.sub,
      ownOnly: !this.isAdminLike(actor),
    });
    const key = detail.sessionKey;

    const existing = await this.prisma.sessionRemark.findFirst({
      where: { clubId, sessionKey: key, status: SessionRemarkStatus.OPEN },
    });
    if (existing) {
      throw new BadRequestException(
        'По занятию уже есть открытое замечание — дождитесь ответа администратора',
      );
    }

    const kindParsed = parseSessionKey(key) ?? parsed;
    const kind =
      kindParsed.source === '1C'
        ? await this.kindFromOnex(clubId, kindParsed.id)
        : kindParsed.source === 'SALE'
          ? SessionRemarkKind.PT
          : (kindParsed.kind as SessionRemarkKind);

    let resolvedAssigneeId: string | null = null;
    const wantedAssignee = assigneeId?.trim() || null;
    if (wantedAssignee) {
      if (!this.isManagerLike(actor)) {
        throw new ForbiddenException(
          'Назначить исполнителя может управляющий или супер-админ',
        );
      }
      resolvedAssigneeId = await this.ensureRemarkAssignee(
        clubId,
        wantedAssignee,
      );
    }

    const row = await this.prisma.sessionRemark.create({
      data: {
        clubId,
        kind,
        sessionKey: key,
        status: SessionRemarkStatus.OPEN,
        staffComment: text,
        staffId: actor.sub,
        assigneeId: resolvedAssigneeId,
      },
      include: this.remarkInclude,
    });

    if (resolvedAssigneeId && resolvedAssigneeId !== actor.sub) {
      await this.notifyRemarkAssignee(
        resolvedAssigneeId,
        actor.sub,
        detail.title,
        text,
      );
    }

    return this.mapRemark(row);
  }

  /**
   * Manager / SA: assign or reassign who should check and mark «Отработано».
   * Soft assignment — any admin can still resolve.
   */
  async assignRemark(
    actor: JwtPayload,
    sessionKey: string,
    assigneeId: string | null,
  ): Promise<BookingControlRemark> {
    const clubId = requireClubId(actor);
    if (!this.isManagerLike(actor)) {
      throw new ForbiddenException(
        'Назначить исполнителя может управляющий или супер-админ',
      );
    }
    if (!sessionKey?.trim()) {
      throw new BadRequestException('Не указано занятие');
    }

    const detail = await this.detail(clubId, sessionKey);
    const open = await this.prisma.sessionRemark.findFirst({
      where: {
        clubId,
        sessionKey: detail.sessionKey,
        status: SessionRemarkStatus.OPEN,
      },
    });
    if (!open) throw new NotFoundException('Открытое замечание не найдено');

    const raw = assigneeId?.trim() || null;
    const nextAssigneeId = raw
      ? await this.ensureRemarkAssignee(clubId, raw)
      : null;

    const row = await this.prisma.sessionRemark.update({
      where: { id: open.id },
      data: { assigneeId: nextAssigneeId },
      include: this.remarkInclude,
    });

    if (nextAssigneeId && nextAssigneeId !== actor.sub) {
      await this.notifyRemarkAssignee(
        nextAssigneeId,
        actor.sub,
        detail.title,
        open.staffComment,
      );
    }

    return this.mapRemark(row);
  }

  async resolveRemark(
    actor: JwtPayload,
    sessionKey: string,
    adminComment?: string | null,
  ): Promise<BookingControlRemark> {
    const clubId = requireClubId(actor);
    if (!this.isAdminLike(actor)) {
      throw new ForbiddenException('Только администратор');
    }
    // Comment optional — empty → «Отработано» (button was blocked by required text).
    const text = adminComment?.trim() || 'Отработано';
    if (!sessionKey?.trim()) {
      throw new BadRequestException('Не указано занятие');
    }

    const detail = await this.detail(clubId, sessionKey);
    const open = await this.prisma.sessionRemark.findFirst({
      where: {
        clubId,
        sessionKey: detail.sessionKey,
        status: SessionRemarkStatus.OPEN,
      },
    });
    if (!open) throw new NotFoundException('Открытое замечание не найдено');

    const row = await this.prisma.sessionRemark.update({
      where: { id: open.id },
      data: {
        status: SessionRemarkStatus.CLOSED,
        adminComment: text,
        adminId: actor.sub,
        closedAt: new Date(),
      },
      include: this.remarkInclude,
    });
    return this.mapRemark(row);
  }

  /** Open remark sessionKeys for payroll gating. */
  async openRemarkKeys(
    clubId: string,
    keys: string[],
  ): Promise<Set<string>> {
    if (!keys.length) return new Set();
    const rows = await this.prisma.sessionRemark.findMany({
      where: {
        clubId,
        status: SessionRemarkStatus.OPEN,
        sessionKey: { in: keys },
      },
      select: { sessionKey: true },
    });
    return new Set(rows.map((r) => r.sessionKey));
  }

  /** Manager/SA permanently excluded sessionKeys (hold payroll, hidden from staff). */
  async excludedRemarkKeys(
    clubId: string,
    keys: string[],
  ): Promise<Set<string>> {
    if (!keys.length) return new Set();
    const rows = await this.prisma.sessionRemark.findMany({
      where: {
        clubId,
        status: SessionRemarkStatus.EXCLUDED,
        sessionKey: { in: keys },
      },
      select: { sessionKey: true },
    });
    return new Set(rows.map((r) => r.sessionKey));
  }

  async hasOpenRemark(clubId: string, sessionKey: string): Promise<boolean> {
    const n = await this.prisma.sessionRemark.count({
      where: { clubId, sessionKey, status: SessionRemarkStatus.OPEN },
    });
    return n > 0;
  }

  /**
   * Manager / SA: permanently remove a session from payroll.
   * Staff self-ЗП no longer lists the unit; admin report shows «Снято с ЗП».
   */
  async excludeFromPayroll(
    actor: JwtPayload,
    sessionKey: string,
    reason?: string | null,
  ): Promise<BookingControlRemark> {
    const clubId = requireClubId(actor);
    if (!this.isManagerLike(actor)) {
      throw new ForbiddenException(
        'Снять с ЗП может управляющий или супер-админ',
      );
    }
    if (!sessionKey?.trim()) {
      throw new BadRequestException('Не указано занятие');
    }
    const detail = await this.detail(clubId, sessionKey);
    const key = detail.sessionKey;
    const note =
      reason?.trim() ||
      'Снято с ЗП из‑за нестыковки (управляющий / супер-админ)';

    const parsed = parseSessionKey(key);
    const kind =
      parsed?.source === '1C'
        ? await this.kindFromOnex(clubId, parsed.id)
        : parsed?.source === 'SALE'
          ? SessionRemarkKind.PT
          : ((parsed?.kind as SessionRemarkKind | undefined) ??
            SessionRemarkKind.PT);

    const holding = await this.prisma.sessionRemark.findFirst({
      where: {
        clubId,
        sessionKey: key,
        status: {
          in: [SessionRemarkStatus.OPEN, SessionRemarkStatus.EXCLUDED],
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (holding?.status === SessionRemarkStatus.EXCLUDED) {
      const row = await this.prisma.sessionRemark.update({
        where: { id: holding.id },
        data: {
          adminComment: note,
          adminId: actor.sub,
          closedAt: new Date(),
        },
        include: this.remarkInclude,
      });
      return this.mapRemark(row);
    }
    if (holding) {
      const row = await this.prisma.sessionRemark.update({
        where: { id: holding.id },
        data: {
          status: SessionRemarkStatus.EXCLUDED,
          adminComment: note,
          adminId: actor.sub,
          closedAt: new Date(),
        },
        include: this.remarkInclude,
      });
      return this.mapRemark(row);
    }

    const row = await this.prisma.sessionRemark.create({
      data: {
        clubId,
        kind,
        sessionKey: key,
        status: SessionRemarkStatus.EXCLUDED,
        staffComment: note,
        staffId: actor.sub,
        adminComment: note,
        adminId: actor.sub,
        closedAt: new Date(),
      },
      include: this.remarkInclude,
    });
    return this.mapRemark(row);
  }

  /** Manager / SA: put an excluded session back into payroll. */
  async restoreToPayroll(
    actor: JwtPayload,
    sessionKey: string,
    comment?: string | null,
  ): Promise<BookingControlRemark> {
    const clubId = requireClubId(actor);
    if (!this.isManagerLike(actor)) {
      throw new ForbiddenException(
        'Вернуть в ЗП может управляющий или супер-админ',
      );
    }
    if (!sessionKey?.trim()) {
      throw new BadRequestException('Не указано занятие');
    }
    const detail = await this.detail(clubId, sessionKey);
    const excluded = await this.prisma.sessionRemark.findFirst({
      where: {
        clubId,
        sessionKey: detail.sessionKey,
        status: SessionRemarkStatus.EXCLUDED,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!excluded) {
      throw new NotFoundException('Занятие не снято с ЗП');
    }
    const text = comment?.trim() || 'Возвращено в ЗП';
    const row = await this.prisma.sessionRemark.update({
      where: { id: excluded.id },
      data: {
        status: SessionRemarkStatus.CLOSED,
        adminComment: text,
        adminId: actor.sub,
        closedAt: new Date(),
      },
      include: this.remarkInclude,
    });
    return this.mapRemark(row);
  }

  private isAdminLike(actor: JwtPayload): boolean {
    const roles = actor.roles ?? [];
    return (
      roles.includes(UserRole.SUPER_ADMIN) ||
      roles.includes(UserRole.MANAGER) ||
      roles.includes(UserRole.ADMIN)
    );
  }

  private isManagerLike(actor: JwtPayload): boolean {
    const roles = actor.roles ?? [];
    return (
      roles.includes(UserRole.SUPER_ADMIN) || roles.includes(UserRole.MANAGER)
    );
  }

  private parseSeenIds(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw.map((x) => String(x)).filter(Boolean);
  }

  private async actorDisplayName(
    clubId: string,
    userId: string,
  ): Promise<string> {
    const u = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      select: { firstName: true, lastName: true },
    });
    if (!u) return '—';
    return `${u.lastName} ${u.firstName}`.trim();
  }

  private async requireGroupOnex(clubId: string, sessionKey: string) {
    const parsed = parseSessionKey(sessionKey);
    if (!parsed || parsed.source !== '1C') {
      throw new BadRequestException(
        'Подтверждение доступно только для группового занятия из 1С',
      );
    }
    const session = await this.findOnexSessionForControl(
      clubId,
      parsed.id,
      'narrow',
    );
    if (!session) throw new NotFoundException('Занятие не найдено');
    if (session.kind !== OnexClassKind.GROUP) {
      throw new BadRequestException(
        'Подтверждение доступно только для групповых занятий',
      );
    }
    if (isGymFloorSessionTitle(session.title)) {
      throw new BadRequestException(
        'Тренажёрный зал не требует подтверждения тренера или администратора',
      );
    }
    return session;
  }

  /**
   * Resolve 1C Onex row by document id or Forma schedule slot id.
   * `narrow` = ±1 day around the slot (or ±3d) — safe for trainers;
   * `wide` = existing admin ±7/+31 window.
   * On narrow miss: one wider ±7d pull (timezone / future publish), then
   * inactive row — avoids trainer 404 when the doc exists but soft-deactivated.
   *
   * Today/future GROUP: always re-pull the day window even when a Postgres
   * row already exists — 1C roster changes (new bookings) would otherwise
   * stay invisible until the next LIGHT/FULL.
   */
  private async findOnexSessionForControl(
    clubId: string,
    candidateId: string,
    syncMode: 'narrow' | 'wide',
  ) {
    const loadActive = async (externalId: string) =>
      this.prisma.onexClassSession.findFirst({
        where: { clubId, externalId, isActive: true },
        include: { members: true },
      });

    const loadAny = async (externalId: string) =>
      this.prisma.onexClassSession.findFirst({
        where: { clubId, externalId },
        include: { members: true },
      });

    const resolveId = async (): Promise<string> => {
      const direct = await this.prisma.onexClassSession.findFirst({
        where: { clubId, externalId: candidateId },
        select: { externalId: true, isActive: true },
        orderBy: { isActive: 'desc' },
      });
      if (direct) return direct.externalId;

      const mapped = await this.resolveFormaSlotToOnexId(clubId, candidateId);
      return mapped ?? candidateId;
    };

    const afterSync = async () => {
      const id = await resolveId();
      return (await loadActive(id)) ?? null;
    };

    const today = minskDayKey(new Date());
    const needsGroupRosterRefresh = (
      row: {
        kind: OnexClassKind;
        payrollLocked: boolean;
        startAt: Date;
      } | null,
    ) =>
      !!row &&
      row.kind === OnexClassKind.GROUP &&
      !row.payrollLocked &&
      minskDayKey(row.startAt) >= today;

    let id = await resolveId();
    let session = await loadActive(id);
    // Already in DB: open immediately. Refresh roster from 1C in the background.
    if (session) {
      if (needsGroupRosterRefresh(session)) {
        void this.syncWindowForCandidate(clubId, candidateId, syncMode)
          .then((window) =>
            this.classSessions.syncRange(clubId, window.from, window.to),
          )
          .catch(() => undefined);
      }
      return session;
    }

    const window = await this.syncWindowForCandidate(
      clubId,
      candidateId,
      syncMode,
    );
    try {
      await this.classSessions.syncRange(clubId, window.from, window.to);
    } catch {
      /* ignore — still try resolve after partial sync */
    }

    session = await afterSync();
    if (session) return session;

    // Trainer narrow miss: timezone edge or class just published in 1C.
    if (syncMode === 'narrow') {
      try {
        await this.classSessions.syncRange(
          clubId,
          this.ymdDaysAgo(7),
          this.ymdDaysAhead(7),
        );
      } catch {
        /* ignore */
      }
      session = await afterSync();
      if (session) return session;
    }

    id = await resolveId();
    return loadAny(id);
  }

  private async syncWindowForCandidate(
    clubId: string,
    candidateId: string,
    syncMode: 'narrow' | 'wide',
  ): Promise<{ from: string; to: string }> {
    if (syncMode === 'wide') {
      return {
        from: this.ymdDaysAgo(7),
        to: this.ymdDaysAhead(31),
      };
    }
    const slot = await this.prisma.clubScheduleSlot.findFirst({
      where: { clubId, externalId: candidateId },
      select: { startAt: true },
    });
    if (slot) {
      // Club calendar day (Europe/Minsk), not UTC — otherwise ±1d misses the slot.
      const day = minskDayKey(slot.startAt);
      return {
        from: this.ymdShift(day, -1),
        to: this.ymdShift(day, 1),
      };
    }
    const onex = await this.prisma.onexClassSession.findFirst({
      where: { clubId, externalId: candidateId },
      select: { startAt: true },
    });
    if (onex) {
      const day = minskDayKey(onex.startAt);
      return {
        from: this.ymdShift(day, -1),
        to: this.ymdShift(day, 1),
      };
    }
    return {
      from: this.ymdDaysAgo(3),
      to: this.ymdDaysAhead(3),
    };
  }

  /** Forma schedule appointment id → 1C Onex document id (same class, different ids). */
  private async resolveFormaSlotToOnexId(
    clubId: string,
    formaSlotId: string,
  ): Promise<string | null> {
    const slot = await this.prisma.clubScheduleSlot.findFirst({
      where: { clubId, externalId: formaSlotId },
      select: {
        externalId: true,
        title: true,
        startAt: true,
        trainerName: true,
        roomTitle: true,
      },
    });
    if (!slot) return null;

    const day = minskDayKey(slot.startAt);
    const from = this.ymdShift(day, -1);
    const to = this.ymdShift(day, 1);
    const rangeStart = new Date(`${from}T00:00:00.000Z`);
    const rangeEnd = new Date(`${to}T23:59:59.999Z`);

    const onexRows = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        isActive: true,
        startAt: { gte: rangeStart, lte: rangeEnd },
      },
      select: {
        externalId: true,
        title: true,
        startAt: true,
        employeeName: true,
        roomTitle: true,
      },
    });
    if (!onexRows.length) return null;

    const link = matchOnexToScheduleSlots(
      [
        {
          id: slot.externalId,
          title: slot.title,
          startAt: slot.startAt.toISOString(),
          trainerName: slot.trainerName ?? undefined,
          roomTitle: slot.roomTitle ?? undefined,
        },
      ],
      onexRows,
    );
    return link.slotOnexId.get(slot.externalId) ?? null;
  }

  private async findGroupApprovalRow(
    clubId: string,
    canonicalKey: string,
    aliasKey?: string,
  ) {
    const keys = [
      ...new Set(
        [canonicalKey, aliasKey].filter(
          (k): k is string => Boolean(k && k.trim()),
        ),
      ),
    ];
    if (!keys.length) return null;
    const rows = await this.prisma.groupClassApproval.findMany({
      where: { clubId, sessionKey: { in: keys } },
    });
    return (
      rows.find((r) => r.sessionKey === canonicalKey) ??
      rows.find((r) => r.sessionKey === aliasKey) ??
      null
    );
  }

  private ymdShift(ymd: string, days: number): string {
    const t = Date.parse(`${ymd.slice(0, 10)}T12:00:00.000Z`);
    if (Number.isNaN(t)) return ymd.slice(0, 10);
    return new Date(t + days * 86400000).toISOString().slice(0, 10);
  }

  private assertGroupEditable(session: { payrollLocked: boolean }) {
    if (session.payrollLocked) {
      throw new BadRequestException(
        'Период ЗП закрыт — занятие только для просмотра',
      );
    }
  }

  private assertSessionEnded(session: {
    endAt: Date | null;
    startAt: Date;
  }) {
    const end = session.endAt ?? session.startAt;
    if (end > new Date()) {
      throw new BadRequestException('Занятие ещё не закончилось');
    }
  }

  private async loadSessionApprovalInfo(
    clubId: string,
    kind: 'PT' | 'SPA',
    bookingId: string,
  ) {
    const row = await this.sessionApproval.ensureApproval(kind, bookingId, clubId);
    const phase = this.sessionApproval.phase(row);
    const notesKey = fitgoSessionKey(kind, bookingId);
    const notes = await this.prisma.groupApprovalNote.findMany({
      where: { clubId, sessionKey: notesKey },
      orderBy: { createdAt: 'asc' },
      take: 30,
    });
    const approvalNotes = notes.map((n) => ({
      authorName: n.authorName,
      authorRole: n.authorRole as 'TRAINER' | 'ADMIN' | 'OVERRIDE',
      action: n.action as 'CONFIRM' | 'RETURN',
      text: n.text,
      createdAt: n.createdAt.toISOString(),
    }));
    return {
      phase,
      payrollEligible: this.sessionApproval.isPayrollEligible(row),
      returnComment: row.returnReason ?? undefined,
      returnedAt: row.returnedAt?.toISOString(),
      approvalNotes: approvalNotes.length ? approvalNotes : undefined,
    };
  }

  private async loadGroupApprovalInfo(
    clubId: string,
    sessionKey: string,
    _members: BookingControlMember[],
    _arrivedCount: number,
    payrollLocked: boolean,
    aliasSessionKey?: string,
  ): Promise<GroupClassApprovalInfo> {
    const row = await this.findGroupApprovalRow(
      clubId,
      sessionKey,
      aliasSessionKey,
    );
    const seenIds = this.parseSeenIds(row?.trainerSeenClientIds);
    const phase = groupApprovalPhase({
      trainerApprovedAt: row?.trainerApprovedAt?.toISOString() ?? null,
      adminApprovedAt: row?.adminApprovedAt?.toISOString() ?? null,
      overrideApprovedAt: row?.overrideApprovedAt?.toISOString() ?? null,
    });
    const notesKey = row?.sessionKey ?? sessionKey;
    const approvalNotes = await this.loadApprovalNotes(clubId, notesKey, row);
    return {
      trainerSeenClientIds: seenIds,
      trainerName: row?.trainerName ?? undefined,
      trainerApprovedAt: row?.trainerApprovedAt?.toISOString(),
      trainerComment: row?.trainerComment ?? undefined,
      adminName: row?.adminName ?? undefined,
      adminApprovedAt: row?.adminApprovedAt?.toISOString(),
      adminComment: row?.adminComment ?? undefined,
      overrideName: row?.overrideName ?? undefined,
      overrideApprovedAt: row?.overrideApprovedAt?.toISOString(),
      overrideComment: row?.overrideComment ?? undefined,
      returnedByName: row?.returnedByName ?? undefined,
      returnedAt: row?.returnedAt?.toISOString(),
      returnComment: row?.returnComment ?? undefined,
      approvalNotes: approvalNotes.length ? approvalNotes : undefined,
      phase,
      trainerSeenCount: seenIds.length,
      payrollEligible: groupApprovalPayrollEligible({
        adminApprovedAt: row?.adminApprovedAt?.toISOString() ?? null,
        overrideApprovedAt: row?.overrideApprovedAt?.toISOString() ?? null,
      }),
      locked: payrollLocked,
    };
  }

  private async appendApprovalNote(
    clubId: string,
    sessionKey: string,
    input: {
      authorId: string;
      authorName: string;
      authorRole: 'TRAINER' | 'ADMIN' | 'OVERRIDE';
      action: 'CONFIRM' | 'RETURN';
      text: string | null;
    },
  ) {
    const text = input.text?.trim();
    if (!text) return;
    await this.prisma.groupApprovalNote.create({
      data: {
        clubId,
        sessionKey,
        authorId: input.authorId,
        authorName: input.authorName,
        authorRole: input.authorRole,
        action: input.action,
        text,
      },
    });
  }

  /** One-time copy of legacy slot comments into the append-only thread. */
  private async ensureApprovalNotesMigrated(
    clubId: string,
    sessionKey: string,
    row: {
      trainerUserId: string | null;
      trainerName: string | null;
      trainerApprovedAt: Date | null;
      trainerComment: string | null;
      adminUserId: string | null;
      adminName: string | null;
      adminApprovedAt: Date | null;
      adminComment: string | null;
      overrideUserId: string | null;
      overrideName: string | null;
      overrideApprovedAt: Date | null;
      overrideComment: string | null;
      returnedByUserId: string | null;
      returnedByName: string | null;
      returnedAt: Date | null;
      returnComment: string | null;
    } | null,
  ) {
    if (!row) return;
    const existing = await this.prisma.groupApprovalNote.count({
      where: { clubId, sessionKey },
    });
    if (existing > 0) return;

    const candidates = this.slotNotesFromApproval(row);
    if (!candidates.length) return;
    await this.prisma.groupApprovalNote.createMany({
      data: candidates.map((n) => ({
        clubId,
        sessionKey,
        authorId: n.authorId,
        authorName: n.authorName,
        authorRole: n.authorRole,
        action: n.action,
        text: n.text,
        createdAt: n.createdAt,
      })),
    });
  }

  private slotNotesFromApproval(row: {
    trainerUserId: string | null;
    trainerName: string | null;
    trainerApprovedAt: Date | null;
    trainerComment: string | null;
    adminUserId: string | null;
    adminName: string | null;
    adminApprovedAt: Date | null;
    adminComment: string | null;
    overrideUserId: string | null;
    overrideName: string | null;
    overrideApprovedAt: Date | null;
    overrideComment: string | null;
    returnedByUserId: string | null;
    returnedByName: string | null;
    returnedAt: Date | null;
    returnComment: string | null;
  }): Array<{
    authorId: string | null;
    authorName: string;
    authorRole: 'TRAINER' | 'ADMIN' | 'OVERRIDE';
    action: 'CONFIRM' | 'RETURN';
    text: string;
    createdAt: Date;
  }> {
    const out: Array<{
      authorId: string | null;
      authorName: string;
      authorRole: 'TRAINER' | 'ADMIN' | 'OVERRIDE';
      action: 'CONFIRM' | 'RETURN';
      text: string;
      createdAt: Date;
    }> = [];
    const trainerText = row.trainerComment?.trim();
    if (trainerText && row.trainerApprovedAt) {
      out.push({
        authorId: row.trainerUserId,
        authorName: row.trainerName?.trim() || 'Тренер',
        authorRole: 'TRAINER',
        action: 'CONFIRM',
        text: trainerText,
        createdAt: row.trainerApprovedAt,
      });
    }
    const adminText = row.adminComment?.trim();
    if (adminText && row.adminApprovedAt) {
      out.push({
        authorId: row.adminUserId,
        authorName: row.adminName?.trim() || 'Администратор',
        authorRole: 'ADMIN',
        action: 'CONFIRM',
        text: adminText,
        createdAt: row.adminApprovedAt,
      });
    }
    const overrideText = row.overrideComment?.trim();
    if (overrideText && row.overrideApprovedAt) {
      out.push({
        authorId: row.overrideUserId,
        authorName: row.overrideName?.trim() || 'Руководитель',
        authorRole: 'OVERRIDE',
        action: 'CONFIRM',
        text: overrideText,
        createdAt: row.overrideApprovedAt,
      });
    }
    const returnText = row.returnComment?.trim();
    if (returnText && row.returnedAt) {
      out.push({
        authorId: row.returnedByUserId,
        authorName: row.returnedByName?.trim() || 'Администратор',
        authorRole: 'ADMIN',
        action: 'RETURN',
        text: returnText,
        createdAt: row.returnedAt,
      });
    }
    out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return out;
  }

  private async loadApprovalNotes(
    clubId: string,
    sessionKey: string,
    row: {
      trainerUserId: string | null;
      trainerName: string | null;
      trainerApprovedAt: Date | null;
      trainerComment: string | null;
      adminUserId: string | null;
      adminName: string | null;
      adminApprovedAt: Date | null;
      adminComment: string | null;
      overrideUserId: string | null;
      overrideName: string | null;
      overrideApprovedAt: Date | null;
      overrideComment: string | null;
      returnedByUserId: string | null;
      returnedByName: string | null;
      returnedAt: Date | null;
      returnComment: string | null;
    } | null,
  ): Promise<
    NonNullable<GroupClassApprovalInfo['approvalNotes']>
  > {
    const rows = await this.prisma.groupApprovalNote.findMany({
      where: { clubId, sessionKey },
      orderBy: { createdAt: 'asc' },
      take: 30,
    });
    if (rows.length) {
      return rows.map((n) => ({
        authorName: n.authorName,
        authorRole: n.authorRole,
        action: n.action,
        text: n.text,
        createdAt: n.createdAt.toISOString(),
      }));
    }
    if (!row) return [];
    return this.slotNotesFromApproval(row).map((n) => ({
      authorName: n.authorName,
      authorRole: n.authorRole,
      action: n.action,
      text: n.text,
      createdAt: n.createdAt.toISOString(),
    }));
  }

  private mapRemark(r: {
    id: string;
    status: SessionRemarkStatus;
    staffComment: string;
    assigneeId?: string | null;
    adminComment: string | null;
    createdAt: Date;
    closedAt: Date | null;
    staff: { firstName: string; lastName: string };
    admin: { firstName: string; lastName: string } | null;
    assignee?: { firstName: string; lastName: string } | null;
  }): BookingControlRemark {
    return {
      id: r.id,
      status:
        r.status === SessionRemarkStatus.OPEN
          ? 'OPEN'
          : r.status === SessionRemarkStatus.EXCLUDED
            ? 'EXCLUDED'
            : 'CLOSED',
      staffComment: r.staffComment,
      staffName: `${r.staff.lastName} ${r.staff.firstName}`.trim(),
      assigneeId: r.assigneeId ?? undefined,
      assigneeName: r.assignee
        ? `${r.assignee.lastName} ${r.assignee.firstName}`.trim()
        : undefined,
      adminComment: r.adminComment ?? undefined,
      adminName: r.admin
        ? `${r.admin.lastName} ${r.admin.firstName}`.trim()
        : undefined,
      createdAt: r.createdAt.toISOString(),
      closedAt: r.closedAt?.toISOString(),
    };
  }

  private async ensureRemarkAssignee(
    clubId: string,
    userId: string,
  ): Promise<string> {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
        clubId,
        isActive: true,
        roles: { some: { role: { in: [Role.ADMIN, Role.MANAGER] } } },
      },
      select: { id: true },
    });
    if (!user) {
      throw new BadRequestException(
        'Исполнитель должен быть администратором или управляющим клуба',
      );
    }
    return user.id;
  }

  private async notifyRemarkAssignee(
    assigneeId: string,
    senderId: string,
    sessionTitle: string,
    comment: string,
  ) {
    try {
      await this.prisma.notification.create({
        data: {
          userId: assigneeId,
          type: 'GENERAL',
          title: 'Запись на проверку',
          body: `${sessionTitle}: ${comment}`.slice(0, 400),
          senderId,
        },
      });
    } catch {
      /* non-fatal */
    }
  }

  private async loadStaffMap(clubId: string) {
    const staff = await this.prisma.user.findMany({
      where: {
        clubId,
        roles: {
          some: {
            role: { in: ['TRAINER', 'SPECIALIST', 'MANAGER', 'ADMIN'] },
          },
        },
      },
      select: {
        id: true,
        externalId: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
      },
    });
    const map = new Map<string, (typeof staff)[0]>();
    for (const u of staff) {
      if (u.externalId) map.set(u.externalId, u);
      if (u.employeeCode) {
        map.set(u.employeeCode, u);
        const stripped = u.employeeCode.replace(/^0+/, '');
        if (stripped && stripped !== u.employeeCode) map.set(stripped, u);
      }
    }
    return map;
  }

  private readonly ptSalesCache = new Map<
    string,
    { at: number; rows: SpecialistServiceDebt[] }
  >();

  /** docRef / externalId → sale (filled on list; used by detail to avoid 1C). */
  private readonly ptSaleByDoc = new Map<
    string,
    { at: number; sale: SpecialistServiceDebt }
  >();

  private indexTrainerPtSales(rows: SpecialistServiceDebt[]) {
    const at = Date.now();
    for (const sale of rows) {
      const key = (sale.docRef || sale.externalId || '').trim();
      if (!key) continue;
      this.ptSaleByDoc.set(key, { at, sale });
    }
  }

  private lookupTrainerPtSale(
    docOrExt: string,
  ): SpecialistServiceDebt | undefined {
    const keyed = this.ptSaleByDoc.get(docOrExt);
    if (keyed && Date.now() - keyed.at < 10 * 60_000) return keyed.sale;
    for (const entry of this.ptSalesCache.values()) {
      if (Date.now() - entry.at > 60_000) continue;
      const hit = entry.rows.find(
        (r) => (r.docRef || r.externalId) === docOrExt,
      );
      if (hit) return hit;
    }
    return undefined;
  }

  private async loadTrainerPtSalesFromDb(
    clubId: string,
    from: string,
    to: string,
  ): Promise<SpecialistServiceDebt[]> {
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
      orderBy: { occurredAt: 'desc' },
    });
    const fromPt: TrainerPtSaleRow[] = rows
      .filter(
        (r) =>
          !isExcludedFromPtBookingControl(r.serviceName) &&
          !isPaidVisitGroupSession({ title: r.serviceName }) &&
          !isMultiVisitPackSale(r.serviceName),
      )
      .map((r) => ({
        externalId: r.externalId,
        saleDocumentId:
          r.saleDocumentId ??
          saleDocumentIdFromPtExternalId(r.externalId) ??
          undefined,
        clientName: r.clientName ?? '—',
        serviceName: r.serviceName ?? 'Разовая ПТ (продажа)',
        occurredAt: r.occurredAt.toISOString(),
        amount: r.amount,
        employeeCode: r.employeeCode ?? '',
        employeeName: r.employeeName ?? '—',
        docRef: r.docRef ?? r.externalId,
        paymentStatus: r.paymentStatus === 'DEBT' ? 'DEBT' : 'PAID',
      }));
    // Same universe as ЗП: TrainerPtSale ∪ ClubRevenue (Исполнитель).
    const fromRevenue = await loadTrainerPtSalesFromRevenue(
      this.prisma,
      clubId,
      fromD,
      toD,
      { excludeSolariumAndGym: true },
    );
    const merged = mergeTrainerPtSaleRows(fromPt, fromRevenue);
    // Integration often leaves ЛС/card composite sales as DEBT; cash register
    // (ClubRevenue) already shows paid — including payment on a later day.
    const withPaid = await overlayPtSalePaidFromRevenue(
      this.prisma,
      clubId,
      fromD,
      toD,
      merged,
    );
    const mapped: SpecialistServiceDebt[] = withPaid.map((r) => ({
      externalId: r.externalId || r.docRef || '',
      clientName: r.clientName ?? '—',
      serviceName: r.serviceName ?? 'Разовая ПТ (продажа)',
      occurredAt: r.occurredAt,
      amount: r.amount,
      currency: 'BYN',
      employeeCode: r.employeeCode ?? '',
      employeeName: r.employeeName ?? '—',
      docRef: r.docRef ?? r.externalId ?? '',
      paymentStatus: r.paymentStatus === 'DEBT' ? 'DEBT' : 'PAID',
    }));
    // Inverse: wrongly-PAID from Integration when debt remainder missing —
    // ClubRevenue unpaid (scope=debt) wins so ЗП / контроль don't pay debt.
    const withDebt = await overlayPtSaleDebtFromRevenue(
      this.prisma,
      clubId,
      fromD,
      toD,
      mapped,
    );
    // Pre-2026-10-01 one-shots already settled as debt before the app.
    return dropPrePayOnPaymentEpochPtSales(withDebt);
  }

  private async fetchTrainerPtSalesLive(
    from: string,
    to: string,
  ): Promise<SpecialistServiceDebt[]> {
    const provider = this.fitness.getProvider();
    const fn = provider.getTrainerPtSales;
    if (!fn) return [];
    const rows = await Promise.race([
      fn.call(provider, { from, to }),
      new Promise<SpecialistServiceDebt[]>((_, reject) =>
        setTimeout(
          () => reject(new Error('trainer-pt-sales timeout')),
          45_000,
        ),
      ),
    ]);
    return Array.isArray(rows) ? rows : [];
  }

  private async fetchTrainerPtSales(
    clubId: string,
    from: string,
    to: string,
  ): Promise<SpecialistServiceDebt[]> {
    const key = `${clubId}|${from}|${to}`;
    const hit = this.ptSalesCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.rows;

    // List reads Postgres only (club-sync / refreshFrom1c). No background 1C.
    const dbRows = await this.loadTrainerPtSalesFromDb(clubId, from, to);
    this.ptSalesCache.set(key, { at: Date.now(), rows: dbRows });
    this.indexTrainerPtSales(dbRows);
    return dbRows;
  }

  /** Prefer in-memory index from list; at most one ≤30d 1C fetch. */
  private async findTrainerPtSale(
    clubId: string,
    docOrExt: string,
  ): Promise<SpecialistServiceDebt | undefined> {
    const cached = this.lookupTrainerPtSale(docOrExt);
    if (cached) return cached;
    const sales = await this.fetchTrainerPtSales(
      clubId,
      this.ymdDaysAgo(30),
      this.ymdToday(),
    );
    return sales.find((r) => (r.docRef || r.externalId) === docOrExt);
  }

  private mapSaleDetail(
    sessionKey: string,
    sale: SpecialistServiceDebt,
    open: BookingControlRemark | null,
    mappedRemarks: BookingControlRemark[],
  ): BookingControlDetail {
    const payment: BookingControlPayment =
      sale.paymentStatus === 'PAID' ? 'PAID' : 'DEBT';
    const saleCounts = this.singleClientCounts('COMPLETED', {
      arrived: payment === 'PAID',
    });
    const at = this.normalizeOccurredAt(sale.occurredAt);
    const history: BookingControlHistoryEvent[] = [
      {
        at,
        action: 'Продажа в 1С',
        byName: sale.employeeName?.trim() || undefined,
      },
    ];
    const empCode = sale.employeeCode?.trim() || null;
    return {
      sessionKey,
      kind: 'PT',
      source: 'SALE',
      title: sale.serviceName || 'Разовая ПТ (продажа)',
      startAt: at,
      status: 'COMPLETED',
      performerName: sale.employeeName?.trim() || '—',
      /** Trainer / performer on PT sale: same 1C employee code when present. */
      performerId: empCode || undefined,
      employeeExternalId: empCode,
      clientName: sale.clientName || '—',
      number: sale.docRef || undefined,
      attendeeCount: saleCounts.arrivedCount,
      bookedCount: saleCounts.bookedCount,
      arrivedCount: saleCounts.arrivedCount,
      noShowCount: saleCounts.noShowCount,
      payment,
      payTag: 'SALE',
      needsReview: Boolean(open),
      members: [
        {
          externalId: sale.externalId || sale.docRef || 'sale',
          clientName: sale.clientName || '—',
          attendance: payment === 'PAID' ? 'ATTENDED' : 'EXPECTED',
          payment,
        },
      ],
      remark: open,
      remarksHistory: mappedRemarks,
      crmDocRef: sale.docRef || undefined,
      priceMinor: Math.round((Number(sale.amount) || 0) * 100),
      history,
    };
  }

  /**
   * Resolve collapsed SPA retail sale by preferred sale-doc basis
   * (`sale:SPA:{basis}` session keys from list / payroll).
   */
  private async findSpaRetailSale(
    clubId: string,
    docOrExt: string,
  ): Promise<SpaSaleCandidate | undefined> {
    const needle = docOrExt.trim().toLowerCase();
    if (!needle) return undefined;
    // `basis#product` — one nomenclature line of a sale document.
    const basisNeedle = needle.split('#')[0] || needle;
    const from = new Date(`${this.ymdDaysAgo(90)}T00:00:00.000`);
    const to = new Date(`${this.ymdToday()}T23:59:59.999`);
    const rows = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        isActive: true,
        occurredAt: { gte: from, lte: to },
        operationType: {
          in: ['sale', 'payment', 'unpaid', 'debt_writeoff'],
        },
      },
      orderBy: { occurredAt: 'asc' },
    });
    const candidates: SpaSaleCandidate[] = [];
    for (const sale of rows) {
      const product = sale.productName ?? '';
      if (!isSpaLikeSessionTitle(product)) continue;
      const basis = preferredSaleBasisId({
        externalId: sale.externalId || sale.id,
        documentId: sale.documentId ?? null,
      });
      const ext = (sale.externalId || '').toLowerCase();
      const doc = (sale.documentId || '').toLowerCase();
      if (
        basis !== basisNeedle &&
        ext !== basisNeedle &&
        doc !== basisNeedle &&
        !ext.startsWith(`${basisNeedle}:`)
      ) {
        continue;
      }
      candidates.push({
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
    if (!candidates.length) return undefined;
    const collapsed = collapseSpaSalesByLine(candidates);
    return (
      collapsed.find((s) => spaSaleLineKey(s).toLowerCase() === needle) ??
      collapsed.find(
        (s) =>
          preferredSaleBasisId({
            externalId: s.externalId,
            documentId: s.documentId ?? null,
          }) === basisNeedle,
      ) ??
      collapsed[0]
    );
  }

  private mapSpaRetailSaleDetail(
    sessionKey: string,
    sale: SpaSaleCandidate,
    open: BookingControlRemark | null,
    mappedRemarks: BookingControlRemark[],
  ): BookingControlDetail {
    const debtWriteOff =
      (sale.operationType ?? '').toLowerCase() === 'debt_writeoff';
    const payment: BookingControlPayment =
      saleIsPaid(sale) || debtWriteOff ? 'PAID' : 'DEBT';
    const saleCounts = this.singleClientCounts('COMPLETED', {
      arrived: payment === 'PAID',
    });
    const at = this.normalizeOccurredAt(sale.occurredAt.toISOString());
    const empCode = sale.performerExternalId?.trim() || null;
    // Line price, not the document's tender coverage.
    const amountMajor = saleLineTotalMajor(sale);
    return {
      sessionKey,
      kind: 'SPA',
      source: 'SALE',
      title: sale.productName || 'SPA (продажа)',
      startAt: at,
      status: 'COMPLETED',
      performerName: sale.performerName?.trim() || '—',
      performerId: empCode || undefined,
      employeeExternalId: empCode,
      clientName: sale.clientName || '—',
      number: humanDocumentNumber(sale.externalId) || undefined,
      attendeeCount: saleCounts.arrivedCount,
      bookedCount: saleCounts.bookedCount,
      arrivedCount: saleCounts.arrivedCount,
      noShowCount: saleCounts.noShowCount,
      payment,
      payTag: 'SALE',
      needsReview: Boolean(open),
      members: [
        {
          externalId: sale.externalId || 'sale',
          clientName: sale.clientName || '—',
          attendance: payment === 'PAID' ? 'ATTENDED' : 'EXPECTED',
          payment,
        },
      ],
      remark: open,
      remarksHistory: mappedRemarks,
      crmDocRef:
        preferredSaleBasisId({
          externalId: sale.externalId,
          documentId: sale.documentId ?? null,
        }) || undefined,
      priceMinor: Math.round(amountMajor * 100),
      history: [
        {
          at,
          action: 'Продажа в 1С',
          byName: sale.performerName?.trim() || undefined,
        },
      ],
    };
  }

  private async assertOwnSpaRetailSale(
    clubId: string,
    userId: string,
    sale: SpaSaleCandidate,
  ) {
    const u = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
    });
    if (!u) throw new ForbiddenException('Чужая продажа');
    const name = `${u.lastName} ${u.firstName}`.trim().toLowerCase();
    const saleCode = (sale.performerExternalId ?? '').trim();
    const codes = [u.externalId, u.employeeCode]
      .map((c) => c?.trim())
      .filter((c): c is string => Boolean(c));
    const codeOk =
      Boolean(saleCode) &&
      codes.some(
        (c) =>
          c === saleCode ||
          c.replace(/^0+/, '') === saleCode.replace(/^0+/, ''),
      );
    const nameOk =
      sale.performerName &&
      sale.performerName.trim().toLowerCase() === name;
    if (!codeOk && !nameOk) throw new ForbiddenException('Чужая продажа');
  }

  /**
   * Compact create/confirm trail from local DB only (no 1C calls).
   * At most a few user name lookups for bookedBy / admin ids.
   */
  private async buildBookingHistory(input: {
    source: BookingControlSource;
    createdAt?: Date | null;
    bookedByUserId?: string | null;
    origin?: string | null;
    performerName?: string;
    fitgoBookingId?: string;
    kind: BookingControlKind;
    groupApproval?: GroupClassApprovalInfo | null;
    sessionApprovalBookingId?: string;
    sessionApprovalKind?: SessionApprovalKind;
  }): Promise<BookingControlHistoryEvent[]> {
    const events: BookingControlHistoryEvent[] = [];
    const userIds = new Set<string>();
    if (input.bookedByUserId) userIds.add(input.bookedByUserId);

    let approval: {
      performerConfirmedAt: Date | null;
      adminApprovedAt: Date | null;
      adminApprovedById: string | null;
      overrideApprovedAt: Date | null;
      overrideApprovedById: string | null;
    } | null = null;
    if (input.sessionApprovalKind && input.sessionApprovalBookingId) {
      approval = await this.prisma.sessionApproval.findUnique({
        where: {
          kind_bookingId: {
            kind: input.sessionApprovalKind,
            bookingId: input.sessionApprovalBookingId,
          },
        },
        select: {
          performerConfirmedAt: true,
          adminApprovedAt: true,
          adminApprovedById: true,
          overrideApprovedAt: true,
          overrideApprovedById: true,
        },
      });
      if (approval?.adminApprovedById) userIds.add(approval.adminApprovedById);
      if (approval?.overrideApprovedById) {
        userIds.add(approval.overrideApprovedById);
      }
    }

    const names = new Map<string, string>();
    if (userIds.size > 0) {
      const users = await this.prisma.user.findMany({
        where: { id: { in: [...userIds] } },
        select: { id: true, firstName: true, lastName: true },
      });
      for (const u of users) {
        names.set(u.id, `${u.lastName} ${u.firstName}`.trim());
      }
    }

    if (input.createdAt) {
      const byName = input.bookedByUserId
        ? names.get(input.bookedByUserId)
        : undefined;
      let action = 'Создана';
      if (!input.fitgoBookingId && input.source === '1C') {
        action = 'Создана в 1С';
      } else if (input.origin === 'CLIENT_BOOKED') {
        action = 'Создана клиентом';
      } else if (input.origin === 'SPECIALIST_ASSIGNED') {
        action = 'Создана специалистом';
      } else if (input.origin === 'ADMIN_ASSIGNED') {
        action = 'Создана администратором';
      } else if (input.source === 'FITGO') {
        action = 'Создана в FitGO';
      }
      events.push({
        at: input.createdAt.toISOString(),
        action,
        byName: byName || undefined,
      });
    }

    if (input.groupApproval) {
      const g = input.groupApproval;
      if (g.trainerApprovedAt) {
        events.push({
          at: g.trainerApprovedAt,
          action: 'Подтвердил тренер',
          byName: g.trainerName,
        });
      }
      if (g.adminApprovedAt) {
        events.push({
          at: g.adminApprovedAt,
          action: 'Подтвердил администратор',
          byName: g.adminName,
        });
      }
      if (g.overrideApprovedAt) {
        events.push({
          at: g.overrideApprovedAt,
          action: 'Подтвердил руководитель',
          byName: g.overrideName,
        });
      }
      if (g.returnedAt) {
        events.push({
          at: g.returnedAt,
          action: 'Возврат на доработку',
          byName: g.returnedByName,
        });
      }
    }

    if (approval?.performerConfirmedAt) {
      const performerAction =
        input.kind === 'SPA' ? 'Подтвердил специалист' : 'Подтвердил тренер';
      events.push({
        at: approval.performerConfirmedAt.toISOString(),
        action: performerAction,
        byName: input.performerName,
      });
    }
    if (approval?.adminApprovedAt) {
      events.push({
        at: approval.adminApprovedAt.toISOString(),
        action: 'Подтвердил администратор',
        byName: approval.adminApprovedById
          ? names.get(approval.adminApprovedById)
          : undefined,
      });
    }
    if (approval?.overrideApprovedAt) {
      events.push({
        at: approval.overrideApprovedAt.toISOString(),
        action: 'Подтвердил руководитель',
        byName: approval.overrideApprovedById
          ? names.get(approval.overrideApprovedById)
          : undefined,
      });
    }

    events.sort(
      (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
    );
    return events.slice(0, 8);
  }

  private saleMatchesPerformerFilter(
    sale: SpecialistServiceDebt,
    performerFilterId: string | undefined,
    performerCodes: string[],
    performerName: string | undefined,
    staffByExt: Map<
      string,
      { id: string; externalId: string | null; firstName: string; lastName: string }
    >,
  ): boolean {
    if (!performerFilterId) return true;
    const saleCode = (sale.employeeCode ?? '').trim();
    // Same as payroll saleMatchesTrainer: match any staff code (UUID / табельный),
    // not only primary externalId — trainers often have empty Forma UUID.
    if (saleCode && performerCodes.length) {
      const saleStripped = saleCode.replace(/^0+/, '');
      for (const c of performerCodes) {
        if (c === saleCode) return true;
        const cs = c.replace(/^0+/, '');
        if (cs && saleStripped && cs === saleStripped) return true;
      }
    }
    if (performerName && sale.employeeName) {
      const saleName = sale.employeeName.trim().toLowerCase().replace(/\s+/g, ' ');
      const want = performerName.trim().toLowerCase().replace(/\s+/g, ' ');
      if (saleName === want) return true;
      // «Имя Фамилия» vs «Фамилия Имя» / с отчеством
      const parts = want.split(' ').filter(Boolean);
      if (
        parts.length >= 2 &&
        saleName.includes(parts[0]!) &&
        saleName.includes(parts[1]!)
      ) {
        return true;
      }
    }
    if (saleCode) {
      const byCode =
        staffByExt.get(saleCode) ||
        staffByExt.get(saleCode.replace(/^0+/, ''));
      if (byCode?.id === performerFilterId) return true;
    }
    const byName = this.findStaffIdByName(staffByExt, sale.employeeName);
    if (byName === performerFilterId) return true;
    return false;
  }

  private findStaffIdByName(
    staffByExt: Map<
      string,
      { id: string; firstName: string; lastName: string }
    >,
    employeeName: string | undefined,
  ): string | undefined {
    const n = (employeeName ?? '').trim().toLowerCase();
    if (!n) return undefined;
    for (const u of staffByExt.values()) {
      const full = `${u.lastName} ${u.firstName}`.trim().toLowerCase();
      if (full === n) return u.id;
    }
    return undefined;
  }

  private normalizeOccurredAt(raw: string): string {
    if (!raw?.trim()) return new Date().toISOString();
    const d = new Date(raw.includes('T') ? raw : `${raw}T12:00:00`);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }

  private ymdToday(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private ymdDaysAgo(n: number): string {
    return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  }

  private ymdDaysAhead(n: number): string {
    return new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  }

  private async assertOwnSale(
    clubId: string,
    userId: string,
    sale: SpecialistServiceDebt,
  ) {
    const u = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
    });
    if (!u) throw new ForbiddenException('Чужая продажа');
    const name = `${u.lastName} ${u.firstName}`.trim().toLowerCase();
    const saleCode = (sale.employeeCode ?? '').trim();
    const codes = [u.externalId, u.employeeCode]
      .map((c) => c?.trim())
      .filter((c): c is string => Boolean(c));
    const codeOk =
      Boolean(saleCode) &&
      codes.some(
        (c) =>
          c === saleCode ||
          c.replace(/^0+/, '') === saleCode.replace(/^0+/, ''),
      );
    const nameOk =
      sale.employeeName &&
      sale.employeeName.trim().toLowerCase() === name;
    if (!codeOk && !nameOk) throw new ForbiddenException('Чужая продажа');
  }

  private async kindFromOnex(
    clubId: string,
    externalId: string,
  ): Promise<SessionRemarkKind> {
    const s = await this.prisma.onexClassSession.findFirst({
      where: { clubId, externalId },
      select: { kind: true },
    });
    if (!s) throw new NotFoundException('Занятие не найдено');
    return s.kind as SessionRemarkKind;
  }

  private async assertOwnOnex(
    clubId: string,
    userId: string,
    s: {
      employeeExternalId: string | null;
      employeeName: string | null;
    },
  ) {
    const u = await this.prisma.user.findFirst({
      where: { id: userId, clubId },
      select: {
        externalId: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
      },
    });
    if (!u) throw new ForbiddenException('Чужое занятие');

    // Same identity keys as list/sales: 1C employeeExternalId often matches
    // employeeCode while FitGO externalId stays a Forma UUID.
    const emp = (s.employeeExternalId ?? '').trim();
    const codes = [u.externalId, u.employeeCode]
      .map((c) => c?.trim())
      .filter((c): c is string => Boolean(c));
    const codeOk =
      Boolean(emp) &&
      codes.some(
        (c) =>
          c === emp ||
          c.replace(/^0+/, '') === emp.replace(/^0+/, ''),
      );

    const first = u.firstName.trim().toLowerCase();
    const last = u.lastName.trim().toLowerCase();
    const empName = (s.employeeName ?? '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    const nameOk =
      Boolean(empName) &&
      ((Boolean(last) &&
        Boolean(first) &&
        (empName === `${last} ${first}` ||
          empName === `${first} ${last}` ||
          (empName.includes(last) && empName.includes(first)))) ||
        (Boolean(last) && empName === last));

    if (!codeOk && !nameOk) throw new ForbiddenException('Чужое занятие');
  }

  private promoteGroupAttendanceFromHeader(
    members: BookingControlMember[],
    headerAttendedCount: number,
    status: string,
  ) {
    if (String(status).toUpperCase() !== 'COMPLETED') return;
    const active = members.filter(
      (m) => m.attendance !== 'CANCELLED',
    );
    const attended = active.filter((m) => m.attendance === 'ATTENDED');
    if (attended.length > 0) return;
    if (headerAttendedCount <= 0) return;
    if (headerAttendedCount < active.length) return;
    for (const m of active) {
      // Keep NO_SHOW from admin mark — do not promote back to ATTENDED.
      if (m.attendance === 'EXPECTED') {
        m.attendance = 'ATTENDED';
      }
    }
  }

  /** Paid / partner / gift — client was present (sale or package settlement). */
  private paymentImpliesArrived(
    payment?: BookingControlPayment | null,
  ): boolean {
    return (
      payment === 'PAID' || payment === 'PARTNER' || payment === 'GIFT'
    );
  }

  /** SPA settlement that proves the visit happened. */
  private settlementImpliesArrived(
    status?: SpaSettlementInfo['status'] | null,
  ): boolean {
    return (
      status === 'PAID' ||
      status === 'QUOTA_CONSUMED' ||
      status === 'MANUAL_PAID'
    );
  }

  /** Booked / arrived / no-show from roster (CANCELLED excluded from booked). */
  private attendanceCounts(
    members: BookingControlMember[],
    fallbackArrived = 0,
  ): {
    bookedCount: number;
    arrivedCount: number;
    noShowCount: number;
  } {
    const active = members.filter((m) => m.attendance !== 'CANCELLED');
    const arrivedFromMembers = active.filter(
      (m) => m.attendance === 'ATTENDED',
    ).length;
    const arrivedCount = Math.max(arrivedFromMembers, fallbackArrived);
    const bookedCount = Math.max(active.length, arrivedCount);
    return {
      bookedCount,
      arrivedCount,
      noShowCount: Math.max(0, bookedCount - arrivedCount),
    };
  }

  private singleClientCounts(
    status: BookingControlStatus,
    opts?: { arrived?: boolean },
  ): {
    bookedCount: number;
    arrivedCount: number;
    noShowCount: number;
  } {
    if (status === 'CANCELLED') {
      return { bookedCount: 0, arrivedCount: 0, noShowCount: 0 };
    }
    const arrived =
      opts?.arrived === true ||
      (opts?.arrived !== false && status === 'COMPLETED');
    // SCHEDULED + paid sale still counts as arrived (reception sale = клиент пришёл).
    if (status === 'SCHEDULED' && !arrived) {
      return { bookedCount: 1, arrivedCount: 0, noShowCount: 0 };
    }
    return {
      bookedCount: 1,
      arrivedCount: arrived ? 1 : 0,
      noShowCount: arrived || status === 'SCHEDULED' ? 0 : 1,
    };
  }

  private matchPtInMemory(
    bookings: Array<{
      id: string;
      clientId: string;
      startAt: Date;
      crmDocRef: string | null;
      linkedDocExternalId?: string | null;
      trainer: {
        externalId: string | null;
        employeeCode?: string | null;
        firstName?: string;
        lastName?: string;
      };
      client: {
        externalId: string | null;
        firstName?: string;
        lastName?: string;
      };
    }>,
    session: {
      externalId: string;
      number: string | null;
      startAt: Date;
      employeeExternalId: string | null;
      employeeName?: string | null;
      members?: Array<{ externalId: string; clientName?: string | null }>;
    },
    clientExternalId: string | undefined,
  ) {
    const byRef = bookings.find(
      (b) =>
        (b.crmDocRef &&
          (b.crmDocRef === session.externalId ||
            b.crmDocRef === session.number)) ||
        (b.linkedDocExternalId &&
          (b.linkedDocExternalId === session.externalId ||
            b.linkedDocExternalId === session.number)),
    );
    if (byRef) return byRef;

    const primaryName =
      session.members?.find((m) => m.externalId === clientExternalId)
        ?.clientName ?? session.members?.[0]?.clientName;

    const sameDay = bookings.filter((b) =>
      isUniqueSameDayPtPair({
        aStart: b.startAt,
        bStart: session.startAt,
        aClientExternalId: b.client.externalId,
        aClientName: `${b.client.lastName ?? ''} ${b.client.firstName ?? ''}`.trim(),
        bClientExternalId: clientExternalId,
        bClientName: primaryName,
        aTrainerCode: b.trainer.employeeCode ?? b.trainer.externalId,
        aTrainerName:
          `${b.trainer.lastName ?? ''} ${b.trainer.firstName ?? ''}`.trim(),
        bTrainerCode: session.employeeExternalId,
        bTrainerName: session.employeeName,
      }),
    );
    if (sameDay.length === 1) return sameDay[0];

    const windowMs = 3 * 60 * 1000;
    return bookings.find((b) => {
      const dt = Math.abs(b.startAt.getTime() - session.startAt.getTime());
      if (dt > windowMs) return false;
      if (
        session.employeeExternalId &&
        b.trainer.externalId &&
        b.trainer.externalId !== session.employeeExternalId
      ) {
        return false;
      }
      if (
        clientExternalId &&
        b.client.externalId &&
        b.client.externalId !== clientExternalId
      ) {
        return false;
      }
      return true;
    });
  }

  /**
   * Prefer guestName when it holds 1C FIO after phone link.
   * Fall back to linked client User (also rewritten from 1C on link).
   */
  private spaClientLabel(b: {
    guestName?: string | null;
    clientExternalId?: string | null;
    oneCLinkStatus?: string | null;
    client: { firstName: string; lastName: string } | null;
  }) {
    const fromGuest = b.guestName?.trim();
    if (
      fromGuest &&
      (b.oneCLinkStatus === SpaOneCLinkStatus.LINKED ||
        Boolean(b.clientExternalId?.trim()))
    ) {
      return fromGuest;
    }
    if (b.client) {
      const name = `${b.client.lastName} ${b.client.firstName}`.trim();
      if (name) return name;
    }
    return fromGuest || 'Гость';
  }

  /**
   * SPA settlement vs 1C: quota visit posted, or paid sale / open debt by crmDocRef.
   * Debts call is capped (~6s) so the card never hangs.
   */
  private async resolveSpaSettlement(input: {
    clubId?: string;
    booking?: {
      id: string;
      paymentType: SpaPaymentType;
      paymentStatus: ServicePaymentStatus;
      consumedInCrmAt: Date | null;
      crmDocRef: string | null;
      linkedSaleExternalId?: string | null;
      saleAutoLinkBlocked?: boolean | null;
      startAt: Date;
      specialistId?: string | null;
      partnerSource?: string | null;
      clientExternalId?: string | null;
      oneCLinkStatus?: string | null;
      manualPaymentConfirmedAt?: Date | null;
      membershipServiceName?: string | null;
      client?: {
        externalId: string | null;
        firstName?: string | null;
        lastName?: string | null;
        phone?: string | null;
      } | null;
      specialist?: {
        externalId: string | null;
        employeeCode?: string | null;
        firstName?: string | null;
        lastName?: string | null;
      } | null;
      service?: {
        id?: string;
        name?: string;
        externalId?: string | null;
      } | null;
      guestName?: string | null;
      guestPhone?: string | null;
    } | null;
    onex?: {
      externalId: string;
      number: string | null;
      status: OnexClassStatus;
      startAt: Date;
      employeeExternalId: string | null;
      title?: string | null;
      members?: Array<{
        externalId: string;
        clientName: string;
        cancelled?: boolean;
        paymentBasis?: string | null;
        paySource?: string | null;
      }>;
    } | null;
    paySource?: string | null;
    paymentBasis?: string | null;
    /** When false, skip sale/visit soft-match (list path). Default true for detail. */
    withHints?: boolean;
  }): Promise<{
    settlement: SpaSettlementInfo;
    payment: BookingControlPayment;
    payTag?: BookingControlPayTag;
    hint?: SpaLinkHint;
    oneCTitle?: string;
    linkedSaleExternalId?: string;
  }> {
    const booking = input.booking;
    const onex = input.onex;
    const membershipName =
      membershipNameFromPaymentBasis(input.paymentBasis) ||
      booking?.membershipServiceName?.trim() ||
      undefined;
    const bioimpedance = isSpaAllSportsBioimpedance({
      serviceExternalId: booking?.service?.externalId,
      title: booking?.service?.name,
    });
    const partner =
      booking?.partnerSource?.toUpperCase() === 'ALLSPORTS' || bioimpedance;
    // Partner / AllSports биоимпеданс: сначала цепляем бесплатную продажу из 1С,
    // иначе помечаем PARTNER (тариф из профиля), без «Нет документа в 1С».
    if (partner && booking && !onex && input.clubId) {
      const identity = await this.resolveSpaMatchIdentity(
        input.clubId,
        booking,
        { cacheOnly: true },
      );
      const saleHit = await this.tryResolveSpaSale(booking, input.clubId, {
        identity,
        cacheOnly: true,
      });
      if (saleHit) {
        return {
          ...saleHit,
          payment: 'PARTNER',
          payTag: 'SALE',
        };
      }
      return {
        settlement: {
          status: 'PAID',
          label: bioimpedance
            ? 'AllSports · биоимпеданс'
            : spaSettlementLabelRu('PAID'),
          source: 'local',
        },
        payment: 'PARTNER',
        payTag: 'SALE',
      };
    }
    if (partner) {
      return {
        settlement: {
          status: 'PAID',
          label: bioimpedance
            ? 'AllSports · биоимпеданс'
            : spaSettlementLabelRu('PAID'),
          source: 'local',
        },
        payment: 'PARTNER',
        payTag: 'SALE',
      };
    }

    if (booking?.manualPaymentConfirmedAt) {
      return {
        settlement: {
          status: 'MANUAL_PAID',
          label: spaSettlementLabelRu('MANUAL_PAID'),
          source: 'local',
          editableInApp: true,
        },
        payment: 'PAID',
        payTag: 'SALE',
      };
    }

    const isQuota =
      booking?.paymentType === SpaPaymentType.QUOTA ||
      (input.paySource ?? '').toUpperCase() === 'PACKAGE' ||
      /членств|абонемент|пакет|квот/i.test(input.paymentBasis ?? '');

    const clientExt =
      booking?.client?.externalId?.trim() ||
      booking?.clientExternalId?.trim() ||
      undefined;

    if (
      booking &&
      !clientExt &&
      !booking.consumedInCrmAt &&
      booking.oneCLinkStatus !== 'LINKED'
    ) {
      // Paid guest / unlinked client: soft-match Onex write-off first (VIP),
      // then ClubRevenue sale by FIO. Catalog vs sale amount ignored.
      {
        const identity = await this.resolveSpaMatchIdentity(
          input.clubId!,
          booking,
          {
            // Detail GET: cache only — live 1C on refresh / Save-and-link.
            cacheOnly: true,
          },
        );
        const matchOpts = { identity, cacheOnly: true as const };
        if (!isQuota) {
          const dayHit = await this.tryLinkSpaVisitByDay(
            booking,
            input.clubId,
            matchOpts,
          );
          if (dayHit && dayHit.payment === 'QUOTA') return dayHit;
          const saleHit = await this.tryResolveSpaSale(
            booking,
            input.clubId,
            matchOpts,
          );
          if (saleHit && saleHit.settlement.status !== 'NOT_IN_1C') {
            return saleHit;
          }
          if (dayHit) return dayHit;
          if (saleHit) return saleHit;
        } else {
          const dayHit = await this.tryLinkSpaVisitByDay(
            booking,
            input.clubId,
            matchOpts,
          );
          if (dayHit) return dayHit;
        }
      }
      return {
        settlement: {
          status: 'AWAITING_CLIENT_LINK',
          label: spaSettlementLabelRu('AWAITING_CLIENT_LINK'),
          source: 'local',
          editableInApp: true,
        },
        payment: isQuota ? 'QUOTA' : 'UNKNOWN',
        payTag: isQuota ? 'PACKAGE' : 'SALE',
      };
    }
    const bookingRef = booking?.id;
    const crmRef = booking?.crmDocRef?.trim() || onex?.externalId || undefined;

    let visit: {
      found: boolean;
      cancelled: boolean;
      posted?: boolean;
      deletionMark?: boolean;
      num?: string;
    } | null = null;
    if (clientExt && bookingRef) {
      const getStatus = this.fitness.getProvider().getSpaVisitStatus;
      if (getStatus) {
        try {
          visit = await Promise.race([
            getStatus.call(this.fitness.getProvider(), clientExt, {
              bookingRef,
            }),
            new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), 5_000),
            ),
          ]);
        } catch {
          visit = null;
        }
      }
    }

    // Документ удалён / помечен на удаление в 1С — снять CRM-блокировку и разрешить правку.
    if (
      booking?.id &&
      booking.consumedInCrmAt &&
      visit &&
      (!visit.found || visit.deletionMark)
    ) {
      await this.prisma.spaBooking
        .update({
          where: { id: booking.id },
          data: { consumedInCrmAt: null, crmDocRef: null },
        })
        .catch(() => undefined);
      return {
        settlement: {
          status: 'DELETED_IN_1C',
          label: spaSettlementLabelRu('DELETED_IN_1C'),
          source: 'visit',
          visitPosted: visit.posted,
          visitNum: humanDocumentNumber(visit.num),
          editableInApp: true,
        },
        payment: isQuota ? 'QUOTA' : 'UNKNOWN',
        payTag: isQuota ? 'PACKAGE' : 'SALE',
      };
    }

    // «cancelled» без found — ложный сигнал (док не найден по комментарию).
    // Живая matched-сессия 1С (не CANCELLED) важнее статуса visit API.
    if (visit?.cancelled && visit.found) {
      const onexAlive =
        Boolean(onex) && onex!.status !== OnexClassStatus.CANCELLED;
      if (!onexAlive) {
        return {
          settlement: {
            status: 'CANCELLED_IN_1C',
            label: spaSettlementLabelRu('CANCELLED_IN_1C'),
            source: 'visit',
            visitPosted: visit.posted,
            visitNum: humanDocumentNumber(visit.num),
            editableInApp: true,
          },
          payment: isQuota ? 'QUOTA' : 'UNKNOWN',
          payTag: isQuota ? 'PACKAGE' : 'SALE',
        };
      }
    }

    if (isQuota) {
      const posted =
        visit?.posted === true ||
        Boolean(booking?.consumedInCrmAt) ||
        onex?.status === OnexClassStatus.COMPLETED;
      // consumedInCrmAt alone is not proof the doc still exists in 1C.
      const foundIn1c =
        visit?.found === true ||
        Boolean(onex) ||
        (Boolean(booking?.consumedInCrmAt) && visit == null);
      if (posted && foundIn1c) {
        return {
          settlement: {
            status: 'QUOTA_CONSUMED',
            label: spaSettlementLabelRu('QUOTA_CONSUMED', membershipName),
            source: visit?.found ? 'visit' : onex ? 'onex' : 'local',
            visitPosted: true,
            visitNum: humanDocumentNumber(visit?.num ?? onex?.number),
            membershipName,
            editableInApp: false,
          },
          payment: 'QUOTA',
          payTag: 'PACKAGE',
        };
      }
      if (!foundIn1c && !booking?.consumedInCrmAt) {
        if (!clientExt) {
          return {
            settlement: {
              status: 'AWAITING_CLIENT_LINK',
              label: spaSettlementLabelRu('AWAITING_CLIENT_LINK'),
              source: 'local',
              editableInApp: true,
            },
            payment: 'QUOTA',
            payTag: 'PACKAGE',
          };
        }
        if (booking && input.clubId) {
          const dayHit = await this.tryLinkSpaVisitByDay(
            booking,
            input.clubId,
            { cacheOnly: true },
          );
          if (dayHit) return dayHit;
        }
        return {
          settlement: {
            status: 'NOT_IN_1C',
            label: spaSettlementLabelRu('NOT_IN_1C'),
            source: 'local',
            editableInApp: true,
          },
          payment: 'QUOTA',
          payTag: 'PACKAGE',
        };
      }
      return {
        settlement: {
          status: 'UNKNOWN',
          label: spaSettlementLabelRu('UNKNOWN'),
          source: 'local',
          visitPosted: visit?.posted,
          visitNum: humanDocumentNumber(visit?.num),
          editableInApp: !booking?.consumedInCrmAt,
        },
        payment: 'QUOTA',
        payTag: 'PACKAGE',
      };
    }

    // Linked / soft-matched ClubRevenueEntry sale (reception без bookingRef).
    // Skip when this detail is already a 1C visit row — pay from the visit.
    // VIP/абонемент day-merge first: FitGO often marks the slot as «продажа».
    if (booking && !onex && input.clubId) {
      const identity = await this.resolveSpaMatchIdentity(
        input.clubId,
        booking,
        { cacheOnly: true },
      );
      const matchOpts = { identity, cacheOnly: true as const };
      const dayHit = await this.tryLinkSpaVisitByDay(
        booking,
        input.clubId,
        matchOpts,
      );
      if (dayHit && dayHit.payment === 'QUOTA') return dayHit;
      const saleHit = await this.tryResolveSpaSale(
        booking,
        input.clubId,
        matchOpts,
      );
      if (saleHit && saleHit.settlement.status !== 'NOT_IN_1C') {
        return saleHit;
      }
      if (dayHit) return dayHit;
      if (saleHit) return saleHit;
    }

    // Paid path — check specialist debts by crmDocRef / bookingRef (short timeout).
    const employeeCode =
      booking?.specialist?.employeeCode?.trim() ||
      booking?.specialist?.externalId?.trim() ||
      onex?.employeeExternalId?.trim() ||
      '';
    const day = (booking?.startAt ?? onex?.startAt ?? new Date())
      .toISOString()
      .slice(0, 10);
    let debtHit: SpecialistServiceDebt | null = null;
    const debtsFn = this.fitness.getProvider().getSpecialistServiceDebts;
    if (debtsFn && employeeCode) {
      try {
        const debts = await Promise.race([
          debtsFn.call(this.fitness.getProvider(), {
            from: day,
            to: day,
            employeeCode,
          }),
          new Promise<null>((resolve) =>
            setTimeout(() => resolve(null), 6_000),
          ),
        ]);
        if (Array.isArray(debts)) {
          debtHit =
            debts.find((d) => {
              if (bookingRef && d.bookingRef === bookingRef) return true;
              if (crmRef && d.docRef && d.docRef === crmRef) return true;
              if (
                crmRef &&
                d.docRef &&
                (d.docRef.includes(crmRef) || crmRef.includes(d.docRef))
              ) {
                return true;
              }
              if (
                onex?.number &&
                d.docRef &&
                d.docRef.includes(onex.number)
              ) {
                return true;
              }
              return false;
            }) ?? null;
        }
      } catch {
        debtHit = null;
      }
    }

    if (debtHit?.paymentStatus === 'PAID') {
      if (
        booking?.id &&
        booking.paymentStatus !== ServicePaymentStatus.PAID
      ) {
        await this.prisma.spaBooking
          .update({
            where: { id: booking.id },
            data: {
              paymentStatus: ServicePaymentStatus.PAID,
              paidAt: new Date(),
            },
          })
          .catch(() => undefined);
      }
      return {
        settlement: {
          status: 'PAID',
          label: spaSettlementLabelRu('PAID'),
          source: 'debt',
          visitPosted: visit?.posted,
          visitNum: humanDocumentNumber(visit?.num ?? debtHit.docRef),
          editableInApp: false,
        },
        payment: 'PAID',
        payTag: 'SALE',
      };
    }

    if (
      debtHit?.paymentStatus === 'DEBT' ||
      booking?.paymentStatus === ServicePaymentStatus.DEBT ||
      visit?.posted === true ||
      (Boolean(booking?.consumedInCrmAt) && visit?.found !== false) ||
      Boolean(onex)
    ) {
      return {
        settlement: {
          status: 'AWAITING_PAYMENT',
          label: spaSettlementLabelRu('AWAITING_PAYMENT'),
          source: debtHit ? 'debt' : visit?.found ? 'visit' : onex ? 'onex' : 'local',
          visitPosted: visit?.posted ?? Boolean(onex),
          visitNum: humanDocumentNumber(
            visit?.num ?? onex?.number ?? debtHit?.docRef,
          ),
          editableInApp: false,
        },
        payment: 'DEBT',
        payTag: 'SALE',
      };
    }

    if (booking?.paymentStatus === ServicePaymentStatus.PAID) {
      return {
        settlement: {
          status: 'PAID',
          label: spaSettlementLabelRu('PAID'),
          source: 'local',
          editableInApp: false,
        },
        payment: 'PAID',
        payTag: 'SALE',
      };
    }

    if (!clientExt) {
      return {
        settlement: {
          status: 'AWAITING_CLIENT_LINK',
          label: spaSettlementLabelRu('AWAITING_CLIENT_LINK'),
          source: 'local',
          editableInApp: true,
        },
        payment: 'UNKNOWN',
        payTag: 'SALE',
      };
    }

    // FitGO slot marked PAID/sale but 1C posted VIP / pack write-off same day.
    if (booking && input.clubId) {
      const dayHit = await this.tryLinkSpaVisitByDay(booking, input.clubId, {
        cacheOnly: true,
      });
      if (dayHit) return dayHit;
    }

    return {
      settlement: {
        status: 'NOT_IN_1C',
        label: spaSettlementLabelRu('NOT_IN_1C'),
        source: 'local',
        editableInApp: true,
      },
      payment: 'UNKNOWN',
      payTag: 'SALE',
    };
  }

  private toSpaMatchInput(b: {
    id: string;
    startAt: Date;
    paymentType: SpaPaymentType | string;
    crmDocRef?: string | null;
    linkedSaleExternalId?: string | null;
    clientExternalId?: string | null;
    alternateClientExternalIds?: string[];
    guestName?: string | null;
    /** When set (phone→1C), wins over local User / guest FIO for matching. */
    matchClientName?: string | null;
    client?: {
      externalId?: string | null;
      firstName?: string | null;
      lastName?: string | null;
    } | null;
    specialist: {
      externalId?: string | null;
      employeeCode?: string | null;
      firstName?: string | null;
      lastName?: string | null;
    };
    service: { name: string; externalId?: string | null };
  }): SpaBookingMatchInput {
    const localName = b.client
      ? `${b.client.lastName ?? ''} ${b.client.firstName ?? ''}`.trim()
      : b.guestName?.trim() || null;
    const clientName = b.matchClientName?.trim() || localName;
    return {
      id: b.id,
      startAt: b.startAt,
      paymentType: String(b.paymentType),
      clientExternalId: b.clientExternalId ?? b.client?.externalId,
      alternateClientExternalIds: b.alternateClientExternalIds,
      clientName,
      specialistExternalId: b.specialist.externalId,
      specialistEmployeeCode: b.specialist.employeeCode,
      specialistName:
        `${b.specialist.lastName ?? ''} ${b.specialist.firstName ?? ''}`.trim(),
      serviceExternalId: b.service.externalId,
      serviceName: b.service.name,
      crmDocRef: b.crmDocRef,
      linkedSaleExternalId: b.linkedSaleExternalId,
    };
  }

  /**
   * Phone → 1C card is the identity for SPA soft-match.
   * Local specialist DB FIO is only a fallback when phone/1C is missing.
   */
  private async resolveSpaMatchIdentity(
    clubId: string,
    booking: {
      id: string;
      clientId?: string | null;
      clientExternalId?: string | null;
      guestName?: string | null;
      guestPhone?: string | null;
      oneCLinkStatus?: string | null;
      client?: {
        id?: string;
        externalId?: string | null;
        firstName?: string | null;
        lastName?: string | null;
        phone?: string | null;
      } | null;
    },
    options?: {
      /** GET detail: cache + stored ids only (no live 1C). */
      cacheOnly?: boolean;
      /** Refresh / Save-and-link: allow short live 1C + write client User FIO. */
      livePhoneLookup?: boolean;
      timeoutMs?: number;
      allowUserFioWrite?: boolean;
    },
  ): Promise<{
    clientExternalId: string | null;
    alternateClientExternalIds: string[];
    matchClientName: string | null;
    phoneResolved: boolean;
  }> {
    const localExt =
      booking.client?.externalId?.trim() ||
      booking.clientExternalId?.trim() ||
      '';
    const localName = booking.client
      ? `${booking.client.lastName ?? ''} ${booking.client.firstName ?? ''}`.trim()
      : booking.guestName?.trim() || '';
    const phoneRaw =
      booking.guestPhone?.trim() || booking.client?.phone?.trim() || '';

    const alternate = new Set<string>();
    if (localExt) alternate.add(localExt);

    let phoneExt = '';
    let phoneName = '';
    const cacheOnly =
      options?.cacheOnly === true || options?.livePhoneLookup === false;
    if (phoneRaw.length >= 9) {
      try {
        const hit = await this.phoneLookup.lookupByPhoneInClub(
          clubId,
          phoneRaw,
          {
            cacheOnly,
            timeoutMs: options?.timeoutMs,
            // Control never rewrites User.externalId (CRM / membership).
            allowUserExternalIdWrite: false,
            allowUserFioWrite: Boolean(options?.allowUserFioWrite),
          },
        );
        if (hit.externalId?.trim()) {
          phoneExt = hit.externalId.trim();
          alternate.add(phoneExt);
          phoneName =
            `${hit.lastName ?? ''} ${hit.firstName ?? ''}`.trim() || '';
        }
      } catch {
        // Invalid / short phone — keep local identity.
      }
    }

    const preferredExt = phoneExt || localExt || null;
    const preferredName = phoneName || localName || null;

    // Persist phone→1C on SpaBooking only (not User.externalId).
    if (phoneExt) {
      const wantGuest = phoneName || undefined;
      const needsLink =
        booking.clientExternalId?.trim() !== phoneExt ||
        booking.oneCLinkStatus !== SpaOneCLinkStatus.LINKED;
      const needsName =
        Boolean(wantGuest) &&
        (booking.guestName?.trim() || '') !== wantGuest;
      if (needsLink || needsName) {
        await this.prisma.spaBooking
          .update({
            where: { id: booking.id },
            data: {
              clientExternalId: phoneExt,
              oneCLinkStatus: SpaOneCLinkStatus.LINKED,
              ...(wantGuest ? { guestName: wantGuest } : {}),
            },
          })
          .catch(() => undefined);
        booking.clientExternalId = phoneExt;
        if (wantGuest) booking.guestName = wantGuest;
      }
    }

    return {
      clientExternalId: preferredExt,
      alternateClientExternalIds: [...alternate],
      matchClientName: preferredName,
      phoneResolved: Boolean(phoneExt),
    };
  }

  private toSpaOnexCandidate(o: {
    externalId: string;
    number: string | null;
    startAt: Date;
    title: string;
    employeeExternalId: string | null;
    employeeName?: string | null;
    status: OnexClassStatus | string;
    fitgoBookingRef?: string | null;
    members: Array<{
      externalId: string;
      clientName: string;
      cancelled?: boolean;
      paymentBasis?: string | null;
      paySource?: string | null;
    }>;
  }): SpaOnexCandidate {
    return {
      externalId: o.externalId,
      number: o.number,
      startAt: o.startAt,
      title: o.title,
      employeeExternalId: o.employeeExternalId,
      employeeName: o.employeeName ?? null,
      status: String(o.status),
      fitgoBookingRef: o.fitgoBookingRef,
      members: o.members,
    };
  }

  private mapRevenueToSaleCandidate(r: {
    externalId: string;
    documentId?: string | null;
    occurredAt: Date;
    paidAt: Date | null;
    productName: string | null;
    productExternalId: string | null;
    clientExternalId: string | null;
    clientName: string | null;
    performerExternalId: string | null;
    performerName: string | null;
    saleAmount: number;
    paidAmount: number;
    operationType: string;
    cash?: number | null;
    card?: number | null;
    cashless?: number | null;
    personalAccount?: number | null;
  }): SpaSaleCandidate {
    return {
      externalId: r.externalId,
      documentId: r.documentId ?? null,
      occurredAt: r.occurredAt,
      paidAt: r.paidAt,
      productName: r.productName,
      productExternalId: r.productExternalId,
      clientExternalId: r.clientExternalId,
      clientName: r.clientName,
      performerExternalId: r.performerExternalId,
      performerName: r.performerName,
      saleAmount: r.saleAmount,
      paidAmount: r.paidAmount,
      operationType: r.operationType,
      cash: r.cash,
      card: r.card,
      cashless: r.cashless,
      personalAccount: r.personalAccount,
    };
  }

  /**
   * Resolve a previously linked ClubRevenue row even if sync deactivated it
   * or the externalId key changed (cash/debt twin of the same document).
   * Loads payment / unpaid / write-off siblings for the sale basis, drops
   * ЛС deposits, and collapses by nomenclature line (not the whole document).
   */
  private async loadLinkedSpaSale(
    clubId: string,
    linkedId: string,
  ): Promise<SpaSaleCandidate | null> {
    const id = linkedId.trim();
    if (!id) return null;
    const head = (id.split(/[:#]/)[0] ?? '').trim();
    const basis = preferredSaleBasisId({
      externalId: id,
      documentId: /^[0-9a-f-]{36}$/i.test(head) ? head : null,
    });
    const basisUuid =
      basis && /^[0-9a-f-]{36}$/i.test(basis) ? basis : null;
    const aliases =
      head && /^[0-9a-f-]{36}$/i.test(head)
        ? [
            { externalId: head },
            { externalId: { startsWith: `${head}:` } },
            { documentId: head },
          ]
        : [];
    const siblingOr =
      basisUuid && basisUuid !== head
        ? [
            { externalId: { contains: basisUuid } },
            { documentId: basisUuid },
          ]
        : basisUuid
          ? [{ externalId: { contains: basisUuid } }, { documentId: basisUuid }]
          : [];
    const rows = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        OR: [{ externalId: id }, ...aliases, ...siblingOr],
      },
      orderBy: [{ isActive: 'desc' }, { occurredAt: 'asc' }],
      take: 40,
    });
    if (!rows.length) return null;
    const exactRow = rows.find((r) => r.externalId === id);
    // Linkable ops only — never fold personal_deposit / credit / burn into the
    // visit amount. Inactive siblings stay out (sync deleted the line); the
    // exact linked id may still seed the line key when re-resolving.
    const usable = rows.filter((r) => {
      if (
        isSpaPersonalAccountNoise({
          operationType: r.operationType,
          productName: r.productName,
          externalId: r.externalId,
        })
      ) {
        return false;
      }
      if (!isSpaSaleLinkableOperation(r.operationType)) return false;
      if (!r.isActive && r.externalId !== id) return false;
      return true;
    });
    if (!usable.length) return null;
    const mapped = usable.map((r) => this.mapRevenueToSaleCandidate(r));
    const collapsed = collapseSpaSalesByLine(mapped);
    const seed = mapped.find((s) => s.externalId === id) ?? null;
    const hit = pickCollapsedSpaSaleForLink(collapsed, id, seed);
    if (!hit) return null;
    // Exact link row gone from 1C and no active twin on the same line → stale.
    if (exactRow && !exactRow.isActive) {
      const hitKey = spaSaleLineKey(hit);
      const hasActiveTwin = usable.some(
        (r) =>
          r.isActive &&
          spaSaleLineKey(this.mapRevenueToSaleCandidate(r)) === hitKey,
      );
      if (!hasActiveTwin) return null;
    }
    return hit;
  }

  private async loadSpaSaleCandidates(
    clubId: string,
    booking: SpaBookingMatchInput,
  ): Promise<SpaSaleCandidate[]> {
    const win = debtSearchWindow(booking.startAt);
    const linkedId = booking.linkedSaleExternalId?.trim();
    const surname = (booking.clientName ?? '').trim().split(/\s+/)[0] ?? '';
    const clientIds = new Set<string>();
    const primary = booking.clientExternalId?.trim();
    if (primary) clientIds.add(primary);
    for (const alt of booking.alternateClientExternalIds ?? []) {
      const t = alt?.trim();
      if (t) clientIds.add(t);
    }
    const clientOr: Array<Record<string, unknown>> = [];
    for (const id of clientIds) {
      clientOr.push({ clientExternalId: id });
    }
    // Surname OR — sale may sit on «Сотрудник» card while phone linked the
    // client card (same person, different UUID).
    if (surname.length >= 2) {
      clientOr.push({
        clientName: { contains: surname, mode: 'insensitive' as const },
      });
    }
    // Linked id must load even when isActive=false (sync cleanup) — otherwise
    // control shows «Нет документа в 1С» and looks like the sale was unlinked.
    const rows = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        OR: [
          ...(linkedId ? [{ externalId: linkedId }] : []),
          {
            isActive: true,
            occurredAt: { gte: win.from, lte: win.to },
            operationType: {
              in: ['payment', 'unpaid', 'sale', 'debt_writeoff'],
            },
            ...(clientOr.length > 0 ? { OR: clientOr } : { id: '__none__' }),
          },
        ],
      },
      orderBy: { occurredAt: 'desc' },
      take: 80,
    });
    // Bar/coffee debts of the same surname fill the 80 (Лойко, каждый день
    // «Лунго»). A massage debt_writeoff further down the window never reaches
    // matchSpaSale, and the card stays «Нет документа в 1С».
    const spaNamed =
      clientOr.length > 0
        ? await this.prisma.clubRevenueEntry.findMany({
            where: {
              clubId,
              isActive: true,
              occurredAt: { gte: win.from, lte: win.to },
              operationType: {
                in: ['payment', 'unpaid', 'sale', 'debt_writeoff'],
              },
              AND: [
                { OR: clientOr },
                {
                  OR: [
                    { productName: { contains: 'массаж', mode: 'insensitive' } },
                    { productName: { contains: 'состав', mode: 'insensitive' } },
                    {
                      productName: {
                        contains: 'биоимпеданс',
                        mode: 'insensitive',
                      },
                    },
                    { saleType: 'massage' },
                  ],
                },
              ],
            },
            orderBy: { occurredAt: 'desc' },
            take: 40,
          })
        : [];
    const seenExt = new Set(rows.map((r) => r.externalId));
    for (const extra of spaNamed) {
      if (seenExt.has(extra.externalId)) continue;
      seenExt.add(extra.externalId);
      rows.push(extra);
    }
    const mapped = filterSpaSaleLinkRows(
      rows.map((r) => this.mapRevenueToSaleCandidate(r)),
    );
    // Pull cash/unpaid siblings for each sale basis so mixed pays collapse
    // (payment on day D+N must join unpaid from sale day).
    const expanded = await this.expandSpaSaleBasisSiblings(clubId, mapped);
    if (
      linkedId &&
      !expanded.some((s) => s.externalId === linkedId)
    ) {
      const linked = await this.loadLinkedSpaSale(clubId, linkedId);
      if (linked) {
        const stillMissing = !expanded.some(
          (s) => s.externalId === linked.externalId,
        );
        if (stillMissing) expanded.unshift(linked);
      }
    }
    return expanded;
  }

  /** Load all ClubRevenue rows that share a sale-document basis with `seeds`. */
  private async expandSpaSaleBasisSiblings(
    clubId: string,
    seeds: SpaSaleCandidate[],
  ): Promise<SpaSaleCandidate[]> {
    if (!seeds.length) return seeds;
    const byExt = new Map(seeds.map((s) => [s.externalId, s]));
    const basisIds = new Set<string>();
    for (const s of seeds) {
      const b = preferredSaleBasisId({
        externalId: s.externalId,
        documentId: s.documentId ?? null,
      });
      if (b && /^[0-9a-f-]{36}$/i.test(b)) basisIds.add(b.toLowerCase());
    }
    if (!basisIds.size) return seeds;
    const basisList = [...basisIds];
    const extra = await this.prisma.clubRevenueEntry.findMany({
      where: {
        clubId,
        isActive: true,
        operationType: {
          in: ['payment', 'unpaid', 'sale', 'debt_writeoff'],
        },
        OR: basisList.flatMap((b) => [
          { externalId: { contains: b } },
          { documentId: b },
        ]),
      },
      take: 120,
    });
    for (const r of extra) {
      if (byExt.has(r.externalId)) continue;
      if (
        isSpaPersonalAccountNoise({
          operationType: r.operationType,
          productName: r.productName,
          externalId: r.externalId,
        })
      ) {
        continue;
      }
      if (!isSpaSaleLinkableOperation(r.operationType)) continue;
      byExt.set(r.externalId, this.mapRevenueToSaleCandidate(r));
    }
    return filterSpaSaleLinkRows([...byExt.values()]);
  }

  private async spaServiceIdByProduct(
    clubId: string,
  ): Promise<Map<string, string>> {
    const services = await this.prisma.spaService.findMany({
      where: { clubId, active: true },
      select: { id: true, name: true, externalId: true },
    });
    const map = new Map<string, string>();
    for (const s of services) {
      if (s.externalId?.trim()) map.set(s.externalId.trim(), s.id);
      map.set(`name:${normalizeLabel(s.name)}`, s.id);
    }
    return map;
  }

  /**
   * Payroll period covering this day is confirmed/locked.
   * Money fields of a settled visit must not be rewritten by a GET.
   * Mirrors the lock lookup in payroll.service (periodFrom/To at UTC noon).
   */
  private async isPayrollPeriodClosed(
    clubId: string,
    day: Date,
    userId?: string | null,
  ): Promise<boolean> {
    if (!(day instanceof Date) || !Number.isFinite(day.getTime())) return false;
    const [y, m, d] = minskDayKey(day).split('-').map(Number);
    if (!y || !m || !d) return false;
    const dayNoon = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const lock = await this.prisma.payrollPeriodLock.findFirst({
      where: {
        clubId,
        ...(userId?.trim() ? { userId: userId.trim() } : {}),
        periodFrom: { lte: dayNoon },
        periodTo: { gte: dayNoon },
      },
      select: { id: true },
    });
    return Boolean(lock);
  }

  /** Linked sale still describes this visit (client + performer + nomenclature). */
  private spaLinkStillValid(
    sale: SpaSaleCandidate,
    matchInput: SpaBookingMatchInput,
  ): boolean {
    return (
      clientMatchesSale(sale, matchInput) &&
      performerMatchesBooking(sale, matchInput) &&
      nomenclatureMatches(sale, matchInput)
    );
  }

  private async tryResolveSpaSale(
    booking: {
      id: string;
      paymentType: SpaPaymentType;
      paymentStatus: ServicePaymentStatus;
      consumedInCrmAt: Date | null;
      crmDocRef: string | null;
      linkedSaleExternalId?: string | null;
      saleAutoLinkBlocked?: boolean | null;
      startAt: Date;
      specialistId?: string | null;
      clientExternalId?: string | null;
      oneCLinkStatus?: string | null;
      membershipServiceName?: string | null;
      guestName?: string | null;
      guestPhone?: string | null;
      client?: {
        externalId: string | null;
        firstName?: string | null;
        lastName?: string | null;
        phone?: string | null;
      } | null;
      specialist?: {
        externalId: string | null;
        employeeCode?: string | null;
        firstName?: string | null;
        lastName?: string | null;
      } | null;
      service?: {
        id?: string;
        name?: string;
        externalId?: string | null;
      } | null;
    },
    clubId?: string,
    opts?: {
      identity?: {
        clientExternalId: string | null;
        alternateClientExternalIds: string[];
        matchClientName: string | null;
        phoneResolved: boolean;
      };
      cacheOnly?: boolean;
      livePhoneLookup?: boolean;
      timeoutMs?: number;
      allowUserFioWrite?: boolean;
    },
  ): Promise<{
    settlement: SpaSettlementInfo;
    payment: BookingControlPayment;
    payTag?: BookingControlPayTag;
    hint?: SpaLinkHint;
    linkedSaleExternalId?: string;
  } | null> {
    if (!clubId || !booking?.id) return null;
    const blockAuto = Boolean(booking.saleAutoLinkBlocked);
    const existingLink = booking.linkedSaleExternalId?.trim() || '';
    const identity =
      opts?.identity ??
      (await this.resolveSpaMatchIdentity(clubId, booking, {
        cacheOnly: opts?.cacheOnly ?? true,
        livePhoneLookup: opts?.livePhoneLookup,
        timeoutMs: opts?.timeoutMs,
        allowUserFioWrite: opts?.allowUserFioWrite,
      }));
    const matchInput = this.toSpaMatchInput({
      id: booking.id,
      startAt: booking.startAt,
      paymentType: booking.paymentType,
      crmDocRef: booking.crmDocRef,
      linkedSaleExternalId: blockAuto ? null : booking.linkedSaleExternalId,
      clientExternalId: identity.clientExternalId,
      alternateClientExternalIds: identity.alternateClientExternalIds,
      matchClientName: identity.matchClientName,
      guestName: booking.guestName,
      client: booking.client,
      specialist: booking.specialist ?? {
        externalId: null,
        employeeCode: null,
        firstName: null,
        lastName: null,
      },
      service: {
        name: booking.service?.name ?? '',
        externalId: booking.service?.externalId,
      },
    });
    // Honour a stored link even when soft-match would only offer «блок» hints.
    // Sync may deactivate the exact externalId — still treat as linked.
    let stickySale: SpaSaleCandidate | null = null;
    /** Link no longer describes the visit, but ЗП is closed — display only. */
    let stickyFrozen = false;
    if (!blockAuto && existingLink) {
      const linkedSale = await this.loadLinkedSpaSale(clubId, existingLink);
      if (!linkedSale) {
        // Stale link (deleted line / ЛС twin / deactivated) — drop and re-match
        // unless ЗП for that day is closed.
        const closed = await this.isPayrollPeriodClosed(
          clubId,
          booking.startAt,
          booking.specialistId,
        );
        if (closed) {
          return {
            settlement: {
              status: 'UNKNOWN',
              label: 'Продажа привязана (нет строки в кэше — обновите из 1С)',
              source: 'sale',
              editableInApp: true,
            },
            payment: 'UNKNOWN',
            payTag: 'SALE',
            linkedSaleExternalId: existingLink,
            hint: {
              kind: 'SALE_MULTIPLE',
              message:
                'Привязанный документ не найден в кэше — выберите продажу',
              candidates: [],
            },
          };
        }
        await this.prisma.spaBooking
          .update({
            where: { id: booking.id },
            data: {
              linkedSaleExternalId: null,
              priceMinor: null,
              eligibleForMotivation: false,
            },
          })
          .catch(() => undefined);
        booking.linkedSaleExternalId = null;
        matchInput.linkedSaleExternalId = null;
      } else if (this.spaLinkStillValid(linkedSale, matchInput)) {
        stickySale = linkedSale;
      } else {
        // Client / performer / nomenclature changed since the link — drop the
        // stale pointer and re-match, unless ЗП for that day is already closed.
        const closed = await this.isPayrollPeriodClosed(
          clubId,
          booking.startAt,
          booking.specialistId,
        );
        if (closed) {
          stickySale = linkedSale;
          stickyFrozen = true;
        } else {
          await this.prisma.spaBooking
            .update({
              where: { id: booking.id },
              data: {
                linkedSaleExternalId: null,
                priceMinor: null,
                eligibleForMotivation: false,
              },
            })
            .catch(() => undefined);
          booking.linkedSaleExternalId = null;
          matchInput.linkedSaleExternalId = null;
        }
      }
    }
    if (stickySale) {
      const complimentary = saleIsComplimentaryPartner(stickySale);
      const partnerPay =
        complimentary ||
        isSpaAllSportsBioimpedance({
          serviceExternalId:
            stickySale.productExternalId ?? booking.service?.externalId,
          title: stickySale.productName ?? booking.service?.name,
        });
      // This nomenclature line, not the document's tender coverage.
      const amountMajor =
        saleLineTotalMajor(stickySale) || saleAmountMajor(stickySale);
      const amountMinor =
        amountMajor > 0 ? Math.round(amountMajor * 100) : undefined;
      const paymentStatus = salePaymentStatus(stickySale);
      const wantPay =
        paymentStatus === 'PAID'
          ? ServicePaymentStatus.PAID
          : ServicePaymentStatus.DEBT;
      const linkDrift =
        booking.linkedSaleExternalId !== stickySale.externalId;
      const payDrift = booking.paymentStatus !== wantPay;
      // Repair pointer and/or stale paymentStatus (list used DB status →
      // «Нет оплаты» while the card already showed the linked write-off).
      if (!stickyFrozen && (linkDrift || payDrift)) {
        await this.prisma.spaBooking
          .update({
            where: { id: booking.id },
            data: {
              linkedSaleExternalId: stickySale.externalId,
              oneCLinkStatus: SpaOneCLinkStatus.LINKED,
              saleAutoLinkBlocked: false,
              ...(amountMinor != null && amountMinor > 0
                ? { priceMinor: amountMinor }
                : {}),
              paymentStatus: wantPay,
              ...(paymentStatus === 'PAID'
                ? { paidAt: new Date(), eligibleForMotivation: true }
                : { eligibleForMotivation: false }),
            },
          })
          .catch(() => undefined);
        booking.paymentStatus = wantPay;
        booking.linkedSaleExternalId = stickySale.externalId;
      }
      if (paymentStatus === 'PAID') {
        return {
          settlement: {
            status: 'PAID',
            label: paidSaleSettlementLabel(stickySale),
            source: 'sale',
            amountMinor,
            editableInApp: false,
          },
          payment: partnerPay ? 'PARTNER' : 'PAID',
          payTag: 'SALE',
          linkedSaleExternalId: stickySale.externalId,
        };
      }
      return {
        settlement: {
          status: 'AWAITING_PAYMENT',
          label: awaitingPaymentLabel(stickySale),
          source: 'sale',
          amountMinor,
          editableInApp: false,
        },
        payment: 'DEBT',
        payTag: 'SALE',
        linkedSaleExternalId: stickySale.externalId,
      };
    }

    if (!matchInput.serviceName && !matchInput.clientExternalId) return null;

    const [sales, serviceMap, taken] = await Promise.all([
      this.loadSpaSaleCandidates(clubId, matchInput),
      this.spaServiceIdByProduct(clubId),
      this.prisma.spaBooking.findMany({
        where: {
          clubId,
          linkedSaleExternalId: { not: null },
          id: { not: booking.id },
        },
        select: { linkedSaleExternalId: true },
      }),
    ]);
    const takenSaleIds = new Set(
      taken
        .map((t) => t.linkedSaleExternalId?.trim())
        .filter((x): x is string => Boolean(x)),
    );

    const result = matchSpaSale({
      booking: matchInput,
      sales,
      takenSaleIds,
      serviceIdByProduct: serviceMap,
      blockAutoLink: blockAuto,
    });

    if (result.kind === 'auto') {
      if (blockAuto) {
        return {
          settlement: {
            status: 'NOT_IN_1C',
            label: spaSettlementLabelRu('NOT_IN_1C'),
            source: 'local',
            editableInApp: true,
          },
          payment: 'UNKNOWN',
          payTag: 'SALE',
          hint: autoSaleAsHint(
            result.sale,
            serviceMap,
            'Документ отвязан — выберите продажу',
          ),
        };
      }
      const sale = result.sale;
      const complimentary = saleIsComplimentaryPartner(sale);
      const partnerPay =
        complimentary ||
        isSpaAllSportsBioimpedance({
          serviceExternalId:
            sale.productExternalId ?? booking.service?.externalId,
          title: sale.productName ?? booking.service?.name,
        });
      // Price of this nomenclature line (after 1C discount) — never the
      // tender coverage of a document that pays several lines.
      const amountMajor = saleLineTotalMajor(sale) || saleAmountMajor(sale);
      const amountMinor =
        amountMajor > 0 ? Math.round(amountMajor * 100) : undefined;
      const periodClosed = await this.isPayrollPeriodClosed(
        clubId,
        booking.startAt,
        booking.specialistId,
      );
      const wantPay =
        result.paymentStatus === 'PAID'
          ? ServicePaymentStatus.PAID
          : ServicePaymentStatus.DEBT;
      const linkDrift = booking.linkedSaleExternalId !== sale.externalId;
      const payDrift = booking.paymentStatus !== wantPay;
      if (!periodClosed && (linkDrift || payDrift)) {
        await this.prisma.spaBooking
          .update({
            where: { id: booking.id },
            data: {
              linkedSaleExternalId: sale.externalId,
              oneCLinkStatus: SpaOneCLinkStatus.LINKED,
              saleAutoLinkBlocked: false,
              ...(partnerPay ? { partnerSource: 'ALLSPORTS' } : {}),
              // Persist fact amount (after 1C discount), not catalog list price.
              ...(amountMinor != null && amountMinor > 0
                ? { priceMinor: amountMinor }
                : {}),
              // Guest bookings often lack clientExternalId — take it from the sale.
              ...(!booking.clientExternalId?.trim() &&
              sale.clientExternalId?.trim()
                ? { clientExternalId: sale.clientExternalId.trim() }
                : {}),
              paymentStatus: wantPay,
              ...(result.paymentStatus === 'PAID'
                ? { paidAt: new Date(), eligibleForMotivation: true }
                : { eligibleForMotivation: false }),
            },
          })
          .catch(() => undefined);
        booking.paymentStatus = wantPay;
        booking.linkedSaleExternalId = sale.externalId;
      }
      if (result.paymentStatus === 'PAID') {
        return {
          settlement: {
            status: 'PAID',
            label: paidSaleSettlementLabel(sale),
            source: 'sale',
            amountMinor,
            editableInApp: false,
          },
          payment: partnerPay ? 'PARTNER' : 'PAID',
          payTag: 'SALE',
          linkedSaleExternalId: sale.externalId,
        };
      }
      return {
        settlement: {
          status: 'AWAITING_PAYMENT',
          label: awaitingPaymentLabel(sale),
          source: 'sale',
          amountMinor,
          editableInApp: false,
        },
        payment: 'DEBT',
        payTag: 'SALE',
        linkedSaleExternalId: sale.externalId,
      };
    }

    if (result.kind === 'hint') {
      return {
        settlement: {
          status: 'NOT_IN_1C',
          label:
            result.hint.kind === 'SALE_OTHER_PERFORMER'
              ? OTHER_PERFORMER_SETTLEMENT_LABEL
              : spaSettlementLabelRu('NOT_IN_1C'),
          source: 'local',
          editableInApp: true,
        },
        payment: 'UNKNOWN',
        payTag: 'SALE',
        hint: result.hint,
      };
    }
    if (blockAuto) {
      return {
        settlement: {
          status: 'NOT_IN_1C',
          label: spaSettlementLabelRu('NOT_IN_1C'),
          source: 'local',
          editableInApp: true,
        },
        payment: 'UNKNOWN',
        payTag: 'SALE',
        hint: {
          kind: 'SALE_MULTIPLE',
          message: 'Документ отвязан — выберите продажу',
          candidates: this.mapSpaSaleLinkCandidates(
            sales,
            serviceMap,
            takenSaleIds,
          ),
        },
      };
    }
    return null;
  }

  /** Retail SPA sales for link UI; skip packs and retail already linked elsewhere. */
  private mapSpaSaleLinkCandidates(
    sales: SpaSaleCandidate[],
    serviceMap: Map<string, string>,
    takenSaleIds: Set<string>,
    limit = 8,
  ) {
    return sales
      .filter(
        (s) =>
          saleIsSpaLinkCandidate(s, serviceMap) &&
          !isMultiVisitPackSale(s.productName) &&
          !saleTakenBlocksSpaLink(s, takenSaleIds),
      )
      .slice(0, limit)
      .map((s) => {
        let serviceId: string | undefined;
        if (s.productExternalId?.trim()) {
          serviceId = serviceMap.get(s.productExternalId.trim());
        }
        if (!serviceId) {
          const key = normalizeLabel(s.productName);
          if (key) serviceId = serviceMap.get(`name:${key}`);
        }
        return toSaleCandidate(s, serviceId);
      });
  }

  /** Candidates to replace a wrong linked sale (open remark / admin relink). */
  private async buildSpaRelinkHint(
    clubId: string,
    booking: {
      id: string;
      paymentType: SpaPaymentType;
      crmDocRef: string | null;
      linkedSaleExternalId?: string | null;
      startAt: Date;
      clientExternalId?: string | null;
      guestName?: string | null;
      client?: {
        externalId: string | null;
        firstName?: string | null;
        lastName?: string | null;
      } | null;
      specialist?: {
        externalId: string | null;
        employeeCode?: string | null;
        firstName?: string | null;
        lastName?: string | null;
      } | null;
      service?: {
        id?: string;
        name?: string;
        externalId?: string | null;
      } | null;
    },
  ): Promise<SpaLinkHint | undefined> {
    const current = booking.linkedSaleExternalId?.trim();
    if (!current) return undefined;
    const matchInput = this.toSpaMatchInput({
      id: booking.id,
      startAt: booking.startAt,
      paymentType: booking.paymentType,
      crmDocRef: booking.crmDocRef,
      linkedSaleExternalId: null,
      clientExternalId: booking.clientExternalId,
      guestName: booking.guestName,
      client: booking.client,
      specialist: booking.specialist ?? {
        externalId: null,
        employeeCode: null,
        firstName: null,
        lastName: null,
      },
      service: {
        name: booking.service?.name ?? '',
        externalId: booking.service?.externalId,
      },
    });
    const [sales, serviceMap, taken] = await Promise.all([
      this.loadSpaSaleCandidates(clubId, {
        ...matchInput,
        linkedSaleExternalId: current,
      }),
      this.spaServiceIdByProduct(clubId),
      this.prisma.spaBooking.findMany({
        where: {
          clubId,
          linkedSaleExternalId: { not: null },
          id: { not: booking.id },
        },
        select: { linkedSaleExternalId: true },
      }),
    ]);
    const takenSaleIds = new Set(
      taken
        .map((t) => t.linkedSaleExternalId?.trim())
        .filter((x): x is string => Boolean(x)),
    );
    const result = matchSpaSale({
      booking: matchInput,
      sales,
      takenSaleIds,
      serviceIdByProduct: serviceMap,
      blockAutoLink: true,
    });
    let candidates =
      result.kind === 'hint'
        ? result.hint.candidates
        : result.kind === 'auto'
          ? autoSaleAsHint(result.sale, serviceMap).candidates
          : this.mapSpaSaleLinkCandidates(sales, serviceMap, takenSaleIds);
    // Prefer alternatives; keep current if it is the only row so admin still sees it.
    const others = candidates.filter((c) => c.externalId !== current);
    if (others.length) candidates = others;
    if (!candidates.length) return undefined;
    return {
      kind: 'RELINK',
      message:
        'Привязана неверная продажа? Выберите другую или отвяжите оплату',
      candidates,
    };
  }

  private async tryLinkSpaVisitByDay(
    booking: {
      id: string;
      paymentType: SpaPaymentType;
      crmDocRef: string | null;
      linkedSaleExternalId?: string | null;
      startAt: Date;
      clientExternalId?: string | null;
      oneCLinkStatus?: string | null;
      membershipServiceName?: string | null;
      guestName?: string | null;
      guestPhone?: string | null;
      client?: {
        externalId: string | null;
        firstName?: string | null;
        lastName?: string | null;
        phone?: string | null;
      } | null;
      specialist?: {
        externalId: string | null;
        employeeCode?: string | null;
        firstName?: string | null;
        lastName?: string | null;
      } | null;
      service?: {
        id?: string;
        name?: string;
        externalId?: string | null;
      } | null;
    },
    clubId?: string,
    opts?: {
      identity?: {
        clientExternalId: string | null;
        alternateClientExternalIds: string[];
        matchClientName: string | null;
        phoneResolved: boolean;
      };
      cacheOnly?: boolean;
      livePhoneLookup?: boolean;
      timeoutMs?: number;
      allowUserFioWrite?: boolean;
    },
  ): Promise<{
    settlement: SpaSettlementInfo;
    payment: BookingControlPayment;
    payTag?: BookingControlPayTag;
    hint?: SpaLinkHint;
    oneCTitle?: string;
  } | null> {
    if (!clubId || !booking?.id) return null;
    const identity =
      opts?.identity ??
      (await this.resolveSpaMatchIdentity(clubId, booking, {
        cacheOnly: opts?.cacheOnly ?? true,
        livePhoneLookup: opts?.livePhoneLookup,
        timeoutMs: opts?.timeoutMs,
        allowUserFioWrite: opts?.allowUserFioWrite,
      }));
    const matchInput = this.toSpaMatchInput({
      id: booking.id,
      startAt: booking.startAt,
      paymentType: booking.paymentType,
      crmDocRef: booking.crmDocRef,
      linkedSaleExternalId: booking.linkedSaleExternalId,
      clientExternalId: identity.clientExternalId,
      alternateClientExternalIds: identity.alternateClientExternalIds,
      matchClientName: identity.matchClientName,
      guestName: booking.guestName,
      client: booking.client,
      specialist: booking.specialist ?? {
        externalId: null,
        employeeCode: null,
        firstName: null,
        lastName: null,
      },
      service: {
        name: booking.service?.name ?? '',
        externalId: booking.service?.externalId,
      },
    });
    const dayStart = new Date(booking.startAt);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(booking.startAt);
    dayEnd.setUTCHours(23, 59, 59, 999);
    // Widen ±1 day for timezone edge
    const from = new Date(dayStart.getTime() - 86400000);
    const to = new Date(dayEnd.getTime() + 86400000);
    const sessions = await this.prisma.onexClassSession.findMany({
      where: {
        clubId,
        isActive: true,
        startAt: { gte: from, lte: to },
        status: { not: OnexClassStatus.CANCELLED },
        OR: [
          { kind: OnexClassKind.SPA },
          // 1C sometimes tags VIP massage as PT until re-sync.
          {
            kind: OnexClassKind.PT,
            title: { contains: 'массаж', mode: 'insensitive' },
          },
          {
            kind: OnexClassKind.PT,
            title: { contains: 'анализ', mode: 'insensitive' },
          },
          {
            kind: OnexClassKind.PT,
            title: { contains: 'состав', mode: 'insensitive' },
          },
        ],
      },
      include: { members: true },
    });
    const takenRefs = await this.prisma.spaBooking.findMany({
      where: {
        clubId,
        id: { not: booking.id },
        crmDocRef: { not: null },
      },
      select: { crmDocRef: true },
    });
    const takenOnexIds = new Set(
      takenRefs
        .map((r) => r.crmDocRef?.trim())
        .filter((x): x is string => Boolean(x)),
    );
    for (const o of sessions) {
      if (o.fitgoBookingRef && o.fitgoBookingRef !== booking.id) {
        takenOnexIds.add(o.externalId);
      }
    }
    const onexSessions = sessions
      .filter(
        (o) =>
          o.kind === OnexClassKind.SPA || isSpaLikeSessionTitle(o.title),
      )
      .map((o) => this.toSpaOnexCandidate(o));
    const result = matchSpaVisitByDay({
      booking: matchInput,
      onexSessions,
      takenOnexIds,
    });
    if (result.kind === 'auto') {
      const o = result.onex;
      const member = o.members.find((m) => !m.cancelled) ?? o.members[0];
      const membershipName =
        membershipNameFromPaymentBasis(member?.paymentBasis) ||
        booking.membershipServiceName?.trim() ||
        undefined;
      const basisPay = inferPaymentFromBasis(member?.paymentBasis);
      const asQuota =
        basisPay === 'QUOTA' ||
        (member?.paySource ?? '').toUpperCase() === 'PACKAGE' ||
        Boolean(membershipName);
      await this.prisma.spaBooking
        .update({
          where: { id: booking.id },
          data: {
            crmDocRef: o.externalId,
            oneCLinkStatus: SpaOneCLinkStatus.LINKED,
            ...(asQuota
              ? {
                  paymentType: SpaPaymentType.QUOTA,
                  paymentStatus: ServicePaymentStatus.PAID,
                  paidAt: new Date(),
                  eligibleForMotivation: true,
                  ...(membershipName
                    ? { membershipServiceName: membershipName }
                    : {}),
                }
              : {
                  paymentStatus: ServicePaymentStatus.PAID,
                  paidAt: new Date(),
                }),
          },
        })
        .catch(() => undefined);
      // Glue 1C visit → FitGO so list day-merge / payroll see the link.
      await this.prisma.onexClassSession
        .updateMany({
          where: {
            clubId,
            externalId: o.externalId,
            OR: [{ fitgoBookingRef: null }, { fitgoBookingRef: '' }],
          },
          data: { fitgoBookingRef: booking.id },
        })
        .catch(() => undefined);
      const serviceTitle = booking.service?.name?.trim();
      if (asQuota) {
        return {
          settlement: {
            status: 'QUOTA_CONSUMED',
            label: spaSettlementLabelRu('QUOTA_CONSUMED', membershipName),
            source: 'onex',
            visitPosted: true,
            visitNum: humanDocumentNumber(o.number),
            membershipName,
            editableInApp: false,
          },
          payment: 'QUOTA',
          payTag: 'PACKAGE',
          oneCTitle:
            serviceTitle &&
            normalizeLabel(o.title) !== normalizeLabel(serviceTitle)
              ? o.title
              : undefined,
        };
      }
      return {
        settlement: {
          status: 'PAID',
          label: spaSettlementLabelRu('PAID'),
          source: 'onex',
          visitPosted: true,
          visitNum: humanDocumentNumber(o.number),
          editableInApp: false,
        },
        payment: 'PAID',
        payTag: 'SALE',
        oneCTitle:
          serviceTitle &&
          normalizeLabel(o.title) !== normalizeLabel(serviceTitle)
            ? o.title
            : undefined,
      };
    }
    if (result.kind === 'hint') {
      return {
        settlement: {
          status: 'NOT_IN_1C',
          label: spaSettlementLabelRu('NOT_IN_1C'),
          source: 'local',
          editableInApp: true,
        },
        payment: 'QUOTA',
        payTag: 'PACKAGE',
        hint: result.hint,
      };
    }
    return null;
  }

  async linkSpaSale(
    user: JwtPayload,
    bookingId: string,
    saleExternalId: string,
    opts?: { applyServiceId?: string },
  ) {
    const clubId = requireClubId(user);
    const booking = await this.prisma.spaBooking.findFirst({
      where: { id: bookingId, clubId },
    });
    if (!booking) throw new NotFoundException('Запись не найдена');
    const saleId = saleExternalId.trim();
    if (!saleId) throw new BadRequestException('Укажите продажу');
    const sale = await this.loadLinkedSpaSale(clubId, saleId);
    if (!sale) throw new NotFoundException('Продажа не найдена');
    if (isSpaPersonalAccountNoise(sale)) {
      throw new BadRequestException(
        'Пополнение лицевого счёта нельзя привязать к записи',
      );
    }
    // Pack purchases pay motivation through 1C write-offs, not through a visit.
    if (
      isMultiVisitPackSale(sale.productName) ||
      isServiceBlockPackageName(sale.productName)
    ) {
      throw new BadRequestException('Это покупка блока, не разовый визит');
    }
    if (
      await this.isPayrollPeriodClosed(
        clubId,
        booking.startAt,
        booking.specialistId,
      )
    ) {
      throw new ForbiddenException('Период ЗП за этот день закрыт');
    }
    const linkId = sale.externalId;
    const taken = await this.prisma.spaBooking.findFirst({
      where: {
        clubId,
        linkedSaleExternalId: linkId,
        id: { not: bookingId },
      },
      select: { id: true },
    });
    if (taken) {
      throw new BadRequestException('Эта продажа уже привязана к другой записи');
    }
    const paid = saleIsPaid(sale);
    // Line price of the chosen document row, not its tender coverage.
    const amountMajor = saleLineTotalMajor(sale) || saleAmountMajor(sale);
    const amountMinor =
      amountMajor > 0.009 ? Math.round(amountMajor * 100) : undefined;
    await this.prisma.spaBooking.update({
      where: { id: bookingId },
      data: {
        // Persist collapsed basis (sale/unpaid/write-off), not a single cash slice.
        linkedSaleExternalId: linkId,
        oneCLinkStatus: SpaOneCLinkStatus.LINKED,
        saleAutoLinkBlocked: false,
        ...(opts?.applyServiceId
          ? { serviceId: opts.applyServiceId }
          : {}),
        ...(amountMinor != null && amountMinor > 0
          ? { priceMinor: amountMinor }
          : {}),
        paymentStatus: paid
          ? ServicePaymentStatus.PAID
          : ServicePaymentStatus.DEBT,
        ...(paid
          ? { paidAt: new Date(), eligibleForMotivation: true }
          : { eligibleForMotivation: false }),
      },
    });
    return this.detail(clubId, fitgoSessionKey('SPA', bookingId));
  }

  async unlinkSpaDocument(user: JwtPayload, bookingId: string) {
    const clubId = requireClubId(user);
    const booking = await this.prisma.spaBooking.findFirst({
      where: { id: bookingId, clubId },
    });
    if (!booking) throw new NotFoundException('Запись не найдена');
    await this.prisma.spaBooking.update({
      where: { id: bookingId },
      data: {
        linkedSaleExternalId: null,
        saleAutoLinkBlocked: true,
        ...(booking.consumedInCrmAt
          ? {}
          : { crmDocRef: null, oneCLinkStatus: SpaOneCLinkStatus.NOT_LINKED }),
        eligibleForMotivation: false,
      },
    });
    return this.detail(clubId, fitgoSessionKey('SPA', bookingId));
  }

  async linkSpaVisit(
    user: JwtPayload,
    bookingId: string,
    onexExternalId: string,
  ) {
    const clubId = requireClubId(user);
    const booking = await this.prisma.spaBooking.findFirst({
      where: { id: bookingId, clubId },
    });
    if (!booking) throw new NotFoundException('Запись не найдена');
    const ext = onexExternalId.trim();
    if (!ext) throw new BadRequestException('Укажите занятие 1С');
    const onex = await this.prisma.onexClassSession.findFirst({
      where: {
        clubId,
        externalId: ext,
        isActive: true,
        OR: [
          { kind: OnexClassKind.SPA },
          { kind: OnexClassKind.PT },
        ],
      },
    });
    if (
      !onex ||
      (onex.kind === OnexClassKind.PT && !isSpaLikeSessionTitle(onex.title))
    ) {
      throw new NotFoundException('Занятие 1С не найдено');
    }
    await this.prisma.spaBooking.update({
      where: { id: bookingId },
      data: {
        crmDocRef: ext,
        oneCLinkStatus: SpaOneCLinkStatus.LINKED,
        saleAutoLinkBlocked: false,
      },
    });
    return this.detail(clubId, onexSessionKey(ext));
  }

  /**
   * Create a FitGO journal SpaBooking from an existing 1C visit.
   * Does not post anything back to 1C — the visit is already written off.
   */
  async adoptSpaToJournal(
    user: JwtPayload,
    sessionKey: string,
    opts?: { serviceId?: string; ownOnly?: boolean; bookingId?: string },
  ): Promise<BookingControlDetail> {
    const clubId = requireClubId(user);
    const parsed = parseSessionKey(sessionKey);
    if (!parsed || parsed.source !== '1C') {
      throw new BadRequestException('Нужен sessionKey занятия 1С');
    }
    const onex = await this.prisma.onexClassSession.findFirst({
      where: { clubId, externalId: parsed.id, isActive: true },
      include: { members: true },
    });
    if (!onex) throw new NotFoundException('Занятие 1С не найдено');
    const isSpa =
      onex.kind === OnexClassKind.SPA ||
      (onex.kind === OnexClassKind.PT && isSpaLikeSessionTitle(onex.title));
    if (!isSpa) {
      throw new BadRequestException('В журнал можно добавить только SPA');
    }

    if (opts?.ownOnly) {
      const me = await this.prisma.user.findFirst({
        where: { id: user.sub, clubId },
        select: { externalId: true, employeeCode: true },
      });
      const codes = [me?.externalId, me?.employeeCode]
        .map((c) => c?.trim())
        .filter(Boolean) as string[];
      const emp = onex.employeeExternalId?.trim();
      if (!emp || !codes.some((c) => c === emp || c.replace(/^0+/, '') === emp.replace(/^0+/, ''))) {
        throw new ForbiddenException('Можно добавить только своё занятие');
      }
    }

    if (onex.fitgoBookingRef?.trim()) {
      const existing = await this.prisma.spaBooking.findFirst({
        where: {
          clubId,
          id: onex.fitgoBookingRef.trim(),
          status: { not: SpaBookingStatus.CANCELLED },
        },
      });
      if (existing) {
        return this.detail(clubId, onexSessionKey(onex.externalId));
      }
    }
    const byRef = await this.prisma.spaBooking.findFirst({
      where: {
        clubId,
        OR: [
          { crmDocRef: onex.externalId },
          ...(onex.number ? [{ crmDocRef: onex.number }] : []),
        ],
        status: { not: SpaBookingStatus.CANCELLED },
      },
    });
    if (byRef) {
      if (!onex.fitgoBookingRef) {
        await this.prisma.onexClassSession.update({
          where: { id: onex.id },
          data: { fitgoBookingRef: byRef.id },
        });
      }
      return this.detail(clubId, onexSessionKey(onex.externalId));
    }

    const specialist = await this.resolveSpaSpecialist(
      clubId,
      onex.employeeExternalId,
      onex.employeeName,
    );
    if (!specialist) {
      throw new BadRequestException(
        'Специалист не найден в FitGO — привяжите сотрудника к клубу',
      );
    }

    const primary =
      onex.members.find((m) => !m.cancelled) ?? onex.members[0];
    const clientExt = primary?.externalId?.trim() || undefined;
    let clientId: string | null = null;
    let guestName: string | null = null;
    let guestPhone: string | null = null;
    let clientExternalId: string | null = null;
    if (clientExt) {
      clientExternalId = clientExt;
      const client = await this.prisma.user.findFirst({
        where: { clubId, externalId: clientExt },
        select: { id: true, phone: true },
      });
      if (client) {
        clientId = client.id;
        guestPhone = client.phone?.trim() || null;
      } else {
        guestName = primary?.clientName?.trim() || 'Клиент 1С';
      }
      if (!guestPhone) {
        try {
          const profile = await this.fitness
            .getProvider()
            .getClientProfile(clientExt);
          const fromCrm = profile?.phone?.trim();
          if (fromCrm) guestPhone = fromCrm;
        } catch {
          /* 1C phone is best-effort — FIO/link still ok */
        }
      }
    } else if (primary?.clientName?.trim()) {
      guestName = primary.clientName.trim();
    } else {
      throw new BadRequestException('В занятии 1С нет клиента');
    }

    const service = await this.resolveSpaServiceForAdopt(
      clubId,
      onex.title,
      onex.serviceExternalId,
      opts?.serviceId,
      specialist.id,
      preferredServiceDurationMin({
        title: onex.title,
        durationMin: onex.durationMin,
        startAt: onex.startAt,
        endAt: onex.endAt,
      }),
    );

    // Journal card length = catalog service + buffer (same as manual assign).
    const durationMin = Math.max(
      1,
      service.durationMin + (service.bufferMin ?? 0),
    );
    const day = minskDayKey(onex.startAt);
    const { start: dayStart, end: dayEnd } = minskDayBoundsUtc(day);
    const dayRu = formatMinskDayShort(day);

    const payment = inferPaymentFromBasis(primary?.paymentBasis);
    const payTag = inferPayTag({
      paySource: primary?.paySource,
      payment,
      source: '1C',
    });
    // VIP pack lines («Массаж классический общий») vs paid multi-visit packs.
    const membershipIncluded =
      Boolean(service.membershipQuotaName) ||
      isMembershipIncludedSpaTitle(onex.title);
    const membershipQuota =
      membershipIncluded ||
      payTag === 'PACKAGE' ||
      payment === 'QUOTA';
    const paymentType = membershipQuota
      ? SpaPaymentType.QUOTA
      : SpaPaymentType.PAID;
    const completed =
      onex.status === OnexClassStatus.COMPLETED ||
      String(onex.status).toUpperCase() === 'COMPLETED';
    const origin = (user.roles ?? []).includes(UserRole.SPECIALIST)
      ? SpaBookingOrigin.SPECIALIST_ASSIGNED
      : SpaBookingOrigin.ADMIN_ASSIGNED;
    // SpaBooking.membershipServiceName = 1C pack line («Массаж классический общий»),
    // not the VIP product title from paymentBasis.
    const membershipServiceName = membershipQuota
      ? (service.membershipQuotaName ?? (onex.title.trim() || null))
      : null;
    // VIP included → no catalog/list price. Paid packs keep unit from 1C.
    const priceMinor = membershipIncluded
      ? null
      : resolvePackageUnitPriceMinor({
          unitPriceMinor: primary?.unitPriceMinor,
          packageAmountMinor: primary?.packageAmountMinor,
          packageQty: primary?.packageQty,
          paymentBasis: primary?.paymentBasis,
          sessionTitle: onex.title,
        }) ??
        (membershipQuota ? null : service.priceMinor) ??
        null;

    // A 1C visit that arrives after the journal card: attach it instead of
    // creating a twin in the earliest free slot.
    const attachCandidates = (
      await this.prisma.spaBooking.findMany({
        where: {
          clubId,
          specialistId: specialist.id,
          startAt: { gte: dayStart, lte: dayEnd },
          crmDocRef: null,
          status: {
            notIn: [SpaBookingStatus.CANCELLED, SpaBookingStatus.FAILED],
          },
          ...SPA_BOOKING_EXCLUDE_TIME_BLOCK,
        },
        include: { client: true, service: true },
        orderBy: { startAt: 'asc' },
      })
    ).filter((b) => {
      if (clientId && b.clientId) {
        if (b.clientId !== clientId) return false;
      } else {
        const ext = b.clientExternalId?.trim() || b.client?.externalId?.trim();
        const sameCard = clientExternalId && ext && idsMatch(ext, clientExternalId);
        const label = b.client
          ? `${b.client.lastName ?? ''} ${b.client.firstName ?? ''}`.trim()
          : b.guestName?.trim() || '';
        if (!sameCard && !namesMatch(label, primary?.clientName)) return false;
      }
      if (b.serviceId === service.id) return true;
      return (
        serviceNamesMatchForSaleLink(b.service?.name, onex.title) ||
        serviceNamesMatch(b.service?.name, onex.title)
      );
    });

    // Picked by the operator from the MULTIPLE_JOURNAL_CANDIDATES list.
    const pickedBookingId = opts?.bookingId?.trim();
    let picked = pickedBookingId
      ? attachCandidates.find((b) => b.id === pickedBookingId) ?? null
      : null;
    if (pickedBookingId && !picked) {
      // Operator may also point at an unlinked card of that specialist/day
      // that our auto-match rejected (other client spelling / service).
      picked = await this.prisma.spaBooking.findFirst({
        where: {
          clubId,
          id: pickedBookingId,
          specialistId: specialist.id,
          startAt: { gte: dayStart, lte: dayEnd },
          crmDocRef: null,
          status: {
            notIn: [SpaBookingStatus.CANCELLED, SpaBookingStatus.FAILED],
          },
        },
        include: { client: true, service: true },
      });
      if (!picked) {
        throw new BadRequestException(
          'Выбранная запись журнала не найдена или уже связана с 1С',
        );
      }
    }

    if (!picked && attachCandidates.length > 1) {
      throw new BadRequestException({
        statusCode: 400,
        message: `На ${dayRu} у специалиста несколько подходящих записей — выберите, к какой привязать визит 1С`,
        code: 'MULTIPLE_JOURNAL_CANDIDATES',
        day,
        candidates: attachCandidates.map((b) => ({
          bookingId: b.id,
          startAt: b.startAt.toISOString(),
          endAt: b.endAt.toISOString(),
          serviceName: b.service?.name ?? '',
          clientName: b.client
            ? `${b.client.lastName ?? ''} ${b.client.firstName ?? ''}`.trim()
            : b.guestName ?? '',
        })),
      });
    }

    const existing = picked ?? attachCandidates[0] ?? null;
    if (existing) {
      // Journal time / service / status stay as the specialist planned them.
      await this.prisma.spaBooking.update({
        where: { id: existing.id },
        data: {
          crmDocRef: onex.externalId,
          oneCLinkStatus: SpaOneCLinkStatus.LINKED,
          ...(membershipServiceName && !existing.membershipServiceName
            ? { membershipServiceName }
            : {}),
          ...(priceMinor != null && existing.priceMinor == null
            ? { priceMinor }
            : {}),
          ...(completed && !existing.consumedInCrmAt
            ? { consumedInCrmAt: onex.startAt }
            : {}),
        },
      });
      await this.prisma.onexClassSession.update({
        where: { id: onex.id },
        data: { fitgoBookingRef: existing.id },
      });
      return this.detail(clubId, onexSessionKey(onex.externalId));
    }

    const publishedBlocks =
      await this.prisma.specialistAvailabilityBlock.findMany({
        where: {
          specialistId: specialist.id,
          status: AvailabilityBlockStatus.PUBLISHED,
          startAt: { lt: dayEnd },
          endAt: { gt: dayStart },
        },
        select: { startAt: true, endAt: true },
        orderBy: { startAt: 'asc' },
      });
    const dayBookings = await this.prisma.spaBooking.findMany({
      where: {
        specialistId: specialist.id,
        status: {
          notIn: [SpaBookingStatus.CANCELLED, SpaBookingStatus.FAILED],
        },
        startAt: { lt: dayEnd },
        endAt: { gt: dayStart },
      },
      select: { id: true, startAt: true, endAt: true },
    });

    const slotPick = pickEarliestCleanSpaJournalSlot({
      workBands: publishedBlocks.map((b) => ({
        startMs: b.startAt.getTime(),
        endMs: b.endAt.getTime(),
      })),
      bookings: dayBookings.map((b) => ({
        id: b.id,
        startMs: b.startAt.getTime(),
        endMs: b.endAt.getTime(),
      })),
      durationMin,
    });

    if (slotPick.kind === 'no_shift') {
      throw new ConflictException({
        statusCode: 409,
        message: `На ${dayRu} у специалиста нет рабочей смены. Укажите часы в журнале и нажмите «В журнал» снова.`,
        code: 'NO_SHIFT',
        day,
        specialistId: specialist.id,
        durationMin,
      });
    }
    if (slotPick.kind === 'no_free_slot') {
      throw new ConflictException({
        statusCode: 409,
        message: `Свободного окна на ${durationMin} мин в этот день нет. Сдвиньте другие записи, чтобы эта влезла, и нажмите «В журнал» снова.`,
        code: 'NO_FREE_SLOT',
        day,
        specialistId: specialist.id,
        durationMin,
      });
    }

    const startAt = slotPick.startAt;
    const endAt = slotPick.endAt;

    // Race: another adopt may have taken the window since we read bookings.
    const overlap = await this.prisma.spaBooking.findFirst({
      where: {
        specialistId: specialist.id,
        status: { notIn: [SpaBookingStatus.CANCELLED, SpaBookingStatus.FAILED] },
        startAt: { lt: endAt },
        endAt: { gt: startAt },
      },
      select: { id: true, startAt: true },
    });
    if (overlap) {
      throw new ConflictException({
        statusCode: 409,
        message:
          'Это окно только что заняли. Нажмите «В журнал» ещё раз.',
        code: 'SLOT_TAKEN',
        day,
        specialistId: specialist.id,
        durationMin,
      });
    }

    const booking = await this.prisma.spaBooking.create({
      data: {
        clubId,
        specialistId: specialist.id,
        clientId,
        guestName,
        guestPhone,
        clientExternalId,
        oneCLinkStatus: SpaOneCLinkStatus.LINKED,
        serviceId: service.id,
        startAt,
        endAt,
        status: completed
          ? SpaBookingStatus.COMPLETED
          : SpaBookingStatus.CONFIRMED,
        origin,
        paymentType,
        priceMinor,
        membershipServiceName,
        crmDocRef: onex.externalId,
        consumedInCrmAt: completed ? onex.startAt : null,
        bookedByUserId: user.sub,
        paymentStatus:
          payment === 'DEBT'
            ? ServicePaymentStatus.DEBT
            : payment === 'PAID' || payment === 'QUOTA' || payment === 'PARTNER'
              ? ServicePaymentStatus.PAID
              : ServicePaymentStatus.N_A,
        usageStatus: completed
          ? ServiceUsageStatus.CONSUMED
          : ServiceUsageStatus.BOOKED,
        presenceStatus: completed
          ? ServicePresenceStatus.VERIFIED_1C
          : ServicePresenceStatus.PENDING,
        performanceStatus: completed
          ? ServicePerformanceStatus.CONFIRMED_BY_PERFORMER
          : ServicePerformanceStatus.PENDING,
        eligibleForMotivation: completed,
        specialistCompletedAt: completed ? onex.startAt : null,
        paidAt:
          payment === 'PAID' || payment === 'QUOTA' || payment === 'PARTNER'
            ? onex.startAt
            : null,
      },
    });

    await this.prisma.onexClassSession.update({
      where: { id: onex.id },
      data: { fitgoBookingRef: booking.id },
    });

    const detail = await this.detail(clubId, onexSessionKey(onex.externalId));
    return {
      ...detail,
      adoptedJournalSlot: {
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        day,
        specialistId: specialist.id,
        durationMin,
      },
    };
  }

  /** Adopt all unambiguous missing-journal SPA rows for the given keys. */
  async bulkAdoptSpaToJournal(
    user: JwtPayload,
    sessionKeys: string[],
    opts?: { ownOnly?: boolean },
  ): Promise<{
    added: number;
    skipped: Array<{ sessionKey: string; reason: string }>;
  }> {
    const keys = [...new Set(sessionKeys.map((k) => k.trim()).filter(Boolean))];
    if (!keys.length) {
      throw new BadRequestException('Не выбраны занятия');
    }
    let added = 0;
    const skipped: Array<{ sessionKey: string; reason: string }> = [];
    for (const sessionKey of keys) {
      try {
        await this.adoptSpaToJournal(user, sessionKey, {
          ownOnly: opts?.ownOnly,
        });
        added += 1;
      } catch (e) {
        let reason = 'Не удалось добавить';
        if (e instanceof BadRequestException || e instanceof ConflictException) {
          const res = e.getResponse();
          if (
            typeof res === 'object' &&
            res &&
            (res as { code?: string }).code === 'MULTIPLE_JOURNAL_CANDIDATES'
          ) {
            skipped.push({ sessionKey, reason: 'нужно выбрать запись' });
            continue;
          }
          reason =
            typeof res === 'string'
              ? res
              : typeof res === 'object' &&
                  res &&
                  'message' in res
                ? Array.isArray((res as { message: unknown }).message)
                  ? String(
                      ((res as { message: string[] }).message)[0] ?? reason,
                    )
                  : String((res as { message: string }).message)
                : e.message;
        } else if (e instanceof Error) {
          reason = e.message;
        }
        skipped.push({ sessionKey, reason });
      }
    }
    return { added, skipped };
  }

  /**
   * Resolve SPA specialist for «В журнал».
   * 1C often has the employee before staff.spa sync — create a login-disabled
   * stub so the journal row can be saved (no re-post to 1C).
   */
  private async resolveSpaSpecialist(
    clubId: string,
    employeeExternalId: string | null | undefined,
    employeeName: string | null | undefined,
  ): Promise<{ id: string } | null> {
    const ext = employeeExternalId?.trim();
    const name = employeeName?.trim();

    const ensureSpecialistRole = async (userId: string) => {
      await this.prisma.userRole.upsert({
        where: {
          userId_role: { userId, role: Role.SPECIALIST },
        },
        create: { userId, role: Role.SPECIALIST },
        update: {},
      });
    };

    if (ext) {
      const byExt = await this.prisma.user.findFirst({
        where: {
          clubId,
          OR: [
            { externalId: ext },
            { employeeCode: ext },
            { externalId: ext.replace(/^0+/, '') },
            { employeeCode: ext.replace(/^0+/, '') },
          ],
        },
        select: { id: true },
      });
      if (byExt) {
        await ensureSpecialistRole(byExt.id);
        return byExt;
      }
    }
    if (name) {
      const staff = await this.prisma.user.findMany({
        where: {
          clubId,
          archivedAt: null,
          OR: [
            {
              roles: {
                some: { role: { in: [Role.SPECIALIST, Role.TRAINER] } },
              },
            },
            ...(ext ? [{ externalId: ext }] : []),
          ],
        },
        select: { id: true, firstName: true, lastName: true },
      });
      const hit = staff.find((u) =>
        namesMatch(`${u.lastName} ${u.firstName}`.trim(), name),
      );
      if (hit) {
        await ensureSpecialistRole(hit.id);
        return { id: hit.id };
      }
    }

    // Stub from 1C visit — specialist missing from staff.spa sync.
    if (!ext || !name) return null;
    const parts = name.split(/\s+/).filter(Boolean);
    const lastName = parts[0] || 'Специалист';
    const firstName = parts.slice(1).join(' ') || '1С';
    try {
      const email = await allocateStaffLogin(this.prisma, lastName);
      const passwordHash = await bcrypt.hash(
        randomBytes(18).toString('hex'),
        10,
      );
      const created = await this.prisma.user.create({
        data: {
          clubId,
          email,
          password: passwordHash,
          firstName,
          lastName,
          externalId: ext,
          loginEnabled: false,
          roles: { create: [{ role: Role.SPECIALIST }] },
        },
        select: { id: true },
      });
      return created;
    } catch {
      // Race: another request created the same externalId — re-read.
      const again = await this.prisma.user.findFirst({
        where: { clubId, externalId: ext },
        select: { id: true },
      });
      if (again) {
        await ensureSpecialistRole(again.id);
        return again;
      }
      return null;
    }
  }

  private async ensureSpecialistServiceLink(
    specialistId: string,
    serviceId: string,
  ): Promise<void> {
    await this.prisma.specialistService.upsert({
      where: {
        specialistId_serviceId: { specialistId, serviceId },
      },
      create: { specialistId, serviceId },
      update: {},
    });
  }

  /**
   * Resolve catalog service for «В журнал».
   * Membership add-ons without «N мин» (VIP massage / bodycomp) go through
   * SpaQuotaRule → linked retail SKUs by visit duration.
   * Timed titles match the paid catalog directly.
   */
  private async resolveSpaServiceForAdopt(
    clubId: string,
    title: string,
    serviceExternalId: string | null | undefined,
    serviceId: string | undefined,
    specialistId: string,
    preferredDurationMin?: number | null,
  ): Promise<{
    id: string;
    durationMin: number;
    bufferMin: number;
    priceMinor: number | null;
    membershipQuotaName?: string;
  }> {
    const pick = async (
      s: {
        id: string;
        durationMin: number;
        bufferMin: number;
        priceMinor: number | null;
      },
      membershipQuotaName?: string,
    ) => {
      await this.ensureSpecialistServiceLink(specialistId, s.id);
      return membershipQuotaName
        ? { ...s, membershipQuotaName }
        : s;
    };

    const disambiguate = async <
      T extends {
        id: string;
        durationMin: number;
        bufferMin: number;
        priceMinor: number | null;
      },
    >(
      matches: T[],
    ): Promise<T> => {
      if (matches.length === 1) return matches[0]!;
      const best = pickBestServiceByDuration(
        matches,
        preferredDurationMin ?? null,
      );
      if (best) return best;
      throw new BadRequestException(
        `Несколько услуг подходят под «${title}» — выберите вручную`,
      );
    };

    if (serviceId?.trim()) {
      const s = await this.prisma.spaService.findFirst({
        where: { id: serviceId.trim(), clubId, active: true },
        select: {
          id: true,
          durationMin: true,
          bufferMin: true,
          priceMinor: true,
        },
      });
      if (!s) throw new BadRequestException('Услуга не найдена');
      return pick(
        s,
        isMembershipIncludedSpaTitle(title) ? title.trim() : undefined,
      );
    }
    const ext = serviceExternalId?.trim();
    if (ext) {
      const byExt = await this.prisma.spaService.findFirst({
        where: { clubId, externalId: ext, active: true },
        select: {
          id: true,
          durationMin: true,
          bufferMin: true,
          priceMinor: true,
        },
      });
      if (byExt) {
        return pick(
          byExt,
          isMembershipIncludedSpaTitle(title) ? title.trim() : undefined,
        );
      }
    }

    // Membership pack line («Массаж классический общий») → SpaQuotaRule SKUs.
    const quotaRules = await this.prisma.spaQuotaRule.findMany({
      where: { clubId },
      include: {
        services: {
          include: {
            service: {
              select: {
                id: true,
                name: true,
                durationMin: true,
                bufferMin: true,
                priceMinor: true,
                active: true,
              },
            },
          },
        },
      },
    });
    const quotaHit = quotaRules.find(
      (r) =>
        normalizeLabel(r.membershipServiceName) === normalizeLabel(title) ||
        serviceNamesMatch(r.membershipServiceName, title),
    );
    if (quotaHit) {
      const quotaServices = quotaHit.services
        .map((l) => l.service)
        .filter((s) => s.active);
      if (quotaServices.length >= 1) {
        return pick(
          await disambiguate(quotaServices),
          quotaHit.membershipServiceName,
        );
      }
    }

    const catalog = await this.prisma.spaService.findMany({
      where: { clubId, active: true },
      select: {
        id: true,
        name: true,
        durationMin: true,
        bufferMin: true,
        priceMinor: true,
      },
    });
    const linkedIds = new Set(
      (
        await this.prisma.specialistService.findMany({
          where: { specialistId },
          select: { serviceId: true },
        })
      ).map((r) => r.serviceId),
    );

    // Fuzzy name match against retail catalog. Membership pack lines
    // («Массаж классический общий») already tried SpaQuotaRule above; if the
    // club has no rule yet, still map via serviceNamesMatch + duration
    // (60 мин визита → «Классический спа-массаж 50 мин»), not exact title.
    const nameMatches = (s: { name: string }) =>
      serviceNamesMatch(title, s.name);

    const linkedMatches = catalog.filter(
      (s) => linkedIds.has(s.id) && nameMatches(s),
    );
    if (linkedMatches.length >= 1) {
      return pick(
        await disambiguate(linkedMatches),
        isMembershipIncludedSpaTitle(title) ? title.trim() : undefined,
      );
    }
    const catalogMatches = catalog.filter((s) => nameMatches(s));
    if (catalogMatches.length === 0) {
      throw new BadRequestException(
        isMembershipIncludedSpaTitle(title)
          ? `Нет услуги каталога для «${title}» — выберите вручную или настройте квоту SPA`
          : `Не найдена услуга каталога для «${title}» — выберите вручную`,
      );
    }
    return pick(
      await disambiguate(catalogMatches),
      isMembershipIncludedSpaTitle(title) ? title.trim() : undefined,
    );
  }

  private matchSpaInMemory(
    bookings: Array<{
      id: string;
      clientId?: string | null;
      startAt: Date;
      crmDocRef: string | null;
      clientExternalId?: string | null;
      specialist: { externalId: string | null };
      client: { externalId: string | null } | null;
    }>,
    session: {
      externalId: string;
      number: string | null;
      startAt: Date;
      employeeExternalId: string | null;
      fitgoBookingRef?: string | null;
    },
    clientExternalId: string | undefined,
  ) {
    if (session.fitgoBookingRef?.trim()) {
      const byFitgo = bookings.find(
        (b) => b.id === session.fitgoBookingRef!.trim(),
      );
      if (byFitgo) return byFitgo;
    }
    const byRef = bookings.find(
      (b) =>
        b.crmDocRef &&
        (b.crmDocRef === session.externalId ||
          b.crmDocRef === session.number),
    );
    if (byRef) return byRef;
    const windowMs = 3 * 60 * 1000;
    return bookings.find((b) => {
      const dt = Math.abs(b.startAt.getTime() - session.startAt.getTime());
      if (dt > windowMs) return false;
      if (
        session.employeeExternalId &&
        b.specialist.externalId &&
        b.specialist.externalId !== session.employeeExternalId
      ) {
        return false;
      }
      const bookingClientId = b.client?.externalId ?? b.clientExternalId;
      if (
        clientExternalId &&
        bookingClientId &&
        bookingClientId !== clientExternalId
      ) {
        return false;
      }
      return true;
    });
  }

  private onexKindMatchesControl(
    o: { kind: OnexClassKind; title?: string | null },
    kind: 'PT' | 'SPA',
  ): boolean {
    if (o.kind === kind) return true;
    // Massage / SPA often stored as PT in 1C until re-sync.
    if (
      kind === 'SPA' &&
      o.kind === OnexClassKind.PT &&
      isSpaLikeSessionTitle(o.title)
    ) {
      return true;
    }
    return false;
  }

  private onexExistsInMemory(
    onex: Array<{
      kind: OnexClassKind;
      title?: string | null;
      externalId: string;
      number: string | null;
      startAt: Date;
      employeeExternalId: string | null;
      fitgoBookingRef?: string | null;
      members: Array<{ externalId: string }>;
    }>,
    kind: 'PT' | 'SPA',
    startAt: Date,
    employeeExternalId: string | null | undefined,
    clientExternalId: string | null | undefined,
    crmDocRef: string | null | undefined,
    fitgoBookingId?: string | null,
  ): boolean {
    if (fitgoBookingId?.trim()) {
      const id = fitgoBookingId.trim();
      if (
        onex.some(
          (o) =>
            this.onexKindMatchesControl(o, kind) && o.fitgoBookingRef === id,
        )
      ) {
        return true;
      }
    }
    if (crmDocRef?.trim()) {
      const ref = crmDocRef.trim();
      if (
        onex.some(
          (o) =>
            this.onexKindMatchesControl(o, kind) &&
            (o.externalId === ref || o.number === ref),
        )
      ) {
        return true;
      }
    }
    const windowMs = 3 * 60 * 1000;
    return onex.some((o) => {
      if (!this.onexKindMatchesControl(o, kind)) return false;
      if (Math.abs(o.startAt.getTime() - startAt.getTime()) > windowMs) {
        return false;
      }
      if (
        employeeExternalId &&
        o.employeeExternalId &&
        o.employeeExternalId !== employeeExternalId
      ) {
        return false;
      }
      if (
        clientExternalId &&
        !o.members.some((m) => m.externalId === clientExternalId)
      ) {
        return false;
      }
      return true;
    });
  }

  private async findMatchingFitgoBooking(
    clubId: string,
    kind: 'PT' | 'SPA',
    session: {
      externalId: string;
      number: string | null;
      startAt: Date;
      employeeExternalId: string | null;
      title: string;
      fitgoBookingRef?: string | null;
    },
    clientExternalId: string | undefined,
    clientName?: string | null,
  ) {
    const windowMs = 3 * 60 * 1000;
    const from = new Date(session.startAt.getTime() - windowMs);
    const to = new Date(session.startAt.getTime() + windowMs);

    if (kind === 'PT') {
      if (session.number || session.externalId) {
        const byRef = await this.prisma.personalTrainingBooking.findFirst({
          where: {
            trainer: { clubId },
            OR: [
              { crmDocRef: session.externalId },
              ...(session.number ? [{ crmDocRef: session.number }] : []),
            ],
          },
        });
        if (byRef) return byRef;
      }
      return this.prisma.personalTrainingBooking.findFirst({
        where: {
          trainer: {
            clubId,
            ...(session.employeeExternalId
              ? { externalId: session.employeeExternalId }
              : {}),
          },
          startAt: { gte: from, lte: to },
          status: { not: PersonalBookingStatus.CANCELLED },
          ...(clientExternalId
            ? { client: { externalId: clientExternalId } }
            : {}),
        },
      });
    }

    if (session.fitgoBookingRef?.trim()) {
      const byFitgo = await this.prisma.spaBooking.findFirst({
        where: {
          clubId,
          id: session.fitgoBookingRef.trim(),
          status: { not: SpaBookingStatus.CANCELLED },
        },
      });
      if (byFitgo) return byFitgo;
    }
    if (session.number || session.externalId) {
      const byRef = await this.prisma.spaBooking.findFirst({
        where: {
          clubId,
          OR: [
            { crmDocRef: session.externalId },
            ...(session.number ? [{ crmDocRef: session.number }] : []),
          ],
        },
      });
      if (byRef) return byRef;
    }
    const near = await this.prisma.spaBooking.findFirst({
      where: {
        clubId,
        startAt: { gte: from, lte: to },
        status: { not: SpaBookingStatus.CANCELLED },
        ...(clientExternalId
          ? {
              OR: [
                { client: { externalId: clientExternalId } },
                { clientExternalId },
              ],
            }
          : {}),
        ...(session.employeeExternalId
          ? {
              specialist: {
                clubId,
                externalId: session.employeeExternalId,
              },
            }
          : {}),
      },
    });
    if (near) return near;

    // Same calendar day (Minsk) when journal slot ≠ 1C write-off time.
    const day = minskDayKey(session.startAt);
    const dayStart = new Date(`${day}T00:00:00+03:00`);
    const dayEnd = new Date(`${day}T23:59:59.999+03:00`);
    const dayBookings = await this.prisma.spaBooking.findMany({
      where: {
        clubId,
        startAt: { gte: dayStart, lte: dayEnd },
        status: { not: SpaBookingStatus.CANCELLED },
        crmDocRef: null,
        ...SPA_BOOKING_EXCLUDE_TIME_BLOCK,
        ...(session.employeeExternalId
          ? {
              specialist: {
                clubId,
                OR: [
                  { externalId: session.employeeExternalId },
                  { employeeCode: session.employeeExternalId },
                ],
              },
            }
          : {}),
      },
      include: {
        client: { select: { externalId: true, firstName: true, lastName: true } },
        specialist: {
          select: {
            externalId: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
        service: { select: { name: true, externalId: true } },
      },
    });
    if (!dayBookings.length) return null;
    const onexCand: SpaOnexCandidate = {
      externalId: session.externalId,
      number: session.number,
      startAt: session.startAt,
      title: session.title,
      employeeExternalId: session.employeeExternalId,
      status: 'COMPLETED',
      fitgoBookingRef: session.fitgoBookingRef,
      members:
        clientExternalId || clientName?.trim()
          ? [
              {
                externalId: clientExternalId ?? '',
                clientName: clientName?.trim() || '',
              },
            ]
          : [],
    };
    const pairs = buildSpaDayMergePairs({
      bookings: dayBookings.map((b) => this.toSpaMatchInput(b)),
      onexSessions: [onexCand],
      alreadyMatchedBookingIds: new Set(),
      alreadyMatchedOnexIds: new Set(),
    });
    if (pairs.length !== 1) return null;
    return dayBookings.find((b) => b.id === pairs[0]!.bookingId) ?? null;
  }

  /**
   * Soft-match TrainerPtSale rows for a FitGO PT booking (admin hint).
   * Mirrors SPA `spaLinkHint` — never auto-writes from detail.
   */
  private async buildPtLinkHint(
    clubId: string,
    booking: {
      id: string;
      startAt: Date;
      isComplimentary: boolean;
      linkedDocExternalId: string | null;
      crmDocRef: string | null;
      docAutoLinkBlocked: boolean;
      clientIssue?: string | null;
      client: {
        externalId: string | null;
        firstName: string;
        lastName: string;
        phone?: string | null;
        phoneNormalized?: string | null;
      };
      trainer: {
        employeeCode: string | null;
        externalId: string | null;
        firstName: string;
        lastName: string;
      };
    },
  ): Promise<PtLinkHint | undefined> {
    if (booking.isComplimentary) return undefined;

    if (booking.docAutoLinkBlocked) {
      return {
        kind: 'BLOCKED',
        message: 'Нет основания в 1С (автопривязка отключена)',
        candidates: [],
      };
    }

    if (booking.linkedDocExternalId) {
      return {
        kind: 'LINKED',
        message: `Документ привязан: ${booking.crmDocRef || booking.linkedDocExternalId}`,
        candidates: [],
      };
    }

    const noPhone =
      booking.clientIssue === 'NO_PHONE' ||
      (!booking.client.phoneNormalized && !booking.client.phone);

    const from = new Date(booking.startAt);
    from.setUTCDate(from.getUTCDate() - PT_DOC_LOOKBACK_DAYS);
    const to = new Date(booking.startAt);
    to.setUTCDate(to.getUTCDate() + PT_DOC_LOOKAHEAD_DAYS);

    const [sales, taken] = await Promise.all([
      this.prisma.trainerPtSale.findMany({
        where: {
          clubId,
          isActive: true,
          occurredAt: { gte: from, lte: to },
        },
      }),
      this.prisma.personalTrainingBooking.findMany({
        where: { linkedDocExternalId: { not: null } },
        select: { linkedDocExternalId: true },
      }),
    ]);

    const candidates: PtSaleCandidate[] = sales.map((s) => ({
      externalId: s.externalId,
      occurredAt: s.occurredAt,
      clientName: s.clientName,
      employeeCode: s.employeeCode,
      employeeName: s.employeeName,
      docRef: s.docRef,
      paymentStatus: s.paymentStatus,
      amount: s.amount,
      serviceName: s.serviceName,
      saleDocumentId: s.saleDocumentId,
    }));

    const takenIds = expandTakenPtDocIds(
      taken
        .map((t) => t.linkedDocExternalId)
        .filter((id): id is string => Boolean(id)),
      candidates,
    );

    const matchInput = {
      id: booking.id,
      startAt: booking.startAt,
      clientExternalId: booking.client.externalId,
      clientName:
        `${booking.client.lastName} ${booking.client.firstName}`.trim(),
      trainerEmployeeCode: booking.trainer.employeeCode,
      trainerExternalId: booking.trainer.externalId,
      trainerName:
        `${booking.trainer.lastName} ${booking.trainer.firstName}`.trim(),
      linkedDocExternalId: booking.linkedDocExternalId,
      crmDocRef: booking.crmDocRef,
      isComplimentary: booking.isComplimentary,
    };

    const toUi = (sale: PtSaleCandidate) => {
      const id = canonicalPtDocId(sale)!;
      const amountMajor =
        sale.amount != null && Number.isFinite(Number(sale.amount))
          ? Number(sale.amount)
          : undefined;
      const pay =
        (sale.paymentStatus ?? '').toUpperCase() === 'DEBT'
          ? 'долг'
          : 'оплачено';
      const labelParts = [
        sale.serviceName?.trim() || 'ПТ',
        sale.clientName?.trim() || null,
        sale.docRef && sale.docRef !== id ? `док. ${sale.docRef}` : null,
        amountMajor != null ? `${amountMajor.toFixed(2)} BYN` : null,
        pay,
      ].filter(Boolean);
      return {
        externalId: id,
        label: labelParts.join(' · '),
        docRef: sale.docRef ?? undefined,
        occurredAt: sale.occurredAt.toISOString(),
        amountMajor,
        employeeName: sale.employeeName ?? undefined,
      };
    };

    // NO_PHONE: suggest by last name + same day only (never silent auto-link).
    if (noPhone) {
      const soft = filterPtSaleCandidatesByLastNameSameDay(
        matchInput,
        candidates,
        takenIds,
      );
      if (soft.length === 1) {
        return {
          kind: 'SUGGESTED',
          message:
            'Похожая продажа за этот день — подтвердите («Это она») или укажите телефон',
          candidates: [toUi(soft[0]!)],
        };
      }
      if (soft.length > 1) {
        const ranked = rankPtSaleCandidates(booking.startAt, soft);
        return {
          kind: 'AMBIGUOUS',
          message: 'Несколько похожих продаж — выберите или укажите телефон',
          candidates: ranked.map(toUi),
        };
      }
      return {
        kind: 'NONE',
        message: 'Добавьте телефон или привяжите документ вручную',
        candidates: [],
      };
    }

    const match = matchPtDocument(matchInput, candidates, takenIds);

    if (match.kind === 'auto') {
      return {
        kind: 'SUGGESTED',
        message: 'Найден один документ 1С — подтвердите привязку',
        candidates: [toUi(match.sale)],
      };
    }
    if (match.kind === 'ambiguous') {
      const ranked = rankPtSaleCandidates(booking.startAt, match.sales);
      return {
        kind: 'AMBIGUOUS',
        message: 'Несколько документов 1С — выберите основание',
        candidates: ranked.map(toUi),
      };
    }
    return {
      kind: 'NONE',
      message: 'Документ 1С не найден в окне ±7…+14 дней',
      candidates: [],
    };
  }

  /** Admin: link FitGO PT booking to a TrainerPtSale / doc external id. */
  async linkPtDocument(
    user: JwtPayload,
    bookingId: string,
    docExternalId: string,
  ) {
    const clubId = requireClubId(user);
    const booking = await this.prisma.personalTrainingBooking.findFirst({
      where: { id: bookingId, trainer: { clubId } },
      include: { client: true },
    });
    if (!booking) throw new NotFoundException('Запись ПТ не найдена');
    const rawId = docExternalId.trim();
    if (!rawId) throw new BadRequestException('Укажите документ');

    const sale =
      (await this.prisma.trainerPtSale.findFirst({
        where: { clubId, externalId: rawId, isActive: true },
      })) ??
      (await this.prisma.trainerPtSale.findFirst({
        where: { clubId, docRef: rawId, isActive: true },
      }));
    const docId = sale ? canonicalPtDocId(sale) ?? rawId : rawId;

    const aliasIds = sale
      ? [sale.externalId, sale.docRef].filter(
          (v): v is string => Boolean(v?.trim()),
        )
      : [docId];
    const taken = await this.prisma.personalTrainingBooking.findFirst({
      where: {
        linkedDocExternalId: { in: aliasIds },
        id: { not: bookingId },
      },
      select: { id: true },
    });
    if (taken) {
      throw new BadRequestException(
        'Этот документ уже привязан к другой записи ПТ',
      );
    }

    await this.prisma.personalTrainingBooking.update({
      where: { id: bookingId },
      data: {
        linkedDocExternalId: docId,
        crmDocRef: sale?.docRef ?? booking.crmDocRef ?? docId,
        docAutoLinkBlocked: false,
        paymentStatus:
          sale?.paymentStatus === 'DEBT'
            ? ServicePaymentStatus.DEBT
            : ServicePaymentStatus.PAID,
        ...(sale?.paymentStatus !== 'DEBT' ? { paidAt: new Date() } : {}),
      },
    });

    // «Это она»: pull phone / FIO from 1C via ClubRevenue.clientExternalId.
    const needsPhone =
      booking.clientIssue === 'NO_PHONE' ||
      (!booking.client.phoneNormalized && !booking.client.phone);
    if (needsPhone) {
      await this.attachClientFromLinkedPtSale({
        clubId,
        bookingId,
        trainerId: booking.trainerId,
        shadowClientId: booking.clientId,
        saleDocumentId: sale?.saleDocumentId ?? null,
        saleExternalId: sale?.externalId ?? docId,
        actor: user,
      });
    }

    await this.closePtSaleLinkAdminTasks(clubId, bookingId);
    return this.detail(clubId, fitgoSessionKey('PT', bookingId));
  }

  /**
   * After confirming a sale on a NO_PHONE booking: resolve client phone from
   * ClubRevenue → 1C card and merge into roster (same rules as phone attach).
   */
  private async attachClientFromLinkedPtSale(input: {
    clubId: string;
    bookingId: string;
    trainerId: string;
    shadowClientId: string;
    saleDocumentId: string | null;
    saleExternalId: string;
    actor: JwtPayload;
  }) {
    const revenue = await this.prisma.clubRevenueEntry.findFirst({
      where: {
        clubId: input.clubId,
        isActive: true,
        clientExternalId: { not: null },
        OR: [
          ...(input.saleDocumentId
            ? [{ documentId: input.saleDocumentId }]
            : []),
          { externalId: input.saleExternalId },
          { documentId: input.saleExternalId },
        ],
      },
      select: { clientExternalId: true, clientName: true },
      orderBy: { occurredAt: 'desc' },
    });
    const clientExt = revenue?.clientExternalId?.trim();
    if (!clientExt) return;

    const provider = this.fitness.getProvider();
    let phone: string | undefined;
    let firstName: string | undefined;
    let lastName: string | undefined;
    if (provider.getClientProfile) {
      const profile = await provider
        .getClientProfile(clientExt)
        .catch(() => null);
      phone = profile?.phone ?? undefined;
      firstName = profile?.firstName ?? undefined;
      lastName = profile?.lastName ?? undefined;
    }

    const shadow = await this.prisma.user.findUnique({
      where: { id: input.shadowClientId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        externalId: true,
        phoneNormalized: true,
      },
    });
    if (!shadow) return;

    // externalId only if this FitGO user would be its only owner. FIO if last name matches.
    const sameLast =
      !lastName?.trim() ||
      shadow.lastName.trim().toLowerCase().replace(/ё/g, 'е') ===
        lastName.trim().toLowerCase().replace(/ё/g, 'е');

    if (phone?.trim()) {
      if (isCompleteBelarusMobile(phone)) {
        const phoneNormalized = normalizePhone(phone);
        const existing = await this.prisma.user.findFirst({
          where: { phoneNormalized },
          select: { id: true, externalId: true },
        });
        if (existing && existing.id !== shadow.id) {
          await this.prisma.personalTrainingBooking.updateMany({
            where: {
              trainerId: input.trainerId,
              clientId: shadow.id,
            },
            data: { clientId: existing.id },
          });
          const ext = await this.externalIdIfFree(
            clientExt,
            existing.id,
            existing.externalId,
          );
          if (ext) {
            await this.prisma.user.update({
              where: { id: existing.id },
              data: { externalId: ext },
            });
          }
          const linked = Boolean(existing.externalId || ext);
          await this.prisma.personalTrainingBooking.updateMany({
            where: {
              trainerId: input.trainerId,
              clientId: existing.id,
              clientIssue: 'NO_PHONE' as never,
            },
            data: {
              clientIssue: (linked ? 'NONE' : 'CRM_UNMATCHED') as never,
              clientIssueEscalated: false,
            },
          });
          return;
        }
        const ext = await this.externalIdIfFree(
          clientExt,
          shadow.id,
          shadow.externalId,
        );
        await this.prisma.user.update({
          where: { id: shadow.id },
          data: {
            phone: phone.trim().startsWith('+')
              ? `+${phoneNormalized}`
              : phoneNormalized,
            phoneNormalized,
            ...(ext ? { externalId: ext } : {}),
            ...(sameLast && firstName ? { firstName: firstName.trim() } : {}),
            ...(sameLast && lastName ? { lastName: lastName.trim() } : {}),
          },
        });
        const linked = Boolean(shadow.externalId || ext);
        await this.prisma.personalTrainingBooking.updateMany({
          where: {
            trainerId: input.trainerId,
            clientId: shadow.id,
            OR: [
              { clientIssue: 'NO_PHONE' as never },
              { id: input.bookingId },
            ],
          },
          data: {
            clientIssue: (linked ? 'NONE' : 'CRM_UNMATCHED') as never,
            clientIssueEscalated: false,
          },
        });
        return;
      }
    }

    // No phone from 1C — keep NO_PHONE. externalId only if nobody else has it.
    const ext = await this.externalIdIfFree(
      clientExt,
      shadow.id,
      shadow.externalId,
    );
    await this.prisma.user.update({
      where: { id: shadow.id },
      data: {
        ...(ext ? { externalId: ext } : {}),
        ...(sameLast && firstName ? { firstName: firstName.trim() } : {}),
        ...(sameLast && lastName ? { lastName: lastName.trim() } : {}),
      },
    });
  }

  /** Write externalId only when this FitGO user would be its only owner. */
  private async externalIdIfFree(
    externalId: string,
    userId: string,
    current: string | null,
  ): Promise<string | undefined> {
    if (current?.trim()) return undefined;
    if (await this.cards.canWriteExternalId(externalId, userId)) {
      return externalId;
    }
    return undefined;
  }

  /** Admin: phone on the booking-control card. PERSONAL stays with the trainer. */
  async setPtClientPhone(
    user: JwtPayload,
    bookingId: string,
    phone: string,
  ) {
    const clubId = requireClubId(user);
    const booking = await this.prisma.personalTrainingBooking.findFirst({
      where: { id: bookingId, trainer: { clubId } },
      include: { trainer: true },
    });
    if (!booking) throw new NotFoundException('Запись не найдена');
    const personal = isPersonalPtBooking(
      { ptFlow: booking.ptFlow },
      {
        trainerClub: booking.trainer.trainerClub,
        trainerStaff: booking.trainer.trainerStaff,
      },
    );
    if (personal) {
      throw new BadRequestException(
        'Личную запись тренера клуба админ не ведёт',
      );
    }
    await this.cards.attachPhone({
      actor: user,
      clubId,
      bookingId,
      trainerId: booking.trainerId,
      shadowClientId: booking.clientId,
      phone,
      requireOneC: false,
      isLateAdd: booking.isLateAdd,
    });
    return this.detail(clubId, fitgoSessionKey('PT', bookingId));
  }

  /**
   * Admin picked which existing FitGO card this booking belongs to.
   * Does not merge the two people who share the 1C id.
   */
  async choosePtClientCard(
    user: JwtPayload,
    bookingId: string,
    clientId: string,
  ) {
    const clubId = requireClubId(user);
    const targetId = clientId.trim();
    if (!targetId) throw new BadRequestException('Выберите карточку');
    const booking = await this.prisma.personalTrainingBooking.findFirst({
      where: { id: bookingId, trainer: { clubId } },
      include: { trainer: true, client: true },
    });
    if (!booking) throw new NotFoundException('Запись не найдена');
    const personal = isPersonalPtBooking(
      { ptFlow: booking.ptFlow },
      {
        trainerClub: booking.trainer.trainerClub,
        trainerStaff: booking.trainer.trainerStaff,
      },
    );
    if (personal) {
      throw new BadRequestException(
        'Личную запись тренера клуба админ не ведёт',
      );
    }
    const conflict = await this.cards.conflictForClient({
      clubId,
      client: {
        id: booking.client.id,
        firstName: booking.client.firstName,
        lastName: booking.client.lastName,
        phone: booking.client.phone,
        phoneNormalized: booking.client.phoneNormalized,
        externalId: booking.client.externalId,
      },
    });
    const pick = conflict?.cards.find((c) => c.userId === targetId);
    if (!pick || pick.current) {
      throw new BadRequestException(
        'Выберите другую карточку — текущие сами не склеиваются',
      );
    }
    await this.cards.moveBooking({
      bookingId,
      trainerId: booking.trainerId,
      toClientId: targetId,
    });
    return this.detail(clubId, fitgoSessionKey('PT', bookingId));
  }

  /** Admin: mark FitGO PT as having no 1C basis (blocks auto-link). */
  async markPtNoBasis(user: JwtPayload, bookingId: string) {
    const clubId = requireClubId(user);
    const booking = await this.prisma.personalTrainingBooking.findFirst({
      where: { id: bookingId, trainer: { clubId } },
    });
    if (!booking) throw new NotFoundException('Запись ПТ не найдена');
    const client = await this.prisma.user.findUnique({
      where: { id: booking.clientId },
      select: { phoneNormalized: true, phone: true },
    });
    const restoreNoPhone =
      !client?.phoneNormalized && !client?.phone;
    await this.prisma.personalTrainingBooking.update({
      where: { id: bookingId },
      data: {
        docAutoLinkBlocked: true,
        linkedDocExternalId: null,
        ...(restoreNoPhone
          ? { clientIssue: 'NO_PHONE' as never, trustBand: 'AMBER' as never }
          : {}),
      },
    });
    await this.closePtSaleLinkAdminTasks(clubId, bookingId);
    return this.detail(clubId, fitgoSessionKey('PT', bookingId));
  }

  private async closePtSaleLinkAdminTasks(clubId: string, bookingId: string) {
    await this.prisma.adminTask.updateMany({
      where: {
        clubId,
        source: 'TRAINING_SALE_NO_PERFORMER',
        dedupeKey: `pt-sale-link:${bookingId}`,
        status: { notIn: ['DONE', 'CANCELLED'] },
      },
      data: {
        status: 'DONE',
        completedAt: new Date(),
        nextActionAt: null,
      },
    });
  }
}
