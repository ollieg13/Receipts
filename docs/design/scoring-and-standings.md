# Scoring and standings

Members of a party (a group of friends who share one task list) earn points by posting finished tasks with a photo or video. This subsystem turns those posts into the weekly leaderboard, last place, streaks, badges, weekly challenges, seasons and the figures on a profile.

All of it runs in the app, in `podium-or-penalty.html`, in the sections headed `achievements`, `weekly challenges`, `scoring`, `seasons`, `Board` and `profiles, stats and the Profile tab`. There is no scoring on a server. Each phone holds every post of the party and works the results out again whenever the screen is drawn.

Related: [posts and media](posts-and-media.md), [penalties](penalties.md), [accounts and parties](accounts-and-parties.md), [architecture](../ARCHITECTURE.md), [all documents](../README.md).

## How it works

1. A member picks a task, adds proof and posts. `commitEntry` saves an entry with a copy of the task's points, its category, the time and the week it belongs to.
2. Every open phone receives the entry through `watchLog` and replaces `S.log`.
3. `render` empties the cached results and draws the screen. The screens call the functions below, which read `S.log`, `S.flags` (voided posts), `S.members`, `S.punishments` and `S.seasons`.
4. Only three things in this subsystem are saved besides the posts: voids, finished seasons and the badge someone shows as a title.

```mermaid
flowchart TB
  post["commitEntry saves a post"] --> log["S.log: every post of the party"]
  void["toggleVoid saves a void"] --> flags["S.flags: voided posts"]
  log --> entries["entriesFor: posts that count"]
  flags --> entries
  entries --> ranked["ranked: standings of a period"]
  ranked --> low["lowScorer: last place"]
  ranked --> won["weeks won, top three"]
  log --> moves["rankMoves: change in 24 hours"]
  log --> streak["streakFor: day streak"]
  entries --> quests["questProgress: weekly challenges"]
  won --> badges["earnedAchievements: badges"]
  streak --> badges
  quests --> badges
  low --> vote["openVote: penalty vote"]
  log --> season["buildSeasonSnapshot: season"]
  flags --> season
  season --> saved["endSeason saves the season"]
```

## How it is put together

### Functions

| Function | Result |
|---|---|
| `isoWeekKey(date)` | the week a local date falls in, such as `2026-W51` |
| `isVoid(entryId)` | true when the party's creator has voided the post |
| `entriesFor(member, period, category)` | a member's posts that count; `period` is a week key or `"overall"` |
| `scoreFor(member, period)` | the sum of those posts' points |
| `ranked(period)` | all members with points, number of posts, current streak and rank |
| `weekBoard(period)` | the same, cached until the next redraw |
| `lowScorer(period)` | who is in last place, or `null` |
| `rankMoves(period)` | places gained or lost in 24 hours, per member |
| `knownWeeks()`, `finishedWeeks()` | weeks with at least one post by anyone, newest first; the first includes the current week |
| `streakFor(member)`, `longestStreakInSeason(member, from, to)` | current and longest streak |
| `categoryLeaders(period)`, `headToHead(a, b)` | top scorer per category; two members compared |
| `runningTotals()` | each post's week total at the moment it was posted, shown under the post |
| `weekStatement(member, period)`, `weeklyTotals(member, limit)` | the weekly summary; the bars on a profile |
| `weeklyQuests(week)`, `questProgress(member, week)` | the three challenges of a week; a member's progress |
| `earnedAchievements(member)` | the badges a member has now |
| `seasonWindow()`, `buildSeasonSnapshot()`, `endSeason(name)` | the running season, its figures, archiving it |

Screens: `viewBoard` (Standings tab) with `leaderboardPanel`, `stakesBanner`, `matchupCard`, `categoryKings` and `playsPanel`; `viewProfile` and `statsPanel`; and the sub-pages of the Profile tab, chosen by `viewYou`.

### State on the device

| Field | Meaning |
|---|---|
| `THIS_WEEK` | key of the current week; updated by `checkWeekRollover` |
| `S.periodSel` | period shown on Standings: a week key or `"overall"` |
| `S.boardView`, `S.actFilter` | Leaderboard or Posts; filter of the Posts list |
| `S.rivalA`, `S.rivalB` | the two members in the Compare card |
| `S.youPage`, `S.profileId`, `S.profTab` | open sub-page, open profile, open profile tab |
| `_memo`, `_runCache` | cached results, emptied at the start of every `render` |
| `_questCache` | challenges per party and week, emptied when the party or the week changes |

### Stored data

Paths are below `parties/{code}`.

| Path | Fields used here |
|---|---|
| `customTasks` (field of the party) | list of `{id, name, points, cat, addedBy, source, freq}` |
| `log/{id}` | `memberId`, `taskId`, `taskName`, `points`, `category`, `weekKey`, `ts` (milliseconds) and the proof |
| `flags/{entryId}` | `voters`: one key, the creator's id, with the time of the void |
| `punishments/{week or overall}` | `phase`, `targetId`, `decidedAt`; read for badges, seasons and profiles |
| `seasons/s{number}` | `number`, `name`, `startedAt`, `endedAt`, `endedBy`, `standings`, `awards` |
| `members/{id}` | `equip.title`: id of the badge shown as a title |

## Rules and edge cases

### Tasks and points

- A task is worth a whole number from 1 to 50. The forms enforce this. Generated lists use 3 to 40.
- A post copies the points and category, so changing or removing a task doesn't change old scores.
- A post needs a photo or video. Posts made before 2026-09-28 may have none and still count.
- A task can have a limit (`freq`): a number of times per day, a number per week, or a cooldown in hours. `freqCapReached` applies it per member. Voided posts don't use up a limit.
- The creator can void a post and undo it. A voided post stays visible but counts for nothing: points, streaks, badges, challenges, seasons.

### The week

- A week is an ISO week: Monday 00:00 to Sunday 24:00. Week 1 is the week that contains 4 January, so the first days of January can belong to the last week of the year before.
- The time zone is the one of the device. `commitEntry` stamps a post with the poster's current week, and that stamp never changes.
- The weekly points "reset" because the screens ask for a new week key. Nothing is deleted or closed.
- An app that stays open checks for a new week every 30 seconds and when it returns to the foreground. If Standings showed the current week, it moves to the new one.
- A finished week isn't frozen. Voiding or deleting an old post changes its standings, the weeks won and the badges that depend on it.

### Standings

- points = sum of `points` over the member's posts in the period that aren't voided.
- The periods are this week, every earlier week that has a post, and all time. All time counts every post since the party began, also across seasons.
- The order is by points, then by name. Members with equal points share a rank and the next rank is skipped: 1, 2, 2, 4. The name only decides the order of the rows.
- Every member is listed, also without posts. The list is always today's members, for past weeks too.
- Movement compares with the standings 24 hours ago: the same posts without those of the last 24 hours, ranked the same way. movement = rank then − rank now. It exists for this week and all time, and is empty if nobody had points 24 hours ago.

### Last place

`lowScorer(period)` gives:

| Situation | Result |
|---|---|
| fewer than two members, or nobody has points | nobody |
| one member has the lowest score | that member |
| several share the lowest score | one is drawn (`drawn`); the others are in `tiedWith` |
| all members have the same score above zero | one is drawn and `all` is set; the screens then say everyone is tied and call nobody last |

The draw is `hashStr(period + ":" + ids) % number of tied members`, with the tied ids sorted. It gives the same person on every phone for as long as the same people are tied.

On the leaderboard everyone on the lowest rank is below the penalty line, unless everyone is tied. The caption is the next higher score minus their own, plus 1: "21 pts to leave last place".

`openVote` saves the person `lowScorer` returns at that moment as the target of the penalty vote. Later posts don't change the target.

### Streaks

- The current streak is the number of days in a row with at least one post that counts, ending today, or yesterday if there is nothing yet today.
- The longest streak is the longest such run between two dates. A profile uses the party's whole life, a season its own period.
- Days are calendar days in the time zone of the person looking.
- Home shows a streak from 2 days, the leaderboard and the member list from 3.

### Category leaders and Compare

- A category leader has the most points in that category in the period. On equal points the one with the most recent post is shown. The order of categories follows the task list.
- Compare shows two members: points this week, weeks won, all-time points and day streak. "Weeks won" here means the weeks in which one had more points than the other, the current week included. It starts with you and the person directly above you, or directly below if you lead.

### Weekly summary

`weekStatement` gives points per category (highest first), number of posts, posts with proof, the total, and the difference with the previous week that has a post. The sheet always shows your own current week.

### Badges

Each badge in `ACHIEVEMENTS` is a check on the current data. Nothing is saved when one is earned, so a badge can also be lost again.

| Id | Name | Rule |
|---|---|---|
| `first_receipt` | First post | at least 1 post that counts |
| `iron_will` | 7-day streak | current streak of 7 or more |
| `unstoppable` | 30-day streak | current streak of 30 or more |
| `century_club` | 100 posts | at least 100 posts |
| `photographer` | 20 photos | at least 20 posts with a photo or video |
| `podium_finish` | Top three | rank 1 to 3 with points in a finished week |
| `week_winner` | Week winner | rank 1 with points in a finished week, shared or not |
| `clean_sweep` | All challenges | all three challenges of one week complete, the current week included |
| `convicted` | Penalty taken | target of a decided penalty |
| `curator` | Task builder | 5 tasks now in the list that this member added, generated ones included |

A member can show an earned badge as a title under their name on their profile.

### Weekly challenges

Six kinds are defined in `QUEST_DEFS`. Goals are drawn from these values:

| Kind | Text | Goal |
|---|---|---|
| `category` | Post n tasks in a category | 2 or 3, in one category from the task list |
| `points` | Earn n points this week | 60, 80, 100, 120 or 140 |
| `days` | Post on n different days | 3, 4 or 5 |
| `photo` | Post a photo n times | 2, 3 or 4 |
| `variety` | Post tasks from n different categories | 3 or 4 |
| `early` | Post something by Tuesday | 1 post on Monday or Tuesday |

`weeklyQuests(week)` chooses three:

1. Seed the random number generator `mulberry32` with `hashStr(code + "|" + week + ":quests")`.
2. Shuffle the six kinds.
3. Go through them and draw a goal for each, until there are three. `category` is skipped when the party has no tasks.

Because the seed is the party code and the week, every phone gets the same three and nothing is saved. Completing them gives no points, only the All challenges badge.

### Seasons

- A season runs from the end of the last archived season, or from the day the party was made, until the creator ends it.
- `buildSeasonSnapshot` counts the posts between those two times by `ts`, and penalties by `decidedAt`. It returns the standings and five awards: most points, best week, most posts, longest streak and most penalties. A week cut by the season's start counts only the part inside the season.
- `endSeason` saves the snapshot as `seasons/s{number}`. The database rules allow only the creator to add one and nobody to change one.
- Ending a season deletes nothing. The weekly and all-time standings don't change; only the start of the next season moves.

### Profile

- Top: all-time rank, rank this week (with points only), points this week, points all time, day streak, number of posts.
- Stats tab: 26 weeks of days shaded by number of posts (1, 2, 3 or more; these weeks start on Sunday), points for up to 8 weeks that have posts, best week, weeks won, longest streak, penalties taken, posts with proof, badges.
- "Weeks won" here is the number of finished weeks in first place, shared first places included.
- On your own profile you also see locked badges and challenges. On someone else's you see their earned badges and a line comparing you both.

### Worked example

Party `ABCDE`, week `2026-W51`, Wednesday 16 December 2026, 18:00. The week ends in 4 days and 6 hours.

| Member | Posts | Points |
|---|---|---|
| Ana | Mon 09:00 Exercise 20, Wed 08:00 Study 10, Wed 09:00 Home 5 | 35 |
| Ben | Mon 12:00 Exercise 20, Tue 12:00 Study 10 | 30 |
| Cleo | Mon 20:00 Study 10 | 10 |
| Dan | Wed 10:00 Study 10, Wed 11:00 Exercise 20 (voided) | 10 |

| Member | Rank now | Points and rank Tue 18:00 | Movement | Day streak |
|---|---|---|---|---|
| Ana | 1 | 20, rank 2 | up 1 | 1 (no post on Tuesday) |
| Ben | 2 | 30, rank 1 | down 1 | 2 (Monday and Tuesday) |
| Cleo | 3 | 10, rank 3 | none | 0 |
| Dan | 3 | 0, rank 4 | up 1 | 1 |

- Cleo and Dan share rank 3, the lowest, so both are below the penalty line with "21 pts to leave last place" (30 − 10 + 1). With the member ids `cleo` and `dan` the draw picks Dan.
- Exercise: Ana and Ben both have 20. Ben is shown, because his post is more recent.
- The challenges of this party and week are "Post a photo 2 times", "Earn 140 points this week" and "Post something by Tuesday". Ana has completed the first and the third.

## Why it is this way

- **Results are worked out, not saved.** The comments in the code give the reason for badges and challenges: no extra storage and no writes.
- **Points are the only currency.** Coins, the shop and the items that changed scores were removed on 2026-10-21. Challenges became goals, and a badge for completing all three was added.
- **Nobody is last when everyone is tied.** Before 2026-12-07 people tied for first could be shown as last place. `all` was added for this.
- **All posts are still loaded.** Since 2026-11-05 full photos, reactions and comments are loaded only for posts that are or can be on screen. The post list stays complete so that scores, streaks and badges are unaffected.
- **Days are stepped by calendar day.** Counting in blocks of 24 hours made the longest streak off by one when the clocks changed.
- **Only the creator ends a season.** Until 2026-10-13 any member could.
- **A plain list instead of a podium.** See decision 5 in [the UI plan](../UI-REWORK-PLAN.md).

## Where it differs from what is intended

- **Last place is meant to be decided at the end of the week.** The tutorial says so. In the app a vote for a week can only be started during that week, with whoever is last at that moment. After Monday 00:00 there is no button to start one, and a vote that is still open can no longer be reached: `viewStakes` and `activeVote` only look at `THIS_WEEK` and `"overall"`. [Weekly close](../planned/weekly-close.md) describes the planned change.
- **The "Start vote" row is wrong outside the current week.** For a past week it says "last this week". For past weeks and all time it opens the Penalty tab, which shows the current week's box.
- **New and former members.** Someone who joins late is listed with 0 points in weeks before they joined, and in the current week can be last straight away. Someone who left stays in the standings, because leaving only hides the party on their device.
- **Streak badges disappear** when the streak ends, although the text is "Post on 7 days in a row". A title chosen from such a badge stays, and there is no way to take a title off.
- **The category challenge can change.** It is drawn from the current category list, so adding a category can change it, also for past weeks and the All challenges badge. Phones that already had the old one keep it until the app is restarted, the party is opened again or a new week starts.
- **Some weeks can't be completed.** "Post tasks from 3 (or 4) different categories" is chosen without checking that the party has that many.
- **The photo challenge and badge add nothing.** Every post needs proof now, so they count posts.
- **Saved season standings are never shown.** `cleanSeasons` keeps only the champion, and the Seasons page shows only that. There is no leaderboard for the running season.
- **Ties in seasons and categories** name one person. A season's champion in a tie is whoever comes first in the member list.
- **"Weeks won" has two meanings** (Compare and profile), and "vs last week" compares with the last week that has posts.
- **Time zones.** Members in different zones change week at different moments and can see different streaks for the same person.
- **The rules don't check scores.** A modified app can save up to 100 points per post with any week key. Task limits are only checked in the app. See [server-checked scores](../planned/server-checked-scores.md).
- **Cost.** Everything is recalculated from all posts on every redraw. The effect with thousands of posts wasn't measured.

## Tests

| File | Covers | Run |
|---|---|---|
| `tests/logic.test.mjs` | week keys and labels, new week, countdown, ranks, ties, last place, voids, weeks won, movement, streaks and clock changes, limits | `npm run test:logic` |
| `tests/units.test.mjs` | texts for limits, suggested points | `npm run test:units` |
| `tests/rules.test.mjs` | who may post, void and archive a season; limits on points and week keys | `npm run test:rules` |
| `tests/e2e.test.mjs` | posting, voiding, the same last place on several devices, ending a season | `npm run test:e2e` |
| `tests/safety.test.mjs` | broken posts and seasons are skipped or cleaned | `npm run test:safety` |
| `tests/demo.test.mjs` | ranks, streaks, badges and a past season in the demo party | `npm run test:demo` |

The first two need no database. The others start the Firestore emulator, which needs Java (see [SETUP](../SETUP.md)).

No test checks the choice and progress of challenges, head to head, category leaders, the weekly summary or a season's figures. Members in different time zones, late joiners in past weeks and large parties aren't tested either. The worked example was checked against the code with a one-off script, which isn't part of the suites.

## Changing it

- Read scores through `entriesFor` or `ranked`. Code that reads `S.log` directly has to leave out voided posts itself.
- `weekBoard` is cached until the next `render`. Code that changes `S.log` and needs the new rank at once uses `rankOf`, as `commitEntry` does.
- Don't change `hashStr` or `mulberry32`, or the order, number or draws in `QUEST_DEFS`, without meaning to. Each changes the challenges of every week, and with them the All challenges badge. `hashStr` also decides the draw for last place, and both make the default avatars.
- Badge ids are saved in `members/{id}.equip.title`. A renamed id removes that title for everyone who uses it.
- A new field in a saved season must be allowed in `firestore.rules` and kept in `cleanSeasons`, or the app won't see it.
- Use `setDate` to move between days. Adding 86,400,000 milliseconds goes wrong when the clocks change.
- `S.log` is sorted newest first, and `categoryLeaders` relies on that for ties.
- The app has no way to remove a member yet. If one is added, `categoryLeaders` needs a change: it leaves out a category whose top scorer is no longer a member.
