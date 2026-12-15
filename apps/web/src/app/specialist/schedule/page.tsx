'use client';

import type {
  SpaBoardBooking,
  SpaBoardResponse,
  SpaBooking,
  SpaService,
  SpaWaitlistEntry,
} from '@fitgo/shared-types';
import { spaWaitlistFitsSlot } from '@fitgo/shared-types';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { SpaBoard } from '@/components/spa-board/spa-board';
import {
  boardPeriodForView,
  defaultSpaBoardView,
  type SpaBoardView,
  writeStoredSpaBoardView,
} from '@/components/spa-board/spa-board-period';
import { SpaBoardViewToggle } from '@/components/spa-board/spa-board-view-toggle';
import {
  SpaBookingDialog,
  toDatetimeLocalValue,
} from '@/components/spa-board/spa-booking-dialog';
import { SpaBookingEditDialog } from '@/components/spa-board/spa-booking-edit-dialog';
import { SpaDayHoursDialog } from '@/components/spa-board/spa-day-hours-dialog';
import { SpaWaitlistPanel } from '@/components/spa-board/spa-waitlist-panel';
import Link from 'next/link';
import { SpaWaitlistPickDialog } from '@/components/spa-board/spa-waitlist-pick-dialog';
import { SpaWeekBoard } from '@/components/spa-board/spa-week-board';
import {
  PeriodSpinner,
  RefetchOverlay,
} from '@/components/ui/refetch-overlay';
import { api } from '@/lib/api';
import { getToken, getUser } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';

function toDayIso(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDayQuery(raw: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((raw ?? '').trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function SpecialistScheduleInner() {
  const me = getUser();
  const searchParams = useSearchParams();
  const deepLinkBookingId = searchParams.get('booking')?.trim() || '';
  const deepLinkDay = searchParams.get('day')?.trim() || '';
  const [board, setBoard] = useState<SpaBoardResponse | null>(null);
  const [boardLoading, setBoardLoading] = useState(true);
  const [bookings, setBookings] = useState<SpaBooking[]>([]);
  const [services, setServices] = useState<SpaService[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [day, setDay] = useState(() => {
    const fromQuery = parseDayQuery(deepLinkDay);
    if (fromQuery) return fromQuery;
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [boardView, setBoardView] = useState<SpaBoardView>('day');
  const [showAssign, setShowAssign] = useState(false);
  const [assignDefaults, setAssignDefaults] = useState<{
    startAt?: string;
  }>({});
  const [selectedBooking, setSelectedBooking] = useState<SpaBoardBooking | null>(
    null,
  );
  const [showDayHours, setShowDayHours] = useState(false);
  const [upcomingOpen, setUpcomingOpen] = useState(false);
  const [waitlist, setWaitlist] = useState<SpaWaitlistEntry[]>([]);
  const [waitlistPick, setWaitlistPick] = useState<{
    specialistId?: string;
    startAt?: string;
    endAt?: string;
    clickAt?: string;
    title?: string;
    allowNew?: boolean;
  } | null>(null);
  const [freedBanner, setFreedBanner] = useState<{
    specialistId: string;
    startAt: string;
    endAt: string;
    count: number;
  } | null>(null);

  const boardPeriod = useMemo(
    () => boardPeriodForView(day, boardView),
    [boardView, day],
  );

  useEffect(() => {
    if (deepLinkDay) {
      setBoardView('day');
      return;
    }
    setBoardView(defaultSpaBoardView());
  }, [deepLinkDay]);

  const changeBoardView = (v: SpaBoardView) => {
    setBoardView(v);
    writeStoredSpaBoardView(v);
  };

  const reload = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    const [brd, bks, svc, wl] = await Promise.all([
      api.specialistSpaBoard(token, boardPeriod.start, boardPeriod.end),
      api.specialistSpaBookings(token),
      api.specialistOwnServices(token),
      api.specialistSpaWaitlist(token, boardPeriod.start, boardPeriod.end),
    ]);
    setBoard(brd);
    setBookings(bks);
    setServices(svc);
    setWaitlist(wl);
  }, [boardPeriod.end, boardPeriod.start]);

  const hasDraftHours = useMemo(
    () => Boolean(board?.hours.some((h) => h.status === 'DRAFT')),
    [board],
  );

  /** Light poll so bookings from other accounts appear without page reload. */
  const refreshLive = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    const [brd, wl, bks] = await Promise.all([
      api.specialistSpaBoard(token, boardPeriod.start, boardPeriod.end),
      api.specialistSpaWaitlist(token, boardPeriod.start, boardPeriod.end),
      api.specialistSpaBookings(token),
    ]);
    setBoard(brd);
    setWaitlist(wl);
    setBookings(bks);
  }, [boardPeriod.end, boardPeriod.start]);

  const matchingWaitlist = useCallback(
    (specialistId: string, startAt: string, endAt?: string) => {
      return waitlist.filter(
        (e) => spaWaitlistFitsSlot(e, specialistId, startAt, endAt).fits,
      );
    },
    [waitlist],
  );

  const bookFromWaitlist = async (
    entry: SpaWaitlistEntry,
    startAtOverride?: string,
  ) => {
    const token = getToken();
    if (!token) return;
    setBusy(true);
    setMessage('');
    try {
      await api.specialistBookFromSpaWaitlist(token, entry.id, {
        startAt: startAtOverride,
        paymentType: 'PAID',
      });
      setWaitlistPick(null);
      setFreedBanner(null);
      setMessage(`Записан: ${entry.clientName}`);
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Ошибка записи');
      throw err;
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setBoardLoading(true);
    reload()
      .catch((err) =>
        setMessage(err instanceof Error ? err.message : 'Ошибка загрузки'),
      )
      .finally(() => {
        if (!cancelled) setBoardLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  /** Deep-link: /specialist/schedule?day=YYYY-MM-DD (from «В журнал»). */
  useEffect(() => {
    const parsed = parseDayQuery(deepLinkDay);
    if (!parsed) return;
    setDay(parsed);
    setBoardView('day');
  }, [deepLinkDay]);

  /** Deep-link from контроль записей: /specialist/schedule?booking=<id> */
  useEffect(() => {
    if (!deepLinkBookingId) return;
    const fromBoard = board?.bookings.find((b) => b.id === deepLinkBookingId);
    if (fromBoard) {
      setSelectedBooking(fromBoard);
      const start = new Date(fromBoard.startAt);
      start.setHours(0, 0, 0, 0);
      setDay(start);
      return;
    }
    const fromList = bookings.find((b) => b.id === deepLinkBookingId);
    if (!fromList) return;
    setSelectedBooking({
      id: fromList.id,
      specialistId: fromList.specialistId,
      startAt: fromList.startAt,
      endAt: fromList.endAt,
      serviceId: fromList.serviceId,
      serviceName: fromList.serviceName,
      clientId: fromList.clientId,
      clientName: fromList.clientName,
      status: fromList.status,
      paymentType: fromList.paymentType,
      busy: false,
    });
    const start = new Date(fromList.startAt);
    start.setHours(0, 0, 0, 0);
    setDay(start);
  }, [deepLinkBookingId, board, bookings]);

  useEffect(() => {
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (busy) return;
      void refreshLive().catch(() => undefined);
    };
    const interval = window.setInterval(tick, 8_000);
    const onVis = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [busy, refreshLive]);

  const dayHoursForMe = useMemo(() => {
    if (!board || !me?.id) return null;
    const blocks = board.hours.filter(
      (h) =>
        h.specialistId === me.id &&
        new Date(h.startAt) < new Date(boardPeriod.end) &&
        new Date(h.endAt) > new Date(boardPeriod.start),
    );
    if (blocks.length === 0) return { startTime: null, endTime: null };
    const start = new Date(
      Math.min(...blocks.map((b) => new Date(b.startAt).getTime())),
    );
    const end = new Date(
      Math.max(...blocks.map((b) => new Date(b.endAt).getTime())),
    );
    const fmt = (d: Date) =>
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return { startTime: fmt(start), endTime: fmt(end) };
  }, [board, boardPeriod.end, boardPeriod.start, me?.id]);

  const saveDayHours = async (value: {
    startTime: string | null;
    endTime: string | null;
  }) => {
    const token = getToken();
    if (!token) return;
    setBusy(true);
    setMessage('');
    try {
      await api.specialistSetDayHours(token, {
        day: toDayIso(day),
        startTime: value.startTime,
        endTime: value.endTime,
      });
      setShowDayHours(false);
      const dayLabel = day.toLocaleDateString('ru-RU', {
        day: 'numeric',
        month: 'short',
      });
      setMessage(
        value.startTime && value.endTime
          ? `Часы на ${dayLabel}: ${value.startTime}–${value.endTime}`
          : `${dayLabel}: выходной`,
      );
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Ошибка сохранения дня');
    } finally {
      setBusy(false);
    }
  };

  const assignClient = async (payload: {
    clientId?: string;
    guestName?: string;
    guestPhone?: string;
    clientExternalId?: string;
    serviceId: string;
    startAt: string;
    paymentType: 'QUOTA' | 'PAID';
    visitNote?: string;
    overlapConfirmed?: boolean;
  }) => {
    const token = getToken();
    if (!token) return;
    setBusy(true);
    setMessage('');
    try {
      await api.specialistAssignSpaBooking(token, payload);
      setShowAssign(false);
      setMessage('Клиент записан');
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Ошибка записи');
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const bulkAssignClient = async (payload: {
    clientId?: string;
    guestName?: string;
    guestPhone?: string;
    clientExternalId?: string;
    serviceId: string;
    startAt: string;
    paymentType: 'QUOTA' | 'PAID';
    visitNote?: string;
    dates?: string[];
    items?: Array<{
      startAt: string;
      serviceId?: string;
      overlapConfirmed?: boolean;
    }>;
    overlapConfirmed?: boolean;
  }) => {
    const token = getToken();
    if (!token) throw new Error('Нет сессии');
    setBusy(true);
    setMessage('');
    try {
      const result = await api.specialistBulkAssignSpaBooking(token, payload);
      if (result.skipped.length === 0) {
        setShowAssign(false);
      }
      const skipNote =
        result.skipped.length > 0
          ? ` · пропущено ${result.skipped.length}`
          : '';
      setMessage(`Создано записей: ${result.created.length}${skipNote}`);
      await reload();
      return result;
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Ошибка записи');
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const completeBooking = async (bookingId: string) => {
    const token = getToken();
    if (!token) return;
    setBusy(true);
    setMessage('');
    try {
      await api.specialistCompleteSpaBooking(token, bookingId);
      setSelectedBooking(null);
      setMessage('Подтверждено. Ждёт администратора.');
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Ошибка подтверждения');
    } finally {
      setBusy(false);
    }
  };

  const moveBooking = async (args: {
    booking: SpaBoardBooking;
    specialistId: string;
    startAt: Date;
    overlapConfirmed?: boolean;
  }) => {
    const token = getToken();
    if (!token) return;
    setBusy(true);
    setMessage('');
    try {
      await api.specialistUpdateSpaBooking(token, args.booking.id, {
        startAt: args.startAt.toISOString(),
        overlapConfirmed: args.overlapConfirmed,
      });
      setMessage('Запись перенесена');
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Не удалось перенести');
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const saveBookingCard = async (payload: {
    specialistId?: string;
    serviceId: string;
    startAt: string;
    clientId?: string;
    guestName?: string;
    guestPhone?: string;
    paymentType: 'QUOTA' | 'PAID';
    visitNote?: string;
    overlapConfirmed?: boolean;
  }) => {
    const token = getToken();
    if (!token || !selectedBooking) return;
    setBusy(true);
    setMessage('');
    try {
      await api.specialistUpdateSpaBooking(token, selectedBooking.id, {
        serviceId: payload.serviceId,
        startAt: payload.startAt,
        clientId: payload.clientId,
        guestName: payload.guestName,
        guestPhone: payload.guestPhone,
        paymentType: payload.paymentType,
        overlapConfirmed: payload.overlapConfirmed,
        visitNote: payload.visitNote,
      });
      setSelectedBooking(null);
      setMessage('Запись сохранена');
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Ошибка сохранения');
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const cancelBookingCard = async () => {
    const token = getToken();
    if (!token || !selectedBooking) return;
    const freed = {
      specialistId: selectedBooking.specialistId,
      startAt: selectedBooking.startAt,
      endAt: selectedBooking.endAt,
    };
    setBusy(true);
    setMessage('');
    try {
      await api.specialistCancelSpaBooking(token, selectedBooking.id);
      setSelectedBooking(null);
      setMessage('Запись отменена');
      await reload();
      const matches = matchingWaitlist(
        freed.specialistId,
        freed.startAt,
        freed.endAt,
      );
      if (matches.length > 0) {
        setFreedBanner({ ...freed, count: matches.length });
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Ошибка отмены');
      throw err;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold sm:text-xl">Расписание SPA</h2>
        <button
          type="button"
          className="btn-primary !px-3 !py-1.5 text-sm"
          onClick={() => {
            setAssignDefaults({});
            setShowAssign(true);
          }}
        >
          Добавить клиента
        </button>
      </div>

      {message && (
        <p className="rounded-xl bg-fitgo-500/10 px-3 py-2 text-sm text-fitgo-300">
          {message}
        </p>
      )}

      {freedBanner ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          <span>
            Освободилось время — {freedBanner.count} в листе ожидания
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-primary text-xs"
              onClick={() => {
                setWaitlistPick({
                  specialistId: freedBanner.specialistId,
                  startAt: freedBanner.startAt,
                  endAt: freedBanner.endAt,
                  title: 'Освободилось время',
                  allowNew: false,
                });
              }}
            >
              Выбрать
            </button>
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => setFreedBanner(null)}
            >
              Скрыть
            </button>
          </div>
        </div>
      ) : null}

      <SpaWaitlistPanel
        entries={waitlist}
        services={services}
        boardDayYmd={toDayIso(day)}
        busy={busy}
        onReload={reload}
        onMessage={setMessage}
        onBook={(entry) => {
          void bookFromWaitlist(entry);
        }}
      />

      {hasDraftHours ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          <span>
            Черновик графика: клиенты пока не видят эти дни
          </span>
          <Link
            href="/specialist/work-schedule"
            className="btn-secondary text-xs"
          >
            Опубликовать →
          </Link>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <SpaBoardViewToggle view={boardView} onChange={changeBoardView} />
        <PeriodSpinner busy={boardLoading && !!board} />
      </div>

      {board ? (
        <RefetchOverlay busy={boardLoading}>
          {boardView === 'week' || boardView === 'month' ? (
            <SpaWeekBoard
              board={board}
              mode="specialist"
              viewerSpecialistId={me?.id}
              day={day}
              onDayChange={setDay}
              boardView={boardView}
              onDayHeaderClick={(d) => {
                setDay(d);
                changeBoardView('day');
              }}
              onEmptySlotClick={({ specialistId, startAt, endAt, clickAt }) => {
                if (me?.id && specialistId !== me.id) return;
                const seed = clickAt ?? startAt;
                setAssignDefaults({
                  startAt: toDatetimeLocalValue(seed),
                });
                setWaitlistPick({
                  specialistId,
                  startAt: startAt.toISOString(),
                  endAt: endAt?.toISOString(),
                  clickAt: clickAt?.toISOString(),
                  title: 'Свободный слот',
                  allowNew: true,
                });
              }}
              onBookingDoubleClick={(b) => {
                if (!b.busy) setSelectedBooking(b);
              }}
              onBookingMove={moveBooking}
            />
          ) : (
            <SpaBoard
              board={board}
              mode="specialist"
              viewerSpecialistId={me?.id}
              day={day}
              onDayChange={setDay}
              onEmptySlotClick={({ specialistId, startAt, endAt, clickAt }) => {
                if (me?.id && specialistId !== me.id) return;
                const seed = clickAt ?? startAt;
                setAssignDefaults({
                  startAt: toDatetimeLocalValue(seed),
                });
                setWaitlistPick({
                  specialistId,
                  startAt: startAt.toISOString(),
                  endAt: endAt?.toISOString(),
                  clickAt: clickAt?.toISOString(),
                  title: 'Свободный слот',
                  allowNew: true,
                });
              }}
              onBookingDoubleClick={(b) => {
                if (!b.busy) setSelectedBooking(b);
              }}
              onBookingMove={moveBooking}
              onEditDayHours={() => setShowDayHours(true)}
            />
          )}
        </RefetchOverlay>
      ) : (
        <p className="text-sm text-slate-400">Загрузка доски…</p>
      )}

      <SpaDayHoursDialog
        key={`${toDayIso(day)}-${dayHoursForMe?.startTime ?? 'off'}-${dayHoursForMe?.endTime ?? 'off'}`}
        open={showDayHours}
        dayLabel={day.toLocaleDateString('ru-RU', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        })}
        initialStart={dayHoursForMe?.startTime}
        initialEnd={dayHoursForMe?.endTime}
        busy={busy}
        onClose={() => setShowDayHours(false)}
        onSave={saveDayHours}
      />

      <section className="card space-y-3">
        <button
          type="button"
          className="flex w-full items-start justify-between gap-3 text-left"
          aria-expanded={upcomingOpen}
          onClick={() => setUpcomingOpen((v) => !v)}
        >
          <span className="min-w-0">
            <span className="block font-medium">Ближайшие записи</span>
            {!upcomingOpen ? (
              <span className="mt-1 block text-sm text-slate-400">
                {bookings.length
                  ? `${bookings.length} в списке`
                  : 'Записей пока нет'}
              </span>
            ) : null}
          </span>
          <span className="shrink-0 pt-0.5 text-xs text-slate-500">
            {upcomingOpen ? '▾' : '▸'}
          </span>
        </button>
        {upcomingOpen ? (
          bookings.length === 0 ? (
            <p className="text-sm text-slate-400">Записей пока нет</p>
          ) : (
            <ul className="space-y-2">
              {bookings.map((b) => {
                const presence = b.usage?.presenceStatus;
                const trustHint =
                  presence === 'VERIFIED_1C'
                    ? 'text-emerald-400'
                    : presence === 'ADMIN_OVERRIDE'
                      ? 'text-amber-300'
                      : 'text-slate-500';
                return (
                  <li
                    key={b.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/40 p-3"
                  >
                    <p className="font-medium">{b.serviceName}</p>
                    <p className="text-sm text-slate-300">{b.clientName}</p>
                    <p className="text-sm text-slate-400">
                      {formatDateTime(b.startAt)} ·{' '}
                      {b.paymentType === 'QUOTA' ? 'По абонементу' : 'Платно'}
                    </p>
                    {b.usage && (
                      <p className={`mt-1 text-xs ${trustHint}`}>
                        Вход:{' '}
                        {b.usage.presenceStatus === 'VERIFIED_1C'
                          ? 'есть'
                          : b.usage.presenceStatus === 'ADMIN_OVERRIDE'
                            ? 'override'
                            : 'ожидается'}
                      </p>
                    )}
                    {b.usage?.performanceStatus ===
                    'CONFIRMED_BY_PERFORMER' ? (
                      <p className="mt-2 text-xs text-emerald-400">
                        Специалист подтвердил · ждёт администратора
                      </p>
                    ) : new Date(b.endAt) <= new Date() ? (
                      <button
                        type="button"
                        className="btn-secondary mt-2 text-sm"
                        disabled={busy}
                        onClick={() => completeBooking(b.id)}
                      >
                        Подтвердить
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
      </section>

      <SpaBookingDialog
        key={`${showAssign}-${assignDefaults.startAt ?? ''}`}
        open={showAssign}
        onClose={() => setShowAssign(false)}
        services={services}
        defaultSpecialistId={me?.id}
        defaultStartAt={assignDefaults.startAt}
        boardHours={board?.hours}
        boardBookings={board?.bookings}
        fetchBoardRange={async (from, to) => {
          const token = getToken();
          if (!token) return { hours: [], bookings: [] };
          const brd = await api.specialistSpaBoard(token, from, to);
          return { hours: brd.hours, bookings: brd.bookings };
        }}
        busy={busy}
        onSubmit={assignClient}
        onBulkSubmit={bulkAssignClient}
      />

      <SpaWaitlistPickDialog
        open={Boolean(waitlistPick)}
        title={waitlistPick?.title}
        entries={waitlist}
        specialistId={waitlistPick?.specialistId}
        slotStartAt={waitlistPick?.startAt}
        slotEndAt={waitlistPick?.endAt}
        clickAt={waitlistPick?.clickAt}
        busy={busy}
        onClose={() => setWaitlistPick(null)}
        onBook={async (entry) => {
          await bookFromWaitlist(entry, waitlistPick?.startAt);
        }}
        onNewBooking={
          waitlistPick?.allowNew
            ? () => {
                setWaitlistPick(null);
                setShowAssign(true);
              }
            : undefined
        }
        onBlockSlot={
          waitlistPick?.startAt && waitlistPick.specialistId
            ? async (payload) => {
                const token = getToken();
                if (!token || !waitlistPick.specialistId) {
                  return;
                }
                setBusy(true);
                setMessage('');
                try {
                  await api.specialistBlockSpaSlot(token, {
                    startAt: payload.startAt,
                    endAt: payload.endAt,
                    note: payload.note,
                  });
                  setWaitlistPick(null);
                  setMessage('Время закрыто для записи');
                  await reload();
                } catch (err) {
                  setMessage(
                    err instanceof Error ? err.message : 'Не удалось закрыть',
                  );
                  throw err;
                } finally {
                  setBusy(false);
                }
              }
            : undefined
        }
      />

      <SpaBookingEditDialog
        open={Boolean(selectedBooking && !selectedBooking.busy)}
        booking={selectedBooking}
        services={services}
        boardBookings={board?.bookings}
        busy={busy}
        onClose={() => setSelectedBooking(null)}
        onSave={saveBookingCard}
        onCancel={cancelBookingCard}
      />
    </div>
  );
}

export default function SpecialistSchedulePage() {
  return (
    <Suspense fallback={<p className="text-sm text-slate-400">Загрузка…</p>}>
      <SpecialistScheduleInner />
    </Suspense>
  );
}
