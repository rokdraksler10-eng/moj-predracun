'use strict';

// Card rendering helpers. A card string is e.g. 'Ah', 'Td', '2c', 'Ks'.

window.Cards = (function () {
  const SUITS = {
    h: { symbol: '♥', color: 'red' },
    d: { symbol: '♦', color: 'red' },
    c: { symbol: '♣', color: 'black' },
    s: { symbol: '♠', color: 'black' }
  };

  function renderCard(cardStr, opts) {
    opts = opts || {};
    const div = document.createElement('div');
    div.className = 'card';
    if (opts.placeholder) {
      div.classList.add('placeholder');
      return div;
    }
    if (!cardStr) {
      div.classList.add('back');
      return div;
    }
    const rank = cardStr[0];
    const suit = cardStr[1];
    const s = SUITS[suit];
    if (!s) return div;
    div.classList.add(s.color);
    div.innerHTML =
      `<span class="rank">${rank === 'T' ? '10' : rank}</span>` +
      `<span class="center-suit">${s.symbol}</span>` +
      `<span class="suit">${s.symbol}</span>`;
    return div;
  }

  return { renderCard };
})();
