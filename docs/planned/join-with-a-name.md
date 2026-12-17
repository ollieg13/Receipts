# Join with a name

**Status: not built.** Today an invited person must first create an account with an email address and a password, or with Google.

Everything below is a proposal, except where it says "today". How signing in and joining work today is described in
[accounts and parties](../design/accounts-and-parties.md).

Words used here: a **guest** is a person who joined with only a name. Firebase calls this an *anonymous* account: a normal account
with its own id (`uid`), but nothing to sign in with. **Linking** adds an email address or Google to that account and keeps its id.

## The problem

- **An invited person meets a login form.** An invite link leads to `renderHostedLogin()`, which asks for an email address and a
  password (or Google). Only after that does the join screen ask for a name, the one thing the party needs.
- **The form opens on the wrong side.** `onAuth(null)` sets `S.authForm.mode` to `"signin"`, also with an invite waiting. A new person
  sees "Log in", a password field and "Forgot password?", and has to find "Create account".
- **It is hardest where links are often opened.** Browsers inside other apps block Google sign-in, so `inAppNotice()` leaves the choice
  between a new password and copying the link to another browser.

How many people stop at the form is not known. Usage reports are sent only after someone has signed in, and the first-visit statistics
are off as long as `firebase-config.json` has no `ftue.url`.

## What it should do

### First step: open on "Create account"

A person who comes from an invite link and has not signed in on this device before sees the form on "Create account". The line under
the heading becomes "Create an account to join the party. If you have one, choose Log in." Everyone else sees "Log in" first, as today.

### Joining

1. The person taps the invite link. The screen says "You're invited" and "Sam invited you to a party. Choose a name to join."
2. They type a name and press "Join".
3. The party opens with the walkthrough, as today. The avatar is a random shape; the walkthrough and the profile let them change it.

The link "Log in or create an account" on the same screen leads to today's form.

### Keeping the account

Until a guest adds a login, the account exists only in that browser. The app says so and asks, but never blocks anything that a member
does in a party:

- Home shows a row: "**Keep your account.** Add an email or Google." with "Add". The x hides it for three days. Home shows one row at a
  time: a waiting vote or penalty comes before this one, "Invite friends" after it.
- After the first successful post, the sheet "Keep your account" opens once by itself.
- Settings has the row "Keep your account" with "Only in this browser. Add an email or Google."
- Logging out and starting a party of one's own ask for it first.

After an email address and password, or Google, the message is "Account saved. You can now log in on any phone." Name, posts and points
stay, because the id stays the same.

## Screens and states

Components and rules are those of [DESIGN.md](../DESIGN.md): one filled button per screen, sentence case, errors in words.

**You're invited** (new, in `renderHostedLogin()`, for a signed-out person with an invite)

| State | What is shown |
|---|---|
| Ready | Heading, the field "Your name" ("First name or handle", 24 characters), the button "Join", the note "No email or password needed. Until you add one, your account exists only in this browser.", the link "Log in or create an account", and "By joining you agree to the house rules: nothing abusive, hateful or sexual." with the privacy link |
| No name typed; joining | Message "Add your name"; the button is disabled and says "Joining…" |
| No connection, too many tries | The text from `AUTH_MSG` under the field. The name stays |
| The invite matches no party | "That invite link doesn't match a party anymore", then today's form |
| Joining by name is off in Firebase | Today's form on "Create account" |
| Someone has signed in on this device before | Today's form on "Log in", with the link "Join with just a name" |
| Inside another app | Above the field: "This page is open inside another app. Your account would exist only there. Copy the link and open it in Safari or Chrome to keep it." with "Copy the link" (`copy-login-link`, as today) |

**Keep your account** (new sheet, `S.modal.type` `"keep"`)

| State | What is shown |
|---|---|
| Ready | "Your account exists only in this browser. Add a login so you don't lose your place in {party}.", "Email", "Password" ("At least 8 characters"), "Save my account", then "or" and "Continue with Google". The iPhone app leaves out Google, as the sign-in form does |
| Saving; something is wrong | The button is disabled and says "Saving…"; the text from `AUTH_MSG` in the sheet |
| Login already belongs to another account | "That login already has an account. Your points here can't be moved to it. Use another email, or log out and log in with that one." |
| Saved | The sheet closes with the message above |

**Log out** for a guest: "You can't log back in yet", "You joined without an email. If you log out, nobody can open this account again.
Your posts stay in the party." Buttons: "Keep my account" (filled), "Log out anyway" (red), "Cancel". Today's sheet promises "You can log
back in from this device at any time", which would be false for a guest.

**Other places.** The member list in "Party & tasks" shows the tag "Guest". The last line of Settings reads "You joined without an email.
Your account exists only in this browser." On "Let's get started", "Start a party" opens the sheet for a guest, and the demo team is left out.

## How it would be built

Products: Firebase Authentication with the anonymous provider, and Firestore. No server code, so the free Spark plan is enough for the
feature itself. The provider is switched on with `"anonymous": true` under `providers` in `firebase.auth.json` and deployed as described
in [SETUP.md](../SETUP.md) (step 6). The installed Firebase tools accept that setting. A new setting `"guests": true` in
`firebase-config.json` makes the page offer it, so it can be turned off without changing code.

| Existing code | Change |
|---|---|
| `onAuth(null)`, `renderHostedLogin()` | First step: start with mode `"signup"` if `pendingInvite()` is set and `rcpt:self` is empty. Later: draw the new screen. What is typed is kept in `S.guest` (`name`, `busy`, `error`), because a redraw empties fields |
| New action `guest-join` | Sets `DX.how = "guest"`, calls `_fb.auth.signInAnonymously()`, and leaves the rest to `onAuth()`. `auth/admin-restricted-operation` and `auth/operation-not-allowed` mean that the provider is off |
| `do-join` | Its second half becomes a function `joinParty()`, used by the form and by guests. [Member management](member-management.md) plans the same function: build it once |
| `onAuth(user)` | Stores `guest: user.isAnonymous` in `S.user` (it is set in two places). If `S.guest` holds a name and the party was found, it calls `joinParty()` and skips the join screen. If the invite is dead, it deletes the new guest and shows the form |
| New `keepAccount()` | `currentUser.linkWithCredential()` for a password, `linkWithPopup()` for Google. Afterwards it updates `S.user` and draws the screen itself: Firebase reports a sign-in only when the id changes, so `onAuth()` does not run |
| `logout()`, `renderModal()` | The guest version of the sheet |
| `renderOnboard()` | Must draw the log-out sheet and the new sheet. Today it draws only the photo-cropping sheet, so "Log out" does nothing there |
| `deleteAccount()` | Works for guests. If Firebase asks for a recent sign-in, a guest can't give one: sign out instead, because the remaining login holds no personal data |
| `cleanMember()` | Keeps the new field `guest`. Otherwise saving the profile would drop it and the rules would refuse the save |

If a popup is blocked, Google uses a full-page redirect. Nothing reads the result of a redirect today (`getRedirectResult()` is never
called), so that has to be added or a failed link would show no message.

**Stored data.** One new optional field: `guest` (true or false) in `parties/{code}/members/{uid}`. One new key on the device:
`rcpt:keep:<uid>`, the time the reminder was last closed. After linking, the app removes `guest` from the open party's member entry, and
from other parties when they are next opened. There is nothing to migrate: existing accounts all have a login, and an entry without the
field counts as not a guest.

**Rules.** `signedIn()` is also true for guests, so reading a party, posting, reacting and voting need no change. Draft of the rest:

```
function isGuest() { return request.auth.token.firebase.sign_in_provider == 'anonymous'; }
// validMember: 'guest' joins the list of allowed keys, and (!('guest' in d) || d.guest is bool)
// parties/{code}:   allow create: if signedIn() && !isGuest() && …            a guest can't own a party
// members/{mid}:    create and update also need (!isGuest() || request.resource.data.get('guest', false) == true)
```

With the last line a guest can't save a member entry without the tag. People with a login may keep an old tag until the app removes it.

**To test against the real project before building further:** linking an email to a guest account that is several weeks old (Firebase asks
for a recent sign-in before some changes, and a guest has nothing to sign in with), and that the rules no longer see `anonymous` right
after linking. If they do, call `getIdToken(true)` first.

## Edge cases and abuse

| What happens | Result for a guest |
|---|---|
| The browser restarts, or the link is opened there again | Still signed in. The link opens the party with "You're already in that party" |
| Website data is cleared, or a private window is closed | The login is gone for good. The member entry and the posts stay in the party |
| The site isn't opened in Safari for a while | WebKit has announced that it deletes a site's stored data after seven days of Safari use without a visit. To be checked for the current iOS. This is the main reason to ask early |
| The link is opened in another browser | A second, separate member. Browsers don't share their storage |
| The page is added to the iPhone's home screen, or the iPhone app is installed | Expected to start signed out. To be tested |

- **Lost guests stay in the standings.** `ranked()` lists every member, and `lowScorer()` picks last place from that list. A guest who
  lost the login scores 0 every week and so usually comes last and is given the penalty. The creator must be able to remove a member
  before this ships; the rules allow it, but there is no button today.
- **Coming back after a loss** makes a second member, often with the same name. The old posts can't be moved: the rules never allow a
  post to change. The creator sees both entries, the old one tagged "Guest", and removes it.
- **Inside another app** the account lives in that app's browser. Opening the same link there again should find it (to be tested). It is
  the only way back, so there the sheet "Keep your account" opens right after the walkthrough.
- **Several members for one person, or strangers with a leaked link.** Both are possible today, since email addresses aren't verified,
  nobody approves new members and a party code can't be changed. Joining by name makes both quicker. The tag and removal by the creator
  are the answer for groups of friends. [Member management](member-management.md) adds a changeable code and approval. With approval on, a
  guest asks to join like everyone else.
- **Scripts.** Anyone can create guest accounts with the site's public key. Enforcing App Check for Authentication and Firestore would
  hinder that (see [SETUP.md](../SETUP.md)).

## Privacy and cost

- The app stores less about a guest: a name, an avatar and posts, and no email address. Usage reports are linked to the guest's id.
- `assets/privacy.html` has to change: "Your account" (nothing but the name until a login is added), "Deleting your data" (a guest must
  delete the account from the same browser), and "By creating an account you agree", which becomes "By joining".
- A guest causes the same database reads and writes as any member.
- To look up before turning it on: the free plan's limit on active users, the limit on new accounts per hour from one network address (an
  event may share one), and whether App Check for Authentication needs a paid upgrade. Also whether Firebase is set to delete anonymous
  accounts after 30 days. That option must stay off, because it would also delete guests who still take part.

## How to measure it

Turn on the first-visit statistics before the first step, or there is nothing to compare with. They see people who never sign in.

| Question | Where |
|---|---|
| How many invited people get into the party? | The funnel "Arrived by invite link" in `server/ftue/catalog.mjs`: `app_opened`, `signed_up`, `party_joined` |
| Does the first step help? | `auth_mode_switched` with `to` `signup` among people with `entry` `invite` should fall. In the usage reports: `act` with `fb-mode` before `signup` when `session.inv` is true |
| How many join by name? | New value `guest` for `method` in `auth_submitted`, `auth_failed` and `signed_up`. `ftueAuth()` and `ftueFromDx()` need it too, or guests count as `other` and their errors as `google` |
| How many add a login, and where? | New usage-report kinds `keep_open` (`from`: home, post, in_app, settings, logout, party), `keep_ok` and `keep_err` (`how`, error code) |
| How many are lost? | Member entries with `guest` and no post or visit for two weeks, counted by `npm run admin` |

Adding a login mostly happens after the first five minutes, so it belongs in the usage reports. `npm run admin` should print "guest" where
it shows a person's email address.

## Tests to add

- `tests/logic.test.mjs`: the form opens on "Create account" with an invite, on "Log in" without one and on a device that was used before.
  Every state of the new screen and sheet, with names that contain markup.
- `tests/rules.test.mjs`: with a token whose `sign_in_provider` is `anonymous`: joining with and without `guest`, saving the profile,
  posting, voting; creating a party is refused. A linked person can remove the tag.
- `tests/e2e.test.mjs`: join by name, post, link, and find the same posts. The harness needs stand-ins for `signInAnonymously`,
  `linkWithCredential` and `linkWithPopup`, including their errors.
- `tests/ftue.test.mjs`: the new value `guest` passes the catalog.
- By hand, on a real project: Safari, Chrome on Android, a browser inside another app, the iPhone app, and an old guest account.

## Steps

1. Open on "Create account" after an invite link. A few lines and one test; no change to rules or Firebase.
2. Draw the log-out sheet on the setup screens, so that a person without a party can leave. It is needed later and fixes a known bug.
3. Let the creator remove a member (planned in [member management](member-management.md)).
4. Publish the rules with `isGuest()` and the field `guest`. Nothing changes for anyone yet.
5. Build the "Keep your account" sheet, the Settings row and the guest version of the log-out sheet, behind the `guests` setting.
6. Build the name screen and `guest-join`, update the privacy page, run the tests by hand, then turn on the provider and the setting.
7. Add the reminders on Home and after the first post.

## Open questions

| Question for the owner | Recommendation |
|---|---|
| What may guests do in a party? | Everything a member may, votes included. Only starting a party needs a login, because a lost creator can't be replaced |
| Offer joining by name inside other apps' browsers? | Yes, with the notice and the sheet right after the walkthrough. Refusing would keep the obstacle where it is highest |
| Who sees the tag "Guest"? | Everyone in the party. The members can read the field anyway, and it explains a name that appears twice |
| Join by name with a typed code, without a link? | Not in the first version. It can follow once joining by link works well |
| How strongly should the app ask for a login? | As described: a row that can be closed and one sheet. No deadline |

## Alternatives considered

- **Create the guest as soon as the link opens.** The screen could then name the party, because the rules let only signed-in people read
  it. But every visitor would leave an account behind, including those who never join.
- **Email link without a password.** Still needs an address and a trip to the mailbox before the first look at the party.
- **A personal link or code that opens the account on another phone.** A link would work like a password and would end up in the same
  chats as invites. A short-lived code needs server functions, which the free plan doesn't include.
- **Letting the creator move a lost guest's posts to the new entry.** The rules would have to let one person change who wrote a post.
