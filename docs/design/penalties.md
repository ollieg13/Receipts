# Penalties

Each week the person in last place does a penalty that the group picks. Members suggest penalties, vote on them, and the person in last place posts a photo or video to show it was done. The Penalty tab runs the whole process.

The code is in `podium-or-penalty.html`: the logic is in the section headed "punishment vote", the screen in the section headed "Penalty tab", and the button handlers in the section headed "events". The access rules are in `firestore.rules` under `match /punishments/{key}`. The code and the database say "punishment"; everything a user sees says "penalty".

## How it works

A vote belongs to a **period**: an ISO week such as `2026-W51` (weeks start on Monday), or `overall` for all time. There is at most one vote per period. It moves through three phases, stored as `phase`: `nominate`, `vote` and `final`.

```mermaid
stateDiagram-v2
    state "No vote" as none
    state "Nominating (phase nominate)" as nom
    state "Voting (phase vote)" as vot
    state "Runoff (phase vote, runoff true)" as run
    state "Decided (phase final)" as fin
    [*] --> none
    none --> nom : openVote
    nom --> nom : setNomination, one per member
    nom --> vot : startVoting, enough nominations are in
    vot --> vot : castApproval, one ballot per member
    vot --> fin : finalizeVote, one option is ahead
    vot --> run : finalizeVote, a tie for first
    run --> run : castApproval
    run --> fin : finalizeVote, a second tie is drawn at random
    fin --> fin : postFootage and postAppeal, last place only
    fin --> nom : reopenVote, next round
    nom --> none : Cancel
    vot --> none : Cancel
    run --> none : Cancel
    fin --> none : Clear
```

1. **Open.** The tab shows who is in last place now. Any member taps "Start the penalty vote". `openVote()` copies that person's id, name, avatar and score into a new vote. From here the person is fixed, whatever happens to the scores.
2. **Nominate.** Each member has one nomination, chosen from the party's penalty list or typed (up to 160 characters). It can be changed until voting starts. Nominations are visible to everyone.
3. **Start the vote.** Any member can start it once there are at least two different nominations and at least half of the members have nominated (never fewer than two people). Nominations that differ only in capitals or spacing become one option.
4. **Vote.** This is an approval vote: a member ticks every penalty they would accept, and each tick counts as one. The screen shows who has voted but hides the counts until everyone has. A ballot can be changed while voting is open.
5. **Result.** The last ballot closes the vote. The option with the most approvals wins. If several options share first place, one runoff is held between them. If the runoff ties too, the winner is drawn at random from the tied options.
6. **Proof.** The person in last place gets a notice on Home and a button on the Penalty tab. They post one photo or clip with an optional caption. It is pinned to the top of everyone's feed for three days. They can also leave one written comment on the result.

### The person in last place

`lowScorer(period)` decides, from the points described in [Scoring and standings](scoring-and-standings.md). It returns `null` if the party has fewer than two members or nobody has points, and then no vote can be opened. If several people share the lowest score, one is picked by hashing the period and the ids of the tied people. Every phone therefore picks the same person. If everyone has the same score, the screen says "Picked at random" and calls nobody "last place". That holds until the vote is opened. While the vote runs, the card shows "Last place" above the name, also for someone who was picked from a tie.

### When members don't vote

Nothing in a vote times out, and no scheduled job closes it.

| Situation | What happens |
|---|---|
| Too few nominations | "Start the vote" stays disabled. The screen says how many members are needed. |
| Some ballots are missing | Once at least half of the members have voted, everyone sees "Close early". It counts the ballots that are in. |
| Fewer than half have voted | The vote cannot be closed. It can only be cancelled. |
| The last two ballots arrive at the same moment | Neither phone may notice it was last. The button then reads "Show the result" and any member can tap it. |
| Someone else has not acted yet | A member who has already nominated or voted sees a "Remind" notice on Home. It opens the share sheet with a short text for the group chat, or copies the text. The app sends no push notifications. |
| The week ends | The vote leaves the Penalty tab. See [Where it differs from what is intended](#where-it-differs-from-what-is-intended). |

## How it is put together

### Functions

| Function | Responsibility |
|---|---|
| `voteOptions(v)` | Groups the nominations into distinct options and lists who backs each |
| `voteTally(v)` | Counts approvals per option. Keys that match no option are ignored |
| `allVoted(v)`, `canStartVoting(v)` | The two conditions that let a vote move on |
| `openVote`, `startVoting`, `finalizeVote`, `reopenVote` | Move the vote to another phase. Each writes the whole document |
| `setNomination`, `castApproval`, `postAppeal`, `postFootage` | Change one part of the document, so that people acting at once don't overwrite each other |
| `closeVoteEarly(period)` | Checks that half of the members have voted, then calls `finalizeVote` |
| `pendingFootage()` | The decided penalties for which the current user still owes proof, from any week |
| `activeVote()`, `voteNeedsMe()` | The open vote of this week or `overall`, and whether the current user still has to act |
| `viewStakes()`, `voteBox(period)`, `punishSection()` | Draw the tab, one vote, and the penalty list with past results |
| `cleanPunishment(key, v)` | Checks a stored vote when it is read. Unknown phases and malformed ids are dropped, texts are cut |

`S.backend` does the storing. `savePunishment` replaces the document, `patchPunishment` updates named fields, `clearPunishment` deletes it, and `watchPunishments` keeps `S.punishments` up to date.

### State in the browser

| Field | Meaning |
|---|---|
| `S.punishments` | All votes of the party, by period |
| `S.pendingBallot` | Ticks that have not been submitted, by period. Kept in memory only |
| `S.party.punishmentPool` | The penalty list, an array of strings |
| `S.punGen` | The open "Generate penalties" sheet, see [AI suggestions](ai-suggestions.md) |

`localStorage` holds one related kind of key, `rcpt:nudge:<party>:vote:<period>:<phase>:<round>`. It records that a reminder was used or dismissed. A runoff adds `r` to the round, so the reminder is offered again.

### What is stored

Each vote is one document, `parties/{code}/punishments/{period}`.

| Field | Written when | Content |
|---|---|---|
| `phase` | always | `nominate`, `vote` or `final` |
| `targetId`, `targetName`, `avatarSeed`, `avatarColor`, `score` | opened | A copy of the person in last place and their points at that moment |
| `openedBy`, `openedAt` | opened | Name and time in milliseconds |
| `round` | opened, re-opened | Starts at 1 and goes up with each re-opening. A runoff does not change it |
| `nominations` | nominating | `{ uid: { text, source, ts } }`. `source` is `pool` or `custom` |
| `options` | voting starts | `[{ key, text, by }]`. `key` is `o0`, `o1` and so on. `by` lists the ids of the members who nominated it |
| `ballots` | voting | `{ uid: [option keys] }` |
| `votingSince` | voting starts, runoff starts | Time |
| `runoff` | runoff starts | `true` for the runoff and its result |
| `results`, `winner` | decided | Approvals per option key, and `{ key, text, count }` |
| `decidedBy`, `decidedAt` | decided | The member whose phone closed the vote, and the time |
| `footage` | proof posted | `{ by, name, note, photo, video, ts }`. The picture and the clip are stored in the document itself |
| `appeal` | comment posted | `{ text, by, ts }`. `by` is a name |
| `reopenedAt` | re-opened | Time. Nothing in the app reads it |

The penalty list is the field `punishmentPool` on the party document, with at most 60 entries of up to 160 characters. A new party starts with the ten in `DEFAULT_PUNISHMENTS`. Reactions and comments on the proof are stored like those of any post, under the id `pun-<period>`.

### Who may do what

| Action | In the app | In `firestore.rules` |
|---|---|---|
| Open, start, close early, re-open, cancel, clear | Any member, including the person in last place | Any member |
| Nominate and vote | Every member, including the person in last place | Only under your own id. Emptying all nominations or ballots is allowed, because a new round needs it |
| Post proof | The person in last place, once, after the result | Only the person in `targetId`, with their own id in `footage.by` |
| Comment on the result | The person in last place, once | Only the person in `targetId` |
| Add to or remove from the penalty list | Any member | Any member |
| Replace the list with generated penalties | The party's creator | Any member |
| Write other people's ballots | Nobody | Only the creator of a party marked as a demo |

The rules also fix the set of fields, the three phases and the sizes: up to 250,000 characters for the picture and 700,000 for the clip.

### Where else it appears

- The dock shows a dot on Penalty while a vote is open. It is red when you still have to act.
- Home shows one notice at a time. A vote that needs you comes before a penalty you owe proof for, and that comes before a reminder for others. A lost connection to the live updates comes before all of them. In a party of one or two, "Invite friends" takes the place of the reminder.
- Standings shows a banner for the selected period (`stakesBanner()`).
- The shared results text and picture name the penalty once it is decided.
- The profile counts "Penalties taken" and shows the proof in the photo grid. There is a badge, "Penalty taken", and a season award, "Most penalties".

## Rules and edge cases

- The minimum number of nominations is `max(2, half the members, rounded up)`. Closing early needs half the members, rounded up. In a party of two, both must nominate, and their nominations must differ.
- A member may tick every option. An empty ballot is refused ("Select at least one").
- A runoff resets the ballots and numbers the options again from `o0`.
- `openVote()` doesn't check for an existing vote. If two people open one at the same moment, the second replaces the first, with any nominations in it.
- Starting or finishing a vote writes the whole document from the local copy. If someone else's nomination or ballot has reached the server in the meantime, the rules refuse the write and the app asks the user to try again. The exception is a runoff after an early close: it empties all ballots, including one that has just arrived.
- `allVoted()` compares the number of ballots with the number of members. It does not check that each current member is among them, so the ballot of someone who has since deleted their account still counts.
- Re-opening keeps the same person, the score and the nominations. It removes the ballots, the result and the proof.
- Cancelling or clearing deletes the document at once, without a confirmation.
- A member who joins during the week has 0 points and can be in last place immediately.
- Proof posted by someone you have blocked is hidden from your feed.

## Why it is this way

- **One entry per person, written separately.** Two people nominating at the same moment used to overwrite each other (commit `a8e7bc1`). Nominations and ballots are now updated by field, under the person's user id. The rules use the same keys to make sure that people only write their own.
- **A random pick that is the same everywhere.** The comment in `lowScorer()` calls it a "draw by lot" that is stable per period. The app has no server code, so every phone works out last place itself, and a real random number would give different people. `finalizeVote()` does use a random number: one phone makes that choice and stores it.
- **Everyone tied is not last place.** People who were level with everyone else used to be labelled last. Commit `49ad357` changed the wording to a random pick.
- **The proof is pinned and only the target can post it.** This came with the penalty post in commit `9b1a08e`. The same commit makes re-opening remove the proof.
- **The card turns red only for the person who has to act** (commit `cfe210f`).

The reason for approval voting, for a single runoff and for the "half the members" limits is not recorded.

## Where it differs from what is intended

The app tells people that "whoever finishes last does a penalty". The process does not quite do that:

- **The vote is tied to the running week.** A vote can be opened on any day, and the person in last place is fixed at that moment. If they catch up by Sunday, they still owe the penalty.
- **A finished week cannot be voted on.** The tab only offers the current week. The planned change is described in [Weekly close](../planned/weekly-close.md). After Monday 00:00 nobody can open a vote for the week that just ended, and a vote that is still open disappears from the tab, unfinished. Standings still shows a banner for it, but the button leads to the new week. A decided penalty stays under "Past results" and its proof can still be posted from Home. Its full result, the comment field and the "Re-open" button are no longer reachable.
- **The all-time vote cannot be started.** The code and the rules support the period `overall`, but the screen only shows that vote once it exists, and no button creates it.
- **Members who left still count.** Leaving a party only hides it from your own list. The member stays in `memberCount()`, so "everyone has voted" is never reached, and with 0 points a week they are likely to be last.

Other limits, found by reading the code and not reproduced in a running app:

- The ballots are hidden on screen only. Every member can read the stored document, including who voted for what.
- The rules check who writes nominations, ballots and proof. They do not check the order of the phases, the thresholds or the counting. A member who writes to the database directly can set any winner.
- The person in last place can cancel the vote or clear the result against them.
- A late nomination or ballot is still stored after the phase has changed. It does not affect the result. The messages "This vote already moved on" and "This vote already closed" only appear when the write itself fails.
- Ticks that were never submitted survive into a runoff that another phone started. Because the options are numbered again, they can then point at a different penalty.
- After re-opening, the comment from the earlier result is still there, so the person cannot write a new one. Reactions and comments on the earlier proof also stay and appear under the new proof. Clearing a vote leaves them in the database too.
- Text typed in the nomination, penalty list or comment field is lost when the screen redraws, for example because a friend posts something.
- The proof cannot be replaced or deleted on its own, and the post has no menu for reporting it.
- Deleting your account removes the proof you posted. Your nominations, ballots and comment stay, and so does your name on penalties you were given.

## Tests

| File | Covers | Run |
|---|---|---|
| `tests/logic.test.mjs` | Grouping nominations, the limits for starting, the tally, ties for last place, reminders, the results picture | `npm run test:logic` |
| `tests/rules.test.mjs` | Each access rule of `punishments`, one allowed and one refused case | `npm run test:rules` |
| `tests/e2e.test.mjs` | Three people: open, nominate at once, vote, runoff, result, proof, comment, re-open, clear | `npm run test:e2e` |
| `tests/artifact.test.mjs` | The same vote on an imitation of claude.ai's database | `npm run test:artifact` |
| `tests/safety.test.mjs` | Broken and hostile stored votes still draw safely | `npm run test:safety` |
| `tests/demo.test.mjs` | In the party of the stage demo: the last ballot decides, a tie starts a runoff, proof and comment | `npm run test:demo` |

Not covered: closing early, a second tie, a vote that crosses into a new week, the `overall` period in the app, cancelling during a vote, unsubmitted ticks when a runoff starts, and members who left. The suites in the table, except `test:logic` and `test:artifact`, need Java for the Firestore emulator, see [SETUP.md](../SETUP.md).

## Changing it

- A new field in a vote has to be added in three places: the function that writes it, `cleanPunishment()`, which otherwise drops it when reading, and `validPunishment()` in `firestore.rules`, which otherwise refuses the write. Publish the rules before or together with the app (`npm run deploy` does both).
- `patchPunishment()` relies on nested updates being merged by field. Do not replace it with `savePunishment()` for anything that several people do at once.
- `finalizeVote()` runs on whichever phone submits the last ballot. Keep it safe to call twice.
- A vote document holds the proof as text. Firestore allows 1 MiB per document, and all votes of a party are loaded whenever it is opened.
- If the thresholds change, change the hint texts in `voteBox()` and the messages in `startVoting()` and `closeVoteEarly()` too. They repeat the numbers.
- Penalty wording has its own rules: nothing dangerous, illegal or humiliating, and nothing that costs money. They are in `prompts-src/gen-penalties.prompt` and in the house rules of `assets/privacy.html`.
