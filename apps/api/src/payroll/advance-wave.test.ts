/**
 * Run: cd apps/api && npx ts-node --transpile-only -r tsconfig-paths/register src/payroll/advance-wave.test.ts
 */
import assert from 'node:assert/strict';
import {
  advanceHalfInsideMonth,
  isFullCalendarMonth,
  payProfileForAdvanceHalf,
  payProfileForCalculation,
  resolveFixedAdvanceMinor,
  resolvePayoutFormSplit,
  settlementMonthInsideAdvanceHalf,
  settlementRemainderMinor,
  shouldDropPeriodLockOnSettlementReopen,
  splitAdvanceWave,
  trainerPayFlags,
  type StaffPayProfile,
} from '@fitgo/shared-types';

{
  const a = splitAdvanceWave({ accrualMinor: 100_000, cardAdvanceMinor: 10_000 });
  assert.equal(a.earnedMinor, 100_000);
  assert.equal(a.cardMinor, 10_000);
  assert.equal(a.cashMinor, 90_000);
}

{
  // Accrual below card → pay the card amount, cash 0 (not card + accrual).
  const b = splitAdvanceWave({ accrualMinor: 50_000, cardAdvanceMinor: 100_000 });
  assert.equal(b.earnedMinor, 100_000);
  assert.equal(b.cardMinor, 100_000);
  assert.equal(b.cashMinor, 0);
}

{
  const c = splitAdvanceWave({ accrualMinor: 150_000, cardAdvanceMinor: 10_000 });
  assert.equal(c.earnedMinor, 150_000);
  assert.equal(c.cardMinor, 10_000);
  assert.equal(c.cashMinor, 140_000);
}

{
  const d = splitAdvanceWave({ accrualMinor: 0, cardAdvanceMinor: 0 });
  assert.equal(d.earnedMinor, 0);
  assert.equal(d.cardMinor, 0);
  assert.equal(d.cashMinor, 0);
}

{
  // Settlement 15th: earned − advance fact (card+cash), not accrued totalMinor.
  const monthEarned = 500_000;
  const advanceFact = 100_000;
  const r = settlementRemainderMinor({
    earnedMinor: monthEarned,
    advancePaidFactMinor: advanceFact,
    carryInMinor: 0,
  });
  assert.equal(r.totalMinor, 400_000);
  assert.equal(r.payableMinor, 400_000);
}

{
  // Fact over accrued: deduct what was actually paid; old carry once.
  const r = settlementRemainderMinor({
    earnedMinor: 244_000,
    advancePaidFactMinor: 126_500,
    carryInMinor: -547,
  });
  assert.equal(r.totalMinor, 117_500);
  assert.equal(r.payableMinor, 116_953);
}

{
  // Amend advance fact upward → settlement «к выплате» shrinks (live remainder).
  const before = settlementRemainderMinor({
    earnedMinor: 300_000,
    advancePaidFactMinor: 100_000,
    carryInMinor: 0,
  });
  const after = settlementRemainderMinor({
    earnedMinor: 300_000,
    advancePaidFactMinor: 130_000,
    carryInMinor: 0,
  });
  assert.equal(before.payableMinor, 200_000);
  assert.equal(after.payableMinor, 170_000);
  // Gap vs previously paid settlement card+cash (e.g. paid 200k, now owe 170k).
  const paidSettlementFact = 200_000;
  assert.equal(after.payableMinor - paidSettlementFact, -30_000);
}

{
  // PAID amend: gap drives re-confirm selection (payable − card − cash).
  const payable = 150_653;
  const card = 0;
  const cash = 150_653;
  assert.equal(payable - (card + cash), 0);
  const afterBonus = 160_653;
  assert.equal(afterBonus - (card + cash), 10_000);
}

{
  // SPA / anyone with оклад: advance accrues services/hours only — оклад stays 0
  // on the 25th and is paid in full on the 15th (not half in advance).
  const spaServicesHalf = 80_000;
  const monthlyOklad = 200_000;
  const advanceAccrualWithoutOklad = spaServicesHalf; // skipMonthlyOklad
  const cardAdvance = 50_000;
  const advanceWave = splitAdvanceWave({
    accrualMinor: advanceAccrualWithoutOklad,
    cardAdvanceMinor: cardAdvance,
  });
  assert.equal(advanceWave.earnedMinor, 80_000);
  const settlementEarned = monthlyOklad + 160_000; // full month services
  const settlementTotal = Math.max(
    0,
    settlementEarned - advanceWave.earnedMinor,
  );
  assert.equal(settlementTotal, 280_000);
}

{
  const flags = trainerPayFlags({
    roles: ['TRAINER'],
    groupPrograms: true,
    trainerStaff: true,
    trainerReformers: true,
    trainerGroupsSet: true,
  });
  const profile: StaffPayProfile = {
    track: 'GROUP_TRAINER',
    groupSessionRateMinor: 2000,
    fixedAdvanceMinor: 15_000,
    byTrack: {
      GROUP_TRAINER: {
        track: 'GROUP_TRAINER',
        groupSessionRateMinor: 2000,
        fixedAdvanceMinor: 15_000,
      },
      PT: {
        track: 'PT',
        ptPercentTiers: [{ minSessions: 0, percent: 50 }],
        fixedAdvanceMinor: 15_000,
      },
      REFORMER: {
        track: 'REFORMER',
        reformerPersonalPercent: 40,
        fixedAdvanceMinor: 15_000,
      },
    },
  };
  const advance = payProfileForAdvanceHalf(profile, flags);
  assert.ok(advance);
  const tracks = Object.keys(advance!.byTrack ?? {});
  assert.ok(tracks.includes('GROUP_TRAINER'));
  assert.equal(tracks.includes('REFORMER'), false);
  assert.equal(tracks.includes('PT'), false);
}

{
  // GP-only: advance stored on PT slice must still resolve from raw profile.
  // payProfileForCalculation drops PT when GROUP_TRAINER exists — that used to
  // zero the card column for everyone except ADMIN (non-trainers skip the filter).
  const profile: StaffPayProfile = {
    track: 'GROUP_TRAINER',
    groupSessionRateMinor: 2000,
    byTrack: {
      GROUP_TRAINER: {
        track: 'GROUP_TRAINER',
        groupSessionRateMinor: 2000,
      },
      PT: {
        track: 'PT',
        ptPercentTiers: [{ minSessions: 0, percent: 50 }],
        fixedAdvanceMinor: 12_000,
      },
    },
  };
  const flags = trainerPayFlags({
    roles: ['TRAINER'],
    groupPrograms: true,
    trainerStaff: false,
    trainerGroupsSet: true,
  });
  const filtered = payProfileForCalculation(profile, flags);
  assert.equal(
    resolveFixedAdvanceMinor(filtered, ['TRAINER']),
    0,
    'filtered profile loses PT advance (documents the bug)',
  );
  assert.equal(
    resolveFixedAdvanceMinor(profile, ['TRAINER']),
    12_000,
    'raw profile keeps card advance for GP trainers',
  );
}

{
  assert.equal(
    resolveFixedAdvanceMinor(
      {
        track: 'ADMIN',
        fixedAdvanceMinor: 10_000,
        byTrack: { ADMIN: { track: 'ADMIN', fixedAdvanceMinor: 10_000 } },
      },
      ['ADMIN'],
    ),
    10_000,
  );
  assert.equal(
    resolveFixedAdvanceMinor(
      {
        track: 'SPA',
        fixedAdvanceMinor: 8_000,
        byTrack: { SPA: { track: 'SPA', fixedAdvanceMinor: 8_000 } },
      },
      ['SPECIALIST'],
    ),
    8_000,
  );
}

{
  const profile = resolvePayoutFormSplit({
    kind: 'ADVANCE_HALF',
    payableMinor: 100_000,
    fixedAdvanceMinor: 10_000,
  });
  assert.equal(profile.cardMinor, 10_000);
  assert.equal(profile.cashMinor, 90_000);
  assert.equal(profile.manual, false);

  const settlement = resolvePayoutFormSplit({
    kind: 'MONTH_SETTLEMENT',
    payableMinor: 50_000,
    fixedAdvanceMinor: 10_000,
  });
  assert.equal(settlement.cardMinor, 0);
  assert.equal(settlement.cashMinor, 50_000);
  assert.equal(settlement.manual, false);

  const draft = resolvePayoutFormSplit({
    kind: 'ADVANCE_HALF',
    payableMinor: 100_000,
    fixedAdvanceMinor: 10_000,
    saved: {
      status: 'DRAFT',
      cardTransferMinor: 15_000,
      actualCashMinor: 20_000,
    },
  });
  assert.equal(draft.cardMinor, 15_000);
  assert.equal(draft.cashMinor, 20_000);
  assert.equal(draft.manual, true);

  const paid = resolvePayoutFormSplit({
    kind: 'ADVANCE_HALF',
    payableMinor: 100_000,
    fixedAdvanceMinor: 10_000,
    saved: {
      status: 'PAID',
      cardTransferMinor: 15_000,
      actualCashMinor: 85_000,
    },
  });
  assert.equal(paid.cardMinor, 15_000);
  assert.equal(paid.cashMinor, 85_000);
  assert.equal(paid.manual, false);
}

{
  assert.equal(isFullCalendarMonth('2025-10-01', '2025-10-31'), true);
  assert.equal(isFullCalendarMonth('2025-02-01', '2025-02-28'), true);
  assert.equal(isFullCalendarMonth('2024-02-01', '2024-02-29'), true);
  assert.equal(isFullCalendarMonth('2025-10-01', '2025-10-15'), false);
  assert.equal(isFullCalendarMonth('2025-10-02', '2025-10-31'), false);

  const half = advanceHalfInsideMonth('2025-10-01', '2025-10-31');
  assert.deepEqual(half, { from: '2025-10-01', to: '2025-10-15' });
  assert.equal(advanceHalfInsideMonth('2025-10-01', '2025-10-15'), null);

  const full = settlementMonthInsideAdvanceHalf('2025-10-01', '2025-10-15');
  assert.deepEqual(full, { from: '2025-10-01', to: '2025-10-31' });
  assert.equal(
    settlementMonthInsideAdvanceHalf('2025-10-01', '2025-10-31'),
    null,
  );
}

{
  assert.equal(
    shouldDropPeriodLockOnSettlementReopen({
      settlementFrom: '2025-10-01',
      settlementTo: '2025-10-31',
      paidAdvances: [],
    }),
    true,
  );
  assert.equal(
    shouldDropPeriodLockOnSettlementReopen({
      settlementFrom: '2025-10-01',
      settlementTo: '2025-10-31',
      paidAdvances: [{ periodFrom: '2025-10-01', periodTo: '2025-10-15' }],
    }),
    true,
  );
  assert.equal(
    shouldDropPeriodLockOnSettlementReopen({
      settlementFrom: '2025-10-01',
      settlementTo: '2025-10-31',
      paidAdvances: [{ periodFrom: '2025-10-01', periodTo: '2025-10-31' }],
    }),
    false,
  );
}

console.log('advance-wave.test.ts: ok');
