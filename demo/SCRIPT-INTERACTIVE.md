# Receipts: presenting the interactive film

This is the older version, in which the room takes part. The current one is in [SCRIPT.md](SCRIPT.md).

You press **▶ Play** once. The film then runs by itself for about 3 minutes: the real app on real phones, with a voice and music. The
class takes part on their own phones: they tap, judge a photo and vote. At the end every phone shows its own receipt. You don't read
anything out, and you don't click anything while it runs.

## Before class (5 minutes)

1. **Plug in the Mac and turn off Low Power Mode** (System Settings → Battery). With it on, the 3D scenes stutter.
2. Join the room's Wi-Fi, connect the projector, run `npm run demo`, and press **F** for full screen. The lobby shows the code.
3. **Sound:** turn the volume up and check that it comes out of the room's speakers, not the Mac's.
4. **Projector:** press **T** for the test card. If you can't tell the dark steps apart or read the small line from the back row, raise the
   projector's brightness or dim the room. Any key closes it. **L** switches the film's own lights: on for a bright room (the
   default), off for a dark one.
5. **Scan the code with one real iPhone.** It asks for a goal, and a light appears on the big screen. If the page doesn't open, see
   the last table. Then click **Reset demo** (bottom left) to remove your test.

## What you say

With the lobby on screen:

> This is Receipts. Please scan the code with your phone and pick one thing you want to do this week.

Wait about 30 seconds, until most people are in. Click **▶ Play** and step aside.

When the receipts are on the phones, one of them says "Ask the first question." Call for it:

> One of you finished last, and your penalty is to ask the first question. Who is it?

## What happens

| Time | On the big screen | In the room |
| --- | --- | --- |
| 0:00 | The goals the class picked, then black. The name at 0:08, what Receipts is, and three posts with their points | |
| 0:17 | Setup: one sentence describes the group, and Receipts suggests the tasks and their points | |
| 0:31 | The invite link, and the code once more. People join, and the number counts up to 13 | Latecomers scan. **"Join the group"** |
| 0:53 | Five weeks of photos. This account is third, five points behind first | |
| **1:07** | **"Tap to post it."** When they have tapped enough, the workout is posted: +15, first place | **They tap** (7 s) |
| 1:21 | Reactions and comments under the post | **They send a reaction** |
| **1:33** | A photo fills the screen: "Ran 26 miles before breakfast." Then the post is voided, −15 | **Real or fake?** (9 s) |
| **2:00** | The vote on the penalty is tied, with one ballot left. Then the result | **They pick the penalty** (9 s) |
| **2:28** | The class's own scoreboard. The screen goes dark: **"Last place: check your phone."** Then the scores reset | **One phone says it finished last** |
| 2:44 | Planned next: six things | |
| 2:52 | Their goals again, the name, and a receipt with the room's numbers | Everyone gets their own receipt |

A question closes early when everyone has answered, so the times can move up by a few seconds. The numbers about the class are counted
while the film runs.

## Last place

Only that one phone shows it. The big screen never says who it was, and the phones carry names from the demo family, not real ones. It
needs at least 5 phones that took part, and it skips phones that joined late. With fewer phones the scores simply reset; leave out the
second line above then.

To switch it off, set `"lastPlace": false` under `"room"` in `scripts/demo/ad-copy.json` and start the demo again.

## What the assignment asks for

| It asks for | Where it is |
| --- | --- |
| A 30-second summary: what it is, who it's for, the problem | 0:00 – 0:17. The problem: "It's easy to set a goal on Monday. By Wednesday, nobody's checking." What it is and who it's for: "a weekly points game for families and friends" |
| The major features | 0:17 – 2:44: setting up a group from one sentence, suggested tasks and points, invite links, photo proof, reactions and comments, voiding a post, the penalty vote, the scoreboard, the Monday reset |
| Traction, only if it's significant | Left out. If someone asks, say the real number |
| Upcoming improvements | 2:44 – 2:52, "Planned next": iPhone app, QR code invites, Sign in with Apple, Home Screen widgets, better task suggestions, group votes to void a post |

## If something happens

| What happens | Do this |
| --- | --- |
| Phones can't open the page | School and guest Wi-Fi often keeps devices apart. Turn on your iPhone's hotspot and join the Mac to it; the code changes by itself within seconds. A hotspot takes only a few phones, so ask for four or five volunteers |
| Nobody scans | Press Play anyway. Each question then passes after 3.5 s, and the film is about 30 s shorter. You can answer from the laptop **while a question is open**: **1**–**4**, or the **space bar** for the taps |
| It paused (a key was pressed) | Press **P** to go on. Outside a question, don't touch the arrows, the space bar or the numbers |
| The sign-up form shows at 0:17 | The Mac was busy. The film fills in the form on screen and runs a few seconds longer. Do nothing |
| "Stuck" on screen | Do that one tap yourself on the phone on screen, then press **P** |
| No sound | Click once on the page, press **M** (mute), and check the Mac's output. If `npm run demo` says the voice isn't made yet, run `npm run demo:ad` once |
| It stutters | Low Power Mode is on, the Mac isn't plugged in, or another program is busy |
| You want to show it again | **↺ Restart** (top right; move the mouse to see it), then **Reset demo** (bottom left). When the code is back, click **▶ Play**. The phones reconnect by themselves |
| The end card stays up | This is intended, so people can read their receipt. **Esc** closes it |

As a backup, `npm run demo:record -- --room` writes a video to `demo/.ad/receipts-ad.mp4`. Without `--room` it would overwrite the
current film. With `-- --play 12` it is filmed with twelve simulated phones, to `demo/.ad/receipts-ad-simulated-12.mp4`; don't present
that as a real audience. The words and the timing are in `scripts/demo/ad-copy.json`.
