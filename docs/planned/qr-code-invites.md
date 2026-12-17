# QR code invites

**Status: not built.** Today a party is shared as a link through Messages, Mail, the share sheet or the clipboard, or by saying the
five-character code; the app has no QR code.

Everything below is a proposal, except where it says "today". How inviting works today is described in
[accounts and parties](../design/accounts-and-parties.md).

## The problem

- **Friends in the same room have no direct way in.** `inviteSheet()` is made for sending: it asks for phone numbers or email addresses,
  one message per person. The other way is to read the code aloud, and the friend must first find the site, sign in and choose "Join with
  a code".
- **Showing the code isn't enough.** The invite code is on the "Party & tasks" page (`viewYouParty()`) and on the last slide of the
  walkthrough, but not the address it belongs to.
- **The project already has a generator for QR codes**, used only by the tools for the class demo.

## What it should do

For the person who invites:

1. They open "Invite friends" and press "Show QR code", or press "QR code" beside the invite code on "Party & tasks".
2. A sheet "Scan to join" shows a large code with the party's code below it.
3. They hold up the phone. Several friends can scan one after the other.

For the friend:

1. They open the phone's own camera and point it at the code. The phone offers to open the link.
2. The link is the ordinary invite link, so "You're invited" follows, as after a tapped link.

The app gets no scanner of its own. The camera app already does this, and it works for people who don't have Receipts yet. With
[joining by name](join-with-a-name.md) the friend would only type a name. Without it, the login form still follows the scan.

## Screens and states

Components and rules are those of [DESIGN.md](../DESIGN.md).

| Place | Change |
|---|---|
| Invite sheet (`inviteSheet()`) | A quiet full-width button (`.btn.ghost.wide`) "Show QR code" with a new line icon, directly below the introduction and above the phone number field |
| Invite code card on "Party & tasks" (`viewYouParty()`) | A third button "QR code" below "Invite" and "Copy code", in the quiet style |
| New sheet, `S.modal` `{ type: "qr", from: "invite" or "party" }` | See below |

**Scan to join**, from top to bottom:

- Title "Scan to join" and the usual x.
- The code, centred on a white area with rounded corners (`--r-card`). It is black on white in the light and the dark theme, because
  cameras read that most reliably.
- "Friends point their phone's camera at this code and open the link that appears."
- "Party code" and the code in the style `.code`. Below: "Anyone who scans this can join {party}. In the iPhone app, enter the code instead."
- "Back to invite", only if the sheet was opened from the invite sheet. What was typed there is still in `S.inv`.

| State | What happens |
|---|---|
| Open | No loading state: the picture is made on the device at once, also without a connection |
| The picture can't be made | The sheet shows the party code and the link as text. It should not happen with the links the app makes |
| Not on the hosted site (claude.ai, single file) | No button. There are no invite links there (`HOSTED` is false) |
| A live update while the sheet is open | The sheet stays as it is. The picture is kept and not calculated again |
| The creator deletes the party | `teardownToIntro()` closes the sheet, as it does with every other |

For screen readers the picture has the label "QR code with the invite link for {party}". The party code below is the alternative for
people who can't scan. Opening the sheet makes the same quiet sound and tap as other sheets (`HAPTIC_LIGHT`).

**Size.** The link without a name, `https://receipts-crew.web.app/?join=ABCDE`, has 41 characters and gives a code of 29 by 29 squares.
With the required white margin of four squares on each side that is 37. At 7 CSS pixels per square the picture is 259 pixels wide. It
fits a phone 320 pixels wide, and whole pixels keep the edges sharp. If the link is longer (another domain), the number of pixels per
square goes down until the picture fits the width of the sheet (272 pixels on that phone).

**The sender's name is left out of this link.** `inviteLink()` adds `&from=Name` so that the page can say who sent it. When
people stand together that isn't needed, and a longer link means smaller squares. Some long names don't fit at all: a Chinese character
becomes nine characters in an address, and 24 of them exceed the generator's limit of 213 bytes. Without a name the screen reads "You've been invited to a
party", which `inviteBanner()` already handles.

## How it would be built

### Can the existing generator be used?

Yes, by copying it into the page. It is in `scripts/demo/intake.mjs`, from `QR_ECC_M` to `qrSvg()`, about 140 lines and 7.5 KB, without any
library. `qrMatrix(text)` returns the squares as rows of true and false, `qrSvg(text, { quiet })` the finished picture. `film/show/server.mjs`,
`scripts/demo/stage.mjs` and `scripts/demo/run.mjs` import it from there; `film/show/` has no generator of its own.

| Finding | Consequence |
|---|---|
| The module also imports Node's `http`, `fs` and others | The page can't load the file as it is |
| The page is one file, and `build.mjs` copies its script without joining modules | The functions have to be in `podium-or-penalty.html` |
| `qrMatrix()` uses `Buffer`, which browsers don't have | Replace that one line with `new TextEncoder().encode(text)`. Nothing else in these functions depends on Node |
| It supports sizes 1 to 10 and one level of error correction (M, which survives about 15% damage) | Enough: the link needs size 3 |
| The existing test checks the size and the corner marks, and `npm test` doesn't run it | New tests, see below |

Checked for this plan on 17 December 2026: 43 codes made by `qrMatrix()` from invite links (40 party codes without a name, three with names
of different lengths) were all read back exactly by the QR reader built into macOS. One code took about 10 ms on a Mac; a phone will need
longer. They weren't scanned from a screen.

The file doesn't say where the generator comes from. Its structure resembles a published one (Project Nayuki). Find that out before it
goes into the public site: if it is based on it, the licence notice has to stay with the code.

### Changes in the page

| Code | Change |
|---|---|
| New section "QR code" beside "inviting" | `qrMatrix()`, `qrSvg()` and `inviteQr()`, which returns the picture for the open party and remembers the last one by its link |
| `NAV_ICONS` | A new icon `qr` on the 24 grid with a 1.75 stroke. The demo stage (`scripts/demo/stage.html`) has one that can serve as a model |
| `inviteSheet()`, `viewYouParty()` | The buttons, with `data-act="open-qr"` and `data-from` |
| `onClick()` | `open-qr` sets `S.modal` and records the event. "Back to invite" uses the existing action `share-invite` |
| `renderModal()` | Draws the sheet with `sheetWrap()` |
| `HAPTIC_LIGHT` | `open-qr` |

The link is `inviteUrl(S.party.code)` without a second argument. If [member management](member-management.md) is built first, use its
`joinCode()` here and for the code shown below the picture. Black and white are written into the picture itself, like the colors of
the Google logo on the sign-in form, so the stylesheet needs no new colors. Add a sentence about this exception to `DESIGN.md`.

Caching matters because `render()` draws the whole screen after every live update. Without it each update would calculate the code again.

**No changes** to stored data, `firestore.rules`, Firebase products, the security policy of the page or `captureInvite()`. Nothing to migrate.

## Edge cases and abuse

- **A photographed code works like a forwarded link.** Today anyone who has it can join, the party code can't be changed, and nobody
  approves new members. The sheet says that anyone can join. Removing a member, changing the code and approval are planned in
  [member management](member-management.md).
- **The iPhone app isn't opened.** Links open in the browser, because the project has no Universal Links (see
  [iPhone app](../design/ios-app.md)). Someone who has the app types the code there; the sheet says this.
- **Scanners inside other apps** may open the link in their own browser. `inAppNotice()` covers that for the apps it recognises.
- **Old phones without a QR reader in the camera** use the party code.
- **Automatic dark mode.** Some Android browsers can recolor pages. Check that the code stays black on white there.
- **The screen dims or locks** while several people scan. A tap keeps it awake; see the open questions.
- **On a computer** the sheet is as wide as the app's column (430 pixels) and the code as large as on a phone. Zooming the page enlarges it.
- **A party name with markup** appears in the sheet and in the label, so both must go through `esc()`.

## Privacy and cost

The picture is calculated on the device. No service sees the link, the party's code or the person who shows it. The privacy page doesn't
need a change. There is no running cost. The page's script grows by about 8 KB before compression.

The friend's camera app or scanner reads the link. What it does with it depends on the phone.

## How to measure it

| Question | Where |
|---|---|
| Is it used? | `dx("invite_send", { via: "qr", n: 1, from })` each time the sheet opens. "Invited someone" in `scripts/behavior.mjs` then counts it. `view` also records the sheet as `sheet:qr` by itself |
| In the first five minutes? | New value `qr` for `via` in `invite_sent` in `server/ftue/catalog.mjs`. Without it the server drops the property |
| Do people join this way? | Not visible in the first version. `party_join` with `via` `invite` counts tapped and scanned links together |

`invite_send` then means "shown", as it already means "message opened" for texts: the app can't know whether anyone scanned the code.

## Tests to add

- `tests/units.test.mjs`: the page's `qrMatrix()` returns the same squares as the one in `scripts/demo/intake.mjs` for links of different
  lengths, so that the two copies can't drift apart. The invite link gives 29 squares. One stored result that was read by a real scanner.
- `tests/logic.test.mjs`: the sheet opens from both places, contains the code and no sender's name, returns to the invite sheet with the
  typed recipients, and isn't offered off the hosted site. The second drawing uses the stored picture.
- `tests/safety.test.mjs`: a party name with markup on this sheet.
- `tests/ftue.test.mjs`: `via` `qr` passes the catalog.
- By hand: iPhone and Android cameras, light and dark theme, low brightness, at arm's length.

## Steps

1. Clear up the origin of the generator. Copy it into the page with the two-copies test. Nothing visible changes.
2. Add the sheet and the button on "Invite friends", with the event and its place in the catalog.
3. Add the button on the invite code card.
4. Update `docs/ui/screens.md`, `DESIGN.md` and the description of inviting in `docs/design/accounts-and-parties.md`.

Each step can ship alone. The feature doesn't wait for [joining by name](join-with-a-name.md), but at least its first step (open on "Create
account") should come before, because everyone who scans and has no account meets that form.

## Open questions

| Question for the owner | Recommendation |
|---|---|
| Count scanned links separately? A marker such as `&q=1` in the link would do it, with 33 squares per side in place of 29 | Not at first. Add it if the sheet is opened often and the effect is unclear |
| Keep the screen on while the code is shown? Browsers offer a "wake lock" for this; support on the phones in question must be looked up | Leave it out until someone misses it |
| Offer the code as a picture to save or print? | Later. A printed code stays valid as long as the party exists, so it needs a changeable party code first |
| Show the code on the walkthrough's last slide? | No. "Invite friends" on that slide leads to it with one more tap |

## Alternatives considered

- **A web service that draws the code.** It would see every party code, and the page's security policy would have to allow it.
- **A library.** The page has no packager, so a library would be pasted in as well, and the project already has a generator.
- **A shared module that `build.mjs` inserts.** One copy in place of two. But the app file must also run on its own, without the build.
- **Showing the code directly on the invite sheet.** It would push the fields for sending down by about 300 pixels.
- **A scanner inside the app.** Needs camera permission and code to read pictures, and helps only people who already have the app open.
