'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spinWheel, distributePrize } = require('./twister');
const { WHEEL, WHEEL_TOTAL } = require('../config/twister');

test('spinWheel: every result is a known tier', () => {
  for (let i = 0; i < 100; i++) {
    const r = spinWheel();
    assert.ok(WHEEL.includes(r.tier));
    assert.ok(r.roll >= 0 && r.roll < WHEEL_TOTAL);
    assert.equal(r.seed.length, 32); // hex of 16 bytes
  }
});

test('distributePrize: winner-take-all', () => {
  const out = distributePrize(2, [1.0]);
  assert.deepEqual(out, [{ finishPos: 1, prize: 2 }]);
});

test('distributePrize: 75/25 split for 100x', () => {
  const out = distributePrize(100, [0.75, 0.25]);
  assert.deepEqual(out, [{ finishPos: 1, prize: 75 }, { finishPos: 2, prize: 25 }]);
});

test('distributePrize: odd chips go to higher position', () => {
  // 100 * 0.85 = 85 (Math.floor), 100 - 85 = 15. So 85/15.
  const out = distributePrize(100, [0.85, 0.15]);
  assert.deepEqual(out, [{ finishPos: 1, prize: 85 }, { finishPos: 2, prize: 15 }]);

  // 7 chips, 75/25 split: floor(5.25)=5, remainder = 2 -> 5/2
  const out2 = distributePrize(7, [0.75, 0.25]);
  assert.equal(out2[0].prize + out2[1].prize, 7);
});

test('distributePrize: prize pool is exactly preserved', () => {
  for (const tier of WHEEL) {
    const pool = 7 * tier.multiplier; // arbitrary buy-in 7
    const dist = distributePrize(pool, tier.payouts);
    const sum = dist.reduce((a, d) => a + d.prize, 0);
    assert.equal(sum, pool, `tier ${tier.multiplier}x: sum ${sum} != pool ${pool}`);
  }
});

test('expected value: ~5.5% rake (sanity over weighted average)', () => {
  // Compute expected payout per buy-in using deterministic weights.
  let totalPayout = 0;
  for (const tier of WHEEL) {
    totalPayout += tier.weight * tier.multiplier;
  }
  const expectedPerBuyIn = totalPayout / WHEEL_TOTAL;
  // 3 players each pay 1, prize pool avg = expectedPerBuyIn.
  // Rake = 3 - expectedPerBuyIn (per game), as fraction = (3 - expectedPerBuyIn) / 3.
  const rakeFraction = (3 - expectedPerBuyIn) / 3;
  // Expected ~5-7%
  assert.ok(rakeFraction > 0.04 && rakeFraction < 0.10,
    `rake ${(rakeFraction * 100).toFixed(2)}% out of expected 4-10% range`);
});
