# Screens and sheets

Every screen and sheet of Receipts: what it is for, what it shows from top to bottom, its states, and what each control does. Read [How to read the specifications](README.md#how-to-read-the-specifications) first. Rules that hold everywhere (pressed buttons, closing sheets, messages, gestures) are in [interactions.md](interactions.md).

The function that draws each screen is named in brackets after its title.

**Before a party:** [Loading](#loading) · [Sign in](#sign-in) · [Let's get started](#lets-get-started) · [Start a party](#start-a-party) · [Join a party](#join-a-party) · [Tutorial](#tutorial)

**In a party:** [Frame](#the-frame) · [Home](#home) · [A post](#a-post) · [Standings](#standings) · [Penalty](#penalty) · [Profile](#profile) · [Pages under Profile](#pages-under-profile)

**Sheets:** [New post](#new-post) · [Comments](#comments) · [Reactions](#reactions) · [Activity](#activity) · [Post options, Report and Blocked people](#post-options-report-and-blocked-people) · [Invite friends](#invite-friends) · [Your parties](#your-parties) · [Weekly summary](#weekly-summary) · [Share the results](#share-the-results) · [Penalty video](#penalty-video) · [Your photo](#your-photo) · [Generated lists](#generated-lists) · [Feedback, account and demo sheets](#feedback-account-and-demo-sheets)

**Over everything:** [Photo viewer](#photo-viewer) · [Lock screen](#lock-screen) · [Something went wrong](#something-went-wrong) · [Pages outside the app](#pages-outside-the-app)

[Where it differs from what is intended](#where-it-differs-from-what-is-intended)

---

## Before a party

![Contact sheet A1 to A8: sign in, create account, Let's get started, Start a party, choosing the type, describing the group, reviewing the suggested tasks, and the first step of the tutorial](images/screens-a1.jpg)

*A1 to A8. The build in the pictures had no AI set up, which is why A5 says "Suggested task list" and A7 shows the notice about the AI.*

### Loading

(`renderSplash`) Shown while the app connects, and while it switches to another party. See the first picture of [screens-w.jpg](images/screens-w.jpg).

- Logo and "Receipts", and below it "Connecting…". Nothing to press.
- If Firebase can't be loaded, the text becomes "Couldn't reach the server. Check your connection and reload." There is no reload button.
- In the iPhone app the green launch image covers this screen until the app is ready. If the site can't be reached at all, the app shows its [offline page](#pages-outside-the-app).

### Sign in

(`renderHostedLogin`; pictures A1, A2, B1, B2) For a person who isn't signed in.

From top to bottom:

1. Logo and "Receipts". Heading "Track tasks with friends." with the second line in green. "Post proof, earn points, beat your friends."
2. Segmented control: "Log in" (selected at first) and "Create account".
3. "Email", with the example "you@example.com".
4. "Password", with "Your password", or "At least 8 characters" when creating an account.
5. An error in red, if there is one.
6. Main button: "Log in" or "Create account".
7. "Forgot password?", only under Log in.
8. A line with "or", then "Continue with Google". **iPhone app:** neither is shown, because Google blocks its sign-in there.
9. When creating an account: "By creating an account you agree to the house rules: nothing abusive, hateful or sexual." Always: a link "Privacy and house rules".

| Control | What happens |
|---|---|
| "Log in" / "Create account" (segments) | Changes the form. The e-mail stays, the password is emptied, the error goes away |
| Main button, or Return in the password field | The button becomes "Please wait…" and is disabled, as is the Google button. On success the app continues to the party, the invitation or "Let's get started". On failure the form comes back with an error and an empty password field |
| "Forgot password?" | Sends an e-mail and shows "Password reset email sent". With an empty e-mail field: "Enter your email above first." |
| "Continue with Google" | Opens Google's window. Closing that window gives no error. If the browser blocks the window, the whole page goes to Google |

Errors (`AUTH_MSG`):

| Situation | Text |
|---|---|
| Wrong e-mail or password | "Wrong email or password." |
| Address not valid | "That email address doesn't look right." |
| Nothing typed | "Enter your email address." or "Enter your password." |
| Password too short | "Pick a password with at least 8 characters." |
| Address already used | "There's already an account with that email. Try logging in." |
| No account | "No account with that email yet. Create one first." |
| Account disabled | "This account has been disabled." |
| Too many tries | "Too many tries. Wait a minute and try again." |
| No connection | "Can't reach the server. Check your connection." |
| The way of signing in is switched off in Firebase | "That way of signing in isn't turned on." |
| The reset e-mail can't be sent | "Couldn't send that email." |
| Anything else | "Couldn't sign in. Try again." or "Google sign-in didn't work. Try email instead." |

Two notices can appear above the form:

- **Invite link** (B1, B2): the heading becomes "You're invited" with "Log in or create an account to join the party." and a row "{name} invited you to a party. Sign in or create an account to join it."
- **Opened inside another app** such as Instagram: "This page is open inside another app, where Google sign-in is usually blocked. Use your email below, or copy the link and open it in Safari or Chrome." "copy the link" copies the address and shows "Link copied. Paste it into Safari or Chrome."

**claude.ai version** (`renderLogin`): no passwords. The heading is "Welcome back" with a list of accounts saved on the device (avatar, name, party, "last used"), or "Get started" if there are none. A tap on an account opens it and the x removes it from the list at once. Below: "Create new account", "Try the demo team", and "Accounts are profiles saved on this device. They aren't protected by a password."

### Let's get started

(`renderOnboardScreen`, mode `choose`; picture A3) For a signed-in person without a party.

- Heading "Let's get started." and "Start a party for your friends, or join one with a code."
- Two large rows: "Start a party" ("Set one up in under a minute") and "Join with a code" ("Got an invite code from a friend?").
- "Just looking? Try a demo team". It changes to "Setting up…" and is disabled while the demo starts; see [Setting up the demo team](#feedback-account-and-demo-sheets).
- "Log out". It should open the [Log out](#feedback-account-and-demo-sheets) sheet. Nothing appears at present.

### Start a party

(`createStepBasics`, `createStepMode`, `createStepTheme`, `createStepReview`) Two steps, or four if the app suggests the tasks. From the second step on, a row of numbered circles shows the progress; finished steps have a check mark and only the current step shows its name.

**Step 1, Basics** (A4). "Start a party", "Name it and choose how you'll show up.", and a back arrow to the previous screen.

| Field or button | Rule |
|---|---|
| "Party name", example "Study Group" | Required, 32 characters |
| "Your name", example "First name or handle" | Required, 24 characters. Filled in with the name used last on this device |
| "Your avatar" | A generated shape. "Shuffle" draws another, and eight colors can be chosen. "Add a photo" opens [Your photo](#your-photo); with a photo the buttons are "Change photo" and "Remove", and the colors disappear |
| "Continue" | With a field empty: "Name your party" or "Add your name". Otherwise step 2 |

**Step 2, Type** (A5).

| Choice | Text | What happens |
|---|---|---|
| "Your own tasks" | "Everyone adds their own tasks to the party's list." | Creates the party and opens it |
| "AI-written task list" | "Describe your group and AI writes a task list. You can edit it before it's saved." | Step 3. Without AI the title is "Suggested task list" and the text says "we suggest" |
| "Back" | | Step 1 |

**Step 3, Describe** (A6). A text box "What's this party for?" (300 characters) with an example about a book club, the hint "A sentence or two is plenty.", and "How many tasks?" with 5, 10, 15 (selected), 20, 25 and 30.

| Control | What happens |
|---|---|
| "Suggest tasks" | With an empty box: "Describe your group first". Otherwise the button is disabled and "Writing your task list…" appears. Then step 4 and the message "Task list ready to review", or an error in the card, such as "That didn't produce enough usable tasks. Try a more specific description." |
| "Skip for now" | Creates the party with an empty task list |
| "Back" | Step 2 |

**Step 4, Review** (A7). "{n} tasks · {lowest}–{highest} pts. Edit anything before you save." Then either "Written by AI. Check the list before you save it." or the notice "The AI couldn't be reached, so these are basic suggestions based on your description. Edit them or add your own."

The tasks are grouped by category. Each one is a small form: name, an x to remove it, category, points (3 to 40), a limit ("No limit", "Per day", "Per week", "Cooldown") and the number that belongs to the limit, for a cooldown with "hrs" or "days". Below the list is a row to add a task, then the same choice of number as in step 3.

| Control | What happens |
|---|---|
| "Add" | Adds the typed task. Without a name: "Name the task". Without a category it goes into "General" |
| "Regenerate" | Writes a new list for the same description. Changes made by hand are lost |
| "Edit description" | Step 3 |
| "Create party" | With no task left: "Add at least one task". Otherwise creates the party and opens it |

**claude.ai version:** step 1 also carries an introduction, example standings, a control "Start a party" / "Join a party" and "How it works".

### Join a party

(`renderOnboardScreen`, mode `join`; pictures A20, B3) "Join a party", "Enter the code your friend sent you.", a back arrow, and a card:

| Field or button | Rule |
|---|---|
| "Invite code", "5 letters" | Five letters or digits, shown in capitals and spaced out. Filled in after an invite link |
| "Your name", "Your avatar" | As in Start a party |
| "Join the party" | Messages: "Check the code" if it isn't five characters, "Add your name", "No party with that code". Otherwise opens the party |

After an invite link (B3) there is no back arrow. The heading is "You're invited" with "Join {party}. Choose a name to get started." and a row "{name} invited you to {party}." with "Not now", which forgets the invitation and continues to the person's own party or to "Let's get started". If the person is already a member, the party opens with "You're already in that party". If the party is gone: "That invite link doesn't match a party anymore".

### Tutorial

(`tutHtml`, `tutText`, `tutArt`) Seven full-screen steps, shown the first time a person opens a party on this device, and again from Settings ("How Receipts works").

![Contact sheet: the loading screen and steps 2 to 6 of the tutorial](images/screens-w.jpg)

*Loading, and steps 2 to 6. Step 1 is A8 and B4; step 7 is A9 for a new party and B5 for someone who joined.*

| Step | Title | Text |
|---|---|---|
| 1 | "Welcome, {first name}" | "{party} is set up." or "You're in {party}.", then "Here's how Receipts works. It takes about a minute." |
| 2 | "Post what you get done" | "Pick a task, add a photo or short video as proof, and post it. The points are added right away." |
| 3 | "Climb the standings" | "Points add up on a weekly leaderboard. It resets every Monday, so everyone starts fresh." |
| 4 | "Last place does a penalty" | "At the end of the week, whoever is last does a penalty the group picked. Everyone suggests ideas and votes." |
| 5 | "React and keep up" | "Heart and comment on posts. The bell tells you when someone reacts to yours or a vote needs you." |
| 6 | "Make it yours" | "Pick a color for your avatar. You can add a photo any time from your profile." |
| 7, for the creator of an empty party | "Bring your friends" | "A party is better with a few people. Share the code or send an invite link." The picture shows the party code |
| 7, for everyone else | "You're all set" | "Post your first task to get on the board." |

Each step has a progress bar of seven parts and "Skip" at the top (not on step 7), a picture, the title and text, and the buttons at the bottom.

| Control | What happens |
|---|---|
| "Show me" (step 1), "Next" | Next step. Swiping left or the right arrow key does the same |
| Back arrow, from step 2 | Previous step. Also swiping right, or the left arrow key |
| A part of the progress bar | Goes to that step |
| "Skip", or Escape | Closes the tutorial and shows Home |
| The heart on step 2, "Try it: tap the heart" | Fills, counts 4 and says "Nice. That is all it takes." Nothing is saved |
| A color on step 6 | Saved to the profile at once |
| Step 7, new party: "Invite friends" / "Skip for now" | Opens [Invite friends](#invite-friends) / closes. In the claude.ai version the first button is "Post a task" |
| Step 7, others: "Post a task" / "Look around first" | Opens [New post](#new-post) / closes |

---

## In a party

### The frame

(`renderApp`) Around every screen in a party.

**Top bar.** Logo and "Receipts". The party's name with a small arrow opens [Your parties](#your-parties); a long name is cut with "…". The bell opens [Activity](#activity) and carries a red number of new items, "9+" from ten.

**Offline bar.** "You're offline. Posts will go through when you're back." directly under the top bar, for as long as there is no connection. When it returns: "Back online".

**Bottom bar.** "Home", "Standings", the green post button (no visible label, read out as "Log a task"), "Penalty" and "Profile". The current tab has a filled icon and stronger text; Profile shows your avatar instead of an icon.

| Dot | Meaning |
|---|---|
| Green, on Home | Someone else posted since you last looked at Home. While penalty proof is pinned (72 hours), only the proof lights the dot |
| Green, on Penalty | A vote is open and you have done your part |
| Red, on Penalty | A vote is open and waits for your nomination or ballot |

**While data arrives** there are no placeholders. A party that has just opened can show "No posts yet" until its posts have loaded.

### Home

<p>
  <img src="images/app/home.jpg" width="220" alt="Home: the scorecard with rank and points, a row asking for a ballot, the people strip, and the feed">
  <img src="images/app/feed.jpg" width="220" alt="Home scrolled down: a pinned penalty proof with the buttons to react and comment">
  <img src="images/app/home-dark.jpg" width="220" alt="Home in the dark theme">
</p>

(`viewHome`, `boardCard`, `peopleStrip`) Where you stand, what needs you, and what the others did. Pictures A11, A14, B6, B11; [a full party](images/app/home.jpg), [dark](images/app/home-dark.jpg).

![Contact sheet A9 to A16: the last step of the tutorial, the invite sheet, Home without posts, adding the first task, the post sheet with a photo, Home after posting, Standings and Penalty](images/screens-a2.jpg)

*A9 to A16: a party with one member.*

**1. Scoreboard card.** Tapping it opens Standings.

- "Week {number}" on the left; the time until Monday 00:00 on the right, such as "3d 2h left". Amber in the last 24 hours, red in the last hour. The time is brought up to date every 30 seconds.
- Your rank ("#1") and your points this week, large, with "pts". A small arrow and a number show places gained or lost since the same time yesterday.
- One sentence:

| Situation | Sentence |
|---|---|
| Nobody has points | "Nobody has points yet. Post a task to get started.", or "Post a task to get started." when you are alone |
| First, alone in the party | "You're the only member so far. Invite some friends." |
| First | "{n} pts ahead of {name}" |
| Tied for first | "Tied for first with {name}" |
| Last (if several are tied for last, only the one picked at random) | "{n} pts to leave last place", in red |
| Between | "{n} pts behind {name}", measured to first place |

- "{n} posts this week", with "{n}-day streak" added from two days.

**2. One notice.** A row with an icon, a sentence, the action and an arrow. If several apply, only the first in this list appears:

| Order | Text | Action | Can be dismissed |
|---|---|---|---|
| 1 | "Can't load the latest updates. Reload to try again." | "Reload" reloads the page | no |
| 2 | "Nominate a penalty for {name}" or "Cast your ballot for {name}" | "Vote" opens Penalty | no |
| 3 | "Your penalty: {penalty}" | "Post proof" opens [Penalty video](#penalty-video) | no |
| 4 | "Invite friends. Send them the invite link so they can join.", with fewer than three members | "Invite" opens [Invite friends](#invite-friends) | no |
| 5 | "{n} of {total} haven't nominated yet. Remind them?" (or "voted"), when you have done your part | "Remind" shares a message | yes |
| 6 | "Week {n} is final. Share the results with the group?", Monday to Wednesday | "Share" | yes |
| 7 | "{time} left this week. Nudge the group?", in the last 36 hours | "Nudge" shares a message | yes |

Rows 5 to 7 have an x. Once used or dismissed, the row doesn't return for that week or vote on this device. Remind and Nudge open the phone's share sheet. Without one, the text is copied: "Copied. Paste it into your group chat".

**3. People.** A row of avatars in this week's order, with first names; you are "You". It isn't shown when you are alone. A green ring means a post with a picture from the last 24 hours that you haven't opened on this device. A tap opens that photo. Without a ring it opens the person's profile, or the post sheet for yourself.

**4. Filter.** "Latest" and "Top posts". Top posts shows "Most points this week" and up to 20 posts, marked "Top post #1" and so on.

**5. Posts.** See [A post](#a-post). 20 at first; "Show more posts" adds 20. A photo or clip of a completed penalty stays at the top for three days with the tag "Pinned". Posts by people you blocked are left out.

**Empty.** "No posts yet", "Post the first task with a photo or video.", and a button "Log a task".

### A post

(`feedPost`, `postMedia`) On Home and under Standings, Posts. [Picture](images/app/feed.jpg) (proof of a penalty).

1. Avatar, name and time ("just now", "5m ago", "2h ago", "3d ago", then the date). "Sending…" until the post is saved. "Void" in red if the creator has voided it.
2. Three dots (other people's posts only, and not on proof of a penalty) open [Post options](#post-options-report-and-blocked-people). Holding the post does the same. **claude.ai version:** no dots.
3. The photo or clip, square, from edge to edge. Until the full picture has loaded, a small blurred copy takes its place. A clip has a camera mark and plays without sound when 60% of it is visible.
4. The task's name, the category with the person's total for that week up to and including this post ("Health · 45 pts this week", for older posts "45 pts in week 48"), and the points ("+12"). On a voided post the points are crossed out and the whole post is faded. Proof of a penalty shows "Chosen by the group" and the tag "Penalty" instead.
5. Heart, comment and smiley buttons, the first two with a count. The number at the heart counts everyone who gave any reaction.
6. Reactions that were given, as small chips.
7. "Liked by {name} and {n} others", counted in the same way.
8. The caption, after the person's first name.
9. "View 1 comment" or "View all {n} comments".

| Control | What happens |
|---|---|
| Avatar or name | That person's profile |
| Tap on a photo | Opens the [photo viewer](#photo-viewer), about a third of a second later, because a second tap may follow |
| Tap on a clip | Pauses it, with a large triangle on it, or plays it |
| Double tap on either | Adds a heart and shows a large one for a moment. It never takes a heart away |
| Heart | Adds or removes your heart; red and filled when it is yours |
| Comment button | Opens [Comments](#comments) with the keyboard ready |
| "View all comments" | Opens Comments at the newest, without the keyboard |
| Smiley | Shows or hides a row with 🔥 👏 😂 💪. Tapping one adds or removes it. You can give several |
| "{n} others" | Opens [Reactions](#reactions) |

If a reaction can't be saved, it disappears again with "Couldn't save that. Check your connection and try again."

### Standings

<p>
  <img src="images/app/standings.jpg" width="220" alt="Standings: a row about the open vote, then the ranked list with points, streaks and movement">
  <img src="images/app/compare.jpg" width="220" alt="Standings scrolled down: the penalty line, the comparison of two people, and the leaders of each category">
  <img src="images/app/standings-dark.jpg" width="220" alt="Standings in the dark theme">
</p>

(`viewBoard`) The ranking. Pictures A15 and B12; [a full party](images/app/standings.jpg), [Compare](images/app/compare.jpg), [dark](images/app/standings-dark.jpg).

**Top.** The title "Standings", a menu with "This week", "All time" and each earlier week with posts ("Week of Nov 23"), and a share button for [Share the results](#share-the-results). Then two tabs: "Leaderboard" and "Posts". The menu and the share button belong to Leaderboard only.

**Leaderboard** (`leaderboardPanel`):

1. A notice about last place, in this order of precedence:

| Situation | Text | Action |
|---|---|---|
| Penalty decided | "{name}'s penalty: {penalty}" | "Details" |
| Vote open | "Nominations open for {name} · 2/5 in" or "Voting open for …" | "Nominate" or "Vote" if it waits for you, otherwise "View" |
| Everyone has the same points | "Everyone is tied at {n} pts this week · last place is drawn at random" | "Start vote" |
| Several share last place | "{name} is tied for last this week · {n} pts" | "Start vote" |
| One person is last | "{name} is last this week · {n} pts" | "Start vote" |
| Nobody has points, or only one member | no notice | |

   For the period "All time" the words "this week" become "all time". Every action opens the Penalty tab.

2. One row per member: rank (gold, silver and bronze for 1 to 3; equal points share a rank), avatar, name with the tag "You" on your own row, "{n} posts" with the streak from three days, the movement since yesterday, and the points. Your row has a slightly different background. A tap opens the profile.
3. Above last place, a red line with "Penalty line". The rows below it add "{n} pts to leave last place". Nothing is marked when everyone has the same points.
4. "Compare", from two members: two menus with names, both avatars and points this week, the lead ("Sam +12" or "Even"), a bar, and "Weeks won" (weeks in which one had more points than the other, the current one included), "All-time pts" and "Day streak". It starts with you and the person above you, or below you if you lead.
5. "Top in each category": cards to scroll sideways with the category, the person and their points. A tap opens the profile.

Without any points, every member is listed with 0.

**Posts** (`playsPanel`): chips "All", "Mine", "With proof" and "Voided", and "The party creator can void a post that looks fake." The creator reads "As the party creator, you can void a post that looks fake." and has a button "Void" or "Remove void" under each post; others see "voided by the party creator". Your own posts say "your post". 40 posts at first; "Show more posts" adds 20. Empty: "Nothing here yet".

![Contact sheet B9 to B13: choosing a task, the post sheet with a photo, Home after posting, Standings and Penalty with two members who are tied](images/screens-b2.jpg)

*B9 to B13. **Changed since the pictures were taken:** in B11, B12 and B13 both members have 10 points. The app no longer calls anyone last in that case. B11 now shows the sentence in the normal color. B12 shows "Everyone is tied at 10 pts this week · last place is drawn at random", without the penalty line and without "Last place" in the rows. B13 says "Picked at random" and "everyone is tied at 10 pts".*

### Penalty

<p>
  <img src="images/app/penalty.jpg" width="220" alt="Penalty: the open vote with its three steps, the person in last place, and who has voted">
  <img src="images/app/ballot.jpg" width="220" alt="Penalty scrolled down: the ballot with checkboxes, the buttons Cancel, Close early and Submit ballot, and the two folds">
</p>

(`viewStakes`, `voteBox`, `punishSection`) Deciding what last place has to do. The process is explained in [penalties.md](../design/penalties.md). Pictures A16, A19, B13; [an open vote](images/app/penalty.jpg), [the ballot](images/app/ballot.jpg).

"Penalty", "Whoever finishes last does a penalty. Everyone suggests ideas, then votes privately.", then one card and two folds. The card is titled "This week's penalty" with a tag for its state, and has a red border while it waits for you. A second card, "All-time penalty", is drawn only if such a vote exists. No button starts one at present.

**Not started** (tag "Not started")

| Situation | Content |
|---|---|
| One member | "You need at least two members", "Invite a friend to join." |
| No points yet | "Nobody has points yet", "Once someone has points, the person in last place does the penalty." |
| One person last | Avatar, "Last place", the name, "lowest weekly score · {n} pts", and the button "Start the penalty vote" |
| Several tied for last | The same, with "tied for last with {names}, picked at random · {n} pts" |
| Everyone tied | "Picked at random" instead of "Last place", and "everyone is tied at {n} pts" |

"Start the penalty vote" opens nominations for the whole party: "Nominations are open".

**Nominating** (tag "Nominating", picture A19). Steps "Nominate, Vote, Result"; the person in last place and who opened the vote; "Nominations 2/5 in" with a chip per member, checked when done.

| Control | What happens |
|---|---|
| "Choose from the list…" | Choosing an entry saves it as your nomination straight away: "Nomination saved" |
| "Custom penalty…" and "Nominate" | Saves your own text, 160 characters. Empty: "Choose or write a penalty" |
| "Start the vote" | Disabled until there are two different nominations and at least half of the members (and at least two) have nominated. The rule is written below it: "You need at least 2 different nominations, and at least {n} members in." Then "Voting is open" |
| "Cancel" | Removes the vote for everyone at once: "Cleared" |

Below the form: "Everyone gets one nomination.", or "You nominated: “…” · change it until voting starts". "On the ballot so far" lists the different nominations and how many people chose each.

**Voting** (tag "Voting", or "Runoff" after a tie). "Ballots 2/5 in" with the chips, "Select every penalty you'd accept. Results are hidden until everyone has voted.", and the options as rows with a checkbox.

| Control | What happens |
|---|---|
| An option | Selects or clears it. Below: "Your ballot: 2 selected" or "Nothing selected yet" |
| "Submit ballot", later "Update ballot" | Nothing selected: "Select at least one". Otherwise "Ballot saved. Results show once everyone has voted" |
| "Close early" | Appears when half of the members have voted |
| "Show the result" | Replaces both when everyone has voted and no result was saved. Counts and bars are then visible |
| "Cancel" | As above |

The last ballot ends the vote by itself: "The result is in", or "It's a tie, so there's a runoff between the top options".

**Decided** (tag "Decided"). "Penalty for {name}, decided 2h ago", "The penalty" with the winning text and "3 of 5 approved", "Full result" with a bar per option.

| Who | What they see |
|---|---|
| The person in last place, before posting proof | "Post your penalty video", which opens [Penalty video](#penalty-video) |
| Everyone else until then | "Waiting for {name} to post the penalty video." |
| Everyone after that | "The penalty video is posted in the feed." |
| The person in last place, once | "Add a comment (one per penalty)" with a field and "Post". Others then read "{name}'s comment" |
| Everyone | "Re-open" goes back to nominating and removes the proof: "Back to nominations". "Clear" removes the result at once: "Cleared" |

**Folds.** "Penalty list {n}" opens the list that nominations can use; every entry has "Remove", and a field "Add a penalty…" with "Add" is at the end. Empty: "Empty". "Past results {n}" lists earlier penalties with the person and the week; it isn't shown before there are any.

### Profile

<p>
  <img src="images/app/profile.jpg" width="220" alt="Profile: picture, name, ranks, four figures and the grid of posts">
  <img src="images/app/stats.jpg" width="220" alt="Profile, Stats: weekly points, records and weekly challenges">
  <img src="images/app/more.jpg" width="220" alt="Profile, More: the list of pages">
</p>

(`viewProfile`) Pictures A17 (your own), [Posts](images/app/profile.jpg), [Stats](images/app/stats.jpg), [More](images/app/more.jpg).

![Contact sheet A17 to A21: Profile, the Activity sheet, an open penalty vote, joining with a code, and the demo team being set up](images/screens-a3.jpg)

*A17 to A21.*

1. Avatar, name, the badge used as a title, and tags: "#1 all time", "#2 this week" (only with points), "Party creator".
2. The bio, if there is one.
3. Four numbers: "Week pts", "All time", "Day streak", "Posts".
4. On your own profile: "Edit profile" and "Weekly summary". On another: "You 120 pts vs Sam 95 pts" with "Weeks won 3–2", then "Report" and "Block" or "Unblock" (not in the claude.ai version), and a Back button at the top.
5. Tabs "Posts", "Stats" and, on your own profile, "More".

**Posts.** A grid of three columns with every post that has a picture, newest first. Clips have a camera mark and penalty proof a hammer. A tap opens the photo viewer. Empty: "Your posts show up here", "Tap + to post your first.", or "No posts yet" for someone else.

**Stats** (`statsPanel`). "Activity": one dot per day for 26 weeks, stronger with more posts, and "{n} active days in the last 26 weeks". "Weekly points": a bar for each of the last eight weeks in which the party posted, the current one labeled "Now". Six numbers: "Best week", "Weeks won", "Longest streak", "Penalties taken", "With proof", "Badges". On your own profile also "Weekly challenges" with "See all". "Badges": yours with the locked ones, or only the earned ones of someone else ("No badges yet").

**More.** "My posts", "Badges", "Weekly challenges", "Seasons", "Party & tasks", "Settings".

### Pages under Profile

<p>
  <img src="images/app/settings.jpg" width="220" alt="Settings: account, appearance and preferences">
</p>

(`viewYou`) Each has a Back button and a title.

**My posts** (`viewYouActivity`). "Today" in points, "Posts" in total, then this week's posts with "+12" or "void" and "Delete". Delete removes the post at once, without asking: "Deleted". Posts from earlier weeks aren't listed and can't be deleted. Empty: "Nothing posted this week yet".

**Badges** (`viewYouAchievements`). "Your badges" with the count out of ten. A locked badge has a lock and no fill. An earned one has "Use as title", which shows its name on your profile; it then reads "Showing as title". Below, "Badges earned" ranks the members.

**Weekly challenges** (`viewYouObjectives`). "Three challenges, the same for everyone. They reset every Monday." Each has a bar and a count such as "1/3". "Complete all three in one week to earn the All challenges badge.", or "All challenges completed this week."

**Seasons** (`hallOfFameSection`). "Current season" with "Most points", "Best week", "Most posts", "Longest streak" and "Most penalties", or "Nobody has points this season yet". The creator has a field "Season name (optional)" and "End season", which first asks: "Save these standings and start a new season? This can't be undone." with "Cancel" and "End season". Others read "Only {name} (party creator) can end the season." Finished seasons are listed under "Past seasons".

**Party & tasks** (`viewYouParty`, `viewYouTaskList`)

| Part | Content |
|---|---|
| Invite code | The code in large letters, "Invite", and "Copy code" ("Code copied") |
| Members | By all-time points, with points this week. A tap opens the profile |
| "Regenerate tasks with AI" | Creator only, and only in a party with a suggested list. "with AI" is left out where no AI is set up, here and on the next button |
| "Generate penalties with AI" | Creator only |
| "Switch parties" | Opens [Your parties](#your-parties) |
| "Leave this party" | Leaves at once, without asking: "Left {code}. You can rejoin any time with that code". Then the next party in your list opens, or Join a party if there is none |
| "Delete this party" | Creator only. Opens a warning below: "Delete this party for everyone? All posts and photos will be removed. This can't be undone." with "Cancel" and "Delete party" ("Deleting…") |
| "Add a task" | Name (48 characters), category ("Goals" if empty), points (1 to 50, starts at 10) and a limit: "No limit", 1 to 3 per day, 1 or 2 per week, or "Cooldown…" with a number of hours or days. "Suggest points" fills in the points, and the category if it is empty: "Suggested 12 pts". "Add task" without a name: "Name the task" |
| "The task list" | Every task with category, points, limit and who added it. "Remove" on your own tasks, and on all for the creator; it removes at once |

**Edit profile** (`viewYouEditProfile`). "Display name" (24 characters), "Bio" (150), "Profile picture" with the same controls as in Start a party but all twelve colors ("Shuffle" is called "Shuffle shape" here). The name and bio are saved with "Save" ("Saved"); an empty name keeps the old one. Colors, shape and photo are saved as soon as they are chosen.

**Settings** (`viewYouSettings`, [picture](images/app/settings.jpg))

| Group | Rows |
|---|---|
| "Your account" | "Edit profile", "Party & tasks", "Switch parties", "Blocked people" with the count |
| "Appearance" | "System", "Light", "Dark"; applies at once |
| "Preferences" | "Autoplay videos" ("Play videos silently as you scroll"), "Sounds" ("A quiet click when you tap a button"), "Share setup stats" (only if first-visit statistics are on), "App lock" (**iPhone app**) |
| "Party" | "How Receipts works" replays the tutorial. "Fill with demo activity" (creator, only once). "Delete this party" for the creator, "Leave this party" for others |
| "Demo tools" | Only for the creator of a demo party: "Live activity", "Add more activity" |
| "About" | "Send feedback", "Privacy and house rules", and a note about usage reports |
| "Session" | "Switch account" and "Log out of {name}" both open the [Log out](#feedback-account-and-demo-sheets) sheet. "Delete my account" |

The last line says "Signed in as {e-mail}. Your party updates live."

---

## Sheets

A sheet has a short bar at the top, a title, and an x, unless stated otherwise. How sheets open and close is in [interactions.md](interactions.md#sheets).

### New post

<p>
  <img src="images/app/post-sheet.jpg" width="220" alt="New post: Photo and Video, the category filters, recent tasks, and the search field with New task">
</p>

(`composerSheet`, `composerMedia`) Picture first, then the task, then caption and Post. Pictures A12, A13, B9, B10. It opens at the last unfinished post, if there is one from the last three days: "Draft restored".

**The party has no tasks yet** (A12). "Tasks are what you post for points. Add the first one to get started." A small form: "What did you do?", "Points" (10), "Category" ("Goals"), and "Continue to photo". Without a name: "Name the task". The new task is added to the party's list immediately. The creator of a party with a suggested list also has "Generate tasks with AI".

**Choosing a task** (B9, [a longer list](images/app/post-sheet.jpg)). Always 92% of the window high, with a bar fixed at the bottom.

| Part | Content |
|---|---|
| Picture row | "Photo" and "Video". Then a small picture, "Photo added" or "Video added", "Now choose what it's for" and "Retake" |
| Hint, without a picture | "Add a photo or a short video (up to 8s), then choose what it's for." |
| Category chips | "All" and each category, scrolling sideways |
| List | "Recent" with your last three tasks, then every category with its tasks, their limit and their points. In a party with "Your own tasks" also who added the task, "by Sam" |
| Bottom bar | "Search {n} tasks…" and "New task", which opens the small form inside the sheet |

A task that has reached its limit is faded and shows "Done today", "Done this week" or "Cooling down" instead of points. Tapping it explains: "Already posted today. It resets at midnight", "You've posted the maximum this week. It resets Monday" or "Available again in 5h". A search without result: "Nothing matches that". The picture and the task can be chosen in either order.

**Ready to post** (A13, B10). The picture large with "Retake", or "Photo" and "Video" while there is none; the task in a row with its points and "Change", which returns to the list and keeps the picture; "Add a caption…" (240 characters); and the main button.

| State of the button | Text |
|---|---|
| No picture yet, or a clip still being processed | "Add a photo or video to post", disabled |
| Ready | "Post · +10 pts" |

While a clip is processed: "Processing video…", a progress bar and "Trimming to 8s and cropping to a square".

After Post the sheet closes, Home opens at the top with the post marked "Sending…", and then the message says "Posted. You're #2" or "Posted. Up to #1". If saving fails, the sheet opens again with everything in it: "Couldn't post that. Check your connection and try again."

Closing the sheet discards the post, without asking.

### Comments

(`commentsSheet`; B8) Avatar, first name, time and text of each comment, oldest first. Comments by others have a small flag that opens Report. Empty: "No comments yet. Say something." At the bottom a fixed row: your avatar, "Add a comment" (240 characters) and "Post". Return posts too. An empty comment does nothing. If it can't be saved: "Couldn't post that comment. Try again.", and the text returns to the field. Comments can't be edited or deleted.

![Contact sheet B1 to B8: following an invite link, creating an account, joining, the tutorial, Home for the second member, the photo viewer and comments](images/screens-b1.jpg)

*B1 to B8: the second member, who followed an invite link.*

### Reactions

One row per person with the full name and the emojis they gave. A tap opens the profile. Empty: "No reactions yet".

### Activity

<p>
  <img src="images/app/activity.jpg" width="220" alt="Activity: who reacted to or commented on your posts">
</p>

(`activityItems`; A18, [a longer list](images/app/activity.jpg)) The last 40 reactions and comments on your own posts: "{name} reacted ❤️ 🔥 to your post", "{name} commented: …", the time, and a small picture. Items that arrived since you last opened the sheet have a green dot and "New". A tap opens the photo. Empty: "Nothing yet", "Likes and comments on your posts show up here."

### Post options, Report and Blocked people

(`postMenuSheet`, `reportSheet`, `blockedSheet`) Not in the claude.ai version.

- **Post options**: "Report this post", "Report {name}" and "Block {name}" ("Hide their posts and comments from you") or "Unblock {name}". Blocking acts at once: "Blocked {name}. Undo it in Settings."
- **Report**: "What's wrong? Reports are private. The person isn't told who reported them." Reasons: "Spam or fake", "Inappropriate or offensive", "Bullying or harassment", "Unsafe or dangerous", "Something else". "More detail (optional)", 200 characters. "Send report" is disabled until a reason is chosen. Then "Thanks. The site's owner will look at it.", or "Couldn't send the report. Try again."; the typed text is lost in that case.
- **Blocked people**: names with "Unblock" ("Unblocked"). Empty: "Nobody is blocked", "Blocked people's posts and comments are hidden from you only."

### Invite friends

(`inviteSheet`; A10) Messages go out through the person's own Messages or Mail app. Nothing is sent by Receipts.

1. "Phone number or email" with "Add". Several can be typed, separated by commas. Empty: "Type a phone number or an email first". Anything unreadable stays in the field with "Couldn't read {text}. Use a phone number or an email address." At most 20 people: "That's the most you can invite at once (20)."
2. "Choose from contacts", only in browsers that offer it (Chrome on Android).
3. The list, each person with "Text" or "Email" and an x. After use the row shows "Opened".
4. "Text all {n}" and "Email all {n}", from two people, with a note that a group text shows everyone's number.
5. "Your message", filled in and editable (300 characters), and the link that will be added.
6. "Share…", where the device has a share sheet, and "Copy invite": "Invite copied. Paste it into any chat."

**claude.ai version:** there is no sheet. The message with the code is copied: "Invite copied".

### Your parties

One row per party with its name and code. The open one is marked "Here". Others have "Switch", which shows Loading and then the party. Parties you created have "Delete", which asks in the row with "Keep" and "Delete". Others, except the open one, have "Remove", which leaves the party. "Join or create another party" closes the current party and opens Join a party.

### Weekly summary

(`weekStatement`) This week's points by category, "Posts", "With proof", "Total", and the difference "vs last week" or "Same as last week". "Nothing posted" without posts. A "Close" button at the bottom.

### Share the results

(`shareResults`, `resultsCard`) The share button draws the standings of the chosen period as a picture: the party, the period, the top five and last place with bars, and the penalty once decided. On a device that can share pictures, its share sheet opens directly. Otherwise this sheet shows the picture with "Save the picture" and "Copy the text" ("Copied"). "Share" is added if the first attempt failed. Without points: "Nobody has points in these standings yet".

### Penalty video

(type `footage`) For the person who has to do the penalty. The penalty, "Pinned to everyone's feed for three days", "Photo" and "Video" with the same steps as in New post, "Add a caption…", and a red "Post", disabled until there is a picture. Then "Posted".

### Your photo

(type `photo-crop`) A round window over the chosen picture, a "Zoom" slider from 1 to 4 times, and "Drag to move. Pinch or use the slider to zoom." A mouse wheel zooms as well. "Cancel" and "Use this photo". This sheet has no x, and a tap beside it does nothing. A file that can't be read: "Choose a photo" or "Couldn't read that photo. Try another."

### Generated lists

- **Regenerate task list** (type `regen`, creator only): the same review as step 4 of Start a party, with "Cancel", "Regenerate" and "Save changes" ("Task list updated"). Only suggested tasks are listed; tasks added by hand stay. Every save counts, also one with only hand edits. After four saves in a party that started with a suggested list, or five in a party that skipped it, "Regenerate" and the choice of number are gone and the sheet says: "This party has used all 5 regenerations. You can still edit tasks by hand below and save."
- **Generate penalties** (type `punish-gen`, creator only): "How harsh or embarrassing should they be?" (200 characters), then "Generate". Empty: "Describe how harsh the penalties should be". While it works: "Writing penalties…". The result is a list of text fields to edit or remove, with "Regenerate", "Add to list" ("Added to the penalty list") and "Replace list" ("Penalty list replaced").

### Feedback, account and demo sheets

| Sheet | Content |
|---|---|
| "Send feedback" | An explanation of what is sent, a box "What happened?" (600 characters) and "Send". Empty: "Write a few words first". Then "Thanks, we got it" |
| Log out | Avatar, "Log out of {name}?", "You can log back in from this device at any time. Your party and posts will still be here.", a red "Log out" and "Cancel" |
| "Delete your account?" | "This removes your login, your posts, and your place in every party. It can't be undone. Parties you created have to be deleted first." A red "Delete my account" ("Deleting…") and "Cancel". While it works, only Escape still closes it. Refusals: "First delete the party you created: …" and "For security, log out and back in, then try again". Then "Your account was deleted" |
| "Fill with demo activity?" | What will be added, the warning "This is written into the real shared party. The only way to take it back out is to delete the party.", "Add demo activity" and "Cancel". While it works, a line above the buttons names the current step. The buttons don't change, and the sheet can still be closed: the work goes on behind it |
| "Setting up the demo team" (A21) | "Adding sample teammates and five weeks of posts, photos, likes and comments. This takes about a minute.", a spinner and the current step, such as "Creating sample videos…". It closes by itself. Before that, only Escape closes it |

---

## Over everything

### Photo viewer

(`renderLightbox`; B7) A black screen with the avatar, name, task and time at the top, the photo or clip in the middle and the caption at the bottom. A clip plays without sound, in a loop, with the browser's controls. There is no close button: a tap anywhere, dragging down, the back swipe or Escape closes it. There is no next or previous and no zoom.

### Lock screen

(`lockHtml`; **iPhone app**) If App lock is on, it covers the app at the start and on every return. Logo, "Receipts is locked", "Use Face ID or your passcode to open it." and "Unlock". The phone's own question appears at once; "Unlock" repeats it after a refusal.

### Something went wrong

(`render`) If a screen can't be drawn: "Something went wrong", "This screen couldn't be shown. Reloading usually fixes it." and "Reload". If only a tap fails, the screen stays and a message says "Something went wrong. Try again."

### Pages outside the app

Plain pages from `assets/`, without the app's script. They follow the phone's light or dark setting.

| Page | Content |
|---|---|
| `privacy.html` | "Privacy and house rules": what is kept, who sees it, reports, AI, how to delete everything |
| `404.html` | "Page not found", a hint about copying the whole invite link, "Go to Receipts" |
| `offline.html` (**iPhone app**) | "You're offline", "Receipts needs a connection to load your party. Check your Wi-Fi or mobile data, then try again.", "Try again" |

---

## Where it differs from what is intended

Found by reading the code and the pictures. Nothing was reproduced in a running app for this page. Faults of a whole subsystem are listed in its own document: [accounts and parties](../design/accounts-and-parties.md), [posts and media](../design/posts-and-media.md), [scoring and standings](../design/scoring-and-standings.md), [penalties](../design/penalties.md), [AI suggestions](../design/ai-suggestions.md), [demo team](../design/demo-team.md).

| Where | Difference |
|---|---|
| Let's get started | "Log out" does nothing, and there is no way back to a party you came from |
| Loading | No reload button when the server can't be reached. No placeholders while data arrives |
| Sign in | After any error the password has to be typed again |
| Start a party, Join a party | No sign that the party is being created or opened. The buttons stay active, and a second tap on "Your own tasks" creates a second party |
| Start a party, step 3 | Going back while the list is being written doesn't stop it. When it is ready, the app jumps to step 4 |
| Start a party, steps 3 and 4 | The step name "Describe" breaks into "Describ" and "e" on a phone (A6) |
| Tutorial, step 5 | It says the bell reports votes. The bell only reports reactions and comments; a vote shows as a dot on Penalty and a notice on Home |
| Standings | For an earlier week the notice still says "this week", and its button leads to the current week's vote |
| Leaving, deleting a post, "Cancel" and "Clear" in a vote, removing tasks and penalties | They act at once, without a question and without an undo |
| Settings, "Delete this party" | It opens Party & tasks at the top, while the question appears below the list of members, out of sight in a larger party |
| Settings, "Edit profile" and "Party & tasks" | Back leads to Profile instead of Settings |
| Badges | A title can be changed but not taken off |
| Fill with demo activity | The sheet is meant to say "Working…" and stay open until it is done. That state is never drawn (see [demo team](../design/demo-team.md#where-it-differs-from-what-is-intended)) |
| Penalty | The button and the texts say "video", but a photo is accepted too |
| Photo viewer | It shows the small copy of the photo (B7). In the light theme the caption is dark grey on black and hard to read |
| Words | The same action is called "Log a task" (empty Home, the post button) and "Post a task" (tutorial). "Void" and "void" are both used |
| Pictures for sharing, `privacy.html`, `404.html`, `offline.html` | They still have the look from before the redesign: older colors, and capitals with italic headings on the first two |
