# Data and security

On the hosted site and in the iPhone app, everything people share in Receipts is stored in Cloud Firestore, Google's document database. A document is a set of named fields. Documents live in collections, and a document can have collections of its own. The app reads and writes Firestore directly from the phone, so the security rules in `firestore.rules` decide what is allowed. Anything the rules accept can be stored, whatever the app's screens would permit.

The code is in `podium-or-penalty.html`, in the sections "untrusted data", "stored shapes", "backends" and "hosted mode (Firebase)", and in `firestore.rules`.

## How it works

```mermaid
flowchart TB
  ui["Screens"] --> mut["Mutations: saved()"]
  mut --> be["S.backend"]
  be --> shim["firestoreShim"]
  shim --> rules["firestore.rules"]
  rules --> db["Firestore"]
  db --> snap["Listeners: startWatchers()"]
  snap --> clean["clean functions"]
  clean --> state["S"]
  state --> ui
  be -.-> art["claude.ai database"]
  be -.-> local["localStorage"]
```

1. A screen calls a mutation such as `commitEntry` or `toggleReaction`. It changes `S`, draws, and saves through `S.backend` inside `saved`.
2. The backend turns the call into Firestore writes that touch as little as possible.
3. Firestore checks the write against the rules. A refused write is undone on screen with a message.
4. Every phone in the party listens to the same documents and receives the change.
5. What arrives is checked again by the `clean…` functions before a screen uses it.

## Who is who

| Role | How the rules know |
|---|---|
| Signed-in person | `request.auth` is set. Their id is the Firebase user id (`uid`) |
| Member | The document `parties/{code}/members/{uid}` exists (`isMember`) |
| Creator, also called owner | `ownerId` of the party document is their `uid` (`isOwner`). It can't be changed |
| Demo teammate | A member with an id like `demo_maya`. It has no account. The creator writes for it (`ownsDemoId`) |
| Creator of a demo party | The creator of a party with `demo: true` (`ownerOfDemoParty`). May also write votes, reactions and comments for anyone in that party |
| Site owner | Has no role in the rules. Reads with administrator access through `scripts/admin.mjs` or the Firebase console |

Joining a party means creating your own member document. Knowing the five-character code is enough.

## The documents

`?` marks an optional field. Text limits are in characters. Times are milliseconds since 1970 unless stated otherwise. Fields that aren't listed are refused. Inside lists and maps (tasks, nominations, season standings and so on) the rules check only what is mentioned here.

### parties/{code}

The code has five characters from `A-Z` and `2-9`, without I, O, 0 and 1 (`genCode`).

| Field | Type and limit | Meaning |
|---|---|---|
| `name` | text, 1 to 80 | Party name (the form allows 32) |
| `ownerId` | text | The creator |
| `code` | text, 8? | Same as the document's id |
| `createdAt` | number? | When it was started. The first season counts from here |
| `mode` | `personal` or `themed`? | Own tasks, or a list written from a description |
| `theme` | text, 400? | That description |
| `themeGenCount` | number? | 1 if the party started with a suggested list, plus 1 for every save from the "Regenerate task list" sheet |
| `customTasks` | list, up to 150? | The task list: `id`, `name`, `points`, `cat`, `addedBy`, `source`, `freq` |
| `punishmentPool` | list, up to 60? | Suggested penalties, as text |
| `demo`, `demoSeeded` | true or false? | A demo party, and whether the sample activity was added |
| `deleted`, `deletedAt` | true or false?, number? | Set just before the party is deleted |

- Read: any signed-in person who knows the code. Nobody can list or search parties.
- Create: any signed-in person, as its creator.
- Update: members only. The creator may change anything except `ownerId`, the others only `customTasks` and `punishmentPool`.
- Delete: the creator.

### parties/{code}/members/{uid}

Fields: `name` (1 to 80, the form allows 24), `avatarSeed`?, `avatarColor`?, `joinedAt`? (numbers or null), `bio`? (200, the form allows 150), `equip`? (only `title`, 40: the badge shown under the name), `avatarPhoto`? (a JPEG as a `data:` address, 40,000; the app aims for 30,000).

- Read: members. Create: the person themselves. Update: the person themselves. Delete: the person or the creator.
- The creator may also write `demo_…` members. Nobody can change a teammate's profile.

### parties/{code}/log/{postId}

One document per post.

| Field | Type and limit | Meaning |
|---|---|---|
| `memberId`, `memberName` | id; text, 80 | Who posted, and their name at that time |
| `avatarSeed`, `avatarColor` | number or null? | Their avatar at that time, used if they are no longer a member |
| `taskId`, `taskName`, `category` | text, 80, 80, 40 | The task, copied from the party's list |
| `points` | number, 0 to 100 | Points earned (tasks allow 1 to 50) |
| `note` | text, 300? | Caption (the form allows 240) |
| `photo` | `data:image/…`, 250,000? | The full photo, for posts saved as one document |
| `thumb` | `data:image/…`, 30,000? | The small picture, for posts saved as two documents |
| `vid` | true or false? | The post is a clip and its video is in `media` |
| `video` | `data:video/…`, 700,000? | The clip, for posts saved as one document |
| `weekKey` | text like `2026-W51` | The week the points count for |
| `ts` | number | When it was posted |

- Read: members. Create: a member, as themselves, with proof. Proof is `photo`, or `thumb` together with a `media` document written in the same step.
- `ts` must lie between three days before and one day after the server's time. The three days are for a phone that was offline. The creator of a demo party may use any time, and so may posts of `demo_…` teammates.
- Update: never. Delete: the author or the creator.

### parties/{code}/media/{postId}

The full photo or clip of a post: `photo` (`data:image/…`, 250,000) and `video`? (`data:video/…`, 700,000). It is written together with its post and fetched when the post comes into view (`ensureMedia`).

- Read: members. Create: with the post, by its author, or by the creator for a `demo_…` teammate. Update: never. Delete: the author while the post exists, or the creator.

### Other documents in a party

| Path | Fields | Read | Write | Delete |
|---|---|---|---|---|
| `flags/{postId}` | `voters`: one entry, `{ ownerId: time }`. The post is void | members | creator | creator |
| `reactions/{postId}` | `{ uid: { emoji: time } }`, up to 5 per person | members | each member, their own entry | the post's author or the creator |
| `comments/{postId}` | `items`: up to 200 of `id`, `authorId`, `authorName` (80), `text` (300; the form allows 240), `ts` | members | a member may add one comment of their own at the end | the post's author or the creator |
| `punishments/{weekKey}` or `punishments/overall` | One penalty vote, described below | members | members, with the limits below | members |
| `seasons/{s1, s2, …}` | `number`, `name` (80), `startedAt`, `endedAt`, `endedBy`, `standings`, `awards` | members | creator, create only | creator |

Reactions and comments on a penalty video use the id `pun-` followed by the id of the vote, for example `pun-2026-W51`.

A penalty vote holds `phase` (`nominate`, `vote` or `final`), who is last (`targetId`, `targetName`, `avatarSeed`, `avatarColor`, `score`), `nominations` and `ballots` by `uid`, `options`, `round`, `runoff`, `openedBy`, `openedAt`, `votingSince`, `results`, `winner`, `decidedBy`, `decidedAt`, `reopenedAt`, `footage` (the photo or video of the penalty, `photo` up to 250,000 and `video` up to 700,000) and `appeal` (the last-place person's comment). The rules add:

- A member can add, change or remove only their own nomination and ballot, or empty the whole map.
- Only the person in `targetId` can add `footage` or `appeal`. Any member can remove them.
- Any member can change everything else, also `targetId` and the result, and can delete the vote.

The meaning of each step is in [penalties](penalties.md).

### Documents outside a party

| Path | Fields | Read | Write |
|---|---|---|---|
| `users/{uid}/parties/{code}` | `code`, `name`, `mine`, `left` | that person | that person |
| `blocks/{uid}` | `ids`: up to 200 people | that person | that person |
| `reports/{id}` | `by`, `party`, `kind` (`post`, `comment`, `member`), `target`, `author`, `reason`, `note`? (200), `excerpt`? (120), `ts` | nobody in the app | any signed-in person, create only |
| `telemetry/{id}` | `uid`, `sid`, `v`, `n`, `at`, `exp`, `data` (24,000) | nobody in the app | about oneself, create only, one a minute |
| `telemetry_state/{uid}` | `last`: the server's time of the last report | nobody in the app | together with a `telemetry` document |

The last two belong to [usage reports](usage-reports.md).

## How it is put together

### Backends

`S.backend` is one object with the same methods wherever the app runs, so the rest of the code doesn't need to know which database is behind it.

| Methods | `makeCloud(db)` | `makeLocal()` |
|---|---|---|
| `loadParty`, `saveParty`, `patchParty`, `deleteParty`, `arrayAdd`, `arrayDel` | Firestore, or the claude.ai database | `localStorage`, one key per collection, for example `rcpt:l:ABCDE` |
| `saveMember`, `addEntry`, `deleteEntry`, `setFlags` | the same | the same |
| `setReaction`, `setReactions`, `addComment`, `setComments` | one entry at a time. The plural forms replace a whole document and are used by the demo team | rewrites the whole collection |
| `savePunishment`, `patchPunishment`, `clearPunishment`, `addSeason` | the same | the same |
| `watchParty`, `watchMembers`, `watchLog`, `watchFlags`, `watchPunishments`, `watchSeasons`, `watchReactions`, `watchComments` | live listeners. Each returns a function that stops it | calls back when a key changes, in other tabs too |
| `getMedia` | reads `media/{postId}` | missing |
| `watchReactionsFor`, `watchCommentsFor` | hosted site only: up to 30 posts per listener | missing |
| `loadBlocks`, `saveBlocks`, `saveReport` | Firestore | do nothing |

`mode` is `cloud` or `solo`. Code checks whether an optional method exists before using it.

`firestoreShim` wraps Firestore for `makeCloud`:

| Function | What it does |
|---|---|
| `set`, `update` | Remove undefined fields first, because Firestore refuses them. `update` changes nested entries one by one (`ballots.<uid>`) and leaves the others alone |
| `mergeSet`, `deletePath` | Add or remove one person's reaction |
| `arrayUnion`, `arrayRemove` | Add or remove one item of a list. Removing needs an exact match |
| `setAll` | Writes several documents, all or none. Used for a post with its full photo, and for a usage report with its time marker |

The claude.ai database has none of the last five. There `makeCloud` reads, changes and writes back, so two people who change the same thing at the same moment can lose one change.

### What is watched

`startWatchers` opens listeners for the party, members, posts, voids, penalties and seasons. On the hosted site `makeWindow` watches reactions and comments only for the posts that can be on screen: the newest ones (`S.feedLimit` plus 40), this week's, and the person's own from the last 30 days. Penalty proof (`pun-…`) isn't in that list, so its reactions and comments load only after the person adds one there (see [posts and media](posts-and-media.md)). Listeners aren't restarted when one fails. `S.syncError` is set, and Home shows "Can't load the latest updates" with a reload button. Pulling down to refresh also starts them again (`refreshNow`).

### Cleaning what comes in

A modified copy of the app could store odd data within the rules, and documents from before the current rules may exist. Each read is therefore cleaned, and all text is escaped with `esc` when it goes into the page.

| Function | What it guarantees |
|---|---|
| `SAFE_ID`, `WEEK_KEY` | Ids contain only letters, digits, `_` and `-`. Weeks look like `2026-W51` |
| `str`, `num`, `optNum`, `dataUri`, `isPhotoUri` | Text is cut to length, numbers are held in range, pictures are `data:` addresses of the right kind |
| `cleanMember`, `cleanEntry`, `cleanPunishment` | A usable object, or nothing. Posts without a valid id, member, week or time are dropped |
| `cleanParty` | Safe known fields and the first 150 valid tasks and 60 valid penalties. Unknown fields are kept |
| `cleanFlags`, `cleanReactions`, `cleanComments`, `cleanSeasons` | Only well-formed entries. Only the app's five emoji. Only the champion of a season |
| `reactionsFromStored`, `reactionsToStored` | Convert between the stored shape (person first) and the screens' shape (emoji first). The older emoji-first documents can still be read |

Content that can't be decoded doesn't stop the app. A video that isn't valid shows nothing, and a screen that can't be drawn shows a reload button.

### The page itself

`build.mjs` adds a Content-Security-Policy, a list of addresses the browser may load from. It allows scripts only from the site and from the Google hosts Firebase needs. Inline scripts don't run. `firebase.json` adds the headers `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and `Permissions-Policy`.

### What stays on the device

`localStorage` holds these keys. Nothing in them is trusted by the server.

| Key | Content |
|---|---|
| `rcpt:self`, `rcpt:session`, `rcpt:accounts`, `rcpt:name` | Current id, "logged out" mark, profiles used on this device, last display name |
| `rcpt:parties` or `rcpt:parties:{uid}`, `rcpt:lastParty`, `rcpt:lastParty:{uid}` | The person's parties (up to 20) and the one to open first |
| `rcpt:blocked:{uid}`, `rcpt:photo:{uid}` | Copies of the block list and the profile photo |
| `rcpt:draft:{uid}:{code}` and `…:photo` | A post being written, kept for three days |
| `rcpt:seen:`, `rcpt:actseen:`, `rcpt:storyseen:`, `rcpt:welcomed:`, `rcpt:nudge:` followed by the code | What was already seen or dismissed |
| `rcpt:invite`, `rcpt:invite-from` | An invite link that is waiting for sign-in |
| `rcpt:theme`, `rcpt:prefs`, `rcpt:lock` | Appearance, switches, app lock |
| `rcpt:dx`, `rcpt:dxnext`, `rcpt:dev`, `rcpt:ftue` | Unsent usage reports and statistics, and a random id for the device |
| `rcpt:clearcache` | Tells the next start to wipe the Firestore cache |

## Offline use

- Firestore keeps a copy of the party on the device (`enablePersistence`). A party that was opened before opens quickly, and unchanged data isn't downloaded again. Private windows do without it.
- Changes made offline are shown at once and wait in Firestore's own queue, also across a restart. A post says "Sending…" until the server has it, though not after a restart. A bar under the header says that the person is offline.
- A save that waits doesn't fail, so no error appears. If the rules refuse it later, the change disappears, with a message if the app is still open.
- The service worker (`assets/sw.js`), a script the browser runs between the page and the network, asks the network first and falls back to its copy of the site's own files. It isn't registered in the iPhone app or with the emulators.
- The cache belongs to whoever was signed in. After logging out or deleting an account the page reloads and the next start wipes it (`clearCacheAndReload`).

## Deletion

| What | Who | What goes | What stays |
|---|---|---|---|
| A post | its author, in the app; the rules also let the creator | the post, its comments, reactions and full photo (`deleteEntry`) | a void mark on it |
| A comment | nobody, one at a time | | |
| Leaving a party | a member | the party disappears from their list. `users/{uid}/parties/{code}` is kept with `left: true` | their membership, profile and posts |
| A party | the creator | first `deleted: true`, so that everyone with it open is told, then every document, 25 at a time, members last, then the party | reports about it. Other people's lists, until their app next tries to open it |
| An account (`deleteAccount`) | the person, once they own no party | posts, penalty videos and memberships in every party they are in or have left, their party list, and the login | comments and reactions on others' posts, nominations and ballots, their comment on a penalty, names in past penalties and seasons, the block list, reports and usage reports |
| Usage reports | the site's owner | reports older than 90 days, whenever an admin command that reads usage reports runs | |

## Why it is this way

- **Two checks, in the rules and on reading.** Before the audit in commit `a8e7bc1`, a member could store a post whose id or picture address ended up as code in other people's pages. The rules now fix the fields of every document and limit the size of most. The cleaning functions also cover data from before that.
- **Each person writes only their own entry.** Two people reacting, commenting, adding a task or nominating at the same moment used to overwrite each other (same commit).
- **Reactions are stored by person.** The rules can then compare the changed keys with the person's id.
- **Posts are split in two documents, and few reactions are watched.** Opening a party used to read every photo, reaction and comment. That allowed about 135 openings a day on the free plan (commit `fa355d1`).
- **Leaving keeps a hidden note**, so that deleting an account can still find the party (commit `a8e7bc1`).
- **The party is marked as deleted first**, so that other members see an explanation and not a feed that empties by itself (comment at `deleteParty`).
- **Usage reports can't be read from the app**, not even by their sender (commit `b6d97ee`). The same goes for reports about people and posts.

## Where it differs from what is intended

- **Deleting an account can be blocked for good.** If a party on the person's list was deleted by its creator, `deleteAccount` can't read its posts, reports "Couldn't remove your posts" and stops. A party they had left isn't shown in the app, so they can't remove it.
- **An account is checked for a recent sign-in last.** Firebase may refuse to delete a login that is too old. The posts are already gone by then, and the person is on the setup screens, where logging out and deleting the account don't work (see entries 2 and 3 in the [backlog](../BACKLOG.md#fix-first)).
- **An interrupted party deletion may be impossible to finish.** If it stops after the creator's own member document is gone, trying again is refused, because marking the party as deleted needs membership.
- **Points, weeks and limits aren't checked by the server.** A modified app can post up to 100 points, for any week, as often as it likes, which changes finished weeks too.
- **The vote is secret on the screen only.** Every member's phone receives all ballots. Any member can also write the result directly or delete the vote.
- **A creator can switch `demo` on** for a party with real members, and can then write votes, reactions and comments in their name.
- **A missing id passes the check.** `SAFE_ID.test(undefined)` is true, because the value is turned into the text "undefined". `cleanParty` then returns no `code` if the stored field is missing, and prefers a stored `code` over the document's id. The rules don't compare the two.
- **Lists are checked by length only.** The rules can't look inside `customTasks` and `punishmentPool`. Any member can empty them.
- **A removed member can come back.** The app has no button to remove someone. If the site's owner does it, the code still lets them in, and it can't be changed.
- **Logging out while offline loses waiting changes,** because the cache with the queue is wiped at the next start.
- **There is no limit on how much one person writes,** apart from usage reports. App Check for Firestore would reduce scripted abuse. It is a setting in the Firebase console, so the repository can't show whether it is on.

## Tests

| Suite | Covers |
|---|---|
| `npm run test:rules` | 100 checks on `firestore.rules`, with allowed and refused cases |
| `npm run test:safety` | A party full of hostile data: what is kept, and that every screen still draws without it becoming markup |
| `npm run test:e2e` | Several people on the real app script and rules: simultaneous changes, failed saves, deleting parties and accounts |
| `npm run test:pictures` | Split posts, the watched window of reactions and comments |
| `npm run test:artifact` | The same app on a plain document database |

All but the last need Java for the Firestore emulator. Not covered: the offline cache and its queue, the service worker, App Check, and deleting an account when one of its parties no longer exists.

## Changing it

- **Adding a field** takes a change in the rules (`hasOnly` refuses unknown fields), in the matching `clean…` function (all but `cleanParty` drop unknown fields), where it is written, in both backends if it needs a new method, and in `tests/rules.test.mjs`. If it is personal, update `assets/privacy.html`.
- **Rules and app are published together** by `npm run deploy`, but open tabs keep running the old app. New rules have to accept what the previous version writes.
- **Whole documents are written back** by `saveMyProfile`, `startVoting`, `finalizeVote` and `reopenVote` from the cleaned copy in `S`. A field that cleaning drops is removed from the stored document at that moment.
- **Delete in the right order.** A member may delete a post's comments, reactions and photo only while the post exists (`ownsLogEntry`).
- **Don't change `isoWeekKey`, `hashStr` or `mulberry32`.** Stored weeks, avatars, challenges and the draw for last place depend on their results.

Related: [architecture](../ARCHITECTURE.md), [accounts and parties](accounts-and-parties.md), [posts and media](posts-and-media.md), [penalties](penalties.md), [usage reports](usage-reports.md), [setup guide](../SETUP.md).
