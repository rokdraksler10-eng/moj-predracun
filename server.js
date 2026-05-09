'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const { Server: IOServer } = require('socket.io');

const { initDb } = require('./src/db');
const auth = require('./src/auth');
const sockets = require('./src/sockets');
const lobby = require('./src/lobby');

const PORT = parseInt(process.env.PORT || '3456', 10);
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-replace-me';

const app = express();
const server = http.createServer(app);

initDb();

const sessionMiddleware = session({
  store: new SQLiteStore({ db: 'sessions.db', dir: path.join(__dirname, 'data') }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 30
  }
});

app.use(express.json());
app.use(sessionMiddleware);

app.use('/api/auth', auth.router);
app.use('/api/lobby', auth.requireAuth, lobby.router);

app.get('/', (req, res) => {
  if (req.session.userId) return res.redirect('/lobby.html');
  res.redirect('/login.html');
});

app.use(express.static(path.join(__dirname, 'public')));

const io = new IOServer(server, {
  cors: { origin: false }
});
sockets.attach(io, sessionMiddleware);

server.listen(PORT, () => {
  console.log(`[server] poker listening on http://localhost:${PORT}`);
});
