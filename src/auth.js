'use strict';

const express = require('express');
const bcrypt = require('bcrypt');
const { getDb } = require('./db');
const ledger = require('./ledger');

const REGISTER_BONUS = 10000;
const BCRYPT_ROUNDS = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NICK_RE = /^[A-Za-z0-9_]{3,20}$/;

const router = express.Router();

router.post('/register', async (req, res) => {
  const { email, nickname, password } = req.body || {};
  if (!email || !EMAIL_RE.test(email)) return res.status(400).json({ error: 'INVALID_EMAIL' });
  if (!nickname || !NICK_RE.test(nickname)) return res.status(400).json({ error: 'INVALID_NICKNAME' });
  if (!password || password.length < 8) return res.status(400).json({ error: 'WEAK_PASSWORD' });

  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email=? OR nickname=?').get(email, nickname);
  if (existing) return res.status(409).json({ error: 'USER_EXISTS' });

  const pwHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const result = db.prepare(
    `INSERT INTO users(email, nickname, pw_hash, balance_cache) VALUES (?,?,?,0)`
  ).run(email, nickname, pwHash);
  const userId = result.lastInsertRowid;

  ledger.writeTx(userId, REGISTER_BONUS, ledger.REASONS.REGISTER_BONUS);

  req.session.userId = userId;
  req.session.nickname = nickname;
  res.json({ id: userId, nickname, balance: REGISTER_BONUS });
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'MISSING_FIELDS' });

  const db = getDb();
  const user = db.prepare('SELECT id, nickname, pw_hash, balance_cache FROM users WHERE email=?').get(email);
  if (!user) return res.status(401).json({ error: 'INVALID_CREDENTIALS' });

  const ok = await bcrypt.compare(password, user.pw_hash);
  if (!ok) return res.status(401).json({ error: 'INVALID_CREDENTIALS' });

  db.prepare('UPDATE users SET last_login=CURRENT_TIMESTAMP WHERE id=?').run(user.id);

  req.session.userId = user.id;
  req.session.nickname = user.nickname;
  res.json({ id: user.id, nickname: user.nickname, balance: user.balance_cache });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

router.get('/me', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });
  const balance = ledger.getBalance(req.session.userId);
  res.json({ id: req.session.userId, nickname: req.session.nickname, balance });
});

function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });
  next();
}

module.exports = { router, requireAuth, REGISTER_BONUS };
