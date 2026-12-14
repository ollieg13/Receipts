# Live demo: the Gullick Family

## One command

```
npm run demo
```

This gets everything ready, in order. It stops at the first problem and tells you what to do.

1. **Checks** ports, Node, Java and disk space.
2. **Prepares** the photos.
3. **Builds** the app into `demo/.site` and starts the Auth and Firestore emulators.
4. **Seeds** the Gullick Family (party GLKFM) and frees the Day-1 email.
5. **Serves** the phones, the stage and the photo upload page.
6. **Starts** the live family bot, opens the **stage** window in Chrome and keeps the Mac awake.

It prints a READY block with the stage URL, the phones, the Day-1 email, the upload page, live notes and a one-line cheat sheet for the show. Ctrl-C stops everything it started.

- **Run it on demo morning.** Weeks start on Monday, so a seed made on Sunday lands in last week. To get Monday's screens the night before, use the rehearsal below.
- **The stage** is http://127.0.0.1:5059/ (not 5060: Chrome refuses that port). It is one page with real phones side by side. Every phone is the real app on its own port (Ollie 5055, Mom 5056, Grandma 5057, Day 1 5058), so each phone has its own sign-in. The scenes and captions come from `demo/gullick/stage.json`.
- **The live family bot** runs inside the demo; its lines in the terminal start with `live:`. It reacts and comments when Ollie posts, after the void and when the vote is decided (then one family member posts a photo). When Mom joins the Day-1 party, the rest of the family joins too, and Grandma posts the first photo; if Mom hasn't joined when you press → to "Everyone's in", the family comes in then (3 min after the party is made at the latest). It only writes to the local emulators. Use `--no-live` to turn it off (then `npm run demo:live` runs it on its own).
- **Running it again** while the old stage window is still open: the old window is reused (it restarts its phones by itself); no second window opens. If a second one opens anyway, the older one stops its phones and says so: close it with Cmd-W.

## Stage keys and the control bar

| Key | What it does |
| --- | --- |
| → / Space / PageDown | next step (a clicker works) |
| ← / PageUp | back |
| 1-4 | jump to a scene: Title, Day 1, Five weeks later, Coming next |
| I | open the invite on Mom's phone (the same as the green **Send invite to Mom** button) |
| R / Shift+R | restart the phones in this scene / restart them from scratch. In Day 1, Shift+R is Day 1 from the very start: the Day-1 account and its party are deleted, so the same email signs up again |
| Z | zoom a phone; Z again to go back (Esc too, and in fullscreen a short Esc no longer leaves fullscreen) |
| F | fullscreen |
| C | captions on/off |
| B or . | blank screen |
| T | restart the timer |
| ? | the keys and the server status |

In a phone scene, letters, digits and Space act after half a second, and typing (several keys in a row) is ignored with a hint. So if you start typing before clicking into the phone, nothing happens on the stage: click into the phone and type again.

- **The control bar** appears when the mouse goes to the bottom of the screen. Its buttons, left to right:
  - back
  - scene and step
  - next
  - timer (time used / budget)
  - **Send invite to Mom**
  - restart phones
  - zoom
  - fullscreen
  - help
  - a dot that turns red if the demo server stops
- **After you click inside a phone**, the keys go to the app. Use **PageDown/PageUp** (a clicker), or Ctrl+Shift+→/←, Ctrl+Shift+1-4 and Ctrl+Shift+Z. Clicking the dark background also gives the keys back to the stage.

## The show (about 4 min 40 s)

1. **Title.** Talk.
2. **Day 1** (the brand-new phone; Mom's phone shows a lock screen until the invite):
   - Point at "Just looking? Try a demo team" but don't tap it (it signs the phone into a demo account; Shift+R starts Day 1 over).
   - Click into the Day-1 phone, then Create account with **ollie@example.com**. The password is `login.password` in `demo/gullick/family.json`; it is not printed anywhere.
   - Start a party: "Gullick Family", Ollie, pick a colour.
   - Pick **Suggested task list** and describe it (for example "Family workouts, runs and walks").
   - Scroll down with the trackpad (PageDown moves the stage on) and tap Create party, then Skip the tour.
   - Tap **Invite** and Copy invite.
   - Press → (or **Send invite to Mom**). Mom's phone opens the invite: pick a colour and tap Join the party, then Skip.
   - Press →. The family arrives (if Mom's join hasn't already brought them) and Grandma posts.
3. **Five weeks later** (Mom, Ollie, Grandma):
   - Ollie is #3, 5 points behind Matthew.
   - **Post:** tap + and pick Workout, add the photo (it is on the Desktop as `receipts-workout.jpg`), then Post. Every phone updates, and the family reacts in about 15 s.
   - **Void:** let the reactions settle (about 15 s: they grow the cards), then go to Standings, then Posts, and tap Void on Matthew's "Ran 26 miles before breakfast".
   - **Vote:** go to the Penalty tab, tick "Rake the leaves at Grandma's" and tap Submit ballot. That is the last of 13 ballots, so the result appears.
   - **Standings.** About 12 s after the vote one family member posts a photo, so the side phones keep moving (it never changes the top three or last place).
4. **Coming next.** Talk.

The timings from the integration runs are in `demo/.logs/v2/integrate.md`.

## Photos and the upload page

- **The upload page** is http://127.0.0.1:5070/. It is on this Mac only. Drop photos on it and it saves them under the right names. Applying them rebuilds the photos and resets the running demo for you.
- **On its own:** `npm run demo:photos-page`.
- **The shot list:** `demo/gullick/PHOTO-LIST.md`. How to name the files: `demo/gullick/photos/README.md`.
- **Missing shots get calm emoji pictures,** so nothing breaks.
- **The photo you post live** goes in `demo/gullick/live/workout.jpg`. It is copied to `~/Desktop/receipts-workout.jpg`, one click away in the file picker. Until there is one, `npm run demo` puts a stand-in Workout picture there (READY says STAND-IN), so you never browse your own folders on the projector. A photo you put on the Desktop under that name yourself is left alone.

## Reset between run-throughs

```
npm run demo:reset
```

Run it in a second terminal while the demo is running. It takes about 3 s and does the following:

1. pauses the family bot
2. wipes the emulators and reseeds the family
3. frees the Day-1 email again
4. tells the running demo to restart every phone on the stage and start the bot over

Go back to scene 1 with the **1** key. Leave the stage window open: there is nothing to close. For a completely clean start, press Ctrl-C and run `npm run demo` again (the open stage window is reused).

- **A rehearsal that has run on is refused.** If the running demo is a rehearsal whose clock is more than 4 h past the rehearsed time (or on another day), `demo:reset` changes nothing and tells you to restart: on the show morning, Ctrl-C it and run `npm run demo`. `--keep-rehearsal` reseeds it anyway.
- **A demo left running into the next day** says so in its terminal (the phones' date no longer matches the seed). Run `npm run demo:reset` to reseed for today.

- **How it is protected:** `demo:reset` and the running demo talk over 127.0.0.1 with a random token kept in `demo/.logs/control.json` (readable by you only). Web pages can't trigger it.
- **On another port set:** `npm run demo:reset -- --ports 2`.

## Rehearse the night before

```
npm run demo:rehearse
```

This seeds for next Monday 09:30 and runs the app's own clock from there (the Firebase SDK keeps the real clock), so every screen looks exactly as it will on Monday. The family bot uses the same clock.

- **Another time:** `npm run demo -- --rehearse 2026-12-14T11:00` (must be under 20 hours ahead).
- **Resetting:** `npm run demo:reset` during a rehearsal reseeds for the app's clock (for up to 4 h of rehearsing; then restart it).
- **When you're done rehearsing, stop it (Ctrl-C).** On Monday morning run `npm run demo`: a rehearsal left running would show Monday evening or Tuesday.
- **A second copy next to a running demo:** `npm run demo -- --ports 2 --rehearse`. It uses ports 22055… and its own `demo/.site-2` and `demo/.logs/set-2`.
- **The show's automated tests:** `npm run test:demo-show`. It runs the intake, stage, show, live-bot, Day-1 and reset tests under their own emulators on port set 8, in about 5-6 minutes (`-- --full` adds a real run of the whole demo and takes about 8). `DEMO_PORT_SET=9 npm run test:demo-show` uses set 9. It never touches a running demo on set 0, so it is safe to run during a rehearsal. It is not part of `npm test`.

## Watch it play by itself

```bash
npm run demo:autoplay
```

With the demo running, this resets it and plays the whole show in the stage window, timed like the real thing (about 4 min 40 s). The terminal shows what to say at each step, like a teleprompter. Add `-- --fast` for a quick check (about a minute). It reopens the stage window so a script can drive it. Afterwards, run `npm run demo:reset` and press 1 to do it yourself.

## On your own phone

```bash
npm run demo:rehearse -- --phone
```

(or `npm run demo -- --phone`). The phone has to be on the same Wi-Fi as the Mac. Under READY the terminal prints a link and a QR code (also saved as `demo/.logs/phone-qr.svg`). Scan it with the iPhone camera, then pick who you are: Ollie (you), anyone else in the family, or someone new who joins with the invite link. The phone is the real app on the same emulators as the stage, so a post from the phone appears on the stage right away and the family bot reacts to it. The phone's camera works for photos.

- **Who gets in.** Only a device that opened that link (it carries a secret token). Every other device on the network is turned away. The token stays the same between runs, so the same QR code keeps working. Ports (set 0): 5080 for the app, 5081 for Firestore, 5082 for Auth, all on the Mac's Wi-Fi address.
- **The first time,** macOS asks whether "node" may accept incoming network connections. Click Allow, or the phone can't connect.
- **After `npm run demo:reset`,** scan the code again.
- **Invite shows the code** instead of a share sheet, because a phone browser only shares from https pages.
- **Home network only.** School and café Wi-Fi often block devices from reaching each other. An iPhone hotspot works: join the Mac to it.

## Other options

- `--classic` opens the old single phone-sized window signed in as Ollie instead of the stage.
- `--also mollie` adds a phone window for someone else.
- `--no-open`, `--no-live`, `--ports <0-9>`, `--sdk cdn`, `--help`.
- To sign in as anyone and reset that browser's demo state, open `http://127.0.0.1:5055/__start?as=ollie` (or mom, grandma…).

## Troubleshooting

| Problem | What to do |
| --- | --- |
| "Ports busy" at the start | The preflight names the process holding each port, usually an old emulator or test run. Stop it in its own terminal. This script never kills processes it didn't start. Or run on another set: `--ports 2`. |
| A phone shows the wrong screen or a spinner | Press **R** to restart the phones in this scene (Shift+R from scratch: members signed in again, the Day-1 phone signed out). |
| Day 1 says the email is taken | Shift+R on the stage in Day 1 (Day 1 from the very start), or `npm run demo:day1-reset`. |
| Typed the Day-1 email wrong | Carry on: any new party counts as Day 1 for the family bot; the terminal mentions the other email. |
| Mom's phone didn't open the invite | Press **I** (or the green button). The invite needs the Day-1 party to exist first. |
| The family doesn't react | Check the terminal for `live:` lines. If the bot is off, run `npm run demo:reset` (it restarts the bot) or `npm run demo:live`. |
| The keys stop working | You clicked inside a phone: use PageDown/PageUp, or click the dark background. |
| "Typing? Click into the phone first" | The stage had the keyboard: click into the phone and type again. |
| "A newer stage window took over" | Close that window (Cmd-W); the other one is live. |
| A browser password prompt covers a phone | `npm run demo` turns Chrome's password, address and translate prompts off in its own profiles (`~/.receipts-demo/chrome-*`) before Chrome starts. If you present from another browser, turn off "Offer to save passwords" there. |
| The red dot / "offline" | The demo server stopped. Look at the terminal, then run `npm run demo` again. |
| Photo sideways or clip refused | Export it from Photos as JPEG, or as a "Most Compatible" .mov. |
| No internet | That's fine. The Firebase SDK comes from `node_modules` (`--sdk local`); only the fonts fall back to system fonts. |
| A test run wiped the demo | Never run `node tests/...` against set 0 while the demo is up; `npm run test:demo-show` uses set 8. |

## Where things are

- **Void** is under Standings › Posts (owner only).
- **The ballot** is the "Cast your ballot" row on Home, or the Penalty tab.
- **Scripts** are in `scripts/demo/`:

  | File | What it is |
  | --- | --- |
  | `run.mjs` | the one command |
  | `stage.mjs` + `stage.html` | the stage |
  | `live.mjs` | the family bot |
  | `day1.mjs` | the Day-1 account |
  | `intake.mjs` + `photos.html` | the upload page |
  | `photos.py` | the photo pipeline |
  | `seed.mjs` | the family data |
  | `ports.mjs` | the port sets |

- **Data** is in `demo/gullick/`:

  | File | What it is |
  | --- | --- |
  | `family.json` | the family, the seed and the login |
  | `stage.json` | the scenes and captions |
  | `live.json` | the bot's lines |
  | `day1.json` | the Day-1 account |

- **Logs** are in `demo/.logs/` (`demo/.logs/set-k/` for other port sets).

**Privacy.** Family photos in `demo/gullick/photos/` and `demo/gullick/live/` are gitignored, and so are the generated `demo/.site*`, `demo/.logs` and `demo/gullick/.build`. All accounts and data exist only in the local emulators.
