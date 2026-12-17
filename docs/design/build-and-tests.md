# Build and tests

The app is one file, `podium-or-penalty.html`. `build.mjs` turns it into the folder `site/`, which Firebase Hosting serves. The tests run the same file in Node against a local copy of the database. This page covers the build, the commands that publish, every test file, and the checks that run on GitHub.

The code is in `build.mjs`, `assets/`, `firebase.json`, `tests/`, `scripts/design-lint.mjs` and `.github/workflows/test.yml`. All commands are in the `scripts` block of `package.json`. Setting up a Firebase project is described in [SETUP.md](../SETUP.md).

## How it works

```mermaid
flowchart LR
  app["podium-or-penalty.html"] --> build["build.mjs"]
  config["firebase-config.json, or --emulator"] --> build
  assets["assets/"] --> build
  build --> site["site/"]
  app --> tests["npm test"]
  tests -->|"all pass"| deploy["npm run deploy"]
  site --> deploy
  deploy --> hosting["Firebase Hosting"]
  rules["firestore.rules"] --> deploy
  deploy --> firestore["Firestore rules"]
```

`npm run deploy` runs the tests, builds and publishes. It stops at the first step that fails. Opening the source file in a browser works without a build (see [architecture](../ARCHITECTURE.md)).

### What the build does

1. Reads the configuration: `firebase-config.json`, another file with `--config`, or made-up values for the emulators with `--emulator`.
2. Takes the title, description, font link, styles, markup and script out of the app file. If a part is missing, the build stops.
3. Puts the build id into the script.
4. Writes a page with the styles and the script as separate files, and a Content-Security-Policy in the page head.
5. Copies the icons, the manifest and the service worker, and adds a stricter policy to the privacy, not-found and offline pages.

| File in `site/` | Content |
|---|---|
| `index.html` | The page. It loads `app.css?v=<hash>` and `app.js?v=<hash>`, so a changed file has a new address |
| `app.js`, `app.css` | The script and the styles, unchanged apart from the build id |
| `firebase-config.js` | The configuration as `window.RCPT_FIREBASE` |
| `sw-register.js`, `sw.js` | Register the service worker; the service worker |
| `privacy.html` | The privacy page. Paragraphs between `ftue:on` or `ftue:off` markers are kept or removed, depending on whether `ftue.url` is set |
| `404.html` | Shown by Hosting for an unknown address |
| `offline.html` | Bundled into the [iPhone app](ios-app.md) |
| `manifest.webmanifest`, icons | For installing the site on a home screen |

**Options.** `--out <folder>` writes somewhere other than `site/`. With `--emulator`, the variable `RCPT_CACHE=1` turns the offline cache on and `RCPT_FTUE=<address>` names a local statistics server.

**Build id.** `<git commit>.<hash of the script>`, for example `d123b45.3aa4a43774`. A `+` after the commit means that the folder had uncommitted or untracked files. Every [usage report](usage-reports.md) carries the id. The configuration isn't part of it, so two builds of one script with different settings have the same id.

### Content-Security-Policy

The policy tells the browser what the page may load. It is written in `build.mjs` and stands in a `<meta>` tag.

| Rule | Allows |
|---|---|
| `script-src` | The site itself and four Google hosts for Firebase and reCAPTCHA. No inline scripts or event-handler attributes |
| `connect-src` | The site, Google's APIs, the statistics server if there is one, and local addresses in an emulator build |
| `style-src`, `font-src` | The site, inline styles, Google Fonts |
| `img-src`, `media-src` | The site and data held in the page (`data:`, `blob:`) |
| `frame-src` | Google sign-in and reCAPTCHA |
| `object-src`, `base-uri`, `form-action` | Nothing, or only the site |

`firebase.json` adds response headers: `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`, and `Cache-Control: no-cache` for the page and its files, so that a new version shows at the next opening.

### Service worker

A service worker is a script that the browser keeps for a site and that can answer its requests without a connection. `assets/sw.js` asks the network first for every file of the site and keeps a copy. Without a connection it answers from the copy. It ignores other addresses, so the Firebase SDK isn't kept. `sw-register.js` registers it, except in the iPhone app and in emulator builds.

### Commands

| Command | What it does |
|---|---|
| `npm run build` | Builds `site/` for the real project |
| `npm run dev` | Builds for the emulators and starts them: the site on port 5000, Firestore on 8088, Authentication on 9099 |
| `npm run deploy` | Tests, build, then `firebase deploy`: the site and the database rules |
| `npm run deploy:fast` | The same without the tests |
| `npm run deploy:ai` | Writes the prompt variants and publishes them. See [AI suggestions](ai-suggestions.md) |
| `npm test` | Thirteen test files and the design lint, one after the other |
| `npm run test:demo-show` | The tests of the live demo |
| `npm run coverage` | `npm test`, with a report of the lines that ran, in `coverage/` |
| `npm run lint:design` | The design lint alone |
| `npm run docs:screens` | Takes the single screens in the [UI specifications](../ui/README.md#screenshots) again, from the app on the emulators |

## The tests

Each test file is a Node program with its own small `check(name, function)`. It prints one line per check and ends with an error code if one failed. There is no test framework.

### The harness

`tests/harness.mjs` runs the app's real script without a browser.

- `createClient` makes one person on one device: a stand-in for `window`, `document` and `localStorage`, with the app's script running inside (Node's `vm` module). A test can create several and let them use one party at the same time.
- Firestore is the real client library, connected to the emulator. The real `firestore.rules` decide what is allowed.
- `signIn` puts the app in the signed-in state without Firebase Authentication. `useDatabase` runs it on a plain database, as on claude.ai.
- `client.click("react", { id })` does what a tap on that button does. `type`, `change` and `hide` stand for typing, choosing and leaving the app. `client.ev("...")` reads or runs anything in the script.
- `renderEverything` draws every screen. `markupProblems` finds markup that shouldn't be there.
- The call to `boot()` at the end of the script is removed. Usage reports are off unless a test turns them on.
- Everything in the file except the script is replaced by spaces. Line numbers stay correct, so coverage is reported for `podium-or-penalty.html` itself.

The stand-in has no layout. It ignores listeners on `window`, and searches in the page find only what a test has put there.

### The files in `npm test`

| File | Covers | Checks | Emulator |
|---|---|---|---|
| `logic` | Weeks, scores, ranks, streaks, task limits, votes, built-in suggestions, sharing, inviting, blocking, walkthrough, app lock, gestures, sounds, the post sheet, wording | 77 | no |
| `units` | Single functions with hostile or random input: AI answers, photo crop, fallback lists, the prompt builder | 15 | no |
| `artifact` | The app on claude.ai's plain database | 8 | no |
| `rules` | `firestore.rules`: who may read and write what | 100 | yes |
| `e2e` | Several people in one party: posting, simultaneous changes, the vote, seasons, leaving, deleting, invitations, the demo team | 45 | yes |
| `demo` | The seeded demo family, in the order of the presenter's script, on two clocks | 14 | yes |
| `pictures` | Small and full photos, and which reactions and comments are watched | 16 | yes |
| `diag` | Recording and sending usage reports | 22 | yes |
| `admin` | The admin tool | 21 | yes |
| `behavior` | The figures behind the dashboard | 10 | no |
| `safety` | Broken and hostile data: what is kept, and that every screen still draws | 6 | yes |
| `ftue` | First-visit statistics from the app to a stand-in PostHog | 35 | yes |
| `build` | The files, policy, build id and headers | 13 | no |

The names are short for `tests/<name>.test.mjs`. The number is how many checks are written in the file on 17 December 2026. A few run several times.

One file alone: `npm run test:logic`, `test:units`, `test:artifact`, `test:rules`, `test:e2e`, `test:demo`, `test:pictures`, `test:diag`, `test:admin`, `test:safety`, `test:ftue` or `test:build`. `behavior` has no command of its own: `node tests/behavior.test.mjs`.

### The files for the live demo

`npm run test:demo-show` runs these and `demo` on ports of their own. They aren't part of `npm test`. The demo itself is described in [class demo and film](class-demo-and-film.md).

| File | Covers | Checks |
|---|---|---|
| `demo-stage` | The stage server, its routes, the options and clock of `run.mjs` | 83 |
| `demo-phone` | The gateway that lets phones on the same Wi-Fi in, and what each may do | 49 |
| `demo-intake` | The photo upload page | 40 |
| `demo-live` | The program that answers as the family | 36 |
| `demo-bridge` | The show that plays by itself, in a headless Chrome | 32 |
| `demo-room` | Points and ranks of the audience's game | 30 |
| `demo-reset` | Resetting the demo between two runs | 23 |
| `demo-day1` | The scene in which a new account starts a party | 21 |
| `demo-full` | The whole demo twice, only with `-- --full` | 18 |
| `demo-fx` | Subtitles, keys and effects of the stage | 11 |

### Coverage

`npm run coverage` uses c8, which records the lines that run, with the settings in `.c8rc.json`. The last run on the owner's computer (7 December 2026) reached 87% of all lines and 85% of `podium-or-penalty.html`. Those figures are from before the demo programs were added. No minimum is enforced.

### Design lint

`scripts/design-lint.mjs` reads the styles and checks the rules of the [design system](../DESIGN.md): type sizes, radii, colours and shadows only through their variables, no gradients, no dashed borders, uppercase only for the party code. It prints the line of each violation and fails.

It also counts `style="` attributes in the script. The number may not rise above the one in `scripts/design-lint.budget.json`, which is 49. `--update-budget` writes a new, lower number. The "legacy" zone it mentions held old styles during the redesign and is empty now.

### On GitHub

`.github/workflows/test.yml` runs `npm ci` and `npm test` on every push to `main` and every pull request, with Node 22 and Java 21. It publishes nothing.

## Rules and edge cases

- **Java is needed** for the Firestore emulator, so also for `npm test` and `npm run deploy`. Use Node 22, as GitHub does. `c8` asks for 20.19 or newer, the Capacitor command line for 22.
- **One at a time.** The tests and `npm run dev` use the same port, 8088. Stop one before starting the other.
- **The tests never reach the real project.** They use the project id `demo-receipts`. The build test uses a made-up configuration.
- **The suites are chained with `&&`.** After a failure the later ones don't run.
- **Waiting has a limit.** `until()` in the harness gives up after eight seconds. On a busy computer a check can fail with "timed out waiting for" although nothing is wrong: on 17 December 2026 two checks of `e2e` did so in a full run and passed when the file ran alone. Run the file again by itself before looking for a fault.
- **An `ftue.url` that isn't `https`** stops the build, apart from `localhost`.

## Why it is this way

- **Separate script and style files,** so the page can forbid inline scripts. This came with the security audit in commit `a8e7bc1`.
- **The app stays one file in the repository,** because it still has to work on claude.ai (comment in `build.mjs`).
- **The build id** ties an error to the exact version it happened on (commit `b6d97ee`).
- **The network comes first in the service worker,** so a new version shows immediately (comment in `sw.js`).
- **Tests before every deploy and on every push** since commit `afe26e3`.
- **The real script and the real rules in the tests.** They came with the audit in commit `a8e7bc1`, which fixed changes lost when several people wrote at once, and stored data that broke a screen.

## Where it differs from what is intended

- **Opening the site offline works only in part.** For an address it has no copy of, such as an invite link, the service worker falls back to `/index.html`. The page is kept under the address it was opened with, usually `/`, so that fallback is normally missing. The Firebase SDK isn't kept either.
- **The service worker keeps error pages and old files.** It stores every answer, also a failed one, and old versions of `app.js` stay until the name in `CACHE` is changed.
- **The colours around the app are from before the redesign.** `theme-color` in `build.mjs`, the manifest and the privacy, not-found and offline pages don't use today's background colours.
- **Coverage now includes the demo.** `.c8rc.json` counts `scripts/**`, but most of `scripts/demo` is tested only by `test:demo-show`. The next figure will be lower without any test having changed.
- **The published site can be older than the repository.** Nothing publishes automatically. The build id shows the version.

Not tested at all: how a screen looks, real touch, loading the Firebase SDK, sign-in with Firebase Authentication, App Check, the service worker, the offline cache, and the iPhone app.

## Changing it

- **Keep the shape of the app file** that `build.mjs` expects. The list is in [architecture](../ARCHITECTURE.md), under "Changing it".
- **A new outside address** must be added to the policy in `build.mjs`. It works in the source file without that and fails only on the site.
- **A new file in `assets/`** isn't copied by itself. Add it to the list near the end of `build.mjs`, and to `firebase.json` if it must never be stale.
- **A new test file** has to be added to the `test` command in `package.json`.
- **A new browser function used in the script** may be missing in the stand-in. Add it to `createClient` or `makeElement` in `tests/harness.mjs`.
- **Moving a section so that a constant is read before it is defined** breaks the start. `npm run test:logic` shows it, because it loads the whole script.
- **After changing `sw.js`,** give `CACHE` a new name if the stored files must go.

Related: [architecture](../ARCHITECTURE.md), [data and security](data-and-security.md), [iPhone app](ios-app.md), [usage reports](usage-reports.md).
