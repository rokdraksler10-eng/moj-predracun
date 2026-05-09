'use strict';

// Cash game stake levels (No-Limit Hold'em). Chips are integer (no fractional).
// stake_key, small_blind (chips), big_blind (chips), max_seats, min_buyin (BB), max_buyin (BB)
// Note: NL2 = $0.01/$0.02 in real money equivalent — we represent in chips so
// NL2 has SB=1, BB=2 (so 100BB = 200 chips, easy mental model).

const CASH_STAKES = [
  { key: 'NL2',   sb:    1, bb:    2, maxSeats: 6, minBuyInBB: 40, maxBuyInBB: 100 },
  { key: 'NL5',   sb:    2, bb:    5, maxSeats: 6, minBuyInBB: 40, maxBuyInBB: 100 },
  { key: 'NL10',  sb:    5, bb:   10, maxSeats: 6, minBuyInBB: 40, maxBuyInBB: 100 },
  { key: 'NL25',  sb:   10, bb:   25, maxSeats: 6, minBuyInBB: 40, maxBuyInBB: 100 },
  { key: 'NL50',  sb:   25, bb:   50, maxSeats: 6, minBuyInBB: 40, maxBuyInBB: 100 },
  { key: 'NL100', sb:   50, bb:  100, maxSeats: 6, minBuyInBB: 40, maxBuyInBB: 100 },
  { key: 'NL200', sb:  100, bb:  200, maxSeats: 6, minBuyInBB: 40, maxBuyInBB: 100 },
  { key: 'NL500', sb:  250, bb:  500, maxSeats: 6, minBuyInBB: 40, maxBuyInBB: 100 }
];

function toRow(s) {
  return {
    kind: 'cash',
    stake_key: s.key,
    small_blind: s.sb,
    big_blind: s.bb,
    max_seats: s.maxSeats,
    min_buyin: s.bb * s.minBuyInBB,
    max_buyin: s.bb * s.maxBuyInBB
  };
}

module.exports = { CASH_STAKES, toRow };
