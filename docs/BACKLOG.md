# Backlog

Known problems and planned features, in order of priority. The order follows three questions: does it harm people's data or the weekly game, then how many people meet it, then how much work it is.

Nothing here comes from a user's report. Everything was found by reading the code on December 17, 2026. The entries under "Fix first" were read a second time, and those marked (\*) were also confirmed by running the page's script in memory, without a database or a phone. Where a statement about a phone or a connection was not tried, the entry says so.

The list describes `main`. The published site is older (build `d123b45` of November 19), so a fix reaches people only after `npm run deploy`.

Unless another file is named, functions are in `podium-or-penalty.html`. "Rules" means `firestore.rules`.

[Fix first](#fix-first) · [Known bugs](#known-bugs) · [Limits and risks](#limits-and-risks) · [Missing pieces](#missing-pieces) · [Planned features](#planned-features) · [Parked or removed](#ideas-that-were-parked-or-removed) · [Demo and film tools](#demo-and-film-tools)

## Fix first

### 1. Personal details are in the repository

- **What happens:** The files and tests of the demo and the film contain names and contact details that may belong to real people, and so do older commits. Anyone who can open the repository can read them.
- **Where:** `demo/`, `film/`, `scripts/demo/`, the demo tests in `tests/`, the commit history.
- **Proposed fix:** Keep the repository private until this is done. Replace the names with invented ones, also in the folder name. Old commits keep the originals, so publish a fresh history.

### 2. An account often can't be deleted

- **What happens:** The privacy page promises deletion and Apple requires it. It fails in four ways:
  - (\*) A party on the person's list was deleted by its creator. The rules refuse to read its posts, and the app stops with "Couldn't remove your posts from …" every time. If the person had left that party, they can't clear it from their list either.
  - (\*) The person created their only party. They are told to delete it first. After that they are on the setup screens, and "Delete my account" exists only in Settings, inside a party.
  - Firebase wants a recent sign-in, but the app finds out at the last step, when posts and memberships are gone. The person is told to log out and try again, on a screen where logging out doesn't work (see 3) and deletion isn't offered.
  - The deletion of a party was interrupted after the creator's own member entry was removed. The rules then refuse every further attempt, and the party blocks the account.
- **Where:** `deleteAccount()`, `renderOnboard()`, `deleteParty` in `makeCloud()`, `isMember` in the rules.
- **Proposed fix:** When `loadParty()` succeeds and returns nothing, delete the note and skip the party. Check `user.metadata.lastSignInTime`, or ask for a fresh sign-in, before anything is deleted. Offer deletion on the start screen. Delete the creator's member entry and the party in one batch. Add end-to-end tests for all four.

### 3. Log out does nothing without a party

- **What happens:** (\*) On "Let's get started", "Log out" stores the log-out sheet in `S.modal`, but the setup screens draw only the photo-cropping sheet. A person without a party can't sign out. The sheet appears later, once a party is open.
- **Where:** `renderOnboard()`, action `open-logout`.
- **Proposed fix:** Let `renderOnboard()` draw the log-out and delete-account sheets as well. This is a small change and part of the fix for 2.

### 4. The week ends without a penalty

- **What happens:** (\*) The app says that whoever finishes last does a penalty. A vote can be opened only during the running week, and it names the person who is last at that moment, even after one post on Monday. If they catch up, they still owe the penalty. From Monday 00:00 nobody can open a vote for the finished week, and a vote that is still open disappears from the Penalty tab.
- **Where:** `openVote()`, `activeVote()`, `viewStakes()`, `checkWeekRollover()`.
- **Proposed fix:** Show last week's box until its penalty is decided, and take the person from the finished standings. [planned/weekly-close.md](planned/weekly-close.md) has the full design.

### 5. People who left still play

- **What happens:** Leaving only hides the party from the person's own list. Their member entry stays, so they collect 0 points a week and are likely to be last. They count in `memberCount()`, so "everyone has voted" is never reached and the half-the-members limits get harder. The creator has no button to remove them.
- **Where:** action `leave-party`, `forgetParty()`, `ranked()`, `lowScorer()`, `allVoted()`, `canStartVoting()`.
- **Proposed fix:** Mark the member entry as left, skip it in standings and vote counts, and let the creator remove a member. See [planned/member-management.md](planned/member-management.md).

### 6. Typed text is lost when the screen redraws

- **What happens:** Any change in the party, and coming back from another app, rebuilds the page. Text survives only in comment fields, in the focused field of a sheet, and in fields copied into `S`. It is lost in Edit profile, Add a task, the penalty list, a custom nomination, the comment on a result, the season name, the rows of suggested tasks and penalties, and all but the focused field of New task.
- **Where:** `render()`, the `input` listeners, `quickTaskForm()`, `taskReviewPanel()`, `voteBox()`, `viewYouEditProfile()`, `viewYouTaskList()`.
- **Proposed fix:** Before drawing, collect the value of every field the person has changed, and write it back if the same field still exists. The rows of suggested lists need a stable key for this. Choosing another number of tasks must read the rows first.

### 7. The photo viewer shows the small picture

- **What happens:** (\*) On the hosted site a tap on a photo opens the 220 px square copy, also after the full photo has been fetched. The feed crops to a square, so the rest of a photo can't be seen anywhere.
- **Where:** `renderLightbox()` uses `thumbOf(e)`, which prefers `e.thumb`.
- **Proposed fix:** Use `e.photo || e.thumb` there. Correct the check in `tests/pictures.test.mjs` as well: it searches the whole page and finds the full photo in the feed.

### 8. Reactions and comments on penalty proof don't load

- **What happens:** (\*) On the hosted site the proof of a penalty shows no reactions or comments until the person viewing it adds one. They are missing from the bell of the person who posted it.
- **Where:** `sync()` in `makeWindow()` collects ids only from `S.log`; proof has the id `pun-<period>`.
- **Proposed fix:** Add those ids in `sync()` and call `syncWindow()` when the penalties arrive.

### 9. Logging out offline discards waiting posts

- **What happens:** Posts made offline wait in Firestore's local copy. Logging out marks that copy for wiping, and the next start clears it together with the queue. The sheet says "Your party and posts will still be here." This follows from the code and was not tried.
- **Where:** `logout()`, `clearCacheAndReload()`, `clearPersistence()` in `loadFirebase()`.
- **Proposed fix:** Before logging out, wait a few seconds for pending writes, then say how many posts would be lost and ask.

## Known bugs

### Accounts and parties

| Problem | Where | Proposed fix |
|---|---|---|
| Deleting a party whose data can't be read (for example without a connection) says "That party was already gone" and removes it from the list, although it still exists | `deletePartyByCode()` | Tell a failed read from a missing party, and keep the entry after a failed read |
| Creating or joining a party shows no progress. A second tap on a create button makes a second party, and a failure between the two saves leaves a party without members | `finishCreate()`, `do-join` | Set a busy flag, disable the buttons, write party and member in one batch |
| Switching to a party that can't be loaded, or leaving when the next party on the list was deleted, leaves the app on "Connecting…" until a reload | `switch-to-party`, `leave-party`, `enterParty()` | Reset `S.switchingParty` on every failure. Load the next party before entering it |
| If no party can be reached, the person sees the start screen, as if their parties were gone | `onAuth()` | Show "Can't reach your party" with a retry button |
| Rejoining a party overwrites the bio, the title and the join date | `do-join`, `saveMember()` | Read the own member entry first and keep those fields |
| If the phone's passcode is removed while the app lock is on, the app stays locked until it is reinstalled | `unlock()`, `render()` | Offer logging out on the lock screen |
| Someone unblocked on one device is blocked again by another that has the old list | `loadBlocks()` | Use the account's list when it can be read |
| Errors after the Google redirect aren't shown | action `fb-google` | Call `getRedirectResult()` at the start |
| The sign-in form loses the password after every error, and both fields when the connection changes | `renderHostedLogin()` | Change only the button and the error text |
| "Start a party" flashes when the party arrives before the member list | `render()`, `startWatchers()` | Keep the loading screen until the members have arrived |
| "Delete this party" in Settings opens a page where the question is out of sight | `goto-delete-party`, `viewYouParty()` | Ask in a sheet |
| Back from Edit profile and from Party & tasks skips Settings | `you-back` | Keep a stack of pages |

### Posts and pictures

| Problem | Where | Proposed fix |
|---|---|---|
| For 72 hours after penalty proof is posted, new posts don't light the dot on Home, because the pinned proof counts as the newest item | `hasUnseenActivity()` | Compare with the newest item by time |
| A penalty photo or clip is gone if saving it fails | `confirm-footage`, `postFootage()` | Reopen the sheet with picture and caption, as `commitEntry()` does |
| Clips start again at every redraw, and a paused clip plays again | `observeVideos()`, `renderLightbox()` | Keep position and pause by post id and restore them |
| A blocked person still appears in the people strip, in Activity and, with all photos, on their profile. In Top posts their hidden post uses up a rank | `peopleStrip()`, `story-open`, `activityItems()`, `viewProfile()`, `topPlays()` | Skip blocked ids there |
| A report on a comment quotes the author's latest comment on that post, which may be another one | `reportFor()`, the `cm-flag` button | Pass the comment's id and store it in the report. The rules need the field too |
| Your own picture in the strip and the tutorial's post button open an empty post sheet although a draft exists. Closing the sheet then deletes the draft | `story-open`, `tut-post` | Call `openComposer()` |
| If a task reaches its limit while the sheet is open, pressing Post discards the picture and leaves a broken sheet | `confirm-log`, `commitEntry()` | Check the limit before clearing anything |
| A report that can't be sent loses what was written | `sendReport()` | Close the sheet after the save |
| A failed post still plays the success sound | `confirm-log` | Let `commitEntry()` return whether it worked |
| In the post sheet, messages cover the caption field | `#toast`, `.cmp-bar` | Show messages at the top while the sheet is open |
| The heart of a double tap disappears at the next redraw | `photo-tap` | Draw the heart outside `#app` |
| Deleting a voided post leaves its void mark in the database | `deleteEntry()` | Let the rules allow the author to delete the mark |

### Standings, challenges and badges

| Problem | Where | Proposed fix |
|---|---|---|
| Someone who joins late is listed with 0 points in weeks before they joined, and is last at once in the current week | `ranked()` | Leave out members who joined after the period. Decide on a rule for the first week |
| For an earlier week the notice in Standings says "last this week", and "Start vote" opens the current week's box | `stakesBanner()` | Use `weekLabel(sel)`. Show the button only where a vote can be opened |
| "Post tasks from 3 (or 4) different categories" is drawn for parties with fewer categories, so nobody can finish that week's challenges | `QUEST_DEFS`, `variety` | Return null below 3 categories and cap the goal |
| Adding a category can change the category challenge of this and past weeks, and phones can show different ones | `QUEST_DEFS`, `category`; `_questCache` | Save the week's challenges in the party once |
| Streak badges lock again when the streak ends | `iron_will` and `unstoppable` in `ACHIEVEMENTS` | Check the longest streak |
| A tied season names one champion, whoever comes first in the member list | `buildSeasonSnapshot()` | Save all tied members |
| A post in the first seconds of Monday can count for the old week | `commitEntry()` | Call `checkWeekRollover()` first |
| "Weeks won" counts different things on a profile and in Compare. "vs last week" compares with the last week that has posts | `weeksWon()`, `headToHead()`, `knownWeeks()` | Rename the second one and fill in missing weeks |
| For an hour after the clocks go forward, the results reminder uses the wrong week | `prevWeekKey()` | Subtract seven calendar days |

### Penalty

| Problem | Where | Proposed fix |
|---|---|---|
| When the last people vote at the same moment, no phone sees all the ballots, so nobody closes the vote. It stays open until someone taps "Close early". The end-to-end test hit this once on December 17, and passed the next three times | `castApproval()`, `finalizeVote()` | Also close the vote when a listener brings the last ballot, and read the stored ballots in a transaction before writing the result |
| Opening a vote replaces one that was opened a moment earlier, with its nominations | `openVote()` | Create the document only if it doesn't exist |
| Ticks that were never submitted carry over into a runoff, where the same key can mean another penalty | `S.pendingBallot`, `finalizeVote()` | Store `votingSince` with the ticks and drop them when it changes |
| After re-opening, the old comment is still there and a new one can't be written. Old reactions and comments appear under the new proof | `reopenVote()`, `clearPunishment()` | Clear `appeal` and delete the two documents `pun-<period>` |
| Penalty list and Past results close at every redraw, so penalties can't be added one after another | `punishSection()` | Keep the open folds in `S` |
| A nomination or ballot sent after the phase changed is confirmed but not counted. "This vote already closed" appears for any failure | `setNomination()`, `castApproval()` | Check the phase first and use `saved()` |
| The tutorial says that the bell reports votes. It reports only reactions and comments | `tutText()`, `activityItems()` | Add open votes to the bell |

### Suggested tasks and penalties

| Problem | Where | Proposed fix |
|---|---|---|
| (\*) "Regenerate" ignores the group's saved description. After a reload it sends an empty one, after creating another party the wrong one | action `regen-again` | Use `S.party.theme` and show it as an editable field |
| When the AI can't be reached, a second list is often refused, because existing items are removed and too few are left. A short AI reply ends the same way | `generateTasksWithAI()`, `generatePunishmentsWithAI()` | Pass the existing names to the built-in lists and accept a shorter result |
| At 150 tasks or 60 penalties, adding one fails with "Check your connection" | `addToParty()`, `validParty()` in the rules | Check the length and say that the list is full |
| Going back while a list is being written doesn't stop it. The app jumps to the review step when it is ready | `onb-theme-generate` | Ignore the answer if the person has left the step |
| Common words match the wrong subject: "go to the gym" also gives chess tasks | `GEN_DOMAINS` | Replace "go", "act" and "sav*" with phrases |
| Built-in penalties break the rules given to the AI. "Post an old embarrassing photo" is in every new party | `DEFAULT_PUNISHMENTS`, `PUN_MEDIUM` | Replace them |
| "The AI couldn't be reached" also appears when none is set up. "Suggest points" never says that the built-in guess answered | `taskReviewPanel()`, `suggestTaskPoints()` | Use separate texts |

### Input, sound and layout

| Problem | Where | Proposed fix |
|---|---|---|
| Swiping between tabs stops working after a page under Profile is left through another tab | the `touchstart` listener | Check `S.youPage` only on the Profile tab |
| A button loses keyboard focus at every redraw | `render()` | Remember `data-act` and `data-id` and focus the new element |
| Escape closes sheets that must be answered. In the crop window it also turns all gestures off | the `keydown` listener, `closeModal()` | Call `dismissModal()`, and clear `S.crop` |
| Return sends an unfinished comment while a Japanese, Chinese or Korean word is being composed | the `keydown` listener | Ignore events with `isComposing` |
| If the post in the viewer is deleted, `S.lightbox` stays set and gestures act as if it were open | `renderLightbox()`, `renderModal()` | Clear the state when there is nothing to draw |
| The rows of suggested lists and the period menu use 14 px text, so Safari can zoom in. Not tried on a phone | `.ai-row`, `.sel-pill` | Use `--t-body` |
| The caption in the photo viewer is too dark in the light theme (3.7 to 1) | `.lightbox .cap` | Use `--on-media` |
| Sounds differ from the design: two at once in the tutorial, none after a vote or an error, some on silent gestures | `haptic()`, `SOUND_SELF`, `goBack()` | Correct the lists and add the calls for success and error |
| Small layout faults: "Describe" breaks in two, missing margins, the backdrop darkens when a sheet is dragged, the points on Home never count up | `.steps.onb`, `gestureMove()`, `postRender()` | See [ui/screens.md](ui/screens.md) and [ui/interactions.md](ui/interactions.md) |

### Demo team (the "Try a demo team" link)

| Problem | Where | Proposed fix |
|---|---|---|
| A failed or interrupted fill counts as done. The half-filled party no longer offers the button | `loadDemo()`, `startDemoTeam()` | Return the result and save `demoSeeded` last |
| The fill sheet can be closed while it works. When the fill ends, it closes whatever sheet is open | `render()`, `loadDemo()` | Draw the busy state once. Close only its own sheet |
| Filling a party with a real result from last week replaces the reactions and comments on its proof. Live activity can overwrite real ones | `loadDemo()`, `demoReact()`, `demoComment()` | Change only the sample teammates' entries |
| Later activity uses the built-in tasks, not the party's own | `demoPost()` | Use `S.party.customTasks` |

### iPhone app, start and offline

| Problem | Where | Proposed fix |
|---|---|---|
| With the published build, the launch image probably stays for ten seconds at every start of the iPhone app, because that build looks the native features up in a way that doesn't work. It follows from the code and was not timed | build `d123b45` | Already corrected on `main`; it reaches people with the next deploy |
| Vibration, app lock, status bar and the in-app browser don't work in the iPhone app, because it loads the published site, which lacks commit `78d2728` | `plugin()` | Deploy, then check on a real phone |
| When Firebase can't be loaded, the page says to reload but has no button. The iPhone app has no other way to reload | `bootHosted()` | Add a Reload button and retry when the connection returns |
| An invite link opened offline shows the browser's error page, because the stored page is `/` and the fallback is `/index.html` | `assets/sw.js` | Store `/` at install and fall back to it |
| Error pages and old versions of `app.js` are kept for offline use | `assets/sw.js` | Store only good answers and remove old versions |

### Usage reports

| Problem | Where | Proposed fix |
|---|---|---|
| "Thanks, we got it" appears before feedback is sent. After eight refused reports it is dropped | `send-feedback`, `dx()` | Always queue feedback, and say "will be sent" |
| For some errors the column number replaces the error code | `dxCaptureError()` | Use another field name |
| Leaving the app twice repeats the counts of screens and taps | `dxVisibility()` | Send the difference |

## Limits and risks

### Security and fairness

| Problem | Where | Proposed fix |
|---|---|---|
| A modified app can save up to 100 points for any task, as often as it likes, in any week. Task limits are checked only on the phone | `validEntry()` in the rules, `freqCapReached()` | Cap points at 50 and compare `weekKey` with `ts`. [planned/server-checked-scores.md](planned/server-checked-scores.md) covers the rest |
| Any member can cancel a vote or clear a result with one tap, also the person in last place, and the proof goes with it | `cancel-vote`, `reopen-vote`, `punishments` in the rules | Ask first. Leave clearing to the creator |
| A modified app can write any result. Ballots are hidden only on screen; every member's phone receives them | `validPunishment()` in the rules, `voteBox()` | Check phase changes in the rules. Store each ballot apart, or reword "votes privately" |
| A creator can switch on `demo` for a party with real members and then change their votes, reactions and comments | `ownerOfDemoParty()` in the rules | Allow the flag only at creation, or limit the exception to `demo_` entries |
| One account can create parties, posts, comments and reports without a limit | the rules | Enforce App Check for Firestore ([SETUP.md](SETUP.md)) |
| Leaving a party, deleting a post and removing tasks or penalties act on the first tap | `leave-party`, `del-entry`, `del-custom`, `del-punish` | Ask first, or offer Undo in the message |
| Generated and typed penalties aren't checked for content | `sanitizeGeneratedPunishments()`, `setNomination()` | Add a short list of refused words |
| The check for ids accepts a missing value, and a stored party code wins over the real one. Only a modified app can create such data | `SAFE_ID`, `cleanParty()` | Require text, and take the code from the path |

### Privacy

| Problem | Where | Proposed fix |
|---|---|---|
| After an account is deleted, nominations, ballots, the comment on a result, names in old penalties and seasons, and the block list remain. The privacy page doesn't say so | `deleteAccount()`, `assets/privacy.html` | Delete the block list and the person's vote entries. Describe the rest |
| Name, profile photo, party list and block list stay on the phone after logging out, and the next person is offered the old name | `logout()` | Remove the person's keys |
| The lock screen is drawn only on return, so iOS may show the last screen among the open apps. Not tried on a phone | the `visibilitychange` listener in the app lock section | Draw it when the app is hidden |
| Error reports include the error message, which could quote typed text | `dxCaptureError()` | Remove quoted parts |
| If first-visit statistics are switched on, they start before the person is told | `ftueInit()` | Add a line and a switch on the sign-in screen first |

### Cost and speed

| Problem | Where | Proposed fix |
|---|---|---|
| Opening a party reads every post and the photo and clip of every penalty proof | `watchLog()`, `watchPunishments()`, `postFootage()` | Store proof under `media/`, like posts. Later, keep weekly totals and load old posts in pages |
| Every change rebuilds the whole screen and works out all scores from all posts. This is also the cause of lost text, focus and video position. Not measured with large parties | `render()`, `entriesFor()` | Measure with 5,000 posts, then update only the changed part |
| The limit of five task lists counts saves, not AI requests. One person can use up the quota everybody shares | `MAX_AI_GENERATIONS`, `regen-confirm` | Count requests per person |
| A slow AI request takes up to 75 seconds and can't be cancelled | `hostedAi()` | One limit of 30 seconds and a Cancel button |
| Every change to a party makes each open phone rewrite its note about the party | `rememberParty()` | Skip the write when nothing changed |
| Every admin command reads the whole database, which counts against the same free limit | `gather()` in `scripts/admin.mjs` | Load posts only where they are needed |
| Full photos and clips stay in memory for the whole visit | `S.media`, `_urlCache` | Keep the last 50 |

### Offline

| Problem | Where | Proposed fix |
|---|---|---|
| The app can't be relied on to start without a connection. The Firebase files come from Google's servers and aren't kept, and the iPhone app has no service worker | `loadFirebase()`, `assets/sw.js` | Copy the Firebase files into the site at build time |
| A post made offline can be lost without a message if the browser keeps no local copy, or if it arrives more than three days late. Not tried | `confirm-log`, `_pendingPosts` | Keep the draft until the save is confirmed |
| A browser that refuses storage stops the app at the start. Not tried | `applyTheme()` | Read and write storage through a helper that catches errors |

### The game

| Problem | Where | Proposed fix |
|---|---|---|
| Nothing ends a vote that people ignore. With fewer than half the ballots it can only be cancelled | `closeVoteEarly()` | Add a closing time ([planned/weekly-close.md](planned/weekly-close.md)) |
| "Week N is final", but voiding or deleting an old post still changes it | `nudgeNotice()`, `ranked()` | Save the standings when the week ends |
| Members in different time zones change week at different moments and can see different streaks | `isoWeekKey()`, `dayKey()` | Give the party a time zone |
| "Post a photo n times" and "20 photos" count every post, because every post needs a picture | `QUEST_DEFS`, `ACHIEVEMENTS` | Replace them |
| A season without points can be ended, and that can't be undone | `endSeason()` | Disable the button |
| A title stays after its badge is lost, and the rules accept any badge | `titleLine()` | Show a title only while its badge is earned |
| On Home, only one of several people tied for last is warned | `boardCard()` | Use the rank |

### Posts and interface

| Problem | Where | Proposed fix |
|---|---|---|
| Closing the post sheet by a tap beside it or a swipe discards the picture and the caption | `closeModal()` | Keep the draft |
| Messages disappear after 2.4 seconds, also the one with the code needed to return to a party | `toast()` | Longer for long texts, with a Rejoin button |
| Photos are always cropped to a square in the feed. The plan asked for their own shape | `.post-photo-wrap` | Store width and height, or record the square as the decision |
| The photo library isn't offered; both buttons ask for the camera. Not tried on phones | `composerMedia()` | Decide whether proof must be taken on the spot |
| Clips have no sound, but the iPhone permission text says sound is recorded | `recordClip()`, `Info.plist` | Correct the text |
| Older posts in the Posts list of Standings are shown without their reactions and comments | `playsPanel()`, `makeWindow()` | Call `_win.ensure` for the posts shown |
| Several controls are smaller than 44 px, among them the Settings switches and the comment flag | [ui/interactions.md](ui/interactions.md#tap-areas) | Widen the area that reacts |
| With reduced motion, spinners look frozen and clips still start | `observeVideos()`, the last media query | Use a slow fade, and don't start clips |
| The results picture, the privacy, not-found and offline pages and the browser bar have the colors from before the redesign | `resultsCard()`, `assets/`, `build.mjs` | Use today's tokens |
| Different words for one action ("Log a task", "Post a task"), and "penalty video" although a photo is accepted | several screens | Settle on "Post a task" and "penalty proof" |
| Some screens have more than one green button | `inviteSheet()`, `voteBox()` | Use the quiet style |

### Demo team and iPhone app

| Problem | Where | Proposed fix |
|---|---|---|
| Live activity has no end: about 360 posts an hour while it is on | `demoLiveStart()` | Stop after a set number |
| Sample posts hold their full picture, so opening a demo party downloads all of them | `loadDemo()`, `demoPost()` | Add small pictures with `makeThumb()` |
| Sample teammates never vote or nominate after the fill, so a new vote can't start | `demoLiveStart()`, `canStartVoting()` | Add votes to the live activity |
| About 25 sample posts are written in the person's own name, and the sheet doesn't say so | `loadDemo()` | Mention it |
| A demo party has no posts in the weeks after the fill | `loadDemo()` | Offer to add activity |
| The admin figures count demo parties as real | `engagement()` in `scripts/dashboard.mjs` | Show them apart |
| The app is offered for iPad without a layout for it | `TARGETED_DEVICE_FAMILY` | Make it iPhone-only |
| The launch image may cover the offline page for ten seconds. Not timed | `capacitor.config.json` | Check in the Simulator |

### Upkeep

| Problem | Where | Proposed fix |
|---|---|---|
| The AI prompts exist twice and already differ | `buildTaskGenPrompt()`, `prompts-src/` | Generate both from one source |
| The admin tool uses internal parts of `firebase-tools`, which an update can break | `cliToken()` in `scripts/admin-lib.mjs` | Pin the version |
| The tests use Firebase 12, the site loads 10.14.1 | `package.json`, `loadFirebase()` | Use one version |
| Unused code: five actions, `maybeLock()`, `tutSeen()`, `_hiddenAt`, `_expandedComments`, the `ticker` setting, some styles, `sportWord`, the share plugin | several sections | Delete it |

## Missing pieces

### Accounts and parties

| Problem | Where | Proposed fix |
|---|---|---|
| A member can't be removed and the code can't be changed, so a leaked code lets anyone in. The privacy page says that people can be removed | `viewYouParty()`, `members` in the rules | [planned/member-management.md](planned/member-management.md) |
| Ownership can't be handed over. A creator who leaves keeps it, and nobody else can void posts. To delete their account they must delete the party for everyone | `deleteAccount()`, `parties/{code}` in the rules | Let the creator choose a successor, and ask for one before leaving |
| "Join or create another party" and the deletion of a party lead to a screen without a list of the person's other parties | `teardownToIntro()`, `renderOnboardScreen()` | List them there |
| There is no address for reaching the person who runs the site. The App Store requires one | `assets/privacy.html`, [APPSTORE.md](APPSTORE.md) | Add one to the privacy page and Settings |
| E-mail addresses aren't verified, and neither address nor password can be changed | `fbSubmitEmail()` | Send a verification mail and add an account page |
| A party can't be renamed, although the rules allow it | `patchParty()` | Add a name field for the creator |

### Posts and penalty

| Problem | Where | Proposed fix |
|---|---|---|
| Penalty proof can't be reported, and its author can't replace or remove it. The privacy page says any post can be reported | `feedPost()`, `postFootage()` | Show the menu on proof, with Remove for the author |
| A post can be deleted only under Profile, More, My posts, and only in the week it was made. The creator has no delete button, although the rules allow it | `viewYouActivity()`, `del-entry` | Put Delete in the menu of the post |
| Captions can't be corrected, and comments can't be removed, not even by the creator | `log` and `comments` in the rules | Allow the author to change the note. Store comments as separate documents |
| An all-time penalty vote can't be started, although code and rules support it and Standings offers it | `viewStakes()`, `stakesBanner()` | Remove it, or add a start button |

### Standings and profile

| Problem | Where | Proposed fix |
|---|---|---|
| Ending a season saves standings and five awards, but only the champion is ever shown. The running season has no leaderboard | `cleanSeasons()`, `hallOfFameSection()` | Keep the fields when reading and add a page per season |
| The planned recap of last week and progress on locked badges aren't built. The weekly summary shows only the current week | `weekStatement()`, [UI-REWORK-PLAN.md](UI-REWORK-PLAN.md) 6.6 and 6.10 | Let the summary show last week first |
| A title can't be taken off | action `set-title` | Clear it on a second tap |

### Accessibility

| Problem | Where | Proposed fix |
|---|---|---|
| Screen readers aren't told which ballot options, filters, reactions and colors are selected, or who has voted | `voteBox()`, `playsPanel()`, `feedPost()`, `memberChips()` | Add `aria-checked`, `aria-pressed` and hidden text |
| The caption, the task search and the fields for nominations, penalties and feedback have no name | `composerSheet()`, `voteBox()`, `punishSection()`, `renderModal()` | Add `aria-label` |
| The iPhone app ignores the Larger Text setting and turns off zooming. Not tried on a phone | the viewport under "phone settings" | Follow the system's text size; allow zooming until then |
| Errors and waiting texts in forms aren't announced | `renderHostedLogin()`, `inviteSheet()`, `taskReviewPanel()` | Use `role="alert"` and `role="status"` |
| The lock screen and the tutorial don't take the focus. The crop window can't be used with the keyboard | `manageFocus()`, `tutHtml()` | Include them, and add arrow keys |
| Home shows "No posts yet" while posts are still loading | `viewHome()` | Draw placeholders until the first answer |

### iPhone app and site owner's tools

| Problem | Where | Proposed fix |
|---|---|---|
| Invite links open Safari, not the app | `ios/App`, the `NATIVE` block | Set up Universal Links ([APPSTORE.md](APPSTORE.md)) |
| Flagged content can't be closed from the admin tool | `cmdReports` in `scripts/admin.mjs` | Add a command that closes one report |
| First-visit statistics are built but not in use | [FTUE.md](FTUE.md) | Set them up, or decide against them |
| Reports can't tell the iPhone app from an installed web page | `dxDevice()` | Add a platform field |

### Tests

| Problem | Where | Proposed fix |
|---|---|---|
| No test runs the built page in a real browser. Not covered: real sign-in, loading Firebase, offline use, the service worker, picture processing, gestures, focus, layout, the iPhone app | `tests/harness.mjs` | Add one browser test against the emulators that signs in, posts a photo and a clip, and logs out |
| The calls to Gemini have no test. A renamed field in a template would be noticed only on the live site | `hostedAi()`, `AI_TPL` | Test with a stand-in `fetch`, and compare the template fields |
| Switching parties and the error paths of sign-in have no test | `tests/` | Add harness tests |
| Weekly challenges, Compare, category leaders, the weekly summary and seasons have no test of their own | `tests/logic.test.mjs` | Add fixed examples, with a tied season |

## Planned features

| Order | Feature | In short | Document |
|---|---|---|---|
| 1 | Weekly close | The week ends with fixed standings, and the penalty vote starts for whoever finished last | [weekly-close.md](planned/weekly-close.md) |
| 2 | Member management | Remove a member, change the code, and stop counting people who left | [member-management.md](planned/member-management.md) |
| 3 | iPhone release | The steps to the App Store. Entries 2 and 3 under "Fix first" and the contact address come before it | [APPSTORE.md](APPSTORE.md) |
| 4 | Push notifications | Tell people about an open vote, a comment or the end of the week when the app is closed. Needs a server | [push-notifications.md](planned/push-notifications.md) |
| 5 | Pick now, photo later | Choose the task first and add the photo when it is done | [pick-now-photo-later.md](planned/pick-now-photo-later.md) |
| 6 | QR code invites | Join by scanning a code from a friend's phone | [qr-code-invites.md](planned/qr-code-invites.md) |
| 7 | Join with a name | Enter a party with a name only, without an account first | [join-with-a-name.md](planned/join-with-a-name.md) |
| 8 | Group vote on a post | The group decides whether a doubtful post counts, instead of the creator alone | [group-vote-on-a-post.md](planned/group-vote-on-a-post.md) |
| 9 | Server-checked scores | Points, limits and weeks are checked outside the phone. Friends can void a post, so this comes last | [server-checked-scores.md](planned/server-checked-scores.md) |

## Ideas that were parked or removed

From section 11 of [UI-REWORK-PLAN.md](UI-REWORK-PLAN.md).

**Removed as too much:** an animation of a printing receipt, the "Settle Up" ceremony, confetti, rubber stamps, paper-receipt surfaces, collectible player cards and rarity, trophy shine, a mascot, sound effects, overlays for vibration cues, the live ticker, race lanes, swipe-to-vote cards, pulsing glows, and the "Game Day" naming. Sound effects came back later as quiet button sounds with a switch in Settings (commit `78d2728`).

**Parked:** widgets, Siri shortcuts, a share extension, changes to scoring and rules, a chart of points over time, translation, and an iPad layout. The plan also parked push notifications, which are now in the table above, and penalty proof videos, which the app has.

**Superseded:** `mockups/game-day.html` shows the removed ideas. It is still in the repository.

## Demo and film tools

These don't affect the app. [design/class-demo-and-film.md](design/class-demo-and-film.md) describes the tools.

| Problem | Where | Proposed fix |
|---|---|---|
| `npm run demo:record` overwrites the current film, which takes about 20 minutes to make | `scripts/demo/record-ad.mjs` | Give the older film its own file name, or remove that mode |
| A chapter that can't be built is rendered black and reported as a success | `film/render.mjs`, `film/engine/core.js` | Treat entries in `FILM.errors` as failures |
| The film can't be made from a fresh copy, and no script lists what is missing | `film/make.sh` | Check everything at the start |
| `npm run show` and `npm run demo` use the same ports | `film/show/server.mjs` | Move the show to other ports |
| The tools are about four times the size of the app, and `npm test` depends on part of them | `scripts/demo/`, `film/` | Decide what is still needed, and move it to its own repository |
