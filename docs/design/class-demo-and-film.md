# Class demo and film

These are the tools for presenting Receipts to an audience. There are two: a live demo, in which the real app runs on several phones on one screen, and a rendered film of the app, with a page that plays it while the audience follows on their phones.

**The product needs none of this.** The app never loads anything from these folders, `build.mjs` doesn't build them, and a deploy doesn't publish them. They are also much larger than the app: about 34,000 lines without their tests, against about 7,800 in `podium-or-penalty.html`. A new engineer who works on the app can ignore them, with one exception: `npm test` runs `tests/demo.test.mjs`, which plays the demo's script against the app (see [Tests](#tests)).

The code is in `scripts/demo/` and `film/`, the demo's data in `demo/`. The tools are written for macOS with Google Chrome.

Related: [the demo's manual](../../demo/README.md), [the film and what the presenter says](../../demo/SCRIPT.md), [architecture](../ARCHITECTURE.md), [all documents](../README.md). The "Try a demo team" button inside the app is something else: see [demo team](demo-team.md).

## What is current and what is older

| Part | Start it with | State |
|---|---|---|
| Rendered film (3 min 28 s) and the show page | `npm run film` makes it, `npm run show` plays it | **Current.** This is how the app is presented. |
| Live demo: the stage with several phones | `npm run demo`, then → | Works and is kept. The film's pictures are captured from it, and it has the tests. |
| Interactive film, called "the ad": it plays on the stage and the audience answers on their phones | `npm run demo`, then Play | Older, kept. Its script is [SCRIPT-INTERACTIVE.md](../../demo/SCRIPT-INTERACTIVE.md). |
| Play started from a terminal | `npm run demo:autoplay` | Older, kept. It only tells the open stage page to play. |
| Recorded film (4 min): the stage page filmed in real time | `npm run demo:record` | Replaced by the rendered film. **It writes to the same file** (see [below](#where-it-differs-from-what-is-intended)). |
| First version of the rendered film | none | Replaced. `film/scenes-v1/` and most of `film/audio/` belong to it. |

## How it works

### The live demo

`npm run demo` runs `scripts/demo/run.mjs`. `fullRun()` does these steps in order and stops at the first one that fails:

1. Checks Node, Java, disk space and ports (`preflight`).
2. Prepares the photos with `photos.py`. Without photos or without Python it uses drawn pictures or grey placeholders.
3. Builds the app with `build.mjs --emulator` into `demo/.site` and changes only that copy (`buildSite`, `postProcessSite`).
4. Starts the Firebase emulators for sign-in and the database (`startEmulators`). Nothing reaches the real project.
5. Seeds a party of 13 people with five weeks of history (`seed.mjs`) and frees the e-mail address that signs up during the show (`day1.mjs`).
6. Serves the phones, the stage page, the gateway for phones on the Wi-Fi and the photo upload page.
7. Starts the family bot (`live.mjs`), opens Chrome and keeps the Mac awake.

```mermaid
flowchart LR
  subgraph mac["The presenter's Mac"]
    stage["Stage page, port 5059"]
    p1["Phone frames, ports 5055 to 5058"]
    emu["Firebase emulators, ports 8088 and 9099"]
    bot["Family bot, live.mjs"]
    gate["Phone gateway, ports 5080 to 5082"]
  end
  room["Phones in the audience"]
  stage -->|"frames and commands"| p1
  p1 --> emu
  bot --> emu
  room -->|"QR code, same Wi-Fi"| gate
  gate --> emu
```

Each phone on the stage is an `<iframe>` with the real app. `demo-bridge.js` is added to the demo's copy of the app. It passes the presenter's keys from a phone to the stage, and carries out the taps that the stage sends.

`npm run demo:reset`, or Reset demo on the stage, pauses the bot, wipes the emulators, seeds again, puts the clock back and restarts every phone. `npm run demo:rehearse` starts the demo as it will be next Monday at 09:30.

### The interactive film

Play on the stage runs `stage-player.js`, which makes every tap in the real app. `stage-ad.js` adds the voice, music and titles from `ad-copy.json`, and `stage-world.js` draws the room in 3D. The audience's phones show `follow.js`, which asks the questions. `room.mjs` holds the rules: what counts, the points, the ranks and who is last. It has no server and no timers of its own. `npm run demo:ad` makes the sound.

### The rendered film

The film is not a screen recording. Every picture is computed from its time.

```mermaid
flowchart TD
  cap["film/capture.mjs: pictures of the real app"] --> touch["film/touchup.py: week labels"]
  touch --> screens["demo/.ad/film3d/screens"]
  screens --> render["film/render.mjs --final"]
  scenes["film/scenes/app.js and film/extras.js"] --> render
  render --> seg["One silent video per chapter"]
  scenes -->|"--cues"| cues["cues.json"]
  cues --> music["film/audio/quiet.py: mix.wav"]
  seg --> join["--assemble with mux.swift"]
  music --> join
  join --> film["receipts-film.mp4"]
  film --> lines["practice.swift: receipts-film-lines.mp4"]
  render -->|"--phone"| phone["receipts-film-phone.mp4"]
```

1. `capture.mjs` starts a live demo on port set 8, drives the app in headless Chrome and saves whole screens, long pages, single rows and cards, and a row of pictures for every text that is typed. It is run by hand and only when the app's screens have changed, followed by `touchup.py`.
2. `npm run film` runs `film/make.sh`, which does the rest in this order: cues, music, pictures, joining, the phones' version, the practice version. It takes about 20 minutes.
3. `render.mjs` serves `film/` to a headless Chrome on a random port. The page draws with three.js (a library for 3D graphics), encodes H.264 itself (`encode` in `engine/out.js`) and posts each finished chapter back.
4. The practice version has the presenter's lines (`say` in `scripts/demo/film-copy.json`) in a band below the picture.

One picture is the average of ten sub-pictures. Each has its own moment, lens position, light position and shift by part of a pixel. The average gives motion blur, depth of field, soft shadows and smooth edges.

### The show page

`npm run show` starts two servers (`film/show/server.mjs`). The stage page answers on this Mac only. The phones' server answers on the Wi-Fi, below a random path that is new at every start.

```mermaid
sequenceDiagram
  participant S as Stage page
  participant V as show/server.mjs
  participant P as Phone
  P->>V: opens the QR code's address
  P->>V: GET now, six times
  V-->>P: the Mac's clock
  S->>V: POST state: playing, second 0
  V-->>P: event: mode, second, time on the Mac
  P->>P: plays its own video at that second
  loop every second while it plays
    S->>V: POST state
    V-->>P: event
  end
```

The phone works out the difference between its clock and the Mac's from the quickest answer. It jumps if it is more than 0.4 s off. Between 0.07 and 0.4 s it plays 6 % faster or slower until it is within 0.02 s. The modes are `lobby`, `playing`, `paused` and `over`.

## How it is put together

### Folders

| Folder | Holds | Needed for |
|---|---|---|
| `scripts/demo/` | The live demo, the interactive film, the recorder, the photo tools | `npm run demo*` |
| `demo/gullick/` | The demo family: people, tasks, history, scenes, bot lines (JSON) and the list of photos | The live demo and `tests/demo*.test.mjs` |
| `film/render.mjs`, `film/engine/` | The renderer. [Its short manual](../../film/engine/README.md) | The film |
| `film/scenes/app.js` | The 23 chapters: camera, screens, taps, captions | The film |
| `film/extras.js` | The small animations beside the phone, one function per chapter | The film |
| `film/audio/quiet.py`, `caf.py`, `dsp.py` | The music and the sounds of buttons and keys | The film |
| `film/show/` | The server, the stage page and the phones' page | `npm run show` |
| `film/scenes-v1/`, the other files in `film/audio/` | The first version and earlier copies of `app.js` and `quiet.py` | Nothing now |

### Generated files, never committed

`.gitignore` covers all of these. In the two photo folders it leaves out every file except their README, whatever the format.

| Path | What it is |
|---|---|
| `demo/gullick/photos/`, `demo/gullick/live/` | Private photos and clips. Only the README files are in the repository |
| `demo/gullick/.build/` | The photos in the app's sizes |
| `demo/.site`, `demo/.site-<k>` | The demo's copy of the built app |
| `demo/.logs` | Logs, and `control.json` with the token for a reset |
| `demo/.ad` | Everything made for the films: captures, font, sounds, chapters, finished videos |
| `demo/.ad-src` | Voice recordings for the interactive film |

The captures and the films show the private photos, so they must stay out of the repository too.

### Main functions

| File | Function | Responsible for |
|---|---|---|
| `run.mjs` | `fullRun`, `resetMode` | Starting the demo, resetting a running one |
| `run.mjs` | `mondayMorning`, `shiftAppClock`, `demoRules` | The demo's clock |
| `run.mjs` | `servePhone`, `createDemoServer`, `controlRoutes` | The gateway, the app's files, the reset requests |
| `seed.mjs` | `planFamily`, `seedFamily` | Working out every document without side effects, then writing them |
| `ports.mjs` | `portSet`, `setPaths` | Ports and folders of a second copy |
| `room.mjs` | `createRoom`, `roomSetup` | The rules of the interactive film |
| `engine/core.js` | `FILM`, class `F`, `draw`, `prepare` | One picture; what a chapter can use |
| `engine/kit.js` | class `Kit` | Coins, icons, counters and paper beside the phone |
| `scenes/app.js` | `chapter`, `view`, `play`, `flat` | Turning a chapter's lists into a scene; the camera; the screens; the phones' version |
| `quiet.py` | `calm`, `interface`, `sparse` | The music in use (option 6); button and key sounds |

### Ports

| Port | Used by |
|---|---|
| 5055 to 5058, 5059, 5070 | Phones, stage, photo upload page |
| 8088, 9099 | Emulators: database, sign-in. They also use 4400, 4500 and 9150 |
| 5066 to 5068 | One database connection for each further phone |
| 5080 to 5082 | The demo's gateway for phones on the Wi-Fi |
| 5080, 5081 | `npm run show`: stage page, phones (`--port N` changes them) |

`--ports <k>` (1 to 9) moves the live demo to 20000 + 1000 × k and gives it its own folders. `demo:record` uses set 6. The tests, `cards.mjs` and `film/capture.mjs` use set 8, so only one of those can run at a time.

### State

The live demo's data is in the emulators and is gone when they stop. The stage server holds one room, made by `createRoom`. The show server keeps one object, `state`: `mode`, `t` (the film's second), `at` (the Mac's time then) and `run`. Nothing is stored after it ends.

## Rules and edge cases

- **Film time.** Everything in a chapter must follow from `t` alone, because `update()` runs about ten times per picture. `Math.random`, `Date` or a value kept from the last picture makes sub-pictures that don't match.
- **Two time scales.** Chapters from the first, slower cut keep their old times. `PACE` and `W()` in `app.js` convert them. Chapters marked `now: true`, everything under `more`, and `CAM_NEW` are in film time.
- **Typed text** is a row of captured pictures. A new text needs a new capture.
- **The people's order.** `PEOPLE` in `engine/kit.js` is the order in which `capture.mjs` numbers the pictures of the people. `engine/bars.js` has a second copy. Another order shows the wrong faces.
- **The demo's clock** starts on a Monday at 09:30. Only the demo's copy of the app gets a shifted clock, and only the emulator's copy of `firestore.rules` accepts posts dated up to 15 days back.
- **Who gets in.** The demo's gateway lets in only devices that opened one of its links, and refuses the audience everything that would change the story. The show's phone server offers only the film and what its page needs.
- **School and café Wi-Fi** often keeps devices apart. Then no phone can join. A phone hotspot works.

## Why it is this way

- The film is computed, because the recorder filmed a live browser: it dropped pictures and had no motion blur. This comes from the plan of the first version, which is no longer in the repository.
- It has no voice, because the presenter talks over it (`demo/SCRIPT.md`).
- Each phone on the stage has its own port so that each has its own sign-in. Each further phone has its own way to the database, because Chrome allows six connections per address within a page, and four phones blocked each other (`run.mjs`).
- The stage is on 5059 because Chrome refuses 5060 (`ports.mjs`).
- The Monday clock exists because the story happens on a Monday morning: this week's first posts are in and the vote is open.
- Phones change their speed rarely, because each change can make Safari stutter (`phone.html`). A silent black video keeps their screens on, because web pages on plain http can't ask an iPhone for that.
- The music consists of recorded loops that were made to be played together (`quiet.py`).

## Where it differs from what is intended

- **`npm run demo:record` overwrites the current film.** Without options it writes the older 4-minute film to `demo/.ad/receipts-film.mp4`, the file that `npm run show` plays. With `--lines` it replaces the practice version, and shows the presenter's lines at the new film's times over the old film. Use `--out` or `--room`.
- **The film can't be made from a fresh copy of the project.** See the list under [Changing it](#changing-it). No script makes or downloads the missing parts, and only the font is checked at the start.
- **A chapter that can't be built is saved as black pictures**, and a missing picture as a grey one. Both print a message, but `--final` still ends as a success and the film is joined.
- **`npm run show` and `npm run demo` use the same ports.** If the show is running, the demo starts without its gateway and has no QR code. The reverse was not tested.
- **`--assemble` doesn't notice every change.** It compares a chapter only with `scenes/app.js`, not with `extras.js` or `engine/`.
- **The film shows the app as it was when it was captured.** It doesn't change when the app does.
- **Files are never cleaned up.** `demo/.ad` and `demo/.logs` had grown to more than 3 GB together when this was written.

## Tests

| Command | Covers |
|---|---|
| `npm test` | Includes `tests/demo.test.mjs`: seeds the demo party and plays the live script against the app with the security rules on |
| `npm run test:demo` | Only that file |
| `npm run test:demo-show` | All of the live demo and the interactive film, on port set 8. `-- --only room,stage` runs parts, `-- --full` adds a complete run |

`npm test` and `npm run test:demo` use the default ports and empty the emulators, so don't run them while a demo is up.

Nothing in `film/` has tests: the renderer, the music, the show server and the phones' synchronisation are checked by looking. Useful for that: `node film/render.mjs --still 60,62 --sheet x.jpg` makes one sheet of pictures, and `--preview --from 60 --to 70` a small video.

## Changing it

**If you change the app**, `tests/demo.test.mjs` may fail, because it uses the app's real buttons and texts. `run.mjs` also depends on a few exact places: the address of the Firebase SDK in `app.js`, its first line `"use strict";`, and the three-day limit for posts in `firestore.rules`. It stops with a message that names the place.

**If you want to remove these tools**, delete `demo/`, `scripts/demo/`, `film/` and `tests/demo*.test.mjs`, and take `tests/demo.test.mjs` out of the `test` script and the `demo*`, `test:demo`, `test:demo-show`, `film` and `show` scripts out of `package.json`. `.claude/launch.json` has an entry for the show page.

**To make the film on another Mac** you need:

- `npm ci` in the main folder and in `film/`, which has its own `package.json`
- Google Chrome, Apple's command line tools (`swiftc`), and Python 3 with `numpy`, `scipy` and `Pillow`
- the demo's photos in `demo/gullick/photos/`, then `node film/capture.mjs` and `python3 film/touchup.py`
- the font Archivo Black as `demo/.ad/film3d/fonts/Archivo-Black.ttf`
- the short interface sounds that `quiet.py` reads from `demo/.ad/film3d/audio/ui/`; they come with the iOS simulator
- the sound packs of Logic or GarageBand that `quiet.py` names

**To change one chapter**, edit it and run `npm run film -- --only <id>`. That draws only this chapter and joins it with the others. The music, the phones' version and the practice version are made again as a whole. `node film/render.mjs --list` prints the names.

**To change the length or the order**, also check the presenter's lines in `film-copy.json`, the table in `demo/SCRIPT.md` and the times in `extras.js`. They are written by hand and don't move with the chapters.

**Before you commit**, check that no picture, video or sound from `demo/` or `film/` is in the change, apart from `scripts/demo/awake.mp4`.
