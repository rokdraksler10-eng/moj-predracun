'use strict';

// Wraps pokersolver to evaluate 5-7 card poker hands.
// Cards are { rank, suit } with rank in '23456789TJQKA' and suit in 'shdc'.
// pokersolver expects strings like 'Ah', 'Td', '2s'.

const { Hand } = require('pokersolver');

function cardStr(c) {
  if (typeof c === 'string') return c;
  return c.rank + c.suit;
}

function bestHand(hole, board) {
  const cards = [...hole, ...board].map(cardStr);
  return Hand.solve(cards);
}

// Returns the indexes (into the input array) of winning hands. Ties have
// multiple winners. Each input is a result of bestHand.
function pickWinners(hands) {
  const winners = Hand.winners(hands);
  const idx = [];
  hands.forEach((h, i) => { if (winners.includes(h)) idx.push(i); });
  return idx;
}

// Evaluate a list of seats {seat, hole} against shared board, return
// array of { seat, hand, descr, rank } sorted from best to worst.
// rank is dense (0 = best); ties get same rank.
function rankSeats(seats, board) {
  const evaluated = seats.map((s) => ({
    seat: s.seat,
    hand: bestHand(s.hole, board)
  }));
  // Sort by hand strength descending using pokersolver compare.
  // Hand.winners returns winners; we iteratively peel layers.
  const remaining = evaluated.slice();
  const out = [];
  let denseRank = 0;
  while (remaining.length > 0) {
    const winners = Hand.winners(remaining.map((r) => r.hand));
    const winnerSet = new Set(winners);
    const winSeats = remaining.filter((r) => winnerSet.has(r.hand));
    for (const w of winSeats) {
      out.push({ seat: w.seat, hand: w.hand, descr: w.hand.descr, rank: denseRank });
    }
    for (const w of winSeats) {
      const i = remaining.indexOf(w);
      remaining.splice(i, 1);
    }
    denseRank += 1;
  }
  return out;
}

module.exports = { bestHand, pickWinners, rankSeats };
