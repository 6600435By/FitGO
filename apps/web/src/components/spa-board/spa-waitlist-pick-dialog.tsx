'use client';

import type { SpaWaitlistEntry } from '@fitgo/shared-types';
import {
  defaultSpaTimeBlockRange,
  formatSpaWaitlistPreference,
  spaWaitlistFitsSlot,
} from '@fitgo/shared-types';
import { useEffect, useMemo, useState } from 'react';
import { TimeField } from '@/components/ui/date-field';

export type SpaBlockSlotPayload = {
  startAt: string;
  endAt: string;
  note?: string;
};

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

/** Local wall HH:mm from an ISO / Date. */
function toHm(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '10:00';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatHmLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return toHm(d);
}

/**
 * Apply HH:mm onto the calendar day of `daySourceIso`, keep local timezone.
 */
function combineDayAndHm(daySourceIso: string, hm: string): Date | null {
  const day = new Date(daySourceIso);
  if (Number.isNaN(day.getTime())) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return null;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    h,
    min,
    0,
    0,
  );
}

export function SpaWaitlistPickDialog({
  open,
  title,
  entries,
  specialistId,
  slotStartAt,
  slotEndAt,
  clickAt,
  serviceDurationMin,
  showSpecialist,
  busy,
  onClose,
  onBook,
  onNewBooking,
  onBlockSlot,
}: {
  open: boolean;
  title?: string;
  entries: SpaWaitlistEntry[];
  specialistId?: string;
  /** Free-window start (ISO). */
  slotStartAt?: string;
  /** Free-window end (ISO). Required to edit a custom block range. */
  slotEndAt?: string;
  /** Click instant inside the window — seeds default block range. */
  clickAt?: string;
  /** Used to flag when a WINDOW booking would run past the hour band. */
  serviceDurationMin?: number;
  showSpecialist?: boolean;
  busy?: boolean;
  onClose: () => void;
  onBook: (entry: SpaWaitlistEntry) => Promise<void>;
  onNewBooking?: () => void;
  /** Block a chosen interval inside the free window. */
  onBlockSlot?: (payload: SpaBlockSlotPayload) => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [blockStartHm, setBlockStartHm] = useState('10:00');
  const [blockEndHm, setBlockEndHm] = useState('11:00');
  const [blockNote, setBlockNote] = useState('');
  const [blockError, setBlockError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSelectedId(null);
    setShowAll(false);
    setBlockNote('');
    setBlockError('');

    if (slotStartAt && slotEndAt) {
      const startMs = new Date(slotStartAt).getTime();
      const endMs = new Date(slotEndAt).getTime();
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
        const clickMs = clickAt ? new Date(clickAt).getTime() : undefined;
        const range = defaultSpaTimeBlockRange(
          { startMs, endMs },
          Number.isNaN(clickMs ?? NaN) ? undefined : clickMs,
        );
        setBlockStartHm(toHm(new Date(range.startMs)));
        setBlockEndHm(toHm(new Date(range.endMs)));
        return;
      }
    }
    if (slotStartAt) {
      const start = new Date(slotStartAt);
      if (!Number.isNaN(start.getTime())) {
        setBlockStartHm(toHm(start));
        setBlockEndHm(
          toHm(new Date(start.getTime() + 30 * 60_000)),
        );
      }
    }
  }, [open, slotStartAt, slotEndAt, clickAt, specialistId]);

  const ranked = useMemo(() => {
    const scored = entries.map((e) => {
      let score = 0;
      if (specialistId && e.specialistId === specialistId) score += 100;
      if (slotStartAt && specialistId) {
        const match = spaWaitlistFitsSlot(
          e,
          specialistId,
          slotStartAt,
          slotEndAt,
          serviceDurationMin,
        );
        if (match.fits) {
          score += 50;
          if (match.exceedsWindow) score -= 5;
        } else if (e.preference !== 'WINDOW') {
          const s = new Date(e.desiredStartAt).getTime();
          const slotT = new Date(slotStartAt).getTime();
          if (!Number.isNaN(s) && !Number.isNaN(slotT)) {
            score -= Math.min(40, Math.abs(s - slotT) / 60000);
          }
        } else {
          score -= 40;
        }
      }
      // Prefer longer waiting
      score += Math.min(
        10,
        (Date.now() - new Date(e.createdAt).getTime()) / (86_400_000 * 3),
      );
      return { e, score };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.map((x) => x.e);
  }, [
    entries,
    specialistId,
    slotStartAt,
    slotEndAt,
    serviceDurationMin,
  ]);

  const preferred = useMemo(() => {
    if (!slotStartAt || !specialistId) return ranked;
    return ranked.filter(
      (e) =>
        spaWaitlistFitsSlot(
          e,
          specialistId,
          slotStartAt,
          slotEndAt,
          serviceDurationMin,
        ).fits,
    );
  }, [
    ranked,
    specialistId,
    slotStartAt,
    slotEndAt,
    serviceDurationMin,
  ]);

  const list = showAll || preferred.length === 0 ? ranked : preferred;

  const windowLabel =
    slotStartAt && slotEndAt
      ? `можно с ${formatHmLabel(slotStartAt)} до ${formatHmLabel(slotEndAt)}`
      : null;

  const resolveBlockPayload = (): SpaBlockSlotPayload | null => {
    if (!slotStartAt) return null;
    const dayIso = slotStartAt;
    const start = combineDayAndHm(dayIso, blockStartHm);
    const end = combineDayAndHm(dayIso, blockEndHm);
    if (!start || !end) {
      setBlockError('Некорректное время');
      return null;
    }
    if (end <= start) {
      setBlockError('Конец должен быть позже начала');
      return null;
    }
    const winStart = new Date(slotStartAt).getTime();
    const winEnd = slotEndAt
      ? new Date(slotEndAt).getTime()
      : Number.POSITIVE_INFINITY;
    if (
      start.getTime() < winStart ||
      (Number.isFinite(winEnd) && end.getTime() > winEnd)
    ) {
      setBlockError(
        windowLabel
          ? `Период должен быть внутри окна (${windowLabel})`
          : 'Период вне свободного окна',
      );
      return null;
    }
    if (end.getTime() - start.getTime() > 8 * 60 * 60_000) {
      setBlockError('Слишком длинный блок (макс. 8 ч)');
      return null;
    }
    setBlockError('');
    const note = blockNote.trim();
    return {
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      note: note || undefined,
    };
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="card max-h-[min(92dvh,100%)] w-full max-w-md space-y-3 overflow-y-auto rounded-b-none sm:rounded-2xl">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium">{title ?? 'Лист ожидания'}</h3>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={onClose}
          >
            Закрыть
          </button>
        </div>

        <p className="text-xs text-slate-400">
          Выберите клиента из листа, создайте запись или закройте время.
        </p>

        {list.length === 0 ? (
          <p className="text-sm text-slate-500">Заявок нет</p>
        ) : (
          <ul className="space-y-2">
            {list.map((e) => {
              const match =
                slotStartAt && specialistId
                  ? spaWaitlistFitsSlot(
                      e,
                      specialistId,
                      slotStartAt,
                      slotEndAt,
                      serviceDurationMin,
                    )
                  : { fits: false, exceedsWindow: false };
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className={`w-full rounded-xl border px-3 py-2 text-left text-sm transition ${
                      selectedId === e.id
                        ? 'border-fitgo-500 bg-fitgo-500/10'
                        : 'border-white/10 bg-slate-900/40'
                    }`}
                    onClick={() => setSelectedId(e.id)}
                  >
                    <p className="font-medium">{e.clientName}</p>
                    <p className="text-slate-400">
                      {e.serviceName}
                      {showSpecialist ? ` · ${e.specialistName}` : ''}
                    </p>
                    <p className="text-xs text-slate-300">
                      {formatSpaWaitlistPreference(e)}
                    </p>
                    {e.note ? (
                      <p className="text-xs text-slate-500">{e.note}</p>
                    ) : null}
                    {match.fits && match.exceedsWindow ? (
                      <p className="text-xs text-amber-300/90">уйдёт за окно</p>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {preferred.length > 0 && preferred.length < ranked.length ? (
          <button
            type="button"
            className="btn-secondary w-full text-xs"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? 'Только подходящие' : 'Показать весь лист дня'}
          </button>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-primary flex-1"
            disabled={busy || !selectedId}
            onClick={() => {
              const entry = entries.find((e) => e.id === selectedId);
              if (!entry) return;
              void onBook(entry);
            }}
          >
            Записать из листа
          </button>
          {onNewBooking ? (
            <button
              type="button"
              className="btn-secondary flex-1"
              disabled={busy}
              onClick={onNewBooking}
            >
              Новая запись
            </button>
          ) : null}
        </div>

        {onBlockSlot ? (
          <div className="space-y-2 rounded-xl border border-white/10 bg-slate-900/40 p-3">
            <p className="text-sm font-medium text-slate-200">Закрыть время</p>
            {windowLabel ? (
              <p className="text-xs text-slate-400">{windowLabel}</p>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <TimeField
                label="Начало"
                compact
                disabled={busy}
                value={blockStartHm}
                onChange={(v) => {
                  setBlockStartHm(v);
                  setBlockError('');
                }}
              />
              <TimeField
                label="Конец"
                compact
                disabled={busy}
                value={blockEndHm}
                onChange={(v) => {
                  setBlockEndHm(v);
                  setBlockError('');
                }}
              />
            </div>
            <label className="block text-sm">
              <span className="mb-1.5 block h-4 text-sm leading-4 text-slate-400">
                Заметка
              </span>
              <input
                className="input w-full text-sm"
                maxLength={280}
                disabled={busy}
                placeholder="Обед, свои дела…"
                value={blockNote}
                onChange={(e) => setBlockNote(e.target.value)}
              />
            </label>
            {blockError ? (
              <p className="text-xs text-rose-300">{blockError}</p>
            ) : null}
            <button
              type="button"
              className="btn-secondary w-full"
              disabled={busy || !slotStartAt}
              onClick={() => {
                const payload = resolveBlockPayload();
                if (!payload) return;
                void onBlockSlot(payload);
              }}
            >
              Закрыть время
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
