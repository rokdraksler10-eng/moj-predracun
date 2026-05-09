'use strict';

// Twister (3-handed hyper-turbo lottery SnG) configuration.
// WHEEL weights sum to WHEEL_TOTAL; cryptographically secure roll selects tier.
//
// Weights tuned for ~5.4% rake:
//   E[multiplier] = sum(weight * multiplier) / WHEEL_TOTAL
//                 = (167000 + 68500 + 23000 + 12175 + 1000 + 2000 + 10000) / 100000
//                 = 2.83675
//   Rake fraction = (3 - E[multiplier]) / 3 = 5.44% (industry norm: 5-7%)
// The tiny chance of 1000x or 10000x is what makes Twister exciting.

const WHEEL_TOTAL = 100000;
const WHEEL = [
  { multiplier:     2, weight: 83500, payouts: [1.0] },
  { multiplier:     5, weight: 13700, payouts: [1.0] },
  { multiplier:    10, weight:  2300, payouts: [1.0] },
  { multiplier:    25, weight:   487, payouts: [1.0] },
  { multiplier:   100, weight:    10, payouts: [0.75, 0.25] },
  { multiplier:  1000, weight:     2, payouts: [0.80, 0.20] },
  { multiplier: 10000, weight:     1, payouts: [0.85, 0.15] }
];

// Buy-in tiers (in chips). Each instantiates a "queue" in lobby.
const BUY_IN_TIERS = [1, 2, 5, 10, 25, 100];

// Hyper-turbo blind structure. Starting stack 500, 25 BB at level 1.
// Levels escalate every 3 minutes.
const STARTING_STACK = 500;
const LEVEL_DURATION_MS = 3 * 60 * 1000;
const BLIND_LEVELS = [
  { sb:   10, bb:    20 },
  { sb:   15, bb:    30 },
  { sb:   25, bb:    50 },
  { sb:   50, bb:   100 },
  { sb:   75, bb:   150 },
  { sb:  100, bb:   200 },
  { sb:  150, bb:   300 },
  { sb:  200, bb:   400 },
  { sb:  300, bb:   600 },
  { sb:  500, bb:  1000 },
  { sb: 1000, bb:  2000 },
  { sb: 2000, bb:  4000 },
  { sb: 4000, bb:  8000 },
  { sb: 8000, bb: 16000 }
];

function tierToTableRow(buyIn) {
  return {
    kind: 'twister',
    stake_key: `TWISTER_${buyIn}`,
    small_blind: BLIND_LEVELS[0].sb,
    big_blind: BLIND_LEVELS[0].bb,
    max_seats: 3,
    min_buyin: buyIn,
    max_buyin: buyIn
  };
}

module.exports = {
  WHEEL,
  WHEEL_TOTAL,
  BUY_IN_TIERS,
  STARTING_STACK,
  LEVEL_DURATION_MS,
  BLIND_LEVELS,
  tierToTableRow
};
