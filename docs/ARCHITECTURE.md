# Architecture

Receipts is a web app in which a group of friends (a "party") posts finished tasks with photo or video proof, earns points, follows a weekly leaderboard and votes on a penalty for whoever finishes last. The whole app is one file, `podium-or-penalty.html`. It runs in the browser and talks directly to Google's Firebase services. There is no application server of our own.

This page explains the system as a whole. Each subsystem has its own document, listed under [Subsystem documents](#subsystem-documents).

## The parts

```mermaid
flowchart TB
  subgraph repo["In the repository"]
    direction LR
    page["podium-or-penalty.html: the app"] --> build["build.mjs"]
    rules["firestore.rules"]
    prompts["prompts-src/: AI prompts"]
  end
  subgraph google["Firebase (Google)"]
    direction LR
    hosting["Hosting: the built site"]
    store["Firestore: the database"]
    ai["AI Logic: Gemini"]
    auth["Authentication"]
    check["App Check"]
  end
  subgraph device["On a phone or computer"]
    direction LR
    app["The app in a browser, or in the iPhone shell"] --- cache["localStorage and the Firestore cache"]
  end
  stats["Statistics server, optional: server/ftue"]
  admin["scripts/admin.mjs on the owner's computer"]

  repo -->|"npm run deploy, npm run deploy:ai"| google
  google <-->|"pages, sign-in, data, suggestions"| device
  device -.->|"first-visit statistics"| stats
  stats -.-> posthog["PostHog"]
  admin -->|"reads usage reports"| google
```

The iPhone app loads the same site as the browser, so it uses the same services. Those arrows are left out of the diagram.

### Services

| Service | Used for | Where in the code |
|---|---|---|
| Firebase Hosting | Serves the built site and sets the security headers | `build.mjs`, `firebase.json` |
| Firebase Authentication | Sign-in with email and password, or with Google | `loadFirebase`, `onAuth`, `fbSubmitEmail` |
| Cloud Firestore | The database. The app subscribes to it and gets changes as they happen. Photos and clips are stored in it as text | `makeCloud`, `firestoreShim`, `firestore.rules` |
| Firebase AI Logic | Task lists, penalties and point values written by Gemini. The prompts are stored on the server | `hostedAi`, `prompts/` |
| Firebase App Check | Shows that a request comes from this site in a real browser. Used when the configuration has `appCheckSiteKey` | `loadFirebase`, `aiHeaders` |
| Google Fonts, `www.gstatic.com` | The Archivo and JetBrains Mono fonts, and the Firebase SDK (compat build, version 10.14.1) | page head, `loadFirebase` |
| Statistics server | Optional. Receives anonymous events from a person's first five minutes and forwards them to PostHog, an analytics service. Off unless the configuration has `ftue.url` | `server/ftue/`, `ftueFlush` |

Because no server of our own checks what the app sends, the security rules in `firestore.rules` are the only thing that stops a modified copy of the app from writing what it likes. See [data and security](design/data-and-security.md).

## One file, several places

The app began as a claude.ai artifact: a single HTML page that runs inside claude.ai, with a small shared database provided by claude.ai. The hosted version was added later (commit `01fca49`) so that the same file also works as an ordinary website. The build splits the file into a page, a style sheet and a script, and the source file still works on its own.

The file decides at run time where it is:

| Place | How it gets there | Database | Who you are | What differs |
|---|---|---|---|---|
| Hosted website | `npm run deploy` builds `site/` and publishes it to <https://receipts-crew.web.app> | Firestore | A Firebase account | Everything is available |
| iPhone app | A native program in `ios/`, made with Capacitor (a tool that wraps a web page in an app), loads the hosted website (`server.url` in `capacitor.config.json`) | Firestore | A Firebase account | Vibration (haptics), app lock and other phone features. No Google sign-in button and no service worker (the script that keeps the site's files for offline use) |
| Local copy | `npm run dev` builds with `--emulator` and starts the Firebase emulators | Firestore emulator, port 8088 | An account in the Auth emulator, port 9099 | Accounts and data stay on the computer; the Firebase SDK and the fonts are still downloaded. No App Check and no service worker. AI suggestions come from the built-in lists. The offline cache is off unless `RCPT_CACHE=1` is set |
| claude.ai artifact | The source file is published as an artifact | The artifact's own database (`window.claude.use("db")`) | A random id kept in the browser, no password | No Firebase, usage reports, reporting, blocking or invite links. AI suggestions come from Claude. Smaller photo and video limits |
| The file opened by itself | Any static server, or the file system | `localStorage` in that browser ("solo mode") | The same random id | One person, one device. No AI suggestions |

Two constants carry the decision through the code:

- `HOSTED` is true when `window.RCPT_FIREBASE` exists. The build writes it in `firebase-config.js`.
- `NATIVE` is true inside the iPhone app (`window.Capacitor.isNativePlatform()`).

The live demo (`npm run demo`) is a sixth way to run it: the local copy with a seeded family and several phones side by side. It uses the same emulator ports as `npm run dev`, so run one at a time, or give the demo other ports with `--ports`. See [class demo and film](design/class-demo-and-film.md).

## Configuration

`firebase-config.json` (not in the repository; `firebase-config.example.json` shows its shape) is copied into the built site as `window.RCPT_FIREBASE`. These values are public by design; the security rules protect the data.

| Key | Meaning |
|---|---|
| `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId` | The Firebase project |
| `ai` | `true` turns on AI suggestions through AI Logic. Otherwise the built-in lists are used |
| `appCheckSiteKey` | A reCAPTCHA Enterprise key. Turns on App Check in the page |
| `ftue.url` | The address of the statistics server. The build also adds it to the page's Content-Security-Policy, the list of addresses the page may load from and talk to |
| `diag` | `false` turns off usage and error reports |
| `cache` | `false` turns off the offline cache, `true` turns it on with the emulators |
| `emulator` | The emulator ports. Written only by `node build.mjs --emulator` |

## From opening the page to the first screen

```mermaid
sequenceDiagram
  participant P as Page
  participant F as Firebase SDK
  participant A as Authentication
  participant D as Firestore
  P->>P: boot() shows Connecting
  P->>F: loadFirebase() loads the SDK and sets up App Check and the cache
  P->>A: onAuthStateChanged
  A-->>P: onAuth(user), or null when signed out
  alt signed out
    P->>P: renderHostedLogin()
  else signed in
    P->>D: syncMyParties() and loadBlocks()
    P->>D: loadParty(last party used)
    D-->>P: the party
    P->>D: enterParty() and startWatchers() open the listeners
    D-->>P: first snapshots
    P->>P: clean the data, then renderSoon() and render()
  end
```

In order, on the hosted site:

1. The page loads `firebase-config.js`, `app.css` and `app.js`. While the script is read, it remembers an invite code from the address (`captureInvite`), applies the theme, starts the first-visit statistics (`ftueInit`) and calls `boot`.
2. `boot` draws the splash screen and hands over to `bootHosted`, which calls `loadFirebase`. If a script can't be loaded, the page says "Couldn't reach the server" and stops there.
3. `S.backend` becomes `makeCloud(_fb.db)` and `S.ready` becomes true.
4. Firebase reports the sign-in state and `onAuth` runs. Without a user it shows the sign-in screen.
5. With a user, `syncMyParties` merges the list of parties on the device with the one on the server, and `loadBlocks` gets the list of people this person has blocked.
6. If an invite code is waiting, the "You're invited" screen opens, or the party itself when they already belong to it.
7. Otherwise the last party used is opened, then the other parties in the list are tried. Each is tried three times, because a failed read must not make the app forget a party. If none opens, the start screen offers to start or join one. It also appears when every party failed to load, for example without a connection.
8. `enterParty` clears the previous party's data and `startWatchers` subscribes to the party, its members, posts, voided posts, penalties, seasons, and the reactions and comments of the posts that can be on screen.
9. Each subscription cleans what it receives (`cleanParty`, `cleanMembers` and so on), stores it in `S` and calls `renderSoon`. The real screen appears when the party and the person's own member entry have both arrived.

Outside the hosted site, `boot` waits up to 10.5 seconds for `window.claude.use("db")`. With a database it uses `makeCloud`, without one `makeLocal`. Then it opens the last party.

## How a change travels

The app has no framework. One object, `S`, holds everything the screens need. `render` draws the whole screen from `S` as HTML text. Buttons carry a `data-act` attribute, and one click listener on the document (`onClick`) looks it up.

```mermaid
sequenceDiagram
  participant U as Person
  participant C as onClick
  participant M as toggleReaction
  participant D as Firestore
  participant W as Listener on every phone
  U->>C: taps a button with data-act=react
  C->>M: toggleReaction(id, emoji)
  M->>M: changes S and draws the new state at once
  M->>D: saved(backend.setReaction)
  D->>D: checks firestore.rules
  alt accepted
    D-->>W: snapshot with the new data
    W->>W: clean, store in S, renderSoon()
  else refused, or the save failed
    D-->>M: error
    M->>M: undo in S, draw, show a message
  end
```

- A change is shown first and saved second. `saved(task, undo, message)` runs the save. If it fails, it calls `undo`, redraws and shows a message. The penalty vote is the exception: `openVote`, `setNomination`, `castApproval` and most of its other functions only save, and the screen changes when the listener reports the new data.
- The party's listeners often fire together, so `renderSoon` draws at most once per frame.
- Saves change one field or one person's entry wherever possible, so two people working at the same moment don't undo each other.

How the screen is redrawn without losing focus, typed text or scroll position is described in [rendering and input](design/rendering-and-input.md).

## Map of podium-or-penalty.html

The file has no `<html>`, `<head>` or `<body>` tag; the build adds them. It holds the title, the description and the font links, one `<style>` block, two empty `<div>`s (`app` and `toast`) and one `<script>` block. Sections start with a comment heading. They are listed here in order.

### Styles

| Heading | What it styles |
|---|---|
| RECEIPTS DESIGN SYSTEM | The design tokens: colours for both themes, type sizes, radii, shadows, motion. See the [design system](DESIGN.md) |
| base, type, icons, avatars + names, small parts, buttons, inputs, chips / segmented control, layout bits | Shared components |
| SHELL | Header, tab bar and toast |
| SHEETS (shared shell) | The frame every bottom sheet uses |
| HOME, POST, COMPOSER, STANDINGS, PENALTY, PROFILE / STATS / BADGES / SETTINGS | One block per screen |
| SHEETS: activity, reactions, lightbox, weekly summary | The contents of individual sheets |
| ENTRY | Sign-in, start or join, account list, task editor rows |
| inside the iPhone app | Rules that apply only in the native shell |
| TUTORIAL | The walkthrough |
| TOUCH LAYER | Pressed states, sheet dismissal, pull to refresh, screen transitions |

### Script

| Heading | What is in it | Document |
|---|---|---|
| (top of the script) | `DEFAULT_PUNISHMENTS`, the penalty list of a new party, and `AV_COLORS`, the avatar colours | [penalties](design/penalties.md) |
| achievements | The badges and the test for each | [scoring](design/scoring-and-standings.md) |
| weekly challenges | Three challenges a week, worked out from the party code and the week, so nothing is stored | [scoring](design/scoring-and-standings.md) |
| helpers | Escaping, ids, seeded random numbers, week and day keys, the toast, party codes | [data and security](design/data-and-security.md) |
| avatar (procedural) | Generated avatars and profile photos as markup | [rendering](design/rendering-and-input.md) |
| untrusted data | The `clean…` functions every read goes through | [data and security](design/data-and-security.md) |
| stored shapes | Reactions as stored and as the screens read them | [data and security](design/data-and-security.md) |
| backends | `makeCloud` and `makeLocal`: reading, writing and subscribing | [data and security](design/data-and-security.md) |
| state | `HOSTED`, `NATIVE`, haptics and sounds, native setup | [rendering](design/rendering-and-input.md) |
| app lock | Face ID, Touch ID or passcode in the iPhone app. The functions for invite links follow it without a heading of their own | [iPhone app](design/ios-app.md) |
| appearance + device preferences | Theme and switches kept in this browser. Then `S` and `selfId` | [rendering](design/rendering-and-input.md) |
| diagnostics | Usage and error reports for the site's owner | [usage reports](design/usage-reports.md) |
| first-time experience (FTUE) | Anonymous first-visit statistics. Then the list of the person's parties | [usage reports](design/usage-reports.md) |
| scoring | Points, limits, streaks, ranks, last place, movement since yesterday, head-to-head, the weekly summary | [scoring](design/scoring-and-standings.md) |
| mutations | `saved`, drafts, posting, voiding, reactions, comments, changes to the party | [posts and media](design/posts-and-media.md) |
| profile photo | The crop window | [posts and media](design/posts-and-media.md) |
| AI task generation (sample capability) | Prompts, checks on AI answers, Claude on claude.ai, Gemini on the hosted site, the built-in lists | [AI suggestions](design/ai-suggestions.md) |
| punishment vote | Nominations, ballots, runoff, result, proof, reopening | [penalties](design/penalties.md) |
| seasons | Ending a season and its snapshot. Then deleting a party | [scoring](design/scoring-and-standings.md) |
| subscriptions | Entering and leaving a party, the listeners, device accounts, log out, closing sheets | [accounts and parties](design/accounts-and-parties.md) |
| photo capture, video, post pictures | Shrinking photos, re-encoding clips, small and full pictures, which reactions and comments are watched | [posts and media](design/posts-and-media.md) |
| render | `render`, `renderSoon`, keyboard focus, the change of week | [rendering](design/rendering-and-input.md) |
| onboarding | Starting and joining a party | [accounts and parties](design/accounts-and-parties.md) |
| vote helpers, app shell | The open vote, icons, header and tab bar (`renderApp`) | [rendering](design/rendering-and-input.md) |
| reporting and blocking | Report and block sheets | [posts and media](design/posts-and-media.md) |
| intro tutorial | The walkthrough, then the invite sheet | [accounts and parties](design/accounts-and-parties.md) |
| bringing people back | Reminder messages and the picture of the standings | [scoring](design/scoring-and-standings.md) |
| Home, the feed post, Board, Penalty tab, profiles, Profile: sub-pages | One function per screen, each returning HTML | [rendering](design/rendering-and-input.md) and the [UI specifications](ui/) |
| sheets, the post sheet | `renderModal` and the post sheet | [rendering](design/rendering-and-input.md) |
| events | `onClick` and the input, change and keyboard listeners | [rendering](design/rendering-and-input.md) |
| demo team, demo activity engine | A filled sample party and live sample activity | [demo team](design/demo-team.md) |
| hosted mode (Firebase) | Loading Firebase, the Firestore shim, sign-in, deleting an account | [data and security](design/data-and-security.md), [accounts](design/accounts-and-parties.md) |
| touch | Gestures and phone integration | [rendering](design/rendering-and-input.md) |
| boot | `boot`, and the calls that start the app | this page |

## Map of the repository

| Path | What it holds |
|---|---|
| `podium-or-penalty.html` | The app |
| `build.mjs` | Makes the deployable site. See [build and tests](design/build-and-tests.md) |
| `firestore.rules` | The database security rules |
| `firebase.json`, `.firebaserc`, `firebase.ai.json` | Hosting headers, emulator ports, the project id, and where the AI templates are |
| `capacitor.config.json`, `ios/` | The iPhone app. See [iPhone app](design/ios-app.md) |
| `assets/` | Icons, manifest and service worker, copied into the site as they are, and the privacy, offline and not-found pages, to which the build adds a Content-Security-Policy |
| `prompts-src/`, `prompts/` | The AI prompt templates, and the three model variants of each that `npm run build:prompts` writes |
| `scripts/` | The owner's admin tool (`admin.mjs`, `admin-lib.mjs`, `behavior.mjs`, `dashboard.mjs`), the prompt builder, the design lint, and `doc-screens.mjs`, which takes the pictures for the UI specifications |
| `scripts/demo/`, `demo/` | The live demo: its programs and its data |
| `film/` | The rendered film and the page that shows it |
| `server/ftue/` | The optional statistics server |
| `tests/` | All tests, and `harness.mjs`, which runs the app's script in Node with a stand-in browser |
| `docs/` | This documentation. Start at the [index](README.md) |
| `mockups/` | A design study that the app doesn't use |
| `.github/workflows/test.yml` | Runs `npm test` on every push to `main` and every pull request |
| `firebase-config.json`, `firebase.auth.json` | The settings of one Firebase project, ignored by git. See [setup](SETUP.md) |
| `site/`, `coverage/`, `ftue-data/`, `demo/.site*/`, `demo/.ad/`, `*.log` | Generated files, ignored by git |

## Subsystem documents

- [Data and security](design/data-and-security.md): every collection, the rules, the backends, offline use, deletion
- [Accounts and parties](design/accounts-and-parties.md): sign-in, starting, joining, inviting, leaving, app lock, walkthrough
- [Posts and media](design/posts-and-media.md): posting, photos, clips, reactions, comments, reporting, blocking
- [Scoring and standings](design/scoring-and-standings.md): points, weeks, ranks, streaks, badges, seasons
- [Penalties](design/penalties.md): the vote for last place
- [AI suggestions](design/ai-suggestions.md): Gemini, Claude and the built-in lists
- [Rendering and input](design/rendering-and-input.md): state, drawing, navigation, gestures, sounds
- [Demo team](design/demo-team.md): the sample party inside the app
- [Usage reports](design/usage-reports.md): reports to the owner and first-visit statistics
- [iPhone app](design/ios-app.md): the native shell
- [Build and tests](design/build-and-tests.md): from source to site, and every test suite
- [Class demo and film](design/class-demo-and-film.md): the live demo and the film

Guides for the person who runs the site: [setup](SETUP.md), [admin tool](ADMIN.md), [first-visit statistics](FTUE.md), [iPhone app steps](NATIVE.md), [App Store](APPSTORE.md).

Known problems and features that aren't built yet are in the [backlog](BACKLOG.md).

## Known limits of this design

- **Everything is trusted to the rules.** Points, the week a post counts for and task limits are worked out on the poster's phone. The rules check the shape and size of a post. They don't compare it with the party's task list.
- **A party is loaded whole.** Every post is downloaded when a party opens, because scores, streaks and badges are worked out from the full list. Posts come with a small picture only, but the photo or video that proves a penalty is stored inside the vote and comes along in full. The local cache makes reopening cheaper. A party with thousands of posts would need paging.
- **The app needs the network to start.** The service worker keeps the site's own files for offline use. The Firebase SDK comes from another address, so an offline start works only if the browser still has those files. The iPhone app has no service worker and shows its offline page.
- **No push notifications.** They would need a server.

## Changing it

- Keep the shape `build.mjs` expects: one `<title>`, one description, one Google Fonts link, one `<style>` block, the markup, and one `<script>` block at the very end, with the placeholder `"__BUILD__"` in it. The build stops with a message if a part is missing.
- Don't write a closing script tag inside a comment or a string in the script. The browser would end the script there when the file runs on its own.
- The page may not contain inline scripts or event-handler attributes. The Content-Security-Policy on the hosted site blocks them, although the same code works in the source file. Use `data-act`.
- A new outside address has to be added to the policy in `build.mjs`.
- The order of the sections matters where a constant is read while the script loads. `HOSTED` was once read before it was defined (fixed in commit `8329edb`).
- Anything that works only with Firebase needs a check on `HOSTED`. `tests/artifact.test.mjs` runs the app on a plain document database, to catch code that relies on Firebase. It uses a stand-in and doesn't run inside claude.ai.
