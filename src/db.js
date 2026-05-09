'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'poker.db');
const SCHEMA_FILE = path.join(__dirname, '..', 'database', 'schema.sql');

let _db = null;

function getDb() {
  if (_db) return _db;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  _db = new Database(DB_FILE);
  _db.pragma('journal_mode = WAL');
  _db.pragma('foreign_keys = ON');
  return _db;
}

function initDb() {
  const db = getDb();
  const schema = fs.readFileSync(SCHEMA_FILE, 'utf8');
  db.exec(schema);
  return db;
}

module.exports = { getDb, initDb };
