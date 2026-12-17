import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AnalyticsCompareMode,
  CreateFinanceCustomCategoryDto,
  CreateFinanceExpenseDto,
  FinanceAnalyticsReport,
  FinanceAnalyticsSettings,
  FinanceCustomCategoryDto,
  FinanceDirectionRow,
  FinanceExpenseAggRow,
  FinanceExpenseBucket,
  FinanceExpenseCode,
  FinanceExpenseEntryDto,
  FinanceFotSectionRow,
  FinanceFotTrackRow,
  UpdateFinanceAnalyticsSettingsDto,
  UpdateFinanceExpenseDto,
} from '@fitgo/shared-types';
import {
  FINANCE_EXPENSE_CODE_SET,
  FINANCE_TRACK_LABEL,
  UserRole,
  financeCategoryByCode,
} from '@fitgo/shared-types';
import { PayrollPayoutStatus, type Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/jwt.strategy';
import { requireClubId } from '../auth/require-club-id';
import { PrismaService } from '../prisma/prisma.service';
import { PayrollService } from '../payroll/payroll.service';
import {
  assertPeriod,
  metric,
  rangeBounds,
  resolveCompareRange,
} from './analytics-period';
import { ClubAnalyticsService } from './club-analytics.service';
import {
  aggregateExpenseRows,
  buildFinanceInsights,
  buildWaterfall,
  fotSharePct,
  mergeFinanceSettings,
  resolveExpenseMeta,
} from './finance-analytics.rules';

@Injectable()
export class FinanceAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly club: ClubAnalyticsService,
    private readonly payroll: PayrollService,
  ) {}

  async assertFinanceAccess(user: JwtPayload): Promise<void> {
    if (user.roles.includes(UserRole.SUPER_ADMIN)) return;
    if (!user.roles.includes(UserRole.MANAGER)) {
      throw new ForbiddenException('Нет доступа к финансовой аналитике');
    }
    const row = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: { financeAnalyticsEnabled: true },
    });
    if (!row?.financeAnalyticsEnabled) {
      throw new ForbiddenException('Финансовая аналитика не включена');
    }
  }

  async getSettings(user: JwtPayload): Promise<{
    settings: FinanceAnalyticsSettings;
    settingsAreDefault: boolean;
  }> {
    await this.assertFinanceAccess(user);
    const clubId = requireClubId(user);
    return this.loadSettings(clubId);
  }

  async putSettings(
    user: JwtPayload,
    body: UpdateFinanceAnalyticsSettingsDto,
  ): Promise<FinanceAnalyticsSettings> {
    if (!user.roles.includes(UserRole.SUPER_ADMIN)) {
      throw new ForbiddenException('Только супер-админ');
    }
    const clubId = requireClubId(user);
    const cur = await this.loadSettings(clubId);
    const next = mergeFinanceSettings({
      ...cur.settings,
      ...body,
    }).settings;
    await this.prisma.financeAnalyticsSettings.upsert({
      where: { clubId },
      create: {
        clubId,
        json: next as unknown as Prisma.InputJsonValue,
        updatedBy: user.sub,
      },
      update: {
        json: next as unknown as Prisma.InputJsonValue,
        updatedBy: user.sub,
      },
    });
    return next;
  }

  async getReport(
    user: JwtPayload,
    params: {
      from: string;
      to: string;
      compare?: AnalyticsCompareMode;
      cmpFrom?: string;
      cmpTo?: string;
      includePay?: boolean;
    },
  ): Promise<FinanceAnalyticsReport> {
    await this.assertFinanceAccess(user);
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
    const includePay = Boolean(params.includePay);
    const canSeePay =
      includePay &&
      (user.roles.includes(UserRole.SUPER_ADMIN) ||
        user.roles.includes(UserRole.MANAGER));

    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { currency: true },
    });
    const { settings, settingsAreDefault } = await this.loadSettings(clubId);

    const [
      moneyCur,
      moneyCmp,
      debtMinor,
      payrollCur,
      payrollCmp,
      paidCur,
      paidCmp,
      expenseRows,
      expenseRowsCmp,
      customCategories,
    ] = await Promise.all([
      this.club.moneyAgg(clubId, params.from, params.to),
      this.club.moneyAgg(clubId, compareFrom, compareTo),
      this.club.openDebtMinor(clubId),
      canSeePay
        ? this.payroll.getClubSummary(clubId, params.from, params.to)
        : Promise.resolve(null),
      canSeePay
        ? this.payroll.getClubSummary(clubId, compareFrom, compareTo)
        : Promise.resolve(null),
      canSeePay
        ? this.paidPayoutsMinor(clubId, params.from, params.to)
        : Promise.resolve(0),
      canSeePay
        ? this.paidPayoutsMinor(clubId, compareFrom, compareTo)
        : Promise.resolve(0),
      this.loadExpenseLines(clubId, params.from, params.to),
      this.loadExpenseLines(clubId, compareFrom, compareTo),
      this.listCustomCategories(clubId),
    ]);

    const cmpSeg = new Map(
      moneyCmp.bySegment.map((s) => [s.key, s.amountMinor]),
    );
    const bySegment = moneyCur.bySegment.map((s) => {
      const compareAmountMinor = cmpSeg.get(s.key) ?? 0;
      return {
        key: s.key,
        label: s.label,
        amountMinor: s.amountMinor,
        share: s.share,
        compareAmountMinor,
        deltaPct: metric(s.amountMinor, compareAmountMinor).deltaPct ?? null,
      };
    });

    const fotMinor = payrollCur?.grandTotalMinor ?? null;
    const fotCmp = payrollCmp?.grandTotalMinor ?? null;
    const share =
      fotMinor != null
        ? fotSharePct(fotMinor, moneyCur.revenueMinor)
        : null;
    const shareCmp =
      fotCmp != null ? fotSharePct(fotCmp, moneyCmp.revenueMinor) : null;

    const fotSections: FinanceFotSectionRow[] = canSeePay && payrollCur
      ? payrollCur.sections.map((s) => ({
          id: s.id,
          label: s.label,
          baseSalaryMinor: s.totals.baseSalaryMinor,
          motivationMinor: s.totals.motivationMinor,
          bonusMinor: s.totals.bonusMinor,
          fineMinor: s.totals.fineMinor,
          totalEarnedMinor: s.totals.totalEarnedMinor,
          shareOfFot:
            fotMinor && fotMinor > 0
              ? s.totals.totalEarnedMinor / fotMinor
              : 0,
        }))
      : [];

    const trackMap = new Map<string, number>();
    if (canSeePay && payrollCur) {
      for (const section of payrollCur.sections) {
        for (const row of section.rows) {
          const track = row.track;
          if (!track) continue;
          trackMap.set(
            track,
            (trackMap.get(track) ?? 0) + row.totalEarnedMinor,
          );
        }
      }
    }
    const fotTracks: FinanceFotTrackRow[] = [...trackMap.entries()]
      .map(([track, totalEarnedMinor]) => ({
        track: track as FinanceFotTrackRow['track'],
        label: FINANCE_TRACK_LABEL[track as FinanceFotTrackRow['track']] ?? track,
        totalEarnedMinor,
        shareOfFot:
          fotMinor && fotMinor > 0 ? totalEarnedMinor / fotMinor : 0,
      }))
      .sort((a, b) => b.totalEarnedMinor - a.totalEarnedMinor);

    const fotComposition =
      canSeePay && payrollCur
        ? {
            baseSalaryMinor: payrollCur.sections.reduce(
              (a, s) => a + s.totals.baseSalaryMinor,
              0,
            ),
            motivationMinor: payrollCur.sections.reduce(
              (a, s) => a + s.totals.motivationMinor,
              0,
            ),
            bonusMinor: payrollCur.sections.reduce(
              (a, s) => a + s.totals.bonusMinor,
              0,
            ),
            fineMinor: payrollCur.sections.reduce(
              (a, s) => a + s.totals.fineMinor,
              0,
            ),
          }
        : null;

    const cmpExpenseByKey = new Map<string, number>();
    for (const e of expenseRowsCmp) {
      cmpExpenseByKey.set(
        e.key,
        (cmpExpenseByKey.get(e.key) ?? 0) + e.amountMinor,
      );
    }
    const expensesClub = aggregateExpenseRows(
      expenseRows,
      cmpExpenseByKey,
      'club_cost',
    );
    const expensesBelow = aggregateExpenseRows(
      expenseRows,
      cmpExpenseByKey,
      'below_result',
    );

    const clubExpensesMinor = sumBucket(expensesClub);
    const reimbursableMinor = expensesClub
      .filter((r) => r.reimbursable)
      .reduce((a, r) => a + r.amountMinor, 0);
    const belowResultMinor = sumBucket(expensesBelow);

    const clubExpensesCmp = [...cmpExpenseByKey.entries()].reduce(
      (a, [key, v]) => {
        const meta = expenseKeyMeta(key, customCategories);
        return meta.bucket === 'club_cost' ? a + v : a;
      },
      0,
    );
    const belowCmp = [...cmpExpenseByKey.entries()].reduce((a, [key, v]) => {
      const meta = expenseKeyMeta(key, customCategories);
      return meta.bucket === 'below_result' ? a + v : a;
    }, 0);
    const reimbursableCmp = expenseRowsCmp
      .filter((e) => e.reimbursable && e.bucket === 'club_cost')
      .reduce((a, e) => a + e.amountMinor, 0);

    const waterfall = buildWaterfall({
      revenueMinor: moneyCur.revenueMinor,
      fotMinor: fotMinor ?? 0,
      clubExpensesMinor,
      reimbursableMinor,
      usnRatePct: settings.usnRatePct,
      belowResultMinor,
    });
    const compareWaterfall = buildWaterfall({
      revenueMinor: moneyCmp.revenueMinor,
      fotMinor: fotCmp ?? 0,
      clubExpensesMinor: clubExpensesCmp,
      reimbursableMinor: reimbursableCmp,
      usnRatePct: settings.usnRatePct,
      belowResultMinor: belowCmp,
    });

    const directions = this.buildDirections({
      bySegment: moneyCur.bySegment,
      payroll: payrollCur,
      canSeePay,
    });

    const afterFot = (fotMinor != null
      ? moneyCur.revenueMinor - fotMinor
      : null);
    const afterFotCmp =
      fotCmp != null ? moneyCmp.revenueMinor - fotCmp : null;

    const revenueMetric = metric(moneyCur.revenueMinor, moneyCmp.revenueMinor, {
      unit: 'money',
    });
    const insights = buildFinanceInsights({
      settings,
      settingsAreDefault,
      revenueMinor: moneyCur.revenueMinor,
      revenueDeltaPct: revenueMetric.deltaPct ?? null,
      fotMinor,
      fotSharePct: share,
      fotShareDeltaPct:
        share != null && shareCmp != null
          ? Math.round((share - shareCmp) * 10) / 10
          : null,
      fotPaidMinor: canSeePay ? paidCur : null,
      refundsMinor: moneyCur.refundsMinor,
      refundsDeltaPct: metric(moneyCur.refundsMinor, moneyCmp.refundsMinor)
        .deltaPct ?? null,
      debtMinor,
      debtDeltaPct: null,
      resultAfterFotMinor: afterFot,
      resultAfterFotDeltaPct:
        afterFot != null && afterFotCmp != null
          ? metric(afterFot, afterFotCmp).deltaPct ?? null
          : null,
      directions,
      segmentDeltas: bySegment.map((s) => ({
        label: s.label,
        deltaPct: s.deltaPct,
      })),
    });

    return {
      from: params.from,
      to: params.to,
      compareFrom,
      compareTo,
      compareMode,
      currency: club?.currency ?? 'BYN',
      settings,
      settingsAreDefault,
      includePay: canSeePay,
      revenue: revenueMetric,
      refunds: metric(moneyCur.refundsMinor, moneyCmp.refundsMinor, {
        unit: 'money',
      }),
      debtOutstanding: metric(debtMinor, null, {
        unit: 'money',
        skipCompare: true,
      }),
      byPayment: moneyCur.byPayment,
      bySegment,
      segmentGapMinor: moneyCur.segmentGapMinor,
      fot: canSeePay
        ? metric(fotMinor ?? 0, fotCmp, { unit: 'money' })
        : null,
      fotShareOfRevenuePct: canSeePay
        ? metric(share ?? 0, shareCmp, { unit: 'percent' })
        : null,
      fotPaidMinor: canSeePay
        ? metric(paidCur, paidCmp, { unit: 'money' })
        : null,
      fotSections,
      fotTracks,
      fotComposition,
      expensesClub,
      expensesBelow,
      expenseEntries: expenseRows.map((e) => e.dto),
      customCategories,
      directions,
      waterfall,
      compareWaterfall,
      insights,
    };
  }

  async listEntries(
    user: JwtPayload,
    from: string,
    to: string,
  ): Promise<FinanceExpenseEntryDto[]> {
    await this.assertFinanceAccess(user);
    const clubId = requireClubId(user);
    assertPeriod(from, to);
    const lines = await this.loadExpenseLines(clubId, from, to);
    return lines.map((l) => l.dto);
  }

  async createEntry(
    user: JwtPayload,
    body: CreateFinanceExpenseDto,
  ): Promise<FinanceExpenseEntryDto> {
    await this.assertFinanceAccess(user);
    const clubId = requireClubId(user);
    this.validateEntryBody(body);
    const { code, customCategoryId } = await this.resolveCategoryRef(
      clubId,
      body.code,
      body.customCategoryId,
    );
    const created = await this.prisma.financeExpenseEntry.create({
      data: {
        clubId,
        entryDate: new Date(`${body.entryDate}T00:00:00.000Z`),
        code,
        customCategoryId,
        amountMinor: Math.round(body.amountMinor),
        note: body.note?.trim() || null,
        isCash: Boolean(body.isCash),
        createdById: user.sub,
      },
      include: { customCategory: true },
    });
    return this.mapEntryDto(created);
  }

  async updateEntry(
    user: JwtPayload,
    id: string,
    body: UpdateFinanceExpenseDto,
  ): Promise<FinanceExpenseEntryDto> {
    await this.assertFinanceAccess(user);
    const clubId = requireClubId(user);
    const existing = await this.prisma.financeExpenseEntry.findFirst({
      where: { id, clubId },
    });
    if (!existing) throw new NotFoundException('Строка не найдена');

    let code = existing.code;
    let customCategoryId = existing.customCategoryId;
    if (body.code !== undefined || body.customCategoryId !== undefined) {
      const resolved = await this.resolveCategoryRef(
        clubId,
        body.code === undefined
          ? (existing.code as FinanceExpenseCode | null) ?? undefined
          : body.code ?? undefined,
        body.customCategoryId === undefined
          ? existing.customCategoryId ?? undefined
          : body.customCategoryId ?? undefined,
      );
      code = resolved.code;
      customCategoryId = resolved.customCategoryId;
    }
    if (body.entryDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.entryDate)) {
        throw new BadRequestException('entryDate YYYY-MM-DD');
      }
    }
    if (body.amountMinor != null && body.amountMinor < 0) {
      throw new BadRequestException('amountMinor ≥ 0');
    }

    const updated = await this.prisma.financeExpenseEntry.update({
      where: { id },
      data: {
        entryDate: body.entryDate
          ? new Date(`${body.entryDate}T00:00:00.000Z`)
          : undefined,
        code,
        customCategoryId,
        amountMinor:
          body.amountMinor != null ? Math.round(body.amountMinor) : undefined,
        note:
          body.note === undefined
            ? undefined
            : body.note?.trim() || null,
        isCash: body.isCash,
      },
      include: { customCategory: true },
    });
    return this.mapEntryDto(updated);
  }

  async deleteEntry(user: JwtPayload, id: string): Promise<{ ok: true }> {
    await this.assertFinanceAccess(user);
    const clubId = requireClubId(user);
    const existing = await this.prisma.financeExpenseEntry.findFirst({
      where: { id, clubId },
    });
    if (!existing) throw new NotFoundException('Строка не найдена');
    await this.prisma.financeExpenseEntry.delete({ where: { id } });
    return { ok: true };
  }

  async createCustomCategory(
    user: JwtPayload,
    body: CreateFinanceCustomCategoryDto,
  ): Promise<FinanceCustomCategoryDto> {
    await this.assertFinanceAccess(user);
    const clubId = requireClubId(user);
    const name = (body.name ?? '').trim();
    if (!name) throw new BadRequestException('Укажите название статьи');
    const bucket: FinanceExpenseBucket =
      body.bucket === 'below_result' ? 'below_result' : 'club_cost';
    try {
      const row = await this.prisma.financeExpenseCategory.create({
        data: {
          clubId,
          name,
          bucket,
          reimbursable: Boolean(body.reimbursable),
          createdById: user.sub,
        },
      });
      return {
        id: row.id,
        name: row.name,
        bucket: row.bucket as FinanceExpenseBucket,
        reimbursable: row.reimbursable,
        createdAt: row.createdAt.toISOString(),
      };
    } catch {
      throw new BadRequestException('Статья с таким именем уже есть');
    }
  }

  private async loadSettings(clubId: string) {
    const row = await this.prisma.financeAnalyticsSettings.findUnique({
      where: { clubId },
    });
    const json = (row?.json ?? null) as Partial<FinanceAnalyticsSettings> | null;
    return mergeFinanceSettings(json);
  }

  private async paidPayoutsMinor(
    clubId: string,
    from: string,
    to: string,
  ): Promise<number> {
    const { start, end } = rangeBounds(from, to);
    const rows = await this.prisma.payrollPayout.findMany({
      where: {
        clubId,
        status: PayrollPayoutStatus.PAID,
        OR: [
          { paidAt: { gte: start, lte: end } },
          // Legacy PAID rows without paidAt: fall back to period overlap.
          {
            paidAt: null,
            periodFrom: { lte: end },
            periodTo: { gte: start },
          },
        ],
      },
      select: { cardTransferMinor: true, actualCashMinor: true },
    });
    return rows.reduce(
      (a, r) => a + r.cardTransferMinor + r.actualCashMinor,
      0,
    );
  }

  private async listCustomCategories(
    clubId: string,
  ): Promise<FinanceCustomCategoryDto[]> {
    const rows = await this.prisma.financeExpenseCategory.findMany({
      where: { clubId },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      bucket: r.bucket as FinanceExpenseBucket,
      reimbursable: r.reimbursable,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private async loadExpenseLines(
    clubId: string,
    from: string,
    to: string,
  ): Promise<
    Array<{
      key: string;
      label: string;
      bucket: FinanceExpenseBucket;
      reimbursable: boolean;
      amountMinor: number;
      dto: FinanceExpenseEntryDto;
    }>
  > {
    const { start, end } = rangeBounds(from, to);
    const rows = await this.prisma.financeExpenseEntry.findMany({
      where: {
        clubId,
        entryDate: { gte: start, lte: end },
      },
      include: { customCategory: true },
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map((r) => {
      const dto = this.mapEntryDto(r);
      return {
        key: dto.customCategoryId
          ? `custom:${dto.customCategoryId}`
          : (dto.code as string),
        label: dto.label,
        bucket: dto.bucket,
        reimbursable: dto.reimbursable,
        amountMinor: dto.amountMinor,
        dto,
      };
    });
  }

  private mapEntryDto(row: {
    id: string;
    entryDate: Date;
    code: string | null;
    customCategoryId: string | null;
    amountMinor: number;
    note: string | null;
    isCash: boolean;
    createdById: string;
    createdAt: Date;
    customCategory: {
      id: string;
      name: string;
      bucket: string;
      reimbursable: boolean;
    } | null;
  }): FinanceExpenseEntryDto {
    const meta = resolveExpenseMeta({
      code: row.code,
      customName: row.customCategory?.name ?? null,
      customBucket: (row.customCategory?.bucket as FinanceExpenseBucket) ?? null,
      customReimbursable: row.customCategory?.reimbursable ?? null,
    });
    return {
      id: row.id,
      entryDate: row.entryDate.toISOString().slice(0, 10),
      code: (row.code as FinanceExpenseCode) ?? null,
      customCategoryId: row.customCategoryId,
      customCategoryName: row.customCategory?.name ?? null,
      label: meta.label,
      bucket: meta.bucket,
      reimbursable: meta.reimbursable,
      amountMinor: row.amountMinor,
      note: row.note,
      isCash: row.isCash,
      createdById: row.createdById,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private validateEntryBody(body: CreateFinanceExpenseDto) {
    if (!body.entryDate || !/^\d{4}-\d{2}-\d{2}$/.test(body.entryDate)) {
      throw new BadRequestException('entryDate YYYY-MM-DD');
    }
    if (typeof body.amountMinor !== 'number' || body.amountMinor < 0) {
      throw new BadRequestException('amountMinor ≥ 0');
    }
    if (!body.code && !body.customCategoryId) {
      throw new BadRequestException('Укажите статью');
    }
    if (body.code && body.customCategoryId) {
      throw new BadRequestException('Одна статья: код или своя');
    }
  }

  private async resolveCategoryRef(
    clubId: string,
    code?: FinanceExpenseCode | null,
    customCategoryId?: string | null,
  ): Promise<{ code: string | null; customCategoryId: string | null }> {
    if (code) {
      if (!FINANCE_EXPENSE_CODE_SET.has(code)) {
        throw new BadRequestException('Неизвестная статья');
      }
      return { code, customCategoryId: null };
    }
    if (customCategoryId) {
      const cat = await this.prisma.financeExpenseCategory.findFirst({
        where: { id: customCategoryId, clubId },
      });
      if (!cat) throw new BadRequestException('Своя статья не найдена');
      return { code: null, customCategoryId };
    }
    throw new BadRequestException('Укажите статью');
  }

  private buildDirections(input: {
    bySegment: Array<{ key: string; amountMinor: number }>;
    payroll: Awaited<ReturnType<PayrollService['getClubSummary']>> | null;
    canSeePay: boolean;
  }): FinanceDirectionRow[] {
    const seg = (key: string) =>
      input.bySegment.find((s) => s.key === key)?.amountMinor ?? 0;
    const membership = seg('membership');
    const training = seg('training');
    const reformers = seg('reformers');
    const spa = seg('spa') + seg('solarium');
    const shop = seg('shop');
    const corporate = seg('corporate');

    if (!input.canSeePay || !input.payroll) {
      return [
        {
          key: 'pt',
          label: 'ПТ',
          revenueMinor: training,
          costMinor: null,
          resultMinor: null,
          hint: 'Включите «Показать ЗП»',
        },
        {
          key: 'reformers',
          label: 'Реформеры',
          revenueMinor: reformers,
          costMinor: null,
          resultMinor: null,
        },
        {
          key: 'spa',
          label: 'SPA и солярий',
          revenueMinor: spa,
          costMinor: null,
          resultMinor: null,
        },
        {
          key: 'gym',
          label: 'Зал',
          revenueMinor: membership,
          costMinor: null,
          resultMinor: null,
          hint: 'Абонементы − ГП − админы − упр.',
        },
        {
          key: 'shop',
          label: 'Магазин',
          revenueMinor: shop,
          costMinor: null,
          resultMinor: null,
          costUnavailable: true,
          hint: 'Только выручка — себестоимости нет',
        },
        {
          key: 'corporate',
          label: 'Корпо',
          revenueMinor: corporate,
          costMinor: null,
          resultMinor: null,
          hint: '% упр. уже в ФОТ управления',
        },
      ];
    }

    let ptCost = 0;
    let reformerCost = 0;
    let spaCost = 0;
    let gymCost = 0;
    for (const section of input.payroll.sections) {
      if (section.id === 'SPECIALIST') spaCost += section.totals.totalEarnedMinor;
      if (section.id === 'ADMIN' || section.id === 'MANAGER') {
        gymCost += section.totals.totalEarnedMinor;
      }
      for (const row of section.rows) {
        if (row.track === 'PT' || row.track === 'CLUB') {
          ptCost += row.totalEarnedMinor;
        } else if (row.track === 'REFORMER') {
          reformerCost += row.totalEarnedMinor;
        } else if (row.track === 'GROUP_TRAINER') {
          gymCost += row.totalEarnedMinor;
        }
      }
    }

    const dir = (
      key: FinanceDirectionRow['key'],
      label: string,
      revenueMinor: number,
      costMinor: number | null,
      opts?: { costUnavailable?: boolean; hint?: string },
    ): FinanceDirectionRow => ({
      key,
      label,
      revenueMinor,
      costMinor,
      resultMinor:
        costMinor == null || opts?.costUnavailable
          ? null
          : revenueMinor - costMinor,
      costUnavailable: opts?.costUnavailable,
      hint: opts?.hint,
    });

    return [
      dir('pt', 'ПТ', training, ptCost),
      dir('reformers', 'Реформеры', reformers, reformerCost),
      dir('spa', 'SPA и солярий', spa, spaCost),
      dir('gym', 'Зал', membership, gymCost, {
        hint: 'Абонементы − ГП − админы − упр.',
      }),
      dir('shop', 'Магазин', shop, null, {
        costUnavailable: true,
        hint: 'Только выручка — себестоимости нет',
      }),
      dir('corporate', 'Корпо', corporate, null, {
        hint: '% упр. уже в ФОТ управления',
      }),
    ];
  }
}

function sumBucket(rows: FinanceExpenseAggRow[]): number {
  return rows.reduce((a, r) => a + r.amountMinor, 0);
}

function expenseKeyMeta(
  key: string,
  customs: FinanceCustomCategoryDto[],
): { bucket: FinanceExpenseBucket } {
  if (key.startsWith('custom:')) {
    const id = key.slice('custom:'.length);
    const c = customs.find((x) => x.id === id);
    return { bucket: c?.bucket ?? 'club_cost' };
  }
  const def = financeCategoryByCode(key);
  return { bucket: def?.bucket ?? 'club_cost' };
}
