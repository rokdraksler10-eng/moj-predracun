'use strict';

const express = require('express');
const { getDb } = require('./db');
const { CashTable } = require('./tableRuntime');

const router = express.Router();

// Registry of live runtimes, indexed by table id.
const runtimes = new Map();
let _io = null;
let _twisterMgr = null;

function attachIO(io) { _io = io; }
function attachTwisterManager(mgr) { _twisterMgr = mgr; }

function getRuntime(tableId) {
  if (runtimes.has(tableId)) return runtimes.get(tableId);
  const db = getDb();
  const meta = db.prepare(
    `SELECT id, kind, stake_key, small_blind, big_blind, max_seats, min_buyin, max_buyin
     FROM tables WHERE id=?`
  ).get(tableId);
  if (!meta) return null;
  if (meta.kind !== 'cash') return null; // twister handled separately
  const rt = new CashTable({ tableMeta: meta, io: _io });
  runtimes.set(tableId, rt);
  return rt;
}

function listTables() {
  const db = getDb();
  const tables = db.prepare(
    `SELECT id, kind, stake_key, small_blind, big_blind, max_seats, min_buyin, max_buyin
     FROM tables ORDER BY kind, big_blind, id`
  ).all();
  return tables.map((t) => {
    if (t.kind === 'cash') {
      const rt = runtimes.get(t.id);
      const live = rt ? rt.lobbySummary() : { seatsFilled: 0, avgPot: 0 };
      return { ...t, seatsFilled: live.seatsFilled, avgPot: live.avgPot };
    }
    if (t.kind === 'twister') {
      const queue = _twisterMgr ? _twisterMgr.queueSize(t.id) : 0;
      return { ...t, queueSize: queue };
    }
    return t;
  });
}

function broadcastLobby() {
  if (!_io) return;
  _io.to('lobby').emit('LOBBY_UPDATE', { tables: listTables() });
}

router.get('/tables', (req, res) => {
  res.json({ tables: listTables() });
});

router.get('/tables/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const db = getDb();
  const meta = db.prepare(
    `SELECT id, kind, stake_key, small_blind, big_blind, max_seats, min_buyin, max_buyin
     FROM tables WHERE id=?`
  ).get(id);
  if (!meta) return res.status(404).json({ error: 'TABLE_NOT_FOUND' });
  res.json({ table: meta });
});

module.exports = {
  router,
  attachIO,
  attachTwisterManager,
  getRuntime,
  runtimes,
  listTables,
  broadcastLobby
};
