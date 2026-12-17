# Choose a task now, add the photo later

**Status: not built.** Today a post is made in one go: the post sheet needs the photo before it can be sent, and closing the sheet discards the task that was chosen.

Everything from "What it should do" on is a proposal. The current behavior is described in [posts and media](../design/posts-and-media.md).

## The problem

Someone decides in the morning to go for a run. The app has no place for that decision.

- The button in the post sheet stays disabled without a picture ("Add a photo or video to post", `composerSheet`). `commitEntry` refuses a post without one, and so does `hasProof` in `firestore.rules`.
- `closeModal` calls `draftClear` for the post sheet. A chosen task and a typed caption are gone, without a question.
- The existing draft doesn't help. It is a safety net for a reload or a crash while the sheet is open. There is one per person and party, and it ends after three days.
- On a phone the Photo button asks for the rear camera (`capture="environment"`), so a picture taken earlier with the camera app usually can't be chosen. The person has to remember to open Receipts while they are doing the task.

How often this happens isn't known; see [How to measure it](#how-to-measure-it).

## What it should do

1. Tap +, then a task. Without a picture, the sheet shows a second button above the disabled one: "Add the photo later".
2. A tap closes the sheet. The message says "Saved. You'll find it on Home".
3. Home shows a short list titled "Planned", with "Only you see this". Each row has the task, when it ends, the points and a button "Add photo".
4. "Add photo" opens the post sheet with the task and the caption already filled in. From there everything works as now.
5. When the post is sent, the row disappears.
6. A planned task ends at midnight. A tap on the row opens a small sheet in which it can be kept until the end of the week instead, or removed.

A planned task earns nothing and reserves nothing. Points, week and time come from the moment of posting, as for every other post. Missing one has no consequence, and nobody is told.

### What others see

Nothing. A planned task isn't a post: it isn't in the feed, the standings, the people strip or the activity list, and the first version doesn't send it anywhere. Showing plans to the party is an [open question](#open-questions).

### When it ends

| Kept until | Ends | On Home after that |
|---|---|---|
| "Today" (the default) | The next midnight on this phone | The row stays for one more day as "Planned for yesterday". "Add photo" still works |
| "This week" | Monday 00:00 (`weekEndsAt`) | The row stays until Tuesday 00:00 as "Planned for last week" |

The extra day is for a task finished at 23:50 and photographed at 00:05. The post then counts for the new day or the new week, because that is when it was made. The app never backdates it.

### How it relates to drafts

| | Draft (exists) | Planned task (new) |
|---|---|---|
| Made | automatically, while the post sheet is open | by pressing "Add the photo later" |
| Holds | task, caption, photo | task, caption |
| How many | one per person and party | up to five per person and party |
| Ends | when the sheet is closed, the post is sent, or after three days | when the post is sent, when it is removed, or a day after its end |

If both exist, the draft comes first, because it may hold a picture that can't be taken again. "Add photo" on a row then opens the draft with the message "Draft restored", and the row stays for later. Opening the sheet from a row writes a draft as usual, so a reload while the camera is open loses nothing. Closing that sheet discards the draft and keeps the row.

### Task limits

- Planning doesn't use up a limit. `freqCapReached` counts posts only, and that stays so.
- A task at its limit can't be planned, because it can't be chosen in the sheet either (`taskRow`).
- The limit is checked again when the sheet is opened from the row and when Post is pressed. A row whose task has reached its limit shows "Done today", "Done this week" or "Cooling down" in place of the button, the words `taskRow` uses.
- A task can be on the list once. Posting it through + also removes the row.

## Screens and states

All parts use existing components from [DESIGN.md](../DESIGN.md). No new colors or sizes.

**Post sheet, task chosen** (`composerSheet` with `m.task`)

| State | Bar at the bottom |
|---|---|
| No picture | Caption, "Add the photo later" (`.btn ghost wide`), "Add a photo or video to post" (disabled) |
| Clip being processed, or picture added | As now, without "Add the photo later" |
| Task already planned | The hint "This is already on your list" in place of "Add the photo later" |
| Five tasks planned | The button stays. A tap says "You can plan 5 tasks at a time" |

**Home** (`viewHome`): a `.card` with a `.list`, between the notice and the people strip. It isn't a second notice, and its buttons are `.btn ghost sm`, so the screen keeps at most one filled accent button.

| State of a row | Second line | Button |
|---|---|---|
| Ends today | "Today · +12 pts" | "Add photo" |
| Under 3 hours left | "2h left today · +12 pts", in `--warn` | "Add photo" |
| Ends this week | "This week · +12 pts" | "Add photo" |
| Ended | "Planned for yesterday · +12 pts", in `--text-3` | "Add photo" |
| Task at its limit | "Done today" | none |
| Task no longer on the party's list | "No longer on the task list" | "Remove" |

Rows are sorted by their end, then by when they were added. Without planned tasks nothing is drawn. The list also appears offline.

**Sheet for one row** (new `S.modal.type`: `later`): title is the task's name. A `.seg` with "Today" and "This week", then "Add photo" and "Remove". "Remove" acts at once and says "Removed from your list".

## How it would be built

### On the device

A new `localStorage` key, `rcpt:later:<uid>:<code>`, next to the draft. It holds a list:

| Field | Type | Meaning |
|---|---|---|
| `id` | text | `rid()` |
| `task` | text | The task's id. Name, points and limit are read from `S.party.customTasks` when drawing |
| `name`, `note` | text, 60 and 240 | A copy of the name, for a task that has been removed since; the caption typed so far |
| `span` | `day` or `week` | What was chosen |
| `until`, `at` | numbers, ms | The end, worked out when it was chosen; when it was added |

### Functions that change

| Function | Change |
|---|---|
| `laterLoad`, `laterSave`, `laterAdd`, `laterDrop` (new) | Read, write, add with the checks above, and remove by id or by task. Reading drops entries more than a day past `until` and anything malformed. If storage fails, "Add the photo later" says "Couldn't save that on this device" and the sheet stays open |
| `laterList` (new) | Draws the card. Called by `viewHome` |
| `openComposer` | Takes an optional planned task. Uses it only if `draftLoad` returns nothing |
| `composerSheet`, `renderModal` | The new button and the new sheet |
| `commitEntry` | Removes the row when Post is pressed and puts it back in its undo function. It must not wait for the save: offline, a post stays "Sending…" for a long time, and the row would invite a second post |
| `onClick` | New actions `later-add`, `later-open`, `later-photo`, `later-span`, `later-drop`. `later-add` empties the sheet's state itself. If it went through `closeModal`, the visit would be recorded as `composer_abandoned` |
| `deleteAccount` | Removes the keys of this person |

This version needs no Firebase product, no rules and no paid plan. It works the same on the hosted site, on claude.ai and in solo mode. There is nothing to migrate.

**Optional, later: the same list on every device.** A private document `users/{uid}/later/{code}` with one field `items`, the list above. `firestore.rules` needs a new block next to `users/{uid}/parties/{code}`: only that person reads, writes and deletes it, `keys().hasOnly(['items'])`, at most five items. `deleteAccount` has to delete it. The free Spark plan is enough.

## Edge cases and abuse

- **Gaining points.** Not possible. A planned task never leaves the device, and the post still needs its proof.
- **The points change in between.** The current points count, and the row shows them.
- **The week changes while the app is open.** `checkWeekRollover` draws again, and the row turns into "Planned for last week".
- **A wrong clock or another time zone.** `until` is fixed when it is chosen. The row may then end earlier or later than expected. Nothing else depends on it.
- **Another phone or browser.** The list isn't there. The iPhone app and Safari also keep separate storage. Several people on one phone have separate lists, because the key contains the user id.
- **Left or deleted party.** `forgetParty` should remove the entry. It isn't shown either way.

## Privacy and cost

- The first version stores task names and captions on the device only. There is no cost per use and no request to the database.
- Usage reports already record the names of buttons. A button's `data-act` must not contain the task.
- If the list is synchronized, `assets/privacy.html` has to mention it under "What the app keeps". The cost is one read when a party is opened and one write per change.

## How to measure it

**Before building.** Usage reports record the screen `sheet:log` and the result `post`. Visits in which `sheet:log` was opened without a `post` after it give an upper limit for the need. First-visit statistics have `composer_abandoned` with the stage `task`, but they aren't in use yet, and that stage is also recorded when a picture had been added without a caption.

**After building.**

| What | Where |
|---|---|
| `dx("later", { a, span })` with `a` = `add`, `done`, `expired` or `drop` | Usage reports. Add a case to `describe` in `scripts/behavior.mjs`, and a line to [ADMIN.md](../ADMIN.md) |
| `later: true` on the existing `post` event, if the post came from a row | Usage reports |
| `task_planned`, phase Posting, at most 5, no properties | `server/ftue/catalog.mjs` and `FTUE_EVENTS`, see [FTUE.md](../FTUE.md) |

The feature works if a good part of the planned tasks is posted (`done` compared with `add`) and the share of `sheet:log` visits that end in a post doesn't fall. A fall would mean that people use the button to put off photos they would otherwise have taken.

## Tests to add

- `tests/logic.test.mjs`: adding, the limit of five, the same task twice, the end at midnight and on Monday, the extra day, a row for a removed task, a row at its limit, the draft coming first, closing the sheet keeps the row, posting through + removes it, a failed save puts it back, and storage that throws.
- `tests/e2e.test.mjs`: plan, reload, add the photo, post. Nothing about the plan reaches another member.
- `tests/safety.test.mjs`: hostile text in the stored list is escaped.
- `tests/ftue.test.mjs` already compares the two event tables. `tests/rules.test.mjs` changes only if the list is synchronized.

## Steps

1. The list on the device, the button, the card on Home, the sheet for a row with "Remove", and the end at midnight. Useful alone.
2. "Today" and "This week" in that sheet.
3. The events in the usage reports and the catalog.
4. Optional, after looking at the numbers: the same list on every device, and showing plans to the party.

## Open questions

| Question | Recommendation |
|---|---|
| Should the party see what someone has planned? | Not at first. It adds a kind of entry that has no proof, which the app has avoided since commit `c0035e4`. If the list is used, a choice per task "Show this to the party" can follow |
| End of the day or end of the week by default? | End of the day. It keeps the list short, and the week is one tap away |
| How many tasks? | Five. More would push the feed off the first screen |
| A reminder before midnight? | Not yet. Push notifications need a server and a paid plan (commit `bf5b2e5`). The amber "2h left today" is what the app can do alone |
| Should closing the sheet with a chosen task offer to keep it? | No. The button is visible in that state. A question on every closing would be in the way |

## Alternatives considered

- **A post without a photo that is completed later.** The rules forbid updates to a post and demand proof when it is created. Weakening both would let posts without proof into the feed and the standings.
- **Several drafts in place of one.** Drafts hold pictures of up to 220,000 characters, and browser storage is limited. Drafts also appear by accident, while a plan is made on purpose.
- **Storing the list in the party from the start.** It needs rules, a privacy text and a decision about visibility before anyone knows whether the list is used.
- **Choosing a photo from the library.** It solves a part of the problem, since the picture could be taken without opening Receipts. It is a separate, smaller change (remove `capture`, or add a third button) and weakens the proof, because old pictures could be used.
