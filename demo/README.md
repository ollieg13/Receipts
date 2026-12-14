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
6. **Starts** the live family bot and the phone gateway (for phones on the Wi-Fi), opens the **stage** window in Chrome and keeps the Mac awake.

It prints a READY block with the stage URL, the phones, the Day-1 email, the audience link, the upload page, live notes and a one-line cheat sheet for the show. Ctrl-C stops everything it started.

- **Run it on demo morning.** Weeks start on Monday, so a seed made on Sunday lands in last week. To get Monday's screens the night before, use the rehearsal below.
- **The stage** is http://127.0.0.1:5059/ (not 5060: Chrome refuses that port). It is one page with real phones side by side. Every phone is the real app on its own port (Ollie 5055, Mom 5056, Grandma 5057, Day 1 5058), so each phone has its own sign-in. The scenes and captions come from `demo/gullick/stage.json`.
- **The live family bot** runs inside the demo; its lines in the terminal start with `live:`. It reacts and comments when Ollie posts, after the void and when the vote is decided (then one family member posts a photo). When Mom joins the Day-1 party, the rest of the family joins too, and Grandma posts the first photo; if Mom hasn't joined when you press → to "Everyone's in", the family comes in then (3 min after the party is made at the latest). It only writes to the local emulators. Use `--no-live` to turn it off (then `npm run demo:live` runs it on its own).
- **Running it again** while the old stage window is still open: the old window is reused (it reloads itself onto the lobby and restarts its phones); no second window opens. If a second one opens anyway, the older one stops its phones and says so: close it with Cmd-W. A stage window left open from before the lobby existed can't reload itself: `npm run demo` opens a new one next to it (the terminal says so); close the old one with Cmd-W and press F in the new one.

## The lobby: Play, or present it yourself

The stage opens on a **lobby** (before the title): the Receipts logo, the Gullick Family and a few numbers, and a QR code **"Scan to follow along live"**.

- **▶ Play the demo** (or **P**, or **Enter**) plays the whole show by itself, with the same script and timings as below (about 4 min 40 s). If the demo has been played since its last reset, Play resets it first (10-30 s, "Getting the demo ready…"; the lobby stays up meanwhile); a chip at the bottom left says whether the data is fresh. While it plays:
  - **Subtitles** show what Ollie says, word by word (**S** turns them off and on).
  - **The progress bar** at the bottom shows the scene, what the autoplay is doing and the time.
  - **A finger** shows every tap on the phones, and "Typing…" shows when it types.
  - **P** pauses and resumes. **→ / ← / 1-4** pause it too (press again to move the stage yourself). **Esc** stops it and the stage is yours.
  - If a step gets stuck (a button didn't appear), the bar says **Stuck**: do that step by hand on the phone, then press **P** (or **→**, a clicker's PageDown, or Ctrl+Shift+P while the phone has the keyboard) and it carries on with the next step.
  - The words wait for the phones: on Ollie's post, "I worked out this morning." fills the wait, and "Photo, post, plus 15: I'm first." comes with the tap on Post. On the reactions, the phones scroll to Ollie's new post so the hearts and comments tick up on screen.
  - Outside the lobby, a first **P** only asks ("Press P again to play", saying whether it resets the demo first); a second **P** within 3 s plays. So a stray P mid-presentation never resets the demo.
- **Present it yourself →** (or **→**, **Space**, **1**) hides the lobby and starts on the title, as before. **2-4** jump straight to that scene.
- **Reset demo** (bottom left) does the same as `npm run demo:reset`.
- **L** shows the lobby again (and hides it). Opened mid-show it is only a cover: → or L closes it where you were (it doesn't jump back to the title), and the autoplay, if it runs, keeps going underneath.
- **The QR code** is the audience link: anyone on the same Wi-Fi can scan it and follow along as one of the family (not as Ollie). See "Phones in the audience" below. With no Wi-Fi the lobby simply has no QR code.
- **Reset demo before the audience arrives.** On data that has been played, the opening lobby shows **"Reset first"** where the QR code goes: Play would reset the demo, and a reset cuts off every phone that scanned the code before it (they would have to scan again). Press **Reset demo**; the code appears when the data is fresh. A lobby opened with L mid-show always shows the code, for latecomers.

Effects play in both modes, because they follow what really happens in the app (the family bot's live feed), not the autoplay: avatars pop into a "N of 13 joined" tray as the family joins on Day 1, emoji fly from the family's phones when they react, comments appear as speech bubbles at the sides, confetti and "+15 · now #1" when Ollie posts, a VOID stamp "Matthew −15", a gavel and the verdict when the vote is decided, and confetti on "Thank you".

## Stage keys and the control bar

| Key | What it does |
| --- | --- |
| → / Space / PageDown | next step (a clicker works) |
| ← / PageUp | back |
| 1-4 | jump to a scene: Title, Day 1, Five weeks later, Coming next |
| I | open the invite on Mom's phone (the same as the green **Send invite to Mom** button) |
| R / Shift+R | restart the phones in this scene / restart them from scratch. In Day 1, Shift+R is Day 1 from the very start: the Day-1 account and its party are deleted, so the same email signs up again |
| Z | zoom a phone; Z again to go back (Esc too, and in fullscreen a short Esc no longer leaves fullscreen) |
| F | fullscreen (after `npm run demo` restarts, the stage window reloads and leaves fullscreen: press F again) |
| C | captions on/off |
| B or . | blank screen |
| T | restart the timer |
| ? | the keys and the server status |
| P | play the show by itself: once in the lobby, twice (within 3 s) anywhere else; while it plays, P pauses and resumes; when the autoplay is stuck, P (or →) carries on |
| M | the ad's music and voice off/on (remembered; the taglines stay) |
| Esc | close help, zoom back, then stop the autoplay, then hide the lobby |
| L | the lobby on and off |
| S | the autoplay's subtitles on and off |
| Enter | in the lobby: play |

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
- **After you click inside a phone**, the keys go to the app. Use **PageDown/PageUp** (a clicker), or Ctrl+Shift+→/←, Ctrl+Shift+1-4, Ctrl+Shift+Z and Ctrl+Shift+P (play / pause / carry on). Clicking the dark background also gives the keys back to the stage.
- **Messages** (toasts) appear at the bottom left, away from the scene titles (at the top in the lobby).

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

## The ad: music, voiceover, taglines

When the show plays by itself (▶ Play) it plays like a video ad: an AI voiceover (the Mac's Samantha voice), a music
bed that ducks under the voice and switches to an outro at "Coming next" (it ends on a hit as the show ends), big
taglines across the bottom, and sound effects (a whoosh between scenes, a ding at +15, a thud at the void, a gavel at
the verdict). The presenter's script for it is `demo/SCRIPT.md`.

- The words and taglines: `scripts/demo/ad-copy.json`. The stage player's `SAY` lines (scripts/demo/stage-player.js)
  hold the same words, because the show's timing follows them.
- `npm run demo:ad` renders the audio into `demo/.ad/` (gitignored): the voice with `say`, the music synthesised note
  by note (no samples, no downloads). About 1.5 min. `--only voice` re-renders just the voice after a copy change.
- `scripts/demo/stage-ad.js` plays it, following the player's events: P pauses it too, Esc / ↺ Restart / a new Play
  stop it, and a fast run (`demo:autoplay --fast`) stays silent. Without `demo/.ad/` the show plays silently.
- The browser plays sound only after a click on the page, so start it with the mouse (▶ Play). The stage window
  `npm run demo` opens also allows it without a click.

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
- **The show's automated tests:** `npm run test:demo-show`. It runs the intake, stage, phone-gateway, effects, autoplay (in a headless Chrome of its own), show, live-bot, Day-1 and reset tests, the last four under their own emulators, on port set 8, in about 8 minutes (`-- --full` adds a real run of the whole demo and takes about 11). `DEMO_PORT_SET=9 npm run test:demo-show` uses set 9. It never touches a running demo on set 0, so it is safe to run during a rehearsal. It is not part of `npm test`.

## Watch it play by itself

```bash
npm run demo:autoplay
```

With the demo running and the stage window open, this asks the stage to play the whole show by itself: the same as pressing **▶ Play** in the lobby or **P**. It is timed like the real thing (about 4 min 40 s) and resets the demo first unless it is fresh. If two stage windows are open, it follows the one that plays. The terminal shows what to say at each step, like a teleprompter. Nothing reopens or drives Chrome from outside: the stage page plays it with the app's own buttons.

- On the stage, **P** pauses and resumes, a navigation key pauses and hands you the keys, and **Esc** stops.
- If a step gets stuck, the stage and the terminal say so: do that step by hand and press **P** to carry on.
- `-- --fast` is a quick check (about a minute), `-- --no-reset` plays on the data as it is, `-- --reset` resets even fresh data, `-- --ports 2` talks to another port set.
- Ctrl-C only stops the teleprompter; the show keeps playing on the stage.
- Afterwards, press **Reset demo** in the lobby (L) or run `npm run demo:reset`, then press 1 to do it yourself.

## On your own phone

The phone gateway is on by default (`--no-phone` turns it off), for the audience's QR code. Your own presenter link, which can sign in as Ollie, is printed only when you ask for it: `npm run demo -- --phone`. The phone has to be on the same Wi-Fi as the Mac. With `--phone`, under READY the terminal prints a link and a QR code (also saved as `demo/.logs/phone-qr.svg`), with a reminder to keep that terminal off the projector: anyone who scans it can be Ollie. Scan it with the iPhone camera, then pick who you are: Ollie (you), anyone else in the family, or someone new who joins with the invite link. The phone is the real app on the same emulators as the stage, so a post from the phone appears on the stage right away and the family bot reacts to it. The phone's camera works for photos.

- **Who gets in.** Only a device that opened that link or the audience link (each carries a secret token). Every other device on the network is turned away. The token stays the same between runs, so the same QR code keeps working. Ports (set 0): 5080 for the app, 5081 for Firestore, 5082 for Auth, all on the Mac's Wi-Fi address.
- **The first time,** macOS asks whether "node" may accept incoming network connections. Click Allow, or no phone can connect.
- **No Wi-Fi, or the gateway's ports are busy:** the demo starts anyway, without the gateway (READY says so); the lobby then has no QR code. With `--phone` it is a hard requirement.
- **After `npm run demo:reset`,** scan the code again.
- **Invite shows the code** instead of a share sheet, because a phone browser only shares from https pages.
- **Home network only.** School and café Wi-Fi often block devices from reaching each other. An iPhone hotspot works: join the Mac to it.

## Phones in the audience

The lobby's QR code ("Scan to follow along live") is a second link with a token of its own (up to 20 devices at once; more get "busy, try again"). It opens "Follow along live": pick anyone in the family except Ollie, and the phone shows the real app as that person, live, with the same posts, reactions and standings as the stage.

- An audience phone can react and comment, and the stage shows those like the family's (as that person).
- It can't post, vote, void, sign up or sign in as Ollie: the gateway refuses those (the app says it couldn't save), so the script's points and vote stay as planned. The gateway lets through only what the app itself sends for reading, reacting and commenting; anything else, however it is spelled, is refused.
- The audience link is also printed under READY ("Audience"). After `npm run demo:reset`, scan again.

## Other options

- `--classic` opens the old single phone-sized window signed in as Ollie instead of the stage.
- `--also mollie` adds a phone window for someone else.
- `--no-open`, `--no-live`, `--no-phone`, `--ports <0-9>`, `--sdk cdn`, `--help`.
- `http://127.0.0.1:5059/?lobby=0` opens the stage without the lobby, `?lobby=1` always with it.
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
| The autoplay says **Stuck** | A button didn't appear in time. Do that step by hand on the phone, then press **P**: it carries on with the next step. Esc stops the autoplay. |
| Play says "Couldn't start" | The reset before the show failed (the reason is under the button). Run `npm run demo:reset` in a terminal, then press Play again. |
| No QR code on the lobby | The phone gateway is off (no Wi-Fi, or its ports were busy at the start). Play and the show work without it. |
| "Reset first" instead of the QR code | The demo has been played since its last reset: press **Reset demo** (bottom left); the code appears when it is done. |
| "Power on battery" under READY | Plug the charger in and keep the lid open: a sleeping Mac pauses the show (the autoplay skips the gap, but the phones stop updating). |
| "Another reset is running" | The stage is resetting (Play or Reset demo). Wait for it; nothing was wiped. |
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
  | `stage-player.js` | the self-playing show (Play, P) |
  | `stage-fx.js` + `stage-fx.css` | the lobby and the effects |
  | `demo-bridge.js` | in every phone of the stage: forwards keys, takes the autoplay's taps |
  | `autoplay.mjs` | `npm run demo:autoplay` (the teleprompter) |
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
