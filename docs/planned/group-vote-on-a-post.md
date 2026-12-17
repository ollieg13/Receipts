# Let the group vote on a post

**Status: not built.** Today only the person who created the party can void a post (take its points away), alone and at once.

Everything from "What it should do" on is a proposal. What exists is described in [posts and media](../design/posts-and-media.md), [scoring](../design/scoring-and-standings.md) and [penalties](../design/penalties.md).

## The problem

- **One person decides.** `toggleVoid` returns unless `S.pid` is the party's creator, and `firestore.rules` accepts `flags/{postId}` only from the creator. Everyone else can report a post to the site's owner or write a comment.
- **Nobody can question the creator's own posts.** Only the creator could void them.
- **Some parties have nobody who can.** The creator can leave a party, and ownership can't be handed over ([accounts and parties](../design/accounts-and-parties.md)).

### What existed before

An early version had group voiding. Git doesn't hold it: in the first commit (`0d16a44`, 22 September 2026) only the creator can void, and a comment says that `flags[entryId]` "now holds at most one key". The map `voters` in `flags/{postId}` is what is left of it. The rules have allowed only the creator since they were added (`01fca49`), and since `a8e7bc1` they also limit `voters` to one entry.

The owner's working notes from before the first commit describe the old rule. Members flagged a post as fake, and it was void once three quarters of the party had done so, or everyone except the poster if that was fewer. With fewer than three members nothing could be voided. Creator-only voiding replaced it on 17 September 2026. **The reason isn't recorded.** The formula shows one weakness: in parties of up to seven, every member except the poster had to flag the post, so one person who didn't look was enough to stop it.

## What it should do

1. On someone else's post, the three dots offer "Question this post", with "Ask the group whether it counts".
2. A sheet explains it: "Everyone except Theo can vote for 48 hours. If more than half of them say no, the post stops counting. The app doesn't show who asked or how anyone voted." Buttons: "Start the vote" and "Cancel". Starting counts as a "no" vote, which can be changed.
3. The others get a notice on Home: "Does this count? The group is voting on Theo's post", with "Vote". The vote sheet shows the picture, the task, the caption, the time left, and two buttons of equal weight: "It counts" and "It doesn't count".
4. Theo sees a line on the post: "The group is voting on whether this counts · 31h left", and can answer in the comments. Theo can't vote.
5. As soon as more than half have said no, the post is void: the stamp "Void" and the line "Voided by the group". Otherwise it keeps its points, and for two days after the vote the line says "The group voted. This post counts".

The creator can still void a post at once. That and the group's vote are independent: a post is void if either says so.

### How many votes it takes

A post is void when more than half of the people who may vote say no. Someone who doesn't vote therefore protects the post. This one number replaces a separate quorum, and it can be explained in a sentence.

| Members | May vote | "No" votes needed | Under the old rule |
|---|---|---|---|
| 3 | 2 | 2 | 2 |
| 4 | 3 | 2 | 3 |
| 5 | 4 | 3 | 4 |
| 8 | 7 | 4 | 6 |

The number is fixed when the vote starts. People who join later can't vote on it. Parties of one or two can't use it.

### Deadline

- A vote lasts 48 hours. Nothing has to close it: each phone works out the state from the votes and the time. Penalty votes have no deadline, which is one of their known problems.
- A vote can be changed until then. If that brings the "no" votes below the number needed, the points come back.
- A post can be questioned for seven days after it was made, and only once. The limit can't be shorter than three days: the rules accept a post up to three days late, from a phone that was offline, and such a post could otherwise never be questioned.

### Points and penalties

Every score, streak, badge, challenge and task limit asks `isVoid`, so a group void acts exactly like the creator's void. The points count until the post is void. The person can then post the task again with better proof, because voided posts don't use up a task limit.

| When the post becomes void | What happens |
|---|---|
| No penalty vote has started | Last place is worked out without the points |
| A penalty vote is open | The person in it stays the same. `openVote` copied their id and score on purpose. The Penalty tab adds: "A post was voided. Sam would have been last when this vote started", and the existing "Cancel" lets the group start again |
| The penalty is decided | It stays. The same line appears under the result |
| The week is over | The finished week's standings change, as they do today when a post is voided or deleted. An archived season stays as it is |

Before a penalty vote starts, the tab shows "1 post is being voted on. Last place may change", if that post belongs to the same week.

## Screens and states

**Three-dot menu** (`postMenuSheet`), above the two report rows:

| State | Row |
|---|---|
| Can be questioned | "Question this post" / "Ask the group whether it counts" |
| Vote open | "Vote on this post" / "31h left" |
| Can't be questioned | "Question this post", faded, with the reason: "A post is voted on once", "Only in the first 7 days", "Needs at least 3 members" or "One at a time. Yours ends in 12h" |
| Voided by the creator | No row |

**On the post** (`feedPost`), one line in `--text-2` with a chip (`.chip-b`) where there is an action:

| Who and when | Line | Chip |
|---|---|---|
| May vote, hasn't | "The group is voting on this post · 31h left" | "Vote" |
| Has voted | "You voted · 2 of 4 are in · 31h left" | "Change" |
| The author | "The group is voting on whether this counts · 31h left" | "Comment" |
| Void, vote still running | "Voided by the group · votes can change for 31h" | "Change" for voters |
| Ended | "Voided by the group", or for two days "The group voted. This post counts" | none |
| Voided by the creator | "Voided by the party creator", as now | none |

The number of "no" votes is never shown. Small parties can still work it out: in a party of three, a void means that both said no.

**Home.** The voter's notice comes after "Cast your ballot" and before "Your penalty", since it has a deadline. With several open votes: "3 posts are waiting for your vote", which opens the one that ends first. The author gets "The group is voting on your post" and later "The group voided your post: Morning run, 12 points", both with "See post" and dismissible (`nudgeKey`). Votes on posts by people you blocked aren't announced to you.

**Sheets** (new `S.modal.type`: `review-ask` and `review`). The first explains and starts the vote. The second has two `.btn ghost wide` buttons, with a check mark and `aria-pressed` on your choice. After a vote: "Vote saved. You can change it until the vote ends." If the time ran out meanwhile: "This vote has ended".

**Standings, Posts.** "Voided" includes both kinds. The hint becomes "Looks fake? Question it from the three dots, and the group votes." The creator's version adds "You can also void it at once."

## How it would be built

Firestore and its rules are enough, on the free Spark plan. There is no server code. A new collection, `parties/{code}/reviews/{postId}`, with one document per questioned post:

| Field | Type | Meaning |
|---|---|---|
| `by` | text, a `uid` | Who asked |
| `openedAt`, `closesAt` | numbers, ms | `closesAt` is 48 hours after `openedAt` |
| `of` | whole number | How many could vote when it started: the members, without the author and without demo teammates (`demo_…`) |
| `need` | whole number | `floor(of / 2) + 1` |
| `votes` | map | `{ uid: "void" or "keep" }` |

`flags/{postId}` isn't reused. Open tabs with the old version replace that document as a whole (`setFlags`), which would erase votes.

| Function | Change |
|---|---|
| `cleanReviews` (new) | Checks what is read: safe ids, the two values, `need` at least 2. Stores the state `void` (as many `void` votes as `need`) with each entry, because `isVoid` runs for every post in many loops |
| `isVoid` | True if the creator voided the post **or** `S.reviews[id]` is void. It must not depend on the time |
| `openReview`, `castReviewVote` (new) | Through `saved`, with an undo. The vote updates one entry (`votes.<uid>`), like `castApproval` |
| `saveReview`, `patchReview`, `watchReviews` in `makeCloud` | The database calls. `startWatchers` adds the listener on the hosted site only, since the menu exists only there |
| `reviewState(id)`, `lastPlaceAt(period, time)` (new) | What the screens need: the state, time left and your vote; last place from the posts up to a moment |
| `feedPost`, `postMenuSheet`, `viewHome`, `voteBox`, `playsPanel` | The texts above |
| `deleteEntry`, `deleteParty`, `resetActiveParty` | Delete the `reviews` document after the post; drain `reviews` after `log`; clear `S.reviews` |
| `weekBoard` in `scripts/demo/live.mjs` | It has its own copy of the void check |

### Rules

A new block `match /reviews/{id}` inside `match /parties/{code}`:

- **Read:** members.
- **Create:** a member, about an existing post by someone else whose `ts` is at most seven days before `request.time`. `by` is the person writing, and `votes` holds only their own `void`. `closesAt` lies in the future and at most three days ahead, a day more than needed, for phones with a wrong clock. `need` is at least 2 and more than half of `of`.
- **Update:** a member who isn't the author, while `request.time` is before `closesAt`. Only `votes` may change, and in it only the entry of the person writing, to `void` or `keep`. `ownVotes` does the same for penalty ballots with `diff(…).affectedKeys()`.
- **Delete:** a member, once the post no longer exists. Nobody can remove a running vote.
- No exception for demo parties (`ownerOfDemoParty`), because a creator can switch `demo` on in a real party.

Each check that looks at the post reads one more document. There is no existing data to migrate, and old `flags` documents keep their meaning.

## Edge cases and abuse

- **Two last votes at the same moment.** Both are stored, and every phone counts them. No phone has to "finish" the vote.
- **The author deletes the post during the vote.** The points go with it, and the vote disappears.
- **Misuse against one person.** One running vote per member (checked in the app), one vote per post, and a majority to have any effect. A modified app could start many votes, which would be noise without changing a score. More than half of a group can still void a fair post. The author can comment and post again. The house rules in `assets/privacy.html` ("not for piling on anyone") apply, and reporting stays.
- **A modified app or extra accounts.** Rules can't count a collection, so a false `of: 2` lets two people void a post. "2 of 2 are in" would show it. Anyone with the code can join, so extra accounts made before the vote count. The app offers no vote to people whose `joinedAt` is later than `openedAt`; the rules can't rely on that field, because people write it themselves. Penalty votes are no better protected.
- **Members who left** stay in `S.members` and raise `of`. Not voting protects the post, so many of them make a void impossible. The creator's void remains.
- **Offline.** A vote waits in Firestore's queue. If it arrives after the end, the rules refuse it. The app takes it back with "This vote has ended", if it is still open.

## Privacy and cost

- **The vote isn't secret from a technical person.** As with penalty votes, every member's phone receives `by` and `votes`, and the screens leave them out. The sheet therefore says "The app doesn't show", and never "secret" or "anonymous".
- **Usage reports must not learn the choice.** `dx("act", …)` stores each button's `data-act` with the account. Both buttons therefore share one name, `review-vote`, with the choice in `data-v`.
- Votes stay after someone deletes their account, as reactions on other people's posts do. `assets/privacy.html` has to say so, and its house rule "The party creator can void a post that looks fake" needs the group added.
- **Reads.** A party of 8 in which all 7 vote: 7 writes, each delivered to 8 phones, and 2 documents looked up by the rules per write. That is about 70 reads. The free plan has 50,000 reads and 20,000 writes a day ([SETUP.md](../SETUP.md)). Each review is also read when a phone loads the party without a recent copy.

## How to measure it

- `dx("review", { a })` with `a` = `ask` or `vote`, without the choice. Add it to `describe` in `scripts/behavior.mjs` and to [ADMIN.md](../ADMIN.md).
- `engagement` in `scripts/dashboard.mjs` can count from the documents: votes started, ended void, ended as counting, votes cast compared with `of`, and voids by the creator (`flags`).
- `server/ftue/catalog.mjs` needs nothing new. The sheet is recorded by `screen_viewed`, and few people will question a post in their first five minutes.
- If votes usually end with fewer than half of them in, the notice doesn't reach people or 48 hours is too short.

## Tests to add

- `tests/rules.test.mjs`: one allowed and one refused case each for starting, voting, changing, voting for someone else, the author voting, an ended vote, an old post, a missing post, `need` too low, deleting while the post exists and after.
- `tests/logic.test.mjs`: the numbers in the table, `isVoid` with both kinds, scores, streaks and limits, the state at the deadline, every line and menu row, the notices and their order, the two lines on the Penalty tab.
- `tests/e2e.test.mjs`: four people; two vote at the same moment; a changed vote brings the points back; an open penalty vote keeps its person.
- `tests/safety.test.mjs`: hostile `reviews` documents. `tests/harness.mjs`: the new sheets in the list of screens.

## Steps

1. Publish the rules. Without them, the new listener fails and Home says "Can't load the latest updates".
2. Read the collection and respect it in `isVoid`, the stamp and the line on the post. Phones have to understand a group void before anyone can cause one, or standings would differ between people.
3. Asking and voting: menu, two sheets, the line with the chip, and the new texts on the privacy page.
4. The notices on Home and the lines on the Penalty tab.
5. The numbers in the reports and the dashboard.

## Open questions

| Question | Recommendation |
|---|---|
| More than half, or three quarters as before? | More than half. It is already strict, because silence counts for the post |
| Should people see who asked? | No. Being named may stop people from asking. The one-at-a-time limit covers misuse |
| May the creator overrule the group? | No. Otherwise the creator's own posts are out of reach again |
| Should the creator keep the direct void? | Yes, at first. Look at the numbers after some weeks |
| 48 hours, also for Sunday's posts? | Yes, until a finished week can get a penalty vote. Today that vote has to start before Monday ([penalties](../design/penalties.md)), so the deadline would rarely help |
| Should the points wait while the vote runs? | No. One person could then take points away for two days |

## Alternatives considered

- **The old rule.** See [What existed before](#what-existed-before). Its data held only the people who flagged a post: no way to say "this counts", and no end.
- **A share of the votes cast, with a quorum.** Two people could decide for a party of five on a quiet day, or a third number has to be explained.
- **Really secret votes.** Each vote in its own document, readable only by its author until the deadline, works with rules. Then nobody can count early, and afterwards every phone can read them. Keeping them secret for good needs server code. Cloud Functions require the paid Blaze plan, which the project doesn't use.
