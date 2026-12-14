# Live demo: the Gullick Family

`npm run demo` does everything: checks ports, Node, Java and disk space, prepares photos (`scripts/demo/photos.py`), builds the app into `demo/.site` with the emulator banner hidden and Firebase served locally, and starts the Auth and Firestore emulators. It then seeds the family from `demo/gullick/family.json`, serves the app at http://127.0.0.1:5055/, opens a Chrome window signed in as Ollie, keeps the Mac awake, and prints a READY block with the account and the live notes. Ctrl-C stops everything it started.

- Run it on demo morning. Weeks start on Monday, so a seed made on Sunday lands in last week.
- **Practise the night before:** `npm run demo:rehearse` seeds for next Monday 09:30 and runs the app's own clock from there (the Firebase SDK keeps the real clock), so every screen looks exactly as it will on Monday. Another time: `npm run demo -- --rehearse 2026-12-14T11:00` (must be under 20 hours ahead). `npm run demo:reset` during a rehearsal reseeds for the app's clock.
- **Where things are:** Void is under Standings › Posts (owner only); the ballot is the "Cast your ballot" row on Home or the Penalty tab.
- Second phone-sized window for someone else: `npm run demo -- --also mollie`. Other options: `--no-open`, `--port 5056`, `--sdk cdn`, `--help`.
- Sign in as anyone and reset that browser's demo state: http://127.0.0.1:5055/__start?as=ollie (the password is in the READY block).

**Photos.** Shot list: `shots` in `demo/gullick/family.json`. Where to put the files and how to name them: `demo/gullick/photos/README.md`. Missing shots get generated art. `npm run demo:photos` rebuilds the photo set on its own. Put the photo you post live in `demo/gullick/live/workout.jpg`. It is copied to `~/Desktop/receipts-workout.jpg` so it is one click away in the file picker. HEIC is converted to JPEG.

**Reset during rehearsal.** While the demo is running, `npm run demo:reset` wipes the emulators, reseeds, and opens a fresh signed-in window. Close the old window afterwards. For a completely clean start, press Ctrl-C and run `npm run demo` again.

**Troubleshooting**
- *Ports busy:* the preflight names the process holding each port, usually an old emulator or test run. Stop it in its own terminal. This script never kills processes it didn't start. Logs are in `demo/.logs/`.
- *No internet:* fine. The Firebase SDK comes from `node_modules` by default (`--sdk local`), and only the fonts fall back to system fonts. `--sdk cdn` needs www.gstatic.com.
- *Login screen, or the wrong person:* open `/__start?as=<member>`, or run `npm run demo:reset`. Use the email login only; Google sign-in doesn't work against the emulator.
- *Never run `node tests/...` while the demo is up:* the tests wipe the same emulator.

**Privacy.** Family photos in `demo/gullick/photos/` and `demo/gullick/live/` are gitignored, and so are the generated `demo/.site`, `demo/.logs` and `demo/gullick/.build`. All accounts and data exist only in the local emulators.
