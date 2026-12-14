import assert from 'node:assert/strict';
import {
  isPayoutOverTolerance,
  PAYOUT_OVERPAY_TOLERANCE_MINOR,
  resolveSettlementCarryInMinor,
} from './payroll';

{
  assert.equal(PAYOUT_OVERPAY_TOLERANCE_MINOR, 15_00);
  assert.equal(isPayoutOverTolerance(100_00, 115_00), false);
  assert.equal(isPayoutOverTolerance(100_00, 115_01), true);
  assert.equal(isPayoutOverTolerance(100_00, 100_00), false);
  assert.equal(isPayoutOverTolerance(100_00, 90_00), false);
}

{
  // Fresh wave: prior PAID carryOut, ignore live balance when they differ.
  assert.equal(
    resolveSettlementCarryInMinor({
      liveBalanceMinor: 50_00,
      existing: null,
      priorSettlementCarryOutMinor: 970_03,
    }),
    970_03,
  );
}

{
  // No prior PAID settlement → 0 (not live balance / draft snap).
  assert.equal(
    resolveSettlementCarryInMinor({
      liveBalanceMinor: 580_00,
      existing: null,
      priorSettlementCarryOutMinor: null,
    }),
    0,
  );
}

{
  // Draft snap ignored — use prior PAID carryOut (October closed at 0).
  assert.equal(
    resolveSettlementCarryInMinor({
      liveBalanceMinor: 0,
      existing: { carryInMinor: -123_25, carryOutMinor: 152_56 },
      priorSettlementCarryOutMinor: 0,
    }),
    0,
  );
}

{
  // Prior underpay kept even when draft snap was something else.
  assert.equal(
    resolveSettlementCarryInMinor({
      liveBalanceMinor: 155_22,
      existing: { carryInMinor: -5_03, carryOutMinor: 0 },
      priorSettlementCarryOutMinor: 155_22,
    }),
    155_22,
  );
}

{
  // Prior overpay (negative) applied from last PAID settlement.
  assert.equal(
    resolveSettlementCarryInMinor({
      liveBalanceMinor: 0,
      existing: { carryInMinor: 0, carryOutMinor: 0 },
      priorSettlementCarryOutMinor: -196_00,
    }),
    -196_00,
  );
}

console.log('payroll-payout-guards: ok');
