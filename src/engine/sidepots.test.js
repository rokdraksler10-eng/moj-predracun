'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSidePots, splitPot, orderForOddChip } = require('./sidepots');

test('single-pot: equal contributions, all eligible', () => {
  const seats = [
    { seat: 0, totalCommitted: 100, folded: false },
    { seat: 1, totalCommitted: 100, folded: false },
    { seat: 2, totalCommitted: 100, folded: false }
  ];
  const pots = buildSidePots(seats);
  assert.equal(pots.length, 1);
  assert.equal(pots[0].amount, 300);
  assert.deepEqual(pots[0].eligibleSeats, [0, 1, 2]);
});

test('single-pot: one folded contributes chips but is not eligible', () => {
  const seats = [
    { seat: 0, totalCommitted: 100, folded: true },
    { seat: 1, totalCommitted: 100, folded: false },
    { seat: 2, totalCommitted: 100, folded: false }
  ];
  const pots = buildSidePots(seats);
  assert.equal(pots.length, 1);
  assert.equal(pots[0].amount, 300);
  assert.deepEqual(pots[0].eligibleSeats, [1, 2]);
});

test('two-tier: short stack all-in creates main + side', () => {
  // seat 0: all-in for 50; seat 1, 2 call 50 then 1 bets 100 more, 2 calls
  const seats = [
    { seat: 0, totalCommitted:  50, folded: false },
    { seat: 1, totalCommitted: 150, folded: false },
    { seat: 2, totalCommitted: 150, folded: false }
  ];
  const pots = buildSidePots(seats);
  assert.equal(pots.length, 2);
  // main pot: 50 * 3 = 150, eligible: 0,1,2
  assert.equal(pots[0].amount, 150);
  assert.deepEqual(pots[0].eligibleSeats, [0, 1, 2]);
  // side pot: 100 * 2 = 200, eligible: 1, 2
  assert.equal(pots[1].amount, 200);
  assert.deepEqual(pots[1].eligibleSeats, [1, 2]);
});

test('three-tier: multiple all-ins create main + 2 sides', () => {
  const seats = [
    { seat: 0, totalCommitted:  50, folded: false }, // shortest all-in
    { seat: 1, totalCommitted: 100, folded: false }, // medium all-in
    { seat: 2, totalCommitted: 200, folded: false }, // big stack
    { seat: 3, totalCommitted: 200, folded: false }
  ];
  const pots = buildSidePots(seats);
  assert.equal(pots.length, 3);
  // pot 1: 50 * 4 = 200, eligible all
  assert.equal(pots[0].amount, 200);
  assert.deepEqual(pots[0].eligibleSeats, [0, 1, 2, 3]);
  // pot 2: 50 * 3 = 150, eligible 1,2,3
  assert.equal(pots[1].amount, 150);
  assert.deepEqual(pots[1].eligibleSeats, [1, 2, 3]);
  // pot 3: 100 * 2 = 200, eligible 2,3
  assert.equal(pots[2].amount, 200);
  assert.deepEqual(pots[2].eligibleSeats, [2, 3]);
});

test('folded short-stack still contributes to main pot', () => {
  // seat 0 folded after committing 50 (e.g. open-fold to 3-bet)
  // seats 1, 2 went to showdown for 200 each
  const seats = [
    { seat: 0, totalCommitted:  50, folded: true },
    { seat: 1, totalCommitted: 200, folded: false },
    { seat: 2, totalCommitted: 200, folded: false }
  ];
  const pots = buildSidePots(seats);
  // Two layers: 50 (3 contributors, 2 eligible since 0 folded) + 150 (2 contributors, 2 eligible)
  // After merge they collapse to 1 pot with same eligible set.
  assert.equal(pots.length, 1);
  assert.equal(pots[0].amount, 50 * 3 + 150 * 2);
  assert.deepEqual(pots[0].eligibleSeats, [1, 2]);
});

test('uncalled top contribution: only one contributor at top tier', () => {
  // seat 0 went all-in for 200, seat 1 called only 50 then folded the river
  // After folds, side pot above 50 has 1 contributor (seat 0) and 1 eligible (seat 0).
  // It's effectively a refund. buildSidePots should produce a layer for it.
  const seats = [
    { seat: 0, totalCommitted: 200, folded: false },
    { seat: 1, totalCommitted:  50, folded: true }
  ];
  const pots = buildSidePots(seats);
  // levels: 50, 200
  // layer 50: contributors [0,1] -> 100 chips, eligible [0]
  // layer 150: contributors [0]   -> 150 chips, eligible [0]
  // both same eligible set [0] -> merged
  assert.equal(pots.length, 1);
  assert.equal(pots[0].amount, 250);
  assert.deepEqual(pots[0].eligibleSeats, [0]);
});

test('splitPot: even split, no remainder', () => {
  const splits = splitPot(300, [1, 2, 3]);
  assert.deepEqual(splits, [{ seat: 1, amount: 100 }, { seat: 2, amount: 100 }, { seat: 3, amount: 100 }]);
});

test('splitPot: odd chip goes to first seat', () => {
  const splits = splitPot(101, [1, 2]);
  assert.deepEqual(splits, [{ seat: 1, amount: 51 }, { seat: 2, amount: 50 }]);
});

test('splitPot: 3-way with 2 odd chips', () => {
  const splits = splitPot(302, [1, 2, 3]);
  // each gets 100, then 2 remainder distributed to first 2
  assert.deepEqual(splits, [{ seat: 1, amount: 101 }, { seat: 2, amount: 101 }, { seat: 3, amount: 100 }]);
});

test('orderForOddChip: starts left of button', () => {
  // 6-max table, button at seat 2. Order: 3, 4, 5, 0, 1.
  const ordered = orderForOddChip([0, 4, 5], 2, 6);
  assert.deepEqual(ordered, [4, 5, 0]);
});

test('empty input returns empty pots', () => {
  assert.deepEqual(buildSidePots([]), []);
});
