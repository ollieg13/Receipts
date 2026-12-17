# The Receipts film, rendered frame by frame

One 1080p60 mp4, 4:00, picture + music + effects, no voice. A presenter talks over it in a classroom. It shows every feature worth showing.
The user's words, in order: "much more cinematic, remove the corny stuff"; "the video is very boring, just a whole lot of nothing"; "focus on cinematics, selling it,
describing all the interesting features and showing them"; "no voice"; "around 4 minutes"; now: "try far far harder, make the visual much much better, much cooler looking,
more synced, sound effects". Hard limit: finished file at 21:35 tonight (Tue 2026-12-15). Run `date` often. A simpler thing that works on time beats a better thing late.

## Why this replaces the old recorder
The old film (scripts/demo/stage-*.js, record-ad.mjs) recorded a live browser in real time: dropped frames, no motion blur, half-empty frames. Do not edit those files. Here every frame is
computed from its time t. Each frame is the average of N sub-frames, each with its own time (motion blur), lens position (depth of field), light position (soft shadows), mirror tilt (glossy floor)
and pixel offset (anti-aliasing). That averaging is what makes it look filmed. So EVERYTHING must be a pure function of t: no Math.random, no Date, no state carried from frame to frame.

## Look
- A real studio: one large seamless surface, big soft lights whose reflections travel over metal and glass when the camera or the light moves. Rich backdrops with a clear colour per chapter, never flat
  grey, never plain black for more than 0.7 s. It is shown on a projector in a lit room: subjects bright, backdrop mid-dark and saturated, white text at 4.5:1 or more on whatever is behind it.
- The app's screens are sharp and white, they light their surroundings. The phone is a precise object: dark titanium band, rounded glass with a soft moving reflection, thin even bezel, buttons.
- Depth always: foreground, subject, background. Macro shots have shallow focus. Cards have thickness and cast shadows.
- Movement: every shot has one clear camera move with ease in and out. Nothing stands still for more than 1 s. Cuts and landings sit exactly on the marks below. Match cuts where the shape or movement carries over.
- Never the same framing twice in a row. The subject fills the frame: no half-empty shots, no small phone in a big room.
- Type: Archivo, heavy italic (wdth ~100, wght 800-900), as in the app. Headings are flat, crisp and set on a grid with generous margins (120 px from the frame edges), never over a phone, card or number.
- Colour accent: the app's green (#3ddc6b family; read it from the app). Chapter colours: open = deep green-black to green; day1 = cool morning teal; later = warm amber; rank = deep blue; tension = red;
  resolve = paper white; finale = deep green, then paper white.
- Two recurring objects tie the film together:
  1. THE BARS: thirteen columns standing on the surface, one per person, height = points this week, avatar chip on top, number on the face. They are the scoreboard as a place. They stand at zero at 47,
     grow during the photo flight, our person's column passes two others at 82, one collapses at 161, all sink to zero at 192.
     Points before the post: 21 18 16 15 10 8 8 8 8 6 6 6 0 (ours = 16, third). After it ours = 31. After the void the 21 becomes 6. Avatars: the app's own (cards/people-strip, leaderboard rows).
  2. THE PAPER: a real strip of thermal receipt paper, curling, printed line by line. Logo at 8, penalty slip at 184, weekly summary at 198, the complete receipt at the end.
- Forbidden: confetti, cartoon sounds, emoji as decoration, pills and badges in our own graphics, slogans, jokes, lens-flare kitsch, names of the family in OUR text (they may appear inside app screens).

## Words on screen (exact; plain and factual; nothing else may be added except numbers and labels already in the app)
See the shot list. Presenter's lines are fixed (scripts/demo/film-copy.json, "say") and must stay true to what is shown at that time.

## Files and owners (edit only yours)
film/
  engine/*.js, index.html, render.mjs, mux.swift    ENGINE
  capture.mjs -> demo/.ad/film3d/screens/*.png + screens.json   CAPTURE
  audio/*.py (numpy/scipy) -> demo/.ad/film3d/audio/*.wav, mix.wav   SOUND
  scenes/a.js (0 to 55)  SCENES-A     scenes/b.js (55 to 147)  SCENES-B     scenes/c.js (147 to 240)  SCENES-C
  objects shared by scenes: engine/bars.js and engine/paper.js are ENGINE's.
Generated files go only under demo/.ad/film3d/ (gitignored; family photos must never land in a tracked folder). The disk has 4 GB free: delete your test videos, keep no PNG sequences.
Existing material: demo/.ad/cards/*.png (3x captures of app elements, see cards.json) and scripts/demo/cards.mjs; photos demo/gullick/photos/*.jpg, demo/gullick/live/workout.jpg.
Photos NOT to show: S28 (a page with offensive text) and S14 (faces). Check every photo you use by looking at it. Other notes: ~/.claude/projects/-Users-johgull-code-receipts/d8ac21e9-90ba-4975-8e2f-2c4c239aef7e/iad-backup/{CARDS,FILM,FILM-SCORE}.md
(CARDS.md lists every app screen, its selectors and what must not be shown, such as the "AI couldn't be reached" note).
Libraries in film/node_modules: three, opentype.js, mp4-muxer, wawoff2. Nothing else may be downloaded. No network requests at render time.
Port sets: CAPTURE uses set 8. Never set 0. Do not stop processes you did not start.

## Engine interface (ENGINE: push a working skeleton within 10 minutes, with these names; then improve the look behind them)
Units: 1 = 10 cm. A phone is 0.72 wide, 1.56 high. y up, the surface is y = 0, camera looks down -z.
index.html loads engine/core.js and the scenes. URL: ?t=12.5 shows one frame, ?play plays roughly. window.FILM.frame(t) draws one frame.

    // scenes/b.js
    export default [ { id: "home", at: 59.5, end: 70,                       // cut points; scenes never overlap
      async build(f) { this.phone = await f.phone({screen: "home"}); f.add(this.phone); ... },   // once; load everything here
      update(f, t) { ... },                                                  // pure function of t (film seconds); set camera, light and objects
      cues: [ {at: 62, sfx: "glide", gain: 0.6, pan: -0.3}, ... ] } ]         // what the sound has to match, exact to the frame

    f.add(obj) / f.group            the scene's own group (shown only between at and end)
    f.cam({pos:[x,y,z], look:[x,y,z], fov:28, focus:<distance or [x,y,z]>, aperture:0.02, roll:0})     each update; aperture 0 = all sharp
    f.light({mood:"later", key:1, keyPos:[..], sweep:0..1, exposure:1, bg:[top, bottom]})             moods: open day1 later rank tension resolve finale; all values can be animated
    f.mixMood(a, b, k)              blends two moods
    await f.phone({screen, screenB}) -> Group with .setScreen(name, {scroll: px, next: name, mix: 0..1, slide: "up"|"left"|"fade"}), .tap(x, y, k) (ring at a place on the 390x844 screen, k 0..1), .bright
    await f.card(name, {w, thick})  -> Mesh from demo/.ad/cards or film3d/screens; rounded, thick, lit by the room but the face stays crisp (about 85 % emissive). .size [w, h]
    await f.photo(id, {w, h, round}) -> photo plane, cover crop; .setView(x, y, zoom)
    await f.text3d("13", {size, depth, color}) -> bevelled solid type, centred on x, standing on y = 0
    await f.heading({text, sub, side:"l"|"r"|"c", size, color}) -> flat overlay in frame space, drawn last, never blurred by the lens; .show(kIn, kOut): words rise out of a mask one by one
    await f.label(text, {size, weight, italic, color}) -> flat text as an object in the room (for numbers that count: .setText(str) with glyph cache)
    await f.bars({values, avatars}) -> .set(values[], opts) heights in points (fractions allowed), .chip(i), .glow(i, k)
    await f.paper({w, lines:[{l, r, big, rule, logo}], texture}) -> strip with .print(k 0..1), .curl(k), .drop(k)
    f.ease: inOut, out, outExpo, inExpo, outBack(small), spring(t, {f, d})   f.seg(t, a, b) = clamped 0..1   f.mix   f.rand(seed)
    f.dust(amount)                  fine particles in the light
    f.video(name)                   a set of frames captured by CAPTURE (the proof video), .setTime(t)

node film/render.mjs --still 12.5,13,14 [--sheet out.jpg] [--q 6]       PNG/JPG stills, or one contact sheet with times, small enough to look at (4 columns of 480 px)
node film/render.mjs --from 55 --to 70 --preview                       960x540, 30 fps, 4 sub-frames, to an mp4
node film/render.mjs --final [--from a --to b] [--sub 10]              1920x1080, 60 fps, segments per scene under demo/.ad/film3d/seg/, so that one changed scene can be rendered again
node film/render.mjs --assemble                                        joins the segments without re-encoding, adds audio/mix.wav as AAC -> demo/.ad/receipts-film.mp4
node film/render.mjs --cues                                            writes demo/.ad/film3d/cues.json from all scenes
Several agents run stills at the same time on one GPU: each call starts its own headless Chrome (--use-angle=metal, own temporary profile) and closes it. It must work while a scene file of somebody else is
broken: load each scene file on its own and skip the broken one with a message.
Speed target: 1080p with 10 sub-frames at 15 frames a second or more, so that the whole film renders in about 15 minutes.

## Marks (film seconds; the music is cut to them: 120 bpm, beat 0.5 s, bar 2 s; montage 208 to 220 in 7 bars of 1.7143 s; planned list 5 x 1.8 s from 220)
0.5 1.5 2.5 3.5 four goals | 7.4-8.0 silence | 8.0 HIT logo | 12 14 16 photos | 18 | 26 cards | 30 points | 34 invite | 43 to 46.5 one person per beat | 47.0 thirteen | 51 first post |
55 56 57 58 59 weeks | 59.5 landing | 67 rank number | 70 | 78-79.5 held breath | 79.5 Post tapped | 82.0 first | 86; reactions on every beat from 87 | 97 stories, 101 next | 105 board; bars every 2 s to 147 |
113 categories | 117 compare | 127 profile | 133 badges | 139.0 139.5 140.0 three challenges | 147 fake | 156 push | 160-161 silence | 161.0 Void tapped | 162.5 minus 15 | 167 vote | 175 175.5 176 176.5 tie 6 6 6 6 |
178-179.5 held | 179.5 ballot | 181.0 result | 184 slip | 186 proof | 190 countdown | 192.0 zero | 198 summary | 204 seasons | 208.0 + k x 1.7143 montage | 220.0 + k x 1.8 planned | 229 gather | 231.2-231.5 silence |
231.5 HIT end card, paper white | 239.5 rings out

## Shot list (headings exact; ideas are the minimum: make each shot beautiful and different)
A
0-8 title: four goals, one per piano note, as large solid type in a dark green room, each lit by its own light as it lands: Exercise / Read / Call home / Sleep earlier. From 4.5 their lights go out one by one
  (4.5, 5.25, 6.0, 6.75) while the camera keeps moving in. Black and silent 7.4-8.0.
8-12: on the hit the room floods with light: the logo (receipt icon + Receipts) as a solid object, a softbox reflection sweeping over it, paper running out below it. Line: A weekly points game for families and friends
12-18: three photos, 2 s each, full frame with depth (photo plane, light, slow push), solid number beside: Workout / 15 points. Read 30 minutes / 10 points. Walk 30 minutes / 8 points
18-34 create. Heading: Describe your group / It suggests tasks and what each one is worth. Macro along the sentence being typed (about 12 characters a second), tap Suggest tasks at 22; the list rolls past the lens; at 26 six task cards
  lift out of the glass into an arc, at 30 one comes forward and its points change (15 to 12), heading: Change any task / Points, category and how often it counts.
34-43 invite. Heading: Invite with a link / They pick a name and they're in. The link leaves one phone as a card, crosses the surface, the second phone wakes, joins at 41.
43-55 family: avatar chips land on the beats 43 to 46.5 (two by two at the end), 47 the giant 13, People on one scoreboard, camera rises and shows the thirteen columns at zero. 51: first post arrives: close on the phone, first column rises.
B
55-59.5 the flight through five weeks of real photos (a tunnel with depth and real blur; Week 1 to Week 5 counted on the beats); lands on the phone at 59.5.
59.5-70 home. Heading: Where you stand / Rank, points, time left and streak. Macro glide over the rank card (points, days left, streak), focus pulls; 67 solid #3 and the columns, ours third.
70-86 post. Heading: Photo or video proof / The points count as soon as you post. Composer: task list, pick Workout, the photo drops in, finger on Post at 79.5; +15 as a solid number drops into our column, it passes two others, 82.0 it is first: #1.
86-97 reacts. Heading: Live on every phone / Everyone can react and comment. Three phones in depth, reactions and comment cards arrive on the beats left and right, rack focus between phones.
97-105 stories. Heading: Stories / What each person posted in the last day. The story pictures large, as tall panes in a turning ring, next person at 101.
105-117 board. Heading: Standings / This week, past weeks and all time. Rows as solid slats; at 109 and 111 they re-sort physically (last week, all time, from the captured boards); 113 category leaders as four cards.
117-127 compare. Heading: Compare two people / Points, weeks won and streaks. The room splits into two colours, two big numbers count, the bar pushes to its place, three facts on the bars.
127-139 profile. Heading: Your record / Active days, best week and badges. The 26-week activity grid as a field of tiles that light up in order, weekly bars rise, 133 badges as embossed coins turning in the light.
139-147 goals. Heading: Weekly challenges / Three new ones every Monday, the same for everyone. Three cards, three bars that fill, on the three notes.
C
147-167 void. 147: the post on the phone: "Ran 26 miles before breakfast", 15 points claimed. 150: the photo full frame, text top left; 156 the fast push on the TV remote; macro of Void, tapped at 161; the colour leaves the post,
  162.5 -15: its column drops. Heading: Posts can be voided / By the person who runs the group.
167-190 vote. Heading: Last place does a penalty / The group suggests ideas and votes. Zero column in a red light; ballot; four options as cards; 175-176.5 the tie 6 6 6 6 in solid numbers; last ballot 179.5; silence; 181 the result lifts to 7;
  184 the paper slip prints: Penalty / Rake the leaves; 186 the proof video playing on a phone: Proved on video.
190-198 reset. Heading: Scores reset every Monday. Columns sink, our solid 31 runs to 0 on 192.0, light opens to white.
198-208 summary. 198 the weekly summary as a long receipt printing: Weekly summary / Every week, kept. 204 the season awards: Seasons / Most points, best week, longest streak.
208-220 montage, one shot per bar, each a different idea, one label each: Your own tasks; Video posts; Dark mode (the light goes out, the phone changes); Standings as an image; Several groups; Comments; Category leaders.
220-229 Planned next: iPhone app; QR code invites; Sign in with Apple; Home screen widgets; Group votes to void a post. One per 1.8 s, as solid type and simple objects in depth. Must read as planned, not as existing.
229-240 end: everything gathers; cut on the hit to paper white: logo, Weekly goals with photo proof, and the receipt that lists what was shown. Holds, with a slow move.

## Sound
Sampled instruments are installed: /Library/Application Support/Logic (Studio Piano, Studio Bass, Drum Kit Designer, EXS pianos, Ultrabeat, Alchemy), /Library/Audio/Apple Loops (2798 files; royalty-free in own productions), GarageBand guitar.
Write the score for these marks (Python, numpy/scipy; afconvert reads caf/aif). Modern, warm, restrained, with a real groove from 18, a build to 82, tension in C, the fullest part 208-229. No cheesy corporate claps, no stock-music ukulele.
Effects are designed per cue, sample-exact to the cue times in cues.json: names: tap, type, whoosh, glide, lift, land, impact, number, tick, paper, print, count, rise, drop, void, ballot, chime, shutter, pop (soft), swell. Layered, filtered, panned, with the
room's reverb; louder events duck the music. `python3 film/audio/build.py` renders music + effects + mix from cues.json in under two minutes: -16 LUFS, true peak under -1 dB. It must run again unchanged when the cues change.

## Timetable
20:10 engine skeleton usable, first screens, music sketch | 20:45 every scene complete in stills and preview, cues written, first full mix | then review | 21:00-21:12 fixes | 21:15 final render starts | 21:35 delivered.
