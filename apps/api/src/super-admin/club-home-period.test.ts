/**
 * Run: cd apps/api && npx ts-node --transpile-only -r tsconfig-paths/register src/super-admin/club-home-period.test.ts
 */
import assert from 'node:assert/strict';
import { resolveClubHomePeriod } from './club-home-period';

const now = new Date('2026-12-10T12:00:00+03:00');

{
  const r = resolveClubHomePeriod({}, now);
  assert.equal(r.period.preset, 'mtd');
  assert.equal(r.period.from, '2026-12-01');
  assert.equal(r.period.to, '2026-12-10');
  assert.equal(r.period.status, 'open');
  assert.deepEqual(r.compares.find((c) => c.key === 'prev'), {
    key: 'prev',
    from: '2026-11-01',
    to: '2026-11-10',
    label: r.compares.find((c) => c.key === 'prev')!.label,
  });
  assert.equal(r.compares.find((c) => c.key === 'yoy')?.from, '2025-12-01');
  assert.equal(r.compares.find((c) => c.key === 'yoy')?.to, '2025-12-10');
  assert.deepEqual(r.fullPrevMonth, {
    from: '2026-11-01',
    to: '2026-11-30',
  });
  console.log('ok: mtd');
}

{
  const r = resolveClubHomePeriod({ month: '2026-11' }, now);
  assert.equal(r.period.from, '2026-11-01');
  assert.equal(r.period.to, '2026-11-30');
  assert.equal(r.period.status, 'closed');
  assert.equal(r.compares.find((c) => c.key === 'prev')?.from, '2026-10-01');
  assert.equal(r.compares.find((c) => c.key === 'prev')?.to, '2026-10-31');
  assert.equal(r.fullPrevMonth, null);
  console.log('ok: closed month');
}

{
  const r = resolveClubHomePeriod({ preset: 'ytd' }, now);
  assert.equal(r.period.from, '2026-01-01');
  assert.equal(r.period.to, '2026-12-10');
  assert.deepEqual(
    r.compares.map((c) => c.key),
    ['yoy'],
  );
  console.log('ok: ytd');
}

{
  const r = resolveClubHomePeriod(
    { from: '2026-11-01', to: '2026-11-10' },
    now,
  );
  assert.equal(r.period.preset, 'custom');
  assert.equal(r.compares.find((c) => c.key === 'prev')?.from, '2026-10-22');
  assert.equal(r.compares.find((c) => c.key === 'prev')?.to, '2026-10-31');
  console.log('ok: custom');
}

console.log('club-home-period: all passed');
