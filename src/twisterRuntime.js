'use strict';

// Twister runtime: 3-handed hyper-turbo lottery sit-and-go.
//
// Lifecycle:
//   1. Players "register" at a buy-in tier (table id). They join a queue.
//   2. When 3 players queued, game auto-starts:
//      - Each pays buy-in (CASH/TWISTER_BUYIN ledger).
//      - Wheel spun → multiplier determined; prize pool = buyIn * multiplier.
//      - Twister game inserted in DB.
//      - TWISTER_REVEAL emitted to all 3.
//   3. Game proceeds with hyper-turbo blind escalation. Hold'em engine drives play.
//      - Players bust → recorded in finishOrder.
//      - When 1 player left, that player gets 1st prize. 2nd by elimination order.
//   4. Prizes paid via TWISTER_PRIZE ledger (or no entry if no prize).
//   5. Game persisted in twister_results.

const { getDb } = require('./db');
const ledger = require('./ledger');
const holdem = require('./engine/holdem');
const { spinWheel, distributePrize } = require('./engine/twister');
const {
  STARTING_STACK,
  LEVEL_DURATION_MS,
  BLIND_LEVELS
} = require('./config/twister');

const ACTION_TIMEOUT_MS = 12 * 1000; // hyper-turbo: shorter
const TIME_BANK_MS = 8 * 1000;

let _io = null;
function attachIO(io) { _io = io; }

const games = new Map(); // tableId -> TwisterGame
const queues = new Map(); // tableId -> [{ userId, nickname, socketId }]

class TwisterGame {
  constructor({ tableMeta, players, multiplier, prizePool, payoutFractions, dbId }) {
    this.tableId = tableMeta.id;
    this.meta = tableMeta;
    this.room = `table:${this.tableId}`;
    this.dbId = dbId;
    this.multiplier = multiplier;
    this.prizePool = prizePool;
    this.payoutFractions = payoutFractions;
    this.buyIn = tableMeta.min_buyin;

    // Seats keyed 0/1/2 in registration order.
    this.seats = players.map((p, i) => ({
      seatIdx: i,
      userId: p.userId,
      nickname: p.nickname,
      socketId: p.socketId,
      stack: STARTING_STACK,
      eliminated: false,
      finishPos: null
    }));

    this.handState = null;
    this.handDbId = null;
    this.handNo = 0;
    this.buttonSeat = -1;
    this.actionDeadline = 0;
    this.actionTimer = null;
    this.actionId = 0;

    this.startedAt = Date.now();
    this.blindLevelIdx = 0;
    this.finishOrder = []; // bust order (last to bust = 2nd, second-to-last = 3rd)

    // Schedule blind escalation.
    this._blindTimer = setInterval(() => this._escalateBlinds(), LEVEL_DURATION_MS);
  }

  publicState() {
    return {
      tableId: this.tableId,
      kind: 'twister',
      multiplier: this.multiplier,
      prizePool: this.prizePool,
      payoutFractions: this.payoutFractions,
      maxSeats: 3,
      buttonSeat: this.buttonSeat,
      blindLevel: this.blindLevelIdx,
      blinds: BLIND_LEVELS[this.blindLevelIdx],
      seats: this.seats.map((s) => ({
        userId: s.userId,
        nickname: s.nickname,
        stack: s.stack,
        eliminated: s.eliminated,
        finishPos: s.finishPos,
        connected: !!s.socketId
      })),
      hand: this.handState ? {
        handId: this.handDbId,
        street: this.handState.street,
        board: this.handState.board.slice(),
        pot: this.handState.pot + this.handState.players.reduce((sum, p) => sum + p.committedThisStreet, 0),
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

  attachSpectator() {}
  attachSocketIfSeated({ userId, socketId }) {
    const s = this.seats.find((x) => x.userId === userId);
    if (s) s.socketId = socketId;
  }
  resendPrivateCards({ userId, socketId }) {
    if (!this.handState) return;
    const me = this.handState.players.find((p) => p.userId === userId);
    if (me && socketId) {
      _io.to(socketId).emit('PRIVATE_CARDS', {
        tableId: this.tableId, handId: this.handDbId, seat: me.seat, cards: me.hole
      });
    }
  }

  startNextHand() {
    const alive = this.seats.filter((s) => !s.eliminated && s.stack > 0);
    if (alive.length < 2) {
      this._finishGame();
      return;
    }

    // Move button to next alive seat.
    if (this.buttonSeat < 0) {
      this.buttonSeat = alive[0].seatIdx;
    } else {
      const order = alive.map((s) => s.seatIdx).sort((a, b) => a - b);
      const idx = order.indexOf(this.buttonSeat);
      if (idx < 0) this.buttonSeat = order[0];
      else this.buttonSeat = order[(idx + 1) % order.length];
    }

    const players = this.seats.map((s) => ({
      seat: s.seatIdx,
      userId: s.userId,
      stack: s.stack,
      sittingOut: s.eliminated || s.stack === 0
    }));

    const lvl = BLIND_LEVELS[Math.min(this.blindLevelIdx, BLIND_LEVELS.length - 1)];
    this.handState = holdem.startHand({
      players,
      buttonSeat: this.buttonSeat,
      sb: lvl.sb,
      bb: lvl.bb
    });

    const db = getDb();
    this.handNo += 1;
    const ins = db.prepare(
      `INSERT INTO hands(table_id, hand_no, button_seat) VALUES (?,?,?)`
    ).run(this.tableId, this.handNo, this.buttonSeat);
    this.handDbId = ins.lastInsertRowid;
    this.startingStacks = {};
    for (const p of players) this.startingStacks[p.seat] = p.stack;
    const seatIns = db.prepare(
      `INSERT INTO hand_seats(hand_id, seat, user_id, hole_cards, starting_stack, ending_stack, net)
       VALUES (?,?,?,?,?,?,0)`
    );
    for (const p of this.handState.players) {
      seatIns.run(this.handDbId, p.seat, p.userId, p.hole.join(''), p.stack + p.totalCommitted, p.stack);
    }

    _io.to(this.room).emit('HAND_START', {
      tableId: this.tableId,
      handId: this.handDbId,
      handNo: this.handNo,
      buttonSeat: this.buttonSeat,
      sb: lvl.sb,
      bb: lvl.bb
    });
    for (const p of this.handState.players) {
      const s = this.seats[p.seat];
      if (s.socketId) {
        _io.to(s.socketId).emit('PRIVATE_CARDS', {
          tableId: this.tableId, handId: this.handDbId, seat: p.seat, cards: p.hole
        });
      }
    }
    _io.to(this.room).emit('TABLE_STATE', this.publicState());
    this._scheduleAction();
  }

  handleAction({ userId, payload }) {
    if (!this.handState) throw err('NO_ACTIVE_HAND');
    const seat = this.seats.find((s) => s.userId === userId);
    if (!seat) throw err('NOT_SEATED');
    if (this.handState.toAct !== seat.seatIdx) throw err('NOT_YOUR_TURN');
    if (payload.actionId !== this.actionId) throw err('STALE_ACTION');

    const result = holdem.applyAction(this.handState, {
      seat: seat.seatIdx,
      type: payload.type,
      amount: payload.amount
    });
    if (!result.ok) throw err(result.error);

    this._processEvents(result.events);
    if (result.state.street !== 'complete') {
      _io.to(this.room).emit('TABLE_STATE', this.publicState());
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
    const totalMs = ACTION_TIMEOUT_MS + TIME_BANK_MS;
    this.actionDeadline = Date.now() + totalMs;
    this.actionId += 1;

    const range = holdem.legalRaiseRange(this.handState, seatIdx);
    if (seat.socketId) {
      _io.to(seat.socketId).emit('ACTION_PROMPT', {
        tableId: this.tableId,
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
    const toCall = this.handState.currentBet -
      this.handState.players.find((p) => p.seat === seatIdx).committedThisStreet;
    const action = toCall === 0 ? 'CHECK' : 'FOLD';
    const result = holdem.applyAction(this.handState, { seat: seatIdx, type: action });
    if (result.ok) {
      this._processEvents(result.events);
      if (result.state.street !== 'complete') {
        _io.to(this.room).emit('TABLE_STATE', this.publicState());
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
        _io.to(this.room).emit('ACTION', {
          tableId: this.tableId, handId: this.handDbId,
          seat: ev.seat, action: ev.action, amount: ev.amount || 0
        });
      } else if (ev.type === 'STREET') {
        _io.to(this.room).emit('STREET', {
          tableId: this.tableId, handId: this.handDbId,
          street: ev.street, dealt: ev.dealt
        });
      } else if (ev.type === 'SHOWDOWN') {
        _io.to(this.room).emit('SHOWDOWN', {
          tableId: this.tableId, handId: this.handDbId,
          board: ev.board, seats: ev.seats
        });
      }
    }
  }

  _finalizeHand(events) {
    const handDone = events.find((e) => e.type === 'HAND_COMPLETE');
    if (!handDone) return;
    this._clearActionTimer();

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

      // Bust check: stack now 0.
      if (endStack === 0 && !seat.eliminated) {
        seat.eliminated = true;
        this.finishOrder.push(seat.seatIdx);
      }
    }

    db.prepare(`UPDATE hands SET board=?, ended_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(this.handState.board.join(''), this.handDbId);

    _io.to(this.room).emit('HAND_END', {
      tableId: this.tableId,
      handId: this.handDbId,
      pots: handDone.pots,
      distributions: handDone.distributions,
      uncontested: !!handDone.uncontested
    });

    this.handState = null;
    this.handDbId = null;

    const alive = this.seats.filter((s) => !s.eliminated);
    if (alive.length <= 1) {
      this._finishGame();
      return;
    }

    setTimeout(() => this.startNextHand(), 2000);
  }

  _escalateBlinds() {
    if (this.blindLevelIdx < BLIND_LEVELS.length - 1) {
      this.blindLevelIdx += 1;
      _io.to(this.room).emit('BLIND_LEVEL', {
        tableId: this.tableId,
        level: this.blindLevelIdx,
        blinds: BLIND_LEVELS[this.blindLevelIdx]
      });
    }
  }

  _finishGame() {
    if (this._blindTimer) { clearInterval(this._blindTimer); this._blindTimer = null; }
    this._clearActionTimer();

    // Determine final standings: 1st = last surviving, 2nd = last to bust, 3rd = first to bust.
    const winnerSeat = this.seats.find((s) => !s.eliminated);
    if (winnerSeat) {
      winnerSeat.finishPos = 1;
    }
    // finishOrder: [first-to-bust, second-to-bust]. They get 3rd and 2nd respectively.
    if (this.finishOrder.length >= 1) this.seats[this.finishOrder[0]].finishPos = 3;
    if (this.finishOrder.length >= 2) this.seats[this.finishOrder[1]].finishPos = 2;

    // Distribute prizes.
    const dist = distributePrize(this.prizePool, this.payoutFractions);
    const db = getDb();
    const resultIns = db.prepare(
      `INSERT INTO twister_results(game_id, user_id, finish_pos, prize) VALUES (?,?,?,?)`
    );

    const ledgerEntries = [];
    for (const seat of this.seats) {
      const payoutEntry = dist.find((d) => d.finishPos === seat.finishPos);
      const prize = payoutEntry ? payoutEntry.prize : 0;
      resultIns.run(this.dbId, seat.userId, seat.finishPos || 3, prize);
      if (prize > 0) {
        ledgerEntries.push({
          userId: seat.userId,
          delta: prize,
          reason: ledger.REASONS.TWISTER_PRIZE,
          refType: 'twister_game',
          refId: this.dbId
        });
      }
    }

    if (ledgerEntries.length > 0) ledger.writeMany(ledgerEntries);

    db.prepare(`UPDATE twister_games SET ended_at=CURRENT_TIMESTAMP WHERE id=?`).run(this.dbId);

    _io.to(this.room).emit('TWISTER_FINISH', {
      tableId: this.tableId,
      gameId: this.dbId,
      multiplier: this.multiplier,
      prizePool: this.prizePool,
      results: this.seats.map((s) => ({
        userId: s.userId, nickname: s.nickname,
        finishPos: s.finishPos, prize: (dist.find((d) => d.finishPos === s.finishPos) || {}).prize || 0
      }))
    });

    games.delete(this.tableId);
    // Broadcast lobby refresh.
    require('./lobby').broadcastLobby();
  }
}

const manager = {
  queueSize(tableId) {
    const q = queues.get(tableId);
    return q ? q.length : 0;
  },

  register({ tableId, userId, nickname, socketId }) {
    if (games.has(tableId)) throw err('GAME_IN_PROGRESS');
    const db = getDb();
    const meta = db.prepare(`SELECT * FROM tables WHERE id=? AND kind='twister'`).get(tableId);
    if (!meta) throw err('TABLE_NOT_FOUND');

    if (!queues.has(tableId)) queues.set(tableId, []);
    const q = queues.get(tableId);
    if (q.find((p) => p.userId === userId)) throw err('ALREADY_QUEUED');

    // Check balance up front.
    const bal = ledger.getBalance(userId);
    if (bal < meta.min_buyin) throw err('INSUFFICIENT_FUNDS');

    q.push({ userId, nickname, socketId });
    require('./lobby').broadcastLobby();

    if (q.length >= 3) {
      const players = q.splice(0, 3);
      _startGame(meta, players);
    }
  },

  unregister({ tableId, userId }) {
    const q = queues.get(tableId);
    if (!q) return;
    const idx = q.findIndex((p) => p.userId === userId);
    if (idx >= 0) {
      q.splice(idx, 1);
      require('./lobby').broadcastLobby();
    }
  }
};

function _startGame(tableMeta, players) {
  // Charge buy-ins atomically.
  const buyIn = tableMeta.min_buyin;
  const entries = players.map((p) => ({
    userId: p.userId,
    delta: -buyIn,
    reason: ledger.REASONS.TWISTER_BUYIN,
    refType: 'table',
    refId: tableMeta.id
  }));
  try {
    ledger.writeMany(entries);
  } catch (e) {
    // If buy-in fails for any player, refund those who succeeded; let caller handle.
    // ledger.writeMany is atomic (single transaction) so all-or-nothing — no refund needed.
    for (const p of players) {
      if (p.socketId) _io.to(p.socketId).emit('ERROR', { code: 'BUYIN_FAILED' });
    }
    return;
  }

  // Spin wheel.
  const { tier, seed, roll } = spinWheel();
  const prizePool = buyIn * tier.multiplier;
  const rake = (3 * buyIn) - prizePool;

  const db = getDb();
  const ins = db.prepare(
    `INSERT INTO twister_games(buyin, multiplier, prize_pool, rake, seed, roll)
     VALUES (?,?,?,?,?,?)`
  ).run(buyIn, tier.multiplier, prizePool, rake, seed, roll);
  const dbId = ins.lastInsertRowid;

  const game = new TwisterGame({
    tableMeta, players,
    multiplier: tier.multiplier,
    prizePool,
    payoutFractions: tier.payouts,
    dbId
  });
  games.set(tableMeta.id, game);

  // Subscribe sockets to the table room.
  for (const p of players) {
    if (p.socketId && _io) {
      const sock = _io.sockets.sockets.get(p.socketId);
      if (sock) sock.join(`table:${tableMeta.id}`);
    }
  }

  _io.to(`table:${tableMeta.id}`).emit('TWISTER_REVEAL', {
    tableId: tableMeta.id,
    gameId: dbId,
    multiplier: tier.multiplier,
    prizePool,
    payoutFractions: tier.payouts,
    seats: game.seats.map((s) => ({
      seatIdx: s.seatIdx, userId: s.userId, nickname: s.nickname, stack: s.stack
    }))
  });

  setTimeout(() => game.startNextHand(), 4000); // brief reveal delay
  require('./lobby').broadcastLobby();
}

function get(tableId) {
  return games.get(tableId) || null;
}

function handleDisconnect({ socketId }) {
  for (const q of queues.values()) {
    for (let i = q.length - 1; i >= 0; i--) {
      if (q[i].socketId === socketId) q.splice(i, 1);
    }
  }
  for (const game of games.values()) {
    for (const seat of game.seats) {
      if (seat.socketId === socketId) seat.socketId = null;
    }
  }
}

function err(code) { const e = new Error(code); e.code = code; return e; }

module.exports = {
  attachIO,
  manager,
  get,
  queueSize: (id) => manager.queueSize(id),
  handleDisconnect,
  games,
  queues
};
