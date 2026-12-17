# Closing the week

**Status: not built.** Today a week ends when each phone starts asking for a new week key: nothing is saved, last place is whoever was last when someone opened the vote, and a finished week has no button to start its vote.

Everything below "The problem" is a proposal. Choices that belong to the owner are under [Open questions](#open-questions), each with a recommendation. How it works now is in [penalties](../design/penalties.md) and [scoring and standings](../design/scoring-and-standings.md).

## The problem

The tutorial says "At the end of the week, whoever is last does a penalty the group picked." The app can't do that.

| What people run into | Evidence in `podium-or-penalty.html` |
|---|---|
| Last place is fixed too early. One post on Monday is enough to open the vote, and the person who is last at that moment owes the penalty even if they finish the week higher. | `openVote()` copies the result of `lowScorer(period)` into `targetId` and `score`. Nothing reads it again. `startVoting()` only turns nominations into a ballot and keeps the person |
| After Monday 00:00 nobody can open a vote for the finished week. | `viewStakes()` draws `voteBox()` for the open vote or `THIS_WEEK`. The button "Start the penalty vote" exists only there |
| A vote that is still open on Monday disappears from the Penalty tab and from Home. Standings still mentions it, but its button leads to the new week. | `activeVote()` looks at `THIS_WEEK` and `"overall"` only. `stakesBanner()` |
| Home says "Week 51 is final", but voiding or deleting an old post still changes the standings, the weeks won and badges. | `nudgeNotice()`. `ranked()` works everything out from `S.log` on every draw |
| Members in different time zones change week at different moments. | `isoWeekKey()` and `weekEndsAt()` use the clock of the phone |

The limit is in the screens. `openVote("2026-W51")` saves a correct vote when it is called in week 52, and `firestore.rules` accept any week. This was checked in a one-off run of the app's script, with the clock moved from week 51 to week 52.

## What it should do

1. **The week belongs to the party**, which has one time zone, the one of the creator's phone. The week runs from Monday 00:00 to Sunday 24:00 in that zone. The countdown on Home ends at that moment on every phone.
2. **Until Monday 12:00 the result is open.** Posts made before midnight on a phone without a connection can still arrive, and the creator can void a post that looks fake.
3. **At Monday 12:00 the week is closed.** Points, ranks and last place are saved. Later posts, voids and deletions don't change them.
4. **The vote opens by itself** for the saved last place, in the nominating phase. From there it works as today.
5. **It stays on the Penalty tab** until it is decided. If it isn't decided when the next week closes, the ballots that are in decide. Without any ballot there is no penalty.
6. **The running week has no vote.** The tab shows who is last right now and when the vote opens.

## Screens and states

Only existing components and tokens from [DESIGN.md](../DESIGN.md) are used: `.ticket`, `.hotseat`, `.attn`, `.hint`, `.tag`. The red border of a card still means that the person looking has to act. Times follow the format of the phone. If the phone is in another zone, the local time is added: "Monday at 12:00 (21:00 your time)".

**Penalty tab.** The first card is the newest closed week ("Penalty for week 51"). The second is the running week ("This week"), and it is the only one until a week has been closed.

| State of the closed week | Tag | Content |
|---|---|---|
| Nominating, voting, runoff | as today | As today, with "finished week 51 last · 10 pts" under the name in place of "vote opened by {name}". Below the buttons: "The vote ends on Monday, December 28 at 12:00." In the last 24 hours this line uses `--warn` and says "The vote ends in {time}." |
| The same, with a tie | as today | "tied for last with {names}, picked at random · {n} pts", or "Picked at random" and "everyone was tied at {n} pts" |
| Decided | "Decided" | As today. The card stays until the next week closes |
| Vote cancelled | "Not started" | The name and "Start the penalty vote" (existing label) |
| Ended without a ballot | "No penalty" | "Nobody voted before week 52 closed." No card at all if nobody had points |

The card of the running week has the tag "Running" and no button: "Last right now", the name, "{n} pts", and "The vote opens when the week is final, Monday at 12:00." If everyone is tied it says "Everyone is tied at {n} pts" instead of naming someone. Without points, or with one member, it keeps today's texts. From Monday 00:00 to 12:00 this card shows the week that has just ended, with the tag "Ended": "Last so far", the name, "{n} pts", and "Week 51 is final today at 12:00. The penalty vote opens then." The card above it stays until then, so a vote that is still open can be finished.

A row under "Past results" opens that week's card in a sheet, without "Re-open" and "Clear". Results of earlier weeks, which can't be opened now, are then readable again.

**Standings.** Below the title, for a finished week: "Final on Monday at 12:00." while it is open, and "Final since Monday, December 21, 12:00." once it is closed. If the time has passed and nothing is saved yet: "Waiting for a phone with a connection to save the result." Weeks from before this feature show nothing.

The notice above the list keeps its texts for this week and for a vote. Three things change: the button for a running week says "Details", a finished week without a vote says "{name} was last in week 51 · {n} pts" without a button, and "Details" of a decided penalty opens that week's card.

**Home.** "Week 51 is final. Share the results with the group?" appears from the closing on, for three days. Before it, only the creator sees a new row, after "Your penalty": "**Week 51 is final at 12:00.** Void anything that looks fake before then." with "Check", which opens Standings, Posts. It can be dismissed.

**Party & tasks.** A line "Party time: Los Angeles. Weeks are final on Monday at 12:00." If the creator's phone is in another zone, the creator also sees "Use this phone's time zone". The change counts from the next week. Voiding a post of a closed week says "Post voided. The result of week 51 stays".

## How it would be built

### Stored data

| Path | Field | Type | Meaning |
|---|---|---|---|
| `parties/{code}` | `tz` | text, 64 | Time zone name, such as `America/Los_Angeles` |
| | `closeFrom` | week key | The first week that gets closed. Earlier weeks are worked out live, as today |
| `parties/{code}/weeks/{weekKey}` | `endsAt`, `closedAt`, `tz` | ms, ms, text | Monday 00:00 party time; when the result was saved; the zone used |
| | `by` | text, 64 | Id of the person whose phone closed it. `server` in the second version |
| | `rows` | list, up to 200 | `{ id, pts, count, rank }` per member, in order |
| | `last` | map or null | `{ id, pts, drawn, all, tiedWith: [ids] }` |

Names aren't stored in `weeks`, so deleting an account leaves no name there. A person who is no longer a member is shown with the name in `former` (see [member management](member-management.md)), or as "Former member". The vote needs no new field: an automatic vote has an empty `openedBy`, and a vote without a result is `phase: "final"` with `winner: null`.

### First version: without a server

| Function | Change |
|---|---|
| `partyWall(ms)` (new) | The party's wall clock as a `Date`, made with `Intl.DateTimeFormat` and `tz`. It is handed to `isoWeekKey()`, which itself must not change, because stored weeks depend on it |
| `checkWeekRollover()`, `weekEndsAt()`, `commitEntry()`, `prevWeekKey()` | Use party time. `commitEntry()` calls `checkWeekRollover()` first, so a post right after midnight gets the new week |
| `weekState(key)` (new) | `running`, `ended`, `closed`, `waiting` (time has passed, nothing saved) or `old` |
| `watchWeeks`, `cleanWeeks`, `S.weeks` (new) | Listen to the collection and check what arrives, as for seasons. Both backends need them |
| `scoreFor()`, `ranked()`, `lowScorer()` | For a closed week they return the saved figures. Weeks won, best week, Compare, the results picture and badges follow, because they read these functions |
| `closeWeek({ key, posts, flags, ownerId, members })`, `closeDueWeeks()` (new) | The first is a pure function that returns `rows` and `last`, with the same tie rule and `hashStr()` as `lowScorer()`. The second closes what is due, see below |
| `activeVote()`, `viewStakes()`, `voteBox()`, `stakesBanner()` | Look at the newest finished week too. A vote that exists for the running week is still drawn, because the demo data contains one (`scripts/demo/seed.mjs`, `loadDemo()`) |
| `openVote(period)` | Takes the person from `weeks/{period}`, or from `lowScorer()` where no week is saved. Refuses if a vote exists; now it replaces it |
| `convicted` badge, `timesPenalized()`, `buildSeasonSnapshot()`, `punishSection()` | Count a decided vote only if it has a `winner` |
| `deleteParty()` in both backends | Also removes `weeks` |

`closeDueWeeks()` runs when a party has loaded, every 30 seconds with the week check, and on return to the app:

1. Take the weeks from `closeFrom` on whose Monday 12:00 has passed, that have a post and aren't in `S.weeks`. Stop if the phone is offline.
2. Wait a random time of up to ten seconds and look again, so that phones that are open at 12:00 don't all do the work.
3. Read that week's posts, the voids and the members from the server, not from the cache.
4. Run `closeWeek()`. Save `weeks/{key}` and, for the newest due week, the new vote in one step (`setAll`). Because the rules only allow creating `weeks/{key}`, a second phone's write is refused as a whole, vote included.
5. End the previous week's vote if it is still open: with ballots by `finalizeVote()` without a runoff and with an empty `decidedBy`, otherwise with `winner: null`.
6. If the save is refused, show nothing. Another phone was first. Several missed weeks are saved from the oldest to the newest.

### Rules

`validParty` allows `tz` and `closeFrom`. Only the creator can change them, because other members may change nothing but the two lists. A post must lie in the week it names; that rule is drafted in [scores checked by the server](server-checked-scores.md). The week arithmetic below was checked in JavaScript for five weeks, among them `2020-W53`. The rule itself is a draft that hasn't run in the emulator:

```
// Monday 00:00 UTC of a week such as 2026-W51. Week 1 is the week that contains January 4
function mondayOf(key) {
  let jan4 = timestamp.date(int(key[0:4]), 1, 4);
  return jan4 + duration.value((int(key[6:8]) - 1) * 7 - (jan4.dayOfWeek() - 1), 'd');
}
match /weeks/{key} { // read: members. update: never. delete: the creator, so that the party can be deleted
  allow create: if isMember(code) && key.matches('[0-9]{4}-W[0-9]{2}') && validWeek(request.resource.data)
    && request.resource.data.by == request.auth.uid
    && request.time >= mondayOf(key) + duration.value(7 * 24 - 2, 'h'); // Monday 12:00 in the earliest time zone
}
```

### Second version: with a scheduled function

The first version closes a week when somebody opens the app. A function closes it on time.

- `functions/index.mjs` holds `closeWeeks`, a Cloud Function that Cloud Scheduler starts every 15 minutes, because some time zones are 30 or 45 minutes off the hour. `functions/week.mjs` holds the pure `closeWeek()`.
- The party gets `nextCloseAt` (number, ms), set together with `tz`. The function reads only parties where it has passed, closes the week in a transaction with `create`, and sets the next time. It works the time out from `tz` again and corrects a wrong value.
- `weeks` can then be created by nobody in the app. `closeDueWeeks()` is removed; open tabs with the old version are refused, which they ignore.
- **Products and plan:** Cloud Functions and Cloud Scheduler. Both need the pay-as-you-go plan (Blaze), and the project is on the free plan (Spark). The functions get their own configuration file and command, like `firebase.ai.json` and `npm run deploy:ai`, so that `npm run deploy` still works on the free plan.

**Existing data.** The creator's phone adds `tz` and `closeFrom` (the running week) the next time it opens the party. `finishCreate()` sets them for new parties. Until then a party behaves as after step 1 below. Old weeks aren't closed afterwards, and old votes stay as they are. The rules go online before or together with the app.

## Edge cases and abuse

- **A late post.** Firestore accepts posts up to three days old. One that arrives after the closing stays in the feed and in the all-time points, and doesn't count for the closed week.
- **A wrong clock.** A phone that runs ahead can't close a week before Sunday 22:00 UTC, because the rule uses the server's time. For a party in Los Angeles that still leaves 22 hours in which a wrong clock could close it early. Only the second version removes this.
- **False results.** A modified app could save wrong standings, once, and `by` names the account. Today such an app can already write any vote result. The second version removes this too.
- **A [group vote on a post](group-vote-on-a-post.md)**, if it is built, lasts 48 hours and could end after the closing. For a post of the finished week it should end at the closing.
- **Daylight saving.** The closing is a wall-clock time, so a week can be an hour longer or shorter. `prevWeekKey()` must step by calendar days.
- **Cancelling.** Any member, also the person in last place, can still cancel a vote or clear a result. This should be limited to the creator at the same time (see [penalties](../design/penalties.md#where-it-differs-from-what-is-intended)).
- **claude.ai and single-file versions** have no rules and no joint write. There the phone reads first and then writes, so two phones can both close a week. Both work out the same result.

## Privacy and cost

- `weeks` holds ids, points and ranks, readable by the party. `assets/privacy.html` gets one sentence: "The final standings of each week are kept until the party is deleted."
- First version: no new product. Per party and week one phone reads that week's posts, the voids and the members again and makes two writes. Every phone reads one new document. The free plan includes 50,000 reads and 20,000 writes a day ([SETUP.md](../SETUP.md)).
- Second version: 96 runs a day. To look up before deciding: the current free amounts and prices of Cloud Functions and Cloud Scheduler, and how to set a budget alert. An alert doesn't stop spending.

## How to measure it

- **Before the change**, from stored data: weeks with a last place, and how many of them have a vote with a `winner`. `loadParties()` in `scripts/admin-lib.mjs` has to read `punishments` (later `weeks`) for that, without the pictures.
- **After it**, in `npm run admin -- dashboard`: the same share, the time from `closedAt` to `decidedAt`, ballots per member, and results with proof.
- **New usage report** `dx("week_close", { n, late, ms })`: weeks closed in this run, hours between 12:00 and the closing, duration. `late` shows how long weeks wait for a phone, which is the argument for or against the second version. It needs a case in `describe` (`scripts/behavior.mjs`).
- **First-visit statistics** need no new event. `penalty_action` with `open_vote` will become rare, because nobody has to open a vote.

## Tests to add

| File | Cases |
|---|---|
| `tests/logic.test.mjs` | Party time in a zone other than the phone's; both clock changes; week 53; each `weekState`; an open vote stays reachable after Monday; the texts above; a post one second after midnight; `closeWeek()` with ties, voids, late members and no points |
| `tests/rules.test.mjs` | Creating once, updating never, too early, by an outsider, with extra fields; a post whose week doesn't match its time |
| `tests/e2e.test.mjs` | Two phones close at once: one document, one vote. A void and a late post change nothing. An unfinished vote ends with and without ballots. Deleting the party removes `weeks` |
| Others | Broken `weeks` documents (`tests/safety.test.mjs`); closing on a plain document database (`tests/artifact.test.mjs`); for the second version, the app's and the function's `closeWeek()` give the same result for the same random parties |

## Steps

Each step can go online alone.

1. **Make last week's vote reachable.** `activeVote()`, `viewStakes()`, `voteBox()` and `stakesBanner()` include the previous week, and "Start the penalty vote" moves from the running week to the finished one. No new data and no new rules. This repairs the worst part.
2. **Party time**, and the rule that a post fits its week.
3. **Save the final standings** (`weeks`, `closeDueWeeks()`), with the texts on Standings and Home. Votes are still opened by hand, for the saved last place.
4. **Open the vote at the closing**, and end unfinished votes at the next one.
5. **Scheduled function**, together with [push notifications](push-notifications.md), which need the same plan.

## Open questions

| Question | Recommendation |
|---|---|
| Final at midnight or at noon? | Noon. The creator can check Sunday night's posts, and posts from phones without a connection arrive |
| Can a closed week be corrected? | Not in the app. Twelve hours are meant for that |
| Can someone who joined during the week be last? | No. They are listed, and can be last from the next Monday on. Today joining again writes a new `joinedAt`. The first date has to be kept, or rejoining would be a way out |
| What about people who left? | Make leaving real first ([member management](member-management.md), step 2). Today it only hides the party, so they would be last every week |
| Should an unfinished vote end by itself? | Yes, as in point 5 of "What it should do". Otherwise one ignored vote blocks the next |
| Can people nominate before the week ends? | No. Ideas can go into the penalty list at any time |
| Pay-as-you-go plan now? | Not for the closing alone. Decide it together with notifications, after looking at `late` |

## Alternatives considered

- **Only step 1.** Much less work, and the finished week gets its vote. Voids and deletions would still change the result, and phones in different zones could name a different person.
- **Only the creator's phone closes the week.** One trusted writer, but the party waits whenever the creator is away.
- **A scheduler outside Firebase**, such as GitHub Actions or a Cloudflare Worker like the one prepared in `server/ftue`. It avoids the paid plan. It needs a key with full access to the database stored at a third party, and its free limits would have to be looked up.
