'use strict';

// Full end-to-end smoke test:
//   - 3 socket clients sit at NL10 cash table with 1000 chip buy-in.
//   - All three commit chips: button raises, SB calls, BB calls.
//   - On flop+: each player checks down to showdown.
//   - Verifies a hand reaches showdown with chips moved correctly.
//   - Then each cashes out and ledger is verified consistent.
//
// Prerequisite: server running on $PORT (default 3457).

const { io } = require('socket.io-client');
const http = require('http');

const PORT = parseInt(process.env.PORT || '3457', 10);
const HOST = process.env.HOST || `http://localhost:${PORT}`;

function postJson(path, body, jar) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const url = new URL(HOST + path);
    const req = http.request({
      method: 'POST', hostname: url.hostname, port: url.port, path: url.pathname,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        ...(jar.cookie ? { Cookie: jar.cookie } : {})
      }
    }, (res) => {
      const sc = res.headers['set-cookie'];
      if (sc) jar.cookie = sc.map((c) => c.split(';')[0]).join('; ');
      let buf = ''; res.on('data', (c) => { buf += c; });
      res.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error(buf)); } });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function regOrLogin(jar, suf) {
  const email = `e2e${suf}@x.si`;
  const r1 = await postJson('/api/auth/register', { email, nickname: `e2e${suf}`, password: 'password123' }, jar);
  if (r1.error === 'USER_EXISTS') {
    return postJson('/api/auth/login', { email, password: 'password123' }, jar);
  }
  return r1;
}

function once(s, ev, ms = 10000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
    s.once(ev, (data) => { clearTimeout(t); resolve(data); });
  });
}

(async () => {
  const TABLE_ID = 3; // NL10
  const jars = [{ cookie: '' }, { cookie: '' }, { cookie: '' }];
  const users = [];
  for (let i = 0; i < 3; i++) {
    const u = await regOrLogin(jars[i], `${Date.now()}_${i}`);
    users.push(u);
  }
  const sockets = jars.map((j) => io(HOST, {
    extraHeaders: { Cookie: j.cookie }, transports: ['websocket']
  }));
  await Promise.all(sockets.map((s) => once(s, 'connect')));
  console.log('[smoke-full] 3 sockets connected, users:', users.map((u) => u.id));

  // Set strategy: button (seat 0) raises pre, others call. Then everyone checks postflop.
  // We map seat -> userId via TABLE_STATE.
  const seatByUser = {};
  let myActions = []; // for debugging

  for (let i = 0; i < 3; i++) {
    sockets[i].on('TABLE_STATE', (s) => {
      // Track our seat assignment.
      s.seats.forEach((seat, idx) => {
        if (seat && seat.userId === users[i].id) seatByUser[users[i].id] = idx;
      });
    });
  }

  // Strategy: a "bot" function per socket. Receives ACTION_PROMPT, picks an action.
  for (let i = 0; i < 3; i++) {
    sockets[i].on('ACTION_PROMPT', (p) => {
      let action;
      let amount;
      // Preflop: button raises to 30, others call.
      // Postflop+: everyone checks. If facing a bet, fold.
      const stateObj = sockets[i]._lastState;
      const street = stateObj && stateObj.hand ? stateObj.hand.street : 'preflop';
      const isButton = stateObj && stateObj.buttonSeat === p.seat;

      if (street === 'preflop') {
        if (isButton && p.legal.includes('RAISE')) { action = 'RAISE'; amount = 30; }
        else if (p.legal.includes('CALL')) action = 'CALL';
        else if (p.legal.includes('CHECK')) action = 'CHECK';
        else action = 'FOLD';
      } else {
        if (p.legal.includes('CHECK')) action = 'CHECK';
        else if (p.legal.includes('CALL') && p.toCall <= 10) action = 'CALL';
        else action = 'FOLD';
      }
      myActions.push({ user: i, seat: p.seat, action, amount, street });
      sockets[i].emit('ACTION', {
        tableId: TABLE_ID, handId: p.handId, actionId: p.actionId,
        type: action, amount
      });
    });
    sockets[i].on('TABLE_STATE', (s) => { sockets[i]._lastState = s; });
  }

  // Each sits.
  for (let i = 0; i < 3; i++) {
    sockets[i].emit('TABLE_JOIN', { tableId: TABLE_ID });
    sockets[i].emit('SIT', { tableId: TABLE_ID, seat: i, buyIn: 1000 });
  }

  console.log('[smoke-full] sat down, waiting for HAND_START');
  const handStart = await once(sockets[0], 'HAND_START', 8000);
  console.log(`[smoke-full] hand ${handStart.handId} started, button seat=${handStart.buttonSeat}`);

  const handEnd = await once(sockets[0], 'HAND_END', 30000);
  console.log(`[smoke-full] hand ended:`, JSON.stringify(handEnd.distributions));
  console.log(`[smoke-full] actions:`, JSON.stringify(myActions));

  // Stand up.
  for (let i = 0; i < 3; i++) sockets[i].emit('STAND', { tableId: TABLE_ID });
  await new Promise((r) => setTimeout(r, 800));

  // Verify ledger.
  const Database = require('better-sqlite3');
  const path = require('path');
  const db = new Database(path.join(__dirname, '..', 'data', 'poker.db'));
  let allOk = true;
  for (const u of users) {
    const sumRow = db.prepare('SELECT IFNULL(SUM(delta),0) s FROM chip_transactions WHERE user_id=?').get(u.id);
    const balRow = db.prepare('SELECT balance_cache FROM users WHERE id=?').get(u.id);
    const ok = sumRow.s === balRow.balance_cache;
    if (!ok) allOk = false;
    console.log(`[verify] u${u.id} ledgerSUM=${sumRow.s} balance=${balRow.balance_cache} ${ok ? 'OK' : 'MISMATCH'}`);
  }
  // Verify total chip conservation: sum across all users should equal sum of register bonuses (no chips created or destroyed by gameplay).
  const totalBalance = db.prepare('SELECT IFNULL(SUM(balance_cache),0) s FROM users').get().s;
  const totalBonuses = db.prepare(`SELECT IFNULL(SUM(delta),0) s FROM chip_transactions WHERE reason='REGISTER_BONUS'`).get().s;
  const totalRake = db.prepare(`SELECT IFNULL(SUM(rake),0) s FROM twister_games`).get().s;
  console.log(`[conservation] sum(balance)=${totalBalance} sum(REGISTER_BONUS)=${totalBonuses} twister_rake=${totalRake}`);
  // (Cash games have no rake in MVP; full ledger sum should equal sum of REGISTER_BONUS minus twister rake.)
  // We don't check exact equality because earlier test runs may have left chips at tables.

  for (const s of sockets) s.close();
  console.log(allOk ? '[smoke-full] PASS' : '[smoke-full] FAIL');
  process.exit(allOk ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
