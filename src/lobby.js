'use strict';

const express = require('express');
const { getDb } = require('./db');

const router = express.Router();

// GET /api/lobby/tables — list of all cash + twister tables (full set in DB).
// In phase 4 this will be augmented with live state (seats filled, avg pot, waitlist).
router.get('/tables', (req, res) => {
  const db = getDb();
  const tables = db.prepare(
    `SELECT id, kind, stake_key, small_blind, big_blind, max_seats, min_buyin, max_buyin
     FROM tables ORDER BY kind, big_blind, id`
  ).all();
  res.json({ tables });
});

module.exports = { router };
