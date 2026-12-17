# Accounts and parties

A person signs in, then starts a party (a group of friends) or joins one with a five-character code or an invite link. This
document covers everything on that path: the app's state object, signing in and out, deleting an account, creating, joining,
switching and leaving parties, who owns a party, the app lock, device preferences and the walkthrough shown to newcomers.

All of it is in `podium-or-penalty.html`, in the sections headed "state", "app lock", "appearance + device preferences",
"first-time experience (FTUE)" (its end holds the list of parties), "seasons" (deleting a party), "subscriptions", "onboarding",
"intro tutorial" (with inviting), "bringing people back", "events" and "hosted mode (Firebase)". The access rules are in
`firestore.rules`. What happens inside a party is described in [posts and media](posts-and-media.md) (also reporting and
blocking), [scoring and standings](scoring-and-standings.md) and [penalties](penalties.md), the suggested task list in
[AI suggestions](ai-suggestions.md).

Two words used below:

- **Hosted** means the public website and the iPhone app that loads it. `firebase-config.js` defines `window.RCPT_FIREBASE`, which
  makes the constant `HOSTED` true. People have real accounts through Firebase Authentication.
- **Outside the hosted site** means the same file opened as a claude.ai artifact or on its own. There are no passwords there.
  "Accounts" are profiles saved in the browser. The sections below describe the hosted site unless they say otherwise.

## How it works

### Which screen is shown

`render()` decides this on every draw, in this order. There is no router: the screen follows from the state object `S`.

```mermaid
flowchart TD
  A["render()"] --> B{"S.ready, and not S.switchingParty?"}
  B -- "no" --> C["Splash: Connecting"]
  B -- "yes" --> D{"S.loggedOut?"}
  D -- "yes" --> E["renderHostedLogin(), or renderLogin() outside the hosted site"]
  D -- "no" --> F{"S.party loaded, and am I in S.members?"}
  F -- "no" --> G["renderOnboard(): choose, create or join"]
  F -- "yes" --> H["renderApp(): tabs, sheets, walkthrough, lock screen"]
```

### Starting up and signing in

`boot()` shows the splash and calls `bootHosted()`. That loads the Firebase scripts, creates the backend (the object that reads
and writes the database) with `makeCloud()` and registers `onAuth()` with Firebase. Firebase then calls `onAuth(user)` whenever
someone signs in or out, including at start-up when a session from last time is still valid. The code does not change Firebase's
default, so a session survives closing the app.

The sign-in screen (`renderHostedLogin()`) has two modes, "Log in" and "Create account", kept in `S.authForm.mode`.

- **Email and password.** `fbSubmitEmail()` handles both modes. A new password must have at least 8 characters. Firebase's error codes
  are turned into plain sentences by `AUTH_MSG`. The email stays in the form after an error; the password has to be typed again.
- **Google.** The `fb-google` action opens Google's popup. If the browser blocks popups, it uses a full-page redirect instead.
  The button is not shown in the iPhone app, because Google blocks its sign-in page inside embedded browsers.
- **Forgotten password.** The `fb-reset` action sends Firebase's standard reset email to the address typed in the form.

Email addresses are not verified, and the app has no screen for changing an email address or password.

After sign-in, `onAuth()` decides where the person lands:

```mermaid
flowchart TD
  A["onAuth(user)"] --> B["syncMyParties() and loadBlocks()"]
  B --> C{"Invite remembered?"}
  C -- "yes, and I'm not in that party" --> D["Join screen: You're invited"]
  C -- "yes, and I'm already in it" --> E["Make it the last party"]
  C -- "no, or its party can't be found" --> F["Try the last party, then the others in the list"]
  E --> F
  F -- "one loads" --> G["enterParty(code)"]
  F -- "none" --> H["Chooser: Start a party or Join with a code"]
```

Each party and the invite get three attempts, because one failed read must not look like a missing party. Here a party is only
removed from the list when the server says it does not exist. If every party fails to load, the chooser appears as well. A second
sign-in event for the person whose party is already open is ignored.

### Signing out and deleting the account

**Signing out** (Settings, "Log out of" with your name, or "Switch account"; both open the same sheet) calls `logout()`. It sends
waiting usage reports and signs out of Firebase. `onAuth(null)` clears the state and shows the sign-in screen. If the browser kept
an offline copy of the database, `clearCacheAndReload()` marks it to be wiped (`rcpt:clearcache`) and reloads the page.

**Deleting the account** (`deleteAccount()`) works in this order:

1. Collect every party the person is in, plus the ones they left (these keep a hidden note, see "Leaving").
2. If one of them is a party they created, stop and ask them to delete that party first.
3. For each party: delete their posts (with the reactions, comments and full photos), their penalty videos, their member entry, and
   the note in their own list. If a party fails, carry on with the rest, then stop with a message.
4. Delete the Firebase login.

Comments, reactions, nominations and ballots on other people's items stay, as do the person's comment on a penalty result and their
name in past penalties and season standings.
The privacy page says so for comments and reactions. Usage reports, reports about posts (see [ADMIN.md](../ADMIN.md)), the list of
blocked people and most of what is saved on the phone also stay.

### Choosing: start or join

A signed-in person without a party sees the chooser (`S.onbMode` is `"choose"`): "Start a party", "Join with a code", and "Try a demo
team", which creates a real party owned by that person and fills it with sample teammates (`startDemoTeam()`).

What is typed on these screens is copied into `S.onbDraft` and `S.joinCode` on every keystroke, because choosing an avatar redraws
the form. The avatar being prepared is in `S.draftAv`; it belongs to nobody until a member entry is written.

### Creating a party

`S.onbStep` holds the current step. Parties where people write their own tasks skip the last two.

```mermaid
flowchart TB
  A["basics: party name, your name, avatar"] --> B["mode: own tasks or suggested list"]
  B -- "own tasks" --> E["finishCreate()"]
  B -- "suggested list" --> C["theme: describe the group"]
  C -- "Suggest tasks" --> D["review: edit the list"]
  C -- "Skip for now" --> E
  D --> E
```

`finishCreate()` picks a code with `genCode()`, checks that it is free (up to six more tries), saves the party, then saves the
creator as its first member, and calls `enterParty()`. The order matters: the rules only allow a member entry in a party that exists.
The chosen type is stored as `mode` (`"personal"` or `"themed"`) and cannot be changed later.

### Joining

**With a code.** The `do-join` action accepts five characters in any case, loads the party, refuses one that is missing or being
deleted, writes the person's member entry, and enters. Knowing the code is enough: nobody approves a new member.

**With an invite link.** The link is `https://<site>/?join=CODE&from=Name`, built by `inviteUrl()`.

1. `captureInvite()` runs as soon as the script loads. It stores the code and the sender's first name on the device and removes them
   from the address bar.
2. If the person is signed out, the sign-in screen says they are invited. It cannot name the party, because the rules do not let
   signed-out visitors read one.
3. After sign-in, `onAuth()` opens the join screen with the party's name and the code filled in.
4. Joining, creating a party, or pressing "Not now" forgets the invite. A code that matches no party is dropped with a message. If
   the party could not be reached, the invite is kept for next time.

**Inside other apps' browsers.** Instagram, Facebook, TikTok and others open links in their own browser, where Google sign-in is
blocked. `inAppBrowser()` recognises them by name in the user agent, and `inAppNotice()` puts a note above the form: use email, or
copy the link (the invite is included) and open it in Safari or Chrome.

**On an iPhone with the app installed.** Invite links open in Safari, and the person can type the code in the app. The page already
listens for links handed to the app (`appUrlOpen`), but iOS does not hand it any: see "Where it differs".

### Inviting

`shareInvite()` opens the invite sheet (`inviteSheet()`, state in `S.inv`). The sender types phone numbers or email addresses, which
`parseRecipients()` separates, and each row opens Messages or Mail with the text filled in. They can also use the phone's share sheet
or copy the text. Everything is sent from the sender's own apps, at most 20 people at a time. The "Opened" tag means the message was
opened in that app; the page cannot know whether it was sent. Outside the hosted site there are no links, so a sentence with the code
is copied instead.

Push notifications need a server, so reminders travel the same way. `nudgeNotice()` offers at most one on Home (a vote waiting for
others, last week's results, or a week about to end), and `shareResults()` shares the standings as a picture.

### Being in several parties

The party name in the header opens "Your parties". The sheet lists `myParties()`, a list kept on the device. On the hosted site it is
also saved per account, so a new phone finds the same parties; `syncMyParties()` merges the two at sign-in and on pull to refresh.

- **Switching** (`switch-to-party`) checks that the party exists and calls `enterParty()`, which closes the old party's live
  listeners, clears its data and opens listeners for the new one.
- **"Join or create another party"** calls `teardownToIntro()`, which closes the current party and shows the join screen.
- **Leaving** (`leave-party`) only hides the party from the person's list. The member entry and the posts stay, others still see the
  person in the standings, and the code lets them back in. A hidden note (`left: true`) stays in their list.

A profile belongs to one party. The same person can have a different name, photo and bio in each.

### Party settings and ownership

The person who creates a party owns it (`ownerId`). Ownership cannot be handed over. There is no separate page for party settings.
The code, the member list and the tasks are under Profile, More, "Party & tasks" (`viewYouParty()`); the rest is in "Settings"
(`viewYouSettings()`) and on the Penalty tab.

| Action | Who |
|---|---|
| Invite, add a task, add or remove a penalty, open a vote, leave | any member |
| Remove a task | whoever added it, or the owner (the app's rule; the database lets any member change the list) |
| Void a post, end a season, regenerate the task list, generate penalties, add demo activity | owner |
| Delete the party | owner |

**Deleting a party** (`deleteParty()`) first marks the party `deleted: true`, so that everyone who has it open is told "The party creator
deleted this party" and taken to the join screen. It then removes every subcollection and the party itself. `deletePartyByCode()` does
the same from "Your parties" for a party that is not open.

### The app lock

An option in the iPhone app only. Settings offers the switch when `lockCheck()` finds Face ID, Touch ID or a passcode; switching
it on asks the phone to confirm once. The lock applies when the app is opened and every time it goes into the background, however
briefly. `lockHtml()` covers the app, and `unlock()` asks the phone again, which accepts the passcode as well as Face ID. It works
only with a page that contains commit `78d2728`; the site published on December 17, 2026 was older (see [iPhone app](ios-app.md)).

### Appearance and device preferences

Theme (System, Light or Dark) and the switches in Settings belong to the browser or phone, not to the account. `applyTheme()` puts
`data-theme` on the page element and, in the iPhone app, matches the status bar. With "System" it follows the phone when that changes.

### The walkthrough

The first time Home is drawn for a party on a device, `tutOpen()` starts a seven-slide walkthrough (`TUT_SLIDES`). It is marked as seen
when it opens, so leaving halfway does not bring it back. People move with Next, Back, Skip, the progress segments, a swipe or the
arrow keys. The "post" slide has a heart to try, and the "me" slide changes the real avatar colour. The last slide offers inviting to
an owner who is alone in the party, and posting to everyone else (`tutKind()`). Settings can replay it.

## How it is put together

### Main functions

| Function | Responsibility |
|---|---|
| `boot()`, `bootHosted()`, `loadFirebase()` | start the app in the right mode |
| `onAuth(user)` | everything that follows a sign-in or sign-out |
| `renderHostedLogin()`, `fbSubmitEmail()`, `AUTH_MSG` | the sign-in screen |
| `logout()`, `deleteAccount()`, `clearCacheAndReload()` | leaving |
| `accounts()`, `rememberAccount()`, `loginAs()`, `createAccount()`, `renderLogin()` | profiles without passwords, outside the hosted site |
| `renderOnboardScreen()`, `createStepBasics()` and the other `createStep…` functions, `finishCreate()` | chooser, create and join screens |
| `captureInvite()`, `pendingInvite()`, `forgetInvite()`, `inviteUrl()`, `inviteBanner()`, `inAppNotice()` | invite links |
| `enterParty(code)`, `startWatchers(code)` | open a party and its live listeners |
| `resetActiveParty()`, `teardownToIntro()` | clear the open party; go back to the start |
| `myParties()`, `rememberParty()`, `forgetParty()`, `syncMyParties()` | the list of parties |
| `lockCheck()`, `lockAsk()`, `unlock()`, `lockHtml()` | app lock |
| `applyTheme()`, `getPrefs()`, `setPref()` | device preferences |
| `tutOpen()`, `tutGo()`, `tutEnd()`, `tutHtml()` | walkthrough |

Buttons carry a `data-act` name, and one function, `onClick()`, handles them all. To find what a button does, search for its name.

### The state object `S`

`S` is the only place the current state lives. Screens are drawn from it, and nothing in it is saved by itself.

| Fields | Meaning |
|---|---|
| `backend`, `ready`, `pid`, `user`, `loggedOut`, `authForm` | storage in use, start-up finished, my id, my login, and the sign-in form |
| `party`, `members`, `log`, `flags`, `punishments`, `reactions`, `comments`, `seasons`, `media` | the open party, filled in by the live listeners after the `clean…` functions have checked the data (`media` holds full photos, fetched when needed) |
| `subs`, `switchingParty`, `syncError`, `offline` | functions that close the listeners; waiting for the next party; a listener failed; no connection |
| `tab`, `youPage`, `profileId`, `profTab`, `modal`, `lightbox`, `tut`, `locked` | what is on screen. `modal` is `{ type, … }`, the open sheet |
| `onbMode`, `onbStep`, `onbPartyMode`, `onbDraft`, `draftAv`, `invite`, `joinCode`, `aiGen` | the create and join screens |
| `draftPhoto`, `draftVideo`, `draftNote`, `draftBusy`, `pendingBallot` | a post or a ballot being prepared |
| `boardView`, `periodSel`, `feedSort`, `feedLimit`, `logCat`, `logQ`, `actFilter`, `tabScroll` | filters and scroll positions |

`resetActiveParty()` must clear every field that belongs to one party, or the next party shows the previous one's data. Some
fields (`user`, `blocked`, `authForm`, `inv`, `report`, `crop`, `locked`, `lockAvail`, `lockBusy`, `accountBusy`) are added later
and are not in the initial object.

### Stored in the database

The rules and the storage layer are described in [data and security](data-and-security.md).

| Path | Fields |
|---|---|
| `parties/{code}` | `name`, `code`, `createdAt`, `ownerId`, `mode`, `theme`, `themeGenCount`, `punishmentPool`, `customTasks`; later also `demo`, `demoSeeded`, `deleted`, `deletedAt` |
| `parties/{code}/members/{uid}` | `name`, `avatarSeed`, `avatarColor`, `joinedAt`; optional `avatarPhoto`, `bio`, `equip.title` |
| `users/{uid}/parties/{code}` | `code`, `name`, `mine` (I own it), `left` (hidden from my list). Only that person can read it |
| `blocks/{uid}` | `ids`: the people someone has blocked |

### Stored on the device (localStorage)

| Key | Content |
|---|---|
| `rcpt:self`, `rcpt:name` | last person's id; last name used, offered on the setup screens |
| `rcpt:parties:<uid>` (`rcpt:parties` outside the hosted site) | list of up to 20 parties |
| `rcpt:lastParty:<id>`, `rcpt:lastParty` | the party to open first. Both are written everywhere; the hosted site reads only the one with the id |
| `rcpt:invite`, `rcpt:invite-from` | an invite that has not been used yet |
| `rcpt:accounts`, `rcpt:session` | profiles and the "logged out" mark outside the hosted site |
| `rcpt:photo:<uid>`, `rcpt:blocked:<uid>` | profile photo for the next party; blocked people |
| `rcpt:theme`, `rcpt:prefs`, `rcpt:lock` | appearance; `autoplay`, `sounds`, `stats` and the unused `ticker`; app lock (`"1"` is on) |
| `rcpt:welcomed:<code>`, `rcpt:nudge:<code>:<what>` | walkthrough seen; reminder used or dismissed |
| `rcpt:clearcache` | wipe the offline copy of the database at the next start |

## Rules and edge cases

- Codes use the capital letters except I and O, and the digits 2 to 9. That gives about 33.5 million codes.
- Party names have at most 32 characters, people's names 24 and bios 150 in the forms. The database allows up to 80, 80 and 200.
- Any signed-in person can read one party's main document if they know the code (this is how joining works). Nobody can list parties,
  and members, posts and votes are readable by members only.
- A post stores the name and avatar its author had when it was made. The feed shows a member's current ones and uses the stored ones
  only for someone who is no longer a member. Comments always show the stored name.
- Parties saved without an `ownerId` treat the earliest member as the owner (`partyOwnerId()`).
- The device list holds 20 parties. Older ones drop off the list; the membership is not affected.

## Why it is this way

- The invite is kept on the device because it has to survive the sign-in, which can reload the page.
- A party that could not be loaded is kept in the list. Earlier the app forgot it after one failed read (commit `8329edb`).
- Leaving keeps a hidden note so that deleting the account can also clean up parties the person left (commit `a8e7bc1`).
- A party is marked as deleted before its contents are removed, so others get an explanation and do not see their feed empty itself.
- Invites go through the sender's own Messages or Mail app, so no phone number or address reaches the app's servers.
- The sign-in screen is a real HTML form so that password managers recognise it (commit `71316bd`).
- The offline copy belongs to the person who signed in, so it is wiped when they leave (commit `fa355d1`).
- The walkthrough replaced an earlier guided tour with arrows, and the "add to home screen" prompt was removed at the same time
  (commit `d123b45`). The reasons were not recorded, nor was a reason for leaving out a transfer of ownership.

## Where it differs from what is intended

Found by reading the code. Those marked * were also confirmed by running the page in the test harness with a stand-in database.

| Intended | What happens now |
|---|---|
| Anyone can delete their account. | * If a party the person was in has since been deleted by its owner, its note can still be in their list. The rules then refuse the clean-up and deletion stops with "Couldn't remove your posts from …" every time. For a party they had left, the app offers no way to remove the note. |
| Deleting the account is all or nothing. | * Firebase asks for a recent sign-in only at the last step. By then the posts and memberships are gone, but the login is not. |
| "Log out" works on the chooser. | * Nothing appears: `renderOnboard()` draws only the photo-cropping sheet. A person without a party cannot sign out or delete the account. |
| Switching or leaving always ends on a screen. | * If loading the party fails, or the next party in the list no longer exists, the app stays on "Connecting…" until it is reloaded. |
| Rejoining brings everything back. | * The posts come back, but `do-join` overwrites the member entry, so the bio, the title and the join date are lost. |
| One tap creates one party. | * The buttons stay active while the party is saved, so a quick second tap creates a second party. |
| "Join or create another party" can be undone. | * The chooser has no link back to the party that was open. Reloading reopens it; the iPhone app has to be closed and started again. When a party is deleted, everyone in it also lands on a setup screen, even someone who has other parties. |
| Opening the app goes straight to Home. | * If the party arrives before the member list, the "Start a party" form is drawn for a moment. |
| Edits to a suggested task list last until it is saved. | They live only in the input fields. Choosing another number of tasks redraws the review step from the original list. In an existing party, any live update (a friend posting) redraws it too. |
| Unblocking someone works everywhere. | `loadBlocks()` merges the phone's list with the account's, so another phone that still lists the person blocks them again. |
| Invite links open the iPhone app. | They open Safari. The project has no Associated Domains entitlement, the setting that lets iOS hand a site's links to an app (see [APPSTORE.md](../APPSTORE.md)). |
| A party leaves the list only when it is gone. | "Delete" in "Your parties" on a party that can't be loaded, for example because of a bad connection, says "That party was already gone" and removes it from the list and the account, although it still exists (`deletePartyByCode()`). Its code brings it back. |
| The lock keeps others out, and the owner in. | * If the phone's passcode is removed while the lock is on, it can never be confirmed and the app stays locked. The lock screen is also drawn only on return, so iOS may show the last screen in the app switcher (not tested on a phone). |

Limits: a party cannot be renamed, given a new code or handed to another owner, and a member cannot be removed, although the rules
would let the owner rename it and delete a member entry. An owner must therefore delete the party, for everyone, before deleting their
own account. The owner can also leave; the party then goes on without anyone who can void posts until they rejoin. On a shared phone,
the next person to sign in is offered the previous person's name, because `rcpt:name` and the other saved keys are kept at sign-out.

## Tests

| File | Covers | Run |
|---|---|---|
| `tests/e2e.test.mjs` | start, join, wrong codes, invites, leaving, party deletion, account deletion, finding parties on a new device | `npm run test:e2e` |
| `tests/rules.test.mjs` | who may read and write parties, members and the private list | `npm run test:rules` |
| `tests/logic.test.mjs` | chooser, typed text, invite parsing and links, in-app browsers, walkthrough, app lock, theme, blocking | `npm run test:logic` |
| `tests/ftue.test.mjs` | the newcomer's path as recorded by the first-visit statistics ([FTUE.md](../FTUE.md)) | `npm run test:ftue` |
| `tests/artifact.test.mjs` | starting and joining on claude.ai's database | `npm run test:artifact` |

`npm test` runs them all; the suites that use the database need Java for the Firestore emulator. The harness replaces Firebase
Authentication, so these are not tested automatically: real sign-up, Google sign-in and its redirect, password reset, the "recent
sign-in" error, wiping the offline copy, switching parties, and Face ID on a phone.

## Changing it

- Any new field that belongs to one party must be cleared in `resetActiveParty()`.
- A new field in a party, a member entry or the private list must also be added to `validParty`, `validMember` or the
  `users/{uid}/parties` rule in `firestore.rules`, or every save is refused. Add it to `cleanParty()` or `cleanMember()` too.
- Call `enterParty()` only for a party you know exists. For a missing one its listener never answers.
- After setting `S.switchingParty`, make sure every way out sets it back to false.
- Sheets (`S.modal`) are drawn only inside a party. On the setup screens, add the sheet to `renderOnboard()`.
- `onAuth()` can run more than once for the same person. Keep its early return.
- Renaming a `data-act` can break the statistics (`FTUE_ACTS`), the sounds (`HAPTIC_LIGHT`, `HAPTIC_WARN`) and the tests.
- Test sign-in changes both in a browser and in the iPhone app ([NATIVE.md](../NATIVE.md)); local set-up is in [SETUP.md](../SETUP.md).
