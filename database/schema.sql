-- Slovenski Poker schema (full DDL).
-- Idempotent: CREATE TABLE IF NOT EXISTS so init-db.js can run repeatedly.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  nickname TEXT UNIQUE NOT NULL,
  pw_hash TEXT NOT NULL,
  balance_cache INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_login DATETIME
);

CREATE TABLE IF NOT EXISTS tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK(kind IN ('cash','twister')),
  stake_key TEXT NOT NULL,
  small_blind INTEGER NOT NULL,
  big_blind INTEGER NOT NULL,
  max_seats INTEGER NOT NULL,
  min_buyin INTEGER NOT NULL,
  max_buyin INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tables_kind ON tables(kind, big_blind);

CREATE TABLE IF NOT EXISTS hands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id INTEGER NOT NULL REFERENCES tables(id),
  hand_no INTEGER NOT NULL,
  button_seat INTEGER NOT NULL,
  board TEXT,
  rake INTEGER DEFAULT 0,
  started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  ended_at DATETIME
);
CREATE INDEX IF NOT EXISTS idx_hands_table ON hands(table_id, id DESC);

CREATE TABLE IF NOT EXISTS hand_seats (
  hand_id INTEGER NOT NULL REFERENCES hands(id),
  seat INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  hole_cards TEXT NOT NULL,
  starting_stack INTEGER NOT NULL,
  ending_stack INTEGER NOT NULL,
  net INTEGER NOT NULL,
  result TEXT,
  PRIMARY KEY (hand_id, seat)
);

CREATE TABLE IF NOT EXISTS hand_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hand_id INTEGER NOT NULL REFERENCES hands(id),
  street TEXT NOT NULL,
  seat INTEGER NOT NULL,
  action TEXT NOT NULL,
  amount INTEGER DEFAULT 0,
  ts DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_actions_hand ON hand_actions(hand_id, id);

CREATE TABLE IF NOT EXISTS twister_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  buyin INTEGER NOT NULL,
  multiplier INTEGER NOT NULL,
  prize_pool INTEGER NOT NULL,
  rake INTEGER NOT NULL,
  seed TEXT NOT NULL,
  roll INTEGER NOT NULL,
  started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  ended_at DATETIME
);

CREATE TABLE IF NOT EXISTS twister_results (
  game_id INTEGER NOT NULL REFERENCES twister_games(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  finish_pos INTEGER NOT NULL,
  prize INTEGER NOT NULL,
  PRIMARY KEY (game_id, user_id)
);

CREATE TABLE IF NOT EXISTS chip_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  ref_type TEXT,
  ref_id INTEGER,
  balance_after INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tx_user ON chip_transactions(user_id, id DESC);
