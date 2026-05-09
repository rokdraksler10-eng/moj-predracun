'use strict';

// End-to-end smoke test: 3 socket.io clients register, sit at NL10 cash table,
// play one hand, verify chip movements via DB.
//
// Prerequisite: server is running on PORT 3457 (override via $PORT).
//   PORT=3457 node server.js &
//   PORT=3457 node scripts/smoke-test.js

const { io } = require('socket.io-client');
const http = require('http');

const PORT = parseInt(process.env.PORT || '3457', 10);
const HOST = process.env.HOST || `http://localhost:${PORT}`;

function postJson(path, body, cookieJar) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const url = new URL(HOST + path);
    const req = http.request({
      method: 'POST',
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        ...(cookieJar.cookie ? { Cookie: cookieJar.cookie } : {})
      }
    }, (res) => {
      const setCookie = res.headers['set-cookie'];
      if (setCookie) cookieJar.cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error(`bad json: ${buf}`)); }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function registerOrLogin(jar, suffix) {
  const email = `smoke${suffix}@x.si`;
  const nickname = `smoke${suffix}`;
  let r = await postJson('/api/auth/register', { email, nickname, password: 'password123' }, jar);
  if (r.error === 'USER_EXISTS') {
    r = await postJson('/api/auth/login', { email, password: 'password123' }, jar);
  }
  if (r.error) throw new Error(`auth failed: ${r.error}`);
  return r;
}

function makeSocket(jar) {
  return io(HOST, {
    extraHeaders: { Cookie: jar.cookie },
    transports: ['websocket', 'polling']
  });
}

function once(sock, event) {
  return new Promise((resolve) => sock.once(event, resolve));
}

(async () => {
  const NL10_TABLE_ID = 3; // depends on init-db seeding order; NL10 is 3rd
  const jars = [{ cookie: '' }, { cookie: '' }, { cookie: '' }];
  const users = [];
  for (let i = 0; i < 3; i++) {
    const u = await registerOrLogin(jars[i], `${Date.now()}_${i}`);
    users.push(u);
    console.log(`[user ${i}] id=${u.id} nick=${u.nickname} balance=${u.balance}`);
  }

  const sockets = jars.map((j) => makeSocket(j));
  await Promise.all(sockets.map((s) => once(s, 'connect')));
  console.log('[smoke] all 3 sockets connected');

  // Each joins the table and sits down.
  for (let i = 0; i < 3; i++) {
    sockets[i].emit('TABLE_JOIN', { tableId: NL10_TABLE_ID });
    sockets[i].emit('SIT', { tableId: NL10_TABLE_ID, seat: i, buyIn: 1000 });
  }

  // Wait for HAND_START (server delays 2.5s after 2nd seat).
  console.log('[smoke] waiting for HAND_START...');
  const handStart = await once(sockets[0], 'HAND_START');
  console.log(`[smoke] hand ${handStart.handId} started, button=${handStart.buttonSeat}`);

  // Each socket folds / calls in turn. Build a simple bot: always FOLD if facing a bet, else CHECK.
  const handlers = sockets.map((s, idx) => {
    s.on('ACTION_PROMPT', (p) => {
      let action = 'FOLD';
      if (p.legal.includes('CHECK')) action = 'CHECK';
      else if (p.legal.includes('FOLD')) action = 'FOLD';
      console.log(`[seat ${idx}] prompt legal=${p.legal.join(',')} -> ${action}`);
      s.emit('ACTION', { tableId: NL10_TABLE_ID, handId: p.handId, actionId: p.actionId, type: action });
    });
  });

  const handEnd = await once(sockets[0], 'HAND_END');
  console.log(`[smoke] hand ended. distributions:`, JSON.stringify(handEnd.distributions));

  // Stand up everyone.
  for (let i = 0; i < 3; i++) sockets[i].emit('STAND', { tableId: NL10_TABLE_ID });

  // Verify ledger balance == sum(deltas) per user.
  await new Promise((r) => setTimeout(r, 500));
  const Database = require('better-sqlite3');
  const path = require('path');
  const db = new Database(path.join(__dirname, '..', 'data', 'poker.db'));
  for (const u of users) {
    const sumRow = db.prepare('SELECT IFNULL(SUM(delta),0) s FROM chip_transactions WHERE user_id=?').get(u.id);
    const balRow = db.prepare('SELECT balance_cache FROM users WHERE id=?').get(u.id);
    const ok = sumRow.s === balRow.balance_cache;
    console.log(`[verify] user ${u.id}: ledger SUM=${sumRow.s} balance_cache=${balRow.balance_cache} ${ok ? 'OK' : 'MISMATCH'}`);
    if (!ok) process.exitCode = 1;
  }

  for (const s of sockets) s.close();
  console.log('[smoke] done');
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
