# Posts and media

A post says that a member finished a task. It carries proof, which is a photo or a short clip, and it earns the task's points. This document covers making a post, how its picture is stored and loaded, the feed, and everything people can do with a post afterwards.

All of the code is in `podium-or-penalty.html`, mostly under the headings "mutations", "photo capture", "video", "post pictures", "Home", "the feed post", "sheets" and "reporting and blocking". The server side is `firestore.rules`.

The app runs in three modes, and some limits differ between them:

- **Hosted**: the website and the iPhone app, with Firestore as the database. `HOSTED` is true.
- **claude.ai**: the page opened inside claude.ai as an artifact (a page that claude.ai hosts), with the database claude.ai provides.
- **Solo**: no database. Everything is in the browser's localStorage.

## How it works

### From the plus button to a saved post

```mermaid
flowchart TD
  A["Plus button: openComposer"] --> B{"Saved draft?"}
  B -->|"no"| C["Sheet type create: picture strip and task list"]
  B -->|"yes, task still available"| E["Sheet type log: picture, task, caption, Post"]
  B -->|"yes, no usable task"| C
  C -->|"add a photo or clip"| C
  C -->|"pick a task, or make a new one"| E
  E -->|"Change"| C
  E -->|"add a photo or clip"| E
  E -->|"Post: commitEntry"| F["Post is on Home, marked Sending"]
  F -->|"saved"| G["Toast with your new rank"]
  F -->|"refused"| E
```

The sheet offers the picture first, then the task, then the caption. The picture and the task can be chosen in either order: picking a task keeps the picture and caption, and "Change" goes back to the list with both kept. The Post button stays disabled until there is a picture and reads "Add a photo or video to post".

The task list shows up to three recent tasks, then all tasks by category. Category chips filter it, and the search field at the bottom matches task and category names. A party without tasks gets a short form instead ("What did you do?"), so the first post doesn't need a visit to the settings. "New task" opens the same form above the list.

When Post is pressed, `commitEntry`:

1. Refuses a post without a picture, or for a task that is at its limit.
2. Builds the entry and puts it at the top of `S.log`, so scores and the feed change at once.
3. Moves to Home, sorted by Latest, scrolled to the top.
4. Saves the post. On the hosted site it first makes a thumbnail.
5. Shows "Posted. Up to #2", "Posted. You're #1" or similar. If the save fails, the post is taken off the screen and the sheet reopens with the picture and caption.

### Photos

The Photo button opens a file input with `capture="environment"`, which asks a phone for its rear camera. Desktop browsers show a file picker. `readPhoto` draws the picture on a canvas at a smaller size and exports a JPEG as a data URI (the file as text, which can be stored in a database field). Redrawing it also drops the location and other details saved inside the original file.

### Clips

The Video button appears only if the browser can record a canvas (`videoMime` returns a format). `processVideoFile` plays the chosen file and records a square copy of it with `MediaRecorder`. It works in real time and makes up to three attempts at falling bitrates until the result fits, so an 8-second clip can take up to 24 seconds. The sheet shows a progress bar. The recording has no sound. A still from near the start becomes the post's photo.

### How a picture is stored and loaded

On the hosted site a post is two documents, written in one batch: the post with a small square thumbnail, and the full photo or clip beside it.

```mermaid
sequenceDiagram
  participant P as Poster
  participant D as Firestore
  participant F as Friend
  P->>P: makeThumb
  P->>D: batch write: log entry with thumb, media document with photo and video
  D-->>F: watchLog: the entry with its thumb
  F->>F: postMedia shows the thumb, blurred
  F->>D: ensureMedia, when the post is near the screen
  D-->>F: full photo and video
  F->>F: redraw with the full picture
```

`loadVisibleMedia` runs after every draw and on scrolling. It looks for pictures marked `data-pending` that are between 600 px above the screen and 900 px below it. Fetched pictures stay in `S.media` until the person leaves the party or closes the page. A failed fetch is tried again no sooner than 15 seconds later. The poster's own device has the full picture from the start and doesn't fetch it during that visit.

If no thumbnail can be made, the post is saved the original way, with the photo inside it. Posts from before the split look like that too and still work. claude.ai and solo mode always use one document.

### Profile photos

A profile photo is separate from posts. `startCrop` opens a round window in which the picture can be moved and zoomed, and `cropToUri` turns the part inside it into a 192-pixel JPEG, with the quality lowered until it is under 30,000 characters. It is saved in the member's own document as `avatarPhoto` and kept on the device (`rcpt:photo:<uid>`) for the next party the person joins.

### Home and the feed

From top to bottom `viewHome` draws your scorecard, at most one notice, the people strip, the Latest / Top posts switch and the posts.

- **Latest** mixes posts and penalty proof, newest first. Penalty proof is pinned to the top for 72 hours. Twenty items are shown and "Show more posts" adds twenty.
- **Top posts** lists this week's 20 best: most points, then most people reacting, then newest.
- **People strip (stories)** shows every member in this week's order; a party of one has no strip. A green ring means a post with a picture in the last 24 hours that this device hasn't opened. Tapping it opens that member's newest post in the photo viewer. Without a ring the tap opens the profile, or the post sheet if it is you.

On a post, a single tap opens a photo in the viewer and pauses or plays a clip. A double tap (within 320 ms) adds a heart and never removes one. Clips play muted when at least 60% of them is in view, unless "autoplay" is off in Settings.

### Reactions, comments and activity

There are five reactions (`REACTION_EMOJI`). The heart has its own button and the other four are behind the smiley. A person can use several on one post. The number beside the heart counts everyone who reacted with any emoji, as does "Liked by".

Comments open in a sheet. They are only ever added to: a comment can't be edited or deleted on its own.

The bell opens the Activity sheet: the 40 latest reactions and comments by others on your posts and penalty proof. One person's emoji on one post are one line. The number on the bell counts items newer than the last time the sheet was opened on this device. A tap opens the post's picture. A dot on the Home tab means that the newest item in the feed is by someone else and arrived after your last visit to Home (`hasUnseenActivity`). While penalty proof is pinned, it counts as the newest item, so later posts don't show the dot. There are no push notifications.

### Removing, voiding, reporting

- **Editing** isn't possible. The rules refuse every update to a post.
- **Deleting** your own post: Profile, More, My posts, which lists this week's posts. One tap deletes it, with its comments, reactions and full picture. There is no confirmation. Old posts without a picture also have a Delete button under Standings, Posts.
- **Voiding** is for the party's creator only: Standings, Posts, Void. The post stays visible with a "Void" stamp and no longer counts for points, streaks or task limits. It is also left out of stories, Top posts, the profile grid and the bell. It can be undone.
- **Reporting and blocking** exist only on the hosted site. The three-dot menu on someone else's post (or pressing and holding the post for about half a second) offers "Report this post", "Report" the person and "Block". Comments have a flag button, and profiles have Report and Block. Reports go to a collection that nobody can read from the app; the owner lists them with `npm run admin -- reports` (see [ADMIN.md](../ADMIN.md)).

## How it is put together

| Function | Responsibility |
|---|---|
| `openComposer`, `composerSheet`, `composerMedia`, `taskRow`, `quickTaskForm` | open and draw the post sheet |
| `draftSync`, `draftLoad`, `draftClear` | write, read and remove the draft on this device |
| `freqCapReached`, `freqWaitMessage`, `freqBadge` | task limits: is it reached, when it opens again, the label |
| `readPhoto`, `processVideoFile`, `recordClip`, `makeThumb` | turn a chosen file into data URIs of the right size |
| `commitEntry`, `removeEntry`, `toggleVoid`, `toggleReaction`, `addComment` | change the screen, save, undo if it fails; all go through `saved` |
| `addEntry`, `getMedia`, `deleteEntry`, `setFlags`, `setReaction`, `addComment` in `makeCloud` / `makeLocal` | the database calls |
| `thumbOf`, `fullOf`, `ensureMedia`, `loadVisibleMedia`, `entryLike` | choose and fetch the small or full picture |
| `makeWindow` | watches reactions and comments only for posts that can be on screen |
| `viewHome`, `combinedFeed`, `topPlays`, `peopleStrip`, `feedPost`, `postMedia`, `spotlightPost` | the feed |
| `renderLightbox`, `commentsSheet`, `activityItems`, `activityUnseenCount` | viewer, comments, bell |
| `postMenuSheet`, `reportFor`, `sendReport`, `setBlocked`, `loadBlocks` | reporting and blocking |

The buttons are handled in `onClick` by their `data-act` name, such as `pick-photo`, `pick-task`, `confirm-log`, `photo-tap`, `react`, `comment-send`, `del-entry` and `toggle-void`. The file inputs are handled in the `change` listener.

### State on screen (`S`)

| Field | Meaning |
|---|---|
| `modal` | the open sheet: `{ type: "create" }` without a task, `{ type: "log", task }` with one |
| `draftPhoto`, `draftVideo`, `draftNote` | the picture (or a clip's still), the clip, the caption |
| `draftBusy` | `null`, or a number while a clip is being processed; setting it to `null` stops the recording |
| `log`, `media` | all posts, newest first; full pictures by post id, as `{ photo, video }` or `{ failed: time }` |
| `reactions`, `comments`, `flags` | by post id; reactions as `{ emoji: { uid: time } }` |
| `feedSort`, `feedLimit`, `lightbox`, `blocked`, `report` | feed settings, the post in the viewer, blocked ids, the report being written |

### On this device (localStorage)

| Key | Content |
|---|---|
| `rcpt:draft:<uid>:<code>`, and the same with `:photo` | `{ task, note, at }` and the picture; ignored and removed after three days |
| `rcpt:storyseen:<code>` | time of the newest post opened, per member |
| `rcpt:actseen:<code>` | when the Activity sheet was last opened |
| `rcpt:seen:<code>` | when Home was last shown, for the dot on its tab |
| `rcpt:photo:<uid>` | the profile photo for the next party |
| `rcpt:blocked:<uid>` | a copy of the blocked ids |

### In the database (below `parties/{code}` unless noted)

| Path | Fields |
|---|---|
| `log/{id}` | `memberId`, `memberName`, `avatarSeed`, `avatarColor`, `taskId`, `taskName`, `points`, `category`, `note`, `weekKey`, `ts`, and `thumb` with optional `vid: true`, or `photo` with optional `video` |
| `media/{id}` | `photo`, optional `video` |
| `flags/{id}` | `voters: { <creator's uid>: time }` |
| `reactions/{id}` | `{ <uid>: { <emoji>: time } }` |
| `comments/{id}` | `items: [{ id, authorId, authorName, text, ts }]` |
| `punishments/{period}` | penalty proof in `footage: { by, name, note, photo, video, ts }`; its feed id is `pun-<period>` |
| `/blocks/{uid}` | `ids`, at most 200 |
| `/reports/{id}` | `by`, `party`, `kind`, `target`, `author`, `reason`, `ts`, optional `note` and `excerpt` |

The task name, points and category are copied into the post, so changing or removing a task doesn't change old posts.

## Rules and edge cases

| Limit | Hosted | claude.ai and solo |
|---|---|---|
| Photo, longest side | 1080 px | 900 px |
| Photo size, in data URI characters | aims for 220,000 | aims for 118,000 |
| Clip length and size | 8 s, 480 px square | 5 s, 360 px square |
| Clip plus its still | 600,000 | 205,000 |
| Thumbnail | 220 px square, 30,000 at most | not used |

- `firestore.rules` accepts up to 250,000 characters for a photo, 700,000 for a clip and 30,000 for a thumbnail. It also requires proof: a post needs a photo inside it, or a thumbnail plus a media document in the same write.
- Captions and comments hold 240 characters (the rules allow 300). A post holds 200 comments.
- **Task limits** are per calendar day (1 to 5), per week from Monday (1 to 7), or a waiting time in hours or days. Days and weeks follow the member's own clock. Voided posts don't count. A task made in the post sheet has no limit and is worth 1 to 50 points.
- **Drafts** are kept while the sheet is open, so they survive a reload. Closing the sheet or posting removes them. A clip isn't kept, because its still would be posted as a plain photo; the task and caption are.
- **Offline on the hosted site**, the save waits in Firestore's local queue. The post says "Sending…" and a bar says you are offline. The queue survives a restart if the browser allows Firestore's local copy, but after a restart the post no longer says "Sending…". The rules refuse a post that arrives more than three days after it was made.
- **Reactions and comments** on the hosted site are watched for the newest posts (the feed limit plus 40), this week's posts and your own from the last 30 days, in groups of 30. Once 24 listeners are open the next addition starts over with full groups.
- **Blocking** hides a person's posts from the feed, their comments, and their penalty proof. It is private, and they still see you. Points and standings don't change.

## Why it is this way

- **Proof is required** since commit `c0035e4`, in the button and again in `commitEntry`. Older posts without a photo were left alone, so the code still handles them.
- **Two documents per post** (`fa355d1`). Opening a party used to read every full photo, reaction and comment ever made. On the free plan's 50,000 reads a day that allowed about 135 opens a day for everyone together.
- **Clips are re-encoded in the browser** because pictures live inside database documents: 256 KiB at most on claude.ai (`9b1a08e`) and 1 MiB in Firestore (`01fca49`).
- **Reactions are stored by person and comments are only appended** (`a8e7bc1`). Two people acting at the same moment used to overwrite each other.
- **The screen changes first and is put back if saving fails** (`a8e7bc1`). Failed saves used to disappear without a message.
- **"Last seen" times on the device** drive the dot on the Home tab, which was added in place of push notifications (`bdcf7b0`). Those need a paid plan (`bf5b2e5`). The bell works the same way.
- **Reporting and blocking** were added because Apple requires them for content made by users ([APPSTORE.md](../APPSTORE.md), section 2.3).
- **A post's comments, reactions and media are deleted before the post**, since the rules look up the post to see whose it is.

## Where it differs from what is intended

Faults:

- **The photo viewer shows the thumbnail on the hosted site.** `renderLightbox` uses `thumbOf`, which prefers the small picture even when the full one has been fetched. It should show the full photo, and the feed does. Since the feed crops to a square, the rest of a photo can't be seen anywhere.
- **Reactions and comments on penalty proof don't load on the hosted site.** `makeWindow` only watches ids in `S.log`, and penalty proof isn't there. They appear after you react or comment yourself, and they are missing from the bell.
- **Clips start over whenever the screen is redrawn**, for example when a friend reacts. A clip you paused plays again. Every draw replaces the whole page; [UI-REWORK-PLAN.md](../UI-REWORK-PLAN.md) (section 8) planned smaller updates, which aren't built.
- **A report on a comment quotes the author's latest comment** on that post, which may not be the one that was flagged.
- **Blocking has gaps.** A blocked person still appears in the people strip, where their new post can be opened, in your activity, and their profile still shows all their photos. Unblocking on one device is undone by another device that still has the old list.
- **Text in the "New task" form is lost** when the sheet redraws, for example after adding a photo.
- **Some ways into the sheet ignore the draft** (your own picture in the strip, and the tutorial's post button), and closing the sheet then deletes it.
- **If a task reaches its limit while the sheet is open**, pressing Post shows the limit message, but the picture, the caption and the draft are already gone. The sheet stays on screen until the next redraw, and a second press of Post reports an error.
- **A penalty photo or clip is lost if saving it fails.** Only ordinary posts are handed back.

Limits and missing parts:

- Task limits and points are checked only in the app. The rules accept any points from 0 to 100 and any number of posts.
- Only this week's posts (and old ones without a picture) can be deleted, and there is no confirmation. The rules let the creator delete any post, but there is no button for it.
- Posts can't be edited. Comments can't be deleted or edited.
- Penalty proof has no report menu.
- Clips have no sound, although the iPhone app's microphone text says sound is recorded.
- The plan asked for photos in their own shape (up to 4:5), a way to choose a photo from the library, and placeholders while loading. Photos are square in the feed, the buttons ask for the camera, and there are no placeholders apart from the blurred thumbnail.

## Tests

| File | Covers |
|---|---|
| `tests/pictures.test.mjs` | two documents per post, fetching, retry, old posts, deleting, the window of watched posts |
| `tests/logic.test.mjs` | the post sheet, drafts, "Sending…", task limits, reporting and blocking |
| `tests/units.test.mjs` | limit labels, the wait message, the crop maths for profile photos |
| `tests/e2e.test.mjs` | posting, a refused save, voiding, simultaneous reactions and comments, a first task, penalty proof |
| `tests/rules.test.mjs` | what the database accepts for each document above |
| `tests/safety.test.mjs` | hostile data in posts, reactions and comments |
| `tests/artifact.test.mjs` | the same actions in claude.ai mode |

`npm test` runs all of them. `npm run test:logic` and `npm run test:units` need no emulator; `npm run test:pictures` starts the Firestore emulator (which needs Java).

Not covered: `readPhoto`, `makeThumb`, `processVideoFile` and `recordClip`, because the test browser has no canvas (the tests stand in for the results). Also not covered: autoplay, single and double taps on a picture, opening a story, and the order of Top posts. The test for the photo viewer passes in spite of the fault above, because it finds the full photo in the feed behind the viewer.

## Changing it

- Picture sizes are set in `readPhoto`, `makeThumb`, `processVideoFile` and the constants `MAX_VIDEO_SECS`, `VIDEO_PX` and `MEDIA_BUDGET`. They must stay below the limits in `firestore.rules`. Text lengths are cut in `cleanEntry` and limited in the rules. A new field on a post must be added to `validEntry` in the rules and to `cleanEntry`, or it is refused or dropped.
- Use `thumbOf` for small pictures and `fullOf(e).photo` for large ones. `fullOf` keeps `thumb`, so `thumbOf(fullOf(e))` is still the small one.
- A new way to change a post should go through `saved`, with an undo function and a plain message.
- After changing `S.draftPhoto`, `S.draftNote` or the chosen task, call `draftSync`. Open the sheet with `openComposer`, so that a draft is restored.
- Penalty proof looks like a post (`pun-<period>`) but isn't in `S.log`. Check it separately in anything that walks the log.
- `feedPost` is drawn again on every change. Keep state in `S`, since anything set on a page element is lost.

Related: [scoring and standings](scoring-and-standings.md) for points, weeks and how task limits are counted, [penalties](penalties.md) for the vote behind penalty proof, [accounts and parties](accounts-and-parties.md), [architecture](../ARCHITECTURE.md), [design rules](../DESIGN.md), and [first-time statistics](../FTUE.md) for the events the post sheet sends.
