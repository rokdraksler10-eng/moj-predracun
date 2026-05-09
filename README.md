# Slovenski Poker

Spletni poker lobby z Texas Hold'em No-Limit cash mizami in Twister loterijskim sit-and-go-jem. Play-money MVP, arhitektura pripravljena za pravi denar.

## Stack

- Node.js >= 20, Express, socket.io
- SQLite (better-sqlite3, WAL)
- Vanilla JS frontend, brez frameworka
- bcrypt + express-session za auth
- pokersolver za evaluacijo rok

## Zagon (lokalno)

```bash
npm install
npm run init-db    # ustvari shemo + privzete mize
npm start          # streznik na http://localhost:3456
```

## Razvoj

```bash
npm test           # unit testi za engine module
npm run smoke      # 3-socket scripted test proti running serverju
```

## Mape

```
server.js                # express + socket.io bootstrap
src/
  auth.js                # register/login/logout middleware
  db.js                  # better-sqlite3 wrapper
  ledger.js              # chip transactions ledger
  lobby.js               # lobby state + broadcasts
  sockets.js             # socket.io wiring
  tableRuntime.js        # per-table runtime (timers + holdem engine)
  twisterRuntime.js      # SnG wrapper
  engine/
    holdem.js            # pure NLH state machine
    sidepots.js          # canonical layered side pot algorithm
    evaluator.js         # wraps pokersolver
    twister.js           # multiplier wheel + payout
  config/
    stakes.js            # NL2..NL500 definicije
    twister.js           # WHEEL utezi, BLIND_LEVELS
public/                  # static frontend (login, lobby, table)
database/schema.sql      # full DDL
data/                    # gitignored: poker.db, sessions.db
```

## Real-money readiness

Vsako gibanje cipov (buy-in, win, lose, register bonus) gre skozi atomsko transakcijo v `chip_transactions`. Ko bomo dodali pravi denar, samo dodamo `currency` stolpec + `DEPOSIT`/`WITHDRAWAL` reason kode + locen `payment_intents` table. Game koda nedotaknjena.

## Licence

Play-money samo. Pravi denar zahteva igralno licenco (FURS) - to NI implementirano.
