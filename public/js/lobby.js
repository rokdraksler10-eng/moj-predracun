'use strict';

(async function () {
  // Auth gate
  const me = await Auth.me();
  if (me.error) {
    location.href = '/login.html';
    return;
  }
  document.getElementById('nickname').textContent = me.nickname;
  document.getElementById('balance').textContent = `${me.balance.toLocaleString('sl-SI')} cipov`;

  // Logout
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await Auth.logout();
    location.href = '/login.html';
  });

  // Tabs
  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => {
      for (const t of document.querySelectorAll('.tab')) t.classList.remove('active');
      tab.classList.add('active');
      const id = tab.dataset.tab;
      document.getElementById('tab-cash').style.display = id === 'cash' ? '' : 'none';
      document.getElementById('tab-twister').style.display = id === 'twister' ? '' : 'none';
    });
  }

  // Initial table fetch
  async function loadTables() {
    const res = await fetch('/api/lobby/tables', { credentials: 'same-origin' });
    const data = await res.json();
    const cash = data.tables.filter((t) => t.kind === 'cash');
    const twister = data.tables.filter((t) => t.kind === 'twister');

    const cashEl = document.getElementById('cash-tables');
    cashEl.innerHTML = '';
    for (const t of cash) {
      const row = document.createElement('div');
      row.className = 'table-row';
      row.dataset.tableId = t.id;
      row.innerHTML = `
        <span class="stake">${t.stake_key}</span>
        <span class="blinds">${t.small_blind}/${t.big_blind}</span>
        <span></span>
        <span class="seats" data-seats>0/${t.max_seats}</span>
        <span class="pot" data-pot>—</span>
        <span class="muted">${t.min_buyin}-${t.max_buyin}</span>
      `;
      row.addEventListener('click', () => {
        location.href = `/table.html?id=${t.id}`;
      });
      cashEl.appendChild(row);
    }

    const twisterEl = document.getElementById('twister-tables');
    twisterEl.innerHTML = '';
    for (const t of twister) {
      const row = document.createElement('div');
      row.className = 'table-row';
      row.dataset.tableId = t.id;
      const queueSize = t.queueSize || 0;
      row.innerHTML = `
        <span class="stake">${t.min_buyin} cipov</span>
        <span class="blinds">${t.small_blind}/${t.big_blind}</span>
        <span class="muted">3-handed hyper</span>
        <span class="seats" data-queue>${queueSize}/3</span>
        <span class="pot">500 stack</span>
        <span><button class="btn btn-primary">Pridruzi se</button></span>
      `;
      row.querySelector('button').addEventListener('click', () => {
        socket.emit('TWISTER_REGISTER', { tableId: t.id });
        location.href = `/table.html?id=${t.id}`;
      });
      twisterEl.appendChild(row);
    }
  }

  await loadTables();

  // Socket: realtime lobby updates (will be wired in phase 4)
  const socket = io({ withCredentials: true });
  socket.on('connect', () => socket.emit('LOBBY_JOIN'));
  socket.on('LOBBY_UPDATE', (payload) => {
    // payload: { tables: [{id, seatsFilled, avgPot, queueSize}] }
    if (!payload || !payload.tables) return;
    for (const upd of payload.tables) {
      const row = document.querySelector(`.table-row[data-table-id="${upd.id}"]`);
      if (!row) continue;
      const seatsEl = row.querySelector('[data-seats], [data-queue]');
      if (seatsEl) {
        const total = row.querySelector('.stake') ? row.querySelector('[data-seats]') ? 6 : 3 : 6;
        seatsEl.textContent = `${upd.seatsFilled || upd.queueSize || 0}/${total}`;
      }
      const potEl = row.querySelector('[data-pot]');
      if (potEl && upd.avgPot != null) potEl.textContent = upd.avgPot.toLocaleString('sl-SI');
    }
  });
})();
