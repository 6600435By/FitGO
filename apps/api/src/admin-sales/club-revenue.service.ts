import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  ClubRevenueBasisProductDto,
  ClubRevenueDetailResponse,
  ClubRevenueLineDto,
  ClubRevenueManualEntryDto,
  ClubRevenueManualKind,
  ClubRevenueOperationType,
  ClubRevenuePaymentMethod,
  ClubRevenueReportResponse,
  ClubRevenueSummary,
} from '@fitgo/shared-types';
import { Role } from '@prisma/client';
import { ManagerOriginTasksService } from '../admin-tasks/manager-origin-tasks.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { requireClubId } from '../auth/require-club-id';
import { loadPayrollSegmentSets } from './admin-sales-segments';
import {
  isCollectibleClientDebt,
  isStaffDebtorName,
} from './club-revenue-debt';
import {
  enrichGenericPaymentProducts,
  isGenericPaymentProduct,
  loadBasisProductsBySaleDoc,
  pickBasisLinesForRevenueRow,
  saleDocIdsForRevenueRow,
  shouldReplaceProductWithBasis,
  summarizeBasisProducts,
} from './payment-basis-products';
import { classifyAnalyticsSegment } from '../analytics/analytics-money';
import { PrismaService } from '../prisma/prisma.service';

function toMinor(major: number): number {
  return Math.round(major * 100);
}

/** Calendar day YYYY-MM-DD in Europe/Minsk for cash-revenue bucketing. */
function minskDayKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Minsk',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * Same date field as the cashRevenueMinor query window:
 * payment/refund/sale → paidAt; personal_* → occurredAt.
 */
function revenueDayKey(r: Row): string | null {
  if (
    r.operationType === 'personal_deposit' ||
    r.operationType === 'personal_credit' ||
    r.operationType === 'personal_burn'
  ) {
    return minskDayKey(r.occurredAt);
  }
  if (r.paidAt) return minskDayKey(r.paidAt);
  return minskDayKey(r.occurredAt);
}

type Row = {
  id: string;
  externalId: string;
  documentId: string | null;
  operationType: string;
  occurredAt: Date;
  paidAt: Date | null;
  saleAmount: number;
  paidAmount: number;
  refundAmount: number;
  amount: number;
  cash: number;
  card: number;
  cashless: number;
  personalAccount: number;
  paymentMethod: string | null;
  saleType: string | null;
  productName: string | null;
  productExternalId?: string | null;
  clientName: string | null;
  clientExternalId: string | null;
  employeeName: string | null;
  employeeExternalId: string | null;
  performerName?: string | null;
  performerExternalId?: string | null;
  countsTowardIncome: boolean;
  countsTowardMotivation: boolean;
};

const STATUS_LABELS: Record<string, string> = {
  payment: 'Оплата',
  unpaid: 'Не оплачена (долг)',
  debt_writeoff: 'Списание задолженности',
  refund: 'Возврат',
  sale: 'Продажа',
  personal_deposit: 'Взнос на ЛС (от клиента)',
  personal_credit: 'Взнос на ЛС по абонементу',
  personal_burn: 'Сгорание ЛС',
};

/** Sentinel for system / 1C-automated ops (ЗакрытиеДня burns, etc.). */
export const SYSTEM_EMPLOYEE_ID = '__1c__';
export const SYSTEM_EMPLOYEE_NAME = '1С';

const saleDocIdsForRow = saleDocIdsForRevenueRow;

/**
 * «Документ.ЗакрытиеДня» пишет сгорание/списание ЛС в 23:59 как оплату с ЛС
 * в старой выгрузке — переводим в personal_burn.
 */
function isDayClosePersonalWriteOff(r: {
  operationType: string;
  occurredAt: Date;
  personalAccount: number;
  cash: number;
  card: number;
  cashless: number;
}): boolean {
  if (r.operationType !== 'payment') return false;
  if (!(r.personalAccount > 0 && r.cash === 0 && r.card === 0 && r.cashless === 0)) {
    return false;
  }
  const at = r.occurredAt;
  return (
    (at.getUTCHours() === 23 && at.getUTCMinutes() === 59) ||
    (at.getHours() === 23 && at.getMinutes() === 59)
  );
}

/**
 * Align cached rows with 1C:
 * - deposit without cash/card/cashless → membership credit;
 * - ЗакрытиеДня (23:59 PA-only) → personal_burn;
 * - debt «безнал» remapped to PA → restore cashless (119 in 1C «Продажи»).
 */
function normalizeReceiptRow(r: Row): Row | null {
  if (isDayClosePersonalWriteOff(r)) {
    const amt = r.personalAccount || r.amount || r.paidAmount;
    return {
      ...r,
      operationType: 'personal_burn',
      amount: -Math.abs(amt),
      personalAccount: -Math.abs(amt),
      paidAmount: 0,
      saleAmount: 0,
      countsTowardIncome: false,
      countsTowardMotivation: false,
      paymentMethod: 'personalAccount',
      productName: r.productName?.includes('Сгоран')
        ? r.productName
        : 'Сгорание лицевого счета',
    };
  }
  if (
    r.operationType === 'personal_deposit' &&
    r.cash === 0 &&
    r.card === 0 &&
    r.cashless === 0
  ) {
    return {
      ...r,
      operationType: 'personal_credit',
      personalAccount: r.amount || r.paidAmount || r.saleAmount,
      paidAmount: 0,
      countsTowardIncome: false,
      countsTowardMotivation: false,
      paymentMethod: 'personalAccount',
    };
  }
  // Published/sync remap put долг+безнал into personalAccount — 1C «Продажи» keeps it as Безналичные.
  if (
    r.operationType === 'payment' &&
    r.personalAccount > 0 &&
    r.cash === 0 &&
    r.card === 0 &&
    r.cashless === 0 &&
    r.externalId.includes(':Долг:')
  ) {
    return {
      ...r,
      cashless: r.personalAccount,
      personalAccount: 0,
      paymentMethod: 'cashless',
    };
  }
  return r;
}

/**
 * Club revenue period rules (match 1C «оплата с учётом возврата»):
 * - Приход / ЗП-мотивация: только оплаты (и взносы) с датой оплаты в периоде;
 *   продажа могла быть раньше.
 * - Продано: сумма продаж с датой продажи в периоде.
 * - Долг: неоплаченные продажи с датой продажи ≤ конец периода (долг переносится).
 */
@Injectable()
export class ClubRevenueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly managerTasks: ManagerOriginTasksService,
  ) {}

  async report(
    clubId: string,
    params: {
      from: string;
      to: string;
      operationType?: string;
      paymentMethod?: string;
      employeeExternalId?: string;
      /** 1C Исполнитель (тренер), not sale author. */
      performerExternalId?: string;
      q?: string;
      /** Exact 1C nomenclature UUID (from Нестыковки deep-link). */
      productExternalId?: string;
      /** When true with q — match productName equals (not client/employee contains). */
      productExact?: boolean;
      segment?: string;
      debtor?: string;
      /** Cap table rows (UI default 2000). Pass a higher value for Excel. */
      lineLimit?: number;
    },
  ): Promise<ClubRevenueReportResponse> {
    const from = new Date(`${params.from}T00:00:00.000Z`);
    const to = new Date(`${params.to}T23:59:59.999Z`);

    // Cheap DB enrich only (SaleTransaction). Never hit 1C on report/search.
    // Skip when the user is filtering — first unfiltered load already rewrote names.
    const qTrimEarly = params.q?.trim() || '';
    if (!qTrimEarly) {
      await this.enrichGenericPaymentsInRange(clubId, from, to);
    }

    const baseWhere: Record<string, unknown> = {
      clubId,
      isActive: true,
    };

    const productId = params.productExternalId?.trim() || '';
    const qTrim = params.q?.trim() || '';
    const productExact = Boolean(params.productExact) && Boolean(qTrim);

    // «Оплата от клиента» / «Продажа N» are cash placeholders, not SKUs.
    // After enrich, a Нестыковки deep-link on that name must not list leftovers.
    const placeholderExact =
      productExact && !productId && isGenericPaymentProduct(qTrim);

    const productFilter = placeholderExact
      ? { id: { equals: '__not_a_sku__' } }
      :
      productId && productExact
        ? {
            OR: [
              { productExternalId: productId },
              {
                productName: {
                  equals: qTrim,
                  mode: 'insensitive' as const,
                },
              },
            ],
          }
        : productId
          ? { productExternalId: productId }
          : productExact
            ? {
                productName: {
                  equals: qTrim,
                  mode: 'insensitive' as const,
                },
              }
            : null;

    const searchFilter =
      !productFilter && qTrim
        ? isGenericPaymentProduct(qTrim)
          ? { id: { equals: '__not_a_sku__' } }
          : {
              OR: [
                { clientName: { contains: qTrim, mode: 'insensitive' } },
                { productName: { contains: qTrim, mode: 'insensitive' } },
                {
                  employeeName: {
                    contains: qTrim,
                    mode: 'insensitive',
                  },
                },
              ],
            }
        : null;

    // Summary covers the full period by default; segment recalculates cards.
    // operationType / paymentMethod / employee / q still filter only the table.
    const summaryReceiptWhere = {
      ...baseWhere,
      OR: [
        {
          operationType: { in: ['payment', 'refund'] },
          paidAt: { gte: from, lte: to },
        },
        {
          operationType: {
            in: ['personal_deposit', 'personal_credit', 'personal_burn'],
          },
          occurredAt: { gte: from, lte: to },
        },
        {
          operationType: 'sale',
          paidAt: { gte: from, lte: to },
          paidAmount: { gt: 0 },
        },
      ],
    };

    const summaryDebtWhere: Record<string, unknown> = {
      ...baseWhere,
      operationType: 'unpaid',
      occurredAt: { lte: to },
    };

    // Line filters (chips / clickable card metrics). Employee / payment-part /
    // segment / debtor applied after enrichment so mixed payments match analytics.
    const lineFilters: Record<string, unknown> = { ...baseWhere };
    if (productFilter) {
      Object.assign(lineFilters, productFilter);
    } else if (searchFilter) {
      lineFilters.AND = [searchFilter];
    }
    const payPart =
      params.paymentMethod && params.paymentMethod !== 'all'
        ? params.paymentMethod
        : null;

    const op = params.operationType && params.operationType !== 'all'
      ? params.operationType
      : null;

    const lineReceiptWhere = {
      ...lineFilters,
      OR: [
        {
          operationType: { in: ['payment', 'refund'] },
          paidAt: { gte: from, lte: to },
        },
        {
          operationType: {
            in: ['personal_deposit', 'personal_credit', 'personal_burn'],
          },
          occurredAt: { gte: from, lte: to },
        },
        {
          operationType: 'sale',
          paidAt: { gte: from, lte: to },
          paidAmount: { gt: 0 },
        },
        // Free AllSports биоимпеданс (0 BYN) — show in «Продажи», not in revenue.
        {
          operationType: 'sale',
          occurredAt: { gte: from, lte: to },
          saleAmount: { lte: 0.009 },
          paidAmount: { lte: 0.009 },
          OR: [
            {
              productName: {
                contains: 'биоимпеданс',
                mode: 'insensitive' as const,
              },
            },
            {
              productName: {
                contains: 'bioimped',
                mode: 'insensitive' as const,
              },
            },
            { countsTowardMotivation: true },
          ],
        },
      ],
    };

    const lineDebtWhere: Record<string, unknown> = {
      ...lineFilters,
      operationType: 'unpaid',
      occurredAt: { lte: to },
    };

    const [
      summaryReceipts,
      lineReceipts,
      openDebt,
      lineOpenDebt,
      club,
      syncState,
      saleStaff,
      manuals,
      formedSales,
    ] = await Promise.all([
      this.prisma.clubRevenueEntry.findMany({
        where: summaryReceiptWhere,
        orderBy: [{ paidAt: 'desc' }, { occurredAt: 'desc' }],
      }),
      this.prisma.clubRevenueEntry.findMany({
        where: lineReceiptWhere,
        orderBy: [{ paidAt: 'desc' }, { occurredAt: 'desc' }],
      }),
      this.prisma.clubRevenueEntry.findMany({
        where: summaryDebtWhere,
        orderBy: [{ occurredAt: 'desc' }],
      }),
      this.prisma.clubRevenueEntry.findMany({
        where: lineDebtWhere,
        orderBy: [{ occurredAt: 'desc' }],
      }),
      this.prisma.club.findUnique({
        where: { id: clubId },
        select: { currency: true },
      }),
      this.prisma.salesSyncState.findUnique({
        where: {
          clubId_resourceKey: { clubId, resourceKey: 'club_revenue' },
        },
      }),
      this.prisma.saleTransaction.findMany({
        where: {
          clubId,
          isActive: true,
          // Payments in period may settle older sales — look back ~4 months.
          soldAt: {
            gte: new Date(from.getTime() - 120 * 24 * 60 * 60 * 1000),
            lte: to,
          },
          employeeExternalId: { not: null },
          NOT: { employeeExternalId: '' },
        },
        select: {
          externalSaleId: true,
          employeeExternalId: true,
          employeeName: true,
          soldAt: true,
        },
      }),
      this.prisma.clubRevenueManualEntry.findMany({
        where: { clubId, entryDate: { gte: from, lte: to } },
        orderBy: { entryDate: 'desc' },
      }),
      this.prisma.saleTransaction.aggregate({
        where: {
          clubId,
          isActive: true,
          paidAt: { not: null },
          soldAt: { gte: from, lte: to },
        },
        _sum: { amount: true },
      }),
    ]);

    const staffBySaleDoc = buildStaffBySaleDoc(saleStaff);

    const normalizedSummary = (summaryReceipts as Row[])
      .map(normalizeReceiptRow)
      .filter((r): r is Row => r != null)
      .map((r) => attachEmployee(r, staffBySaleDoc));

    const normalizedLines = (lineReceipts as Row[])
      .map(normalizeReceiptRow)
      .filter((r): r is Row => r != null)
      .map((r) => attachEmployee(r, staffBySaleDoc));

    const enrichedOpenDebt = (openDebt as Row[])
      .filter((r) => isCollectibleClientDebt(r))
      .map((r) => attachEmployee(r, staffBySaleDoc));
    const enrichedLineDebt = (lineOpenDebt as Row[])
      .filter((r) => isCollectibleClientDebt(r))
      .map((r) => attachEmployee(r, staffBySaleDoc));

    const manualDtos: ClubRevenueManualEntryDto[] = manuals.map((m) => ({
      id: m.id,
      kind: m.kind as ClubRevenueManualKind,
      amountMinor: m.amountMinor,
      entryDate: m.entryDate.toISOString().slice(0, 10),
      note: m.note,
      createdAt: m.createdAt.toISOString(),
    }));

    const segment = params.segment?.trim().toLowerCase();
    const segmentActive =
      !!segment && segment !== 'all' && segment !== 'corporate';
    const payrollSegs = segmentActive
      ? await loadPayrollSegmentSets(this.config)
      : null;

    const rowMatchesSegment = (r: Row): boolean => {
      if (!segmentActive || !segment) return true;
      const classified = classifyAnalyticsSegment(
        r.saleType ?? undefined,
        r.productName,
        r.productExternalId,
        payrollSegs,
      );
      if (segment === 'other') {
        return classified === 'other' || classified === 'unclassified';
      }
      return classified === segment;
    };

    // Segment recalculates cards; manuals (корпо/прочие) are not product segments.
    const summary = this.buildSummary({
      receipts: segmentActive
        ? normalizedSummary.filter(rowMatchesSegment)
        : normalizedSummary,
      soldInPeriod: [],
      openDebt: segmentActive
        ? enrichedOpenDebt.filter(rowMatchesSegment)
        : enrichedOpenDebt,
      // Unsegmented SaleTransaction total would skew the card — fall back to paid.
      formedSalesMinor: segmentActive
        ? 0
        : toMinor(formedSales._sum.amount ?? 0),
      manuals: segmentActive ? [] : manualDtos,
    });

    // Lines for UI: by filter chip / clickable card metric
    let lineRows: Row[];
    if (op === 'unpaid') {
      lineRows = enrichedLineDebt;
    } else if (
      op === 'payment' ||
      op === 'refund' ||
      op === 'personal_deposit' ||
      op === 'personal_credit' ||
      op === 'personal_burn'
    ) {
      lineRows = normalizedLines.filter((r) => {
        if (r.operationType !== op) return false;
        if (op === 'refund' && params.paymentMethod === 'cash') {
          return r.cash > 0;
        }
        if (op === 'refund' && params.paymentMethod === 'card') {
          return r.card > 0;
        }
        return true;
      });
    } else {
      const byId = new Map<string, Row>();
      for (const r of [...normalizedLines, ...enrichedLineDebt]) {
        byId.set(r.id, r);
      }
      lineRows = [...byId.values()].sort((a, b) => {
        const ta = (a.paidAt ?? a.occurredAt).getTime();
        const tb = (b.paidAt ?? b.occurredAt).getTime();
        return tb - ta;
      });
    }

    const empFilter = params.employeeExternalId?.trim() || '';
    if (empFilter === SYSTEM_EMPLOYEE_ID) {
      lineRows = lineRows.filter((r) => !r.employeeExternalId);
    } else if (empFilter) {
      lineRows = lineRows.filter((r) => r.employeeExternalId === empFilter);
    }
    const perfFilter = params.performerExternalId?.trim() || '';
    if (perfFilter) {
      lineRows = lineRows.filter(
        (r) => (r.performerExternalId ?? '').trim() === perfFilter,
      );
    }

    if (payPart === 'cash') {
      lineRows = lineRows.filter((r) => r.cash > 0);
    } else if (payPart === 'card') {
      lineRows = lineRows.filter((r) => r.card > 0);
    } else if (payPart === 'cashless') {
      lineRows = lineRows.filter((r) => r.cashless > 0);
    } else if (payPart === 'personalAccount') {
      lineRows = lineRows.filter((r) => r.personalAccount > 0);
    } else if (payPart === 'mixed') {
      lineRows = lineRows.filter((r) => {
        const n =
          (r.cash > 0 ? 1 : 0) +
          (r.card > 0 ? 1 : 0) +
          (r.cashless > 0 ? 1 : 0) +
          (r.personalAccount > 0 ? 1 : 0);
        return n > 1;
      });
    }

    const debtor = params.debtor?.trim().toLowerCase();
    if (debtor === 'staff') {
      lineRows = lineRows.filter((r) => isStaffDebtorName(r.clientName));
    } else if (debtor === 'client') {
      lineRows = lineRows.filter((r) => !isStaffDebtorName(r.clientName));
    }

    // Segment filter aligned with analytics bars: same classifier; for money
    // (non-unpaid) keep only ops that feed aggregateAnalyticsMoney.
    if (segmentActive) {
      if (op !== 'unpaid') {
        lineRows = lineRows.filter((r) => {
          if (r.operationType === 'refund') return false;
          if (
            r.operationType === 'personal_credit' ||
            r.operationType === 'personal_burn'
          ) {
            return false;
          }
          if (
            r.operationType === 'payment' ||
            r.operationType === 'personal_deposit'
          ) {
            return true;
          }
          if (r.operationType === 'sale' && (Number(r.paidAmount) || 0) > 0) {
            return true;
          }
          return false;
        });
      }
      lineRows = lineRows.filter(rowMatchesSegment);
    }

    const lineAmountMinor = (r: Row): number => {
      if (op === 'unpaid') {
        return toMinor(Number(r.saleAmount || r.amount) || 0);
      }
      if (payPart === 'cash') return toMinor(r.cash);
      if (payPart === 'card') return toMinor(r.card);
      if (payPart === 'cashless') return toMinor(r.cashless);
      if (payPart === 'personalAccount') return toMinor(r.personalAccount);
      return toMinor(r.cash) + toMinor(r.card) + toMinor(r.cashless) + toMinor(r.personalAccount);
    };

    const filteredLinesTotalMinor = lineRows.reduce(
      (s, r) => s + lineAmountMinor(r),
      0,
    );

    const lineLimit =
      params.lineLimit != null && params.lineLimit > 0
        ? params.lineLimit
        : 2000;
    const truncated = lineRows.length > lineLimit;
    const lines = lineRows.slice(0, lineLimit).map((r) => {
      const line = this.toLine(r, from, to);
      if (payPart === 'cash') {
        line.amountMinor = toMinor(r.cash);
        line.paidAmountMinor = toMinor(r.cash);
      } else if (payPart === 'card') {
        line.amountMinor = toMinor(r.card);
        line.paidAmountMinor = toMinor(r.card);
      } else if (payPart === 'cashless') {
        line.amountMinor = toMinor(r.cashless);
        line.paidAmountMinor = toMinor(r.cashless);
      } else if (payPart === 'personalAccount') {
        line.amountMinor = toMinor(r.personalAccount);
        line.paidAmountMinor = toMinor(r.personalAccount);
      } else if (segmentActive && op !== 'unpaid') {
        line.amountMinor = lineAmountMinor(r);
      }
      return line;
    });

    const employeeMap = new Map<string, string>();
    const performerMap = new Map<string, string>();
    for (const r of [...normalizedLines, ...enrichedLineDebt]) {
      const id = r.employeeExternalId?.trim();
      if (id) {
        const name = r.employeeName?.trim() || id;
        if (!employeeMap.has(id)) employeeMap.set(id, name);
      }
      const pid = r.performerExternalId?.trim();
      if (pid) {
        const pname = r.performerName?.trim() || pid;
        if (!performerMap.has(pid)) performerMap.set(pid, pname);
      }
    }
    for (const s of saleStaff) {
      const id = s.employeeExternalId?.trim();
      if (!id || s.soldAt < from || s.soldAt > to) continue;
      const name = s.employeeName?.trim() || id;
      if (!employeeMap.has(id)) employeeMap.set(id, name);
    }
    const hasSystemOps = [...normalizedLines, ...enrichedLineDebt].some(
      (r) => !r.employeeExternalId,
    );
    const employeeOpts = [...employeeMap.entries()]
      .map(([employeeExternalId, employeeName]) => ({
        employeeExternalId,
        employeeName,
      }))
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'ru'));
    if (hasSystemOps) {
      employeeOpts.unshift({
        employeeExternalId: SYSTEM_EMPLOYEE_ID,
        employeeName: SYSTEM_EMPLOYEE_NAME,
      });
    }
    const performerOpts = [...performerMap.entries()]
      .map(([performerExternalId, performerName]) => ({
        performerExternalId,
        performerName,
      }))
      .sort((a, b) => a.performerName.localeCompare(b.performerName, 'ru'));

    let hint =
      lines.length === 0
        ? 'Нет данных за период. Нажмите «Обновить из 1С».'
        : 'Итоги в карточках — за весь выбранный период (или сегмент). Клик по цифре фильтрует только таблицу.';
    if (segmentActive) {
      const major = (filteredLinesTotalMinor / 100).toLocaleString('ru-RU', {
        maximumFractionDigits: 2,
      });
      hint = `Сегмент: сумма строк ${major} BYN (${lineRows.length} шт.)${
        truncated ? `, в таблице первые ${lineLimit}` : ''
      }. Карточки сверху пересчитаны по сегменту.`;
    }

    return {
      from: params.from,
      to: params.to,
      summary,
      lines,
      employees: employeeOpts,
      performers: performerOpts,
      // Корпо/прочие не относятся к товарным сегментам — скрываем при фильтре.
      manualEntries: segmentActive ? [] : manualDtos,
      currency: club?.currency ?? 'BYN',
      hint,
      filteredLinesTotalMinor: segmentActive
        ? filteredLinesTotalMinor
        : undefined,
      filteredLinesCount: segmentActive ? lineRows.length : undefined,
      lastSyncedAt: syncState?.lastSuccessAt?.toISOString() ?? null,
    };
  }

  async addManual(
    clubId: string,
    createdById: string,
    input: {
      kind: ClubRevenueManualKind;
      amountMajor: number;
      entryDate: string;
      note?: string;
    },
  ): Promise<ClubRevenueManualEntryDto> {
    if (input.kind !== 'corpo' && input.kind !== 'other') {
      throw new BadRequestException('kind must be corpo|other');
    }
    const amountMinor = Math.round(Number(input.amountMajor) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor === 0) {
      throw new BadRequestException('amount required');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.entryDate)) {
      throw new BadRequestException('entryDate YYYY-MM-DD required');
    }
    const row = await this.prisma.clubRevenueManualEntry.create({
      data: {
        clubId,
        kind: input.kind,
        amountMinor,
        entryDate: new Date(`${input.entryDate}T00:00:00.000Z`),
        note: input.note?.trim() || null,
        createdById,
      },
    });
    return {
      id: row.id,
      kind: row.kind as ClubRevenueManualKind,
      amountMinor: row.amountMinor,
      entryDate: row.entryDate.toISOString().slice(0, 10),
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async deleteManual(clubId: string, id: string): Promise<void> {
    const row = await this.prisma.clubRevenueManualEntry.findFirst({
      where: { id, clubId },
    });
    if (!row) throw new NotFoundException('Manual entry not found');
    await this.prisma.clubRevenueManualEntry.delete({ where: { id } });
  }

  async detail(
    clubId: string,
    id: string,
  ): Promise<ClubRevenueDetailResponse> {
    const raw = (id ?? '').trim();
    if (!raw) throw new NotFoundException('Sale not found');

    // Payroll «Продажа» may pass Integration `uuid#line`, cash externalId, cuid,
    // or bare document UUID (docRef) — resolve all of those.
    const hashPrefix = raw.includes('#')
      ? raw.slice(0, raw.indexOf('#')).trim()
      : '';
    const looksUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        raw,
      ) ||
      (hashPrefix.length > 0 &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          hashPrefix,
        ));

    let row = await this.prisma.clubRevenueEntry.findFirst({
      where: {
        clubId,
        isActive: true,
        OR: [
          { id: raw },
          { externalId: raw },
          ...(hashPrefix && hashPrefix !== raw
            ? [{ externalId: hashPrefix }, { documentId: hashPrefix }]
            : []),
          ...(looksUuid
            ? [
                { documentId: raw },
                ...(hashPrefix ? [{ documentId: hashPrefix }] : []),
              ]
            : []),
        ],
      },
      orderBy: { occurredAt: 'asc' },
    });
    if (!row) throw new NotFoundException('Sale not found');

    if (
      row.operationType === 'payment' ||
      row.operationType === 'refund' ||
      row.operationType === 'unpaid'
    ) {
      await enrichGenericPaymentProducts(this.prisma, clubId, [row]);
      row =
        (await this.prisma.clubRevenueEntry.findFirst({
          where: { id: row.id, clubId, isActive: true },
        })) ?? row;
    }

    const related = row.documentId
      ? await this.prisma.clubRevenueEntry.findMany({
          where: {
            clubId,
            isActive: true,
            documentId: row.documentId,
            id: { not: row.id },
          },
          orderBy: { occurredAt: 'asc' },
          take: 50,
        })
      : [];

    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { currency: true },
    });

    const saleDocs = [
      ...saleDocIdsForRow(row as Row),
      ...related.flatMap((r) => saleDocIdsForRow(r as Row)),
    ];
    const uniqueDocs = [...new Set(saleDocs)];
    const basisByDoc = await loadBasisProductsBySaleDoc(
      this.prisma,
      clubId,
      uniqueDocs,
    );
    const basisLines = pickBasisLinesForRevenueRow(
      row as Row,
      basisByDoc,
    );
    const basisProducts: ClubRevenueBasisProductDto[] = basisLines.map((l) => ({
      productName: l.productName,
      productExternalId: l.productExternalId,
      amountMinor: toMinor(l.amount),
      saleType: l.saleType,
    }));

    const sales =
      uniqueDocs.length > 0
        ? await this.prisma.saleTransaction.findMany({
            where: {
              clubId,
              isActive: true,
              OR: uniqueDocs.map((doc) => ({
                externalSaleId: { startsWith: `${doc}:` },
              })),
            },
            select: {
              externalSaleId: true,
              employeeExternalId: true,
              employeeName: true,
            },
          })
        : [];
    const staffBySaleDoc = buildStaffBySaleDoc(sales);

    const from = new Date(0);
    const to = new Date();
    let main = attachEmployee(
      normalizeReceiptRow(row as Row) ?? (row as Row),
      staffBySaleDoc,
    );
    if (
      basisLines.length &&
      shouldReplaceProductWithBasis(main.productName, basisLines)
    ) {
      const summary = summarizeBasisProducts(basisLines);
      if (summary) {
        main = {
          ...main,
          productName: summary.productName,
          productExternalId: summary.productExternalId,
          saleType: summary.saleType ?? main.saleType,
        };
      }
    }
    return {
      line: this.toLine(main, from, to),
      related: related
        .map((r) => normalizeReceiptRow(r as Row) ?? (r as Row))
        .map((r) => attachEmployee(r, staffBySaleDoc))
        .map((r) => this.toLine(r, from, to)),
      basisProducts,
      currency: club?.currency ?? 'BYN',
    };
  }

  /** Manager / SA: assign a MANAGER task from a sale card (always a task). */
  async managerRework(
    actor: JwtPayload,
    entryId: string,
    body: {
      target: 'performer' | 'admin' | 'staff';
      assigneeId?: string;
      comment: string;
      dueAt?: string;
    },
  ) {
    this.managerTasks.assertManagerLike(actor);
    const clubId = requireClubId(actor);
    const comment = body.comment?.trim() ?? '';
    if (comment.length < 2) {
      throw new BadRequestException('Укажите комментарий для доработки');
    }

    const detail = await this.detail(clubId, entryId);
    const line = detail.line;

    let assigneeId = body.assigneeId?.trim() || '';
    if (!assigneeId && body.target === 'performer') {
      assigneeId =
        (
          await this.managerTasks.findUserByExternalId(
            clubId,
            line.performerExternalId,
          )
        )?.id ?? '';
    }
    if (!assigneeId && body.target === 'admin') {
      assigneeId =
        (
          await this.managerTasks.findUserByExternalId(
            clubId,
            line.employeeExternalId,
            [Role.ADMIN, Role.MANAGER],
          )
        )?.id ?? '';
    }
    if (!assigneeId) {
      throw new BadRequestException('Выберите сотрудника');
    }

    const amountMajor = (line.amountMinor / 100).toFixed(2);
    const when = new Date(line.occurredAt).toLocaleString('ru-RU', {
      timeZone: 'Europe/Minsk',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const task = await this.managerTasks.createAssignedTask({
      clubId,
      createdById: actor.sub,
      assigneeId,
      title: `Доработка продажи: ${line.productName ?? line.clientName ?? 'операция'}`,
      description: [
        line.clientName ? `Клиент: ${line.clientName}` : null,
        line.productName ? `Товар: ${line.productName}` : null,
        `Сумма: ${amountMajor} BYN`,
        `Когда: ${when}`,
        line.employeeName ? `Сотрудник: ${line.employeeName}` : null,
        line.performerName ? `Исполнитель: ${line.performerName}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      comment,
      dueAt: body.dueAt,
      meta: {
        origin: 'sale',
        clubRevenueEntryId: line.id,
        externalId: line.externalId,
        clientName: line.clientName,
        productName: line.productName,
        amountMinor: line.amountMinor,
        occurredAt: line.occurredAt,
      },
    });

    return { mode: 'task' as const, task, detail };
  }

  async listOpenReworkTasks(actor: JwtPayload, entryId: string) {
    this.managerTasks.assertManagerLike(actor);
    const clubId = requireClubId(actor);
    const detail = await this.detail(clubId, entryId);
    return this.managerTasks.findOpenBySaleEntry(clubId, detail.line.id);
  }

  async listReworkAssignees(actor: JwtPayload) {
    this.managerTasks.assertManagerLike(actor);
    return this.managerTasks.listStaffAssignees(requireClubId(actor));
  }

  private async enrichGenericPaymentsInRange(
    clubId: string,
    from: Date,
    to: Date,
  ): Promise<void> {
    // Payments/refunds in the window + open debt (unpaid may be older than `from`).
    // Enrich replaces «Оплата от клиента» / «Продажа N» via SaleTransaction.
    const placeholderProduct = {
      OR: [
        { productName: null },
        { productName: '' },
        {
          productName: {
            equals: 'Оплата от клиента',
            mode: 'insensitive' as const,
          },
        },
        {
          productName: { equals: 'Возврат', mode: 'insensitive' as const },
        },
        {
          productName: {
            startsWith: 'Продажа ',
            mode: 'insensitive' as const,
          },
        },
      ],
    };
    const page = 2000;
    let offset = 0;
    for (;;) {
      const candidates = await this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          AND: [
            {
              OR: [
                {
                  operationType: { in: ['payment', 'refund'] },
                  OR: [
                    { paidAt: { gte: from, lte: to } },
                    { occurredAt: { gte: from, lte: to } },
                  ],
                },
                {
                  operationType: 'unpaid',
                  occurredAt: { lte: to },
                },
              ],
            },
            placeholderProduct,
          ],
        },
        select: {
          id: true,
          externalId: true,
          documentId: true,
          productName: true,
          productExternalId: true,
          productCode: true,
          productGroupName: true,
          saleType: true,
        },
        orderBy: { id: 'asc' },
        skip: offset,
        take: page,
      });
      if (!candidates.length) break;
      await enrichGenericPaymentProducts(this.prisma, clubId, candidates);
      offset += candidates.length;
      if (candidates.length < page) break;
    }
  }


  /** Same «Выручка» total as the sales tab, without loading the line table. */
  async cashRevenueMinor(
    clubId: string,
    fromIso: string,
    toIso: string,
  ): Promise<number> {
    const win = await this.cashRevenueWindow(clubId, fromIso, toIso);
    return win.totalMinor;
  }

  /**
   * Cash revenue for a period + per-day map (Europe/Minsk).
   * Day totals sum to `totalMinor` (same formula as sales tab).
   */
  async cashRevenueWindow(
    clubId: string,
    fromIso: string,
    toIso: string,
  ): Promise<{
    totalMinor: number;
    payments: {
      cashMinor: number;
      cardMinor: number;
      corpoMinor: number;
      otherMinor: number;
      refundsMinor: number;
    };
    byDay: Map<string, number>;
  }> {
    // Europe/Minsk calendar day — same window as analytics moneyBlock.
    const from = new Date(`${fromIso}T00:00:00+03:00`);
    const to = new Date(`${toIso}T23:59:59.999+03:00`);
    const [receipts, manuals] = await Promise.all([
      this.prisma.clubRevenueEntry.findMany({
        where: {
          clubId,
          isActive: true,
          OR: [
            {
              operationType: { in: ['payment', 'refund'] },
              paidAt: { gte: from, lte: to },
            },
            {
              operationType: {
                in: ['personal_deposit', 'personal_credit', 'personal_burn'],
              },
              occurredAt: { gte: from, lte: to },
            },
            {
              operationType: 'sale',
              paidAt: { gte: from, lte: to },
              paidAmount: { gt: 0 },
            },
          ],
        },
      }),
      this.prisma.clubRevenueManualEntry.findMany({
        where: { clubId, entryDate: { gte: from, lte: to } },
      }),
    ]);
    const normalized = (receipts as Row[])
      .map(normalizeReceiptRow)
      .filter((r): r is Row => r != null);
    const manualDtos: ClubRevenueManualEntryDto[] = manuals.map((m) => ({
      id: m.id,
      kind: m.kind as ClubRevenueManualKind,
      amountMinor: m.amountMinor,
      entryDate: m.entryDate.toISOString().slice(0, 10),
      note: m.note,
      createdAt: m.createdAt.toISOString(),
    }));
    const summary = this.buildSummary({
      receipts: normalized,
      soldInPeriod: [],
      openDebt: [],
      formedSalesMinor: 0,
      manuals: manualDtos,
    });

    const byDay = new Map<string, number>();
    const addDay = (day: string, delta: number) => {
      if (!day || delta === 0) return;
      if (day < fromIso || day > toIso) return;
      byDay.set(day, (byDay.get(day) ?? 0) + delta);
    };

    for (const r of normalized) {
      const day = revenueDayKey(r);
      if (!day) continue;
      if (r.operationType === 'personal_deposit') {
        addDay(day, toMinor(r.cash) + toMinor(r.card));
      } else if (r.operationType === 'refund') {
        const amt = toMinor(r.refundAmount || Math.abs(r.amount));
        if (r.cash > 0 || r.card > 0) addDay(day, -amt);
      } else if (
        r.operationType === 'payment' ||
        (r.operationType === 'sale' && r.paidAmount > 0)
      ) {
        addDay(day, toMinor(r.cash) + toMinor(r.card));
      }
    }
    for (const m of manualDtos) {
      if (m.kind === 'corpo' || m.kind === 'other') {
        addDay(m.entryDate, m.amountMinor);
      }
    }

    return {
      totalMinor: summary.revenue.totalMinor,
      payments: {
        cashMinor: summary.revenue.cashMinor,
        cardMinor: summary.revenue.cardMinor,
        corpoMinor: summary.revenue.corpoMinor,
        otherMinor: summary.revenue.otherMinor,
        refundsMinor:
          summary.revenue.refundsCashMinor + summary.revenue.refundsCardMinor,
      },
      byDay,
    };
  }

  /**
   * Excel for the sales table with the same filters/period as the UI list.
   * Caps at 50k rows (UI list is 2k).
   */
  async exportXlsx(
    clubId: string,
    params: {
      from: string;
      to: string;
      operationType?: string;
      paymentMethod?: string;
      employeeExternalId?: string;
      performerExternalId?: string;
      q?: string;
      productExternalId?: string;
      productExact?: boolean;
      segment?: string;
      debtor?: string;
    },
  ): Promise<Buffer> {
    const report = await this.report(clubId, {
      ...params,
      lineLimit: 50_000,
    });
    const ExcelJS = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'FitGO';
    const ws = wb.addWorksheet('Продажи');
    const money = (minor: number) => Number((minor / 100).toFixed(2));
    const paymentRu = (m: string) => {
      switch (m) {
        case 'cash':
          return 'Наличные';
        case 'card':
          return 'Карта';
        case 'cashless':
          return 'Безнал';
        case 'personalAccount':
          return 'Лицевой счёт';
        case 'mixed':
          return 'Смешанная';
        case 'debt_writeoff':
          return 'Списание задолженности';
        default:
          return 'Не указан';
      }
    };
    const lineAmount = (line: ClubRevenueLineDto): number => {
      if (line.operationType === 'personal_burn') return line.amountMinor;
      if (line.operationType === 'refund') {
        return -Math.abs(line.refundAmountMinor || line.amountMinor);
      }
      if (line.operationType === 'unpaid') return line.saleAmountMinor;
      if (line.operationType === 'debt_writeoff') return line.saleAmountMinor;
      if (line.paidAmountMinor) return line.paidAmountMinor;
      return line.amountMinor;
    };
    const fmtDay = (iso: string | null) => {
      if (!iso) return '';
      return new Date(iso).toLocaleDateString('ru-RU', {
        timeZone: 'Europe/Minsk',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
    };

    ws.addRow(['Период', `${report.from} — ${report.to}`]);
    ws.addRow([
      'Выручка',
      money(report.summary.revenue.totalMinor),
      'Нал',
      money(report.summary.revenue.cashMinor),
      'Карта',
      money(report.summary.revenue.cardMinor),
    ]);
    ws.addRow([]);
    const headers = [
      'Дата продажи',
      'Дата оплаты',
      'Клиент',
      'Операция',
      'Товар',
      'Сотрудник',
      'Исполнитель',
      'Оплата',
      'Сумма',
      'Нал',
      'Карта',
      'Безнал',
      'ЛС',
    ];
    ws.addRow(headers);
    ws.views = [{ state: 'frozen', ySplit: 4 }];
    ws.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: 4, column: headers.length },
    };

    for (const line of report.lines) {
      const emp =
        line.employeeExternalId === SYSTEM_EMPLOYEE_ID ||
        line.employeeName === SYSTEM_EMPLOYEE_NAME
          ? SYSTEM_EMPLOYEE_NAME
          : line.employeeName?.trim() || SYSTEM_EMPLOYEE_NAME;
      ws.addRow([
        fmtDay(line.occurredAt),
        fmtDay(line.paidAt),
        line.clientName ?? '',
        line.statusLabel,
        line.productName ?? '',
        emp,
        line.performerName?.trim() || '',
        paymentRu(line.paymentMethod),
        money(lineAmount(line)),
        money(line.split.cashMinor),
        money(line.split.cardMinor),
        money(line.split.cashlessMinor),
        money(line.split.personalAccountMinor),
      ]);
    }

    ws.getColumn(9).numFmt = '#,##0.00';
    ws.getColumn(10).numFmt = '#,##0.00';
    ws.getColumn(11).numFmt = '#,##0.00';
    ws.getColumn(12).numFmt = '#,##0.00';
    ws.getColumn(13).numFmt = '#,##0.00';

    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  private buildSummary(input: {
    receipts: Row[];
    soldInPeriod: Row[];
    openDebt: Row[];
    formedSalesMinor: number;
    manuals: ClubRevenueManualEntryDto[];
  }): ClubRevenueSummary {
    let payCash = 0;
    let payCard = 0;
    let payCashless = 0;
    let payPa = 0;
    let depCash = 0;
    let depCard = 0;
    let depositsMinor = 0;
    let creditsMinor = 0;
    let burnsMinor = 0;
    let refundsCash = 0;
    let refundsCard = 0;
    let refundsOther = 0;

    for (const r of input.receipts) {
      if (r.operationType === 'personal_deposit') {
        depositsMinor += toMinor(r.paidAmount || r.amount);
        depCash += toMinor(r.cash);
        depCard += toMinor(r.card);
      } else if (r.operationType === 'personal_credit') {
        creditsMinor += toMinor(Math.abs(r.amount || r.saleAmount));
      } else if (r.operationType === 'personal_burn') {
        burnsMinor += toMinor(Math.abs(r.amount || r.personalAccount));
      } else if (r.operationType === 'refund') {
        const amt = toMinor(r.refundAmount || Math.abs(r.amount));
        if (r.cash > 0) refundsCash += amt;
        else if (r.card > 0) refundsCard += amt;
        else refundsOther += amt; // ignore in UI totals (e.g. −12 without type)
      } else if (
        r.operationType === 'payment' ||
        (r.operationType === 'sale' && r.paidAmount > 0)
      ) {
        payCash += toMinor(r.cash);
        payCard += toMinor(r.card);
        payCashless += toMinor(r.cashless);
        payPa += toMinor(r.personalAccount);
      }
    }

    let unpaidMinor = 0;
    for (const r of input.openDebt) {
      unpaidMinor += toMinor(r.saleAmount || r.amount);
    }

    const paidMinor = payCash + payCard + payCashless + payPa;
    const refundsMinor = refundsCash + refundsCard;

    let corpoMinor = 0;
    let otherMinor = 0;
    for (const m of input.manuals) {
      if (m.kind === 'corpo') corpoMinor += m.amountMinor;
      else if (m.kind === 'other') otherMinor += m.amountMinor;
    }

    // Выручка: живые деньги (оплаты продаж нал/карта + взносы на ЛС нал/карта + корпо/прочие) − возвраты
    const revenueCash = payCash + depCash;
    const revenueCard = payCard + depCard;
    const revenueTotal =
      revenueCash + revenueCard + corpoMinor + otherMinor - refundsCash - refundsCard;

    const formedMinor =
      input.formedSalesMinor > 0 ? input.formedSalesMinor : paidMinor;

    return {
      sales: {
        formedMinor,
        paidMinor,
        unpaidMinor,
        refundsMinor,
        cashlessMinor: payCashless,
        personalAccountPaidMinor: payPa,
      },
      revenue: {
        totalMinor: revenueTotal,
        cashMinor: revenueCash,
        cardMinor: revenueCard,
        corpoMinor,
        otherMinor,
        refundsCashMinor: refundsCash,
        refundsCardMinor: refundsCard,
      },
      personalAccount: {
        depositsMinor,
        creditsMinor,
        burnsMinor,
      },
      // legacy aliases for older UI
      incomeMinor: revenueTotal,
      paymentsMinor: paidMinor,
      depositsMinor,
      refundsMinor,
      personalCreditsMinor: creditsMinor,
      personalBurnsMinor: burnsMinor,
      soldMinor: formedMinor,
      unpaidMinor,
      byPaymentMethod: {
        cashMinor: revenueCash,
        cardMinor: revenueCard,
        cashlessMinor: payCashless,
        personalAccountMinor: payPa,
      },
    };
  }

  private toLine(
    row: Row,
    periodFrom: Date,
    _periodTo: Date,
  ): ClubRevenueLineDto {
    const priorDebt =
      row.operationType === 'unpaid' && row.occurredAt < periodFrom;
    let baseLabel = STATUS_LABELS[row.operationType] ?? row.operationType;
    if (row.operationType === 'refund') {
      if (row.cash > 0) baseLabel = 'Возврат (наличные)';
      else if (row.card > 0) baseLabel = 'Возврат (карта)';
    }
    if (
      row.operationType === 'sale' &&
      !(row.saleAmount > 0.009) &&
      !(row.paidAmount > 0.009) &&
      /биоимпеданс|bio.?imped/i.test(row.productName ?? '')
    ) {
      baseLabel = 'Бесплатная · AllSports';
    }
    return {
      id: row.id,
      externalId: row.externalId,
      documentId: row.documentId,
      operationType: row.operationType as ClubRevenueOperationType,
      occurredAt: row.occurredAt.toISOString(),
      paidAt: row.paidAt?.toISOString() ?? null,
      saleAmountMinor: toMinor(row.saleAmount),
      paidAmountMinor: toMinor(row.paidAmount),
      refundAmountMinor: toMinor(row.refundAmount),
      amountMinor: toMinor(row.amount),
      paymentMethod: (row.paymentMethod ??
        'unknown') as ClubRevenuePaymentMethod,
      split: {
        cashMinor: toMinor(row.cash),
        cardMinor: toMinor(row.card),
        cashlessMinor: toMinor(row.cashless),
        personalAccountMinor: toMinor(row.personalAccount),
      },
      saleType: row.saleType,
      productName: row.productName,
      clientName: row.clientName,
      clientExternalId: row.clientExternalId,
      employeeName: row.employeeName ?? SYSTEM_EMPLOYEE_NAME,
      employeeExternalId: row.employeeExternalId ?? SYSTEM_EMPLOYEE_ID,
      performerName: row.performerName?.trim() || null,
      performerExternalId: row.performerExternalId?.trim() || null,
      countsTowardIncome: row.countsTowardIncome,
      countsTowardMotivation: row.countsTowardMotivation,
      statusLabel: priorDebt ? `${baseLabel} · прошлый период` : baseLabel,
    };
  }
}

function buildStaffBySaleDoc(
  sales: {
    externalSaleId: string;
    employeeExternalId: string | null;
    employeeName: string | null;
    soldAt?: Date;
  }[],
): Map<string, { employeeExternalId: string; employeeName: string }> {
  const map = new Map<
    string,
    { employeeExternalId: string; employeeName: string }
  >();
  for (const s of sales) {
    const empId = s.employeeExternalId?.trim();
    if (!empId) continue;
    const saleDoc = s.externalSaleId.split(':')[0];
    if (!saleDoc || map.has(saleDoc)) continue;
    map.set(saleDoc, {
      employeeExternalId: empId,
      employeeName: s.employeeName?.trim() || empId,
    });
  }
  return map;
}

function sameStaffCode(a?: string | null, b?: string | null): boolean {
  const x = (a ?? '').trim().replace(/^0+/, '');
  const y = (b ?? '').trim().replace(/^0+/, '');
  return Boolean(x && y && x === y);
}

/** Fill sale author (admin) from SaleTransaction; trainer stays in performer*. */
function attachEmployee(
  row: Row,
  staffBySaleDoc: Map<
    string,
    { employeeExternalId: string; employeeName: string }
  >,
): Row {
  if (row.employeeExternalId?.trim()) return row;
  for (const saleDoc of saleDocIdsForRow(row)) {
    const hit = staffBySaleDoc.get(saleDoc);
    // SaleTransaction synced by an older Analytics build may hold the trainer.
    if (hit && !sameStaffCode(hit.employeeExternalId, row.performerExternalId)) {
      return {
        ...row,
        employeeExternalId: hit.employeeExternalId,
        employeeName: hit.employeeName,
      };
    }
  }
  return row;
}
