# Scores checked by the server

**Status: not built.** Today the phone of the person who posts decides the points, the week and whether a task limit is reached; the database checks only that the points are between 0 and 100 and that the week looks like a week. Every phone loads all posts of the party and works out the standings itself.

Everything below is a proposal, except where it says "today". How scores work now is in [scoring and standings](../design/scoring-and-standings.md), the rules in [data and security](../design/data-and-security.md).

Words used here: the **rules** are `firestore.rules`, which Firestore applies to every read and write. A **function** is a small program in Cloud Functions, Firebase's server product, that runs when a document changes. **Totals** are points and post counts per person and day, saved as documents.

## The problem

| What happens | Evidence |
|---|---|
| A modified copy of the app can post 100 points as often as it likes, also into a week that is over. Past winners change. | `validEntry()` checks `points` from 0 to 100 and only the form of `weekKey` |
| Task limits can be passed without any intent: two phones of the same person, both offline, each allow the last post. | `freqCapReached()` looks at the posts in `S.log` on that phone. The rules don't know limits |
| A post made in the first seconds of Monday can count for the old week. | `commitEntry()` uses `THIS_WEEK`, which is renewed every 30 seconds |
| Two people can see different streaks for the same person. | `dayKey()` uses the time zone of whoever is looking |
| Opening a party gets slower and costs more with every post ever made. | `watchLog()` has no limit, and each post carries a small picture of up to 30,000 characters. Scores, streaks, badges and weeks won all read `S.log` |

An example of the last point, calculated and not measured: six people with two posts a day make 4,380 posts a year. The free plan allows 50,000 reads a day for the whole project, so about 11 openings without a usable local copy use up a day.

What no server can check: whether a photo is honest, and whether a task is worth its points. Any member may add a task worth 50 points and post it. That stays a matter for the group: the creator's void, or a [group vote on a post](group-vote-on-a-post.md).

## Who can check what

| Question | Today | Possible in the rules, free | Needs a function |
|---|---|---|---|
| Is the poster who they say they are, and is the time plausible? | rules | | |
| Does the week, or the day, fit the time of the post? | nobody | yes, a calculation on `ts` | |
| Are the points at most 50, the most a task can have? | no, 100 | yes | |
| Do the points match the task? | nobody | In part. Rules can't search the task list for an id. They can test whether an exact copy of a task is in it, so each post would have to carry that copy. A post written offline would be refused if the task changed meanwhile | yes, afterwards and without refusing |
| Is the limit reached? | the app | No. Rules can't count documents | yes |
| Points of a week, all time, streaks | every phone | no | yes |

## What it should do

1. Posting works as it does today, also offline. The post and the new rank show at once. Nothing waits for a server.
2. A post over its task's limit stays in the feed, is marked "Over the limit" and doesn't count. The creator can let it count after all.
3. A party opens with the posts of this week and last week. "Show more posts" fetches older ones.
4. Standings of old weeks, all-time points, streaks, badges and weeks won look as they do today. They come from the totals.
5. A streak is counted in the days saved with the posts, so everyone sees the same number.

## Screens and states

Components and rules are those of [DESIGN.md](../DESIGN.md). There is no new screen.

| Where | State | What is shown |
|---|---|---|
| A post (`feedPost()`) | Marked by the server | After the time, where "Void" stands today: "Over the limit", or "More points than the task". The title is struck through as for a void |
| Standings, Posts | The same, for the creator | Button "Count it anyway" in the place of "Remove void". Then "Post counts now" |
| | The same, for others | "doesn't count: posted more often than the limit allows" |
| Home and Standings, Posts | Fetching older posts | "Show more posts" reads "Loading…" and is disabled |
| | That fails | Message "Couldn't load older posts. Try again." The button returns |
| | Offline | Message "Older posts need a connection." |
| | Nothing older | No button, as today |
| Standings, Posts, filter "Mine" or "Voided" | | The same button. It searches all posts of that kind, not only those on the phone |
| Profile, Posts | More than 30 pictures | "Show more posts" below the grid |
| All time, past weeks, badges, profile numbers | Totals not here yet | "–" in place of the number, never 0 |
| | Totals can't be read | The existing row "Can't load the latest updates." |

## How it would be built

### Rules that need no server

New optional field on a post: `day`, the date as text (`2026-12-17`), by the same clock as `weekKey`: the phone's, as today, or the party's if [closing the week](weekly-close.md) is built. The draft uses the helper `mondayOf()` from that plan. A week begins up to 14 hours before Monday 00:00 UTC and ends up to 12 hours after the next one, depending on the time zone.

```
function weekFits(d) {
  let start = mondayOf(d.weekKey).toMillis();                 // Monday 00:00 UTC of "2026-W51"
  return d.ts >= start - 14 * 3600000 && d.ts < start + (7 * 24 + 12) * 3600000;
}
```

`day` is checked the same way: the post's time lies between 14 hours before and 36 hours after 00:00 UTC of that date. The maximum for `points` becomes 50. Both calculations were tried in a one-off script for 2024 to 2040 and time zones from −12 to +14 hours: they accept what `isoWeekKey()` writes in every zone. They haven't run in the emulator. A key that no calendar has, such as `2026-W60`, would pass in the week it would stand for, so the app has to deal with it.

In the app: `commitEntry()` calls `checkWeekRollover()` first and takes week, day and time from one clock reading. `cleanEntry()` keeps `day`, and replaces a week that `isoWeekKey()` could not have written for `ts`. That also puts posts with a forged week, which may already be stored, back into their own week.

### Totals

| Path | Fields | Who writes |
|---|---|---|
| `parties/{code}/totals/{weekKey}` (new) | `v`: 1. `at`: time. `days`: `{ uid: { "2026-12-17": { p: points, n: posts, ph: posts with a picture, t: time of the last one, cats: { Study: [points, posts] } } } }` | The function. In the rules: read by members, written by nobody, deleted by the creator (for deleting a party) |
| `parties/{code}/flags/{postId}` | Today `{ voters: { <creator>: ms } }`. The server writes `{ voters: { server: ms }, why: "limit" or "points" }` | The creator, as today, and the function |

One document per week stays small: 20 people who post in two categories every day come to about 14,000 characters, against Firestore's limit of 1 MiB. [Phone notifications](push-notifications.md) needs the points of the running week on the server too. This document can serve both, so only one of the two should be built.

| Function (new folder `functions/`) | Runs when | What it does |
|---|---|---|
| `checkPost` | a post is created | Looks for the task in `customTasks`. Marks the post if it has more points than the task, or if the same person already has as many earlier posts for it as the limit allows (by `ts`, then id; voided ones don't count). A task that is no longer in the list has nothing to compare with, so the post counts |
| `tallyDay` | a post is created or deleted, or a void changes | Reads that person's posts of that day again and writes the day's entry. It doesn't add or subtract, because an event can arrive twice or out of order. Reading and writing happen in one transaction. Stops if the party is gone or marked as deleted |

A function writes with administrator rights, so the rules don't apply to it. The counting itself is one plain function without Firebase, `tally()`. The app needs the same code for the weeks it holds and for claude.ai, and the app is a single file that can't import it. So there are two copies and a test that feeds both the same posts, as `tests/ftue.test.mjs` does for the event list.

### The app

| Today | Change |
|---|---|
| `watchLog()` loads everything | On the hosted site: posts since Monday of last week, live, and at least the newest 40. Older ones once, 20 at a time, through a new `getLog()`. Opening a profile asks for that person's posts, and the bell needs your own of the last 30 days |
| `S.log` is the whole history | It holds the loaded posts. A new `dayTotals()` answers for every week: from `S.log` for this week and last, from `S.totals` before that. This week therefore never waits for the function |
| `scoreFor()`, `ranked()`, `knownWeeks()`, `streakFor()`, `longestStreakInSeason()`, `categoryLeaders()`, `weekStatement()`, `questProgress()`, `heatGrid()`, `statsPanel()`, the checks in `ACHIEVEMENTS` | Read `dayTotals()`. This also ends the repeated walk through all posts on every redraw |
| `runningTotals()` (the week's total under a post) | For an old post: the week's total minus the person's later posts. Those are loaded, because pages go from new to old |
| `buildSeasonSnapshot()` counts by the exact time | Totals for the days in between, and the posts themselves for the first and last day of the season |
| `freqCapReached()` | Days and weeks are covered by the loaded posts. A cooldown can be as long as 999 days, so it asks for the last post of that task |
| `isVoid()` looks for the creator's id | Any entry counts as a void. [Member management](member-management.md) needs the same change |
| `startWatchers()`, `resetActiveParty()`, `deleteParty()` | `totals` |
| A week without a totals document, for example because the function failed | Load that week's posts and count them on the phone |

claude.ai and solo mode have no functions. They load everything and fill `dayTotals()` from `S.log`.

Queries by person and time need a composite index: a new `firestore.indexes.json`, named in `firebase.json`.

**Existing posts.** A command `npm run admin -- totals --rebuild` writes all totals from the posts. Old posts have no `day`, and the poster's time zone isn't stored. The command takes a time zone as an option (or the party's `tz`, if closing the week is built) and keeps the day inside the post's `weekKey`. Posts are never changed.

**Plan.** The rules work on the free Spark plan. Cloud Functions can only be deployed on the paid Blaze plan. The folder `functions/` gets its own configuration file and deploy command, like `firebase.ai.json` and `npm run deploy:ai`, because `npm run deploy` publishes everything named in `firebase.json` and would fail on the free plan.

## Edge cases and abuse

- **False times.** A modified app can still choose a time up to three days back, and spread posts over days with a limit. Narrowing this would refuse honest posts made offline.
- **Open tabs with the old version** send no `day`. The field is optional, and `ts` in UTC stands in for it. Their weeks pass the new check.
- **A wrong clock.** Week and day come from the same clock as `ts`, so they fit each other. The limits for `ts` stay as they are.
- **The creator lifts a mark.** `checkPost` runs only when a post is created, so the post isn't marked again.
- **An earlier post is deleted.** The later one stays marked. The creator can lift it.
- **A new 50-point task just for oneself.** Allowed, and visible in the task list with "added by". A post with an invented task id also counts, with at most 50 points. Both are cases for a void.
- **Deleting a party** deletes many posts, and each starts the function. Without the check for a deleted party it would write totals into a party that no longer exists.
- **People who left.** Totals keep their points by id, so past weeks stay right.
- **Closed weeks.** If [closing the week](weekly-close.md) is built, its saved result decides the standings of a closed week. The totals still supply days, categories, streaks and all-time points.
- **An older page goes out of date.** Posts loaded once don't change when someone deletes one. They are right again after a reload.

## Privacy and cost

- Totals contain nothing that members can't see today: ids, dates, points and category names. When an account is deleted its posts go, and `tallyDay` empties the entries. `assets/privacy.html` should say that a server program of this app reads posts to count them.
- Blaze needs a billing account with a payment method. A budget alert sends a message; it doesn't stop the costs.
- Reads for opening the party in the example above after a year: about 170 posts and 52 totals, against 4,380 posts. Members, votes, voids, reactions and comments come on top in both cases. Calculated, not measured.
- Each post causes two runs of a function, a handful of reads (the party, the day's posts, their voids, the totals) and one or two writes.
- To look up before deciding: the free monthly amounts and prices for functions and for storing their build, which region fits the database in `nam5`, and after how long without a connection Firestore charges for a whole query again in spite of the local copy.

## How to measure it

| Question | Where |
|---|---|
| Are honest posts refused? | Usage reports, `err` with source `save` and code `permission-denied`, by version (`npm run admin -- errors`). In the first-visit statistics, `post_failed` must not rise |
| Does a party open faster? | The report kind `perf` has `entered` only. Add `feed` (ms until the posts are there) and `posts` (number loaded), before step 4, to have something to compare with |
| Are the totals right? | `npm run admin -- totals` counts all posts again and lists every day that differs. It reads every post, so once a week is enough |
| How often is a limit passed? | The same command counts the marks by reason |
| How many reads are used? | The usage page of the Firebase console |

`server/ftue/catalog.mjs` needs no new event.

## Tests to add

- `tests/rules.test.mjs`: the last hour of a week and the first of the next in both extreme time zones, week 53 and the turn of the year, a finished week, 50 and 51 points, a wrong `day`, writing totals as a member and as the creator. Its sample post uses the fixed week `2026-W43` with today's time and has to take the current week.
- `tests/logic.test.mjs`: every figure from `dayTotals()` equals the figure from all posts, on the same data; streaks for two viewers in different time zones; a missing week.
- A new `tests/functions.test.mjs` with the Firestore and Functions emulators: events twice and in the wrong order, two posts at the same moment at the limit, a void and its removal, deleting a party.
- `tests/pictures.test.mjs`: paging, the states of the button, profiles. `tests/artifact.test.mjs`: everything without totals.

## Steps

1. **Rules without a server**: week, day, at most 50 points, and the repairs in `commitEntry()` and `cleanEntry()`. Free, and nobody can add points any more to a week that ended more than about three and a half days ago. The week check is also step 2 of [closing the week](weekly-close.md); whichever comes first brings it.
2. **One place for totals in the app**: `tally()` and `dayTotals()`, filled from all posts. Nothing changes on screen or in the database. Free.
3. **Blaze, `tallyDay` and the admin command.** The app doesn't read the totals yet. Compare them with the posts for two weeks.
4. **The app reads totals and loads posts in pages**, behind a setting `"totals": true` in `firebase-config.json`. Without it the app loads everything, as today.
5. **`checkPost`** and the marks.

The project can stop after any step. Steps 1 and 2 are useful on their own.

## Open questions

| Question for the owner | Recommendation |
|---|---|
| Is the paid plan worth it? | Not because of cheating among friends. Do steps 1 and 2 now. Take step 3 when a party passes about 1,000 posts (50 full openings then use up the free reads of a day), or when [phone notifications](push-notifications.md) need functions anyway |
| Refuse a post over the limit, or keep it and not count it? | Keep it. A refused post disappears from the phone after the person has seen it posted |
| Should a post for a task that isn't in the list count? | Yes. Tasks get removed, and any member can add one, so refusing would hit honest people more than others |
| Which time zone for the days of old posts? | The creator's, given once to the admin command |

## Alternatives considered

- **The creator's phone saves the totals of finished weeks**, as it does for a season. Free, and the creator is already trusted to void posts. It depends on the creator opening the app, and later voids need a correction. This is the best choice if the project stays on the free plan, and it goes well with [closing the week](weekly-close.md).
- **Every phone updates the totals with its post, and the rules compare both** (`getAfter`, as for usage reports). Free. But posting, deleting and voiding would all have to write two documents, an open tab with an old version would leave the totals wrong, and nothing would correct them.
- **Adding up on request with Firestore's `sum()` and `count()`.** It would give all-time points without loading the posts. It has no live updates, doesn't work offline and can't leave out voided posts. Whether the SDK version in use offers it is to be looked up.
- **Posting through a function instead of the database.** The strictest check, but posts made offline could no longer wait in Firestore's queue.
- **Limits checked in the rules with a counter per person.** It has the same weakness as totals written by phones.
