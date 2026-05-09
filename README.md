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
npm test                                    # 28 unit testov za engine module
PORT=3457 node server.js &                  # zazeni server
PORT=3457 node scripts/smoke-test.js        # mini test: 3 sockets, fold-out hand
PORT=3457 node scripts/smoke-test-full.js   # full test: 3 sockets, raise+call hand do showdown-a
```

## Manualno testiranje

1. Odpri 3 Chrome incognito okna.
2. V vsakem registriraj nov racun (10000 cipov bonus).
3. Vsi trije odprejo `/lobby.html`.
4. **Cash mize**: kliknejo NL10, kliknejo prazen sedez, buy-in 1000 cipov, igrajo.
5. **Twister**: kliknejo "Pridruzi se" pri 1-cipovem twisterju. Ko vsi trije, kolo zavrti multiplier in igra zacne.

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
