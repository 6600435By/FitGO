import assert from 'node:assert/strict';
import {
  isOneShotSalePaymentBasis,
  isPaidVisitGroupSession,
  resolveGroupSessionRateMinor,
  resolvePaidVisitGroupEarnMinor,
  resolvePtPercent,
  sumPaidVisitGroupSaleBaseMinor,
  DEFAULT_GROUP_RATE_TIERS,
  DEFAULT_PT_TIERS,
} from './staff-pay';

{
  assert.equal(
    isPaidVisitGroupSession({ title: 'Делай тело' }),
    true,
  );
  assert.equal(
    isPaidVisitGroupSession({ title: 'Делай тело (Тренажерный зал)' }),
    true,
  );
  assert.equal(
    isPaidVisitGroupSession({ title: 'делай  тело' }),
    true,
  );
  assert.equal(
    isPaidVisitGroupSession({ title: 'Тренажерный зал' }),
    false,
  );
  assert.equal(
    isPaidVisitGroupSession({ title: 'Йога утро' }),
    false,
  );
  assert.equal(
    isPaidVisitGroupSession({ title: 'АСД Лабс' }),
    false,
  );
}

{
  assert.equal(isOneShotSalePaymentBasis('Продажа 3896 от 15.12.2026'), true);
  assert.equal(isOneShotSalePaymentBasis('продажа 12'), true);
  assert.equal(
    isOneShotSalePaymentBasis('Членство "VIP" 65958 от 01.01.2026'),
    false,
  );
  assert.equal(
    isOneShotSalePaymentBasis('Пакет услуг "10 ПТ (50р.)" 72019 от 01.01.2026'),
    false,
  );
  assert.equal(isOneShotSalePaymentBasis(''), false);
  assert.equal(isOneShotSalePaymentBasis(null), false);
}

{
  // 3×30 BYN attended one-shot sales → base 9000 minor; 50% → 4500.
  const members = [
    {
      attendance: 'ATTENDED',
      paymentBasis: 'Продажа 1 от 15.12.2026',
      unitPriceMinor: 3000,
    },
    {
      attendance: 'ATTENDED',
      paymentBasis: 'Продажа 2 от 15.12.2026',
      unitPriceMinor: 3000,
    },
    {
      attendance: 'ATTENDED',
      paymentBasis: 'Продажа 3 от 15.12.2026',
      unitPriceMinor: 3000,
    },
    // No-show — excluded
    {
      attendance: 'NO_SHOW',
      paymentBasis: 'Продажа 4 от 15.12.2026',
      unitPriceMinor: 3000,
    },
    // Membership — excluded
    {
      attendance: 'ATTENDED',
      paymentBasis: 'Членство "VIP" 1 от 01.01.2026',
      unitPriceMinor: 5000,
    },
  ];
  const base = sumPaidVisitGroupSaleBaseMinor(members);
  assert.equal(base, 9000);
  const earned = resolvePaidVisitGroupEarnMinor({
    priceMinor: base,
    ptSessionCountInMonth: 0,
    tiers: DEFAULT_PT_TIERS,
  });
  assert.equal(earned.ratePercent, 50);
  assert.equal(earned.earnMinor, 4500);
}

{
  // Ladder step from real PT volume — paid-visit heads do not add to count.
  const pctAt100 = resolvePtPercent(100, DEFAULT_PT_TIERS);
  const pctAt101 = resolvePtPercent(101, DEFAULT_PT_TIERS);
  assert.equal(pctAt100, 50);
  assert.equal(pctAt101, 60);
  const earned = resolvePaidVisitGroupEarnMinor({
    priceMinor: 9000,
    ptSessionCountInMonth: 101,
  });
  assert.equal(earned.ratePercent, 60);
  assert.equal(earned.earnMinor, 5400);
}

{
  // Hall GYM tiers stay 0 — paid-visit must not fall back to room matrix.
  const hall = resolveGroupSessionRateMinor(2, 'GYM', DEFAULT_GROUP_RATE_TIERS);
  assert.equal(hall, 0);
  const earned = resolvePaidVisitGroupEarnMinor({
    priceMinor: 6000,
    ptSessionCountInMonth: 0,
  });
  assert.equal(earned.earnMinor, 3000);
  assert.notEqual(earned.earnMinor, hall);
}

{
  assert.equal(
    resolvePaidVisitGroupEarnMinor({
      priceMinor: 0,
      ptSessionCountInMonth: 50,
    }).earnMinor,
    0,
  );
}

{
  // Without staff/club slice payroll passes volume 0 → first default step 50%.
  const earned = resolvePaidVisitGroupEarnMinor({
    priceMinor: 6000,
    ptSessionCountInMonth: 0,
    tiers: DEFAULT_PT_TIERS,
  });
  assert.equal(earned.ratePercent, 50);
  assert.equal(earned.earnMinor, 3000);
}

console.log('paid-visit-group.test.ts: ok');
