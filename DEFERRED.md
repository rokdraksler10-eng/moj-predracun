# Eksplicitno odlozene funkcionalnosti

To je MVP scope. Naslednje stvari NISO implementirane in NE bi smele biti dodane brez pogovora o scope-u.

## Igra
- Druge variante (Pot-Limit Omaha, short-deck, stud, mixed games)
- Tournament MTT (samo Twister SnG je v MVP)
- Run-it-twice / run-it-three-times
- Straddle, ante, post-flop bomb pots

## UI / UX
- Mobile-optimiziran felt (viewport meta tag je nastavljen, a layout je desktop-first)
- Multi-tabling (server enforce: en active table per user)
- Avatarji, teme, kostumi za karte
- Animacije (statika je dovolj za MVP)
- Hand history viewer / replay (logi so v DB, brez UI)

## Social
- Chat na mizi
- Emoji / chat bubbles
- Friend list, private invitations
- Notes na igralce

## Statistika
- HUD overlays
- Personal stats (VPIP, PFR, AGR)
- Leaderboards
- Daily / weekly missions, achievements

## Anti-fraud
- Anti-collusion detection
- Anti-bot detection (pose, timing patterns)
- IP / device fingerprinting
- Multi-account detection

## Pravi denar
- KYC / AML postopki
- Bancne integracije (deposit / withdrawal)
- Davcni izvozi
- Igralna licenca (FURS, MOSI)

## i18n
- Trenutno: hard-coded slovenske string-i v HTML
- Manjka: i18n framework, jezikovni preklopnik
