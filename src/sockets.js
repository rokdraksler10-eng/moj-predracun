'use strict';

const lobby = require('./lobby');
const twisterRuntime = require('./twisterRuntime');

function attach(io, sessionMiddleware) {
  lobby.attachIO(io);
  twisterRuntime.attachIO(io);

  io.engine.use(sessionMiddleware);

  io.use((socket, next) => {
    const req = socket.request;
    if (!req.session || !req.session.userId) return next(new Error('NOT_AUTHENTICATED'));
    socket.data.userId = req.session.userId;
    socket.data.nickname = req.session.nickname;
    next();
  });

  io.on('connection', (socket) => {
    const { userId, nickname } = socket.data;

    socket.on('LOBBY_JOIN', () => {
      socket.join('lobby');
      socket.emit('LOBBY_UPDATE', { tables: lobby.listTables() });
    });

    socket.on('LOBBY_LEAVE', () => {
      socket.leave('lobby');
    });

    socket.on('TABLE_JOIN', ({ tableId }) => {
      const rt = lobby.getRuntime(tableId);
      if (!rt) {
        // Twister?
        const tw = require('./twisterRuntime').get(tableId);
        if (tw) {
          tw.attachSpectator(socket);
          socket.join(`table:${tableId}`);
          socket.emit('TABLE_STATE', tw.publicState());
          tw.attachSocketIfSeated({ userId, socketId: socket.id });
          // re-send private cards if user is seated
          tw.resendPrivateCards({ userId, socketId: socket.id });
          return;
        }
        socket.emit('ERROR', { code: 'TABLE_NOT_FOUND' });
        return;
      }
      socket.join(`table:${tableId}`);
      rt.spectators.add(socket.id);
      socket.emit('TABLE_STATE', rt.publicState());
      rt.attachSocket({ userId, socketId: socket.id });
      // Re-emit private cards if user is seated and a hand is in progress.
      if (rt.handState) {
        const me = rt.handState.players.find((p) => p.userId === userId);
        if (me) {
          socket.emit('PRIVATE_CARDS', {
            tableId, handId: rt.handDbId, seat: me.seat, cards: me.hole
          });
        }
      }
    });

    socket.on('TABLE_LEAVE', ({ tableId }) => {
      socket.leave(`table:${tableId}`);
      const rt = lobby.getRuntime(tableId);
      if (rt) rt.spectators.delete(socket.id);
    });

    socket.on('SIT', ({ tableId, seat, buyIn }) => {
      const rt = lobby.getRuntime(tableId);
      if (!rt) return socket.emit('ERROR', { code: 'TABLE_NOT_FOUND' });
      try {
        rt.sit({ userId, nickname, seatIdx: seat, buyIn, socketId: socket.id });
        lobby.broadcastLobby();
      } catch (e) {
        socket.emit('ERROR', { code: e.code || 'SIT_FAILED', message: e.message });
      }
    });

    socket.on('STAND', ({ tableId }) => {
      const rt = lobby.getRuntime(tableId);
      if (!rt) return;
      try { rt.stand({ userId }); lobby.broadcastLobby(); }
      catch (e) { socket.emit('ERROR', { code: e.code || 'STAND_FAILED' }); }
    });

    socket.on('SIT_OUT', ({ tableId }) => {
      const rt = lobby.getRuntime(tableId);
      if (rt) rt.setSittingOut({ userId, value: true });
    });

    socket.on('SIT_IN', ({ tableId }) => {
      const rt = lobby.getRuntime(tableId);
      if (rt) {
        rt.setSittingOut({ userId, value: false });
        rt.maybeStartHand();
      }
    });

    socket.on('ACTION', (payload) => {
      const rt = lobby.getRuntime(payload.tableId);
      if (rt) {
        try { rt.handleAction({ userId, payload }); }
        catch (e) { socket.emit('ERROR', { code: e.code || 'ACTION_FAILED', message: e.message }); }
        return;
      }
      const tw = require('./twisterRuntime').get(payload.tableId);
      if (tw) {
        try { tw.handleAction({ userId, payload }); }
        catch (e) { socket.emit('ERROR', { code: e.code || 'ACTION_FAILED', message: e.message }); }
      }
    });

    socket.on('TWISTER_REGISTER', ({ tableId }) => {
      const mgr = require('./twisterRuntime').manager;
      try { mgr.register({ tableId, userId, nickname, socketId: socket.id }); }
      catch (e) { socket.emit('ERROR', { code: e.code || 'REGISTER_FAILED', message: e.message }); }
    });

    socket.on('TWISTER_UNREGISTER', ({ tableId }) => {
      const mgr = require('./twisterRuntime').manager;
      try { mgr.unregister({ tableId, userId }); }
      catch (e) { socket.emit('ERROR', { code: e.code || 'UNREGISTER_FAILED' }); }
    });

    socket.on('disconnect', () => {
      for (const rt of lobby.runtimes.values()) {
        rt.spectators.delete(socket.id);
        rt.detachSocket({ socketId: socket.id });
      }
      const tm = require('./twisterRuntime');
      tm.handleDisconnect({ userId, socketId: socket.id });
    });
  });
}

module.exports = { attach };
