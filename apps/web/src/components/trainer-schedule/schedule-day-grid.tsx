'use client';

import type { TrainerAvailabilityBlock, TrainerCalendarEvent } from '@fitgo/shared-types';
import { useMemo } from 'react';
import {
  DAY_OFF_WITH_BOOKING_POLICY,
  eventRelationNote,
  eventStateCaption,
  isCancelledCalendarEvent,
} from './event-captions';
import {
  calendarEventBlockClass,
  calendarEventDotClass,
} from './event-kind-styles';
import {
  dateKey,
  formatMinutesLabel,
  generateTimeLabels,
  getDayWorkBounds,
  getDisplayBoundsForDay,
  getEventLayout,
  getOverlapRegions,
  GRID_SLOT_MINUTES,
  minutesFromIso,
  minutesToTime,
  SLOT_HEIGHT_PX,
  topPxFromMinutes,
} from './schedule-grid';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ScheduleDayGrid({
  date,
  events,
  availabilityBlocks,
  onSelectEvent,
  onManageEvent,
}: {
  date: Date;
  events: TrainerCalendarEvent[];
  availabilityBlocks: TrainerAvailabilityBlock[];
  onSelectEvent?: (event: TrainerCalendarEvent) => void;
  onManageEvent?: (event: TrainerCalendarEvent) => void;
}) {
  const dateStr = dateKey(date);

  const dayEvents = useMemo(
    () =>
      events
        .filter((e) => minutesFromIso(dateStr, e.startAt) !== null)
        .sort((a, b) => a.startAt.localeCompare(b.startAt)),
    [events, dateStr],
  );

  const bounds = useMemo(
    () => getDisplayBoundsForDay(dateStr, dayEvents, availabilityBlocks),
    [dayEvents, dateStr, availabilityBlocks],
  );

  const hasDuty = dayEvents.some((e) => e.kind === 'DUTY');
  const hasWorkSchedule =
    hasDuty || getDayWorkBounds(dateStr, availabilityBlocks) !== null;
  const hasLiveBooking = dayEvents.some(
    (e) =>
      (e.kind === 'PERSONAL' || e.kind === 'SPLIT' || e.kind === 'GROUP') &&
      !isCancelledCalendarEvent(e),
  );
  const dayOffWithBooking = !hasWorkSchedule && hasLiveBooking;

  const timeLabels = useMemo(
    () => generateTimeLabels(bounds.start, bounds.end),
    [bounds],
  );

  const gridHeight = timeLabels.length * SLOT_HEIGHT_PX;
  const overlapRegions = useMemo(
    () => getOverlapRegions(dateStr, dayEvents),
    [dateStr, dayEvents],
  );

  if (!hasWorkSchedule && dayEvents.length === 0) {
    return (
      <div className="rounded-xl border border-slate-700/80 bg-slate-900/40 px-4 py-12 text-center">
        <p className="text-slate-400">На этот день время не указано</p>
        <p className="mt-2 text-sm text-slate-500">
          Укажите рабочее время или запишите клиента на любое удобное время.
        </p>
      </div>
    );
  }

  return (
    <div className="max-h-[min(70dvh,720px)] overflow-auto overscroll-contain rounded-xl border border-slate-700/80 bg-slate-900/40 shadow-lg [-webkit-overflow-scrolling:touch]">
      {dayOffWithBooking ? (
        <p className="border-b border-violet-500/25 bg-violet-500/10 px-3 py-2 text-xs text-violet-100">
          {DAY_OFF_WITH_BOOKING_POLICY}
        </p>
      ) : null}
      <div className="flex min-w-[280px]">
        <div className="admin-time-rail sticky left-0 z-20 w-14 shrink-0 border-r border-slate-700/80 bg-slate-900/95">
          <div className="h-[52px] border-b border-slate-700/80" />
          <div className="relative" style={{ height: gridHeight }}>
            {timeLabels.map((m) => (
              <div
                key={m}
                className="absolute right-1.5 text-[10px] text-slate-500"
                style={{
                  top: topPxFromMinutes(m, bounds.start),
                  height: SLOT_HEIGHT_PX,
                }}
              >
                {formatMinutesLabel(m)}
              </div>
            ))}
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <div className="h-[52px] border-b border-slate-700/80 px-3 py-2 text-center">
            <p className="truncate text-sm font-semibold text-slate-100">
              {date.toLocaleDateString('ru-RU', {
                weekday: 'long',
                day: 'numeric',
                month: 'short',
              })}
            </p>
            {hasWorkSchedule ? (
              <p className="text-[10px] text-emerald-400">
                {minutesToTime(bounds.start)} – {minutesToTime(bounds.end)}
              </p>
            ) : dayOffWithBooking ? (
              <p className="text-[10px] text-violet-300">нет смены · запись разрешена</p>
            ) : null}
          </div>

          <div className="relative" style={{ height: gridHeight }}>
            {timeLabels.map((m) => (
              <div
                key={m}
                className="absolute left-0 right-0 border-b border-slate-800/80 bg-slate-900/20"
                style={{
                  top: topPxFromMinutes(m, bounds.start),
                  height: SLOT_HEIGHT_PX,
                }}
              />
            ))}

            {overlapRegions.map((region, idx) => (
              <div
                key={`overlap-${idx}`}
                className="pointer-events-none absolute left-0 right-0 z-[8] bg-orange-500/35 ring-1 ring-inset ring-orange-500/50"
                style={{
                  top: topPxFromMinutes(region.start, bounds.start),
                  height:
                    ((region.end - region.start) / GRID_SLOT_MINUTES) *
                    SLOT_HEIGHT_PX,
                }}
                title="Пересечение по времени"
              />
            ))}

            {dayEvents.map((event) => {
              const layout = getEventLayout(
                dateStr,
                bounds,
                event.startAt,
                event.endAt,
              );
              if (!layout) return null;

              const endMin = minutesFromIso(dateStr, event.endAt);
              const caption = eventStateCaption(event);
              const note = eventRelationNote(event);

              const canManage =
                Boolean(onManageEvent) &&
                ((event.kind === 'PERSONAL' && Boolean(event.bookingId)) ||
                  (event.kind === 'SPLIT' && Boolean(event.splitSessionId)));

              return (
                <div
                  key={event.id}
                  data-event-block
                  className={`absolute left-1 right-1 z-10 overflow-hidden rounded text-left text-[10px] leading-tight shadow-sm ${calendarEventBlockClass(event)}`}
                  style={{ top: layout.top, height: layout.height }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectEvent?.(event);
                    }}
                    className="block h-full w-full px-1.5 py-1 text-left hover:ring-1 hover:ring-slate-500"
                    title={`${event.title} · ${caption}`}
                  >
                    <div className="flex items-center gap-1">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${calendarEventDotClass(event)}`}
                      />
                      <span className="font-semibold">
                        {formatTime(event.startAt)}
                        {endMin !== null ? ` – ${minutesToTime(endMin)}` : ''}
                      </span>
                      {canManage ? (
                        <span
                          role="button"
                          tabIndex={0}
                          className="ml-auto shrink-0 text-[9px] font-medium text-forma-400 underline"
                          onClick={(e) => {
                            e.stopPropagation();
                            onManageEvent?.(event);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.stopPropagation();
                              onManageEvent?.(event);
                            }
                          }}
                        >
                          Изменить
                        </span>
                      ) : null}
                    </div>
                    <span className="block truncate font-medium">
                      {event.title}
                    </span>
                    <span className="block truncate opacity-90">{caption}</span>
                    {note ? (
                      <span className="block truncate opacity-70">{note}</span>
                    ) : null}
                    {event.clientIssue && event.clientIssue !== 'NONE' ? (
                      <span className="block truncate text-amber-300/90">
                        Клиент не в 1С
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
