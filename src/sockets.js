'use strict';

// Socket.io wiring. Will be expanded in phase 4 (real-time table sync).
// Current: session-cookie auth handshake + LOBBY_JOIN room subscription stub.

function attach(io, sessionMiddleware) {
  io.engine.use(sessionMiddleware);

  io.use((socket, next) => {
    const req = socket.request;
    if (!req.session || !req.session.userId) return next(new Error('NOT_AUTHENTICATED'));
    socket.data.userId = req.session.userId;
    socket.data.nickname = req.session.nickname;
    next();
  });

  io.on('connection', (socket) => {
    socket.on('LOBBY_JOIN', () => {
      socket.join('lobby');
    });
    socket.on('LOBBY_LEAVE', () => {
      socket.leave('lobby');
    });
  });
}

module.exports = { attach };
