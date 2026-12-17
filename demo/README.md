# Live demo: the demo family

> **This is the live demo and the older, interactive film.** The current presentation is the rendered film: `npm run show`, with the
> lines to say in [SCRIPT.md](SCRIPT.md). How all of it is built is in [class demo and film](../docs/design/class-demo-and-film.md).

A film about how Receipts works, shown on a big screen with the real app running in it. The people in the room take part on their own phones: they answer questions, and their answers change what happens in the film. At the end every phone shows its own receipt. The data is a made-up history of a family of 13, the demo family. Names, logins and the party's code are in `demo/gullick/family.json`. This page calls the member whose phone the presenter uses **the presenter's member** (`party.owner` in that file).

## One command

```
npm run demo
```

Run it on any day, at any hour. Then press **▶ Play** on the stage.

The command gets everything ready, in order. It stops at the first problem and tells you what to do.

1. **Checks** ports, Node, Java and disk space.
2. **Prepares** the photos.
3. **Builds** the app into `demo/.site` and starts the Auth and Firestore emulators.
4. **Seeds** the demo family and frees the Day-1 email.
5. **Serves** the phones, the stage and the photo upload page.
6. **Starts** the family bot and the phone gateway (for phones on the Wi-Fi), opens the **stage** window in Chrome and keeps the Mac awake.

It ends with a READY block: the stage, the phones, the clock, whether the ad's sound is ready, the audience link and the upload page. Ctrl-C stops everything it started.

**Before the room comes in:**

- Plug in the charger and keep the lid open.
- Put the Mac on the Wi-Fi the room will use (or on your iPhone's hotspot), then run `npm run demo`.
- Check that READY says `sound ready` and that the lobby shows the QR code.
- Press **F** for fullscreen and turn the sound up.
- If you tried it out, press **Reset demo** (bottom left) before anyone scans.

## The interactive ad

It runs 3 min 8 s and plays by itself: voice, music, titles, and a finger that taps the real app. It asks the room six things.

| When | On the big screen | What the room does | What it changes | Points |
| --- | --- | --- | --- | --- |
| In the lobby | "What's one thing you want to do this week?" | Pick one of four goals | The goals open the film, and come back at the end and on each receipt | 0 |
| 0:37 | A second person joins by link | "Join the group" | A light with their name joins | 5 |
| 1:07 | A workout, ready to post | "Tap to post it", for up to 7 s | The meter fills only as far as the room taps. Below the target it says "Not enough taps", and the film posts anyway | up to 10 (10 at 25 taps) |
| 1:21 | The post gets reactions | Pick one of the app's five reactions | The reaction is really made in the app, on that post, by the member that phone is signed in as | 5 |
| 1:33 | "Ran 26 miles before breakfast" | Real or fake? | The voice says what most people answered. Then the post is voided | 5, and 10 more for the right answer |
| 2:00 | The penalty vote, tied 6-6-6-6 | Pick the penalty | The room's choice is submitted as the last ballot in the real app, and decides the vote | 5 |

- **The taps.** The target is 18 taps for every second phone in the room, and at least 36. Time alone doesn't move the meter.
- **While a question is open,** the screen shows how many have answered. Where an answer earns points for a choice (real or fake, the penalty), it doesn't show which way the room leans until the question closes.
- **Last place (2:28).** The screen goes dark and says "Last place: check your phone". One phone says "You finished last", with a penalty: "Ask the first question." The big screen never says who it is. Then the scores on the screen reset to 0, as they do in the app on Monday.
  - It needs at least 5 phones that have played. With fewer, the scores only reset.
  - It is the lowest score among the phones that still have their page open. With equal points, it is the one that got there last. It is never the laptop, and never a phone that joined after the tapping began.
  - To leave it out, set `"lastPlace": false` under `"room"` in `scripts/demo/ad-copy.json` and restart the demo.
- **The receipt (2:52).** One appears on the stage and one on every phone, with the real date. On a phone it lists the goal, the points and the place, and its owner can add a photo. The photo stays on the phone: nothing sends or stores it.
- **Equal points.** Whoever got there first ranks higher. If the room ties on the penalty, the option that reached that number first wins, so there is always a result.
- **On the laptop.** Keys **1-4** or a click answer the question on the screen; **Space** or a click taps. The laptop's answer counts in the vote, but it isn't ranked.
- **With nobody playing,** each question stands for 3.5 s, the penalty is "Rake the leaves", nobody finishes last, and the film is about 25 s shorter.
- **When every phone has answered,** the film moves on.

The questions, words, cues and points are in `scripts/demo/ad-copy.json`. The rules and the score are in `scripts/demo/room.mjs`.

### While it plays

- **P** pauses and resumes the film, the sound and an open question.
- **M** turns the music and the voice off and on. **S** does the same for the subtitles.
- **Esc** stops it, and the stage is yours. **↺ Restart** (move the mouse to see it) goes back to the lobby.
- **→** and **←** pause it, and so do **1-4** when no question is open. Press again to move the stage yourself.
- **Stuck?** A button didn't appear in time. Do that step by hand on the phone, then press **P** or **→** and the film carries on with the next one.

## The lobby

The stage opens on it: the QR code to join with, the first question with the room's answers as lights, and ▶ Play.

- **▶ Play**, **Space**, **P** or **Enter** starts the ad. If the demo has been played since its last reset, Play resets it first (10-30 s; the lobby stays up).
- **1-4** answer the first question.
- **L** switches the film's lights on (for a classroom; the default) or off (for a dark room). It is remembered on this laptop.
- **T** shows a test card for the projector. Any key takes it away.
- **→** or **Present it yourself** hides the lobby and starts on the title, without the film.
- **Reset demo** (bottom left) does the same as `npm run demo:reset`.
- **Outside the lobby, L** shows it again, for latecomers. Opened mid-show it is only a cover: → closes it where you were.
- **"Reset first" instead of the QR code** means the data has been played. Press **Reset demo**, and the code comes back when it is done.

## The Monday clock

The story happens on a Monday morning: this week's first posts are in, and the vote is still open. So the phones always start on a **Monday at 09:30**, whatever the Mac's own clock says. It is the latest Monday, or the coming one if that is less than 20 hours away. READY names it ("Clock").

- **A reset goes back to the same Monday, 09:30**, even hours later.
- **The clock runs on from there.** A demo that nobody has touched, with no phones following, puts itself back once it is 75 minutes past. If you press Play more than 2 hours past, it resets first.
- **Only the demo is affected.** The app's clock and the emulator's copy of the security rules are changed inside the demo. `firestore.rules` and the real app are not.
- **`npm run demo -- --real-clock`** uses the Mac's own clock. The posts are then dated by today, so early in the week there is little on the board.

## The voice and the music

```
npm run demo:ad
```

This renders the ad's sound into `demo/.ad/` (gitignored), in about 2 minutes: the voice with the Mac's `say`, the music and effects note by note. It needs no internet. Run it once on a new Mac, and again after changing words in `ad-copy.json`; only what changed is made again. Then press Cmd-R on the stage.

**A better voice.** The Mac comes with standard voices only, and a Premium one sounds far more human:

1. Open System Settings > Accessibility > Spoken Content > System voice > Manage Voices > English.
2. Download Jamie, Zoe or Ava (Premium).
3. Run `npm run demo:ad` again. It picks the best English voice installed; `-- --voice "Ava (Premium)"` picks one yourself.

**Your own recordings.** `npm run demo:ad -- --list` prints every line: its file name, its words, when it plays and how many seconds it may take. Put your files here and run `npm run demo:ad` again:

- `demo/.ad-src/voice/<name>.wav` (or .mp3, .m4a, .aiff) replaces that line.
- `demo/.ad-src/music/<act>.wav` replaces that act's music.

**Only a part:** `-- --only voice`, `music`, `sfx`, or names from the list, separated by commas.

**As a video:** `npm run demo:record -- --room` starts a demo of its own (port set 6), plays the ad and writes `demo/.ad/receipts-ad.mp4`. With `-- --play 12` it adds twelve **simulated** phones (`sim-room.mjs`) that answer like people, and writes `demo/.ad/receipts-ad-simulated-12.mp4`. That is for checking the film: never call it a real audience.

**Don't run `npm run demo:record` without options.** It records an older film of 4 minutes over `demo/.ad/receipts-film.mp4`, the file that `npm run show` plays. With `-- --lines` it replaces the practice version. `-- --out <path>` writes somewhere else.

## Phones in the audience

The QR code in the lobby (and once more in the film, at 0:31) is for everyone on the same Wi-Fi, up to **30 phones** at once. After the scan, the phone shows the film's first question. Nobody has to sign in, pick a name or install anything.

- **Their name.** Each phone is signed in as a member of the demo family, the one the fewest phones have so far (never the presenter's member, whose phone is on the stage). **Change** on the phone opens "Who are you?" with the rest of the family. Two phones can be the same person: the second Grandma is "Grandma 2" on the scoreboard. A phone keeps its name when it reloads, scans again or the demo is reset.
- **Under the film is the real app**, signed in as that person. "Open the app" goes there.
- **The screen stays on** after the phone's first tap: a silent black video plays behind the page, because iPhones offer web pages on the Wi-Fi no other way. Try it on one real iPhone before the room comes in.
- **In the app they can react and comment,** and the stage shows it. Only the film's questions earn points.
- **They can't post, vote in the app, void, sign up or be the presenter's member.** The gateway refuses it, so the story stays as planned. The room votes through the film's question.
- **After a reset** the phones sign in again by themselves. If one doesn't, scan again.
- **If the Mac changes to another Wi-Fi** or hotspot, the code changes by itself within seconds, and phones scan the new one. If the Mac had no Wi-Fi when you started, the code appears once it has.
- **The first time,** macOS asks whether "node" may accept incoming network connections. Click Allow, or no phone can connect.
- **School and café Wi-Fi** often block devices from reaching each other. Use your iPhone's hotspot: the Mac joins it, and so does the room. A hotspot takes only a few phones, so try it beforehand.
- The link is also printed under READY ("Audience").

## On your own phone

The phone gateway is on by default (`--no-phone` turns it off), for the audience's QR code. Your own presenter link, which can sign in as the presenter's member, is printed only when you ask for it: `npm run demo -- --phone`. The phone has to be on the same Wi-Fi as the Mac. With `--phone`, under READY the terminal prints a link and a QR code (also saved as `demo/.logs/phone-qr.svg`), with a reminder to keep that terminal off the projector: anyone who scans it can be the presenter's member. Scan it with the iPhone camera, then pick who you are: the presenter's member, anyone else in the family, or someone new who joins with the invite link. The phone is the real app on the same emulators as the stage, so a post from the phone appears on the stage right away and the family bot reacts to it. The phone's camera works for photos.

- **Who gets in.** Only a device that opened that link or the audience link (each carries a secret token). Every other device on the network is turned away. The token stays the same between runs, so the same QR code keeps working. Ports (set 0): 5080 for the app, 5081 for Firestore, 5082 for Auth, all on the Mac's Wi-Fi address.
- **No Wi-Fi, or the gateway's ports are busy:** the demo starts anyway, without the gateway (READY says so), and the lobby has no QR code. Once the Mac is on a Wi-Fi, the gateway starts by itself. With `--phone` it is a hard requirement.
- **After a reset,** scan the code again if the phone is signed out.
- **Invite shows the code** instead of a share sheet, because a phone browser only shares from https pages.
- **Home network only.** School and café Wi-Fi often block devices from reaching each other. An iPhone hotspot works: join the Mac to it.

## Present it yourself

Press → in the lobby. The same scenes, with you doing the taps and the talking (about 4 min 40 s). The questions and the receipt belong to the film and don't appear here; the effects do: hearts that fly from the family's phones, comments, confetti when you post, the VOID stamp, the verdict.

1. **Title.** Talk.
2. **Day 1** (the brand-new phone; Mom's phone shows a lock screen until the invite):
   - Point at "Just looking? Try a demo team" but don't tap it (it signs the phone into a demo account; Shift+R starts Day 1 over).
   - Click into the Day-1 phone, then Create account with the email under `account` in `demo/gullick/day1.json`. The password is `login.password` in `demo/gullick/family.json`; it is not printed anywhere.
   - Start a party: the party's name and yours as in `day1.json`, pick a colour.
   - Pick **Suggested task list** and describe it (for example "Family workouts, runs and walks").
   - Scroll down with the trackpad (PageDown moves the stage on) and tap Create party, then Skip the tour.
   - Tap **Invite** and Copy invite.
   - Press → (or **Send invite to Mom**). Mom's phone opens the invite: pick a colour and tap Join the party, then Skip.
   - Press →. The family arrives, one by one, and Grandma posts.
3. **Five weeks later** (Mom, the presenter's member, Grandma):
   - The presenter's member is #3, 5 points behind first place.
   - **Post:** tap + and pick Workout, add the photo (it is on the Desktop as `receipts-workout.jpg`), then Post. Every phone updates, and the family reacts in about 15 s.
   - **Void:** let the reactions settle (about 15 s: they grow the cards), then go to Standings, then Posts, and tap Void on the leader's "Ran 26 miles before breakfast".
   - **Vote:** go to the Penalty tab, tick **exactly one** option and tap Submit ballot. The other 12 ballots are a dead heat (6-6-6-6), so yours decides, and the member in last place answers whichever it is. Two ticks would leave a tie, and the app then starts a runoff.
   - **Standings.** About 12 s after the vote one family member posts a photo, so the side phones keep moving (it never changes the top three or last place).
4. **Coming next.** Talk.

## Stage keys and the control bar

| Key | What it does |
| --- | --- |
| → / Space / PageDown | next step (a clicker works) |
| ← / PageUp | back |
| 1-4 | answer the question on the screen; with none open, jump to a scene: Title, Day 1, Five weeks later, Coming next |
| Space | while the room is tapping: a tap |
| P | play the ad: once in the lobby, twice (within 3 s) anywhere else; while it plays, pause and resume; when it is stuck, carry on |
| Enter / Space | in the lobby: play |
| Esc | close help, zoom back, then stop the ad, then hide the lobby |
| M | the ad's music and voice off and on (remembered) |
| S | the subtitles off and on |
| L | the lobby on and off; in the lobby: the film's lights on and off |
| F | fullscreen (after `npm run demo` restarts, the stage window reloads and leaves fullscreen: press F again) |
| Z | zoom a phone; Z again to go back |
| I | open the invite on Mom's phone (the same as the green **Send invite to Mom** button) |
| R / Shift+R | restart the phones in this scene / restart them from scratch. In Day 1, Shift+R is Day 1 from the very start: the Day-1 account and its party are deleted, so the same email signs up again |
| C | captions on and off |
| B or . | blank screen |
| T | restart the timer; in the lobby: the projector's test card |
| ? | the keys and the server status |

- **The control bar** appears when the mouse goes to the bottom of the screen: back, scene and step, next, timer, Send invite to Mom, restart phones, zoom, fullscreen, help, and a dot that turns red if the demo server stops.
- **After you click inside a phone**, the keys go to the app. Use **PageDown/PageUp** (a clicker), or Ctrl+Shift with →, ←, 1-4, Z or P. Clicking the dark background also gives the keys back to the stage.
- **Typing without clicking into a phone first** does nothing on the stage but show a hint: in a phone scene, letters, digits and Space wait half a second, and several in a row are ignored.

## Photos and the upload page

- **The upload page** is http://127.0.0.1:5070/. It is on this Mac only. Drop photos on it and it saves them under the right names. Applying them rebuilds the photos and resets the running demo for you.
- **On its own:** `npm run demo:photos-page`.
- **The shot list:** `demo/gullick/PHOTO-LIST.md`. How to name the files: `demo/gullick/photos/README.md`.
- **Missing shots get calm emoji pictures,** so nothing breaks.
- **The photo you post live** goes in `demo/gullick/live/workout.jpg`. It is copied to `~/Desktop/receipts-workout.jpg`, one click away in the file picker. Until there is one, `npm run demo` puts a stand-in Workout picture there (READY says STAND-IN), so you never browse your own folders on the projector. A photo you put on the Desktop under that name yourself is left alone.
- **Three stand-ins.** Three posts show another post's photo, because the one taken for them isn't fit for a projector or doesn't show the task: S28 shows a second crop of S06, S29 shows S30, and S19 shows S08. To use a new photo, replace for example `demo/gullick/photos/S28.jpg` with it, delete only its entry from `STAND_INS` in `scripts/demo/photos.py`, then run `npm run demo:photos` and `npm run demo:reset`.

## Reset between run-throughs

Press **Reset demo** in the lobby, or in a second terminal:

```
npm run demo:reset
```

It takes about 10 s. It wipes the emulators, seeds the family again on the same Monday 09:30, frees the Day-1 email, restarts every phone on the stage and starts the family bot over. Leave the stage window open.

- **For a completely clean start,** press Ctrl-C and run `npm run demo` again. The open stage window is reused: it reloads itself onto the lobby.
- **On another port set:** `npm run demo:reset -- --ports 2`.
- **How it is protected:** `demo:reset` and the running demo talk over 127.0.0.1 with a random token kept in `demo/.logs/control.json` (readable by you only). Web pages can't trigger it.

## Rehearse

`npm run demo` **is** the rehearsal: with the Monday clock it looks the same the night before as it does in the room. Reset it when you are done.

- **A second copy next to a running demo:** `npm run demo -- --ports 2`. It uses ports 22055… and its own `demo/.site-2` and `demo/.logs/set-2`.
- **For one fixed time:** `npm run demo -- --rehearse 2026-12-21T11:00` seeds for that time and runs the app's clock from it. It must be less than 20 hours ahead. `npm run demo:rehearse` means next Monday 09:30, so it only works from Sunday afternoon on. After 4 hours `demo:reset` refuses such a rehearsal and tells you to restart it (`--keep-rehearsal` reseeds it anyway).
- **The automated tests:** `npm run test:demo-show`, on port set 8, so it is safe next to a running demo on set 0. `-- --only room,stage,phone` runs some of them, `-- --full` adds a real run of the whole demo, and `DEMO_PORT_SET=9` in front uses another port set. They are not part of `npm test`.

## Start it from the terminal

```
npm run demo:autoplay
```

With the demo running and the stage open, this presses Play for you, and the terminal follows along, step by step.

- `-- --fast` is a quick check without sound or questions (about a minute), `-- --no-reset` plays on the data as it is, `-- --reset` resets even fresh data, `-- --ports 2` talks to another port set.
- Ctrl-C only stops the terminal's part; the ad keeps playing on the stage.

## Other options

- **The stage** is http://127.0.0.1:5059/ (not 5060: Chrome refuses that port). Every phone on it is the real app on its own port (the presenter's member 5055, Mom 5056, Grandma 5057, Day 1 5058), so each has its own sign-in.
- `--classic` opens the old single phone-sized window signed in as the presenter's member instead of the stage. `--also <member>` adds a phone window for someone else (the `key` of a member in `family.json`).
- `--no-open`, `--no-live`, `--no-phone`, `--ports <0-9>`, `--sdk cdn`, `--help`.
- `http://127.0.0.1:5059/?lobby=0` opens the stage without the lobby, `?lobby=1` always with it.
- To sign in as anyone and reset that browser's demo state, open `http://127.0.0.1:5055/__start?as=mom` (or the `key` of another member).
- **The family bot** reacts and comments when you post, after the void and after the vote. On Day 1 the family joins on the stage's "Everyone's in" step (9 s after Mom when there is no stage), all 13 in within 4 s, and Grandma posts first. Its lines in the terminal start with `live:`. With `--no-live`, `npm run demo:live` runs it on its own.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| No sound | Click once on the stage (Chrome plays sound only after a click), press **M**, and check the Mac's output: a projector may have taken it over HDMI. READY's "The ad" line says whether the sound exists; if not, run `npm run demo:ad`, then Cmd-R on the stage. |
| READY: "lines of its script changed since the voice was made" | `npm run demo:ad -- --only voice`, then Cmd-R on the stage. |
| No QR code on the lobby | The Mac has no Wi-Fi: join one, or a hotspot, and the code appears within seconds. If READY says the gateway's ports were in use, stop what holds them (`npm run show` uses the same ones) and run `npm run demo` again. The ad plays without phones too, with keys 1-4 on the laptop. |
| "Reset first" instead of the QR code | The demo has been played since its last reset: press **Reset demo** (bottom left). |
| Phones scan but nothing loads | The Wi-Fi keeps devices apart (school, café): use a hotspot. Or macOS blocks node: System Settings > Network > Firewall. |
| An audience phone is on a sign-in screen | It signs in again by itself within a few seconds, once per reset. If not, scan the code again. |
| A phone in the audience doesn't ask anything | Its owner is typing or has something open in the app: a small pill at the top says it is their turn. Tap it. |
| Nobody finished last | Fewer than 5 phones had played and were still open, or `lastPlace` is off. |
| The ad says **Stuck** | Do that step by hand on the phone, then press **P**. Esc stops the ad. |
| Play says "Couldn't start" | The reset before the show failed (the reason is under the button). Run `npm run demo:reset` in a terminal, then press Play again. |
| The phones show the wrong day or time | Look at "Clock" under READY, then press **Reset demo**: it goes back to Monday 09:30. |
| "firestore.rules has the three days a post may be backdated … times" | The rules changed and the Monday clock can't adapt its copy. Run with `--real-clock`, or update `demoRules` in `scripts/demo/run.mjs`. |
| "Ports busy" at the start | The preflight names the process holding each port, usually an old emulator or test run. Stop it in its own terminal. This script never kills processes it didn't start. Or run on another set: `--ports 2`. |
| A phone shows the wrong screen or a spinner | Press **R** to restart the phones in this scene (Shift+R from scratch: members signed in again, the Day-1 phone signed out). |
| Day 1 says the email is taken | Shift+R on the stage in Day 1 (Day 1 from the very start), or `npm run demo:day1-reset`. |
| Typed the Day-1 email wrong | Carry on: any new party counts as Day 1 for the family bot; the terminal mentions the other email. |
| Mom's phone didn't open the invite | Press **I** (or the green button). The invite needs the Day-1 party to exist first. |
| The family doesn't react | Check the terminal for `live:` lines. If the bot is off, run `npm run demo:reset` (it restarts the bot) or `npm run demo:live`. |
| The keys stop working | You clicked inside a phone: use PageDown/PageUp, or click the dark background. |
| "A newer stage window took over" | Close that window (Cmd-W); the other one is live. |
| A browser password prompt covers a phone | `npm run demo` turns Chrome's password, address and translate prompts off in its own profiles (`~/.receipts-demo/chrome-*`). If you present from another browser, turn off "Offer to save passwords" there. |
| "Power on battery" under READY | Plug the charger in and keep the lid open: a sleeping Mac pauses the show, and the phones stop updating. |
| "Another reset is running" | The stage is resetting (Play or Reset demo). Wait for it; nothing was wiped. |
| The red dot / "offline" | The demo server stopped. Look at the terminal, then run `npm run demo` again. |
| Photo sideways or clip refused | Export it from Photos as JPEG, or as a "Most Compatible" .mov. |
| No internet | That's fine. The Firebase SDK comes from `node_modules` (`--sdk local`), and the phones reach the Mac over the Wi-Fi itself. Only the fonts fall back to system fonts. |
| A test run wiped the demo | Never run `node tests/...` or `npm run test:demo` while the demo is up; `npm run test:demo-show` uses set 8. |

## Where things are

- **Void** is under Standings › Posts (owner only).
- **The ballot** is the "Cast your ballot" row on Home, or the Penalty tab.
- **Scripts** are in `scripts/demo/`:

  | File | What it is |
  | --- | --- |
  | `run.mjs` | the one command, the Monday clock, the phone gateway |
  | `stage.mjs` + `stage.html` | the stage |
  | `ad-copy.json` | the ad's script: voice, titles, cues, questions, points |
  | `stage-player.js` | plays the show on the real phones (Play, P) |
  | `stage-ad.js` | the film: sound, titles, letterbox |
  | `stage-world.js` | the film's room in 3D: walls, light, the flight through the photos |
  | `stage-room.js` | the questions, the scoreboard and the receipt on the stage |
  | `room.mjs` | the room's rules and score, including last place |
  | `sim-room.mjs` | simulated phones, for `demo:record -- --play` |
  | `follow.js` | the film on the audience's phones, and their receipt |
  | `awake.mp4` + `awake.swift` | the silent clip that keeps a phone's screen on, and what made it |
  | `stage-fx.js` + `stage-fx.css` | the lobby and the effects |
  | `demo-bridge.js` | in every phone of the stage: forwards keys, takes the player's taps |
  | `ad-render.mjs` + `ad-score.mjs` | `npm run demo:ad`: the voice, and the music as code |
  | `voice-make.py` + `voice-take.mjs` | a voice for the ad from a speech model on this Mac; fitting a recording to its line |
  | `record-ad.mjs` | `npm run demo:record` |
  | `film-copy.json` | `say`: the presenter's lines for the current film, used by `npm run film`. `steps`: the words of the older film that `demo:record` makes |
  | `cards.mjs` | pictures of single parts of the app, for the films |
  | `autoplay.mjs` | `npm run demo:autoplay` |
  | `live.mjs` | the family bot |
  | `day1.mjs` | the Day-1 account |
  | `intake.mjs` + `photos.html` | the upload page |
  | `photos.py` | the photo pipeline |
  | `seed.mjs` | the family data |
  | `ports.mjs` | the port sets |
  | `start.html` | signs a phone in as a family member and clears its state (`/__start`) |
  | `test-show.mjs` | `npm run test:demo-show` |

- **Data** is in `demo/gullick/`:

  | File | What it is |
  | --- | --- |
  | `family.json` | the family, the seed (the tied vote too) and the login |
  | `stage.json` | the scenes and captions |
  | `live.json` | the bot's comments and reactions, with their times |
  | `day1.json` | the Day-1 account |

- **Logs** are in `demo/.logs/` (`demo/.logs/set-k/` for other port sets).

**Privacy.** Family photos in `demo/gullick/photos/` and `demo/gullick/live/` are gitignored, and so are the generated `demo/.site*`, `demo/.logs`, `demo/.ad`, `demo/.ad-src` and `demo/gullick/.build`. All accounts and data exist only in the local emulators.
