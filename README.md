# Receipts

Track tasks with friends. Post what you get done with a photo or video as proof, earn points, and see who's ahead
each week. Whoever finishes last does a penalty the group votes on.

The app combines a leaderboard (this week's standings, rank changes) with a photo feed that has likes,
reactions and comments. Points are the only currency; there is no shop. It looks and behaves like a phone app (system
fonts, light and dark themes that follow the device, installable to the home screen).

- `podium-or-penalty.html` — the whole app (also publishable as a Claude artifact).
- `SETUP.md` — how to put it online (Firebase), including the AI suggestions.
- `firestore.rules` + `tests/rules.test.mjs` — the database security rules and their tests.
- `build.mjs` — builds the deployable `site/`.
- `tests/` — `npm test` runs the logic, security-rule, multi-person, hostile-data, claude.ai-mode and build checks.
- `prompts-src/` + `scripts/build-prompts.mjs` — the prompt templates for AI task and penalty suggestions.
