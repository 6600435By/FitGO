import type { ClubHomeMetricCompare } from '@fitgo/shared-types';

export function money(minor: number, digits = 0) {
  return (minor / 100).toLocaleString('ru-RU', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function moneyFull(minor: number) {
  return money(minor, 2);
}

export function sharePct(share: number) {
  const pct = share * 100;
  if (pct > 0 && pct < 1) return '<1%';
  return `${Math.round(pct)}%`;
}

export function shortDate(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

export function deltaTone(deltaPct: number | null | undefined) {
  if (deltaPct == null) return 'text-slate-500';
  if (deltaPct > 0) return 'text-emerald-400';
  if (deltaPct < 0) return 'text-rose-300';
  return 'text-slate-400';
}

export function formatCompareLine(
  cmp: ClubHomeMetricCompare,
  label: string,
  format: (n: number) => string,
) {
  if (cmp.value == null) {
    const hint = cmp.hint ? ` · ${cmp.hint}` : '';
    return {
      text: `${label}: н/д${hint}`,
      tone: 'text-slate-500' as const,
    };
  }
  if (cmp.deltaPct == null && cmp.value === 0) {
    return {
      text: `${label}: ${format(cmp.value)} · нет базы`,
      tone: 'text-slate-500' as const,
    };
  }
  const abs =
    cmp.deltaAbs != null
      ? `${cmp.deltaAbs > 0 ? '+' : ''}${format(cmp.deltaAbs)}`
      : null;
  const pct =
    cmp.deltaPct != null
      ? `${cmp.deltaPct > 0 ? '+' : ''}${cmp.deltaPct}%`
      : 'нет базы';
  const mid = abs ? `${abs} · ${pct}` : pct;
  return {
    text: `${mid} к ${label}`,
    tone: deltaTone(cmp.deltaPct),
  };
}
