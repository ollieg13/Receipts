# Receipts: UI redesign plan

> **This plan is history.** The redesign was finished on November 22, 2026 (commit `6b675d1`). The text below is kept unchanged for its
> reasons. The current state is in the [design system](DESIGN.md) and the [UI specifications](ui/README.md).
>
> These parts were decided differently or not built:
>
> | Section | In the app |
> |---|---|
> | 4.5, 6.9 Loading placeholders, "Undo" in a message | Not built. Loading shows "Connecting…", and messages have no button |
> | 4.4 Symbols for the task categories | The emoji are gone, and nothing took their place |
> | 4.6 Haptics for a submitted vote and for errors | Not built. The warning signal marks destructive actions |
> | 4.7, 6.2 Photos in their own shape | The feed shows every photo as a square |
> | 5, 6.2 Press and hold | It opens the options of someone else's post. It doesn't open the reactions, and the Home tab has no press and hold |
> | 6.5 Penalty | A vote can be opened on any day. There is no countdown to it, nothing happens by itself when a week closes, and "Mark as done" doesn't exist. See [penalties](design/penalties.md) |
> | 6.6 Profile | The header shows this week's points, all-time points, the streak and the number of posts. Weeks won, best week and longest streak are under Stats. Locked badges show no progress, and notifications have no buttons |
> | 6.7 Photo viewer | No pinch zoom |
> | 6.10 Week recap | Not built. The weekly summary covers the current week only |
> | 8 Building | The screen is still redrawn as a whole. 49 inline `style=` attributes are allowed, where the plan said 15 |
> | 11 Sound effects, penalty videos | Quiet button sounds were added on December 3 (see [Sound](DESIGN.md#sound)). Penalty photos and videos existed before this plan |

One plan, UI only, for a phone first. No new rules, no backend changes, no gimmicks. Nothing is built yet.
Written 2026-11-21 against commit `b714bb3`. This replaces every earlier version, including the "Game Day" ideas
(receipt printing, ceremonies, stamps, collectible cards, confetti, sound). They were too much, and they are gone.

**The goal in one line:** a calm, precise scoreboard. The content (photos and numbers) is loud. The interface around it is quiet.

Taste references, for feel and not for copying: Apple Sports and Apple Fitness, Strava, Linear, Things.

Contents
1. What changes and what stays
2. Why the current UI looks generated (measured)
3. Principles
4. The design system
5. Navigation and phone ergonomics
6. Screens
7. Accessibility
8. How it gets built so it stays clean
9. Phases and review gates
10. Definition of done
11. Parked and removed

---

## 1. What changes and what stays

**Stays** (this is the identity you chose and kept going back to): dark by default with a matching light theme, green as the brand color,
Archivo as the typeface with its heavy condensed italic **for numbers only**, photo-first scrolling feed with likes, reactions and comments,
the receipt-mark logo, the four tabs plus a center post button, and every interaction built in the last rounds (screen slides, tab swiping,
edge-swipe back, pull to refresh, sheet drag, haptics, Face ID lock, the demo team).

**Changes:** the look gets a real system. Fewer sizes, fewer colors, fewer borders, no decoration, sentence case, flat surfaces, clear hierarchy.

**Decisions I've made so you don't have to** (veto any):
1. No mockups. The first built slice (shell + Home + post card) on a branch is the review. If you don't like it, we stop there and little is lost.
2. The italic condensed style survives only on big numbers (rank, points) and the wordmark. Headings, labels and buttons become upright.
3. Nothing is uppercase except the party code. Buttons and labels use sentence case ("Vote", not "VOTE").
4. One brand accent, green. Blue is dropped as a second accent; "you" is shown with a label and a quiet row highlight instead.
5. The gradient podium bars are replaced by a plain ranked list.
6. The hero "Log" button is removed from Home. The center `+` button already does it, and two buttons for one job is clutter.
7. UI words: **task, post, points, standings, penalty, party, member**. "Plays", "slip" and "hot seat" leave the interface; the person in last place is simply "last place".
8. The new UI replaces the old one in the code (no second "classic" skin to maintain). It's built on a branch and previewed before anything reaches the live site.

---

## 2. Why the current UI looks generated (measured)

I audited the CSS and the three main screens in the simulator. These are the tells, with the numbers.

| Tell | Today | Target |
|---|---|---|
| Distinct font sizes | **48** | 7 |
| Distinct corner radii | **25** | 5 |
| Colors hard-coded outside the token block | **21** distinct hex values, 17 `rgba()` | 0 |
| Gradients / box shadows | **17 / 26** | 0 / 2 |
| `text-transform: uppercase` rules | **44** | 1 (party code) |
| Italic rules / `font-stretch` rules | **29 / 60** | numbers and wordmark only |
| Inline `style=` in templates | **60** | under 15, layout values only |
| Emoji used as interface icons | **~10** (task and category glyphs) | 0 (reactions stay emoji) |
| Body text size | 14 px | 16 px |

What you see because of those numbers:
- **Card soup.** On Home, five bordered boxes stack: the scoreboard, a row of five rank cards, a vote banner, a nudge banner, then more bordered cards in the feed. Everything has a heavy outline and the same corner, so nothing leads.
- **Too many type voices.** Italic condensed numerals, wide-tracked uppercase labels, plain sentences and bold uppercase buttons all appear within one screen.
- **Color without a rule.** Gold-tinted hero, blue links, green buttons, red-tinted banners, brown icons. The same meaning gets different colors on different screens.
- **Decoration standing in for information.** A full-width gold bar in the hero says nothing. Dashed ticket edges, notches and glows add noise.
- **Duplicate information.** Rank and points are shown in the hero and again in the roster cards. Two banners compete for the same action.
- **Emoji mixed with line icons** in the task lists.

These are fixed by a system, not by tweaking screens one at a time. Section 4 is that system.

---

## 3. Principles

1. **Quiet chrome, loud content.** Photos and numbers get the contrast, size and space. Containers, labels and controls recede.
2. **One thing leads per screen.** Each screen has a clear first read (Home: where I stand. Standings: the ranking. Composer: the task list).
3. **Hierarchy by size, weight and space, not by boxes and color.**
4. **Few styles, applied without exception.** If a value isn't in the scale, it doesn't ship. A script enforces this (section 8).
5. **Color means something.** Green = positive and primary action. Red = danger and last place. Amber = running out of time. That's all.
6. **Familiar controls, built carefully.** Standard patterns (inset lists, bottom sheets, segmented controls) with precise spacing beat novel ones.
7. **Motion explains, never performs.** It shows where something came from or went. Nothing loops or celebrates.
8. **Equal care for light and dark.** Both are designed and checked, not one derived from the other.

---

## 4. The design system

### 4.1 Color
Neutral first. Elevation comes from small steps in lightness, not shadows or heavy borders. All values below are checked against WCAG.

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#0b0e13` | `#f4f6f9` | page background |
| `--surface` | `#12161d` | `#ffffff` | cards, sheets, dock, header |
| `--surface-2` | `#1a1f28` | `#eceff4` | inputs, segmented control, quiet fills, the "you" row |
| `--surface-3` | `#232a35` | `#e2e7ee` | pressed state, selected segment |
| `--line` | white at 8% | `#0b1220` at 8% | hairlines (1 px) |
| `--line-strong` | white at 16% | `#0b1220` at 16% | input borders, grabber |
| `--text` | `#f4f6f9` | `#0b1220` | primary text |
| `--text-2` | `#a6b0bf` | `#475266` | secondary text |
| `--text-3` | `#7f8a9b` | `#5b677a` | captions, inactive icons |
| `--accent` | `#3ddc6a` | `#0a7332` | primary button, positive values, links |
| `--accent-ink` | `#04140a` | `#ffffff` | text on the accent |
| `--danger` | `#ff6b78` | `#bf2437` | last place, penalty, destructive actions |
| `--warn` | `#f2b84b` | `#855400` | under 24 hours left |
| `--gold` `--silver` `--bronze` | `#e6b440` `#b9c2cf` `#c98a5a` | same | rank 1 to 3 badges and trophies only |

Contrast, measured: body text on every surface is 15:1 or better in dark and 16:1 or better in light. Secondary text 7.5:1 or better.
Captions: 4.7:1 on the quiet fill in dark and 5.0:1 in light. Accent text: 9.2:1 on the quiet fill in dark, 5.2:1 in light.
Danger text: 5.2:1 or better in light, 6.0:1 or better in dark. Accent-ink on the accent button: 10.5:1 dark, 6.0:1 light.

Rules:
- At most **one filled accent element per screen**, apart from the center post button. That's the primary action.
- **No tinted card backgrounds.** Warnings and banners use the neutral surface with a colored icon or text. An optional 12% tint is allowed only for a small inline status chip.
- Rank 1 to 3 get medal-colored 24 px badges with dark ink. Nothing else uses gold, silver or bronze.
- Never rely on color alone: last place has the word "Last place", deltas have arrows, errors have text.

### 4.2 Type
Archivo for everything (already loaded). Two modes only:
- **Text:** upright, normal width, weights 400, 500, 600, 700.
- **Numerals:** italic, weight 800, width about 78%, tabular figures. Used for rank, points and counts in the scoreboard and lists. This keeps the scoreboard character in exactly one place.

| Style | Size / line | Weight | Use |
|---|---|---|---|
| Numeral XL | 48 / 48 | 800 italic | hero rank and points |
| Title | 28 / 34 | 700 | screen titles |
| Numeral M | 24 / 28 | 800 italic | points in lists, post points |
| Heading | 20 / 26 | 600 | section titles, sheet titles |
| Body | 16 / 22 | 400, 500 or 600 | everything you read and tap |
| Secondary | 14 / 20 | 400 or 500 | metadata, descriptions |
| Caption | 12 / 16 | 500 | timestamps, helper text, tab labels use 11 |

Seven sizes (plus the 11 px tab label). No size is below 11. Sizes are in `rem` so they follow the iPhone's Larger Text setting
(I'll verify the wrapper passes it through; if not, it is bridged). Letter-spacing is 0 everywhere except numerals (slightly tight).

### 4.3 Space, shape, depth
- **Spacing scale:** 4, 8, 12, 16, 24, 32, 48. Screen gutters 16. Gap between sections 24. Nothing off-scale.
- **Radii (5):** 6 tags, 12 buttons and inputs, 16 cards and media containers, 24 sheets, full for avatars and chips.
- **Borders:** 1 px hairline only. A surface has either a hairline or a fill step against its background, never a heavy outline. No dashed borders, no notches.
- **Shadows (2):** one for sheets and menus, one for the toast. Cards and buttons have none.
- **Gradients:** none, except the soft scrim over photos where text sits on them.
- **Layout:** content in a single column, max width 430 pt, centered on larger screens.

### 4.4 Icons
One line-icon set on a 24 px grid, 1.75 px stroke, round caps and joins, filled variant for the selected tab. Gaps to fill:
the eight task categories (strength, cardio, mind, home, creative, rest, social, other) get line glyphs and replace the emoji.
Emoji remain only where people express themselves: reactions.

### 4.5 Components
Built once, used everywhere. This list is the whole kit.

| Component | Spec |
|---|---|
| Primary button | 52 high, radius 12, accent fill, accent-ink text 16/600, full width in sheets. Pressed: slight darken and 98% scale. Disabled: 40% opacity |
| Secondary button | 44 or 52 high, `surface-2` fill, text color, no border |
| Text button | accent text 16/600, 44 pt target |
| Destructive | danger text on secondary style; a filled danger button appears only in a confirmation sheet |
| Input | 48 high, `surface-2` fill, 1 px `line-strong`, radius 12, 16 px text, 2 px accent focus ring |
| Segmented control | 36 high, `surface-2` track radius 12, selected segment `surface-3`, 14/600 |
| Chip | 32 high, full radius, `surface-2`, 14/500; selected = inverted (text color fill, background-color text) |
| List row | min 56 high, 16 gutters, title 16/500, subtitle 14 `text-2`, trailing value or chevron, hairline divider inset to the text edge |
| Card | `surface` fill, 1 px `line`, radius 16, padding 16 |
| Sheet | `surface`, radius 24 on top, 36 by 4 grabber, header 20/600, pinned primary button above the home indicator and keyboard |
| Toast | inverted color pair, radius 12, 14/500, sits above the dock, 2.5 s, optional Undo |
| Avatar | 24, 32, 40 and 72; a 2 px accent ring only when there's an unseen story |
| Tag | 22 high, radius 6, `surface-2`, 12/600 ("You", "Pinned"); "Last place" uses danger text |
| Count badge | 18 min, danger fill, 11/600, used only on the bell |
| Tab bar | 56 plus safe area, `surface` with a hairline on top, 24 px icons, 11/600 sentence-case labels, selected = filled icon + `text` color |
| Post button | 48 accent rounded square (radius 16), centered in the bar, not raised, no glow |
| Skeleton | `surface-2` blocks in the shape of the real content, very slow 1.6 s fade, none under Reduce Motion |
| Empty state | 32 px line icon in `text-3`, 17/600 title, 14 `text-2` line, one button |

### 4.6 Motion and haptics
- Durations 120 ms (press), 200 ms (state change), 300 ms (screens and sheets). One easing: `cubic-bezier(0.2, 0, 0, 1)`.
- Keep what already exists: screen push and pop, tab swiping, sheet drag, pull to refresh.
- Add only: toast fade-up, a 200 ms like-pop, a 400 ms count when your own points change, and skeleton fade.
- Never: confetti, looping pulses, marquees, glows, bounces, stamps, rotated elements.
- Reduce Motion and the in-app switch turn every animation into an instant change or a fade.
- Haptics: selection (tabs, segments, toggles), light (like, react), success (post, vote submitted), warning (error). Nothing else.

### 4.7 Photos, avatars
- Photos run edge to edge, at the post's own ratio capped at 4:5, no border or radius, with space reserved so the feed doesn't jump.
- Keep the generated glyph avatars and optional photo avatars; remove the streak, hot-seat and crown rings.

### 4.8 Copy
Plain, short, consistent. Sentence case. Numbers as "110 pts", "1d 7h left". Buttons are verbs ("Post", "Vote", "Save").
No exclamation marks, no jokes in controls. Errors say what happened and what to do next ("Couldn't post. We'll retry when you're back online").
Empty states invite one action.

---

## 5. Navigation and phone ergonomics
- **Tabs:** Home, Standings, Penalty, Profile, with the post button in the center. Names stay.
- **Thumb zone:** frequent actions sit in the bottom 40% (tab bar, post button, sheet buttons, reactions). The top is for reading. The party switcher also opens from a long-press on the Home tab.
- **Targets:** at least 44 pt, 8 pt apart.
- **Safe areas** on all sides. Photos and the lightbox run under the status bar; text never does.
- **Keyboard:** inputs are 16 px (no iOS zoom), sheets rise above the keyboard, the primary button stays visible, scrolling dismisses it.
- **Gestures** (all exist; each has a visible button too): left-edge back, tab swipe, pull to refresh, drag-down on sheets and the lightbox, long-press for the reaction tray and post menu.
- **Sizes:** designed on a 402 pt width, checked at 375 pt (compact) and 440 pt (large), at default and large text.

---

## 6. Screens

Each screen lists its job, structure and the rules that matter. Everything uses only the components in 4.5.

### 6.1 Home
Job: show where you stand, surface the one thing that needs you, then the feed.

```
┌───────────────────────────────────┐
│ ▮ Receipts      Wes's Frisbee ▾  ◔ │  header, 52
├───────────────────────────────────┤
│ This week            1d 7h left   │  caption + time (amber under 24h)
│ #1            110 pts             │  numerals (48), "pts" 16/500
│ 25 ahead of Diego                 │  secondary
│ 6 posts · 9-day streak            │  caption
├───────────────────────────────────┤  one card, hairline, no tint
│ Vote on Sam K.'s penalty        › │  one attention row, max one
├───────────────────────────────────┤
│ ( )( )( )( )( )( )  →             │  people strip: avatars + first names
│ Latest   Top posts                │  segmented control
│ ───────────────────────────────── │
│ [ photo, edge to edge ........ ]  │
│ Meal prep · Recovery        +10   │  title row, points in numerals
│ ♡  💬  ☺                          │  actions
│ Liked by Theo and 5 others        │
│ Lena  caption text                │
└───────────────────────────────────┘
```
- **Scoreboard card:** one card, `surface` fill and hairline. Rank and points in Numeral XL. One sentence of context ("25 ahead of Diego", "7 pts behind Maya", or "12 pts to leave last place"). Time left on the right, amber under 24 hours, red text only in the last hour. Streak and weekly post count as one caption line. No gold bar, no gradient, no button.
- **Attention row:** shows the highest priority item only: an open vote, then a streak at risk, then nothing. It's a list row inside a card with a leading line icon and a chevron. It replaces both banners.
- **People strip:** avatars and first names, no boxes, no points. Unseen stories get the accent ring. Tap opens stories or the profile.
- **Feed filter:** a segmented control, Latest and Top posts. "This week" lives in the section caption, not the control.
- Pinned items (such as a completed penalty) are normal posts with a small tag, not a differently colored panel.
- States: skeleton in the shape of the scoreboard and one post; empty feed state; offline line under the header.

### 6.2 Post
- **Header:** avatar 36, name 16/600, metadata 14 `text-2` ("1d ago · Recovery"), a more button. The current rank tag next to the more button is removed.
- **Media:** edge to edge, ratio kept, long-press and double-tap behave as today.
- **Title row** (replaces the ticket slip): task name 16/600 with the category as secondary text; points on the right in Numeral M, accent. A hairline separates it from the actions. No dashes, notches or box.
- **Week total** moves to the secondary line ("26 pts this week").
- **Actions:** like, comment, react at 44 pt; counts beside them in 14/500.
- **Reactions:** a single row of small chips below the actions only when there are any. Long-press the react button for the tray.
- **Text:** "Liked by" line, caption, then "View 3 comments" instead of a stack of comments and an input. Comments open in a half sheet with the input pinned at the bottom.
- **Call this out:** stays in the more menu with report and block. It is not a button on every post.

### 6.3 Composer
Job: get a post made in three steps with nothing in the way.
- The center button opens a full-height sheet. Step 1 is the photo: take one, choose one, or record (the in-app camera depends on a device check; the fallback is the system camera sheet).
- Step 2 is the task: a search field at the bottom (next to the keyboard), "Recent" first, then categories as chips, then the list. Each row is a list row with a category glyph, the task name and the points on the right. The selected row shows a check.
- Step 3 is the post bar: a caption field and one primary button, "Post", pinned above the keyboard with the points ("Post · +20 pts").
- After posting the sheet closes and a toast says "Posted. You're #1" or "Posted. Up to #2". If points changed, the scoreboard number counts to the new value. No confetti, no animation beyond that.
- Drafts survive leaving the app. Offline posts show as pending with a small banner and send automatically.

### 6.4 Standings
Job: show the ranking and how close it is.
- Header: title, a period menu ("This week"), and a share button. Segmented control: Leaderboard and Posts.
- **Leaderboard:** a plain list, one row per member: rank (Numeral M, with a medal badge for 1 to 3), avatar 40, name, a caption with posts and streak, points on the right (Numeral M). No bars, no gradients.
- **You** are a row with the `surface-2` fill and a small "You" tag. Nothing else is colored differently.
- **Penalty line:** one hairline above last place with the label "Penalty line" in danger text, and the last row's caption reads "12 pts to leave last place".
- **Movement:** a small ▲ or ▼ with a number (accent or danger text) beside the points.
- An open vote is one attention row above the list, the same component as on Home.
- Tapping a row opens that member's profile. Posts is the existing grid with points on each tile.
- Later, optional: a Trend view with a plain line chart of cumulative points per member across the week.

### 6.5 Penalty
Job: make the process clear. The mechanics don't change.
- **Hot seat state** (mid-week): a card naming the person in last place, their points, the points needed to leave last place, and the time until the vote opens. Below it, the penalty ideas as list rows with a vote count button on the right and an "Add an idea" row.
- **Voting state:** the options as selectable list rows, a single primary "Submit vote" button pinned at the bottom, and "7 of 12 voted" as a caption. No swipe cards.
- **Result state:** when a week closes, a card shows the final top three, last place, and the penalty the group chose, with "Mark as done" for the person who has to do it. A past-weeks list below, one row per week.
- A "Penalty" attention row appears on Home during voting.
- Idea content rules (nothing dangerous, humiliating or involving non-members) stay in the AI prompts and the copy.

### 6.6 Profile, activity, settings
- **Header:** avatar 72, name 28/700, title and party as secondary text, then four stats in a row (weeks won, best week, longest streak, posts) as Numeral M over a caption.
- **Streak calendar:** a clean heat grid for the last 26 weeks, using `surface-2` to accent steps.
- **Badges:** a grid of 56 px circles with a line glyph; earned ones use the tier color as a thin ring, locked ones are outlined with a small progress caption ("9 of 30 days"). No 3D, no shine, no rarity ladder.
- **Activity:** the existing record as a list grouped by week.
- **Settings** and every sub-page use inset grouped lists: rows with a title, optional value and chevron or toggle; destructive actions in their own group at the bottom, danger text, with a confirmation sheet.
- Notifications: a list grouped Today and Earlier, a leading icon, one line of text, a time, and inline text buttons (Vote, View).

### 6.7 Sheets, lightbox, menus
- Sheets follow the component spec; long ones have half and full heights.
- The lightbox keeps pinch zoom and swipe down, with controls in a quiet overlay over a scrim.
- Context menus (long-press a post or avatar) use the system-style menu: a rounded list, one shadow.

### 6.8 Sign in, start or join, tutorial
- Keep the flow built in the last rounds. Restyle only: title 28/700, one sentence of body, inputs and one primary button at the bottom.
- The tutorial keeps its slides and swipe. Every slide uses one layout: a simple line illustration (one stroke weight, two colors), a 28/700 title, a 16 body line. Skip is always visible.
- The "Try a demo team" link stays as a text button.

### 6.9 States
- **Loading:** skeletons in the shape of the real content.
- **Empty:** the empty-state component on every list, always with one next step.
- **Error and offline:** an inline line under the header and a retry text button. Posts queue.
- **Success:** a toast, never a full-screen celebration.

### 6.10 Week recap
- A card on Home on Mondays opens a recap sheet for the last week: points (Numeral XL), rank, a plain seven-bar chart of points per day, best day, and the most-liked post. A Share button renders it as an image with the wordmark and the same type system. No receipt artwork.

---

## 7. Accessibility
- Contrast at least 4.5:1 for text and 3:1 for controls in both themes, checked by a script and an automated page check on every screen.
- Larger Text supported at 100%, 130% and 160%; layouts wrap rather than clip.
- Reduce Motion honored everywhere. VoiceOver labels on every icon button, a sensible reading order on Home, and a polite live region for score changes.
- State is never color alone. Targets at least 44 pt. Focus stays inside sheets.

---

## 8. How it gets built so it stays clean
1. **Tokens, then components, then screens.** Every color, size, radius, space and duration becomes a CSS variable. The ~960 existing rules are consolidated into the component kit in 4.5. Hard-coded values are deleted, not wrapped.
2. **A design-lint script in `npm test`** (new `scripts/design-lint.mjs`) fails the build if the CSS or templates break the system:
   font sizes outside the seven; radii outside the five; any hex or `rgba()` outside the token blocks; `uppercase` outside the party code; `italic` or `font-stretch` outside numerals and the wordmark;
   `box-shadow` that isn't a shadow token; dashed borders; more than 15 inline `style=` attributes; `!important` outside reduced-motion and hidden.
   This is what keeps the app consistent after I'm done.
3. **`DESIGN.md`** in the repo: the tokens, the components and the do and don't rules, as the single source of truth.
4. **Branch `ui-v2`.** The old UI stays in `main` until you approve. Preview on a Firebase Hosting preview channel or a second Hosting site (I'll confirm which works on the free plan), and in the simulator as I do now. Production changes only when you say so.
5. **Supporting changes the UI needs:** targeted DOM updates instead of whole-screen `innerHTML` (so videos, focus and animations survive a render), skeletons, reserved image space, thumbnails for the feed.
6. **Checks per slice:** the existing suites stay green; screenshots of each screen at 375, 402 and 440 pt in light and dark at default and large text; the contrast script; before and after images for you.
7. **What I can't verify from the simulator:** how animations look in motion, Larger Text inside the web view, the in-app camera, and haptics. Those need your phone.

---

## 9. Phases and review gates
Effort is in working sessions (about one focused session each).

| Phase | Ships | Sessions | Review gate |
|---|---|---|---|
| 1. Foundations | tokens, type, colors, icons, the component kit, header and tab bar, design-lint, `DESIGN.md` | 2 to 3 | tests green; lint passes |
| 2. Home and posts | scoreboard card, attention row, people strip, feed, post card, comments sheet | 2 to 3 | **Gate: you review on your phone. If the direction is wrong we stop here.** |
| 3. Composer | the three-step sheet, drafts, pending posts | 1 to 2 | |
| 4. Standings | list, penalty line, movement, posts grid | 1 to 2 | |
| 5. Penalty | hot seat, voting, result, past weeks | 1 to 2 | |
| 6. Profile and settings | header, calendar, badges, activity, settings, notifications | 2 | |
| 7. Entry and polish | sign in, join, tutorial, empty/loading/error states, light theme pass, accessibility audit, App Store screenshots | 2 | **Gate: you approve making it the default and merging.** |

Phases 1 and 2 are the pilot (about 4 to 6 sessions). They cover the shell and the two screens you see most, so they decide whether the whole direction works.

---

## 10. Definition of done
A screen isn't finished until all of this is true:
- Only the seven sizes, five radii, token colors, two shadows. The lint script passes.
- No uppercase text, no italics except numerals and the wordmark, no emoji icons, no gradients, no dashed or heavy borders.
- One clear first read, at most one filled accent element, one attention item.
- Equal quality in light and dark; contrast checked.
- Looks right at 375, 402 and 440 pt and at large text; nothing clipped; 44 pt targets.
- Has loading, empty and error states.
- Reduce Motion path works.
- All existing tests pass.

---

## 11. Parked and removed
**Removed from earlier plans (too much):** receipt-printing animation, Settle Up ceremony, confetti, rubber stamps, paper-receipt surfaces, collectible player cards and rarity, trophy shine, mascot, sound effects, haptic cue overlays, the live ticker, race lanes, swipe-to-vote cards, pulsing glows, and the "Game Day" naming.

**Parked (features, not UI):** push notifications, widgets, Siri shortcuts, share extension, scoring or rule changes, penalty proof videos, a Trend chart (listed as a later option), localization, an iPad layout.

**Superseded:** the clickable mockup (`mockups/game-day.html` and its published page) shows the removed ideas. I haven't deleted it.
