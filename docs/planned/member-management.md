# Member management

**Status: not built.** Today the creator of a party can delete the whole party, but can't remove a person, change the code, approve who joins, hand the party over or rename it; leaving only hides the party on your own list.

Everything below is a proposal, except where it says "today". How parties work now is described in [accounts and parties](../design/accounts-and-parties.md), and every stored document in [data and security](../design/data-and-security.md).

Words used here: the **creator** is the person in `ownerId` of the party document. The **party id** is the id of that document. The **code** is what people type to join. Today the party id and the code are the same five characters.

## The problem

| What people run into | Evidence |
|---|---|
| Nobody can be removed, although the privacy page says that people who break the rules can be. | No action in `onClick()` deletes another person's member entry. `firestore.rules` would let the creator do it |
| Someone who is removed by hand can come straight back. Anyone who has seen the code can join. | Joining is creating `members/{uid}`. The rule only checks that the party exists. The code can't be changed because it is the document's id |
| People who left still take part. They score 0 each week, so they are likely to be last, and "everyone has voted" is never reached. | `leave-party` only calls `forgetParty()`. `ranked()`, `lowScorer()`, `memberCount()` and `allVoted()` use every entry in `S.members` |
| Past standings list whoever is a member now. | `ranked()` never looks at `joinedAt`. If a member entry were deleted, that person would also vanish from past weeks, and "weeks won" would change for others |
| The creator can't delete their account without deleting the party for everyone. | `deleteAccount()` refuses, and the rules don't allow `ownerId` to change |
| The creator can leave. Then nobody can void a post or end a season. | `viewYouParty()` shows "Leave this party" to the creator too |
| A typing error in the party's name stays. | The rules allow the creator to change `name`; no screen does |

## What it should do

- **Remove a member.** The creator opens the person's profile, taps "Remove" and confirms. The person can no longer read or post in the party and can't join again with the same account. Their posts stay unless the creator chooses otherwise.
- **Change the code.** The creator taps "Change the code" under Party & tasks. The old code and all invite links stop working. Members notice nothing, except that "Invite" uses the new code.
- **Approve new people.** A switch, off at first. When it is on, someone with the code asks to join and waits. The creator answers from Home.
- **Hand the party over.** The creator picks a member, who is the creator from then on. The old creator stays a member.
- **Rename.** The creator edits the party's name.
- **Leave.** Leaving becomes real: the person's member entry goes, with their bio, photo and title. Their posts stay. They can come back with the code. The creator has to hand the party over first.

**People who left or were removed, in the standings:**

| Where | Rule |
|---|---|
| This week, last place, votes, streaks, badges, Compare | Members only. A ballot from someone who is gone no longer counts |
| Past weeks | Everyone with a post that counts in that week, and the members who had joined before it ended. People who are gone carry the tag "Left" and aren't named as last place, unless a vote or a saved result already does |
| Weeks won, best week | Use the past weeks above, so nobody gains a win because the winner left |
| All time | Members only |
| Feed | Their posts stay, with the name and avatar saved in the post. The name is no longer a link to a profile |
| Finished seasons | Unchanged. The running season counts members only, as today |

## Screens and states

Components and rules are those of [DESIGN.md](../DESIGN.md). Every question is a sheet (`sheetWrap`) with "Cancel" (`.btn.ghost`) and one action. A sheet's action is disabled while it is saved, and an error leaves the sheet open.

**Party & tasks** (`viewYouParty()`) gets a group "Manage party" for the creator, between the member list and the buttons, made of `.set-row` rows. "Leave this party" opens a sheet instead of acting at once.

| Row | Second line | Opens |
|---|---|---|
| "Party name" | the name | Sheet "Party name": one field (32 characters), "Save". Then "Saved". Empty: "Name your party" |
| "Change the code" | "If it reached the wrong people" | Sheet "Change the code?" |
| "Approve new people" | "You decide who gets in with the code" | A switch (`.sw`) |
| "Hand over the party" | "Choose a new creator" | Sheet "Hand over {party}". Hidden in demo parties and when the creator is alone |
| "Former members" | the number | Sheet with name, "Left Dec 3" or "Removed Dec 3", and "Let back in" for removed people. Hidden when empty |

**Profile of another member** (`viewProfile()`): a third button "Remove" beside "Report" and "Block", for the creator only.

| Sheet | Text | Action | While saving | Then | If it fails |
|---|---|---|---|---|---|
| "Remove {name}?" | "{name} can no longer see {party} and can't join again with this account. Their posts and past weeks stay." Two switches: "Change the code too" ("They could join with another account"), on; "Delete their posts", off ("Their points disappear from past weeks") | "Remove", red | "Removing…" | "{name} was removed" | "Couldn't remove {name}. Try again." |
| "Change the code?" | "{code} and every invite link sent so far stop working. Members aren't affected." | "Change code" | "Changing…" | "The new code is {code}" | "Couldn't change the code. Try again." |
| "Hand over {party}" | "The new creator can void posts, end a season, remove people and delete the party. You stay a member." A list of members, one can be selected | "Hand over", disabled until someone is selected | "Saving…" | "{name} is now the creator" | "Couldn't hand over the party. Try again." |
| "Leave {party}?" | "Your posts stay, and past weeks don't change. You can come back with the code." | "Leave", red | "Leaving…" | "Left {party}" | "Couldn't leave. Try again." |
| "Leave {party}?" for the creator | "You created this party. Choose a new creator first." Alone in the party: "You're the only member. Delete the party instead." | "Choose a creator" | | the sheet "Hand over {party}" | |

Without a connection these actions are disabled, with the line "This needs a connection." A change of members that waits in the offline queue could be refused much later, when nobody is looking.

**Joining with approval on.** The button on Join a party reads "Ask to join", above "The creator of {party} lets new people in."

| State | What the person sees |
|---|---|
| Asked | "Waiting for an answer", "The creator of {party} has to let you in. The party opens here when they do.", and "Cancel request" |
| Let in, waiting on this screen | The party opens with the walkthrough |
| Let in later | The party opens the next time they open the app |
| Declined | The start screen with the note "The creator of {party} didn't let you in." |
| Removed earlier | Message "You can't join this party again" |
| Code changed in the meantime | Messages of today: "No party with that code", or "That invite link doesn't match a party anymore" |

**Home, creator:** the attention row "**{name} wants to join.**" or "**3 people want to join.**" with "Answer". It comes after the creator's own vote and penalty. The sheet "Who wants to join" lists avatar, name and time, with "Let in" and "Decline". Declined people stay at the bottom with "Let in", in case it was a mistake. Empty: "Nobody is waiting".

**Home, new creator:** "**You're now the creator of {party}.**" with "See" (Party & tasks). It can be dismissed.

**A removed person** with the app open, or the next time they open it, goes to their next party with the message "You're no longer in {party}". Without another party they see the start screen with the same sentence and "Your posts are still there. Deleting your account removes them."

## How it would be built

Products: Firestore only. Nothing needs a server, so the free Spark plan is enough.

### Stored data

| Path | Fields | Purpose |
|---|---|---|
| `parties/{id}` (new fields) | `joinCode`: text, 5. `approve`: true or false | The current code, once it differs from the id or approval is on. The document keeps its id for good, because Firestore can't rename a document and the creator can't rewrite other people's posts |
| `invites/{joinCode}` (new) | `party`: the party's id. `name`. `approve`. `at`: ms | What someone with a code may know before joining. Any signed-in person can get one by its code, nobody can list them |
| `parties/{id}/former/{uid}` (new) | `name`, `avatarSeed`, `avatarColor`, `joinedAt`, `at`: ms, `how`: `left` or `removed`, `by`: uid | Shows past weeks, and keeps a removed person out |
| `parties/{id}/requests/{uid}` (new) | `name`, `avatarSeed`, `avatarColor`, `via`: the code typed, `at`, `state`: `asked`, `ok` or `no` | A request to join. It has no photo, so a stranger can't put one in front of the creator |
| `members/{uid}` (new field) | `via`: the code typed | The proof the rule checks. `cleanMember()` drops it, so it disappears with the next change to the profile |

### Rules

Draft, to be tried in the emulator:

```
function party(code) { return get(partyPath(code)).data; }
function wasRemoved(code, uid) {
  let f = /databases/$(database)/documents/parties/$(code)/former/$(uid);
  return exists(f) && get(f).data.how == 'removed';
}
function mayJoin(code, d) {            // d: the new member entry of request.auth.uid
  let p = party(code);
  let r = /databases/$(database)/documents/parties/$(code)/requests/$(request.auth.uid);
  return !wasRemoved(code, request.auth.uid)
    && (p.get('approve', false) ? exists(r) && get(r).data.state == 'ok'
                                : !('joinCode' in p) || d.get('via', '') == p.joinCode);
}
```

- **members**, create for oneself: also `isOwner(code) || mayJoin(code, request.resource.data)`. Update and delete stay as they are.
- **party**, get: anyone signed in, as today, as long as `joinCode` is missing. With `joinCode`, only members, the creator, and for a document that doesn't exist (`resource == null`) anyone. Otherwise the old code, which is the id, would reveal the new one.
- **party**, update: `ownerId` may change if the old creator writes it, the new one has a member entry and isn't a `demo_…` teammate, and nothing else changes.
- **invites**: written and deleted by the creator of `party`. A new one must have the code that is in `joinCode` after the write (`getAfter`). `name` and `approve` are kept in step with the party. A code that is also the id of another party is refused. Creating a party is refused if `invites/{code}` exists.
- **former**: written by the person (`left`, not the creator) or by the creator about someone else (`removed`), only when the member entry exists before and not after the same write (`existsAfter`). Read by members and the person. Deleted by the creator, or by the person if `left`. A removed person may only empty `name`.
- **requests**: created by the person while `approve` is on, with the current code. Only the creator changes `state`. Read by these two. The person may delete it unless it is `no`.
- **log, media, reactions, comments**: an author can find and delete their own posts without being a member (`resource.data.memberId == request.auth.uid`). The same for proof in `punishments` with their id in `targetId`. Without this, people who left could not delete their account. It also fixes the known fault that deleting an account fails when a past party no longer exists.

### Code

| Today | Change |
|---|---|
| `S.party.code` | Stays the party's id everywhere. A new helper `joinCode()` returns `S.party.joinCode` or the id, for the places that show or send the code: `viewYouParty()`, `viewYouSettings()`, `copy-code`, `inviteLink()`, `inviteBody()`, `invShare()`, `joinLine()`, `shareInvite()`, the tutorial. The list "Your parties" shows a code only for the open party, because the saved list holds the id |
| `do-join`, invites in `onAuth()` | A function `joinParty()`: look in `invites/`, then for an old party under its id; stop for removed people; open the party without writing if the person is already a member; ask or join. Joining after leaving keeps the old `joinedAt` and deletes the `former` entry |
| `leave-party` | Writes `former/{uid}` and deletes `members/{uid}` in one step, after the sheet. "Remove" in the list "Your parties" does the same for a party that isn't open. The hidden note in `users/{uid}/parties` stays, so that deleting the account still finds the party |
| `firestoreShim().setAll()` | Can only set documents. A batch that also updates and deletes is needed |
| `startWatchers()` | Also `former`, and `requests` for the creator while approval is on. If your own entry disappears from the member list, or a listener is refused, read `former/{your id}` and show the message above |
| `onAuth()` | A refused party (`permission-denied`) means "no longer a member". The present code would try three times and keep the party in the list |
| `ranked()`, `categoryLeaders()` | Take the people of the period from a new `peopleIn(period)`. `categoryLeaders()` must do this before it picks the top scorer, or a category disappears |
| `lowScorer()` | Looks at current members only |
| `allVoted()`, `canStartVoting()`, `closeVoteEarly()`, `voteTally()`, `voteWaiting()`, `voteBox()`, `stakesBanner()` | Count entries of current members only. If the person in last place is gone, the box says "{name} left the party." above the existing "Cancel" |
| `isVoid()`, `toggleVoid()` | A void belongs to the creator who made it, and `isVoid()` looks for the id of the current one. After a handover every earlier void would stop counting. Any entry must count as a void (only the creator can write one), and lifting it must remove the whole document. `scripts/demo/live.mjs` has its own copy of this check |
| `deleteAccount()` | Skip parties that no longer exist, delete or empty the `former` entry, and say "First hand over or delete the party you created" |
| `deleteParty()` | Also `former`, `requests` and `invites/{joinCode}`, the last one before the party document |
| `cleanParty()`, `resetActiveParty()`, `validParty`, `validMember` | The new fields and state |

Outside the hosted site (claude.ai, solo) there are no rules, so only renaming, leaving, removing and handing over are offered there.

**Existing data.** Nothing has to be converted. A party without `joinCode` works as today, and an app that is still open in an old version can join it. People who left before this change still have a member entry; the date they left isn't stored, so the creator removes them by hand.

## Edge cases and abuse

- **A removed person makes a second account.** Only a new code or approval stops that, so the sheet switches "Change the code too" on.
- **Posts waiting on a removed person's phone** are refused when it is online again. What the phone has already loaded stays there until they log out. The sheet should not promise otherwise.
- **Leaving to escape a penalty.** An open or decided vote keeps its target. After coming back, the person still owes the proof.
- **The creator removes people unfairly.** The creator can already void posts and delete the party. Members can leave and start another one.
- **Handing over to someone who never opens the app.** The party then has no active creator, as when a creator leaves today.
- **Two things at once.** A request that is accepted after the code changed stays valid. Two new codes at the same moment: the rules accept the write that matches `joinCode`; the other phone shows the error.
- **Many requests.** One per account, and the sheet shows the newest 50. A new code stops further ones.

## Privacy and cost

- Once a party has a `joinCode`, its task list, penalty list and creator's id are readable by members only. Today anyone signed in who knows the code can read them.
- `former` keeps the name of someone who left. Deleting the account removes it. `assets/privacy.html` has to say that leaving deletes the profile and keeps the posts, that the creator can remove people and delete posts, and that others may see who was a member.
- Writes: two for leaving or removing, three for a new code. Reads: one more listener for `former`, and two or three documents that the rules look up when someone joins. The rules language limits such lookups per request; check the current limit for a batch.

## How to measure it

- The usage reports already record every button by its `data-act` name, so the new buttons appear under `npm run admin -- activity`.
- New result kinds for `dx()`, with a line in `describe()` (`scripts/behavior.mjs`) and [ADMIN.md](../ADMIN.md): `member_out` (`how`, posts deleted or not), `code_new`, `approve` (`on`), `join_ask`, `join_answer` (`ok`, hours waited), `handover`, `party_rename`. Never names.
- First-visit statistics: a new event `join_requested` in `server/ftue/catalog.mjs` and `FTUE_EVENTS`, and the values `removed` and `waiting` for `why` in `form_blocked`. Otherwise people who wait look like people who gave up.
- Worth watching: requests that are never answered.

## Tests to add

- `tests/rules.test.mjs`: each rule above, allowed and refused. In particular: the old code after a change, a removed person, a forged `ok`, a handover by a member or to a stranger, reading the party with the old code, deleting one's own posts after leaving.
- `tests/logic.test.mjs`: `peopleIn()`, past weeks with someone who joined later and someone who left, weeks won before and after a removal, votes when a voter or the target is gone, voids after a handover, each sheet with a name that contains markup.
- `tests/e2e.test.mjs`: remove someone whose app is open, change the code and join with the new one, ask and be let in, hand over and delete the account, leave and come back. The existing tests of "leave-party" look only at the person's own list of parties.
- `tests/safety.test.mjs`: broken `former`, `requests` and `invites` documents.

## Steps

Each step can be published alone. Rules and app go out together with `npm run deploy`.

1. **Rename.** A sheet and a call to `patchParty()`. The rules allow it already.
2. **Really leave.** `former`, the standings and vote rules, authors who can delete their posts after leaving, the repaired `deleteAccount()`. For the creator "Leave this party" is hidden until step 4.
3. **Remove a member**, with "Former members" and the message for the removed person. The same account can't come back.
4. **Hand over.** Publish the new `isVoid()` a few days earlier: a tab with the old version would show voided posts as counting.
5. **New code.** `invites`, `joinCode`, `joinParty()`, and the switch in the sheet for removing. Then also give every new party a `joinCode` from the start, so that its document is never readable by strangers.
6. **Approval.**

## Open questions

| Question for the owner | Recommendation |
|---|---|
| Does a handover take effect at once, or must the new creator accept? | At once. Accepting would block a creator who wants to delete their account, and the new creator can hand the party on |
| May a removed person's posts be deleted by the creator? | Yes, but off by default. The rules allow it already, and posts can be the reason for removing someone |
| Should people who left appear in all-time standings? | No. The list is about the current group, and past weeks keep their results |
| Should the party be told that someone was removed? | No message. The member list shows it, and a notice would embarrass someone in front of friends |
| Should someone who joins during a week be able to finish last? | Not decided here. It belongs to [closing the week](weekly-close.md) |

## Alternatives considered

- **Copy the party to a new id.** The creator can't write posts in other people's names, and every phone would have to move.
- **A list of removed ids in the party document.** It works, but everyone who can read the party sees it, and past weeks still need a place for names. `former` does both.
- **A mark "left" on the member entry.** The entry is what gives access (`isMember`), so every rule would have to check the mark as well.
- **Several creators.** More than a group of friends needs, and voids and seasons would need rules for who may undo what.
- **Codes that expire.** A new code on request does the same without surprising a friend who joins late.

Related: [QR code invites](qr-code-invites.md) and [join with a name](join-with-a-name.md) use the same code and join path. [Scores checked by the server](server-checked-scores.md) keeps points by person, so past weeks stay right when someone leaves.
