/**
 * Run: cd apps/api && npx ts-node --transpile-only -r tsconfig-paths/register src/analytics/finance-analytics.rules.test.ts
 */
import assert from 'node:assert/strict';
import {
  aggregateExpenseRows,
  buildFinanceInsights,
  buildWaterfall,
  fotSharePct,
  mergeFinanceSettings,
  resolveExpenseMeta,
  usnEstimateMinor,
} from './finance-analytics.rules';

assert.equal(usnEstimateMinor(100_000_00, 6), 6_000_00);
assert.equal(usnEstimateMinor(0, 6), 0);
assert.equal(usnEstimateMinor(100_00, 0), 0);

const { settings, settingsAreDefault } = mergeFinanceSettings(null);
assert.equal(settings.usnRatePct, 6);
assert.equal(settings.fotShareWarnPct, 45);
assert.equal(settings.fotShareCriticalPct, 55);
assert.equal(settingsAreDefault, true);

const merged = mergeFinanceSettings({ usnRatePct: 5 });
assert.equal(merged.settings.usnRatePct, 5);
assert.equal(merged.settingsAreDefault, false);

const wf = buildWaterfall({
  revenueMinor: 100_000_00,
  fotMinor: 40_000_00,
  clubExpensesMinor: 20_000_00,
  reimbursableMinor: 1_000_00,
  usnRatePct: 6,
  belowResultMinor: 5_000_00,
});
assert.equal(wf.afterFotMinor, 60_000_00);
assert.equal(wf.usnMinor, 6_000_00);
assert.equal(wf.resultMinor, 34_000_00);
assert.equal(wf.belowResultMinor, 5_000_00);
assert.equal(wf.usnEstimate, true);

assert.equal(fotSharePct(45_000_00, 100_000_00), 45);
assert.equal(fotSharePct(0, 0), 0);

const rent = resolveExpenseMeta({
  code: 'rent',
  customName: null,
  customBucket: null,
  customReimbursable: null,
});
assert.equal(rent.label, 'Аренда');
assert.equal(rent.bucket, 'club_cost');
assert.equal(rent.reimbursable, false);

const benefits = resolveExpenseMeta({
  code: 'benefits_sick',
  customName: null,
  customBucket: null,
  customReimbursable: null,
});
assert.equal(benefits.reimbursable, true);
assert.equal(benefits.bucket, 'club_cost');

const dividends = resolveExpenseMeta({
  code: 'dividends',
  customName: null,
  customBucket: null,
  customReimbursable: null,
});
assert.equal(dividends.bucket, 'below_result');

const custom = resolveExpenseMeta({
  code: null,
  customName: 'Клининг',
  customBucket: 'club_cost',
  customReimbursable: false,
});
assert.equal(custom.label, 'Клининг');

const agg = aggregateExpenseRows(
  [
    {
      key: 'rent',
      label: 'Аренда',
      bucket: 'club_cost',
      reimbursable: false,
      amountMinor: 12_000_00,
    },
    {
      key: 'benefits_sick',
      label: 'Пособия и больничные',
      bucket: 'club_cost',
      reimbursable: true,
      amountMinor: 1_057_70,
    },
  ],
  new Map([
    ['rent', 8_500_00],
    ['benefits_sick', 0],
  ]),
  'club_cost',
);
const rentRow = agg.find((r) => r.key === 'rent');
assert.ok(rentRow);
assert.equal(rentRow!.amountMinor, 12_000_00);
assert.equal(rentRow!.entryCount, 1);
assert.ok(agg.some((r) => r.key === 'water' && r.amountMinor === 0));

const insightsCritical = buildFinanceInsights({
  settings,
  settingsAreDefault: true,
  revenueMinor: 100_000_00,
  revenueDeltaPct: -20,
  fotMinor: 60_000_00,
  fotSharePct: 60,
  fotShareDeltaPct: 5,
  fotPaidMinor: 10_000_00,
  refundsMinor: 100_00,
  refundsDeltaPct: 5,
  debtMinor: 1000_00,
  debtDeltaPct: 5,
  resultAfterFotMinor: 40_000_00,
  resultAfterFotDeltaPct: -10,
  directions: [
    {
      key: 'pt',
      label: 'ПТ',
      revenueMinor: 5_000_00,
      costMinor: 8_000_00,
      resultMinor: -3_000_00,
    },
  ],
  segmentDeltas: [{ label: 'Абонементы', deltaPct: -18 }],
});
assert.ok(insightsCritical.length <= 8);
assert.ok(insightsCritical.some((i) => i.severity === 'critical'));
assert.equal(insightsCritical[0]?.severity, 'critical');

const insightsOk = buildFinanceInsights({
  settings,
  settingsAreDefault: false,
  revenueMinor: 100_000_00,
  revenueDeltaPct: 12,
  fotMinor: 35_000_00,
  fotSharePct: 35,
  fotShareDeltaPct: -3,
  fotPaidMinor: 34_000_00,
  refundsMinor: 0,
  refundsDeltaPct: 0,
  debtMinor: 0,
  debtDeltaPct: 0,
  resultAfterFotMinor: 65_000_00,
  resultAfterFotDeltaPct: 15,
  directions: [],
  segmentDeltas: [],
});
assert.ok(insightsOk.some((i) => i.severity === 'success'));

console.log('finance-analytics.rules.test.ts: ok');
