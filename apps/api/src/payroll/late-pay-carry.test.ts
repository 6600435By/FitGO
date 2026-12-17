import assert from 'node:assert/strict';
import type { PayrollCarryLine, WorkUnit } from '@fitgo/shared-types';
import {
  carryLinesFromLatePayUnits,
  coverLatePayWithPayment,
  latePayEarnSumMinor,
  mergeCarryLines,
  ordinaryPayableForCover,
  parseCarryLines,
  settlePaidCarryOutMinor,
} from './late-pay-carry';
import { isPriorPeriodLatePayUnit } from './spa-payroll-debt';

function line(
  partial: Partial<PayrollCarryLine> & Pick<PayrollCarryLine, 'id' | 'earnMinor'>,
): PayrollCarryLine {
  return {
    kind: 'PT',
    visitDay: '2026-10-10',
    paidDay: '2026-11-05',
    serviceName: 'Занятие с тренером 60р.',
    clientName: 'Клиент',
    ...partial,
  };
}

{
  // Equality 1: one percent — late unit detected; visit≠pay months; one line id.
  const units: WorkUnit[] = [
    {
      id: 'ptlate:abc',
      kind: 'PT',
      performerId: 'p1',
      title: 'Занятие · визит 2026-10-10',
      occurredAt: '2026-11-05T12:00:00.000Z',
      quantity: 1,
      priceMinor: 18000,
      earnMinor: 10800,
      trustBand: 'GREEN',
      trustResolution: 'NONE',
      payrollTrusted: true,
      latePayPriorPeriod: true,
      visitDay: '2026-10-10',
      paidDay: '2026-11-05',
      saleOccurredAt: '2026-10-10T12:00:00.000Z',
      saleExternalId: 'abc',
      clientName: 'Тест',
    },
  ];
  assert.equal(isPriorPeriodLatePayUnit(units[0]!, '2026-11-01'), true);
  const late = carryLinesFromLatePayUnits(units, '2026-11-01');
  assert.equal(late.length, 1);
  assert.equal(latePayEarnSumMinor(late), 10800);
  // Same UUID not doubled when merged with itself.
  assert.equal(mergeCarryLines(late, late).length, 1);
}

{
  // Equality 2: к выплате = ordinary − аванс(in total) + lines; orphan pennies kept.
  // totalMinor = earned − advance (no carry). Late 10800 inside earned.
  const totalMinor = 163286 + 10800; // ordinary month + late
  const latePaySum = 10800;
  const carryInLines = [] as PayrollCarryLine[];
  const split = ordinaryPayableForCover({
    totalMinor,
    latePaySumMinor: latePaySum,
    carryInMinor: 0,
    carryInLinesSumMinor: 0,
  });
  assert.equal(split.ordinaryPayableMinor, 163286);
  assert.equal(split.paidCreditMinor, 0);

  const late = [line({ id: 'late:abc', earnMinor: 10800 })];
  const covered = coverLatePayWithPayment({
    ordinaryPayableMinor: split.ordinaryPayableMinor,
    lines: late,
    paidMinor: 163210, // covers ordinary short by 76
  });
  assert.equal(covered.orphanMinor, 76);
  assert.equal(covered.uncoveredLines.length, 1);
  assert.equal(covered.uncoveredLines[0]!.earnMinor, 10800);
  assert.equal(covered.carryOutMinor, 10800 + 76);
  // Payable check: ordinary + lines = total; each line once.
  assert.equal(
    split.ordinaryPayableMinor + latePayEarnSumMinor(late),
    totalMinor,
  );
}

{
  // Orphan carry-in (копейки without client) is ordinary, not overpay.
  const split = ordinaryPayableForCover({
    totalMinor: 10000,
    latePaySumMinor: 0,
    carryInMinor: 76,
    carryInLinesSumMinor: 0,
  });
  assert.equal(split.ordinaryPayableMinor, 10076);
  const covered = coverLatePayWithPayment({
    ordinaryPayableMinor: split.ordinaryPayableMinor,
    lines: [],
    paidMinor: 10076,
  });
  assert.equal(covered.carryOutMinor, 0);
  assert.equal(covered.orphanMinor, 0);
}

{
  // Named carry-in lines are NOT folded into ordinary (no double cover).
  const lines = [line({ id: 'a', earnMinor: 10800 })];
  const split = ordinaryPayableForCover({
    totalMinor: 50000,
    latePaySumMinor: 0,
    carryInMinor: 10876,
    carryInLinesSumMinor: 10800,
  });
  assert.equal(split.ordinaryPayableMinor, 50000 + 76);
  const covered = coverLatePayWithPayment({
    ordinaryPayableMinor: split.ordinaryPayableMinor,
    lines,
    paidMinor: 50000 + 10876,
  });
  assert.equal(covered.uncoveredLines.length, 0);
  assert.equal(covered.carryOutMinor, 0);
}

{
  // Prior overpay credits paid (does not invent underpay orphan).
  const split = ordinaryPayableForCover({
    totalMinor: 10000,
    latePaySumMinor: 0,
    carryInMinor: -200,
    carryInLinesSumMinor: 0,
  });
  assert.equal(split.ordinaryPayableMinor, 10000);
  assert.equal(split.paidCreditMinor, 200);
  const covered = coverLatePayWithPayment({
    ordinaryPayableMinor: split.ordinaryPayableMinor,
    lines: [],
    paidMinor: 9800 + split.paidCreditMinor,
  });
  assert.equal(covered.carryOutMinor, 0);
}

{
  // Equality 3: partial cover → uncovered lines + orphan remain.
  const lines = [
    line({ id: 'a', visitDay: '2026-10-01', earnMinor: 5000 }),
    line({ id: 'b', visitDay: '2026-10-15', earnMinor: 6000 }),
  ];
  const covered = coverLatePayWithPayment({
    ordinaryPayableMinor: 10000,
    lines,
    paidMinor: 13000,
  });
  // ordinary 10000 covered; 3000 left → reduces first line to 2000
  assert.equal(covered.uncoveredLines.length, 2);
  assert.equal(covered.uncoveredLines[0]!.id, 'a');
  assert.equal(covered.uncoveredLines[0]!.earnMinor, 2000);
  assert.equal(covered.uncoveredLines[1]!.earnMinor, 6000);
  assert.equal(covered.carryOutMinor, 8000);
}

{
  // Full cover → empty lines, zero carry.
  const covered = coverLatePayWithPayment({
    ordinaryPayableMinor: 1000,
    lines: [line({ id: 'x', earnMinor: 500 })],
    paidMinor: 1500,
  });
  assert.equal(covered.uncoveredLines.length, 0);
  assert.equal(covered.carryOutMinor, 0);
  assert.equal(covered.orphanMinor, 0);
}

{
  // Overpay after covering everything → negative carry, no fake clients.
  const covered = coverLatePayWithPayment({
    ordinaryPayableMinor: 1000,
    lines: [line({ id: 'x', earnMinor: 500 })],
    paidMinor: 1600,
  });
  assert.equal(covered.uncoveredLines.length, 0);
  assert.equal(covered.carryOutMinor, -100);
}

{
  // Equality 4: visit-month demotion must not invent overpay on stored PAID.
  assert.equal(
    settlePaidCarryOutMinor({
      storedCarryOutMinor: 64,
      liveCarryOutMinor: -10736,
    }),
    64,
  );
  assert.equal(
    settlePaidCarryOutMinor({
      storedCarryOutMinor: 64,
      liveCarryOutMinor: 10876,
    }),
    10876,
  );
  // Re-settle with same stored when live still "overpays" keeps stored — no
  // second copy of lines into next month via negative→positive flip.
  assert.equal(
    settlePaidCarryOutMinor({
      storedCarryOutMinor: 10800,
      liveCarryOutMinor: -10800,
    }),
    10800,
  );
}

{
  // mergeCarryLines does not double-count same id.
  const merged = mergeCarryLines(
    [line({ id: 'same', earnMinor: 100 })],
    [line({ id: 'same', earnMinor: 200 })],
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0]!.earnMinor, 200);
}

{
  const parsed = parseCarryLines([
    {
      id: 'z',
      kind: 'SPA',
      visitDay: '2026-09-01',
      paidDay: '2026-11-02',
      serviceName: 'Массаж',
      earnMinor: 1300,
    },
    { id: '', earnMinor: 1 },
  ]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]!.kind, 'SPA');
}

console.log('late-pay-carry.test.ts: ok');
