# Receipts

Receipts is a weekly points game for families and groups of friends. A group is called a **party**. Members post a photo or short
video as proof that they finished a task, and each post earns points. A leaderboard shows who is ahead this week. The scores reset
every Monday, and whoever finishes last does a penalty that the group votes on.

It runs as a website that can be added to a phone's home screen, and there is an iPhone version that wraps the same site.
The live site is <https://receipts-crew.web.app>. It can be older than the code here.

![Four screens: picking a task, adding a photo, the home screen after posting, and the standings](docs/ui/images/screens-b2.jpg)

## Get started

You need **Node 20 or newer** (the automatic tests use 22), and **Java 21 or newer** for the local database. You don't need a
Firebase account to run or test the app on your own computer.

```bash
npm ci
npm test
npm run dev
```

`npm run dev` builds the app and starts a local copy of its sign-in, database and website. Open the address it prints for Hosting and
create an account with any made-up e-mail address: nothing leaves your computer. After a change, run `node build.mjs --emulator` and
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

| Read this | To find out |
| --- | --- |
| [docs/SETUP.md](docs/SETUP.md) | how the app is put online, its settings and what it costs |
| [docs/DESIGN.md](docs/DESIGN.md) | the design system: colors, type, spacing and components |
| [docs/FTUE.md](docs/FTUE.md) | what is measured in a new person's first five minutes |
| [docs/ADMIN.md](docs/ADMIN.md) | the owner's usage and error reports |
| [docs/NATIVE.md](docs/NATIVE.md) | how to build and run the iPhone version |
| [docs/APPSTORE.md](docs/APPSTORE.md) | the steps for publishing it on the App Store |
| [docs/UI-REWORK-PLAN.md](docs/UI-REWORK-PLAN.md) | the plan and reasons behind the November redesign |
| [demo/README.md](demo/README.md) | how the class demo works |

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm test` | all main tests: logic, database rules, several people at once, hostile data, build and design |
| `npm run test:logic` | only the fast checks that need no database |
| `npm run dev` | a local copy of everything |
| `npm run lint:design` | checks that the style stays inside the design system |
| `npm run coverage` | the tests with a coverage report in `coverage/` |
| `npm run admin -- report` | the owner's usage report (needs access to the Firebase project) |
| `npm run deploy` | tests, builds and publishes the site and the database rules |
