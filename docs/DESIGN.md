# Receipts design system

The source of truth for how the app looks. The full reasoning is in [UI-REWORK-PLAN.md](UI-REWORK-PLAN.md); this file is what you check while building.
What each screen shows and how controls respond is in the [UI specifications](ui/README.md). `npm run lint:design` enforces the mechanical rules and runs inside `npm test`.

**In one line:** a calm, precise scoreboard. Quiet chrome, loud content. Photos and numbers are the loud part; everything around them recedes.

## Tokens
All values live in the `@tokens-start` block of `podium-or-penalty.html`. Use the variable, never the value.

### Color
| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#0b0e13` | `#f4f6f9` | page |
| `--surface` | `#12161d` | `#ffffff` | cards, sheets, header, tab bar |
| `--surface-2` | `#1a1f28` | `#eceff4` | inputs, segmented track, chips, quiet fills |
| `--surface-3` | `#232a35` | `#e2e7ee` | pressed, selected segment |
| `--line` / `--line-strong` | white 8% / 16% | ink 8% / 16% | hairlines / input borders |
| `--text` `--text-2` `--text-3` | `#f4f6f9` `#a6b0bf` `#7f8a9b` | `#0b1220` `#475266` `#5b677a` | primary, secondary, captions |
| `--accent` / `--accent-ink` | `#3ddc6a` / `#04140a` | `#0a7332` / `#ffffff` | primary action, positive values, links |
| `--danger` | `#ff6b78` | `#bf2437` | last place, penalty, destructive |
| `--warn` | `#f2b84b` | `#855400` | under 24 hours left |
| `--medal-1/2/3` | gold, silver, bronze | same | rank 1 to 3, and the ring of earned badges |

For text on a color, things on photos, and backdrops:

| Token | Dark | Light | Use |
|---|---|---|---|
| `--danger-ink` | `#1c0407` | `#ffffff` | text on `--danger` |
| `--medal-ink` | `#1a1205` | same | the number on a medal |
| `--on-media` / `--media-bg` / `--media-scrim` | white / black / black 28% | same | signs on photos / behind photos and clips / over a paused clip |
| `--icon-shade` | a soft dark edge | same | the video sign on a photo |
| `--scrim` | near-black 62% | ink 45% | behind a sheet |
| `--knob` | `#ffffff` | same | the knob of a switch |
| `--outer` | `#06080c` | `#e6eaf0` | meant for the area beside the phone column; the page background covers it |
| `--brand-google-bg` / `-ink` / `-line` | `#ffffff` / `#1f1f1f` / `#dadce0` | same | the Google sign-in button |
| `--select-arrow` | a picture | a picture | the arrow of a `<select>`. It repeats the value of `--text-2`: change both together |

Rules: at most one filled accent element per screen (besides the post button). Two places have more until they are changed: the sheet Invite friends and a vote that is open for nominations. No tinted card backgrounds. Never color alone: pair it with a word, an arrow or an icon.

### Type
Archivo. Text is upright, normal width, weights 400/500/600/700. Numerals (rank, points, counts) use the `.num` class: italic, 800, condensed.

| Token | Size | Use |
|---|---|---|
| `--t-num-xl` | 48 | hero rank and points (`.num.num-xl`) |
| `--t-title` | 28 | screen titles (h2 in a party, h1 on sign-in and setup) |
| `--t-num-m` | 24 | points in lists and posts (`.num.num-m`) |
| `--t-heading` | 20 | section titles (h3) and sheet titles (h2) |
| `--t-body` | 16 | everything you read and tap |
| `--t-sec` | 14 | metadata, descriptions |
| `--t-cap` | 12 | timestamps, helper text |
| `--t-tab` | 11 | tab labels, count badges |

Sentence case everywhere. The only uppercase text is the party code. The picture made by Share the results (`resultsCard`) and the privacy page still have the older look, with capitals.

### Shape, space, motion
- Radii: `--r-tag` 6, `--r-ctl` 12 (buttons, inputs), `--r-card` 16, `--r-sheet` 24, `--r-full`.
- Space: `--s1`..`--s7` = 4, 8, 12, 16, 24, 32, 48. Gutters are 16 on screens and 24 in sheets.
- Containers have 1px hairlines. Rings, checkboxes and the focus outline are 2px, the edge of the crop window 3px. Shadows: `--shadow-float` (sheets, menus) and `--shadow-toast`. No gradients, no dashed borders (generated avatars, `avatarSVG`, are the exception).
- Motion: `--d-press` 120ms, `--d-state` 200ms, `--d-screen` 300ms, one easing `--ease`. Nothing loops, nothing celebrates. Exceptions: the two waiting spinners loop, a closing or released sheet has a curve of its own, the progress bar of a clip is linear, and the heart of a double tap takes 600ms. The lint doesn't check durations or easings.
- Targets are at least 44 pt. [Tap areas](ui/interactions.md#tap-areas) names the controls that are still smaller.

### Sound
Sound follows the same rule as motion: quiet, short, never celebratory. Every sound is a soft synthesized blip (Web Audio, no audio files), at most a quarter of a second, and each one goes with a haptic of the same kind (`haptic(kind)` plays both).
- `tap` (1100→640 Hz, 35 ms): any button, link, tab or switch that has no haptic of its own.
- `light` (880→540 Hz): tabs, segments, toggles, opening and closing sheets (the `HAPTIC_LIGHT` set).
- `medium` (520→820 Hz, a small rising "pop"): the **+** button.
- `ok` (two notes, G then D): meant for a post, vote or save that went through. It plays after a post, after unlocking the app, on the last step of the tutorial and for the heart in the tutorial; a vote or a save doesn't play it yet.
- `warn` (330→220 Hz, triangle): meant for destructive actions and errors. It plays for destructive actions (the `HAPTIC_WARN` set) and after blocking someone; an error doesn't play it yet.
- `medium` and `ok` as listed are for buttons; gestures (swipe thresholds, pull to refresh, long-press, swiping a sheet away, the back swipe) call `haptic(kind, true)`: they buzz but make no sound. Two of them finish by pressing a button in code, so its `light` sound plays anyway: press and hold on a post, and the back swipe on a page.
- No sound when you tap a backdrop or empty space, when the app goes offline (that one only buzzes), or for controls that make their own (the `SOUND_SELF` set: tutorial steps, reactions, blocking, posting). A tap on a photo is in that set too and stays silent.

Profile → More → Settings → Sounds turns them off; the choice is saved with the other preferences. On iPhone the audio session is `ambient`, so the ring/silent switch mutes them and they never pause the user's music.

## Components (all in the migrated zone of the stylesheet)
`.btn` (primary 52, `.sm` 44, `.ghost` secondary, `.hot` destructive) · `.icon-btn` · inputs (48) · `.tabs` / `.seg` (36) · `.chip-b` (32) · `.card` · `.list` / `.list-row` (56) ·
`.tag` · `.rk` (rank; medal for 1 to 3) · `.mv` (movement) · `.meter` · `.alert` · `.empty-state` · `.sw` (switch) · sheet shell (`.scrim` `.sheet` `.sheet-card`) ·
toast · header (`.top`) · tab bar (`.dock`) · scoreboard card (`.board-card`) · attention row (`.attn`, one per screen) · people strip (`.strip` `.pp`) · post (`.post`) · comments sheet (`.cm-*`) · post sheet (`.cmp-*`: `.cmp-body`, `.cmp-bar`, `.cmp-strip`, `.cmp-task`, rows are `.play`) · standings list (`.lb` `.lb-row`, `.pen-line`) · compare (`.matchup`) · category leader (`.king`).

Icons: one line set on a 24 grid, 1.75 stroke (`NAV_ICONS`, `ico()`); the selected tab uses the `-f` filled variant. Emoji only for reactions.

## Migration
The rewrite is complete: every screen is in the migrated zone of the stylesheet. The `@legacy-start` marker now sits at the very end of the stylesheet with nothing below it, and the old alias variables (`--ink`, `--go`, `--hot`, `--blue`, ...) are gone. The lint holds the migrated zone to zero violations and keeps the legacy debt budget at 0.

New CSS goes **above** the `@legacy-start` marker, using only tokens and the components. Inline `style=""` attributes in the templates are ratcheted (`scripts/design-lint.budget.json`): the count may only go down; after removing some, run `npm run lint:design -- --update-budget`.

| Screen | Status |
|---|---|
| Tokens, type, icons, buttons, inputs, header, tab bar, toast, sheet shell | done |
| Home (scoreboard, attention row, people strip, feed filter), post card, comments sheet | done |
| Composer (photo, then task list with Recent and search at the bottom, then caption and Post pinned; drafts; "Sending…") | done |
| Standings (plain ranked list with the penalty line, compare, category leaders) | done |
| Penalty (hot seat, vote, results) | done |
| Profile, badges, settings, activity, notifications, weekly summary | done |
| Sign-in, join/create, tutorial, lock screen, loading and error states | done |

Still open: an accessibility pass (focus order, contrast, 44 pt targets) and a check on a real phone.

## Don'ts
No uppercase labels, no italic outside numerals and the wordmark, no emoji as icons, no gradients, no glows, no tinted cards, no dashed borders, no looping animation, no new colors, no new sizes. If the system is missing something, add it to the system first.
