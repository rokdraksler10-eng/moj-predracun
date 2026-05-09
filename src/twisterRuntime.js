'use strict';

// Twister runtime stub. Real implementation lands in phase 6.
// Exports the same shape so sockets.js can call into it without crashing.

const games = new Map(); // tableId -> game instance

const manager = {
  queueSize: () => 0,
  register: () => { throw new Error('TWISTER_NOT_READY'); },
  unregister: () => {}
};

function get() { return null; }
function queueSize() { return 0; }
function handleDisconnect() {}

module.exports = { manager, get, queueSize, handleDisconnect, games };
