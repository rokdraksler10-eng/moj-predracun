'use strict';

// Per-table runtime: orchestrates seats, buy-ins, hand starts, action timeouts,
// socket broadcasts, and ledger writes. One instance per cash table.
// Twister tables are managed by twisterRuntime.js which composes this.

const { getDb } = require('./db');
const ledger = require('./ledger');
const holdem = require('./engine/holdem');

const ACTION_TIMEOUT_MS = 15 * 1000;
const TIME_BANK_MS = 30 * 1000;
const HAND_DELAY_MS = 2500;

class CashTable {
  constructor({ tableMeta, io }) {
    this.id = tableMeta.id;
    this.meta = tableMeta;
    this.io = io;
    this.room = `table:${this.id}`;
    // Seats: array of length max_seats; each entry null or { userId, nickname, stack, sittingOut, socketId, timeBank, disconnectAt }
    this.seats = new Array(tableMeta.max_seats).fill(null);
    this.buttonSeat = -1; // moves to first seated on first hand
    this.handState = null;  // current holdem state (null between hands)
    this.handDbId = null;
    this.handNo = 0;
    this.actionDeadline = 0;
    this.actionTimer = null;
    this.actionId = 0;
    this.recentPots = []; // for avg-pot lobby display
    this.spectators = new Set(); // socket ids watching but not seated
  }

  // ---------- Seat management ----------

  hasUser(userId) {
    return this.seats.some((s) => s && s.userId === userId);
  }

  findSeat(userId) {
    return this.seats.findIndex((s) => s && s.userId === userId);
  }

  numSeated() {
    return this.seats.filter(Boolean).length;
  }

  numActiveForPlay() {
    return this.seats.filter((s) => s && !s.sittingOut && s.stack > 0).length;
  }

  sit({ userId, nickname, seatIdx, buyIn, socketId }) {
    if (seatIdx < 0 || seatIdx >= this.seats.length) throw err('INVALID_SEAT');
    if (this.seats[seatIdx]) throw err('SEAT_TAKEN');
    if (this.hasUser(userId)) throw err('ALREADY_SEATED');
    if (buyIn < this.meta.min_buyin || buyIn > this.meta.max_buyin) throw err('INVALID_BUYIN');

    // Atomic: deduct chips from user balance.
    ledger.writeTx(userId, -buyIn, ledger.REASONS.CASH_BUYIN, 'table', this.id);

    this.seats[seatIdx] = {
      userId, nickname,
      stack: buyIn,
      sittingOut: false,
      socketId,
      timeBank: TIME_BANK_MS,
      disconnectAt: 0
    };
    this.broadcastState();
    this.maybeStartHand();
  }

  stand({ userId }) {
    const seatIdx = this.findSeat(userId);
    if (seatIdx < 0) throw err('NOT_SEATED');
    // Cannot stand mid-hand if currently in the hand and not folded.
    if (this.handState && this.handState.street !== 'complete') {
      const inHand = this.handState.players.find((p) => p.userId === userId && !p.folded);
      if (inHand) {
        // Mark sitting out; will return chips after the hand completes.
        this.seats[seatIdx].sittingOut = true;
        this.seats[seatIdx].pendingStand = true;
        this.broadcastState();
        return;
      }
    }
    this._returnChips(seatIdx);
  }

  _returnChips(seatIdx) {
    const seat = this.seats[seatIdx];
    if (!seat) return;
    if (seat.stack > 0) {
      ledger.writeTx(seat.userId, seat.stack, ledger.REASONS.CASH_CASHOUT, 'table', this.id);
    }
    this.seats[seatIdx] = null;
    this.broadcastState();
  }

  setSittingOut({ userId, value }) {
    const seatIdx = this.findSeat(userId);
    if (seatIdx < 0) return;
    this.seats[seatIdx].sittingOut = !!value;
    this.broadcastState();
  }

  attachSocket({ userId, socketId }) {
    const seatIdx = this.findSeat(userId);
    if (seatIdx < 0) return;
    this.seats[seatIdx].socketId = socketId;
    this.seats[seatIdx].disconnectAt = 0;
  }

  detachSocket({ socketId }) {
    for (const seat of this.seats) {
      if (seat && seat.socketId === socketId) {
        seat.socketId = null;
        seat.disconnectAt = Date.now();
      }
    }
  }

  // ---------- Hand lifecycle ----------

  maybeStartHand() {
    if (this.handState) return;
    if (this.numActiveForPlay() < 2) return;
    setTimeout(() => this.startHand(), HAND_DELAY_MS);
  }

  startHand() {
    if (this.handState) return;
    // Move button to next seated, non-sitting-out seat with stack > 0.
    const eligible = [];
    for (let i = 0; i < this.seats.length; i++) {
      const s = this.seats[i];
      if (s && !s.sittingOut && s.stack > 0) eligible.push(i);
    }
    if (eligible.length < 2) return;

    if (this.buttonSeat < 0 || !eligible.includes(this.buttonSeat)) {
      this.buttonSeat = eligible[0];
    } else {
      const idx = eligible.indexOf(this.buttonSeat);
      this.buttonSeat = eligible[(idx + 1) % eligible.length];
    }

    const players = this.seats.map((s, i) => {
      if (!s) return null;
      return {
        seat: i,
        userId: s.userId,
        stack: s.stack,
        sittingOut: s.sittingOut || s.stack === 0
      };
    }).filter(Boolean);

    const startingStacks = {};
    for (const p of players) startingStacks[p.seat] = p.stack;

    this.handState = holdem.startHand({
      players,
      buttonSeat: this.buttonSeat,
      sb: this.meta.small_blind,
      bb: this.meta.big_blind
    });

    // Persist hand row.
    const db = getDb();
    this.handNo += 1;
    const ins = db.prepare(
      `INSERT INTO hands(table_id, hand_no, button_seat) VALUES (?,?,?)`
    ).run(this.id, this.handNo, this.buttonSeat);
    this.handDbId = ins.lastInsertRowid;
    this.startingStacks = startingStacks;

    // Persist hand_seats with hole cards.
    const seatIns = db.prepare(
      `INSERT INTO hand_seats(hand_id, seat, user_id, hole_cards, starting_stack, ending_stack, net)
       VALUES (?,?,?,?,?,?,0)`
    );
    for (const p of this.handState.players) {
      seatIns.run(this.handDbId, p.seat, p.userId, p.hole.join(''), p.stack + p.totalCommitted, p.stack);
    }

    // Broadcast hand start (without hole cards).
    this.io.to(this.room).emit('HAND_START', {
      tableId: this.id,
      handId: this.handDbId,
      handNo: this.handNo,
      buttonSeat: this.buttonSeat,
      sb: this.meta.small_blind,
      bb: this.meta.big_blind
    });

    // Send PRIVATE_CARDS to each seated player's socket.
    for (const p of this.handState.players) {
      const seat = this.seats[p.seat];
      if (seat && seat.socketId) {
        this.io.to(seat.socketId).emit('PRIVATE_CARDS', {
          tableId: this.id,
          handId: this.handDbId,
          seat: p.seat,
          cards: p.hole
        });
      }
    }

    this._broadcastTableState();
    this._scheduleAction();
  }

  // ---------- Action handling ----------

  handleAction({ userId, payload }) {
    if (!this.handState) throw err('NO_ACTIVE_HAND');
    const seatIdx = this.findSeat(userId);
    if (seatIdx < 0) throw err('NOT_SEATED');
    if (this.handState.toAct !== seatIdx) throw err('NOT_YOUR_TURN');
    if (payload.actionId !== this.actionId) throw err('STALE_ACTION');

    const result = holdem.applyAction(this.handState, {
      seat: seatIdx,
      type: payload.type,
      amount: payload.amount
    });
    if (!result.ok) throw err(result.error);

    this._processEvents(result.events);
    if (result.state.street !== 'complete') {
      this._broadcastTableState();
      this._scheduleAction();
    } else {
      this._finalizeHand(result.events);
    }
  }

  _scheduleAction() {
    this._clearActionTimer();
    if (!this.handState || this.handState.toAct == null) return;
    const seatIdx = this.handState.toAct;
    const seat = this.seats[seatIdx];
    const bank = seat ? seat.timeBank : 0;
    const totalMs = ACTION_TIMEOUT_MS + bank;
    this.actionDeadline = Date.now() + totalMs;
    this.actionId += 1;

    const range = holdem.legalRaiseRange(this.handState, seatIdx);
    if (seat && seat.socketId) {
      this.io.to(seat.socketId).emit('ACTION_PROMPT', {
        tableId: this.id,
        handId: this.handDbId,
        seat: seatIdx,
        legal: holdem.legalActions(this.handState, seatIdx),
        minRaise: range ? range.min : 0,
        maxRaise: range ? range.max : 0,
        toCall: Math.max(0, this.handState.currentBet -
          this.handState.players.find((p) => p.seat === seatIdx).committedThisStreet),
        deadline: this.actionDeadline,
        actionId: this.actionId
      });
    }

    this.actionTimer = setTimeout(() => this._timeout(seatIdx), totalMs);
  }

  _clearActionTimer() {
    if (this.actionTimer) { clearTimeout(this.actionTimer); this.actionTimer = null; }
  }

  _timeout(seatIdx) {
    if (!this.handState || this.handState.toAct !== seatIdx) return;
    const seat = this.seats[seatIdx];
    if (seat) {
      seat.timeBank = 0;
      seat.sittingOut = true; // auto sit-out on timeout
    }
    const toCall = this.handState.currentBet -
      this.handState.players.find((p) => p.seat === seatIdx).committedThisStreet;
    const action = toCall === 0 ? 'CHECK' : 'FOLD';
    const result = holdem.applyAction(this.handState, { seat: seatIdx, type: action });
    if (result.ok) {
      this._processEvents(result.events);
      if (result.state.street !== 'complete') {
        this._broadcastTableState();
        this._scheduleAction();
      } else {
        this._finalizeHand(result.events);
      }
    }
  }

  _processEvents(events) {
    const db = getDb();
    const actIns = db.prepare(
      `INSERT INTO hand_actions(hand_id, street, seat, action, amount) VALUES (?,?,?,?,?)`
    );
    for (const ev of events) {
      if (ev.type === 'ACTION') {
        actIns.run(this.handDbId, this.handState.street, ev.seat, ev.action, ev.amount || 0);
        this.io.to(this.room).emit('ACTION', {
          tableId: this.id, handId: this.handDbId,
          seat: ev.seat, action: ev.action, amount: ev.amount || 0
        });
      } else if (ev.type === 'STREET') {
        this.io.to(this.room).emit('STREET', {
          tableId: this.id, handId: this.handDbId,
          street: ev.street, dealt: ev.dealt
        });
      } else if (ev.type === 'SHOWDOWN') {
        this.io.to(this.room).emit('SHOWDOWN', {
          tableId: this.id, handId: this.handDbId,
          board: ev.board, seats: ev.seats
        });
      }
    }
  }

  _finalizeHand(events) {
    const handDone = events.find((e) => e.type === 'HAND_COMPLETE');
    if (!handDone) return;
    this._clearActionTimer();

    // Update seat stacks from engine state, write ledger, persist hand_seats final.
    const ledgerEntries = [];
    const db = getDb();
    const seatUpdate = db.prepare(
      `UPDATE hand_seats SET ending_stack=?, net=?, result=? WHERE hand_id=? AND seat=?`
    );

    for (const p of this.handState.players) {
      const seat = this.seats[p.seat];
      if (!seat) continue;
      const startStack = this.startingStacks[p.seat] || 0;
      const endStack = p.stack;
      const net = endStack - startStack;
      seat.stack = endStack;

      const result = p.folded ? 'folded' :
        (handDone.winningsBySeat[p.seat] > 0 ? 'won' : 'lost');
      seatUpdate.run(endStack, net, result, this.handDbId, p.seat);

      if (net !== 0) {
        ledgerEntries.push({
          userId: seat.userId,
          delta: net,
          reason: net > 0 ? ledger.REASONS.HAND_WIN : ledger.REASONS.HAND_LOSS,
          refType: 'hand',
          refId: this.handDbId
        });
      }
    }

    if (ledgerEntries.length > 0) {
      ledger.writeMany(ledgerEntries);
    }

    db.prepare(`UPDATE hands SET board=?, ended_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(this.handState.board.join(''), this.handDbId);

    // Track recent pots for lobby avg.
    const totalPot = Object.values(handDone.winningsBySeat).reduce((a, b) => a + b, 0);
    this.recentPots.push(totalPot);
    if (this.recentPots.length > 20) this.recentPots.shift();

    this.io.to(this.room).emit('HAND_END', {
      tableId: this.id,
      handId: this.handDbId,
      pots: handDone.pots,
      distributions: handDone.distributions,
      uncontested: !!handDone.uncontested
    });

    // Process pending stand-ups, busts.
    for (let i = 0; i < this.seats.length; i++) {
      const s = this.seats[i];
      if (!s) continue;
      if (s.pendingStand || s.stack === 0) {
        this._returnChips(i);
      }
    }

    this.handState = null;
    this.handDbId = null;
    this._broadcastTableState();
    this.maybeStartHand();
  }

  // ---------- Broadcast ----------

  publicState() {
    return {
      tableId: this.id,
      stake_key: this.meta.stake_key,
      sb: this.meta.small_blind,
      bb: this.meta.big_blind,
      maxSeats: this.meta.max_seats,
      buttonSeat: this.buttonSeat,
      seats: this.seats.map((s) => s ? {
        userId: s.userId,
        nickname: s.nickname,
        stack: s.stack,
        sittingOut: !!s.sittingOut,
        connected: !!s.socketId
      } : null),
      hand: this.handState ? {
        handId: this.handDbId,
        street: this.handState.street,
        board: this.handState.board.slice(),
        pot: this.handState.pot + this.handState.players.reduce((s, p) => s + p.committedThisStreet, 0),
        currentBet: this.handState.currentBet,
        toAct: this.handState.toAct,
        actionDeadline: this.actionDeadline,
        seatBets: this.handState.players.map((p) => ({
          seat: p.seat,
          committedThisStreet: p.committedThisStreet,
          folded: p.folded,
          allIn: p.allIn
        }))
      } : null
    };
  }

  _broadcastTableState() {
    this.io.to(this.room).emit('TABLE_STATE', this.publicState());
  }

  broadcastState() { this._broadcastTableState(); }

  lobbySummary() {
    const seatsFilled = this.numSeated();
    const avgPot = this.recentPots.length === 0 ? 0 :
      Math.round(this.recentPots.reduce((a, b) => a + b, 0) / this.recentPots.length);
    return { id: this.id, seatsFilled, avgPot };
  }
}

function err(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

module.exports = { CashTable };
