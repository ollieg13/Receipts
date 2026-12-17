# Voice card: 35 lines, 340 words

<!-- Made by: npm run demo:ad -- --card. The words come from scripts/demo/ad-copy.json; don't edit them here. -->

These are the lines of the film's narrator, who explains how the app works. Read them the way you would explain it to someone who hasn't seen it: relaxed, matter-of-fact, at your normal speaking pace. Keep an even tone, put no extra weight on single words, and let each sentence come down at its end. Reading all of it takes about 10 minutes.

## Record it on an iPhone

1. Set Settings > Apps > Voice Memos > Audio Quality to **Lossless**.
2. Choose a quiet room with soft things in it, such as a bedroom. Turn off fans and put the phone in airplane mode.
3. Hold the phone about 20 cm from your mouth, a little to the side, and keep it there.
4. Record one long memo with all the lines, from top to bottom. Leave two seconds between lines. Don't read the numbers.
5. If you make a mistake, wait two seconds and read the whole line again. The last reading is used.

"Seconds" is the time the film has for a line. A line that is a little too long is sped up by up to 6 %. If it is longer than that, you are told which one and by how much.

## Use it

AirDrop the memo to the Mac, then run this with your own file and name:

```
npm run demo:ad -- --from ~/Downloads/voice.m4a --who Name
```

It finds the lines by their words, places them in the film, and lists the ones to read again. Record only those in a second memo and run the same command with it. You can also record one file per line: give it the name in the last column and put it in `demo/.ad-src/voice/`.

## The lines

Some lines have several versions, because the film says a different one depending on what the audience answers. Read all of them.

| | Line | Seconds | Name |
|---|---|---|---|
| 1 | It's easy to set a goal on Monday. By Wednesday, nobody's checking. | 5.6 | `vo-title` |
| 2 | Receipts is a weekly points game for families and friends. You finish a task, post a photo, and earn points for it. _(Receipts is the app's name)_ | 8.4 | `vo-title-x0` |
| 3 | To start a group, you describe it in a sentence. | 3.4 | `vo-create` |
| 4 | Receipts suggests the tasks, and what each one is worth. | 6.6 | `vo-create-x0` |
| 5 | After that, it's ready to use. | 2.6 | `vo-create-x1` |
| 6 | You invite people with a link. | 3.7 | `vo-invite` |
| 7 | They open it, and they're in. | 3.7 | `vo-join` |
| 8 | Everyone shares one scoreboard, and every post is visible to the whole group. | 7.3 | `vo-family` |
| 9 | This is a group five weeks in. | 3.8 | `vo-home` |
| 10 | This account is in third place, five points behind first. | 8.7 | `vo-home-x0` |
| 11 | Tap your phone to post this workout. It's worth fifteen points, which is enough for first place. _(version 1 of 2)_ | 5.9 | `vo-post-some` |
| 12 | A workout is worth fifteen points, which is enough for first place. _(version 2 of 2)_ | 5.9 | `vo-post-else` |
| 13 | That wasn't enough taps, so we'll post it anyway. | 2.4 | `vo-post-x0-short` |
| 14 | The post goes up, and the points count right away. | 4.0 | `vo-post-cue` |
| 15 | The rest of the group can react and comment. | 5.4 | `vo-reacts` |
| 16 | The photo has to match the task. | 1.9 | `vo-void` |
| 17 | This one claims a twenty-six mile run before breakfast. | 3.2 | `vo-void-x0` |
| 18 | Most of you said fake. It's a TV remote on a bed. _(version 1 of 4)_ | 4.1 | `vo-void-x1-fake` |
| 19 | Most of you said real. It's a TV remote on a bed. _(version 2 of 4)_ | 4.1 | `vo-void-x1-real` |
| 20 | You're split. It's a TV remote on a bed. _(version 3 of 4)_ | 4.1 | `vo-void-x1-tie` |
| 21 | It's a TV remote on a bed. _(version 4 of 4)_ | 4.1 | `vo-void-x1-none` |
| 22 | The group's owner can void it, and the points are removed. | 4.7 | `vo-void-x2` |
| 23 | Whoever finishes last does a penalty. The group votes on what it is. | 6.1 | `vo-vote` |
| 24 | This vote is tied, with one ballot left. It's yours. _(version 1 of 2)_ | 3.5 | `vo-vote-x0-some` |
| 25 | This vote is tied, with one ballot left. _(version 2 of 2)_ | 3.5 | `vo-vote-x0-else` |
| 26 | That result is live in the app. | 1.8 | `vo-vote-x1` |
| 27 | Scores reset every Monday, so everyone starts the next week at zero. _(version 1 of 2)_ | 7.7 | `vo-standings-none` |
| 28 | Your answers earned points too. This is how the room did. _(version 2 of 2)_ | 5.2 | `vo-standings-else` |
| 29 | One of you finished last. _(version 1 of 2)_ | 2.1 | `vo-standings-x0-full` |
| 30 | Scores reset every Monday. _(version 2 of 2)_ | 2.7 | `vo-standings-x0-few` |
| 31 | Scores reset every Monday. | 3.4 | `vo-standings-x1-full` |
| 32 | Planned next: an iPhone app, QR code invites, and group votes on whether to void a post. | 6.6 | `vo-next` |
| 33 | These are the goals you picked at the start. | 1.9 | `vo-next-x0-else` |
| 34 | Receipts. Weekly goals, with photo proof. | 2.7 | `vo-next-x1-none` |
| 35 | When you've done yours, add a photo. | 2.0 | `vo-next-x2-else` |
