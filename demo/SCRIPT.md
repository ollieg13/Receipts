# Receipts: the demo, as a 5-minute ad

Click **▶ Play** and the stage plays the whole thing by itself, like a video ad: the real app on real phones, an AI
voiceover, a music bed that ducks under the voice, big taglines, and sound effects on the big moments. It runs
4 min 40 s and ends on a music hit. **You don't read anything.** You say one line before Play and one line after it.

| The assignment asks for | Where it is |
| --- | --- |
| 30-second summary: what it is, who it's for, the problem | 0:00 Title (the voiceover) |
| Major features | 0:25 – 4:05 (Day 1, then five weeks later) |
| Traction | Skipped on purpose: not significant yet |
| Upcoming improvements | 4:05 Coming soon |

## What you do

1. **Before:** the lobby is on screen, with the QR code. Turn the room's sound up. Say:
   > This is Receipts, an app I built. Instead of me talking, here's the ad. If you want to follow along, scan the
   > code: you'll join as one of my family members and watch it happen live on your phone.
2. Click **▶ Play**. Hands off: arrows, space and numbers pause it (**P** carries on).
3. **After the hit:** the screen shows "Coming soon". Say:
   > Everything you just saw was the real app, live, on those phones. Thank you! Any questions?

To show it again, click **↺ Restart** (top right), then **▶ Play**. **M** turns the music and voice off and on.

## What the ad says (the voiceover)

The words come from `scripts/demo/ad-copy.json`. `npm run demo:ad` turns them into speech with the Mac's Samantha
voice and writes the music.

| Time | On screen | Voiceover | Tagline |
| --- | --- | --- | --- |
| 0:00 | Title | Every family makes plans. Work out more. Read more. Help around the house. And by Wednesday… they're gone. Meet Receipts: the weekly game for families and friend groups. Do the thing, post a photo as proof, and score points. Finish last… and you do the penalty everyone votes on. | Plans fade by Wednesday. / Do it. Prove it. Score it. |
| 0:25 | A blank phone signs up (the music drops in) | It starts with a brand-new phone. An email, a password… and you're in. | Sign up in seconds. |
| 0:40 | The party is created and the tasks appear | Start a party for your crew. Name it, describe it in one sentence, and Receipts suggests the tasks, each one worth points. Workouts, reading, chores… you choose. | Tasks worth points. |
| 1:05 | The invite link | Then share one link. That's the whole invite. | One link. Whole family. |
| 1:15 | Mom's phone joins | Mom taps it… and she's in. | |
| 1:25 | 13 seats fill, Grandma posts | Soon the whole family's playing. Thirteen players. One scoreboard. And of course… Grandma posts first. | 13 players. 1 scoreboard. |
| 1:40 | Five weeks later: Mom, Ollie, Grandma (whoosh) | Five weeks later. Monday morning. Ollie's in third place, five points behind his cousin Matthew. | Monday morning: 3rd place. |
| 1:55 | Ollie posts a workout | So Ollie does his workout. Tap plus. Pick the task. Add the photo. *(at the Post tap, with a ding)* Post. Plus fifteen points… and he's in first. | +15. First place. |
| 2:06 | The other phones scroll to it; reactions | And everyone sees it, instantly. Grandma loves it. Mom's on fire. And Matthew? Not thrilled. When the whole family's watching… you actually do the thing. | Everyone sees it. / So you actually do it. |
| 2:30 | Matthew's couch "run", then Void (thud) | Now, about Matthew's lead. He says he ran twenty-six miles before breakfast. The photo… is a couch. Nice try. The party owner can void it. Minus fifteen, and Matthew drops from twenty-one points to six. | Nice try, Matthew. / Fake post? Void. −15 |
| 3:00 | Ollie's ballot, then the verdict (gavel) | And whoever finishes last does a penalty. All week, the family suggests ideas and votes in secret. Joe's in last place. Twelve ballots in… Ollie casts the last one. The verdict: Joe rakes the leaves at Grandma's. And yes… he'll need receipts. | Last place? Penalty. / The family decides. |
| 3:30 | Standings, then Ollie's profile | Every Monday, the standings reset. Win weeks. Build streaks. Earn badges. And keep every photo. Last place this week… could be first place next week. | Weeks won. Streaks. Badges. / New week. New chance. |
| 4:05 | Coming soon (whoosh, the outro) | Coming soon: the iPhone app, with push notifications. Invites by QR code. Sign in with Apple. Home-screen widgets with your rank. And a family jury for suspicious posts. *(at 4:31)* Receipts. Do the thing. Post the proof. *(the hit at 4:37)* | Coming soon. / Do the thing. Post the proof. |

## If something goes wrong

| What happens | Do this |
| --- | --- |
| No sound | Check the Mac's volume and output. Press **M** in case it's muted. Sound starts on a click, so click Play with the mouse. |
| It paused (you pressed a key) | **P** carries on. The music and voice pause and carry on with it. |
| "Stuck" on screen | Do that tap by hand on the phone, then **P**. |
| You want to start over | **↺ Restart** (top right), then **▶ Play**. |
| The stage isn't fullscreen | **F** |

The voice and music files live in `demo/.ad/` (not in git). If that folder is missing, run `npm run demo:ad` once.
It takes about a minute and a half. The show still plays without it, just silently.
