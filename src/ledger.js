'use strict';

const { getDb } = require('./db');

const REASONS = Object.freeze({
  REGISTER_BONUS: 'REGISTER_BONUS',
  CASH_BUYIN: 'CASH_BUYIN',
  CASH_CASHOUT: 'CASH_CASHOUT',
  HAND_WIN: 'HAND_WIN',
  HAND_LOSS: 'HAND_LOSS',
  TWISTER_BUYIN: 'TWISTER_BUYIN',
  TWISTER_PRIZE: 'TWISTER_PRIZE',
  RAKE: 'RAKE',
  ADJUSTMENT: 'ADJUSTMENT'
});

class InsufficientFundsError extends Error {
  constructor(userId, balance, delta) {
    super(`INSUFFICIENT_FUNDS user=${userId} balance=${balance} delta=${delta}`);
    this.code = 'INSUFFICIENT_FUNDS';
  }
}

let _writeTx = null;
let _multiWriteTx = null;

function writeTx(userId, delta, reason, refType = null, refId = null) {
  const db = getDb();
  if (!_writeTx) {
    _writeTx = db.transaction((u, d, r, rt, ri) => {
      const row = db.prepare('SELECT balance_cache FROM users WHERE id=?').get(u);
      if (!row) throw new Error(`USER_NOT_FOUND ${u}`);
      const newBal = row.balance_cache + d;
      if (newBal < 0) throw new InsufficientFundsError(u, row.balance_cache, d);
      db.prepare('UPDATE users SET balance_cache=? WHERE id=?').run(newBal, u);
      const ins = db.prepare(
        `INSERT INTO chip_transactions(user_id,delta,reason,ref_type,ref_id,balance_after)
         VALUES (?,?,?,?,?,?)`
      ).run(u, d, r, rt, ri, newBal);
      return { txId: ins.lastInsertRowid, balanceAfter: newBal };
    });
  }
  return _writeTx(userId, delta, reason, refType, refId);
}

function writeMany(entries) {
  const db = getDb();
  if (!_multiWriteTx) {
    _multiWriteTx = db.transaction((items) => {
      const out = [];
      for (const e of items) {
        const row = db.prepare('SELECT balance_cache FROM users WHERE id=?').get(e.userId);
        if (!row) throw new Error(`USER_NOT_FOUND ${e.userId}`);
        const newBal = row.balance_cache + e.delta;
        if (newBal < 0) throw new InsufficientFundsError(e.userId, row.balance_cache, e.delta);
        db.prepare('UPDATE users SET balance_cache=? WHERE id=?').run(newBal, e.userId);
        const ins = db.prepare(
          `INSERT INTO chip_transactions(user_id,delta,reason,ref_type,ref_id,balance_after)
           VALUES (?,?,?,?,?,?)`
        ).run(e.userId, e.delta, e.reason, e.refType ?? null, e.refId ?? null, newBal);
        out.push({ userId: e.userId, txId: ins.lastInsertRowid, balanceAfter: newBal });
      }
      return out;
    });
  }
  return _multiWriteTx(entries);
}

function getBalance(userId) {
  const db = getDb();
  const row = db.prepare('SELECT balance_cache FROM users WHERE id=?').get(userId);
  return row ? row.balance_cache : null;
}

function recentHistory(userId, limit = 50) {
  const db = getDb();
  return db.prepare(
    `SELECT id, delta, reason, ref_type, ref_id, balance_after, created_at
     FROM chip_transactions WHERE user_id=? ORDER BY id DESC LIMIT ?`
  ).all(userId, limit);
}

module.exports = {
  REASONS,
  writeTx,
  writeMany,
  getBalance,
  recentHistory,
  InsufficientFundsError
};
