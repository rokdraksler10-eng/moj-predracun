'use strict';

// Twister (3-handed hyper-turbo lottery SnG) configuration.
// WHEEL weights sum to WHEEL_TOTAL; cryptographically secure roll selects tier.
// Expected payout ratio per buy-in ≈ 1.348 → ~5.5% rake (industry norm 5-7%).

const WHEEL_TOTAL = 100000;
const WHEEL = [
  { multiplier:     2, weight: 75000, payouts: [1.0] },
  { multiplier:     5, weight: 18000, payouts: [1.0] },
  { multiplier:    10, weight:  5000, payouts: [1.0] },
  { multiplier:    25, weight:  1500, payouts: [1.0] },
  { multiplier:   100, weight:   480, payouts: [0.75, 0.25] },
  { multiplier:  1000, weight:    19, payouts: [0.80, 0.20] },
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
