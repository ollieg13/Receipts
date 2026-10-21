# Receipts

A weekly contest for friend groups. Post real plays with photo or video proof, climb the board, and the
lowest scorer owes a penalty the whole party votes on.

The look is a sportsbook-style lobby (live scorecard, podium and standings with rank movement, odds-style
task picker, bet-slip posts) wrapped around an Instagram-style feed with likes, reactions and comments.
There is no shop, no coins and no power-ups — points are the only currency.

- `podium-or-penalty.html` — the whole app (also publishable as a Claude artifact).
- `SETUP.md` — how to put it online for anyone (Firebase).
- `firestore.rules` + `tests/rules.test.mjs` — the database security rules and their tests.
- `build.mjs` — builds the deployable `site/`.
- `functions/` — optional Claude-powered suggestions (see SETUP.md).
