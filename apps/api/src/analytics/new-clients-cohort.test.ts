/**
 * Run: cd apps/api && npx ts-node --transpile-only -r tsconfig-paths/register src/analytics/new-clients-cohort.test.ts
 */
import assert from 'node:assert/strict';
import { isAllsportsPartnerProductName } from '@fitgo/shared-types';
import {
  addCalendarDays,
  buildNewClientsCohort,
  conversionPct,
  daysBetween,
  median,
  type CohortRegistration,
  type CohortSale,
  type CohortVisit,
} from './new-clients-cohort';

assert.equal(
  isAllsportsPartnerProductName('Allsports БИОИМПЕДАНС'),
  true,
);
assert.equal(isAllsportsPartnerProductName('Allsports РЕФОРМЕР'), true);
assert.equal(isAllsportsPartnerProductName('Олл спортс Allsports'), true);
assert.equal(
  isAllsportsPartnerProductName('олл спортс Allsports гупповое'),
  true,
);
assert.equal(isAllsportsPartnerProductName('VIP Безлимит'), false);

function d(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

function reg(
  id: string,
  registeredAt: string,
  extra?: Partial<CohortRegistration>,
): CohortRegistration {
  return {
    clientExternalId: id,
    registeredAt: d(registeredAt),
    clientName: `Client ${id}`,
    phone: extra?.phone ?? null,
    source: extra?.source ?? null,
    channel: extra?.channel ?? null,
    authorExternalId: extra?.authorExternalId ?? null,
    authorName: extra?.authorName ?? null,
    clubUnitId:
      extra && 'clubUnitId' in extra ? extra.clubUnitId : 'unit-1',
  };
}

assert.equal(daysBetween(d('2026-01-01'), d('2026-01-01')), 0);
assert.equal(daysBetween(d('2026-01-01'), d('2026-01-31')), 30);
assert.equal(addCalendarDays(d('2026-01-01'), 30).getDate(), 31);

assert.equal(median([1, 3, 2]), 2);
assert.equal(median([1, 2]), 1.5);
assert.equal(median([]), null);

{
  const asOf = d('2026-03-01');
  const sales: CohortSale[] = [
    {
      clientExternalId: 'a',
      soldAt: d('2026-01-01'),
      amount: 0,
      segment: 'membership',
    },
    {
      clientExternalId: 'a',
      soldAt: d('2026-01-01'),
      amount: 100,
      segment: 'shop',
    },
  ];
  const r = buildNewClientsCohort({
    registrations: [reg('a', '2026-01-01')],
    sales,
    visits: [],
    asOf,
  });
  assert.equal(r.purchasedAny, 1);
  assert.equal(r.purchasedMembership, 0);
  assert.equal(r.firstPurchaseBySegment[0]?.segment, 'shop');
  assert.equal(
    r.daysToPurchaseBuckets.find((b) => b.key === 'same_day')?.count,
    1,
  );
}

{
  const r = buildNewClientsCohort({
    registrations: [reg('a', '2026-01-01')],
    sales: [
      {
        clientExternalId: 'a',
        soldAt: d('2026-01-02'),
        amount: 5,
        segment: 'shop',
      },
      {
        clientExternalId: 'a',
        soldAt: d('2026-01-10'),
        amount: 200,
        segment: 'membership',
      },
    ],
    visits: [],
    asOf: d('2026-03-01'),
  });
  assert.equal(r.purchasedAny, 1);
  assert.equal(r.purchasedMembership, 1);
  assert.equal(r.medianDaysToPurchase, 1);
}

{
  // old: age 45d (≥30 matured); new: age 5d (immature)
  const r = buildNewClientsCohort({
    registrations: [reg('old', '2025-12-06'), reg('new', '2026-01-15')],
    sales: [
      {
        clientExternalId: 'old',
        soldAt: d('2025-12-10'),
        amount: 100,
        segment: 'membership',
      },
    ],
    visits: [],
    asOf: d('2026-01-20'),
  });
  assert.equal(r.registered, 2);
  assert.equal(r.immature30, 1);
  assert.equal(r.matured30, 1);
  assert.equal(r.purchasedMembershipMatured30, 1);
  assert.equal(
    conversionPct(r.purchasedMembershipMatured30, r.matured30),
    100,
  );
}

{
  const r = buildNewClientsCohort({
    registrations: [reg('a', '2026-02-01')],
    sales: [
      {
        clientExternalId: 'a',
        soldAt: d('2026-01-15'),
        amount: 100,
        segment: 'membership',
      },
    ],
    visits: [],
    asOf: d('2026-03-01'),
  });
  assert.equal(r.purchasedAny, 0);
  assert.equal(r.purchasedMembership, 0);
}

{
  // Purchase after period end but before asOf (today) still counts.
  const r = buildNewClientsCohort({
    registrations: [reg('a', '2026-01-05')],
    sales: [
      {
        clientExternalId: 'a',
        soldAt: d('2026-02-01'),
        amount: 100,
        segment: 'membership',
      },
    ],
    visits: [],
    asOf: d('2026-02-15'),
  });
  assert.equal(r.purchasedAny, 1);
  assert.equal(r.purchasedMembership, 1);
  assert.equal(r.medianDaysToPurchase, 27);
}

{
  // Purchase on day 91 → after_90 bucket among matured.
  const r = buildNewClientsCohort({
    registrations: [reg('a', '2025-10-01')],
    sales: [
      {
        clientExternalId: 'a',
        soldAt: d('2025-12-31'),
        amount: 100,
        segment: 'shop',
      },
    ],
    visits: [],
    asOf: d('2026-02-01'),
  });
  const days = daysBetween(d('2025-10-01'), d('2025-12-31'));
  assert.ok(days > 90);
  assert.equal(
    r.daysToPurchaseBuckets.find((b) => b.key === 'after_90')?.count,
    1,
  );
  assert.equal(
    r.daysToPurchaseBuckets.find((b) => b.key === '31_90')?.count,
    0,
  );
}

{
  const visits: CohortVisit[] = [
    { clientExternalId: 'a', visitAt: d('2026-01-01') },
    { clientExternalId: 'a', visitAt: d('2026-02-01') },
    { clientExternalId: 'b', visitAt: d('2026-01-01') },
    { clientExternalId: 'b', visitAt: d('2026-01-20') },
  ];
  const r = buildNewClientsCohort({
    registrations: [reg('a', '2026-01-01'), reg('b', '2026-01-01')],
    sales: [],
    visits,
    asOf: d('2026-04-01'),
  });
  assert.equal(r.returned30, 1);
}

{
  // Retention 30: visit only on registration day → not retained at day 30.
  const rSilent = buildNewClientsCohort({
    registrations: [reg('a', '2026-01-01')],
    sales: [],
    visits: [{ clientExternalId: 'a', visitAt: d('2026-01-01') }],
    asOf: d('2026-03-01'),
  });
  assert.equal(rSilent.retained30, 0);

  // Visit in window before day 30 → retained.
  const rActive = buildNewClientsCohort({
    registrations: [reg('a', '2026-01-01')],
    sales: [],
    visits: [
      { clientExternalId: 'a', visitAt: d('2026-01-01') },
      { clientExternalId: 'a', visitAt: d('2026-01-25') },
    ],
    asOf: d('2026-03-01'),
  });
  assert.equal(rActive.retained30, 1);

  // Active membership snapshot → retained without late visit.
  const rMem = buildNewClientsCohort({
    registrations: [reg('a', '2026-01-01')],
    sales: [],
    visits: [{ clientExternalId: 'a', visitAt: d('2026-01-01') }],
    asOf: d('2026-03-01'),
    activeMemberships: [{ clientExternalId: 'a' }],
  });
  assert.equal(rMem.retained30, 1);
}

{
  const r = buildNewClientsCohort({
    registrations: [
      reg('a', '2026-01-01', { phone: '375291111111' }),
      reg('b', '2026-01-02', { phone: '375291111111' }),
      reg('c', '2026-01-03', { phone: '375292222222' }),
      reg('d', '2026-01-04', { phone: '375293333333', clubUnitId: null }),
    ],
    sales: [
      {
        clientExternalId: 'c',
        soldAt: d('2026-01-04'),
        amount: 50,
        segment: 'shop',
      },
      {
        clientExternalId: 'd',
        soldAt: d('2026-01-05'),
        amount: 10,
        segment: 'shop',
      },
    ],
    visits: [
      { clientExternalId: 'c', visitAt: d('2026-01-03') },
      // d: purchase but no visit → both? no, only no_visit
    ],
    asOf: d('2026-03-01'),
  });
  const a = r.callbackList.find((x) => x.clientExternalId === 'a');
  assert.ok(a);
  assert.equal(a!.duplicatePhone, true);
  assert.deepEqual(a!.reasons, ['no_visit', 'no_purchase']);
  assert.equal(
    r.callbackList.some((x) => x.clientExternalId === 'c'),
    false,
  );
  const dRow = r.callbackList.find((x) => x.clientExternalId === 'd');
  assert.ok(dRow);
  assert.deepEqual(dRow!.reasons, ['no_visit']);
  assert.equal(r.withoutUnit, 1);
  assert.equal(r.callbackTotal, r.callbackList.length);
}

{
  const r = buildNewClientsCohort({
    registrations: [
      reg('a', '2026-01-01', { source: 'Instagram', authorName: 'Ann' }),
      reg('b', '2026-01-02', { source: 'Instagram', authorName: 'Bob' }),
      reg('c', '2026-01-03', { authorName: 'Ann' }),
    ],
    sales: [
      {
        clientExternalId: 'a',
        soldAt: d('2026-01-05'),
        amount: 100,
        segment: 'membership',
      },
    ],
    visits: [],
    asOf: d('2026-03-01'),
  });
  assert.equal(r.bySource.find((s) => s.key === 'Instagram')?.registered, 2);
  assert.equal(r.byAuthor.find((s) => s.key === 'Ann')?.purchasedMembership, 1);
}

{
  // Zero Allsports partner sale → visit + purchase, not membership, not callback.
  const r = buildNewClientsCohort({
    registrations: [reg('stolyarova', '2026-12-01')],
    sales: [
      {
        clientExternalId: 'stolyarova',
        soldAt: d('2026-12-07'),
        amount: 0,
        segment: 'unclassified',
        productName: 'олл спортс Allsports групповое',
      },
    ],
    visits: [],
    asOf: d('2026-12-16'),
  });
  assert.equal(r.purchasedAny, 1);
  assert.equal(r.purchasedMembership, 0);
  assert.equal(r.purchasedAllsports, 1);
  assert.equal(r.visited, 1);
  assert.equal(r.callbackTotal, 0);
  assert.equal(r.firstPurchaseBySegment[0]?.segment, 'allsports_partner');
  assert.equal(r.firstPurchaseBySegment[0]?.label, 'Allsports (партнёр)');
  assert.deepEqual(r.callbackReasonCounts, {
    noVisit: 0,
    noPurchase: 0,
    both: 0,
  });
}

{
  // Random zero gift without Allsports tokens must not count as purchase.
  const r = buildNewClientsCohort({
    registrations: [reg('x', '2026-12-01')],
    sales: [
      {
        clientExternalId: 'x',
        soldAt: d('2026-12-02'),
        amount: 0,
        segment: 'spa',
        productName: 'Пробный массаж беспл.',
      },
    ],
    visits: [],
    asOf: d('2026-12-16'),
  });
  assert.equal(r.purchasedAny, 0);
  assert.equal(r.visited, 0);
  assert.equal(r.callbackTotal, 1);
  assert.deepEqual(r.callbackReasonCounts, {
    noVisit: 0,
    noPurchase: 0,
    both: 1,
  });
}

{
  // Paid shop first, then Allsports zero → still visit + purchasedAllsports.
  const r = buildNewClientsCohort({
    registrations: [reg('y', '2026-12-01')],
    sales: [
      {
        clientExternalId: 'y',
        soldAt: d('2026-12-02'),
        amount: 15,
        segment: 'shop',
        productName: 'Вода',
      },
      {
        clientExternalId: 'y',
        soldAt: d('2026-12-05'),
        amount: 0,
        segment: 'unclassified',
        productName: 'Allsports РЕФОРМЕР',
      },
    ],
    visits: [],
    asOf: d('2026-12-16'),
  });
  assert.equal(r.purchasedAny, 1);
  assert.equal(r.purchasedAllsports, 1);
  assert.equal(r.visited, 1);
  assert.equal(r.callbackTotal, 0);
  assert.equal(r.firstPurchaseBySegment[0]?.segment, 'shop');
}

console.log('new-clients-cohort.test.ts: ok');
