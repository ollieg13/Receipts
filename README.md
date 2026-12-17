# Receipts

Receipts is a weekly points game for families and groups of friends. A group is called a **party**. Members post a photo or short
video as proof that they finished a task, and each post earns points. A leaderboard shows who is ahead this week. The scores reset
every Monday, and whoever finishes last does a penalty that the group votes on.

It runs as a website that can be added to a phone's home screen, and there is an iPhone version that wraps the same site.
The live site is <https://receipts-crew.web.app>. It can be older than the code here.

<p>
  <img src="docs/ui/images/app/home.jpg" width="200" alt="Home: this week's rank and points, the people in the party and the feed">
  <img src="docs/ui/images/app/standings.jpg" width="200" alt="Standings: everyone ranked by this week's points">
  <img src="docs/ui/images/app/penalty.jpg" width="200" alt="Penalty: the vote on what the person in last place has to do">
  <img src="docs/ui/images/app/home-dark.jpg" width="200" alt="Home in the dark theme">
</p>

The pictures show the sample party that is built into the app ("Try a demo team").

## Get started

You need **Node 22 or newer**, and **Java 21 or newer** for the local database. You don't need a
Firebase account to run or test the app on your own computer.

```bash
npm ci
npm test
npm run dev
```

`npm run dev` builds the app and starts a local copy of its sign-in, database and website. Open the address it prints for Hosting and
create an account with any made-up e-mail address: accounts and posts stay on your computer. You need a connection, because the
Firebase library and the font are loaded from Google. After a change, run `node build.mjs --emulator` and
reload the page with a new ending such as `/?v=2`, because browsers keep the old page.

To put a copy online under your own Firebase project, follow [docs/SETUP.md](docs/SETUP.md).

## How it is put together

The whole app is one file, [`podium-or-penalty.html`](podium-or-penalty.html): the style, the page and the script. (The name is from
an early version.) [`build.mjs`](build.mjs) splits it into the files that go online. There is no server of our own: the app talks
directly to Firebase for sign-in, the database and AI suggestions, and [`firestore.rules`](firestore.rules) decide who may read and
write what.

| Folder or file | What it holds |
| --- | --- |
| `podium-or-penalty.html` | the app |
| `firestore.rules` | who may read and write each part of the database |
| `build.mjs`, `assets/` | the build, icons, offline page and privacy page |
| `tests/` | the automatic tests; `npm test` runs the main suite |
| `prompts-src/`, `prompts/` | the instructions for AI suggestions, and the copies made from them |
| `server/ftue/` | an optional small server for first-visit statistics |
| `scripts/` | the owner's reports, the design check and the prompt builder |
| `ios/`, `capacitor.config.json` | the iPhone version |
| `docs/` | the documentation |
| `demo/`, `scripts/demo/`, `film/` | tools for presenting the app; the product doesn't need them |

## Documentation

[docs/README.md](docs/README.md) is the full index. New here? Read this page, then [the architecture](docs/ARCHITECTURE.md), then the
document for the part you want to change.

**How each part works** (design documents)

| Part of the app | Document |
| --- | --- |
| The whole system, start to finish | [Architecture](docs/ARCHITECTURE.md) |
| What is stored, and who may read and write it | [Data and security](docs/design/data-and-security.md) |
| Sign-in, starting and joining a party, invites, app lock | [Accounts and parties](docs/design/accounts-and-parties.md) |
| Posts, photos and video, reactions, comments, reporting | [Posts and media](docs/design/posts-and-media.md) |
| Points, weeks, ranks, streaks, badges, challenges, seasons | [Scoring and standings](docs/design/scoring-and-standings.md) |
| The penalty vote | [Penalties](docs/design/penalties.md) |
| Suggested tasks, penalties and points | [AI suggestions](docs/design/ai-suggestions.md) |
| Drawing the screen, taps, gestures, sounds | [Rendering and input](docs/design/rendering-and-input.md) |
| The "Try a demo team" party | [Demo team](docs/design/demo-team.md) |
| Usage reports, error reports, first-visit statistics | [Usage reports](docs/design/usage-reports.md) |
| The iPhone version | [iPhone app](docs/design/ios-app.md) |
| Build, deploy, tests, checks | [Build and tests](docs/design/build-and-tests.md) |
| Tools for presenting the app | [Class demo and film](docs/design/class-demo-and-film.md) |

**What it looks like and how it responds** (UI and UX specifications)

| Subject | Document |
| --- | --- |
| Principles, layout, navigation map | [UI overview](docs/ui/README.md) |
| Every screen and sheet, with its states and controls | [Screens](docs/ui/screens.md) |
| Buttons, forms, gestures, motion, sound, accessibility | [Interactions](docs/ui/interactions.md) |
| Colors, type, spacing, components | [Design system](docs/DESIGN.md) |

**What isn't built yet**

| Subject | Document |
| --- | --- |
| Known problems and planned features, in order | [Backlog](docs/BACKLOG.md) |
| Design documents for features that aren't built | [docs/planned/](docs/README.md#not-built-yet) |

**How to do things** (guides)

| Task | Guide |
| --- | --- |
| Put the app online, change its settings, see what it costs | [Setup](docs/SETUP.md) |
| Read the usage and error reports | [Admin](docs/ADMIN.md) |
| Measure a new person's first five minutes | [First-time statistics](docs/FTUE.md) |
| Build and run the iPhone version | [iPhone app, step by step](docs/NATIVE.md) |
| Publish it on the App Store | [App Store guide](docs/APPSTORE.md) |

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm test` | all main tests: logic, database rules, several people at once, hostile data, build and design |
| `npm run test:logic` | only the fast checks that need no database |
| `npm run dev` | a local copy of everything |
| `npm run lint:design` | checks that the style stays inside the design system |
| `npm run docs:screens` | takes the phone pictures in the UI specification again |
| `npm run coverage` | the tests with a coverage report in `coverage/` |
| `npm run admin -- report` | the owner's usage report (needs access to the Firebase project) |
| `npm run deploy` | tests, builds and publishes the site and the database rules |
