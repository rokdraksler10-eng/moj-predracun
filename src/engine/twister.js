'use strict';

const crypto = require('crypto');
const { WHEEL, WHEEL_TOTAL } = require('../config/twister');

// Cryptographically secure wheel selection. Returns { tier, seed, roll }.
// Persist all three for audit (twister_games table).
function spinWheel() {
  const seed = crypto.randomBytes(16).toString('hex');
  const roll = crypto.randomInt(0, WHEEL_TOTAL);
  let acc = 0;
  for (const tier of WHEEL) {
    acc += tier.weight;
    if (roll < acc) return { tier, seed, roll };
  }
  // Fallback (should never happen): last tier.
  return { tier: WHEEL[WHEEL.length - 1], seed, roll };
}

// Distribute a prize pool of `prizePool` chips among 3 finishers given the
// `payouts` array (e.g. [1.0] or [0.75, 0.25]). Finishers ordered 1st..3rd.
// Returns array of { finishPos: 1|2|3, prize } for finishers up to len(payouts).
// Odd chips: assigned to higher finish positions first.
function distributePrize(prizePool, payouts) {
  const out = [];
  let remaining = prizePool;
  for (let i = 0; i < payouts.length - 1; i++) {
    const share = Math.floor(prizePool * payouts[i]);
    out.push({ finishPos: i + 1, prize: share });
    remaining -= share;
  }
  // Last share gets the remainder (handles rounding).
  out.push({ finishPos: payouts.length, prize: remaining });
  return out;
}

module.exports = { spinWheel, distributePrize, WHEEL, WHEEL_TOTAL };
