'use strict';

(async function () {
  const tableId = parseInt(new URLSearchParams(location.search).get('id'), 10);
  if (!tableId) { location.href = '/lobby.html'; return; }

  const me = await Auth.me();
  if (me.error) { location.href = '/login.html'; return; }
  document.getElementById('balance').textContent = `${me.balance.toLocaleString('sl-SI')} cipov`;
  document.getElementById('nickname').textContent = me.nickname;

  // Fetch table meta.
  const metaRes = await fetch(`/api/lobby/tables/${tableId}`, { credentials: 'same-origin' }).then((r) => r.json());
  if (metaRes.error) { alert('Miza ne obstaja'); location.href = '/lobby.html'; return; }
  const tableMeta = metaRes.table;
  const isTwister = tableMeta.kind === 'twister';

  // State held by client.
  let publicState = null;       // last TABLE_STATE
  let myCards = null;           // hole cards (private)
  let mySeat = null;
  let currentPrompt = null;     // { actionId, deadline, legal, minRaise, maxRaise, toCall }
  let hudTimer = null;

  // Socket.
  const socket = io({ withCredentials: true });
  socket.on('connect', () => {
    document.getElementById('conn-status').textContent = 'povezano';
    socket.emit('TABLE_JOIN', { tableId });
  });
  socket.on('disconnect', () => {
    document.getElementById('conn-status').textContent = 'prekinjeno...';
  });

  socket.on('ERROR', (e) => {
    console.warn('server error:', e);
    if (e.code === 'INSUFFICIENT_FUNDS') alert('Premalo cipov za ta buy-in.');
    else if (e.code === 'INVALID_BUYIN') alert('Buy-in izven dovoljenega obmocja.');
    else if (e.code === 'SEAT_TAKEN') alert('Sedez ze zaseden.');
    else alert(`Napaka: ${e.code}`);
  });

  socket.on('TABLE_STATE', (s) => {
    publicState = s;
    findMySeat();
    render();
  });
  socket.on('PRIVATE_CARDS', (p) => {
    myCards = p.cards;
    render();
  });
  socket.on('HAND_START', () => {
    myCards = null;
  });
  socket.on('HAND_END', () => {
    // Keep cards visible briefly; clear on next TABLE_STATE.
    setTimeout(() => { myCards = null; }, 3000);
  });
  socket.on('ACTION_PROMPT', (p) => {
    currentPrompt = p;
    showActionBar();
  });
  socket.on('SHOWDOWN', (s) => {
    // Show all hole cards from showdown briefly.
    publicState.showdownSeats = s.seats;
    render();
  });
  socket.on('TWISTER_REVEAL', (p) => {
    showTwisterBanner(`Multiplier: ${p.multiplier}x — Prize pool: ${p.prizePool} cipov`);
  });
  socket.on('TWISTER_FINISH', (p) => {
    const lines = p.results
      .sort((a, b) => (a.finishPos || 99) - (b.finishPos || 99))
      .map((r) => `${r.finishPos}. ${r.nickname}: ${r.prize} cipov`);
    alert(`Twister koncan!\nMultiplier: ${p.multiplier}x\n\n${lines.join('\n')}`);
    setTimeout(() => { location.href = '/lobby.html'; }, 100);
  });
  socket.on('BLIND_LEVEL', (p) => {
    showTwisterBanner(`Novi blindi: ${p.blinds.sb}/${p.blinds.bb}`, 4000);
  });

  function showTwisterBanner(text, durationMs = 6000) {
    let el = document.getElementById('twister-banner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'twister-banner';
      el.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);background:linear-gradient(135deg,#f1c232,#e0a800);color:#000;padding:12px 24px;border-radius:8px;font-weight:700;z-index:50;box-shadow:0 6px 20px rgba(0,0,0,0.6)';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.display = '';
    clearTimeout(window._bannerTimer);
    window._bannerTimer = setTimeout(() => { el.style.display = 'none'; }, durationMs);
  }

  function findMySeat() {
    if (!publicState) return;
    mySeat = null;
    publicState.seats.forEach((seat, i) => {
      if (seat && seat.userId === me.id) mySeat = i;
    });
  }

  // --------- Render ---------

  function render() {
    if (!publicState) return;
    renderSeats();
    renderBoard();
    renderPot();
    renderDealer();
    renderActionBarVisibility();
  }

  function renderSeats() {
    const container = document.getElementById('seats');
    container.innerHTML = '';
    const max = publicState.maxSeats;
    // Position 0 is "hero" (mySeat) at bottom; others go around clockwise.
    for (let i = 0; i < max; i++) {
      const seat = publicState.seats[i];
      const pos = mySeat == null ? i : ((i - mySeat + max) % max);
      const div = document.createElement('div');
      div.dataset.pos = pos;
      div.dataset.seatIdx = i;
      if (!seat) {
        div.className = 'seat empty';
        div.innerHTML = isTwister ? `<div>cakam...</div>` : `<div>Sedi tu</div>`;
        if (!isTwister) div.addEventListener('click', () => openBuyInDialog(i));
      } else {
        div.className = 'seat occupied';
        if (publicState.hand && publicState.hand.toAct === i) div.classList.add('to-act');
        const seatBet = publicState.hand ?
          (publicState.hand.seatBets.find((sb) => sb.seat === i) || {}) : {};
        if (seatBet.folded) div.classList.add('folded');
        div.innerHTML = `
          <div class="nickname">${escapeHtml(seat.nickname)}${seat.userId === me.id ? ' (jaz)' : ''}</div>
          <div class="stack">${seat.stack.toLocaleString('sl-SI')}</div>
          <div class="status">${
            !seat.connected ? '<span style="color:#da3633">povezovanje...</span>' :
            seat.sittingOut ? 'sit-out' :
            seatBet.allIn ? 'ALL-IN' :
            seatBet.folded ? 'fold' : ''
          }</div>
        `;
        if (seatBet.committedThisStreet > 0 && !seatBet.folded) {
          const bet = document.createElement('div');
          bet.className = 'bet';
          bet.textContent = seatBet.committedThisStreet.toLocaleString('sl-SI');
          div.appendChild(bet);
        }
        // Hole cards for hero
        if (i === mySeat && myCards) {
          const hc = document.createElement('div');
          hc.className = 'hole-cards';
          for (const c of myCards) hc.appendChild(Cards.renderCard(c));
          div.appendChild(hc);
        } else if (publicState.hand && !seatBet.folded && publicState.hand.street !== 'complete') {
          // Show 2 card backs while hand in progress
          const hc = document.createElement('div');
          hc.className = 'hole-cards';
          hc.appendChild(Cards.renderCard(null));
          hc.appendChild(Cards.renderCard(null));
          div.appendChild(hc);
        } else if (publicState.showdownSeats) {
          // Reveal at showdown
          const sd = publicState.showdownSeats.find((s) => s.seat === i);
          if (sd) {
            const hc = document.createElement('div');
            hc.className = 'hole-cards';
            for (const c of sd.hole) hc.appendChild(Cards.renderCard(c));
            div.appendChild(hc);
          }
        }
      }
      container.appendChild(div);
    }
  }

  function renderBoard() {
    const board = document.getElementById('board');
    board.innerHTML = '';
    const cards = publicState.hand ? publicState.hand.board : [];
    for (let i = 0; i < 5; i++) {
      board.appendChild(Cards.renderCard(cards[i] || null, { placeholder: !cards[i] }));
    }
  }

  function renderPot() {
    const el = document.getElementById('pot-display');
    const pot = publicState.hand ? publicState.hand.pot : 0;
    el.textContent = `Pot: ${pot.toLocaleString('sl-SI')}`;
    el.style.display = publicState.hand ? '' : 'none';
  }

  function renderDealer() {
    const btn = document.getElementById('dealer-button');
    if (publicState.buttonSeat == null || publicState.buttonSeat < 0 || !publicState.hand) {
      btn.style.display = 'none';
      return;
    }
    btn.style.display = '';
    // Place near the button seat (rough offset).
    const seatEl = document.querySelector(`.seat[data-seat-idx="${publicState.buttonSeat}"]`);
    if (!seatEl) { btn.style.display = 'none'; return; }
    const rect = seatEl.getBoundingClientRect();
    const stage = document.querySelector('.felt-inner').getBoundingClientRect();
    btn.style.top = `${rect.top - stage.top + rect.height / 2 - 12}px`;
    btn.style.left = `${rect.left - stage.left + rect.width / 2 - 30}px`;
  }

  function renderActionBarVisibility() {
    const bar = document.getElementById('action-bar');
    if (!publicState.hand || publicState.hand.toAct !== mySeat) {
      bar.style.display = 'none';
      currentPrompt = null;
      stopHudTimer();
    }
  }

  // --------- Action bar ---------

  function showActionBar() {
    if (!currentPrompt) return;
    const bar = document.getElementById('action-bar');
    bar.style.display = '';

    const setBtn = (id, visible) => {
      const el = document.getElementById(id);
      el.style.display = visible ? '' : 'none';
    };
    setBtn('btn-fold', currentPrompt.legal.includes('FOLD'));
    setBtn('btn-check', currentPrompt.legal.includes('CHECK'));
    setBtn('btn-call', currentPrompt.legal.includes('CALL'));
    setBtn('btn-bet', currentPrompt.legal.includes('BET'));
    setBtn('btn-raise', currentPrompt.legal.includes('RAISE'));
    setBtn('btn-allin', currentPrompt.legal.includes('ALL_IN'));

    if (currentPrompt.legal.includes('CALL')) {
      document.getElementById('btn-call').textContent = `Call ${currentPrompt.toCall.toLocaleString('sl-SI')}`;
      document.getElementById('to-call-info').textContent = `Za call: ${currentPrompt.toCall}`;
    } else {
      document.getElementById('to-call-info').textContent = '';
    }

    const sliderWrap = document.getElementById('bet-slider-wrap');
    if (currentPrompt.minRaise && currentPrompt.maxRaise) {
      sliderWrap.style.display = '';
      const slider = document.getElementById('bet-slider');
      const num = document.getElementById('bet-amount');
      slider.min = currentPrompt.minRaise;
      slider.max = currentPrompt.maxRaise;
      slider.value = currentPrompt.minRaise;
      num.value = currentPrompt.minRaise;
      slider.oninput = () => { num.value = slider.value; };
      num.oninput = () => { slider.value = num.value; };
    } else {
      sliderWrap.style.display = 'none';
    }

    startHudTimer();
  }

  function startHudTimer() {
    stopHudTimer();
    const tick = () => {
      const remaining = Math.max(0, currentPrompt.deadline - Date.now());
      document.getElementById('time-left').textContent = `${Math.ceil(remaining / 1000)}s`;
      if (remaining <= 0) stopHudTimer();
    };
    tick();
    hudTimer = setInterval(tick, 250);
  }
  function stopHudTimer() {
    if (hudTimer) { clearInterval(hudTimer); hudTimer = null; }
  }

  function send(type, amount) {
    if (!currentPrompt) return;
    socket.emit('ACTION', {
      tableId,
      handId: publicState.hand && publicState.hand.handId,
      actionId: currentPrompt.actionId,
      type,
      amount
    });
    currentPrompt = null;
    document.getElementById('action-bar').style.display = 'none';
    stopHudTimer();
  }

  document.getElementById('btn-fold').onclick = () => send('FOLD');
  document.getElementById('btn-check').onclick = () => send('CHECK');
  document.getElementById('btn-call').onclick = () => send('CALL');
  document.getElementById('btn-bet').onclick = () => {
    const amt = parseInt(document.getElementById('bet-amount').value, 10);
    send('BET', amt);
  };
  document.getElementById('btn-raise').onclick = () => {
    const amt = parseInt(document.getElementById('bet-amount').value, 10);
    send('RAISE', amt);
  };
  document.getElementById('btn-allin').onclick = () => send('ALL_IN');

  // --------- Buy-in dialog ---------

  function openBuyInDialog(seatIdx) {
    if (mySeat != null) { alert('Ze sedis za to mizo.'); return; }
    const dialog = document.getElementById('buyin-dialog');
    const info = document.getElementById('buyin-info');
    const amount = document.getElementById('buyin-amount');
    info.textContent = `Buy-in mora biti med ${tableMeta.min_buyin} in ${tableMeta.max_buyin} cipov.`;
    amount.min = tableMeta.min_buyin;
    amount.max = tableMeta.max_buyin;
    amount.value = Math.min(tableMeta.max_buyin, Math.max(tableMeta.min_buyin, tableMeta.bb * 100));
    dialog.style.display = '';

    document.getElementById('buyin-cancel').onclick = () => { dialog.style.display = 'none'; };
    document.getElementById('buyin-confirm').onclick = () => {
      const v = parseInt(amount.value, 10);
      if (v < tableMeta.min_buyin || v > tableMeta.max_buyin) { alert('Buy-in izven obmocja.'); return; }
      socket.emit('SIT', { tableId, seat: seatIdx, buyIn: v });
      dialog.style.display = 'none';
    };
  }

  // --------- Helpers ---------

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  // Refresh balance periodically.
  setInterval(async () => {
    const m = await Auth.me();
    if (!m.error) document.getElementById('balance').textContent = `${m.balance.toLocaleString('sl-SI')} cipov`;
  }, 5000);
})();
