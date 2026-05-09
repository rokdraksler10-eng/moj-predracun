'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startHand, applyAction, legalActions, legalRaiseRange } = require('./holdem');

// Build a deterministic deck. Top is last element. We pop from end.
// To control deal order, we set up the deck so pops give us desired cards.
// Hole cards are dealt one-at-a-time around table starting left of button.
// For 3 players seated 0/1/2 with button at 0:
//   first pop -> seat 1 card 1
//   second pop -> seat 2 card 1
//   third pop -> seat 0 card 1
//   then second round same order.
// Then burn + flop (3 cards), burn + turn, burn + river.

function buildDeck(holeCardsBySeat, board, dealOrder) {
  // Returns deck with cards arranged so that pop() yields:
  //   for each round (1 then 2): for each seat in dealOrder, that seat's card
  //   then burn, flop[0], flop[1], flop[2], burn, turn, burn, river
  // We'll fill the rest with arbitrary low cards.
  const dealt = [];
  for (let card = 0; card < 2; card++) {
    for (const seat of dealOrder) {
      dealt.push(holeCardsBySeat[seat][card]);
    }
  }
  // burn + flop
  dealt.push('2c');
  if (board.length >= 3) {
    dealt.push(board[0], board[1], board[2]);
    dealt.push('3c'); // burn
  }
  if (board.length >= 4) {
    dealt.push(board[3]);
    dealt.push('4c'); // burn
  }
  if (board.length >= 5) {
    dealt.push(board[4]);
  }
  // The deck's TOP is the LAST element (since we pop). We need the FIRST pop
  // to be hole-card-1 of seat dealOrder[0]. So dealt[0] must be at the end.
  // Reverse the array, then pad with junk so we can pop more if needed.
  const padded = ['Ts', 'Tc', 'Td', 'Th'].concat(dealt.slice().reverse());
  return padded;
}

test('full hand: 3-way preflop, fold to BTN, BB wins uncontested', () => {
  // seats 0, 1, 2 each with 1000 stack, button at 0, sb=5, bb=10
  // dealOrder for 3-handed (button=0): 1, 2, 0
  const players = [
    { seat: 0, userId: 100, stack: 1000 },
    { seat: 1, userId: 101, stack: 1000 },
    { seat: 2, userId: 102, stack: 1000 }
  ];
  const deck = buildDeck(
    { 0: ['Ah', 'Kd'], 1: ['7c', '2d'], 2: ['8s', '3h'] },
    ['Qh', 'Jh', 'Th', 'Td', '2s'],
    [1, 2, 0]
  );
  let s = startHand({ players, buttonSeat: 0, sb: 5, bb: 10, deck });

  // 3-handed: SB = seat 1, BB = seat 2. First to act preflop = seat 0 (button, UTG in 3max).
  assert.equal(s.sbSeat, 1);
  assert.equal(s.bbSeat, 2);
  assert.equal(s.toAct, 0);
  // Blinds posted
  assert.equal(s.players.find((p) => p.seat === 1).committedThisStreet, 5);
  assert.equal(s.players.find((p) => p.seat === 2).committedThisStreet, 10);
  // Hole cards dealt
  assert.deepEqual(s.players.find((p) => p.seat === 0).hole, ['Ah', 'Kd']);

  // Seat 0 folds.
  let r = applyAction(s, { seat: 0, type: 'FOLD' });
  assert.ok(r.ok);
  // Seat 1 (SB) folds.
  r = applyAction(r.state, { seat: 1, type: 'FOLD' });
  assert.ok(r.ok);
  // Hand should be complete, BB wins SB+BB pot = 15
  assert.equal(r.state.street, 'complete');
  const handDone = r.events.find((e) => e.type === 'HAND_COMPLETE');
  assert.ok(handDone);
  assert.equal(handDone.uncontested, true);
  assert.equal(handDone.winningsBySeat[2], 15);
  // BB seat stack: started 1000, posted 10, won 15 -> 1005
  assert.equal(r.state.players.find((p) => p.seat === 2).stack, 1005);
});

test('all-in showdown with side pot', () => {
  // seat 0: 50 chips, seat 1: 200, seat 2: 200. button=0, sb=5, bb=10.
  // Deal: dealOrder for 3-handed button=0 -> [1,2,0]
  // Plan: seat 0 jams 50 preflop. seat 1 raises to 200 all-in. seat 2 calls 200.
  // Showdown:
  //   board: A K Q J T (broadway, all play board straight)
  //   to make seat 1 win: give seat 1 the nut hand. AKs > everyone.
  //   But with broadway on board, everyone plays AKQJT.
  //   Let's use: board = 2 3 4 5 7. seat 0 has KQ -> K high, seat 1 has AA, seat 2 has 88.
  //   Wait: pair beats high card; AA wins.
  //   seat 0 stack 50 -> all-in.
  //   Final pots: main 50*3=150 (eligible all), side 150*2=300 (eligible 1,2).
  //   AA wins both -> seat 1 collects 450.
  const players = [
    { seat: 0, userId: 100, stack: 50 },
    { seat: 1, userId: 101, stack: 200 },
    { seat: 2, userId: 102, stack: 200 }
  ];
  const deck = buildDeck(
    { 0: ['Kh', 'Qd'], 1: ['Ah', 'Ad'], 2: ['8h', '8d'] },
    ['2c', '3d', '4s', '5h', '7s'],
    [1, 2, 0]
  );
  let s = startHand({ players, buttonSeat: 0, sb: 5, bb: 10, deck });

  // seat 0 (UTG/button) all-in for 50
  let r = applyAction(s, { seat: 0, type: 'ALL_IN' });
  assert.ok(r.ok, r.error);
  // seat 1 (SB) raises to 200 (all-in)
  r = applyAction(r.state, { seat: 1, type: 'RAISE', amount: 200 });
  assert.ok(r.ok, r.error);
  // seat 2 (BB) calls all-in (committed 10 already, needs 190 more)
  r = applyAction(r.state, { seat: 2, type: 'CALL' });
  assert.ok(r.ok, r.error);

  // Should auto-run-out to showdown.
  assert.equal(r.state.street, 'complete');
  const handDone = r.events.find((e) => e.type === 'HAND_COMPLETE');
  assert.ok(handDone);
  // seat 1 wins everything: main 150 + side 300 = 450
  assert.equal(handDone.winningsBySeat[1], 450);
  // seat 1 stack: 200 - 200 = 0, +450 = 450
  assert.equal(r.state.players.find((p) => p.seat === 1).stack, 450);
  // seat 0 busted
  assert.equal(r.state.players.find((p) => p.seat === 0).stack, 0);
  // seat 2 lost 200 -> stack 0
  assert.equal(r.state.players.find((p) => p.seat === 2).stack, 0);
});

test('legal actions: preflop UTG with no bet (BB option scenario)', () => {
  const players = [
    { seat: 0, userId: 100, stack: 1000 },
    { seat: 1, userId: 101, stack: 1000 },
    { seat: 2, userId: 102, stack: 1000 }
  ];
  const deck = buildDeck(
    { 0: ['Ah', 'Kd'], 1: ['7c', '2d'], 2: ['8s', '3h'] },
    ['Qh', 'Jh', 'Th', 'Td', '2s'],
    [1, 2, 0]
  );
  const s = startHand({ players, buttonSeat: 0, sb: 5, bb: 10, deck });
  // Seat 0 to act, current bet = 10 (BB), seat 0 committed 0
  // Legal: FOLD, CALL (10), RAISE, ALL_IN
  const acts = legalActions(s, 0);
  assert.ok(acts.includes('FOLD'));
  assert.ok(acts.includes('CALL'));
  assert.ok(acts.includes('RAISE'));
  assert.ok(acts.includes('ALL_IN'));
  assert.ok(!acts.includes('CHECK'));
  assert.ok(!acts.includes('BET'));

  const range = legalRaiseRange(s, 0);
  // min raise = currentBet + minRaise = 10 + 10 = 20
  assert.equal(range.min, 20);
  assert.equal(range.max, 1000);
});

test('min-raise: raise of less than minRaise rejected (unless all-in)', () => {
  const players = [
    { seat: 0, userId: 100, stack: 1000 },
    { seat: 1, userId: 101, stack: 1000 },
    { seat: 2, userId: 102, stack: 1000 }
  ];
  const deck = buildDeck(
    { 0: ['Ah', 'Kd'], 1: ['7c', '2d'], 2: ['8s', '3h'] },
    ['Qh', 'Jh', 'Th', 'Td', '2s'],
    [1, 2, 0]
  );
  let s = startHand({ players, buttonSeat: 0, sb: 5, bb: 10, deck });

  // Seat 0 raises to 30 (raise size 20, == min)
  let r = applyAction(s, { seat: 0, type: 'RAISE', amount: 30 });
  assert.ok(r.ok, r.error);

  // Seat 1 tries to "raise" to 35 (raise size 5, below minRaise 20) -> must be rejected
  r = applyAction(r.state, { seat: 1, type: 'RAISE', amount: 35 });
  assert.ok(!r.ok);
  assert.equal(r.error, 'BELOW_MIN_RAISE');

  // Seat 1 raises to 50 (raise size 20) -> ok
  r = applyAction(r.state, { seat: 1, type: 'RAISE', amount: 50 });
  assert.ok(r.ok, r.error);
});

test('heads-up: button is SB and acts first preflop', () => {
  const players = [
    { seat: 0, userId: 100, stack: 1000 },
    { seat: 1, userId: 101, stack: 1000 }
  ];
  // dealOrder for HU button=0: [0, 1] — but actually dealing starts left of button,
  // so for 2 players: left of seat 0 is seat 1, then seat 0. Actually our impl
  // does deal starting at index (buttonOrderIdx + 1) which for HU button=0, seats [0,1]
  // gives idx 0, +1 = 1 (mod 2) = seat 1 first. Good.
  const deck = buildDeck(
    { 0: ['Ah', 'Kd'], 1: ['7c', '2d'] },
    ['Qh', 'Jh', 'Th', 'Td', '2s'],
    [1, 0]
  );
  const s = startHand({ players, buttonSeat: 0, sb: 5, bb: 10, deck });
  // HU: button (seat 0) is SB; seat 1 is BB.
  assert.equal(s.sbSeat, 0);
  assert.equal(s.bbSeat, 1);
  // First to act preflop in HU = SB (button).
  assert.equal(s.toAct, 0);
});
