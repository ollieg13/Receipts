# Rendering and input

Everything a person sees in Receipts is drawn by one function, `render()`, from one state object, `S`. Everything a person does (a tap, a key, a swipe) arrives in a small set of listeners on `document`, which change `S` and draw again. This document covers both halves: how a screen gets on the page, what survives a redraw, and how taps, keys, gestures, vibration and sound are handled.

All of it is in `podium-or-penalty.html`, in the sections "state", "render", "app shell", "events" and "touch: gestures and phone integration". The look of the components is described in [DESIGN.md](../DESIGN.md).

## How it works

### Drawing

`render()` is a full redraw. It builds the markup of the whole screen as one string and assigns it to `app.innerHTML`. There is no virtual DOM and no patching, so after each call every element inside `#app` is a new element.

`render()` picks the first of these that applies:

```mermaid
flowchart TD
  A["render()"] --> B{"S.ready and not S.switchingParty?"}
  B -- "no" --> B1["renderSplash(): Connecting"]
  B -- "yes" --> C{"S.loggedOut?"}
  C -- "yes" --> C1["renderHostedLogin() or renderLogin()"]
  C -- "no" --> D{"a party, and you are a member?"}
  D -- "no" --> D1["renderOnboard()"]
  D -- "yes" --> E{"demo data being written and its sheet up?"}
  E -- "yes" --> E1["return without drawing"]
  E -- "no" --> F["remember typed text, focus and scroll"]
  F --> G["renderApp()"]
  G --> H["postRender(), then put text, focus and scroll back"]
```

If `renderApp()` throws, the error is reported with `dxCaptureError`, kept in `S.renderError`, and a "Something went wrong" screen with a Reload button is shown.

There are two ways to ask for a drawing:

- A tap handler changes `S` and calls `render()` directly.
- The database listeners opened by `startWatchers()` call `renderSoon()`. A party has several listeners that fire close together, so `renderSoon()` uses `requestAnimationFrame` to turn any number of requests into one drawing per frame.

### The frame around a screen

`renderApp()` returns, in order: the top bar (logo, party name, bell, and an offline bar when `S.offline` is set), the current screen inside `<main class="main">`, the bottom bar, and then whatever lies over the app: the open sheet (`S.modal`), the photo viewer (`S.lightbox`), the tutorial (`S.tut`) and the lock screen (`S.locked`).

The bottom bar comes from `DOCK`. Its five entries are Home, Standings, Post, Penalty and Profile. Post is a button that opens the post sheet; the other four are tabs. `renderTab()` chooses the screen:

| State | Screen |
|---|---|
| `S.profileId` is set | `viewProfile()` of that teammate, whatever the tab is |
| `S.tab` is `home` (or anything unknown) | `viewHome()` |
| `S.tab` is `standings` | `viewBoard()` |
| `S.tab` is `vote` | `viewStakes()` |
| `S.tab` is `you` | `viewYou()`; `S.youPage` selects a page under Profile, such as `settings` |

A dot on Penalty means a vote is open (a stronger one when it waits for you). A dot on Home means there is activity you have not seen. The number on the bell is `activityUnseenCount()`.

### Moving between screens

`gotoTab()`, `pushScreen()` and `popScreen()` change the screen. They go through `morph()`, which wraps the change in a View Transition (a browser feature that animates between the old and the new page) when the browser has it, no sheet is open and the person has not asked for reduced motion. Otherwise the screen just changes.

- `S.tabScroll` remembers the scroll position of each tab.
- `S.navY` is a stack of scroll positions, so Back returns to the place a screen was opened from.
- Tapping the tab you are on returns to its first page, or scrolls to the top.

### A tap

No element has a listener of its own. An element that does something carries `data-act` with the name of the action and further `data-*` attributes with its values, for example `data-act="react" data-id="..." data-emoji="..."`. One click listener on `document` finds the nearest `[data-act]` and calls `onClick()`. Because listeners are never attached to drawn elements, a redraw has nothing to reconnect.

```mermaid
sequenceDiagram
  participant P as Person
  participant L as document click listener
  participant C as onClick()
  participant B as S.backend
  P->>L: tap on an element with data-act
  L->>C: event
  C->>C: record the action (dx, ftueAct)
  C->>C: remember it in _lastTap if nothing is open
  C->>C: haptic() or sound()
  C->>C: run the branch for this action: change S, render()
  C->>B: save
  B-->>C: listeners fire, renderSoon()
```

If a branch throws, the listener logs it, reports it and shows "Something went wrong. Try again."

Selects, file pickers and most text fields that are read while typing use the same attribute, handled by one `change` and one `input` listener. A second `input` listener looks at the `id` of the fields on the setup screens.

## How it is put together

### Functions

| Function | Responsibility |
|---|---|
| `render()`, `renderSoon()` | Draw now; draw once in the next frame |
| `renderApp()`, `renderTab()` | The frame; the current screen |
| `renderModal()`, `sheetWrap()` | The open sheet by `S.modal.type`; the shared sheet shell |
| `renderLightbox()` | The full-screen photo or video |
| `postRender()` | One frame later: sets the width and height of bars (`data-w`, `data-h`), fetches full pictures for posts near the screen (see [posts-and-media.md](posts-and-media.md)), starts and stops feed videos |
| `manageFocus()` | Moves keyboard focus into a sheet or the photo viewer when it opens and back to the opener when it closes |
| `checkWeekRollover()` | Starts the new week on screen if the app was left open over Monday; runs every 30 seconds and when the page becomes visible |
| `av()`, `avatarSVG()`, `photoSrc()` | A member's picture: their photo, or a generated shape that is always the same for the same seed |
| `ico()`, `NAV_ICONS` | The icon set; a name ending in `-f` is the filled version used for the current tab |
| `onClick()` | Every action |
| `closeModal()`, `dismissModal()` | Close the sheet and drop its draft; close it only if it may be dismissed, sliding away on a touch screen |
| `goBack()` | What the back swipe does: close the viewer, else the sheet, else press the Back button on the screen |
| `haptic()`, `sound()` | Vibration plus its sound; a sound alone |

### What a redraw keeps

| Kept | How |
|---|---|
| Text in a comment box | Read from every `.comment-input` before drawing and written back by post id. The focused one gets focus again with the caret at the end |
| The focused field of a sheet | `keep` in `render()`: its value and caret are restored if the field has an `id` |
| Scroll inside a sheet and in the row of people | Read from `.sheet-card`, `.cmp-body` and `.strip`; restored when the same type of sheet is still open |
| An open sheet | `_sheetFamily` marks it `.still`, so its entry animation does not replay. Choosing a task (`create` to `log`) counts as the same sheet |
| Fields of the setup screens | Copied into `S.onbDraft` and `S.joinCode` on every key |
| Task search, caption, feedback, report note, invite fields | Copied into `S.logQ`, `S.draftNote`, `S.feedbackText`, `S.report.note`, `S.inv` on every key |
| The photo being cropped | `cropApply()` places it again from `S.crop` |
| The scroll position of the page | Not touched by a redraw |
| Keyboard focus on a button, video playback position, an opened fold on the Penalty tab, any other text field | Not kept. See "Where it differs" |

### State

| Field | Meaning |
|---|---|
| `S.modal` | `null`, or `{ type, ... }` for the open sheet. Only one can be open |
| `S.lightbox` | Id of the post in the photo viewer; `pun-<period>` for penalty proof, where the period is a week or `overall` |
| `S.tab`, `S.youPage`, `S.profileId` | Where the person is |
| `S.anim` | Play the entry animation in the next drawing. Cleared by `render()` |
| `S.refreshing` | A pull to refresh is running; the page stays pushed down |
| `S.offline`, `S.locked`, `S.tut` | Offline bar, lock screen, tutorial |

Module variables hold what must outlive a drawing: `_lastTap` and `_opener` (for focus), `_G` (the gesture in progress), `_tap` (the first tap of a possible double tap) and `_gateKey` (which full-page screen is showing).

On the device: `rcpt:prefs` holds switches such as `sounds` and `autoplay`, `rcpt:theme` the theme, and `rcpt:lock` the app lock. These are never synced.

### Actions by group

`onClick()` handles about 160 action names, in this order in the code:

| Group | Examples |
|---|---|
| Setup and tutorial | `onb-mode`, `onb-pick-mode`, `av-color`, `tut-next`, `tut-skip` |
| AI task and penalty lists | `onb-theme-generate`, `regen-again`, `ai-add-row`, `pg-generate` |
| Joining, profile photo, reporting, inviting | `do-join`, `pf-pick`, `crop-save`, `report-send`, `block`, `inv-send` |
| Moving between screens | `tab`, `you-page`, `you-back`, `board-view`, `feed-sort`, `feed-more` |
| The post sheet | `open-create`, `pick-task`, `quick-task`, `pick-photo`, `confirm-log` |
| Posts, photos and comments | `react`, `photo-tap`, `comment-send`, `open-profile`, `story-open`, `del-entry`, `toggle-void` |
| Demo, sign-in, account, settings | `start-demo`, `fb-google`, `confirm-logout`, `set-theme`, `toggle-pref` |
| Season, task list, penalty list | `end-season`, `add-custom`, `del-custom`, `add-punish` |
| Votes | `open-vote`, `nom-custom`, `approve-toggle`, `submit-ballot`, `close-early` |
| Profile and parties | `save-profile`, `switch-to-party`, `leave-party`, `open-parties` |

`photo-tap` waits 320 ms. A second tap on the same post in that time adds a heart (it never removes one); otherwise the photo opens, or the video pauses or plays.

### Gestures

`touchstart` collects what a touch could become (`g.cand`). `touchmove` decides after 8 pixels of movement, using how clearly the finger moves in one direction. If nothing fits, the gesture is dropped and the page scrolls normally. `gestureMove()` follows the finger and `gestureEnd()` finishes or springs back.

| Gesture | Starts | Completes when |
|---|---|---|
| Pull to refresh | Page at the top, nothing open | The pull, after resistance, reaches 72 px (`pullDone`), about 105 px of finger travel |
| Drag a sheet down | On its handle or title, beside it, or on its content when that is scrolled to the top; not on a field, not if the sheet must be answered | More than 110 px, or more than 36 px at over 0.6 px per ms (`sheetDismisses`) |
| Drag the photo viewer down | Anywhere except on a video with controls | As above |
| Back | Within 22 px of the left edge | More than 72 px across and less than 64 px up or down (`edgeBackDone`) |
| Next or previous tab | A main screen, not over a row that scrolls sideways | More than 64 px, mostly sideways (`tabSwipeDone`) |
| Press and hold a post | On a post that has a menu (someone else's, hosted version only) | 480 ms with less than 10 px of movement |

Swipes in the tutorial and the photo crop (drag, pinch, mouse wheel) have their own listeners in their own sections. Gestures are off while the tutorial, the lock screen or the crop window is open. `refreshNow()` closes and reopens all listeners, which also repairs a stuck "Can't load the latest updates" state.

### Vibration and sound

`hapticFor()` looks an action up in `HAPTIC_LIGHT` or `HAPTIC_WARN`. An action without an entry plays the `tap` sound if the element is a button, link, tab or switch (`clickable()`), unless it is in `SOUND_SELF`, whose members make their own sound (`photo-tap` makes none).

| Kind | Vibration (iPhone app only) | Sound | Used for |
|---|---|---|---|
| `tap` | none | one short note | Ordinary buttons |
| `light` | light impact | one short note | Tabs, filters, switches |
| `medium` | medium impact | rising note | The + button |
| `ok` | success | two notes | After posting and unlocking, at the end of the tutorial and for the heart in it |
| `warn` | warning | low note | Deleting, leaving, logging out, blocking, cancelling or closing a vote |

Sounds are generated with Web Audio from the table `SOUNDS`. Settings has a switch. Gestures call `haptic(kind, true)`, which vibrates without a sound.

### Keyboard and accessibility

- Return in a field follows its attribute: `data-next` moves to the named field, `data-enter` presses the named action, `data-done` closes the keyboard. Return sends a comment, adds an invite and submits the sign-in form.
- Enter and Space work on the photo tiles and the week card (`role="button"`). Escape closes the viewer or sheet and skips the tutorial; the arrow keys move through the tutorial.
- Sheets and the viewer are `role="dialog"` with `aria-modal`, receive focus when they open, and keep Tab inside. The toast is an `aria-live` region.
- In the iPhone app the tab bar slides away while typing (class `kb` on the page), and the focused field is scrolled into view.
- With reduced motion on, screen transitions are skipped and CSS animations are shortened to almost nothing.

### Text from people

`esc()` replaces `& < > " '` and is applied to every name, caption, comment and id where it enters markup. It is the second of two layers: the `clean*` functions first drop malformed data as it arrives (see [data-and-security.md](data-and-security.md)). Some helpers take markup on purpose and expect their caller to escape: the title and body of `sheetWrap()` and the text of `attnRow()`. `toast()` uses `textContent` and needs no escaping.

## Rules and edge cases

- While sample data is written (see [demo-team.md](demo-team.md)), `render()` returns early, because the party changes hundreds of times behind the progress sheet.
- A sheet that must be answered has `data-act="noop"` on its backdrop, so a tap, drag or back swipe cannot close it.
- Closing the post sheet discards its draft. A reload or a crash does not.
- When the page becomes visible again it is redrawn only if no sheet is open and the app is not locked. If a new week has started, it is always redrawn.
- `_memo` and `_runCache` cache scores within one drawing and are emptied at the start of the next.
- A press-and-hold that opened a menu suppresses the next click within 900 ms, so the lifted finger does not also tap.

## Why it is this way

- One redraw per frame: the listeners "all fire within a moment of each other" (comment at `renderSoon`).
- Comment text survives a redraw since the social feed was added (2026-10-15); the focused field of a sheet since 2026-11-09, so that "a friend posting shouldn't close your keyboard".
- Focus handling, the Tab trap and keyboard access to tiles come from the audit of 2026-10-26, as does the message when a tap fails.
- Drawn elements are checked against hostile data because a post id or picture address could once break out of an attribute (same audit).
- The bar hidden while typing is also restored by a `MutationObserver`, because WebKit sends no `focusout` when a focused field is removed.
- Sounds use the `ambient` audio session so that the silent switch works and music keeps playing.
- The choice of a full redraw over patching has no recorded reason.

## Where it differs from what is intended

Found by reading the code; none of these was reproduced in a running app for this document.

- **Typed text can be lost.** Only the fields in the table above are kept. Text in Edit profile, Add a task, the penalty list, a custom nomination, a comment on a result and the season name is lost when anything in the party changes, or when you come back to the app from another one. In a sheet with several fields (New task), only the focused field is kept.
- **Log out on the "Let's get started" screen does nothing.** It sets `S.modal`, but `renderOnboard()` only draws the crop sheet. The log-out sheet appears later, once a party is open.
- **The folds on the Penalty tab close at every redraw**, also right after you add or remove a penalty, because the open state of `<details>` is not stored.
- **Keyboard focus on a button is lost** at every redraw.
- **The score never counts up.** `render()` clears `S.anim` before `postRender()` reads it a frame later, so `countUp()` is not reached.
- **A failed post still plays the success sound**, because `commitEntry()` does not tell its caller whether it worked.
- **Swiping between tabs stops working** after leaving a page under Profile by tapping another tab, until that page is closed. The check looks at `S.youPage` on every tab.
- **Escape closes sheets that must be answered.** It calls `closeModal()` instead of `dismissModal()`. If that happens in the crop window, `S.crop` stays set and touch gestures stay off.
- **Two gestures make a sound** although gestures should be silent: press-and-hold and the back swipe on a page. Both press a button in code.
- **The heart of a double tap is cut short**, because the saved like causes a redraw that removes it.
- **Videos start again** at each redraw, and a video you paused starts playing again.
- **The lock screen and the tutorial do not take keyboard focus**; `manageFocus()` only knows `.sheet` and `.lightbox`.
- The design plan also asks for pinch zoom in the photo viewer, a long press on the reaction button and a long press on the Home tab. They are not built.

## Tests

| File | Covers |
|---|---|
| `tests/logic.test.mjs` | Gesture thresholds, tab swipe order, scroll memory, view transitions, which actions vibrate, sounds and their switch, links, offline bar, the post sheet and its draft, setup fields that survive a redraw, the week change |
| `tests/safety.test.mjs` | Every screen drawn from hostile data without an error and without unescaped text |
| `tests/artifact.test.mjs` | Every screen in the claude.ai version |

`npm run test:logic` and `npm run test:artifact` need nothing else. `npm run test:safety` starts the Firestore emulator. The tests run the page's script in Node with a stand-in browser (`tests/harness.mjs`). That stand-in has no real elements, so these parts have no automated test: the touch listeners themselves, press-and-hold, focus, the Tab trap, the Return and Escape keys, and text or scroll being restored after a redraw. Vibration and the feel of the gestures need a phone.

## Changing it

- **A new button:** give it `data-act`, add a branch to `onClick()` that ends with `return`, and decide whether it belongs in `HAPTIC_LIGHT` or `HAPTIC_WARN`. Do not attach listeners to drawn elements.
- **A new text field:** copy its value into `S` in the `input` listener and draw it from there. Otherwise a friend's post can empty it.
- **A new sheet:** add a `type` to `renderModal()` using `sheetWrap()`. Use `lock: true` if it must be answered. Add it to the list in `renderEverything()` in `tests/harness.mjs`.
- **After `render()`**, look elements up again. References from before point to elements that are no longer on the page.
- **Escape everything that a person or the database supplied**, including ids.
- Inside `#app`, anything inserted by hand disappears at the next drawing. Put long-lived elements outside it, as `gestureChrome()` does.
- The order of the random calls in `avatarSVG()` decides every existing avatar. Changing it changes everyone's picture.
