'use strict';

window.Auth = (function () {
  const ERROR_MESSAGES = {
    INVALID_EMAIL: 'Neveljaven e-postni naslov.',
    INVALID_NICKNAME: 'Vzdevek mora biti 3-20 znakov (A-Z, 0-9, _).',
    WEAK_PASSWORD: 'Geslo mora biti dolgo vsaj 8 znakov.',
    USER_EXISTS: 'Uporabnik s tem e-mailom ali vzdevkom ze obstaja.',
    INVALID_CREDENTIALS: 'Napacen e-mail ali geslo.',
    MISSING_FIELDS: 'Izpolni vsa polja.',
    NOT_AUTHENTICATED: 'Niste prijavljeni.'
  };

  function errorMessage(code) {
    return ERROR_MESSAGES[code] || `Napaka: ${code}`;
  }

  async function post(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin'
    });
    return res.json();
  }

  async function register(email, nickname, password) {
    return post('/api/auth/register', { email, nickname, password });
  }
  async function login(email, password) {
    return post('/api/auth/login', { email, password });
  }
  async function logout() {
    return post('/api/auth/logout', {});
  }
  async function me() {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    return res.json();
  }

  return { register, login, logout, me, errorMessage };
})();
