import { BadRequestException } from '@nestjs/common';
import type {
  ClubHomeCompareKey,
  ClubHomeCompareWindow,
  ClubHomePeriod,
  ClubHomePeriodStatus,
  ClubHomePreset,
} from '@fitgo/shared-types';
import {
  addDaysIso,
  daysInclusive,
  minskParts,
} from '../analytics/analytics-period';

export type ClubHomePeriodQuery = {
  from?: string;
  to?: string;
  month?: string;
  preset?: string;
};

export type ResolvedClubHomePeriod = {
  period: ClubHomePeriod;
  compares: Array<{
    key: ClubHomeCompareKey;
    from: string;
    to: string;
    label: string;
  }>;
  /** Full previous calendar month — only for open month/quarter pace projection. */
  fullPrevMonth?: { from: string; to: string } | null;
  /** Full previous calendar quarter — only for open quarter pace. */
  fullPrevQuarter?: { from: string; to: string } | null;
  /** Full previous calendar year YTD length target for open YTD pace. */
  fullPrevYtdEnd?: string | null;
};

function isoDate(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function lastDayOfMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function assertIso(iso: string, label: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    throw new BadRequestException(`${label} must be YYYY-MM-DD`);
  }
}

function clampToToday(to: string, asOf: string) {
  return to > asOf ? asOf : to;
}

function monthNameRu(month: number) {
  const names = [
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
  return names[month - 1] ?? String(month);
}

function shortRangeLabel(from: string, to: string) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  if (fy === ty && fm === tm) {
    if (fd === 1 && td === lastDayOfMonth(ty, tm)) {
      return `${monthNameRu(tm)} ${ty}`;
    }
    return `${fd}–${td} ${monthNameRu(tm)} ${ty}`;
  }
  if (fy === ty) {
    return `${fd} ${monthNameRu(fm)} – ${td} ${monthNameRu(tm)} ${ty}`;
  }
  return `${fd}.${String(fm).padStart(2, '0')}.${fy} – ${td}.${String(tm).padStart(2, '0')}.${ty}`;
}

function shiftYear(iso: string, years: number) {
  const [y, m, d] = iso.split('-').map(Number);
  const targetY = y + years;
  const maxDay = lastDayOfMonth(targetY, m);
  return isoDate(targetY, m, Math.min(d, maxDay));
}

function prevMonthParts(year: number, month: number) {
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}

function quarterStartMonth(month: number) {
  return Math.floor((month - 1) / 3) * 3 + 1;
}

function quarterEndMonth(month: number) {
  return quarterStartMonth(month) + 2;
}

function periodToDay(year: number, month: number, day: number) {
  const end = Math.min(day, lastDayOfMonth(year, month));
  return { from: isoDate(year, month, 1), to: isoDate(year, month, end) };
}

function fullMonth(year: number, month: number) {
  return {
    from: isoDate(year, month, 1),
    to: isoDate(year, month, lastDayOfMonth(year, month)),
  };
}

function fullQuarter(year: number, startMonth: number) {
  const endMonth = startMonth + 2;
  return {
    from: isoDate(year, startMonth, 1),
    to: isoDate(year, endMonth, lastDayOfMonth(year, endMonth)),
  };
}

/**
 * Resolve overview period + compare windows (Europe/Minsk).
 * Priority: from+to → month=YYYY-MM → preset → mtd.
 */
export function resolveClubHomePeriod(
  query: ClubHomePeriodQuery,
  now = new Date(),
): ResolvedClubHomePeriod {
  const today = minskParts(now);
  const asOf = isoDate(today.year, today.month, today.day);

  let preset: ClubHomePreset = 'mtd';
  let from: string;
  let to: string;
  let bucketDays: number;
  let status: ClubHomePeriodStatus;
  let label: string;
  let fullPrevMonth: { from: string; to: string } | null = null;
  let fullPrevQuarter: { from: string; to: string } | null = null;
  let fullPrevYtdEnd: string | null = null;

  const compares: ResolvedClubHomePeriod['compares'] = [];

  if (query.from && query.to) {
    assertIso(query.from, 'from');
    assertIso(query.to, 'to');
    from = query.from;
    to = clampToToday(query.to, asOf);
    if (from > to) {
      throw new BadRequestException('from must be ≤ to');
    }
    if (daysInclusive(from, to) > 366) {
      throw new BadRequestException('period must be ≤ 366 days');
    }
    preset = 'custom';
    status = to >= asOf ? 'open' : 'closed';
    bucketDays = daysInclusive(from, to);
    label = shortRangeLabel(from, to);

    const len = daysInclusive(from, to);
    const prevTo = addDaysIso(from, -1);
    const prevFrom = addDaysIso(prevTo, -(len - 1));
    compares.push({
      key: 'prev',
      from: prevFrom,
      to: prevTo,
      label: shortRangeLabel(prevFrom, prevTo),
    });
    compares.push({
      key: 'yoy',
      from: shiftYear(from, -1),
      to: shiftYear(to, -1),
      label: shortRangeLabel(shiftYear(from, -1), shiftYear(to, -1)),
    });
  } else if (query.month) {
    if (!/^\d{4}-\d{2}$/.test(query.month)) {
      throw new BadRequestException('month must be YYYY-MM');
    }
    const [y, m] = query.month.split('-').map(Number);
    const full = fullMonth(y, m);
    from = full.from;
    to = clampToToday(full.to, asOf);
    if (from > asOf) {
      throw new BadRequestException('month is in the future');
    }
    preset = 'month';
    const isCurrent = y === today.year && m === today.month;
    status = isCurrent ? 'open' : 'closed';
    bucketDays = lastDayOfMonth(y, m);
    label =
      status === 'open'
        ? `1–${Number(to.slice(8))} ${monthNameRu(m)}`
        : `${monthNameRu(m)} ${y}`;

    if (status === 'open') {
      const prev = prevMonthParts(y, m);
      const truncated = periodToDay(prev.year, prev.month, Number(to.slice(8)));
      compares.push({
        key: 'prev',
        from: truncated.from,
        to: truncated.to,
        label: shortRangeLabel(truncated.from, truncated.to),
      });
      const yoy = periodToDay(y - 1, m, Number(to.slice(8)));
      compares.push({
        key: 'yoy',
        from: yoy.from,
        to: yoy.to,
        label: shortRangeLabel(yoy.from, yoy.to),
      });
      fullPrevMonth = fullMonth(prev.year, prev.month);
    } else {
      const prev = prevMonthParts(y, m);
      const prevFull = fullMonth(prev.year, prev.month);
      compares.push({
        key: 'prev',
        from: prevFull.from,
        to: prevFull.to,
        label: shortRangeLabel(prevFull.from, prevFull.to),
      });
      const yoyFull = fullMonth(y - 1, m);
      compares.push({
        key: 'yoy',
        from: yoyFull.from,
        to: yoyFull.to,
        label: shortRangeLabel(yoyFull.from, yoyFull.to),
      });
    }
  } else {
    const raw = (query.preset ?? 'mtd').trim().toLowerCase();
    const allowed: ClubHomePreset[] = [
      'mtd',
      'prev-month',
      'qtd',
      'prev-quarter',
      'ytd',
    ];
    if (!allowed.includes(raw as ClubHomePreset)) {
      throw new BadRequestException(
        `preset must be one of ${allowed.join(', ')}`,
      );
    }
    preset = raw as ClubHomePreset;

    if (preset === 'mtd') {
      from = isoDate(today.year, today.month, 1);
      to = asOf;
      status = 'open';
      bucketDays = lastDayOfMonth(today.year, today.month);
      label = `1–${today.day} ${monthNameRu(today.month)}`;
      const prev = prevMonthParts(today.year, today.month);
      const truncated = periodToDay(prev.year, prev.month, today.day);
      compares.push({
        key: 'prev',
        from: truncated.from,
        to: truncated.to,
        label: shortRangeLabel(truncated.from, truncated.to),
      });
      const yoy = periodToDay(today.year - 1, today.month, today.day);
      compares.push({
        key: 'yoy',
        from: yoy.from,
        to: yoy.to,
        label: shortRangeLabel(yoy.from, yoy.to),
      });
      fullPrevMonth = fullMonth(prev.year, prev.month);
    } else if (preset === 'prev-month') {
      const prev = prevMonthParts(today.year, today.month);
      const full = fullMonth(prev.year, prev.month);
      from = full.from;
      to = full.to;
      status = 'closed';
      bucketDays = lastDayOfMonth(prev.year, prev.month);
      label = `${monthNameRu(prev.month)} ${prev.year}`;
      const prev2 = prevMonthParts(prev.year, prev.month);
      const prevFull = fullMonth(prev2.year, prev2.month);
      compares.push({
        key: 'prev',
        from: prevFull.from,
        to: prevFull.to,
        label: shortRangeLabel(prevFull.from, prevFull.to),
      });
      const yoyFull = fullMonth(prev.year - 1, prev.month);
      compares.push({
        key: 'yoy',
        from: yoyFull.from,
        to: yoyFull.to,
        label: shortRangeLabel(yoyFull.from, yoyFull.to),
      });
    } else if (preset === 'qtd') {
      const qs = quarterStartMonth(today.month);
      from = isoDate(today.year, qs, 1);
      to = asOf;
      status = 'open';
      const qe = quarterEndMonth(today.month);
      bucketDays = daysInclusive(
        from,
        isoDate(today.year, qe, lastDayOfMonth(today.year, qe)),
      );
      label = shortRangeLabel(from, to);
      const elapsed = daysInclusive(from, to);
      const prevQEndMonth = qs === 1 ? 12 : qs - 1;
      const prevQYear = qs === 1 ? today.year - 1 : today.year;
      const prevQStartMonth = quarterStartMonth(prevQEndMonth);
      const prevQFrom = isoDate(prevQYear, prevQStartMonth, 1);
      const prevQTo = addDaysIso(prevQFrom, elapsed - 1);
      const prevQFull = fullQuarter(prevQYear, prevQStartMonth);
      const prevQToClamped =
        prevQTo > prevQFull.to ? prevQFull.to : prevQTo;
      compares.push({
        key: 'prev',
        from: prevQFrom,
        to: prevQToClamped,
        label: shortRangeLabel(prevQFrom, prevQToClamped),
      });
      const yoyFrom = isoDate(today.year - 1, qs, 1);
      const yoyTo = shiftYear(to, -1);
      compares.push({
        key: 'yoy',
        from: yoyFrom,
        to: yoyTo,
        label: shortRangeLabel(yoyFrom, yoyTo),
      });
      fullPrevQuarter = prevQFull;
    } else if (preset === 'prev-quarter') {
      const qs = quarterStartMonth(today.month);
      const prevQEndMonth = qs === 1 ? 12 : qs - 1;
      const prevQYear = qs === 1 ? today.year - 1 : today.year;
      const prevQStartMonth = quarterStartMonth(prevQEndMonth);
      const full = fullQuarter(prevQYear, prevQStartMonth);
      from = full.from;
      to = full.to;
      status = 'closed';
      bucketDays = daysInclusive(from, to);
      label = shortRangeLabel(from, to);
      const prev2EndMonth = prevQStartMonth === 1 ? 12 : prevQStartMonth - 1;
      const prev2Year =
        prevQStartMonth === 1 ? prevQYear - 1 : prevQYear;
      const prev2Start = quarterStartMonth(prev2EndMonth);
      const prev2 = fullQuarter(prev2Year, prev2Start);
      compares.push({
        key: 'prev',
        from: prev2.from,
        to: prev2.to,
        label: shortRangeLabel(prev2.from, prev2.to),
      });
      const yoy = fullQuarter(prevQYear - 1, prevQStartMonth);
      compares.push({
        key: 'yoy',
        from: yoy.from,
        to: yoy.to,
        label: shortRangeLabel(yoy.from, yoy.to),
      });
    } else {
      // ytd
      from = isoDate(today.year, 1, 1);
      to = asOf;
      status = 'open';
      bucketDays = daysInclusive(from, isoDate(today.year, 12, 31));
      label = `1 янв – ${today.day} ${monthNameRu(today.month)} ${today.year}`;
      const yoyFrom = isoDate(today.year - 1, 1, 1);
      const yoyTo = shiftYear(to, -1);
      compares.push({
        key: 'yoy',
        from: yoyFrom,
        to: yoyTo,
        label: shortRangeLabel(yoyFrom, yoyTo),
      });
      fullPrevYtdEnd = isoDate(today.year - 1, 12, 31);
    }
  }

  const elapsedDays = daysInclusive(from, to);

  const period: ClubHomePeriod = {
    preset,
    from,
    to,
    label,
    status,
    elapsedDays,
    bucketDays,
    asOf,
  };

  return {
    period,
    compares,
    fullPrevMonth,
    fullPrevQuarter,
    fullPrevYtdEnd,
  };
}

export function toCompareWindows(
  compares: ResolvedClubHomePeriod['compares'],
  coverage: {
    revenueSince: string | null;
    visitsSince: string | null;
  },
  kind: 'revenue' | 'visits' | 'both' = 'both',
): ClubHomeCompareWindow[] {
  return compares.map((c) => {
    const since =
      kind === 'visits' ? coverage.visitsSince : coverage.revenueSince;
    const covered = !since || since <= c.from;
    return {
      key: c.key,
      from: c.from,
      to: c.to,
      label: c.label,
      covered,
      hint: covered
        ? null
        : `В кэше с ${since}`,
    };
  });
}

export function metricDelta(
  current: number,
  previous: number | null | undefined,
): { deltaAbs: number | null; deltaPct: number | null } {
  if (previous == null) {
    return { deltaAbs: null, deltaPct: null };
  }
  const deltaAbs = current - previous;
  if (previous === 0) {
    return {
      deltaAbs,
      deltaPct: current === 0 ? 0 : null,
    };
  }
  const deltaPct =
    Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
  return { deltaAbs, deltaPct };
}
