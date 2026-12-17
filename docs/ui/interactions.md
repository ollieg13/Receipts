# Interactions

How the interface of Receipts responds: rules that hold on every screen. What each single control does is in [screens.md](screens.md). How the code receives taps and gestures, with function names and thresholds, is in [rendering and input](../design/rendering-and-input.md). Colors, sizes and components are in [DESIGN.md](../DESIGN.md).

[Buttons](#buttons-and-other-controls) · [Tap areas](#tap-areas) · [Forms](#forms) · [Messages](#messages) · [Sheets](#sheets) · [Gestures](#gestures) · [Motion](#motion) · [Vibration and sound](#vibration-and-sound) · [Keyboard](#keyboard) · [Screen readers](#screen-readers) · [Reduced motion](#reduced-motion) · [Light and dark](#light-and-dark) · [Text size](#text-size) · [Screen widths](#screen-widths) · [Differences](#where-it-differs-from-what-is-intended) · [Tests](#tests)

## Buttons and other controls

| Kind | Style | Use |
|---|---|---|
| Main | Green, 52 px high (`.btn`) | The one thing to do next |
| Small | 44 px high (`.btn.sm`) | Inside cards, rows and forms |
| Quiet | Grey (`.btn.ghost`) | Cancel, Back and other second choices |
| Destructive | Red (`.btn.hot`) | Confirming a deletion or logging out, and posting a penalty |
| Text | Green text (`.link`) | "Forgot password?", "Not now", "See all" |
| Icon | 44 px round (`.icon-btn`), 36 px in sheets and cards | Bell, x, share, three dots |
| Chip | 32 px high, fully rounded (`.chip-b`) | Filters, "Void", "Delete", "Remove". A selected filter is inverted |
| Segments and tabs | 36 px high (`.seg`, `.tabs`) | Choosing one of two or three views |
| Switch | 48 by 28 px (`.sw`) | Settings that are on or off |

**Pressed.** Main, small and red buttons shrink to 98% and darken a little. Quiet buttons, icon buttons and rows take a darker grey. Chips, tabs, the party name and the bottom bar fade to 60%. The change takes 120 ms.

**Pointer over it.** Only for devices with a mouse: buttons brighten or take a darker grey, and names turn green.

**Disabled.** Main and quiet buttons are at 40% strength and don't respond. These are the only buttons that are ever disabled:

| Button | Disabled |
|---|---|
| "Post · +{n} pts" | Until there is a picture and no clip is being processed. The button then says "Add a photo or video to post" |
| "Post" under Penalty video | The same, without a different text |
| "Start the vote" | Until enough members have nominated. The rule is written below |
| "Send report" | Until a reason is chosen |
| "Suggest tasks", "Generate" | While a list is being written |
| Sign-in buttons | While signing in |
| Buttons for deleting a party or the account, "Try a demo team" and "Add more activity" | While that runs |

Everything else stays active and explains with a [message](#messages) what is missing. A task that has reached its limit is faded, but a tap still explains when it is available again.

**Busy.** What tells the person that something is running:

| Action | Sign |
|---|---|
| Opening the app, switching party | The screen "Connecting…" |
| Signing in | "Please wait…" on the button |
| Posting | The post is on Home at once, with "Sending…" instead of the time |
| Reading a photo | Message "Processing photo…" |
| Preparing a clip | Spinner, "Processing video…" and a progress bar |
| Writing tasks or penalties | "Writing your task list…", "Writing penalties…" |
| Suggesting points | Message "Suggesting points…" |
| Deleting a party or the account | "Deleting…" on the button |
| Demo data | A line that names the current step |
| Refreshing | A spinning circle at the top |
| Anything else that is saved | No sign. The change shows at once and is taken back if saving fails |

**Changes show first and are saved after.** A like, comment, setting or new task appears immediately. If saving fails, the screen returns to what it was and a message explains. Without a connection, changes wait and are sent when it returns; the [offline bar](screens.md#the-frame) says so.

## Tap areas

The rule is at least 44 by 44 px. Controls that look smaller get an invisible border, for example chips (32 px high, 44 to tap), tabs and segments (36, 44), small icon buttons (36, 44) and color dots (28, 44).

These are smaller than the rule: the switches in Settings (28 px high, and the row around them isn't tappable), the reaction chips and "View all comments" (32 px), the flag on a comment (14 px), text links and names (the height of the text), the parts of the tutorial's progress bar (18 px high), the period menu on Standings (36 px). Color dots are 36 px apart, so their areas overlap.

## Forms

- Labels stand above the field. Examples inside a field are in a lighter color and disappear when typing.
- The field in use has a 2 px green border.
- Length is limited while typing. There are no counters. The name and category in a suggested list have no limit while typing and are cut when they are saved (60 and 28 characters).
- **Checks happen when the button is pressed**, one at a time, and the problem is shown as a message at the bottom of the screen. Fields aren't marked. Exceptions: sign-in, Invite friends and the generated lists show their errors in the form.

| Where | Rule | Text |
|---|---|---|
| Start a party | Name of the party, 1 to 32 characters | "Name your party" |
| Start or join a party | Your name, 1 to 24 characters | "Add your name" |
| Join a party | Five characters | "Check the code" |
| | The code exists | "No party with that code" |
| Suggested tasks | A description, up to 300 characters | "Describe your group first" |
| Review | At least one task | "Add at least one task" |
| New task | A name, up to 48 characters | "Name the task" |
| | Points 1 to 50 (3 to 40 in a suggested list), corrected without a message | |
| Suggest points | A name | "Name the task first" |
| Post | A picture | "Add a photo or video to post this" |
| | The task's limit isn't reached | "Already posted today. It resets at midnight", "You've posted the maximum this week. It resets Monday", "Available again in {time}" |
| Nominate | A choice or a text, up to 160 characters | "Choose or write a penalty" |
| Submit ballot | At least one penalty | "Select at least one" |
| Generate penalties | A description, up to 200 characters | "Describe how harsh the penalties should be" |
| Add or replace generated penalties | At least one | "Nothing to add", "Nothing to save" |
| Feedback | Some text, up to 600 characters | "Write a few words first" |
| Invite | A phone number or e-mail address | "Type a phone number or an email first", or the error under the field |
| Comment, new penalty | Nothing typed | No message; nothing happens |

**What survives.** A post that isn't finished (task, caption, photo) is kept for three days on the device if the app closes, and comes back with "Draft restored". Closing the sheet discards it. A clip isn't kept. Other fields can be emptied when the screen redraws, for example because a friend posts; the list is in [rendering and input](../design/rendering-and-input.md#what-a-redraw-keeps).

## Messages

A short message (`toast()`) appears in a dark box 16 px above the bottom bar (light box in the dark theme), also over sheets and the photo viewer. It stays for 2.4 seconds, can't be tapped, and is replaced by the next one. There is never an undo.

Messages for missing input are in the table above, and those that belong to one screen are in [screens.md](screens.md). The rest:

| Event | Message |
|---|---|
| Posted | "Posted. You're #{rank}" or "Posted. Up to #{rank}" |
| Post, draft, comment | "Draft restored", "Deleted", "Post voided", "Void removed", "This post has enough comments already" |
| Vote | "Nominations are open", "Nomination saved", "Voting is open", "Ballot saved. Results show once everyone has voted", "The result is in", "It's a tie, so there's a runoff between the top options", "Back to nominations", "Cleared", "Comment posted" |
| A vote that has changed on another phone | "This vote already moved on", "This vote already closed", "There's no penalty to assign yet", "At least half the party needs to vote first" |
| Party | "Code copied", "Left {code}. You can rejoin any time with that code", "Party deleted", "The party creator deleted this party", "Can't find that party anymore", "That party was already gone", "Only the party creator can delete it" |
| Lists | "Task added", "Task list updated", "Added", "Season {n} archived" |
| Profile and settings | "Saved", "App lock is on", "Couldn't turn on the app lock" |
| Connection | "Back online" |
| Saving failed | "Couldn't save that. Check your connection and try again." |
| A post wasn't saved | "Couldn't post that. Check your connection and try again." |
| Other failures | "Couldn't delete that post. Try again.", "Couldn't post that comment. Try again.", "Couldn't finish deleting. Try again.", "Couldn't share that", "Couldn't copy that", "Couldn't read that image", "Couldn't read that video", "That video is too large. Try a shorter one.", "This browser can't process videos", "Couldn't use that photo. Try another.", "Couldn't suggest points. Enter your own.", "Couldn't delete your account. Try again." |
| Demo data | "Demo activity added to {party}", "Added 18 posts with reactions and comments", "Couldn't create the demo team", "Couldn't set up the demo team", "Couldn't add activity" |
| A tap that failed for an unknown reason | "Something went wrong. Try again." |

Wording: one or two short sentences without an exclamation mark. A single short sentence usually has no final period. Failures begin with "Couldn't" and, where something helps, say what to do.

## Sheets

A sheet slides up from below in 300 ms over a darkened screen, with a short bar at the top to drag it by. Only one can be open.

Ways to close it:

| Way | Notes |
|---|---|
| The x, "Cancel" or "Close" | |
| A tap on the dark area | Inside the column only |
| Dragging it down | On the bar or title, or on the content when that is scrolled to the top. More than 110 px, or a quick flick |
| The back swipe from the left edge | |
| Escape | |

On a touch screen the sheet slides out in 200 ms. With a mouse it disappears at once.

**Sheets that must be answered** ignore a tap beside them, dragging and the back swipe: Your photo always, the demo team while it is set up, and deleting an account while it runs. These have no x. Escape still closes them, which isn't intended.

**Closing means leaving it.** The New post sheet discards the post, also after a tap beside it. A report keeps nothing. Text in the feedback sheet is kept until the app is reloaded, and the invite sheet until then or until another party is opened.

**While a sheet is open**, the party keeps updating behind it. The sheet doesn't move or close, and keeps its scroll position and the field in use.

Questions before an action use a sheet (Log out, Delete your account, Fill with demo activity) or a text in the page with two buttons (Delete party, End season). The actions without a question are listed in [screens.md](screens.md#where-it-differs-from-what-is-intended).

## Gestures

| Gesture | Where | Result | The same without the gesture |
|---|---|---|---|
| Pull down | Any screen in a party, scrolled to the top | The page follows with resistance and a circle with an arrow appears. The arrow turns when it is far enough. On release the app connects again, for at least 0.7 s | None needed: updates arrive by themselves |
| Swipe sideways | Home, Standings, Penalty, Profile; not on a page opened from them | Next or previous tab. The page follows the finger, and resists at the first and last tab | Bottom bar |
| Swipe from the left edge | Anywhere except the tutorial, the lock screen and Your photo | Back, or closes the sheet or photo. Nothing if there is nothing to go back to. A round arrow follows the finger and turns green when it is far enough | Back button, x |
| Drag down | Sheet, photo viewer | Closes it. Springs back if released too early | x, tap |
| Hold, about half a second | Someone else's post | Post options | The three dots |
| Double tap | Photo or clip | Adds a heart | The heart button |
| Swipe sideways | Tutorial | Next or previous step | "Next", back arrow |
| Drag, pinch, mouse wheel | Your photo | Moves and zooms the picture | The slider zooms. Moving has no other way |

Rows that scroll sideways (people, categories) and the left 22 px don't start a tab swipe. Scrolling, or tapping an empty spot, closes the keyboard. Gestures are for touch only; a mouse uses the buttons.

## Motion

Three durations and one curve (`--d-press`, `--d-state`, `--d-screen`, `--ease`).

| What | How | Duration |
|---|---|---|
| Pressing a control | Shrinks or changes color | 120 ms |
| Switching tab with the bottom bar, "Latest" / "Top posts", tabs on Standings and Profile | Cross-fade | 120 ms |
| Switching tab with a swipe | Old screen out, new one in, sideways | 300 ms |
| Opening a page | Slides in from the right over the old one | 300 ms |
| Back | The page slides out to the right | 300 ms |
| Sheet in, out | Slides | 300 ms, 200 ms |
| Photo viewer in, out | Fades in; closes at once | 200 ms |
| Message, switch, segment | Fades or moves | 200 ms |
| Bars and progress lines | Grow to their value | 300 ms |
| New post in the feed | Fades in | 200 ms |
| Your heart | Grows a little and settles | 200 ms |
| Heart of a double tap | Appears and fades | 600 ms |
| Tutorial step | Picture and text slide in; bars and rows follow one after another | 300 ms, plus up to 0.4 s of delay |

Slides and cross-fades between screens use View Transitions, a browser feature (in iOS since version 18). Without it the new screen fades in, or just appears. The two bars stay in place during a transition.

Only waiting signs repeat: the spinner while a clip is processed and the circle while refreshing. Clips in the feed also play in a loop, without sound; Settings has a switch for that.

## Vibration and sound

Vibration exists only in the **iPhone app**. Sound works everywhere, can be turned off in Settings ("Sounds"), and follows the iPhone's silent switch. Sounds are short tones made by the app, without files.

| Event | Vibration | Sound |
|---|---|---|
| Ordinary button or link | none | short click |
| Tab, filter, switch, color, opening Your parties, Activity, a page under Profile, Post options; the x of a sheet | light | short, slightly lower click |
| Heart or reaction, "Next" and "Back" in the tutorial | light | the same |
| The post button in the bottom bar | medium | short rising note |
| Post sent, app unlocked, last step and heart of the tutorial | success | two notes |
| Deleting, removing, leaving, logging out, blocking, canceling or closing a vote | warning | low note |
| A gesture has gone far enough; hold | light; medium for hold | none intended |
| Refresh finished | success | none |
| Connection lost | warning | none |
| Photo or clip tapped, also twice for a heart; tap beside a sheet; typing | none | none |

A vote that was submitted, a save or an error have no signal of their own; they only have the click of the button.

## Keyboard

**On a phone**

| Field | Return key |
|---|---|
| Party name, invite code, e-mail | Goes to the next field |
| Your name, password | Presses the main button |
| Comment | Sends it |
| Phone number or e-mail (invite), new penalty | Adds it |
| Display name, task search | Closes the keyboard |
| Caption, bio and other boxes with several lines | New line |
| Name of a new task, custom penalty, comment on a result, season name | Nothing |

Points use the number keyboard, and e-mail the e-mail keyboard. In the **iPhone app** the bottom bar slides away while typing, the field in use moves to the middle of the screen, and the bar with arrows above the keyboard is hidden.

**On a computer**

- Tab reaches every control, and the one in use has a 2 px green outline.
- Enter and Space press buttons, and open the scoreboard card, photos and clips.
- Escape closes the photo viewer or the sheet, and skips the tutorial.
- The left and right arrow keys move through the tutorial.
- Inside a sheet or the photo viewer, Tab stays inside.
- There are no other shortcuts. The arrow keys don't move between tabs or segments.

## Screen readers

What is there:

- Icon buttons have a spoken name ("Close", "Activity (3 new)", "Post options"). Icons themselves are skipped.
- The scoreboard card reads as "This week: rank 2 of 5, 45 points. Open standings", and people in the row as "{name}, rank 1, 60 points, new post".
- Sheets, the photo viewer, the tutorial and the lock screen are announced as dialogs. Sheets and the viewer receive the focus when they open and give it back when they close.
- Messages and the offline bar are announced without interrupting.
- The current tab, the selected segment, switches, hearts and report reasons carry their state.

What is missing is listed [below](#where-it-differs-from-what-is-intended). Nothing here was tried with VoiceOver or another screen reader for this document.

## Reduced motion

If the phone or computer asks for less motion, slides and cross-fades between screens are left out, and every other animation and transition is shortened to a thousandth of a second. Things still end up where they should. The spinners stand still, so only the text next to them shows that something is running. Pages, sheets and the pull to refresh still follow the finger.

Two things don't follow the setting: clips still start by themselves (there is a separate switch), and tapping the current tab still scrolls smoothly to the top.

## Light and dark

- Settings, Appearance: "System" (at first), "Light", "Dark". The choice is kept on the device (`rcpt:theme`) and applies at once. With System, the app changes together with the phone.
- `applyTheme()` sets `data-theme` on the page, and the light theme replaces the color tokens. Both sets are in [DESIGN.md](../DESIGN.md).
- The same in both: medals, avatar colors, the photo viewer (always black), text on photos, the Google button, and the picture made by Share the results (always dark).
- **iPhone app:** the clock and battery change with the app's theme.
- In a browser, the color of the browser's own bar follows the phone's setting, not the choice in Settings.
- The privacy, not-found and offline pages follow the phone's setting.

## Text size

Type sizes are in `rem`, so they follow the default text size of a browser. The smallest text is 11 px (labels in the bottom bar). Most fields use 16 px. iPhone browsers zoom in on a field with smaller text, and commit `27adaa4` gives that as the reason for this size.

Long text wraps. Names and titles in rows are cut with "…". The heights of the top bar, the bottom bar, buttons and the chart are fixed or have a minimum in px.

The iPhone app doesn't follow the iPhone's Larger Text setting, because nothing in the code connects the two, and it doesn't allow zooming with two fingers. The website allows zooming. No larger size has been checked; see the plan in [UI-REWORK-PLAN.md](../UI-REWORK-PLAN.md), section 7.

## Screen widths

| Width | Layout |
|---|---|
| Up to 380 px | The row for adding a task in a suggested list takes two lines |
| Up to 430 px (phones) | The column fills the screen, without side borders |
| Over 430 px (tablet, desktop) | The same column, 430 px wide and centered, with a hairline on each side. Sign-in, setup and the tutorial are up to 460 px wide |

| Height | Layout |
|---|---|
| Up to 700 px | Smaller pictures and gaps in the tutorial |
| Up to 640 px | A smaller picture in the post sheet, so the task stays visible |

The iPhone app is held upright only. On an iPad it also turns, and shows the same column. The installed web app asks for upright. On a phone held sideways in a browser the layout is the same, with little height; this hasn't been checked.

## Where it differs from what is intended

Found by reading the code and the pictures; not reproduced in a running app. Faults in redrawing, gestures and focus are listed in [rendering and input](../design/rendering-and-input.md#where-it-differs-from-what-is-intended).

| Intended | Now |
|---|---|
| At least 44 px to tap | Not met by the controls listed under [Tap areas](#tap-areas) |
| One green button per screen | Invite friends has "Add", one per person and "Share…". An open vote has "Nominate" and "Start the vote" |
| A message never hides what you are doing | In the post sheet it covers the caption field (pictures A13 and B10) |
| A message can be read | The one after leaving a party contains the code needed to return. It disappears after 2.4 seconds like the others |
| State is readable without sight | The options of a ballot, filter chips, reaction chips, colors, and the check mark on members who have voted have no spoken state |
| Every field has a name | The caption, task search, custom penalty, new penalty, feedback and the row for adding a task to a suggested list have only an example text. "Choose from the list…" and the fields of generated penalties have nothing |
| Errors are announced | Sign-in, invite and AI errors, and "Writing your task list…", appear silently |
| The tutorial works with a keyboard and screen reader | The progress bar is hidden from screen readers but its seven parts still receive the focus. The tutorial and the lock screen don't take the focus |
| Headings give the structure | Screens in a party have no first-level heading. Titles are second level |
| Fields don't zoom on an iPhone | The fields of a suggested task list and the period menu use 14 px, so Safari can zoom in |
| Sounds don't double | The heart in the tutorial plays the click and its own sound. "Next" to the last step plays two sounds |
| Each event has its signal | Design rules ask for a success signal after a vote or save and a warning after an error. Neither is built. A post that couldn't be saved plays the success signal too |
| The backdrop gets lighter while a sheet is dragged | It first jumps to a darker shade, most visibly in the light theme, because the script uses its own color instead of the token |
| The area beside the column has its own shade (`--outer`) | The page's own background covers it, so it has the same color as the column |

## Tests

| What | Where |
|---|---|
| Sizes, colors and radii in the style sheet | `npm run lint:design` |
| Messages, rules of the forms, sheets, gesture thresholds, vibration, sounds, themes of the status bar | `tests/logic.test.mjs` |
| Every screen drawn without an error | `tests/artifact.test.mjs`, `tests/safety.test.mjs` |

Not covered by any automatic test: how screens look, tap areas, focus, the Tab order, Return and Escape, contrast, reduced motion, text size and screen widths. Vibration, sound and the feel of gestures need a phone. Commit `27adaa4` records an automatic accessibility check without contrast or label problems, for an earlier design that was replaced.
