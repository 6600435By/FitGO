/**
 * Late-pay PT/SPA lines and how card+cash covers them on the 15th settlement.
 * Ordinary month accrual is covered first; leftover closes oldest late lines.
 */
import type { PayrollCarryLine, WorkUnit } from '@fitgo/shared-types';
import { isPriorPeriodLatePayUnit } from './spa-payroll-debt';

export function parseCarryLines(raw: unknown): PayrollCarryLine[] {
  if (!Array.isArray(raw)) return [];
  const out: PayrollCarryLine[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    const kind = r.kind === 'PT' || r.kind === 'SPA' ? r.kind : null;
    const visitDay = typeof r.visitDay === 'string' ? r.visitDay.slice(0, 10) : '';
    const paidDay = typeof r.paidDay === 'string' ? r.paidDay.slice(0, 10) : '';
    const serviceName =
      typeof r.serviceName === 'string' ? r.serviceName.trim() : '';
    const earnMinor = Math.round(Number(r.earnMinor) || 0);
    if (!id || !kind || !visitDay || earnMinor <= 0) continue;
    out.push({
      id,
      kind,
      visitDay,
      paidDay: paidDay || visitDay,
      clientName:
        typeof r.clientName === 'string' && r.clientName.trim()
          ? r.clientName.trim()
          : undefined,
      serviceName: serviceName || (kind === 'PT' ? 'ПТ' : 'SPA'),
      earnMinor,
    });
  }
  return out;
}

/** Strip visit/pay suffix from a late-pay unit title for display. */
export function latePayServiceTitle(title: string | undefined): string {
  return (title ?? '')
    .replace(/\s*·\s*визит\s+\d{4}-\d{2}-\d{2}\s*$/i, '')
    .replace(/\s*\(продажа\)\s*$/i, '')
    .trim();
}

export function carryLinesFromLatePayUnits(
  units: WorkUnit[],
  periodFrom: string,
): PayrollCarryLine[] {
  const lines: PayrollCarryLine[] = [];
  const seen = new Set<string>();
  for (const u of units) {
    if (!isPriorPeriodLatePayUnit(u, periodFrom)) continue;
    const earn = Math.round(u.earnMinor ?? 0);
    if (earn <= 0) continue;
    const visitDay =
      u.visitDay ??
      (u.saleOccurredAt ? u.saleOccurredAt.slice(0, 10) : '') ??
      '';
    const paidDay =
      u.paidDay ??
      (u.occurredAt ? u.occurredAt.slice(0, 10) : '') ??
      visitDay;
    if (!visitDay) continue;
    const id =
      (u.saleExternalId?.trim() &&
        `late:${u.kind}:${u.saleExternalId.trim()}`) ||
      String(u.id);
    if (seen.has(id)) continue;
    seen.add(id);
    lines.push({
      id,
      kind: u.kind === 'SPA' ? 'SPA' : 'PT',
      visitDay,
      paidDay,
      clientName: u.clientName?.trim() || undefined,
      serviceName: latePayServiceTitle(u.title) || (u.kind === 'SPA' ? 'SPA' : 'ПТ'),
      earnMinor: earn,
    });
  }
  return lines.sort((a, b) =>
    a.visitDay === b.visitDay
      ? a.id.localeCompare(b.id)
      : a.visitDay.localeCompare(b.visitDay),
  );
}

/**
 * Motivation that is not late-pay prior-period (оклад is outside units).
 * Used so «обычное начисление» excludes the late-pay block.
 */
export function latePayEarnSumMinor(lines: PayrollCarryLine[]): number {
  return lines.reduce((s, l) => s + l.earnMinor, 0);
}

export function mergeCarryLines(
  ...groups: PayrollCarryLine[][]
): PayrollCarryLine[] {
  const byId = new Map<string, PayrollCarryLine>();
  for (const group of groups) {
    for (const line of group) {
      const prev = byId.get(line.id);
      if (!prev) {
        byId.set(line.id, { ...line });
        continue;
      }
      // Same id: keep max earn (do not double-count).
      if (line.earnMinor > prev.earnMinor) byId.set(line.id, { ...line });
    }
  }
  return [...byId.values()].sort((a, b) =>
    a.visitDay === b.visitDay
      ? a.id.localeCompare(b.id)
      : a.visitDay.localeCompare(b.visitDay),
  );
}

/**
 * Split «к выплате» into ordinary (covered first) vs named late/carry lines.
 *
 * `totalMinor` = earned − advance (no carry). Carry-in line amounts are NOT
 * ordinary — they sit in `lines`. Anonymous orphan (carryIn − Σ lines) joins
 * ordinary when positive; prior overpay (negative orphan) credits `paid`.
 */
export function ordinaryPayableForCover(input: {
  totalMinor: number;
  latePaySumMinor: number;
  carryInMinor: number;
  carryInLinesSumMinor: number;
}): { ordinaryPayableMinor: number; paidCreditMinor: number } {
  const total = Math.round(input.totalMinor);
  const late = Math.round(input.latePaySumMinor);
  const carryIn = Math.round(input.carryInMinor);
  const linesSum = Math.round(input.carryInLinesSumMinor);
  const monthOrdinary = Math.max(0, total - late);
  const orphan = carryIn - linesSum;
  return {
    ordinaryPayableMinor: monthOrdinary + Math.max(0, orphan),
    paidCreditMinor: Math.max(0, -orphan),
  };
}

/**
 * Apply fact payment: ordinary month first, then oldest late/carry lines.
 * Overpay reduces oldest line earns (list stays in sync with numeric carry).
 */
export function coverLatePayWithPayment(input: {
  /** Оклад + мотивация месяца без late-pay − аванс (+ orphan без клиента). */
  ordinaryPayableMinor: number;
  /** Late-pay earned this month + prior carry-in lines. */
  lines: PayrollCarryLine[];
  paidMinor: number;
}): {
  /** Lines still unpaid after this wave (positive earns only). */
  uncoveredLines: PayrollCarryLine[];
  /**
   * Net carry after wave: sum(uncovered) + orphan pennies, or negative overpay.
   * Orphan = unpaid ordinary shortfall (no client), never attached to a line.
   */
  carryOutMinor: number;
  orphanMinor: number;
} {
  const ordinary = Math.max(0, Math.round(input.ordinaryPayableMinor));
  const paid = Math.round(input.paidMinor);
  const lines = input.lines.map((l) => ({ ...l }));

  let rest = paid;
  // 1) Cover ordinary month accrual first.
  const ordinaryCovered = Math.min(rest, ordinary);
  rest -= ordinaryCovered;
  const ordinaryShortfall = ordinary - ordinaryCovered;

  // 2) Cover late/carry lines oldest visit first.
  for (const line of lines) {
    if (rest <= 0) break;
    const take = Math.min(rest, line.earnMinor);
    line.earnMinor -= take;
    rest -= take;
  }

  const uncoveredLines = lines
    .filter((l) => l.earnMinor > 0)
    .map((l) => ({ ...l }));
  const linesSum = uncoveredLines.reduce((s, l) => s + l.earnMinor, 0);
  // Overpay after covering everything: negative carry, no fake client lines.
  const overpay = Math.max(0, rest);
  const orphanMinor = ordinaryShortfall;
  const carryOutMinor = linesSum + orphanMinor - overpay;

  return { uncoveredLines, carryOutMinor, orphanMinor };
}

/**
 * When live gap shrunk vs stored PAID carryOut (visit-month demotion), keep
 * the stored underpay — never invent overpay by lowering carryOut.
 */
export function settlePaidCarryOutMinor(input: {
  storedCarryOutMinor: number;
  liveCarryOutMinor: number;
}): number {
  const stored = Math.round(input.storedCarryOutMinor);
  const live = Math.round(input.liveCarryOutMinor);
  // Underpay may grow (new late lines). Overpay / shrink must not rewrite down.
  if (live >= stored) return live;
  return stored;
}
