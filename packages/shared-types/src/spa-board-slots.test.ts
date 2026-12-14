/**
 * SPA client :00/:30 grid + soft reserve snap.
 * Run: npx tsx --test packages/shared-types/src/spa-board-slots.test.ts
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeSpaFreeWindows,
  defaultSpaTimeBlockRange,
  findSpaFreeWindowAt,
  isSpaStaffTimeBlock,
  isSpaTimeBlock,
  listRoundSpaClientSlots,
  snapSpaClientReserveEnd,
  SPA_BOOKING_EXCLUDE_TIME_BLOCK,
  SPA_TIME_BLOCK_ALIAS,
  SPA_TIME_BLOCK_GUEST_NAME,
} from './spa-board-slots';

/** Minsk wall time → UTC ms (Minsk = UTC+3). */
function minsk(isoLocal: string): number {
  return new Date(`${isoLocal}+03:00`).getTime();
}

describe('snapSpaClientReserveEnd', () => {
  it('leaves exact :00 and :30 unchanged', () => {
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:00:00')), minsk('2026-11-11T10:00:00'));
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:30:00')), minsk('2026-11-11T10:30:00'));
  });

  it('snaps :05–:25 to :30 same hour', () => {
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:05:00')), minsk('2026-11-11T10:30:00'));
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:20:00')), minsk('2026-11-11T10:30:00'));
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:25:00')), minsk('2026-11-11T10:30:00'));
  });

  it('snaps :35–:55 to :00 next hour', () => {
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:35:00')), minsk('2026-11-11T11:00:00'));
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:50:00')), minsk('2026-11-11T11:00:00'));
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:55:00')), minsk('2026-11-11T11:00:00'));
  });
});

describe('listRoundSpaClientSlots', () => {
  const shift = {
    startMs: minsk('2026-11-11T10:00:00'),
    endMs: minsk('2026-11-11T18:00:00'),
  };
  const nowBefore = minsk('2026-11-11T09:00:00');

  it('offers only :00 and :30 on an empty shift', () => {
    const slots = listRoundSpaClientSlots({
      workBands: [shift],
      bookings: [],
      durationMin: 60,
      nowMs: nowBefore,
      rangeStartMs: shift.startMs,
      rangeEndMs: shift.endMs,
    });
    assert.equal(slots[0]?.startMs, minsk('2026-11-11T10:00:00'));
    assert.equal(slots[1]?.startMs, minsk('2026-11-11T10:30:00'));
    assert.equal(slots[2]?.startMs, minsk('2026-11-11T11:00:00'));
    assert.ok(slots.every((s) => {
      const m = new Date(s.startMs + 3 * 3600_000).getUTCMinutes();
      return m === 0 || m === 30;
    }));
  });

  it('after end 10:20 next client start is 10:30', () => {
    const slots = listRoundSpaClientSlots({
      workBands: [shift],
      bookings: [
        {
          startMs: minsk('2026-11-11T09:30:00'),
          endMs: minsk('2026-11-11T10:20:00'),
        },
      ],
      durationMin: 60,
      nowMs: nowBefore,
      rangeStartMs: shift.startMs,
      rangeEndMs: shift.endMs,
    });
    assert.equal(slots[0]?.startMs, minsk('2026-11-11T10:30:00'));
    assert.ok(
      !slots.some((s) => s.startMs === minsk('2026-11-11T10:00:00')),
    );
  });

  it('after end 10:40 slot 10:30 is taken; next is 11:00', () => {
    const slots = listRoundSpaClientSlots({
      workBands: [shift],
      bookings: [
        {
          startMs: minsk('2026-11-11T09:45:00'),
          endMs: minsk('2026-11-11T10:40:00'),
        },
      ],
      durationMin: 60,
      nowMs: nowBefore,
      rangeStartMs: shift.startMs,
      rangeEndMs: shift.endMs,
    });
    assert.ok(
      !slots.some((s) => s.startMs === minsk('2026-11-11T10:30:00')),
    );
    assert.equal(slots[0]?.startMs, minsk('2026-11-11T11:00:00'));
  });

  it('ceils shift start off the half-hour to the next :00/:30', () => {
    const slots = listRoundSpaClientSlots({
      workBands: [
        {
          startMs: minsk('2026-11-11T10:15:00'),
          endMs: minsk('2026-11-11T14:00:00'),
        },
      ],
      bookings: [],
      durationMin: 60,
      nowMs: nowBefore,
      rangeStartMs: minsk('2026-11-11T10:00:00'),
      rangeEndMs: minsk('2026-11-11T14:00:00'),
    });
    assert.equal(slots[0]?.startMs, minsk('2026-11-11T10:30:00'));
  });

  it('booking ending on :30 allows the next start at that :30', () => {
    const slots = listRoundSpaClientSlots({
      workBands: [shift],
      bookings: [
        {
          startMs: minsk('2026-11-11T09:30:00'),
          endMs: minsk('2026-11-11T10:30:00'),
        },
      ],
      durationMin: 55,
      nowMs: nowBefore,
      rangeStartMs: shift.startMs,
      rangeEndMs: shift.endMs,
    });
    assert.equal(slots[0]?.startMs, minsk('2026-11-11T10:30:00'));
  });
});

describe('staff free window includes soft client reserve', () => {
  it('shows свободно from real endAt 10:20 (inside client reserve to 10:30)', () => {
    const shift = {
      startMs: minsk('2026-11-11T10:00:00'),
      endMs: minsk('2026-11-11T18:00:00'),
    };
    const windows = computeSpaFreeWindows(
      [shift],
      [
        {
          startMs: minsk('2026-11-11T10:00:00'),
          endMs: minsk('2026-11-11T10:20:00'),
        },
      ],
      15,
    );
    assert.equal(windows[0]?.startMs, minsk('2026-11-11T10:20:00'));
    assert.equal(snapSpaClientReserveEnd(minsk('2026-11-11T10:20:00')), minsk('2026-11-11T10:30:00'));

    const clientSlots = listRoundSpaClientSlots({
      workBands: [shift],
      bookings: [
        {
          startMs: minsk('2026-11-11T10:00:00'),
          endMs: minsk('2026-11-11T10:20:00'),
        },
      ],
      durationMin: 60,
      nowMs: minsk('2026-11-11T09:00:00'),
      rangeStartMs: shift.startMs,
      rangeEndMs: shift.endMs,
    });
    assert.equal(clientSlots[0]?.startMs, minsk('2026-11-11T10:30:00'));
    assert.ok(windows[0]!.startMs < clientSlots[0]!.startMs);
  });
});

describe('isSpaStaffTimeBlock', () => {
  it('matches only the staff alias, not a polluted guestName', () => {
    assert.equal(
      isSpaStaffTimeBlock({ guestAlias: SPA_TIME_BLOCK_ALIAS }),
      true,
    );
    assert.equal(
      isSpaStaffTimeBlock({ guestAlias: null }),
      false,
    );
    assert.equal(
      isSpaTimeBlock({
        guestAlias: null,
        guestName: SPA_TIME_BLOCK_GUEST_NAME,
      }),
      true,
    );
    assert.equal(
      isSpaStaffTimeBlock({
        guestAlias: null,
        guestName: SPA_TIME_BLOCK_GUEST_NAME,
      } as { guestAlias?: string | null }),
      false,
    );
  });
});

describe('SPA_BOOKING_EXCLUDE_TIME_BLOCK', () => {
  it('uses NOT+AND so null guestAlias is kept (SQL three-valued logic)', () => {
    // Shape must stay NOT-top-level (spreads collide with OR/AND elsewhere)
    // and must not be `NOT: { guestAlias: alias }` (drops NULL rows in PG).
    assert.deepEqual(SPA_BOOKING_EXCLUDE_TIME_BLOCK, {
      NOT: {
        AND: [
          { guestAlias: { not: null } },
          { guestAlias: SPA_TIME_BLOCK_ALIAS },
        ],
      },
    });
    assert.equal(
      'OR' in SPA_BOOKING_EXCLUDE_TIME_BLOCK ||
        'AND' in SPA_BOOKING_EXCLUDE_TIME_BLOCK,
      false,
    );
  });
});

describe('defaultSpaTimeBlockRange', () => {
  it('closes a short gap (≤2h) in full', () => {
    const window = {
      startMs: minsk('2026-11-11T11:00:00'),
      endMs: minsk('2026-11-11T12:30:00'),
    };
    assert.deepEqual(defaultSpaTimeBlockRange(window), window);
    assert.deepEqual(
      defaultSpaTimeBlockRange(window, minsk('2026-11-11T11:15:00')),
      window,
    );
  });

  it('on a long empty shift defaults to 60 min from snapped click', () => {
    const window = {
      startMs: minsk('2026-11-11T10:00:00'),
      endMs: minsk('2026-11-11T18:00:00'),
    };
    assert.deepEqual(
      defaultSpaTimeBlockRange(window, minsk('2026-11-11T14:07:00')),
      {
        startMs: minsk('2026-11-11T14:00:00'),
        endMs: minsk('2026-11-11T15:00:00'),
      },
    );
  });

  it('caps default end at window end near shift close', () => {
    const window = {
      startMs: minsk('2026-11-11T10:00:00'),
      endMs: minsk('2026-11-11T18:00:00'),
    };
    assert.deepEqual(
      defaultSpaTimeBlockRange(window, minsk('2026-11-11T17:30:00')),
      {
        startMs: minsk('2026-11-11T17:00:00'),
        endMs: minsk('2026-11-11T18:00:00'),
      },
    );
  });

  it('findSpaFreeWindowAt returns the containing gap', () => {
    const windows = computeSpaFreeWindows(
      [
        {
          startMs: minsk('2026-11-11T10:00:00'),
          endMs: minsk('2026-11-11T18:00:00'),
        },
      ],
      [
        {
          startMs: minsk('2026-11-11T12:00:00'),
          endMs: minsk('2026-11-11T13:00:00'),
        },
      ],
    );
    const hit = findSpaFreeWindowAt(
      windows,
      minsk('2026-11-11T14:00:00'),
    );
    assert.equal(hit?.startMs, minsk('2026-11-11T13:00:00'));
    assert.equal(hit?.endMs, minsk('2026-11-11T18:00:00'));
    assert.equal(
      findSpaFreeWindowAt(windows, minsk('2026-11-11T12:30:00')),
      null,
    );
  });
});
