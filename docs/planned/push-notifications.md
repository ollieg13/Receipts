# Push notifications

**Status: not built.** Today the app can only show things while it is open: a number on the bell, a dot on Penalty, one notice on Home, and reminders that a member shares in the group chat by hand.

Everything below "The problem" is a proposal. Choices that belong to the owner are under [Open questions](#open-questions). Statements marked *(look up)* or *(try)* weren't checked for this plan. Related: [closing the week](weekly-close.md), [penalties](../design/penalties.md), [iPhone app](../design/ios-app.md), [usage reports](../design/usage-reports.md).

## The problem

| What people run into | Evidence |
|---|---|
| A comment or reaction stays unseen until the author opens the app. | `activityItems()` works the list out on the phone from data that is loaded. Nothing runs while the app is closed |
| A vote waits for people who don't know about it. It can only be closed early once half the members have voted, and nothing ends a vote that is ignored. | `voteNeedsMe()` draws a dot and a notice on Home. `closeVoteEarly()`. `nudgeNotice()` asks someone who has voted to share a text |
| The last day passes unnoticed. The row "{time} left this week. Nudge the group?" reaches only people who open the app in the last 36 hours. | `nudgeNotice()` |
| Nobody learns that a friend has passed them. | `rankMoves()` is only used to draw arrows |

A phone can be reached while the app is closed only by a server that sends the message. The comment above `nudgeNotice()` gives this as the reason for the shared texts. The service worker (`assets/sw.js`) handles files and has no code for messages, `firebase.json` has no functions, and the iPhone project has no push plugin or entitlement.

## What it should do

1. After your first post, or when a vote opens, Home shows one row: "**Turn on notifications?** Comments, votes and the last day of the week." with "Turn on" and an x.
2. "Turn on" opens the page Notifications. Its switch makes the phone ask for permission. The phone's question never comes without a tap.
3. From then on five kinds of message arrive. A tap opens the place it is about, in the right party.

| Kind | Sent when | To | Title | Second line |
|---|---|---|---|---|
| Comments | Somebody comments on your post or penalty video | its author | "{name} commented on your post", later "{name} and 2 others commented on your post" | "{party}" |
| Reactions | Somebody reacts for the first time | its author | "{name} reacted to your post", with others as above | "{party}" |
| Passed | A post lifts somebody from behind or level with you to above you, and you have points this week | the person passed | "{name} passed you" | "{party} · {name} 45 pts, you 40 pts" |
| Penalty votes | Nominations open | everyone | "Nominate a penalty for {name}" | "{party} · Last in week 51" |
| | The same, for the person in last place | that person | "You finished week 51 last" | "{party} · The vote for your penalty is open" |
| | Voting or a runoff starts | everyone | "Cast your ballot for {name}" | "{party} · 4 penalties to choose from", or "{party} · Runoff after a tie" |
| | 24 hours before the vote ends, your part is missing | those people | "Your vote is missing" | "{party} · 5 of 8 are in" |
| | The penalty is decided | the person in last place | "Your penalty is decided" | "{party} · Post a photo or video as proof" |
| Last day | 24 hours before the week ends, or after quiet hours | everyone | "Week 51 ends in 16 hours" | "{party} · You're #3 with 20 pts" |

The messages contain names, the party's name and numbers. They never contain the text of comments, captions, tasks or penalties, because a message can be read on a locked phone. You get no message about what you did yourself, from people you blocked, or while you are looking at the app.

**Quiet hours** are 22:00 to 08:00 on the person's phone, on from the start. Messages wait until the end. Comments, reactions and "passed" then come as one: "{party}: 3 comments, 5 reactions". A vote message is dropped if the person has voted in the meantime.

**Limits.** One message per post and kind in 30 minutes; a later one replaces the earlier one on the phone. "Passed" at most once a day per party. At most 12 a day per person, not counting votes and the last day, which are always sent. After three weeks without opening the app messages stop, until it is opened again.

## Screens and states

**Settings** gets a row "Notifications" in the group "Preferences", with "On", "Off" or "Blocked by your phone" below it. It opens a new page under Profile, built from the existing `.set-sec`, `.set-list`, `.set-row` and `.sw`. Unlike the present rows, the whole row can be tapped, so that it reaches 44 px. "Back" returns to Settings.

| Part | Content |
|---|---|
| Top | Switch "Notifications", "On this phone" |
| "Quiet hours" | Switch "Quiet hours", "Messages wait until the morning". When on: "From" and "To", time fields of 48 px |
| One group per party, with its name as heading | Switch "All from {party}". When on, five switches: "Comments on your posts", "Reactions to your posts", "When someone passes you", "Penalty votes", "Last day of the week" |

| Situation | What the page shows |
|---|---|
| Not asked yet | The top switch, off. Turning it on asks the phone |
| Allowed | Everything |
| Refused on the phone | "Your phone blocks notifications from Receipts. You can allow them in the phone's settings." The switches are disabled |
| iPhone, in a browser | "On an iPhone this works from the home screen. Tap Share, then Add to Home Screen, and open Receipts from there." No switch |
| Another app's browser, or a browser without support | "This browser can't show notifications. Open Receipts in Safari or Chrome." |
| Old version of the iPhone app | "Update the app to get notifications." |
| Saving fails | The switch goes back, and the usual message appears |
| claude.ai and single-file versions | No row in Settings |

The row on Home is the last in the order of notices. "Turn on" and the x both end it for this device. It isn't shown where the page has no switch, except in a browser on an iPhone. A new `localStorage` key `rcpt:push` remembers this, with the device's random id.

## How it would be built

```mermaid
flowchart LR
  app["App saves a comment, post or vote"] --> db["Firestore"]
  db -->|"change"| fn["Cloud Functions"]
  clock["Cloud Scheduler, every 15 minutes"] --> fn
  fn -->|"reads push, blocks"| db
  fn --> fcm["Firebase Cloud Messaging"]
  fcm --> web["Browser: service worker"]
  fcm --> apns["Apple's push service"]
  apns --> ios["iPhone app"]
```

### Stored data

| Path | Field | Type | Meaning |
|---|---|---|---|
| `push/{uid}` | `devices` | map, up to 10 | `{ deviceId: { token, kind, at } }`. `kind` is `web` or `ios`. The top switch is on if this device is in the map |
| | `tz` | text, 64 | Time zone of the phone used last |
| | `quiet` | map | `{ on, from, to }`, minutes after midnight |
| | `parties` | map, up to 40 | `{ code: { on, comment, reaction, passed, vote, week } }`. Missing means on |
| | `seen` | number, ms | Last opening, written at most once a day |
| `pushed/{uid}` | `day`, `n`, `last`, `waiting`, `due` | | Server only: count of the day, last message per key, messages held by quiet hours and when they are due |
| `pushstats/{day}` | one number per kind | | Server only: how many were sent |

**Rules:** `push/{uid}` gets the same rule as `blocks/{uid}`, readable and writable only by that person, with a fixed set of fields and the sizes above. Nobody else in the party can see a device token. `pushed` and `pushstats` need no rule, since what isn't listed is refused. "Passed" uses the week totals planned in [scores checked by the server](server-checked-scores.md); without them every post would read all posts of its week.

### In the app

| Place | Change |
|---|---|
| `loadFirebase()` | Loads `firebase-messaging-compat.js` only when notifications are on or the page is open. The policy in `build.mjs` already allows its address, and calls to `*.googleapis.com` |
| `firebase-config.json` | `vapidKey`, the public key for web messages. Without it the feature is off, like `ftue.url` |
| `pushOn()`, `pushOff()`, `pushSync()` (new) | Ask, get the token with the existing service worker, save it; remove it; renew token, `tz` and `seen` at the start |
| `assets/sw.js` | `push` shows the message with a `tag`, so a later one replaces it. `notificationclick` brings the open app to the front or opens `/?open=...` |
| `bootHosted()`, `onAuth()` | Read `open` (kind, party, post) as `?join=` is read now, keep it through sign-in, switch party, open the comments, Penalty, Standings or Home |
| `logout()`, `deleteAccount()` | Before signing out: remove this device. When the account is deleted: remove `push/{uid}` |
| `forgetParty(code, true)` | Sets that party to off. Until [leaving is real](member-management.md), a person who leaves stays a member in the database and would go on getting messages |
| `viewYouSettings()`, `viewYou()`, `viewHome()` | The row, the page `notifications` and the notice |

### On the server

A new folder `functions/` with its own configuration file and deploy command, so that `npm run deploy` keeps working on the free plan. `core.mjs` decides who gets what and takes the sender, the database and the clock as arguments, like `createIngest` in `server/ftue/core.mjs`. `index.mjs` connects it:

| Function | Starts on | Does |
|---|---|---|
| `onComment`, `onReaction` | a change in `comments/{id}`, `reactions/{id}` | Compares before and after. The author is `log/{id}.memberId`, or `footage.by` for `pun-<week>` |
| `onTotals` | a change in `totals/{weekKey}` | Compares the sums before and after, and finds who was passed by a person whose points went up |
| `onVote` | a change in `punishments/{key}` | One message per step. The key is week, phase, round and runoff, as in `nudgeNotice()` |
| `everyQuarter` | every 15 minutes | Last day, missing votes, waiting messages. The same run [closes weeks](weekly-close.md) |
| `onPushGone` | `push/{uid}` is deleted | Deletes `pushed/{uid}` |

Each message goes through one function `deliver(uid, message)`: switches, blocks, limits, quiet hours, then sending to every device. Firebase may start a function twice for the same change, so the change's id is kept in `pushed` and checked. A token that the service reports as gone is deleted. Parties with `demo: true` and members with a `demo_` id are skipped.

### iPhone

- **Website.** iOS shows web notifications only for a site on the home screen, from iOS 16.4, and only after a tap. The manifest already says `standalone`. The app's earlier hint about the home screen was removed in commit `d123b45`, so the page has to explain it. A home screen app keeps its own storage, so people probably have to sign in again *(try)*.
- **iPhone app.** The web view can't use web push, and `sw-register.js` skips the service worker there. The shell needs a push plugin, the Push Notifications entitlement, two callbacks in `AppDelegate.swift`, a paid Apple developer account ([NATIVE.md](../NATIVE.md)) and an Apple push key, which is stored in the Firebase console. `@capacitor/push-notifications` returns Apple's own token on iOS; Cloud Messaging needs one of its own, so either another plugin or sending to Apple directly is needed *(try)*. This is a new app version, not a web release.

**Products and plan:** Cloud Messaging, Cloud Functions, Cloud Scheduler. Functions and Scheduler need the pay-as-you-go plan (Blaze). The project is on the free plan. **Existing data** doesn't change; people without a `push` document get nothing.

## Edge cases and abuse

- **Opening and cancelling a vote again and again** sends nothing new, because the step's key was used. Reacting, taking it back and reacting again counts as the same reaction.
- **A flood of comments** becomes one message in 30 minutes. A blocked person causes none.
- **A post that is voided** sends nothing. A "passed" message that was already sent stays.
- **Two people on one phone.** Logging out removes the device. If that fails offline, the next sign-in on this phone must replace the token, and the server deletes a token from an older `push` document.
- **Several phones** all get the message. Reading it on one doesn't remove it from the others.
- **App open.** The service worker shows nothing if a window of the app is visible. Safari may insist that every message is shown and stop delivery otherwise *(try)*. Then it is shown anyway.
- **Time zones.** Quiet hours follow the person, the end of the week follows the party.

## Privacy and cost

- Google delivers the messages, and Apple those for Apple devices. They see a token, the names and the text above. `assets/privacy.html` has to say this, and that the app keeps a delivery address per device, the settings and the time of the last visit. The answers for App Store Connect need a check.
- Cloud Messaging itself is free of charge *(look up that this still holds)*. To look up: free amounts and prices of Cloud Functions and Cloud Scheduler. Set a budget alert first; an alert doesn't stop spending.
- One comment costs about four reads and two writes in the database, a vote step about two reads and one write per member.

## How to measure it

| Question | Source |
|---|---|
| How many turn it on, refuse or turn it off again? | New usage reports `dx("push_ask", { a })` with `shown`, `on`, `later`, `denied`, and `dx("push_set", { k, on })` |
| Which kinds bring people back? | `dx("push_open", { k })` when a message opened the app, compared with `pushstats` |
| Do more people vote? | Ballots per member and time from opening to result, before and after, from stored votes |
| Do more people return? | `backNextDay` and `backInWeek` in `scripts/behavior.mjs`, for people with and without notifications. People who turn them on are probably more active anyway, so this proves no cause |

The new reports need a case in `describe` and a line in [ADMIN.md](../ADMIN.md). First-visit statistics: `push_asked` and `push_answered` (`how`: `on`, `later`, `denied`) in `EVENTS` of `server/ftue/catalog.mjs` and in `FTUE_EVENTS`. A kind that many people turn off should be off by default.

## Tests to add

- `tests/push.test.mjs` (new, plain Node with a stand-in sender and clock): each kind, its recipients and texts; blocks, people who left, quiet hours across midnight, limits, the same event twice, dead tokens, demo parties; no user-written text in any message.
- `tests/rules.test.mjs`: `push/{uid}` for its owner and for others, extra fields, sizes; `pushed` and `pushstats` refused.
- `tests/logic.test.mjs`: every state of the page, the order of notices, `?open=` before and after sign-in and for a party the person isn't in, logging out, the stand-in for the iPhone plugin.
- `tests/ftue.test.mjs` fails by itself if the two event lists differ. `tests/build.test.mjs`: no `vapidKey`, no feature.
- By hand, because no test can show it: Android, a desktop browser, an iPhone with the site on the home screen, the iPhone app; locked, closed and open.

## Steps

1. **Count first.** Plan, budget alert, `functions/` with `core.mjs`, running without sending. `pushstats` shows how many messages a person would get. Set the limits from that.
2. **Votes, on the web.** Page, quiet hours, service worker, opening the right place. Votes first, because the group waits for them.
3. **Comments and reactions.**
4. **Last day and missing votes.** They need one end of the week and an end of the vote for the whole party: [closing the week](weekly-close.md), steps 2 and 4.
5. **Passed,** once the totals exist ([scores checked by the server](server-checked-scores.md), step 3).
6. **The iPhone app,** once the developer account exists.

## Open questions

| Question | Recommendation |
|---|---|
| Move the project to the pay-as-you-go plan? | Yes, if notifications are wanted at all. Everything here depends on it |
| Which kinds are on from the start? | All five, with the limits. Check after a month which ones are turned off |
| Show the text of comments? | No. Offer it as a setting if people ask |
| Tell the group when the penalty video is posted? | Leave it out at first. It is pinned to the feed for three days |
| iPhone: website first or app first? | Website. It needs no Apple account and proves the server part |
| Quiet hours per party? | No. One setting per person is enough |

## Alternatives considered

- **Keep sharing by hand.** Free and already there. It depends on one person acting, and can't tell you about a comment.
- **Reminders made on the phone** in the iPhone app (a local notification for the last day). Needs no server, and works only for times known in advance and only in the app. Possible as a small step before step 6.
- **E-mail.** Reaches everyone who signed up, but needs a sending service, and few people would want one for each comment.
- **Web push without Cloud Messaging.** The message is then encrypted between the server and the browser, so Google can't read it. The server has to handle keys, retries and each browser's service itself.
- **A Cloudflare Worker** like the one in `server/ftue`, called by the app after each save. Avoids the paid plan. An app that is closed too early skips the call, a modified one can fake it, and the Worker needs a key with full access to the database.
