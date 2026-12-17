# Demo team

A new person can look around Receipts before inviting anyone. "Try a demo team" makes a party with 11 sample teammates and five weeks of posts, photos, likes, comments, penalty votes and a past season, so that every screen has something on it. The party's creator can also add the same sample data to an existing party, and can let the sample teammates keep posting.

The code is in `podium-or-penalty.html`, section "demo team". This is part of the app itself. It is separate from the live stage demo started with `npm run demo`, which is described in [demo/README.md](../../demo/README.md).

## How it works

There are three ways in:

| Button | Where | Action | Party | You are |
|---|---|---|---|---|
| Try a demo team | "Let's get started" screen of the hosted site and the iPhone app | `start-demo`, `startDemoTeam()` | A new party with a random code, owned by you | Yourself, as captain |
| Fill with demo activity | Settings, for the creator of a party that has no demo data | `confirm-fill-demo`, `loadDemo({ into: true })` | The party that is open | Yourself, as captain |
| Try the demo team | Login screen of the claude.ai and browser-only versions | `load-demo`, `loadDemo()` | One fixed party, code `WESUF` | Logged in as the sample captain |

"Captain" is only a part in the sample team. The app has no such role, and it gives no rights. If the fixed party already exists, the third button opens it instead of making it again.

```mermaid
sequenceDiagram
  participant P as New person
  participant S as startDemoTeam()
  participant F as finishCreate()
  participant L as loadDemo()
  participant D as Database
  P->>S: taps Try a demo team
  S->>F: party name, your name or Captain
  F->>D: new party and your member entry
  S->>S: wait up to 12 s for the party to open, skip the tutorial
  S->>L: fill it
  L->>D: party with demo: true, then 11 members
  L->>L: plan the posts, record three clips
  L->>D: posts, 6 at a time
  L->>D: reactions and comments, 8 at a time
  L->>D: penalty votes, past season
  L-->>S: done
  S->>P: Home
```

A progress sheet (`S.modal.type` `demo-load`) is up while this runs. Its text comes from `S.demoBusy`, and it says the work takes about a minute. While it is up, `render()` returns early, because each write makes the party's listeners fire.

### What is made

| Data | Amount | Source |
|---|---|---|
| Teammates | 11, plus you | `DEMO_ROSTER`: name, bio, avatar and `level`, a number from 0 to 1 for how active someone is |
| Tasks | 10, only if the party has none | `DEMO_TASKS` |
| Posts | About 185 over 35 days, about 25 of them in your name | Planned per person and day from `level`. The four most active people post almost every day in the last ten days |
| Photos | One per post | `demoPhoto()`: a 360-pixel canvas with a gradient and an emoji |
| Clips | Up to three, 2.4 seconds each | `makeDemoClip()`: two on posts, one as the penalty video |
| Reactions and comments | About 540 and 160 | Random members of the sample team, you included, `DEMO_COMMENTS` |
| Penalty votes | Last week: finished, with video. This week: open, waiting for you. Three older results | `DEMO_PUNISHMENTS` |
| Season | One, "Spring Season" | Standings and champion from `level` and a random part, the other awards fixed |

The random numbers come from `mulberry32(20261015)`, a generator with a fixed seed, so the plan is nearly the same each time. It varies a little with the time of day. The party's start date is set to 38 days ago so that the history fits.

If the party has its own tasks, the posts use those. `demoKind()` guesses a picture and captions from the task's name.

## How it is put together

| Function | Responsibility |
|---|---|
| `startDemoTeam()` | Makes the party, waits for it to open, fills it, opens Home, records `demo_started`, `demo_ready` or `demo_failed` |
| `loadDemo(opts)` | Writes all sample data. Shows progress through its inner `step()`. Ends its own errors with a message |
| `demoPhoto(kind, rnd)`, `makeDemoClip()` | Make pictures and clips in the browser |
| `demoPost()`, `demoReact()`, `demoComment()` | One new action by a random teammate |
| `demoBurst()` | "Add more activity" |
| `demoLiveStart()`, `demoLiveStop()` | The "Live activity" switch |

State: `S.demoBusy` (progress text, `"burst"` or empty; also blocks a second run) and `S.demoLive` (the switch). Neither is stored.

### The activity engine

Settings shows "Demo tools" to the creator of a demo party.

- **Add more activity** (`demoBurst`) writes 18 posts spread over the last seven and a half hours, then tries 60 reactions and 30 comments. A teammate reacts at most once to a post, so some tries do nothing.
- **Live activity** (`demoLiveStart`) acts every 2.2 seconds: a reaction (50%), a comment (28%) or a post (22%). It skips its turn while the page is hidden, and stops when you log out or the open party is not a demo. It is off after a reload.

`demoWeightedMember()` picks who posts, with more active people more likely. Reactions and comments choose a recent post; if you posted in the last days, 60% of them go to one of your posts, which keeps the bell in the top bar busy.

### How the data is marked

| Mark | Meaning |
|---|---|
| `demo: true` on the party | Demo tools are shown; the database rules allow backdated and invented entries; the first-use statistics mark what happens in it as demo; the admin dashboard adds "(demo)" to its name but still counts its posts in the totals |
| `demoSeeded: true` on the party | Already filled; prevents a second run |
| Member id `demo_` plus a short name | A sample teammate. Has no login. Hidden by default in the admin report |
| Post ids starting with `d` (filled) or `b` (later activity) | Made by this code. There is no mark on the post itself |
| `rcpt:accounts` on the device | The sample teammates are listed as accounts, so you can log in as any of them in the versions without a server login |

The database rules in `firestore.rules` depend on these marks (see [data-and-security.md](data-and-security.md)). `ownsDemoId()` lets a party's creator write members and posts for ids of the form `demo_` plus 2 to 12 letters. `ownerOfDemoParty()` lets the creator of a party with `demo: true` backdate their own posts and write whole reaction, comment and vote documents. That is why `loadDemo()` saves the party with `demo: true` before anything else.

### How it is removed

Only by deleting the party. `deleteParty()` removes every document in it, and `cleanupAccountsFor()` removes the sample accounts from the device. The "Fill with demo activity" sheet says so before it starts.

## Rules and edge cases

- Filling stops with a message if the party already has demo data or more than 3,800 records. The claude.ai version allows 5,000 records in a party.
- Existing penalty votes and an existing first season are not replaced. Your profile, bio and real posts stay as they are.
- A browser that cannot record video gets photos only.
- The penalty of last week is always given to one fixed teammate and this week's to another, whoever is last on the board.
- A clip is dropped if it is larger than `MEDIA_BUDGET`.

## Why it is this way

- The sample data goes through the same backend calls as real use (comment above `DEMO_CODE`).
- The one-tap demo was added on 2026-11-20 for people who have not invited anyone yet, and "so a reviewer opening it for the first time has something to look at".
- Drawing is paused during the fill because redrawing on every write "is what makes it slow" (comment in `render()`).
- Filling an open party instead of making a separate one came on 2026-10-15, with the warning and the `demoSeeded` flag as guards.

## Where it differs from what is intended

Found by reading the code; not reproduced in a running app for this document.

- **A failed fill is reported as a success and cannot be repeated.** `loadDemo()` shows a message but does not pass the error on, so `startDemoTeam()` still records `demo_ready`. The flags are saved first, so a half-filled party no longer offers the fill button. Closing the app during the fill has the same result.
- **The fill sheet is not locked while it works.** It is meant to show "Working…" and refuse to close, but `render()` returns early and that state is never drawn. If you close the sheet, the fill goes on, the app redraws for every write, and the sheet you have open when it ends is closed.
- **About 25 posts are written in your own name**, which changes your points and streak. So are about 55 reactions, a dozen comments and your ballots in the finished votes. The warning does not mention it.
- **The demo flag loosens the rules for real people too.** A creator can set `demo: true` on any party and can then change the votes, reactions and comments of its real members.
- **Sample teammates never vote or nominate after the fill.** The open vote needs "Close early", and a new vote cannot reach the voting stage, because half the party has to nominate (see [penalties.md](penalties.md)).
- **Live activity has no limit.** Left on, it makes about 360 posts an hour.
- **Later activity ignores the party's own tasks.** `demoPost()` always uses `DEMO_TASKS`.
- **Simultaneous reactions and comments can be lost.** `demoReact()` and `demoComment()` save the whole document from the copy on this device, while real taps change only their own entry.
- **Last week's real penalty post loses its reactions and comments** if the party had one before the fill: the vote is kept, but its reactions and comments are overwritten.
- **Every sample post holds its full picture**, the older way of storing posts, so opening a demo party downloads all of them.
- **The demo ages.** Without live activity there are no posts in the weeks after the fill.

## Tests

| File | Covers |
|---|---|
| `tests/e2e.test.mjs` | Filling a party under the real rules, one post, reaction and comment by teammates, deleting the party, and "Try a demo team" from the first tap to Home |
| `tests/rules.test.mjs` | What the creator of a demo party may write, and what stays forbidden in an ordinary party |
| `tests/ftue.test.mjs` | The statistics events of the demo |
| `tests/logic.test.mjs` | The wording of the sample texts |

Run them with `npm run test:e2e`, `npm run test:rules`, `npm run test:ftue` and `npm run test:logic`. Not covered: a fill that fails or is interrupted, the timing of live activity, "Add more activity" as a whole, the fixed `WESUF` party, and how the pictures look (the tests use a stand-in canvas).

## Changing it

- Keep member keys to 2 to 12 lower-case letters. `firestore.rules` refuses any other id.
- Save `demo: true` first. The rules refuse the rest otherwise.
- Every task in `DEMO_TASKS` needs a `k` that exists in `DEMO_CAPTIONS` and in the table inside `demoPhoto()`.
- A new field on a post, member or vote must also be allowed by the rules, or the fill stops halfway.
- Posts use `weekKey` and `ts` together. Compute both from the same time.
- The texts are checked for plain wording in `tests/logic.test.mjs`. They follow the writing rules of the app.
