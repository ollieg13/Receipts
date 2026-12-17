# Seeing how Receipts is used, and what breaks (owner only)

The hosted app sends small usage and error reports to the project's database. **Only you can read them.** The app has no
screen for them, and the database rules give nobody who uses the app any way to read, change or delete a report, not even
the person it's about. You read them with `scripts/admin.mjs`, which signs in with your own Firebase login. (In this repo's
Claude session, just ask: "how's the app doing?", "any errors?", "what did Ada do?" and it runs the commands below.)

What a new person does in their first five minutes, including before sign-in, is a separate, anonymous system that is off
until you set it up: see [FTUE.md](FTUE.md). How both are built is in [usage reports](design/usage-reports.md).

## What the app records
Only on the hosted site, never in the claude.ai version. Nothing is sent before someone has signed in. What happened on the sign-in
screen waits on the device and is sent afterwards, under the account that signs in:

| Kind | What it holds |
|---|---|
| `session` | the device and browser, screen size, language, time zone, light or dark, whether it runs as an installed home-screen app, how long Firebase took to load, a random id for that phone, the build version |
| `view` | which screen opened (`home`, `standings:board`, `sheet:create`, `you:settings`...): a short label, no names or ids. Also the screen before it, how long that one was open and how far it was scrolled |
| `act` | which button was pressed (`react`, `tab`, `confirm-log`...) and on which screen: names only |
| `hide` | the app was put away: how long it was on screen, the number of screens and buttons so far |
| `post`, `party_new`, `party_join`, `login`, `signup`, `ai`, `perf` and others | a few results: points and photo or video for a post, whether an AI suggestion worked (and from which source, how long), how fast the first screen appeared. Also sign-in errors, invites, sharing, the walkthrough, reports and blocking, the app lock and the connection: [the full list](design/usage-reports.md#reports-recording-and-sending) |
| `err` | what broke: where it was caught (`window`, `promise`, `csp`, `click`, `render`, `save`, `sync`, `load`, `boot`, `card`, `demo`), the message, the first lines of the stack, the error code, the screen it happened on, and how many times |
| `feedback` | what someone typed into Settings → Send feedback, with the screen they were on |

**Left out on purpose:** captions, comments, names, task and category names, photos and videos, emails, passwords. Every
report is linked to the person's account id, and your commands join that to the name they use in their party and the
email on their account. `/privacy.html` tells people all of this.

## How it's stored and kept in check
- A phone keeps a short list of events and sends it in one report at most once every ~75 seconds, when the app is hidden,
  and straight away for errors and feedback. Anything unsent survives a closed tab and goes out next time.
- Each report is one document in `telemetry` (at most 24,000 characters, 90-day expiry). The server allows each person one
  report a minute, enforced in `firestore.rules` through a private `telemetry_state/{uid}` marker, so a bug or a hostile
  client can't use up the free daily write allowance. That's about 2 writes per report, so around 12 writes per person per day.
- The same error is recorded the first three times in a visit, then only every doubling (4th, 8th, 16th...).
- Each report expires 90 days after it arrives (the `exp` field). Firestore can delete expired documents by itself only on the paid
  (Blaze) plan, which this project isn't on, so **every command that reads usage reports first deletes those
  whose 90 days are up** (add `--keep-expired` to skip that). `reports`, `setup` and `prune` don't do this; `prune` deletes reports on
  demand. If you ever move to Blaze, `npm run admin -- setup` turns on Firestore's own automatic deletion. Until a command is run,
  expired reports simply sit there unread.
- Every report carries the build id (`<git commit>.<script hash>`, a `+` after the commit means uncommitted changes), so a
  problem is tied to the exact version it happened on.

## The commands
Run from the top folder of the repository after `npx firebase login`. Add `--emulator` to use the local emulators, `--days N` to change how far back.

| Command | Shows |
|---|---|
| `npm run admin -- dashboard` | a page of charts and tables (tiles, posts per day, weekly posters, sign-up funnel, party health, people, screens, devices, problems), saved as `admin-dashboard.html` on this computer and opened in your browser. `--days N` sets how far back usage reports go (default 30); `--no-open` skips opening it |
| `npm run admin -- report` | one page: people, sessions, posts, problems, feedback, AI use, sign-up funnel, speed, per-day chart, top screens and buttons, devices, versions (last 7 days) |
| `npm run admin -- errors` | problems grouped by what went wrong: how often, how many people, newest first, with where and the top of the stack (`--all` for the whole stack) |
| `npm run admin -- users` | everyone with an account: name, email, joined, last seen, sessions, posts, devices, errors |
| `npm run admin -- user ada` | one person (name, email or start of an id): account, parties, devices, activity, their problems, their last 40 events |
| `npm run admin -- journey ada` | one person's visits as a timeline: every screen and button, with the time between them (last 30 days) |
| `npm run admin -- reports` | the posts, comments and people that someone reported in the app, newest first, with the reason, the note and who reported them. The tool can't remove them: the party's creator can void the post, everything else is done in the Firebase console |
| `npm run admin -- feedback` | the notes people sent, newest first, with who, which screen and which build |
| `npm run admin -- activity` | day by day, then every screen and every button, with counts |
| `npm run admin -- tail --minutes 30` | the raw recent events as they happened |
| `npm run admin -- json --days 7` | every event as one JSON line, for any other analysis |
| `npm run admin -- setup` | only on the paid plan: tell Firestore to delete expired reports by itself (otherwise it explains and changes nothing) |
| `npm run admin -- prune --days 100` | how many reports are older than that (add `--yes` to delete them) |
| `npm run admin -- prune --uid <id> --yes` | delete everything recorded about one person (if they ask) |
| `npm run admin -- prune --all --yes` | delete every report |

Reading costs Firestore reads from the free daily allowance (50,000): one per usage report in the period you ask for, plus one for
every party, member and post in the whole database, whatever the period. Only `prune` and `setup` don't read the parties. With many
posts, that second part is the larger one.

## Turning it off, or deleting what's there
- **Off for everyone:** add `"diag": false` to `firebase-config.json` and `npm run deploy`. The app then records and sends
  nothing, and Settings no longer mentions it.
- **Delete it all:** `npm run admin -- prune --all --yes`.
- The privacy page (`assets/privacy.html`) describes this; change it if you change what's recorded.

## Where it lives
`podium-or-penalty.html` (the "diagnostics" section: `dx()`, `dxFlush()`, `dxCaptureError()`) records and sends;
`firestore.rules` (`telemetry`, `telemetry_state`) controls who can write and read; `scripts/admin-lib.mjs` and
`scripts/admin.mjs` read and count, `scripts/behavior.mjs` works out how far people get, `scripts/dashboard.mjs` draws the page; tests
are `tests/diag.test.mjs`, `tests/admin.test.mjs`, `tests/behavior.test.mjs` and the diagnostics part of `tests/rules.test.mjs`.


## Reading the dashboard (`npm run admin -- dashboard`)

Run it whenever you want a fresh picture; it reads live data each time. From top to bottom:

**Alert strip (only when something needs you).** Orange boxes: errors (run `errors` for details), feedback (run `feedback`), parties with no posts for 10+ days, things people reported (run `reports`), and sign-in trouble codes such as `auth/popup-blocked`.

**Tiles.**
- *People with accounts / new*: everyone in Firebase Authentication; "new" counts accounts created in the window.
- *Active people*: people who sent at least one usage report in the window (so only people on a build with reporting). "Today" is since midnight on your computer.
- *Posts, last 7 days*: from the posts themselves, compared with the 7 days before. Green up arrow means growth, red down arrow a drop. This is the best single health number.
- *Parties*: all parties not deleted. *Active* means a post in the last 3 days, *stalled* none for over 10.
- *Sessions*: one per app open. The average time is inflated by tabs left open.
- *Problems*: distinct kinds of error, with how many people were hit.

**Posts per day / People posting per day.** Bars for each day (30 days by default). Hover a bar for its value. Posts per day shows activity; people posting per day shows breadth. A few people posting a lot looks tall in the first chart and short in the second.

**Weekly posts and posters.** One row per week (newest first). Healthy: posters stay close to the number of members. A falling posters column with steady posts means one or two people are carrying the group.

**Sign-up funnel.** Signed up → made a party / joined a party → posted. A big drop before "Posted" means people get in but never complete a first task; look at the screens and buttons panels for where they stop. This fills in only from usage reports.

**Parties table.** Health pill, members, how many posted in the last 7 days ("12 of 13", under "Posted this week"), posts in 7 days, all posts, and when the last one was. Quiet parties are the ones to nudge.

**People table.** Posts in the last 30 days, all-time posts, last post, last sign-in ("never" means the account has no login record, as with demo teammates).

**How far people get.** The next panels come from the usage reports and appear once there are some. They show the ten steps from opening the app to inviting someone and how many people reached each, where each person stopped, how many screens and buttons a visit has, how many people come back the next day and within a week, the time from joining to the first post, the first and last screen of a visit, common paths, the time and scrolling per screen, the share of people who used each button, and the hours and days people are around. A big drop between two steps is where to look first; `npm run admin -- journey <name>` then shows one person's visits.

**Screens and Buttons.** Counts of which screens opened and which buttons were pressed. Look for features nobody touches and for screens with many opens but no button presses after them.

**Devices and App versions.** Whether people are on phones, installed home-screen app versus browser, and who is still on an old build after a deploy.

**Problems.** Each error kind with where it was caught, the message, how often, how many people, and when last. Then use `npm run admin -- errors` for the stack.

**Speed and AI.** Median time to the first party screen, how fast Firebase loads, and how many AI task or penalty suggestions worked or fell back.

Rules of thumb: judge growth by *Posts, last 7 days* and the weekly posters, judge health by the parties table, and judge bugs by the Problems panel. Demo parties are included and marked "(demo)", so real numbers will look small until friends join.
