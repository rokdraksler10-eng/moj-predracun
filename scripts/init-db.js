'use strict';

// Initializes SQLite schema and seeds default cash + twister tables.
// Idempotent: safe to run multiple times.

const { initDb, getDb } = require('../src/db');
const { CASH_STAKES, toRow: cashRow } = require('../src/config/stakes');
const { BUY_IN_TIERS, tierToTableRow } = require('../src/config/twister');

initDb();
const db = getDb();

const upsert = db.prepare(
  `INSERT INTO tables(kind, stake_key, small_blind, big_blind, max_seats, min_buyin, max_buyin)
   SELECT @kind, @stake_key, @small_blind, @big_blind, @max_seats, @min_buyin, @max_buyin
   WHERE NOT EXISTS (SELECT 1 FROM tables WHERE stake_key=@stake_key)`
);

let inserted = 0;
for (const stake of CASH_STAKES) {
  const r = upsert.run(cashRow(stake));
  inserted += r.changes;
}
for (const tier of BUY_IN_TIERS) {
  const r = upsert.run(tierToTableRow(tier));
  inserted += r.changes;
}

console.log(`[init-db] schema ready, seeded ${inserted} new tables`);
console.log(`[init-db] total tables: ${db.prepare('SELECT COUNT(*) c FROM tables').get().c}`);
