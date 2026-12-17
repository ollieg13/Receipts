# User interface specifications

These pages say what Receipts looks like and how it responds to the person using it.

| Page | Contents |
|---|---|
| This page | Principles, the layout of the phone column, the navigation map, how to read the specifications, the screenshots |
| [Screens](screens.md) | Every screen and sheet: what it is for, what it shows, its states and its controls |
| [Interactions](interactions.md) | Buttons, forms, messages, sheets, gestures, motion, sound, keyboard, screen readers, themes, text size and screen widths |
| [Design system](../DESIGN.md) | Colors, type, spacing and components. The specifications use its names and don't repeat its values |
| [Rendering and input](../design/rendering-and-input.md) | How the code draws screens and receives taps |

The specifications were written by reading `podium-or-penalty.html`. They describe what the app does now. Where that differs from what is intended, the page says so under "Where it differs from what is intended".

They cover the app itself. Three other sets of pages have their own documents: the owner's dashboard ([ADMIN.md](../ADMIN.md)), the first-visit statistics page ([FTUE.md](../FTUE.md)) and the demo and film ([class demo and film](../design/class-demo-and-film.md)).

## Principles

The reasons behind these are in [UI-REWORK-PLAN.md](../UI-REWORK-PLAN.md), sections 2 and 3. The plan led to the redesign of November 22 (commit `6b675d1`).

1. **Quiet frame, loud content.** Photos and numbers get the size and the contrast. Cards, labels and controls stay in the background.
2. **One thing leads on each screen.** Home leads with your rank and points, Standings with the list, the post sheet with the picture and the task.
3. **Order comes from size, weight and space** before boxes and color.
4. **Color has a meaning.** Green is the main action and points gained. Red is last place, penalties and anything destructive. Amber is time running out. A word, arrow or icon always goes with the color.
5. **Familiar controls.** Lists, bottom sheets, segmented controls and switches behave as they do elsewhere on a phone.
6. **Motion shows where something came from or went.** Nothing celebrates.
7. **Plain words.** Sentence case, short labels, verbs on buttons. An error says what happened and what to do next.
8. **Light and dark are equal.** Both are designed, and the phone's setting decides unless the person chooses.
9. **One request at a time.** Home shows only the most important notice, even if several apply.

## The phone column

Everything is drawn in one column, at most 430 px wide (`--app-w`) and centered on wider screens. There is no separate tablet or desktop layout.

```
+-------------------------------------------+
| Logo  Receipts       Party name v   Bell  |  top bar, 52 high, stays at the top
+-------------------------------------------+
| (You're offline. ...)                     |  only without a connection
|                                           |
|  current screen, scrolls with the page    |  16 px margins; photos run edge to edge
|                                           |
|            (message, for 2.4 s)           |  16 px above the bottom bar
+-------------------------------------------+
|  Home   Standings   [+]   Penalty  Profile|  bottom bar, 56 high, stays at the bottom
+-------------------------------------------+
```

| Part | Measure | Notes |
|---|---|---|
| Top bar | 52 px plus the phone's safe area | Logo and name, party name with an arrow, bell |
| Bottom bar | 56 px plus the safe area | Four tabs of equal width and a 64 px place for the post button (48 px square) |
| Margins | 16 px on screens, 24 px in sheets | |
| Sheet | Full column width, as high as its content, at most 92% of the window | The post sheet is always 92% high once the party has a task |
| Sign-in, setup and tutorial | At most 460 px wide, without the two bars | A little wider than the app column |

Layers from back to front, by `z-index`: top bar (30), pull-to-refresh circle (35), bottom bar (40), sheet and its backdrop (60), photo viewer (70), message (90), tutorial (130), back-swipe circle (150), lock screen (200). A message that appears while the tutorial or the lock screen is open is therefore hidden behind it.

On a window wider than the column, the backdrop of a sheet covers only the column. The area beside it stays as it was, and a click there does nothing.

## Navigation map

From opening the app to Home:

```mermaid
flowchart TD
  open["Open the app"] --> loading["Connecting"]
  loading -->|"signed out"| signin["Sign in"]
  loading -->|"signed in, has a party"| home["Home"]
  loading -->|"signed in, no party"| choose["Let's get started"]
  signin --> choose
  signin -->|"came from an invite link"| invited["You're invited"]
  signin -->|"already in a party"| home
  choose --> create["Start a party: Basics, Type, Describe, Review"]
  choose --> join["Join a party"]
  choose --> demo["Demo team"]
  create --> tut["Tutorial, the first time in a party"]
  join --> tut
  invited --> tut
  demo --> home
  tut --> home
```

Inside a party:

```mermaid
flowchart LR
  top["Top bar"] --> parties["Your parties (sheet)"]
  top --> activity["Activity (sheet)"]
  bar["Bottom bar"] --> home["Home"]
  bar --> standings["Standings"]
  bar --> post["New post (sheet)"]
  bar --> penalty["Penalty"]
  bar --> profile["Profile"]
  home --> viewer["Photo viewer"]
  home --> comments["Comments, Reactions, Post options (sheets)"]
  home --> other["Another member's profile"]
  standings --> other
  standings --> share["Share the results (sheet)"]
  penalty --> proof["Penalty video (sheet)"]
  profile --> tabs["Posts, Stats, More"]
  profile --> edit["Edit profile"]
  profile --> week["Weekly summary (sheet)"]
  tabs --> pages["My posts, Badges, Weekly challenges, Seasons, Party and tasks, Settings"]
  activity --> viewer
  comments --> other
```

Rules of movement:

- **A tab** opens where you left it. Tapping the tab you are on closes a page opened from it, or scrolls to the top.
- **A page** (another member's profile, or a page under Profile) has a Back button at the top left. Back returns to the screen before it at the same scroll position. The four tabs stay usable.
- **A sheet** covers the screen from below. Only one can be open. Opening another replaces it, and closing it returns to the screen, never to the sheet before it.
- **The photo viewer** covers everything, including the bars.
- There are no web addresses for screens. The browser's own Back button leaves the app, and a reload opens Home.

## Three versions of the same interface

| | Website | iPhone app | claude.ai or a single file |
|---|---|---|---|
| Code | `HOSTED` | `HOSTED` and `NATIVE` | neither |
| Sign-in | E-mail and password, or Google | E-mail and password | Accounts saved on the device, no password |
| First screen without a party | "Let's get started" | the same | "Start a party" form with example standings |
| Reporting, blocking, invite sheet | yes | yes | no; Invite copies a message |
| App lock, vibration | no | yes | no |
| Clip length | 8 s | 8 s | 5 s |

The specifications describe the website. Differences are marked **iPhone app** or **claude.ai version**. [ARCHITECTURE.md](../ARCHITECTURE.md) explains where each version runs.

## How to read the specifications

- Text in quotation marks is the exact wording on screen. A name in braces, such as "Post · +{points} pts", stands for a value.
- Names in `code` are functions, styles or tokens in `podium-or-penalty.html`.
- Sizes are CSS pixels. On a phone they match points.
- "Party creator" is the member who started the party (`partyOwnerId()`). Some controls appear only for them.
- "Disabled" means visible, at 40% strength, and not responding.
- A code such as A13 or B6 is the caption under a picture on the contact sheets below.

## Screenshots

There are two sets. Nobody in them is real.

**Contact sheets.** Several screens on one picture, taken on December 3 from a development build at phone size in the light theme. They show the way of a new party. The names are stand-ins, and "stand-in proof photo" takes the place of a real picture.

| File | Shows |
|---|---|
| [screens-a1.jpg](images/screens-a1.jpg) | A1 to A8: sign-in, starting a party, the first step of the tutorial |
| [screens-a2.jpg](images/screens-a2.jpg) | A9 to A16: the last step of the tutorial, inviting, the first post, Home, Standings, Penalty with one member |
| [screens-a3.jpg](images/screens-a3.jpg) | A17 to A21: Profile, Activity, an open vote, joining with a code, the demo team |
| [screens-b1.jpg](images/screens-b1.jpg) | B1 to B8: following an invite link, Home for the second member, photo viewer, comments |
| [screens-b2.jpg](images/screens-b2.jpg) | B9 to B13: the post sheet, Home, Standings and Penalty with two members who are tied |
| [screens-w.jpg](images/screens-w.jpg) | Loading, and steps 2 to 6 of the tutorial |

They are placed in [screens.md](screens.md) next to the screens they show. Since they were taken, the wording for ties has changed (commit `49ad357`); the affected pictures are marked there.

**Single screens**, in `images/app/`. One picture per screen, 390 by 844 px, taken on December 17 from a party of twelve, the [demo team](../design/demo-team.md). `npm run docs:screens` takes them again after a change, and `npm run docs:screens -- --only home,penalty` only some of them. It needs Java, Google Chrome and a connection (the Firebase SDK and the font come from Google), works with the local emulators and puts nothing online (`scripts/doc-screens.mjs`).

| Screen | Files |
|---|---|
| Home | [home](images/app/home.jpg), [a post in the feed](images/app/feed.jpg), [in the dark theme](images/app/home-dark.jpg) |
| Standings | [the list](images/app/standings.jpg), [Compare and the category leaders](images/app/compare.jpg), [in the dark theme](images/app/standings-dark.jpg) |
| Penalty | [an open vote](images/app/penalty.jpg), [the ballot and the folds](images/app/ballot.jpg) |
| Profile | [Posts](images/app/profile.jpg), [Stats](images/app/stats.jpg), [More](images/app/more.jpg), [Settings](images/app/settings.jpg) |
| Sheets | [New post](images/app/post-sheet.jpg), [Activity](images/app/activity.jpg) |

There are no pictures of an error, the offline bar, the lock screen or the claude.ai version.

## Where it differs from what is intended

The redesign plan asked for more than was built. Not built: placeholders in the shape of the content while loading, pinch zoom in the photo viewer, text buttons inside notifications, a recap of the past week, photos in their own shape, and icons for task categories. The plan's check at larger text sizes and at 375, 402 and 440 px has no recorded result, and [DESIGN.md](../DESIGN.md) still lists the accessibility check as open.

Differences on single screens are at the end of [screens.md](screens.md). Differences in behavior are at the end of [interactions.md](interactions.md).

## Changing the interface

1. Look for an existing component in [DESIGN.md](../DESIGN.md) before adding one. New styles go above the `@legacy-start` marker and use tokens only.
2. Run `npm run lint:design`. It checks the style sheet, and it fails if the number of inline `style=""` attributes goes above the budget of 49. It doesn't see colors or durations written in the script.
3. Give every screen its empty state and its error text. Every save can fail; `saved()` puts the screen back and shows a message.
4. Check the new screen in light and dark, at 375 and 430 px, with a 24-character name, and with the keyboard only.
5. Update [screens.md](screens.md), and [interactions.md](interactions.md) if a message, gesture or rule changes. Take the pictures again with `npm run docs:screens`.
6. Run `npm run test:logic` and `npm run test:artifact`. They look for some labels by their exact text, so a change of wording can fail a test on purpose.
