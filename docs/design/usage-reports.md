# Usage reports and first-visit statistics

Receipts measures itself in two separate ways. **Usage and error reports** tell the person who runs the site which screens and buttons signed-in people use and what breaks. **First-visit statistics** (called FTUE in the code, for first-time user experience) show how far a new person gets in their first five minutes, starting before sign-in, without saying who they are.

| | Usage and error reports | First-visit statistics |
|---|---|---|
| Question it answers | What do people use, and what goes wrong? | Where do new people get stuck or leave? |
| Tied to | The person's account id | A random number made on the device |
| Sent from | The first sign-in onwards, for as long as the app is used | The first opening, for five minutes on screen |
| Goes to | The `telemetry` collection in the project's Firestore | A small server (`server/ftue`), which forwards to PostHog, an analytics service |
| Read with | `npm run admin` | PostHog, `npm run ftue:report` or `npm run ftue:view` |
| Default | On for the hosted site. Off with `"diag": false` in `firebase-config.json` | Off until `firebase-config.json` has `ftue.url` |
| Code in `podium-or-penalty.html` | Section "diagnostics", names starting with `dx` or `DX` | Section "first-time experience (FTUE)", names starting with `ftue` or `FTUE` |

Both work only on the hosted site, which includes the iPhone app. This page explains how they are built. How to use them is in two guides: [ADMIN.md](../ADMIN.md) and [FTUE.md](../FTUE.md).

## How it works

### Usage and error reports

```mermaid
flowchart TB
  act["Taps, screens, results, errors"] --> dx["dx(): the queue DX.q"]
  dx --> flush["dxFlush(): one report at a time"]
  dx -.->|"page closed"| local["localStorage rcpt:dx"]
  local -.->|"next visit"| dx
  flush -->|"at most one a minute"| store["Firestore: telemetry and telemetry_state"]
  store --> admin["scripts/admin.mjs on the owner's computer"]
  admin --> page["admin-dashboard.html"]
```

1. The app calls `dx(kind, data)` when something happens. The event goes into a queue in memory.
2. `dxSchedule` starts one timer of at least 20 seconds. Errors and feedback are marked urgent and skip that wait.
3. `dxFlush` sends nothing until someone is signed in. It packs waiting events into one report of at most 20,000 characters and writes it with the sender's time marker, both or neither.
4. After a report, the next one waits 75 seconds. The server refuses a second report within a minute.
5. When the app is hidden, `dxVisibility` records a `hide` event, saves the queue to `localStorage` and tries to send it. What wasn't sent goes out on the next visit.

Events recorded before sign-in (the sign-in screen, a failed sign-in) wait too. They are sent under the account that signs in next on that device. Events of one account are never sent under another.

### First-visit statistics

```mermaid
sequenceDiagram
  participant A as App
  participant S as Statistics server
  participant P as PostHog
  A->>A: ftueInit() before boot()
  A->>A: ftue(name, props) saves the event in localStorage
  A->>S: POST /v1/ftue, up to 20 events
  S->>S: keeps only listed events and properties
  S-->>A: ok, and the ids to send again
  A->>A: removes what was taken
  S->>P: capture request
  Note over A: after five minutes on screen: ftue_ended, then nothing more
```

1. `ftueInit` runs while the script loads. It starts only on a device where the app has never saved anything; an invite code doesn't count. A reload within the five minutes continues the same visit.
2. `ftue(name, props)` records an event if it is in the table `FTUE_EVENTS` and its limit isn't reached.
3. `ftueFlush` sends batches of up to 20. A milestone goes out after 0.8 seconds, other events after 4 seconds. When the app is hidden it sends at once.
4. The server checks each event against `server/ftue/catalog.mjs` and throws the rest away.
5. The visit ends once, with the event `ftue_ended`. Its reason is `time` (five minutes on screen), `expired` (a day since the first opening), `returning` (the person signed in to an existing account), `logout` or `deleted`.

## How it is put together

### Reports: recording and sending

| Function | Responsibility |
|---|---|
| `dx` | Adds an event to the queue. Passes it to `ftueFromDx` first, also when reports are off |
| `dxFlush`, `dxSchedule` | Send one report; plan the next try |
| `dxSave`, `dxRestore` | Keep up to 200 unsent events in `localStorage`; take them over on the next start (at most seven days old) |
| `dxViewKey`, `dxTrackView`, `dxScroll` | Name the open screen without ids or names; record a change of screen with time spent and scroll depth |
| `dxCaptureError` | Records an error. The same error is recorded the first three times, then at the 4th, 8th, 16th |
| `dxDevice` | The facts in the `session` event |
| `dxVisibility` | Leaving and returning |
| `dxFlushThen` | Before signing out: sends what it can, waits at most 1.5 seconds, then goes on |

| Kind | Recorded when | Fields |
|---|---|---|
| `session` | once per page load, at sign-in | `ua`, `lang`, `net`, `pwa`, `theme`, `inv` (came by invite), `scr`, `vp`, `dpr`, `tz`, `ref` (referring site), `fb` (ms to load Firebase), `dev` (random id of the device) |
| `signup`, `login`, `auth_err`, `logout`, `account_deleted` | signing in and out | `how`, and the error code `c` |
| `view` | another screen opens | `v` screen, `f` previous screen, `ms` time spent there (at most an hour), `sc` percent scrolled, `i` count |
| `act` | a button is pressed (`data-act`) | `a` button, `v` screen, `n` count. At most 400 per page load |
| `hide` | the app is put away | `dur` seconds on screen, `v`, `views`, `acts`, `sc` |
| `party_new`, `party_join`, `post`, `ai`, `tour`, `invite_open`, `invite_send`, `share`, `refresh`, `avatar_photo`, `report`, `block`, `unblock`, `lock` | a result | numbers and short codes, such as `pts`, `media`, `via`, `ok`, `ms` |
| `perf` | the first party opens | `entered`: ms since the page started |
| `net` | the connection goes or returns | `on` |
| `err` | something breaks | `src` (`window`, `promise`, `csp`, `click`, `render`, `save`, `sync`, `load`, `boot`, `card`, `demo`), `m` message, `c` code, `s` first lines of the stack, `n` times so far, `v` |
| `feedback` | Settings, Send feedback | `text` (at most 600 characters), `from` |

State lives in the object `DX` (queue, page-load id `sid`, backoff) and in three `localStorage` keys: `rcpt:dx` (unsent events), `rcpt:dxnext` (earliest next report) and `rcpt:dev` (device id).

### Reports: storage

| Document | Fields |
|---|---|
| `telemetry/{random id}` | `uid`, `sid` (one page load), `v` (build id), `n` (number of events), `at` (server time), `exp` (90 days later), `data` (JSON text, at most 24,000 characters) |
| `telemetry_state/{uid}` | `last`: server time of the person's last report |

`data` holds `{ ct, e }`: the phone's clock when sending, and the events as `{ t, k, p, d }` (time, kind, party code, details). `firestore.rules` lets a person create a report about themselves and nothing more. The rule needs `telemetry_state` to change in the same write, which is how it enforces one report a minute.

### Reports: the admin tool

| File | Responsibility |
|---|---|
| `scripts/admin-lib.mjs` | `connect` opens the project with the owner's Firebase CLI login, or the emulators. `loadReports` and `parseReports` read reports and correct wrong clocks. `pruneExpired` deletes old ones. `analyze` and `errorGroups` count |
| `scripts/admin.mjs` | One function per command, and the text they print |
| `scripts/behavior.mjs` | `behavior`: depth of visits, paths, time per screen, the ten `STAGES` from opening the app to inviting someone, people who come back. `journey`: one person's visits as a timeline |
| `scripts/dashboard.mjs` | `engagement` counts from the posts themselves. `buildDashboard` returns the page that `admin.mjs` saves as `admin-dashboard.html`. Git ignores the file |

The `reports` command shows something else: what people flagged with the Report button (see [posts and media](posts-and-media.md)).

### Statistics: in the app

| Function | Responsibility |
|---|---|
| `ftueInit`, `ftueEnd`, `ftueArm` | Start, end, and end on time when nobody taps |
| `ftue` | Records one event within its limit |
| `ftueActive`, `ftueBank` | Time with the app on screen |
| `ftueFlush`, `ftueSchedule`, `ftueContext` | Sending, and the coarse device facts sent with each batch |
| `ftueView`, `ftueAct`, `ftueFromDx`, `ftueInput`, `ftueScroll`, `ftueError`, `ftueAuth` | Notice screens, buttons (`FTUE_ACTS`), results, the start of typing in a field, scrolling, errors and sign-in |
| `ftueSetting` | The switch "Share setup stats" in Settings |

`localStorage` key `rcpt:ftue` holds the whole state: the random device id `id`, `start`, `active` (ms on screen), counters `n`, milestones reached `got`, the queue `q`, and `done` with the reason `why`. It stays after the visit ends, so that the device isn't counted again.

### Statistics: the server

| File in `server/ftue` | Responsibility |
|---|---|
| `catalog.mjs` | The list of 86 events with their properties and limits, the milestones, the funnels and the allowed device facts |
| `core.mjs` | `createIngest`: checks, limits, duplicates, answers. `parseBatch`: cleaning and clock correction |
| `node.mjs` | Runs `core.mjs` under Node. Writes every event to `ftue-data/events-<day>.ndjson` and an outbox, and forwards the outbox to PostHog. Deletes both after 90 days (`FTUE_RETENTION_DAYS`) |
| `worker.mjs`, `wrangler.toml` | Runs `core.mjs` as a Cloudflare Worker. Keeps nothing |
| `posthog.mjs` | Sends to PostHog's Capture v1 address, retries, splits batches that are too big |
| `report.mjs` | Reads the log and prints funnels and where people stopped |
| `dashboard.mjs` | The page of `npm run ftue:view` |

## Rules and edge cases

- **Nothing here may disturb the app.** Every entry point is wrapped in `try`. A refused report shows no message.
- **Failures.** Reports wait 1, 2, 4, 8 and then 15 minutes. After eight failures `DX.off` stops recording until the next page load. Statistics wait 5 seconds, doubling to 5 minutes, and stop after eight failures until the connection returns or the page is reloaded.
- **Full queues.** At 400 waiting events, new ones are dropped, except errors and feedback. The statistics queue keeps the newest 200.
- **Wrong clocks.** Events from a phone more than two minutes off are moved onto the server's time, in both systems.
- **A report the statistics server will never accept** (400 or 413) is dropped. Other errors are tried again.
- **Server limits.** 90 requests a minute per address, 400 events per device, 50,000 a day, 48 KB and 40 events per request. They are held in memory, so a restart clears them.
- **Delivery.** The Node server answers "ok" once the event is on its disk. The Worker answers "ok" only when PostHog took it.
- **PostHog refuses the key or the quota is used up.** The Node server pauses for ten minutes and keeps the events.
- **The view page** answers only a browser on the same computer, without a proxy (`isOwnRequest`).
- **Demo teams.** Statistics mark events with `demo: true`. The report leaves them out of the funnels, the table of actions and the number of people who posted.
- **After the five minutes nothing is recorded.** A first post made later doesn't count as "activated".

## Privacy

- Screens, buttons and fields are recorded by a fixed short name. Captions, comments, names, task names and photos aren't. The one text that is sent is feedback.
- Reports are linked to the account, and the admin tool shows names and email addresses next to them. People can't read their own reports. Reports stay when an account is deleted. `npm run admin -- prune --uid <id> --yes` removes them.
- Statistics have no link to an account. The server drops any property that isn't in the catalog, so a modified app can't send text through it. The sender's address is used for the limits and isn't stored.
- Statistics don't start when the browser sends Global Privacy Control or Do Not Track (`ftueRefused`), or after the switch in Settings is turned off. The switch deletes what wasn't sent.
- `assets/privacy.html` describes both. `build.mjs` includes the statistics paragraphs only when `ftue.url` is set.

## Why it is this way

- **Two systems, because of who they concern.** Reports need an account to be useful for finding a person's problem. Statistics begin before there is an account and must not identify anyone (comment at the FTUE section).
- **Write-only reports.** Nobody who uses the app can read, change or delete a report, "not even their own" (commit `b6d97ee`).
- **One report a minute, checked by the rules,** so that a bug or a hostile client can't use up the free daily writes ([ADMIN.md](../ADMIN.md)).
- **The admin tool deletes old reports.** Firestore's automatic deletion needs the paid plan, which the project doesn't have (commit `d90f00f`).
- **A server between the app and PostHog.** Anyone can post to the address, because a first visit happens before sign-in. The fixed list is what protects the data (comment in `core.mjs`).
- **Two funnels for the first post,** because the photo and the task can be chosen in either order (comment in `catalog.mjs`).

## Where it differs from what is intended

- **The statistics aren't in use.** The real configuration has no `ftue.url`, and setting up the server and PostHog is still to be done ([FTUE.md](../FTUE.md)). The code was tested against a stand-in PostHog only.
- **A column number replaces the error code.** For errors caught on `window`, the column is stored in `c`, the field for the code. `errorGroups` then shows it as the code and groups by it.
- **`hide` repeats its counts.** `views` and `acts` count from the page load, not from the last return, so `journey` shows earlier taps again.
- **Demo teams count as real in the reports.** The dashboard's posts, parties and people include the sample posts of demo parties. Only the party's name is marked "(demo)".
- **The iPhone app can't be told from an installed web page.** `isStandalone` is true in both, and the report has no other field for it.
- **Most commands read the whole database.** `gather` loads every party, member and post, also for `tail` or `errors`. Each document counts as a read against the free daily allowance.
- **Flagged content can't be cleared from the tool.** `prune` covers usage reports only.
- **Error messages are stored as they are,** apart from embedded pictures. A message that quotes typed text would be sent with it. Statistics send only the error's code or class for that reason.
- **Feedback can be lost quietly.** "Thanks, we got it" appears before the note is sent. After eight refused reports the note isn't even queued.
- **`account_deleted` is recorded before the login is deleted.** If Firebase then asks for a fresh sign-in, the event is wrong.
- **No question is asked first.** With `ftue.url` set, statistics start before the person has seen the privacy page.

## Tests

| File | Covers | Run |
|---|---|---|
| `tests/diag.test.mjs` | What is recorded and left out, limits, the per-minute wait, refused sends, errors, feedback | `npm run test:diag` |
| `tests/admin.test.mjs` | Reading, counting, every command, deleting old reports | `npm run test:admin` |
| `tests/behavior.test.mjs` | Stages, paths, returning people, the timeline, the dashboard page | `node tests/behavior.test.mjs` |
| `tests/rules.test.mjs` | Who may write which report, and how often | `npm run test:rules` |
| `tests/ftue.test.mjs` | The whole first visit, opting out, the real Node server, a stand-in PostHog, the Worker run under Node, the report and view page | `npm run test:ftue` |
| `tests/build.test.mjs` | The address in the page's policy, the privacy page's two versions | `npm run test:build` |

Not covered: listeners on `window` (uncaught errors, losing the connection, closing the page), because the test stand-in ignores them; the real PostHog; a deployed Worker; the admin tool with a real login; several tabs open at once.

## Changing it

- **A new kind of report** needs a call to `dx`, a case in `describe` (`scripts/behavior.mjs`) if `journey` should read well, and a line in [ADMIN.md](../ADMIN.md) and `assets/privacy.html`.
- **A new statistics event** goes into `EVENTS` in `catalog.mjs` and `FTUE_EVENTS` in the app, with the same limit, and needs a trigger. Then paste the output of `npm run ftue:report -- --catalog` into [FTUE.md](../FTUE.md). The tests fail if one is missing.
- **Renaming a `data-act`** breaks the history of that button, and the names used in `FTUE_ACTS`, `DX_QUIET` and `STAGES`.
- **Changing a limit** may need both sides: `DX_MAX_CHARS` and `DX_GAP` belong to `firestore.rules`, `FTUE_BATCH` to `LIMITS` in `core.mjs`.
- **Never pass text a person typed** to `dx` or `ftue`.
- `connect` uses internal modules of `firebase-tools`. An update of that package can break the admin tool. The tests don't show it, because they use the emulator.

Related: [architecture](../ARCHITECTURE.md), [data and security](data-and-security.md), [build and tests](build-and-tests.md).
