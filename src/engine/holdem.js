'use strict';

// Pure Texas Hold'em No-Limit state machine.
//
// No I/O, no timers, no DB. Caller (tableRuntime.js) feeds events:
//   startHand(state, { players, buttonSeat, sb, bb, deck? })  -> mutated state
//   applyAction(state, { seat, type, amount? })               -> { ok, state, events }
//
// State shape:
// {
//   street: 'preflop'|'flop'|'turn'|'river'|'showdown'|'complete',
//   sb, bb, buttonSeat, sbSeat, bbSeat,
//   deck: ['Ah', '2c', ...],            // remaining cards, top=last
//   board: ['Ah', 'Kd', '2c'],          // community
//   pot: number,                         // committed chips on previous streets
//   currentBet: number,                  // amount each player must call this street
//   minRaise: number,                    // min raise increment (above currentBet)
//   lastRaiseSize: number,
//   toAct: seat | null,
//   lastAggressor: seat | null,
//   players: [{
//     seat, userId, stack, hole: ['Ah','Kd'],
//     committedThisStreet, totalCommitted,
//     folded, allIn, hasActedThisRound,
//     sittingOut
//   }],
//   history: [{ street, seat, type, amount, ts? }]
// }
//
// Event log emitted from applyAction: array of { type, ... }
// Possible event types: BLIND_POSTED, ACTION, BOARD_DEALT, STREET, SHOWDOWN,
// HAND_COMPLETE.

const { rankSeats } = require('./evaluator');
const { buildSidePots, splitPot, orderForOddChip } = require('./sidepots');

const STREETS = ['preflop', 'flop', 'turn', 'river'];

function createDeck() {
  const ranks = '23456789TJQKA';
  const suits = 'shdc';
  const deck = [];
  for (const r of ranks) for (const s of suits) deck.push(r + s);
  return deck;
}

function shuffle(deck, rng = Math.random) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function activePlayers(state) {
  return state.players.filter((p) => !p.folded && !p.sittingOut);
}

function nonFolded(state) {
  return state.players.filter((p) => !p.folded);
}

// First seat to act preflop is left of BB. Postflop is left of button.
function firstToAct(state, street) {
  const seats = state.players.filter((p) => !p.sittingOut).map((p) => p.seat);
  seats.sort((a, b) => a - b);
  if (seats.length === 0) return null;
  const refSeat = street === 'preflop' ? state.bbSeat : state.buttonSeat;
  const refIdx = seats.indexOf(refSeat);
  // start scanning from next seat after ref
  for (let i = 1; i <= seats.length; i++) {
    const s = seats[(refIdx + i) % seats.length];
    const p = playerAt(state, s);
    if (canAct(p)) return s;
  }
  return null;
}

function nextToAct(state, fromSeat) {
  const seats = state.players.filter((p) => !p.sittingOut).map((p) => p.seat);
  seats.sort((a, b) => a - b);
  const idx = seats.indexOf(fromSeat);
  for (let i = 1; i <= seats.length; i++) {
    const s = seats[(idx + i) % seats.length];
    const p = playerAt(state, s);
    if (canAct(p)) return s;
  }
  return null;
}

function canAct(p) {
  return p && !p.folded && !p.allIn && !p.sittingOut;
}

function playerAt(state, seat) {
  return state.players.find((p) => p.seat === seat);
}

function legalActions(state, seat) {
  const p = playerAt(state, seat);
  if (!p || !canAct(p)) return [];
  const toCall = state.currentBet - p.committedThisStreet;
  const acts = ['FOLD'];
  if (toCall === 0) acts.push('CHECK');
  if (toCall > 0 && toCall < p.stack) acts.push('CALL');
  // bet vs raise depends on whether there's already a bet this street
  if (state.currentBet === 0) {
    if (p.stack > 0) acts.push('BET');
  } else {
    if (p.stack > toCall) acts.push('RAISE');
  }
  if (p.stack > 0) acts.push('ALL_IN');
  return acts;
}

function legalRaiseRange(state, seat) {
  const p = playerAt(state, seat);
  if (!p) return null;
  const toCall = Math.max(0, state.currentBet - p.committedThisStreet);
  if (state.currentBet === 0) {
    // BET
    return { min: Math.min(state.bb, p.stack), max: p.stack };
  }
  // RAISE: min total bet = currentBet + minRaise (capped at stack)
  const minTotal = state.currentBet + state.minRaise;
  const maxTotal = p.committedThisStreet + p.stack;
  return { min: Math.min(minTotal, maxTotal), max: maxTotal };
}

// Initialize state for a new hand. `players` is array of
// { seat, userId, stack, sittingOut? }
function startHand({ players, buttonSeat, sb, bb, deck = null, rng = Math.random }) {
  const usableDeck = (deck || shuffle(createDeck(), rng)).slice();

  // Determine SB and BB seats.
  // Heads-up: button = SB; otherwise SB = next seat after button.
  const seatsOrder = players.filter((p) => !p.sittingOut).map((p) => p.seat).sort((a, b) => a - b);
  const buttonIdx = seatsOrder.indexOf(buttonSeat);
  if (buttonIdx === -1) throw new Error(`buttonSeat ${buttonSeat} not present`);

  let sbSeat, bbSeat;
  if (seatsOrder.length === 2) {
    sbSeat = buttonSeat;
    bbSeat = seatsOrder[(buttonIdx + 1) % 2];
  } else {
    sbSeat = seatsOrder[(buttonIdx + 1) % seatsOrder.length];
    bbSeat = seatsOrder[(buttonIdx + 2) % seatsOrder.length];
  }

  const enriched = players.map((p) => ({
    seat: p.seat,
    userId: p.userId,
    stack: p.stack,
    hole: [],
    committedThisStreet: 0,
    totalCommitted: 0,
    folded: false,
    allIn: false,
    hasActedThisRound: false,
    sittingOut: !!p.sittingOut
  }));

  const state = {
    street: 'preflop',
    sb, bb,
    buttonSeat, sbSeat, bbSeat,
    deck: usableDeck,
    board: [],
    pot: 0,
    currentBet: 0,
    minRaise: bb,
    lastRaiseSize: bb,
    toAct: null,
    lastAggressor: null,
    players: enriched,
    history: []
  };

  // Deal hole cards (2 per player, one at a time, starting left of button).
  const dealtSeats = enriched.filter((p) => !p.sittingOut).map((p) => p.seat).sort((a, b) => a - b);
  const buttonOrderIdx = dealtSeats.indexOf(buttonSeat);
  for (let r = 0; r < 2; r++) {
    for (let i = 1; i <= dealtSeats.length; i++) {
      const s = dealtSeats[(buttonOrderIdx + i) % dealtSeats.length];
      const p = playerAt(state, s);
      p.hole.push(state.deck.pop());
    }
  }

  // Post blinds.
  postBlind(state, sbSeat, sb);
  postBlind(state, bbSeat, bb);
  state.currentBet = bb;
  state.lastAggressor = bbSeat;
  state.toAct = firstToAct(state, 'preflop');
  // BB has the option to check/raise preflop; until raised, BB has not acted.
  // Ensure no player marked hasActedThisRound from blinds.
  for (const p of state.players) p.hasActedThisRound = false;

  return state;
}

function postBlind(state, seat, amount) {
  const p = playerAt(state, seat);
  const post = Math.min(amount, p.stack);
  p.stack -= post;
  p.committedThisStreet += post;
  p.totalCommitted += post;
  if (p.stack === 0) p.allIn = true;
  state.history.push({ street: 'preflop', seat, type: 'BLIND', amount: post });
}

// Validate and apply an action. Returns { ok, error, events, state }.
function applyAction(state, { seat, type, amount }) {
  if (state.toAct !== seat) return fail(state, 'NOT_YOUR_TURN');
  const p = playerAt(state, seat);
  if (!p || !canAct(p)) return fail(state, 'CANNOT_ACT');

  const toCall = state.currentBet - p.committedThisStreet;
  const events = [];

  switch (type) {
    case 'FOLD': {
      p.folded = true;
      p.hasActedThisRound = true;
      events.push({ type: 'ACTION', seat, action: 'FOLD' });
      state.history.push({ street: state.street, seat, type: 'FOLD', amount: 0 });
      break;
    }
    case 'CHECK': {
      if (toCall !== 0) return fail(state, 'CANNOT_CHECK');
      p.hasActedThisRound = true;
      events.push({ type: 'ACTION', seat, action: 'CHECK' });
      state.history.push({ street: state.street, seat, type: 'CHECK', amount: 0 });
      break;
    }
    case 'CALL': {
      if (toCall <= 0) return fail(state, 'NOTHING_TO_CALL');
      const pay = Math.min(toCall, p.stack);
      p.stack -= pay;
      p.committedThisStreet += pay;
      p.totalCommitted += pay;
      if (p.stack === 0) p.allIn = true;
      p.hasActedThisRound = true;
      events.push({ type: 'ACTION', seat, action: 'CALL', amount: pay });
      state.history.push({ street: state.street, seat, type: 'CALL', amount: pay });
      break;
    }
    case 'BET': {
      if (state.currentBet !== 0) return fail(state, 'CANNOT_BET');
      if (typeof amount !== 'number' || amount <= 0) return fail(state, 'INVALID_AMOUNT');
      if (amount > p.stack) return fail(state, 'EXCEEDS_STACK');
      const minBet = Math.min(state.bb, p.stack);
      if (amount < minBet) return fail(state, 'BELOW_MIN_BET');
      p.stack -= amount;
      p.committedThisStreet += amount;
      p.totalCommitted += amount;
      if (p.stack === 0) p.allIn = true;
      state.currentBet = p.committedThisStreet;
      state.minRaise = state.currentBet;
      state.lastRaiseSize = state.currentBet;
      state.lastAggressor = seat;
      // Reset hasActedThisRound for everyone except this player.
      for (const op of state.players) op.hasActedThisRound = (op.seat === seat);
      events.push({ type: 'ACTION', seat, action: 'BET', amount });
      state.history.push({ street: state.street, seat, type: 'BET', amount });
      break;
    }
    case 'RAISE': {
      if (state.currentBet === 0) return fail(state, 'NO_BET_TO_RAISE');
      if (typeof amount !== 'number') return fail(state, 'INVALID_AMOUNT');
      // amount = total commitment to this street (not the increment over currentBet)
      const totalNeeded = amount - p.committedThisStreet;
      if (totalNeeded > p.stack) return fail(state, 'EXCEEDS_STACK');
      const raiseSize = amount - state.currentBet;
      const isAllIn = totalNeeded === p.stack;
      const minRaiseSize = state.minRaise;
      if (!isAllIn && raiseSize < minRaiseSize) return fail(state, 'BELOW_MIN_RAISE');
      if (raiseSize <= 0) return fail(state, 'NOT_A_RAISE');

      p.stack -= totalNeeded;
      p.committedThisStreet += totalNeeded;
      p.totalCommitted += totalNeeded;
      if (p.stack === 0) p.allIn = true;

      const fullRaise = raiseSize >= minRaiseSize;
      state.currentBet = p.committedThisStreet;
      if (fullRaise) {
        state.minRaise = raiseSize;
        state.lastRaiseSize = raiseSize;
        state.lastAggressor = seat;
        // Full raise reopens action: everyone except this player must act again.
        for (const op of state.players) op.hasActedThisRound = (op.seat === seat);
      } else {
        // All-in below min-raise: does NOT reopen action for those who already acted.
        // Players who haven't acted yet still must act.
        p.hasActedThisRound = true;
      }
      events.push({
        type: 'ACTION',
        seat,
        action: isAllIn ? 'ALL_IN_RAISE' : 'RAISE',
        amount,
        raiseSize
      });
      state.history.push({ street: state.street, seat, type: 'RAISE', amount });
      break;
    }
    case 'ALL_IN': {
      const totalNeeded = p.stack;
      if (totalNeeded === 0) return fail(state, 'NO_CHIPS');
      const newCommit = p.committedThisStreet + totalNeeded;
      p.stack = 0;
      p.committedThisStreet = newCommit;
      p.totalCommitted += totalNeeded;
      p.allIn = true;
      p.hasActedThisRound = true;
      // If newCommit > currentBet, this is a bet/raise.
      if (newCommit > state.currentBet) {
        const raiseSize = newCommit - state.currentBet;
        const fullRaise = raiseSize >= state.minRaise;
        state.currentBet = newCommit;
        if (fullRaise) {
          state.minRaise = raiseSize;
          state.lastRaiseSize = raiseSize;
          state.lastAggressor = seat;
          for (const op of state.players) op.hasActedThisRound = (op.seat === seat);
        }
        events.push({ type: 'ACTION', seat, action: 'ALL_IN', amount: newCommit, raiseSize });
        state.history.push({ street: state.street, seat, type: 'ALL_IN', amount: newCommit });
      } else {
        // ALL_IN as a partial call.
        events.push({ type: 'ACTION', seat, action: 'ALL_IN_CALL', amount: newCommit });
        state.history.push({ street: state.street, seat, type: 'ALL_IN_CALL', amount: newCommit });
      }
      break;
    }
    default:
      return fail(state, 'UNKNOWN_ACTION');
  }

  // Check end-of-hand: only one non-folded player.
  if (nonFolded(state).length === 1) {
    return endHandUncontested(state, events);
  }

  // Check end-of-betting-round.
  if (bettingRoundComplete(state)) {
    return advanceStreet(state, events);
  }

  state.toAct = nextToAct(state, seat);
  // If next-to-act loop yields no one (everyone all-in/folded), run out the board.
  if (state.toAct == null) {
    return runOutBoard(state, events);
  }
  return { ok: true, state, events };
}

function bettingRoundComplete(state) {
  const players = activePlayers(state);
  if (players.length === 0) return true;
  // Everyone who can still act must have acted and matched currentBet (or be all-in).
  for (const p of players) {
    if (!p.hasActedThisRound) return false;
    if (!p.allIn && p.committedThisStreet !== state.currentBet) return false;
  }
  return true;
}

function advanceStreet(state, events) {
  // Move committedThisStreet into pot.
  for (const p of state.players) {
    state.pot += p.committedThisStreet;
    p.committedThisStreet = 0;
    p.hasActedThisRound = false;
  }
  state.currentBet = 0;
  state.minRaise = state.bb;

  const idx = STREETS.indexOf(state.street);
  if (idx < 0 || idx === STREETS.length - 1) {
    // After river -> showdown
    return showdown(state, events);
  }

  // If everyone left is all-in, just deal remaining streets and showdown.
  if (activePlayers(state).filter((p) => !p.allIn).length <= 1
      && nonFolded(state).filter((p) => !p.allIn).length <= 1) {
    return runOutBoard(state, events);
  }

  state.street = STREETS[idx + 1];
  // burn + deal
  const cardsToDeal = state.street === 'flop' ? 3 : 1;
  state.deck.pop(); // burn
  const dealt = [];
  for (let i = 0; i < cardsToDeal; i++) dealt.push(state.deck.pop());
  state.board.push(...dealt);
  events.push({ type: 'STREET', street: state.street, dealt });

  state.toAct = firstToAct(state, state.street);
  if (state.toAct == null) {
    // No one can act (everyone all-in/folded but multiple non-folded => run out).
    return runOutBoard(state, events);
  }
  return { ok: true, state, events };
}

function runOutBoard(state, events) {
  // Run out remaining streets without further action.
  while (state.street !== 'river') {
    const idx = STREETS.indexOf(state.street);
    state.street = STREETS[idx + 1];
    const cardsToDeal = state.street === 'flop' ? 3 : 1;
    state.deck.pop(); // burn
    const dealt = [];
    for (let i = 0; i < cardsToDeal; i++) dealt.push(state.deck.pop());
    state.board.push(...dealt);
    events.push({ type: 'STREET', street: state.street, dealt });
  }
  return showdown(state, events);
}

function showdown(state, events) {
  // Move any remaining committedThisStreet to pot (defensive).
  for (const p of state.players) {
    state.pot += p.committedThisStreet;
    p.committedThisStreet = 0;
  }

  // Build side pots from totalCommitted.
  const seatContribs = state.players.map((p) => ({
    seat: p.seat,
    totalCommitted: p.totalCommitted,
    folded: p.folded
  }));
  const pots = buildSidePots(seatContribs);

  // Handle uncalled bet refund: if the highest contributor's chips above the
  // second-highest were never called, refund the difference. buildSidePots
  // handles this naturally only if multiple players contributed; if only one
  // player contributed at the top level, that pot has 1 contributor and 1
  // eligible — it just goes back to them. But buildSidePots' layer*contributors
  // counts that, so the math is correct.
  // (Detailed test in sidepots.test.js)

  // For each pot, determine winners among eligibleSeats (must be non-folded
  // and have hole cards). Folded players are already excluded by sidepots.
  const distributions = []; // [{ seat, amount }]
  for (const pot of pots) {
    const eligiblePlayers = pot.eligibleSeats.map((s) => playerAt(state, s)).filter(Boolean);
    if (eligiblePlayers.length === 0) continue;
    if (eligiblePlayers.length === 1) {
      distributions.push({ seat: eligiblePlayers[0].seat, amount: pot.amount });
      continue;
    }
    const ranked = rankSeats(
      eligiblePlayers.map((p) => ({ seat: p.seat, hole: p.hole })),
      state.board
    );
    const winners = ranked.filter((r) => r.rank === 0).map((r) => r.seat);
    const ordered = orderForOddChip(winners, state.buttonSeat, maxSeats(state));
    const splits = splitPot(pot.amount, ordered);
    distributions.push(...splits);
  }

  // Apply distributions to stacks.
  const winningsBySeat = {};
  for (const d of distributions) {
    winningsBySeat[d.seat] = (winningsBySeat[d.seat] || 0) + d.amount;
    playerAt(state, d.seat).stack += d.amount;
  }

  state.pot = 0;
  state.street = 'complete';

  // Showdown event (only for hands where >=2 reached showdown)
  const showdownSeats = state.players.filter((p) => !p.folded);
  if (showdownSeats.length >= 2) {
    const ranked = rankSeats(
      showdownSeats.map((p) => ({ seat: p.seat, hole: p.hole })),
      state.board
    );
    events.push({
      type: 'SHOWDOWN',
      board: state.board.slice(),
      seats: ranked.map((r) => ({ seat: r.seat, hole: playerAt(state, r.seat).hole, descr: r.descr, rank: r.rank }))
    });
  }
  events.push({
    type: 'HAND_COMPLETE',
    pots: pots.map((p) => ({ amount: p.amount, eligibleSeats: p.eligibleSeats })),
    distributions,
    winningsBySeat
  });

  return { ok: true, state, events };
}

function endHandUncontested(state, events) {
  // Everyone folded except one player. They win the pot (committed + previous pot).
  for (const p of state.players) {
    state.pot += p.committedThisStreet;
    p.committedThisStreet = 0;
  }
  const winner = nonFolded(state)[0];
  winner.stack += state.pot;
  const total = state.pot;
  state.pot = 0;
  state.street = 'complete';
  events.push({
    type: 'HAND_COMPLETE',
    pots: [{ amount: total, eligibleSeats: [winner.seat] }],
    distributions: [{ seat: winner.seat, amount: total }],
    winningsBySeat: { [winner.seat]: total },
    uncontested: true
  });
  return { ok: true, state, events };
}

function fail(state, code) {
  return { ok: false, error: code, state, events: [] };
}

function maxSeats(state) {
  return Math.max(...state.players.map((p) => p.seat)) + 1;
}

module.exports = {
  createDeck,
  shuffle,
  startHand,
  applyAction,
  legalActions,
  legalRaiseRange,
  bettingRoundComplete,
  // Exposed for tests / debug:
  _internal: { activePlayers, nonFolded, firstToAct, nextToAct, playerAt }
};
