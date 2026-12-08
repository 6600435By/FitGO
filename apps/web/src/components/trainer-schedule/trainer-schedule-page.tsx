'use client';

import type { TrainerCalendarEvent } from '@fitgo/shared-types';
import {
  Button,
  DateStrip,
  PageHeader,
  SegmentedControl,
  SeatsMeter,
  SkeletonCard,
} from '@fitgo/forma-ui';
import { addDays, format, parseISO } from 'date-fns';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookingControlPanel } from '@/components/booking-control/booking-control-panel';
import { FormaMonthNav } from '@/components/trainer-shell/forma-month-nav';
import { useTrainerUiV2 } from '@/components/trainer-shell/trainer-ui-v2';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import {
  createTrainerBookingControlApi,
  trainerDeletePtBookingFromControl,
} from '@/lib/trainer-booking-control-api';
import { AddTrainingDialog } from './add-training-dialog';
import { AssignClientDialog } from './assign-client-dialog';
import { BookingActionSheet } from './booking-action-sheet';
import { defaultCalendarDate } from './calendar-period';
import { type ScheduleTypeFilter } from './calendar-utils';
import {
  computeDayFreeHint,
  formatFreeHours,
} from './day-free-hint';
import {
  DraftSlotSheet,
  PublishScheduleBar,
} from './publish-schedule-bar';
import { ReserveSheet } from './reserve-sheet';
import { SeriesSheet } from './series-sheet';
import { dateKey } from './schedule-grid';
import type { ScheduleView } from './schedule-grid';
import { ScheduleLegend } from './schedule-legend';
import { ScheduleToolbar, shiftDateByView } from './schedule-toolbar';
import { ScheduleTypeFilterBar } from './schedule-type-filter';
import { SplitSessionSheet } from './split-session-sheet';
import { TrainerCalendar } from './trainer-calendar';
import { useTrainerCalendar } from './use-trainer-calendar';
import { WorkScheduleSheet } from './work-schedule-sheet';

function LegacyEventDialog({
  event,
  onClose,
  onCancelBooking,
}: {
  event: TrainerCalendarEvent;
  onClose: () => void;
  onCancelBooking: (bookingId: string) => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center">
      <div className="card w-full max-w-sm space-y-3">
        <h3 className="font-semibold">{event.title}</h3>
        {event.kind === 'PERSONAL' && event.bookingId ? (
          <button
            type="button"
            onClick={() => {
              onCancelBooking(event.bookingId!);
              onClose();
            }}
            className="btn-secondary w-full text-red-400"
          >
            Отменить запись
          </button>
        ) : null}
        <button type="button" onClick={onClose} className="btn-secondary w-full">
          Закрыть
        </button>
      </div>
    </div>
  );
}

export function TrainerSchedulePage() {
  const forma = useTrainerUiV2();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [date, setDate] = useState(() => {
    const raw = searchParams.get('date');
    if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return parseISO(`${raw}T12:00:00`);
    }
    return defaultCalendarDate();
  });
  const [view, setView] = useState<ScheduleView>(() => {
    const v = searchParams.get('view');
    if (v === 'day' || v === 'week') return v;
    return typeof window !== 'undefined' && window.innerWidth < 640
      ? 'day'
      : 'week';
  });

  const syncUrl = useCallback(
    (nextDate: Date, nextView: ScheduleView) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set('date', format(nextDate, 'yyyy-MM-dd'));
      params.set('view', nextView);
      const clientId = searchParams.get('clientId');
      if (clientId) params.set('clientId', clientId);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const updateDate = useCallback(
    (next: Date) => {
      setDate(next);
      syncUrl(next, view);
    },
    [syncUrl, view],
  );

  const updateView = useCallback(
    (next: ScheduleView) => {
      setView(next);
      syncUrl(date, next);
    },
    [date, syncUrl],
  );
  const [filter, setFilter] = useState<ScheduleTypeFilter>('all');
  const [showCancelled, setShowCancelled] = useState(false);
  const [showWorkSchedule, setShowWorkSchedule] = useState(false);
  const [showAddTraining, setShowAddTraining] = useState(false);
  const [showAddSplit, setShowAddSplit] = useState(false);
  const [assignAt, setAssignAt] = useState<string | null>(null);
  const [reserveAt, setReserveAt] = useState<string | null>(null);
  const [showSeries, setShowSeries] = useState(false);
  const [clients, setClients] = useState<
    Array<{
      id: string;
      firstName: string;
      lastName: string;
      phone?: string;
      externalId?: string | null;
    }>
  >([]);
  const [selectedEvent, setSelectedEvent] = useState<TrainerCalendarEvent | null>(
    null,
  );
  const [openSession, setOpenSession] = useState<{
    sessionKey: string;
    from: string;
    to: string;
  } | null>(null);
  const [draftSlot, setDraftSlot] = useState<TrainerCalendarEvent | null>(null);
  const panelApi = useMemo(() => createTrainerBookingControlApi(), []);

  const {
    events,
    availabilityBlocks,
    draftBlockCount,
    publishSummary,
    loading,
    error,
    period,
    reload,
  } = useTrainerCalendar(date, view);

  useEffect(() => {
    const manageId = searchParams.get('manage');
    if (!manageId || loading) return;
    const hit = events.find(
      (e) =>
        e.kind === 'PERSONAL' &&
        e.bookingId === manageId,
    );
    if (hit) {
      setSelectedEvent(hit);
      const params = new URLSearchParams(searchParams.toString());
      params.delete('manage');
      router.replace(
        `${pathname}${params.toString() ? `?${params.toString()}` : ''}`,
        { scroll: false },
      );
    }
  }, [events, loading, searchParams, pathname, router]);

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    api
      .trainerClients(token)
      .then((list) =>
        setClients(
          list.map((c) => ({
            id: c.id,
            firstName: c.firstName,
            lastName: c.lastName,
            phone: c.phone,
            externalId: c.externalId,
          })),
        ),
      )
      .catch(() =>
        api
          .trainerMessageRecipients(token)
          .then(setClients)
          .catch(() =>
            api.trainerDashboard(token).then((d) => setClients(d.clients)),
          ),
      );
  }, []);

  const dateStripDays = useMemo(() => {
    const start = addDays(date, -3);
    return Array.from({ length: 14 }, (_, i) => {
      const d = addDays(start, i);
      const key = format(d, 'yyyy-MM-dd');
      const count = events.filter(
        (e) => format(new Date(e.startAt), 'yyyy-MM-dd') === key,
      ).length;
      const hasDraft = availabilityBlocks.some(
        (b) =>
          b.status === 'DRAFT' &&
          b.kind === 'OPEN' &&
          format(new Date(b.startAt), 'yyyy-MM-dd') === key,
      );
      return {
        key,
        count: count || undefined,
        highlight: count > 0 || hasDraft,
      };
    });
  }, [date, events, availabilityBlocks]);

  const dayHint = useMemo(
    () => computeDayFreeHint(date, availabilityBlocks, events),
    [date, availabilityBlocks, events],
  );

  const [publishBusy, setPublishBusy] = useState(false);

  const openAssignForDay = () => {
    if (dayHint.firstFreeSlotStart) {
      setAssignAt(dayHint.firstFreeSlotStart);
      return;
    }
    setShowAddTraining(true);
  };

  const publishDayDrafts = async () => {
    if (dayHint.draftIds.length === 0) return;
    const token = getToken();
    if (!token) return;
    setPublishBusy(true);
    try {
      const dayStart = new Date(date);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(date);
      dayEnd.setHours(23, 59, 59, 999);
      await api.trainerPublishSchedule(
        token,
        dayStart.toISOString(),
        dayEnd.toISOString(),
        dayHint.draftIds,
      );
      await reload();
    } catch (err) {
      window.alert(
        err instanceof Error ? err.message : 'Не удалось открыть клиентам',
      );
    } finally {
      setPublishBusy(false);
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    const token = getToken();
    if (!token) return;
    await api.trainerUpdatePersonalBooking(token, bookingId, {
      action: 'cancel',
    });
    reload();
  };

  const handleMoveBooking = async (
    event: TrainerCalendarEvent,
    newStartAt: string,
  ) => {
    const token = getToken();
    if (!token || !event.bookingId) return;
    try {
      await api.trainerUpdatePersonalBooking(token, event.bookingId, {
        startAt: newStartAt,
        seriesScope: 'one',
      });
      await reload();
    } catch (err) {
      window.alert(
        err instanceof Error ? err.message : 'Не удалось перенести запись',
      );
    }
  };

  const handleSelectEvent = (event: TrainerCalendarEvent) => {
    if (event.kind === 'DRAFT_SLOT' && forma) {
      setDraftSlot(event);
      return;
    }
    if (event.kind === 'OPEN_SLOT' && forma) {
      setAssignAt(event.startAt);
      return;
    }
    if (
      (event.kind === 'HOLD_SLOT' || event.kind === 'PERSONAL_BLOCK') &&
      event.blockId &&
      forma
    ) {
      const token = getToken();
      if (!token) return;
      void api.trainerDeleteScheduleHold(token, event.blockId).then(reload);
      return;
    }
    if (event.kind === 'GROUP' && event.sessionKey) {
      const eventDay = format(parseISO(event.startAt), 'yyyy-MM-dd');
      setOpenSession({
        sessionKey: event.sessionKey,
        from: eventDay,
        to: eventDay,
      });
      return;
    }
    if (event.kind === 'SPLIT') {
      setSelectedEvent(event);
      return;
    }
    setSelectedEvent(event);
  };

  return (
    <div className={forma ? 'space-y-4 pb-8' : 'space-y-4 pb-8'}>
      {forma ? (
        <div className="space-y-3">
          <PageHeader title="Расписание" />
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button size="sm" className="w-full sm:w-auto" onClick={() => setShowAddTraining(true)}>
              Записать
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="w-full sm:w-auto"
              onClick={() => setShowAddSplit(true)}
            >
              Сплит
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="w-full sm:w-auto"
              onClick={() => setReserveAt(new Date(date).toISOString())}
            >
              Резерв
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="w-full sm:w-auto"
              onClick={() => setShowSeries(true)}
            >
              Серия
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="w-full sm:w-auto"
              onClick={() => setShowWorkSchedule(true)}
            >
              Время
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold sm:text-2xl">Расписание</h2>
            <p className="mt-1 text-sm text-slate-400">
              Групповые занятия из 1С и персональные тренировки FitGO
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowAddTraining(true)}
              className="btn-primary shrink-0 text-sm"
            >
              + Добавить тренировку
            </button>
            <button
              type="button"
              onClick={() => setShowAddSplit(true)}
              className="btn-secondary shrink-0 text-sm"
            >
              Сплит
            </button>
            <button
              type="button"
              onClick={() => setShowWorkSchedule(true)}
              className="btn-secondary shrink-0 text-sm"
            >
              Время вне дежурства
            </button>
          </div>
        </div>
      )}

      {forma ? (
        <>
          <div className="space-y-2">
            <FormaMonthNav value={date} onChange={updateDate} />
            <DateStrip
              days={dateStripDays}
              value={format(date, 'yyyy-MM-dd')}
              onChange={(key) => updateDate(new Date(`${key}T12:00:00`))}
            />
            <div className="rounded-2xl border border-white/10 bg-ink-raised px-3 py-2.5">
              {dayHint.allocatedMin <= 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-zinc-400">
                    На этот день время не указано
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setShowWorkSchedule(true)}
                    >
                      Указать время
                    </Button>
                    <Button size="sm" onClick={openAssignForDay}>
                      Записать
                    </Button>
                  </div>
                </div>
              ) : dayHint.freeMin <= 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-zinc-300">
                    Свободного времени нет
                  </p>
                  <Button size="sm" onClick={openAssignForDay}>
                    Записать
                  </Button>
                </div>
              ) : dayHint.hasUnpublished ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-zinc-300">
                    Свободно {formatFreeHours(dayHint.freeMin)}
                    {dayHint.allocatedMin > dayHint.freeMin
                      ? ` из ${formatFreeHours(dayHint.allocatedMin)}`
                      : ''}
                    {' · '}
                    <span className="text-zinc-500">клиенты пока не видят</span>
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={openAssignForDay}>
                      Записать
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={publishBusy}
                      onClick={() => void publishDayDrafts()}
                    >
                      Открыть клиентам
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-zinc-300">
                    Свободно {formatFreeHours(dayHint.freeMin)}
                    {' · '}
                    <span className="text-zinc-500">
                      клиенты могут записаться
                    </span>
                  </p>
                  <Button size="sm" onClick={openAssignForDay}>
                    Записать
                  </Button>
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
            <SegmentedControl<ScheduleTypeFilter>
              layoutId="sched-filter"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'Все' },
                { value: 'personal', label: 'ПТ' },
                { value: 'group', label: 'ГП' },
              ]}
            />
            <SegmentedControl<ScheduleView>
              layoutId="sched-view"
              value={view}
              onChange={updateView}
              options={[
                { value: 'day', label: 'День' },
                { value: 'week', label: 'Неделя' },
                { value: 'month', label: 'Месяц' },
              ]}
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
            <input
              type="checkbox"
              className="rounded border-white/20 bg-ink-elevated"
              checked={showCancelled}
              onChange={(e) => setShowCancelled(e.target.checked)}
            />
            Отмены
          </label>
        </>
      ) : (
        <>
          <ScheduleToolbar
            date={date}
            view={view}
            onDateChange={updateDate}
            onViewChange={updateView}
            onPrev={() => updateDate(shiftDateByView(date, view, -1))}
            onNext={() => updateDate(shiftDateByView(date, view, 1))}
          />
          <div className="flex flex-wrap items-center gap-3">
            <ScheduleTypeFilterBar value={filter} onChange={setFilter} />
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-400">
              <input
                type="checkbox"
                className="rounded border-slate-600 bg-slate-900"
                checked={showCancelled}
                onChange={(e) => setShowCancelled(e.target.checked)}
              />
              Отмены
            </label>
          </div>
        </>
      )}

      <ScheduleLegend />

      {error ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          {error}
        </p>
      ) : null}

      {loading ? (
        forma ? (
          <SkeletonCard lines={6} />
        ) : (
          <div className="flex justify-center py-16">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-fitgo-500 border-t-transparent" />
          </div>
        )
      ) : (
        <>
          {forma && filter !== 'personal'
            ? events
                .filter((e) => e.kind === 'GROUP' && e.capacity != null)
                .slice(0, 3)
                .map((e) => (
                  <div
                    key={`seats-${e.id}`}
                    className="flex items-center justify-between rounded-2xl border border-white/10 bg-ink-elevated px-3 py-2"
                  >
                    <span className="truncate text-sm text-zinc-200">
                      {e.title}
                    </span>
                    <SeatsMeter booked={e.booked ?? 0} capacity={e.capacity ?? 0} />
                  </div>
                ))
            : null}
          <TrainerCalendar
            events={events}
            filter={filter}
            showCancelled={showCancelled}
            view={view}
            date={date}
            availabilityBlocks={availabilityBlocks}
            onNavigate={setDate}
            onViewChange={setView}
            onSelectEvent={handleSelectEvent}
            onManageEvent={
              forma
                ? (event) => {
                    if (
                      (event.kind === 'PERSONAL' && event.bookingId) ||
                      (event.kind === 'SPLIT' && event.splitSessionId)
                    ) {
                      setSelectedEvent(event);
                    }
                  }
                : undefined
            }
            onMoveBooking={forma ? handleMoveBooking : undefined}
          />
        </>
      )}

      {!forma ? (
        <PublishScheduleBar
          draftBlockCount={draftBlockCount}
          periodStart={period.periodStart}
          periodEnd={period.periodEnd}
          selectedDate={date}
          summary={publishSummary}
          availabilityBlocks={availabilityBlocks}
          events={events}
          onPublished={reload}
        />
      ) : null}

      {draftSlot && forma ? (
        <DraftSlotSheet
          blockId={draftSlot.blockId || draftSlot.id}
          startAt={draftSlot.startAt}
          onClose={() => setDraftSlot(null)}
          onPublished={reload}
          onAssign={() => {
            setAssignAt(draftSlot.startAt);
            setDraftSlot(null);
          }}
        />
      ) : null}

      {showWorkSchedule ? (
        <WorkScheduleSheet
          periodStart={period.periodStart}
          periodEnd={period.periodEnd}
          availabilityBlocks={availabilityBlocks}
          onClose={() => setShowWorkSchedule(false)}
          onUpdated={reload}
        />
      ) : null}

      {showAddTraining ? (
        <AddTrainingDialog
          clients={clients}
          defaultDate={dateKey(date)}
          onClose={() => setShowAddTraining(false)}
          onAdded={reload}
        />
      ) : null}

      {showAddSplit ? (
        <SplitSessionSheet
          clients={clients}
          defaultDate={dateKey(date)}
          onClose={() => setShowAddSplit(false)}
          onSaved={reload}
        />
      ) : null}

      {assignAt ? (
        <AssignClientDialog
          startAt={assignAt}
          clients={clients}
          onClose={() => setAssignAt(null)}
          onAssigned={reload}
        />
      ) : null}

      {reserveAt ? (
        <ReserveSheet
          startAt={reserveAt}
          clients={clients}
          onClose={() => setReserveAt(null)}
          onSaved={reload}
        />
      ) : null}

      {showSeries ? (
        <SeriesSheet
          clients={clients}
          defaultDate={dateKey(date)}
          onClose={() => setShowSeries(false)}
          onSaved={reload}
        />
      ) : null}

      {selectedEvent && selectedEvent.kind === 'SPLIT' ? (
        <SplitSessionSheet
          clients={clients}
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
          onSaved={reload}
        />
      ) : null}

      {selectedEvent && forma && selectedEvent.kind === 'PERSONAL' ? (
        <BookingActionSheet
          event={selectedEvent}
          clients={clients}
          onClose={() => setSelectedEvent(null)}
          onChanged={reload}
        />
      ) : null}

      {selectedEvent &&
      selectedEvent.kind !== 'SPLIT' &&
      !(forma && selectedEvent.kind === 'PERSONAL') ? (
        <LegacyEventDialog
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
          onCancelBooking={handleCancelBooking}
        />
      ) : null}

      {openSession ? (
        <BookingControlPanel
          key={openSession.sessionKey}
          api={panelApi}
          canResolve={false}
          canMarkAttendance={false}
          canTrainerSeen
          canApproveGroup
          approvalActor="performer"
          canBulkApprove={false}
          canReturnApproval={false}
          canManagerRework={false}
          canExcludePayroll={false}
          canViewHallPhotos
          detailOnly
          initialSessionKey={openSession.sessionKey}
          initialFrom={openSession.from}
          initialTo={openSession.to}
          deletePtBooking={trainerDeletePtBookingFromControl}
          onDetailClose={() => {
            setOpenSession(null);
            void reload();
          }}
        />
      ) : null}
    </div>
  );
}
