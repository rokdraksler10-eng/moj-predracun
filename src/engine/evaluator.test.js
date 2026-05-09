'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { bestHand, rankSeats } = require('./evaluator');

test('bestHand: identifies royal flush', () => {
  const h = bestHand(['Ah', 'Kh'], ['Qh', 'Jh', 'Th', '2c', '3d']);
  assert.match(h.descr, /Royal Flush/i);
});

test('bestHand: identifies pair', () => {
  const h = bestHand(['Ah', 'Kd'], ['Ac', '2d', '7s', '9c', 'Tc']);
  assert.match(h.descr, /Pair/i);
});

test('rankSeats: clear winner', () => {
  // seat 0: AA, seat 1: KK, board: 2 3 4 5 7
  const seats = [
    { seat: 0, hole: ['Ah', 'Ad'] },
    { seat: 1, hole: ['Kh', 'Kd'] }
  ];
  const board = ['2c', '3d', '4s', '5c', '7d'];
  const ranked = rankSeats(seats, board);
  assert.equal(ranked[0].seat, 0);
  assert.equal(ranked[0].rank, 0);
  assert.equal(ranked[1].seat, 1);
  assert.equal(ranked[1].rank, 1);
});

test('rankSeats: tie (chopped pot scenario)', () => {
  // both seats play the board (straight 2-6)
  const seats = [
    { seat: 0, hole: ['Ah', 'Ad'] }, // AA pair
    { seat: 1, hole: ['As', 'Ac'] }  // AA pair (same kickers from board)
  ];
  const board = ['2c', '3d', '4s', '5c', '7d']; // both have AAxxx
  const ranked = rankSeats(seats, board);
  // Both should have rank 0 (same hand)
  assert.equal(ranked[0].rank, 0);
  assert.equal(ranked[1].rank, 0);
});

test('rankSeats: straight beats two pair', () => {
  // seat 0: 76 making straight; seat 1: AA making AAQQ two pair
  const seats = [
    { seat: 0, hole: ['7s', '6s'] },
    { seat: 1, hole: ['Ah', 'Ad'] }
  ];
  const board = ['8c', '9d', 'Tc', 'Qd', 'Qs']; // seat 0: 6789T straight, seat 1: AAQQ
  const ranked = rankSeats(seats, board);
  assert.equal(ranked[0].seat, 0); // straight wins
  assert.equal(ranked[1].seat, 1);
});

test('rankSeats: 3-way pot with 2 winners + 1 loser', () => {
  // Board: K K Q Q 2. seat 0: KK (quads). seat 1: AA (AAKKQ full house? no, 2 pair).
  // Actually: with KKQQ on board, AA -> AAKK two pair. AK -> KKK full house using one A. KQ -> KKQQ.
  // Let's make it simpler:
  // Board: A K Q J 2. seat 0: T9 (straight A high? no wait - AKQJ on board + T = broadway).
  //   Actually anyone plays board straight only with AKQJT (need T). seat 0 holds T -> AKQJT straight
  //   seat 1 also holds T -> tie
  //   seat 2 holds 22 -> AAKK22? no, 22 + AKQJ2 = 222 + AK kickers = three of a kind
  const seats = [
    { seat: 0, hole: ['Th', '9c'] },
    { seat: 1, hole: ['Td', '8c'] },
    { seat: 2, hole: ['2s', '2h'] }
  ];
  const board = ['Ac', 'Kd', 'Qs', 'Jh', '2d'];
  const ranked = rankSeats(seats, board);
  // Seats 0 & 1 should tie (rank 0), seat 2 should be rank 1 (three twos)
  // Wait — seat 2 has 222 + AK kickers. AKQJT straight is higher than three of a kind.
  // So seats 0, 1 tie at rank 0; seat 2 at rank 1.
  const r0 = ranked.find((r) => r.seat === 0);
  const r1 = ranked.find((r) => r.seat === 1);
  const r2 = ranked.find((r) => r.seat === 2);
  assert.equal(r0.rank, 0);
  assert.equal(r1.rank, 0);
  assert.equal(r2.rank, 1);
});
