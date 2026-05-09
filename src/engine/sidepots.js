'use strict';

// Build side pots from per-seat total contributions.
//
// Input: array of { seat, totalCommitted, folded }
// Output: array of { amount, eligibleSeats }
//
// Algorithm (canonical layered):
//   - sort unique non-zero contribution levels ascending
//   - for each level layer (current - prev):
//       layer chips * (#seats that contributed >= level) goes into a pot
//       only non-folded seats that contributed >= level are eligible to win
//   - merge adjacent pots that have identical eligibleSeats sets
//
// Folded players' chips DO contribute to pots; they are simply not eligible.

function buildSidePots(seats) {
  const contribs = seats.filter((s) => s.totalCommitted > 0);
  if (contribs.length === 0) return [];

  const levels = [...new Set(contribs.map((s) => s.totalCommitted))].sort((a, b) => a - b);

  const pots = [];
  let prev = 0;
  for (const level of levels) {
    const layer = level - prev;
    const contributors = contribs.filter((s) => s.totalCommitted >= level);
    const eligible = contributors.filter((s) => !s.folded).map((s) => s.seat);
    const amount = layer * contributors.length;
    if (amount > 0 && eligible.length > 0) {
      pots.push({ amount, eligibleSeats: eligible.slice().sort((a, b) => a - b) });
    } else if (amount > 0) {
      // Edge case: everyone at this level folded — chips collapse into the
      // previous pot or remain as dead money. Conventional NL: dead chips
      // go to the next pot down (last pot already pushed). If no pots yet,
      // the chips are returned to the highest-contribution non-folded player
      // (uncalled bet rule). Caller should handle that separately when
      // pots is empty; here we drop them.
      if (pots.length > 0) pots[pots.length - 1].amount += amount;
    }
    prev = level;
  }

  // Merge adjacent pots with identical eligible sets.
  const merged = [];
  for (const p of pots) {
    const last = merged[merged.length - 1];
    if (last && sameSet(last.eligibleSeats, p.eligibleSeats)) {
      last.amount += p.amount;
    } else {
      merged.push(p);
    }
  }
  return merged;
}

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Distribute a pot of `amount` chips among `winnerSeats` (>=1 seats).
// Equal split; odd chips go to the first seat (caller chooses by closest-left-of-button).
// Returns array of { seat, amount }.
function splitPot(amount, winnerSeats) {
  if (winnerSeats.length === 0) return [];
  const each = Math.floor(amount / winnerSeats.length);
  const remainder = amount - each * winnerSeats.length;
  return winnerSeats.map((seat, i) => ({
    seat,
    amount: each + (i < remainder ? 1 : 0)
  }));
}

// Returns the seat order for odd-chip distribution: starting from the seat
// closest left of (after) the button, in increasing seat order with wrap.
// `winnerSeats` is filtered to those at the table; `buttonSeat` is the dealer.
// `numSeats` is the table size (e.g. 6).
function orderForOddChip(winnerSeats, buttonSeat, numSeats) {
  const ordered = [];
  for (let i = 1; i <= numSeats; i++) {
    const s = (buttonSeat + i) % numSeats;
    if (winnerSeats.includes(s)) ordered.push(s);
  }
  return ordered;
}

module.exports = { buildSidePots, splitPot, orderForOddChip };
