# Documentation

This is the index of everything written about Receipts. The [README](../README.md) says what the product is and how to run it.

There are four layers:

1. **The README**: what it is and how to get started.
2. **Comments in the code**: what a function is for, and why it does something unexpected. They are next to the code they explain.
3. **UI and UX specifications** in [ui/](ui/README.md): what the screens look like and how they respond.
4. **Design documents** in [design/](design/) for what exists, and in [planned/](planned/) for what doesn't exist yet.

The code decides. If a document and the code disagree, the document is wrong: correct it in the same change.

## Where to start

| You want to | Read |
| --- | --- |
| understand the whole system | [Architecture](ARCHITECTURE.md) |
| change something on a screen | [Screens](ui/screens.md), then [Rendering and input](design/rendering-and-input.md) |
| change what is stored | [Data and security](design/data-and-security.md) |
| change how points or ranks work | [Scoring and standings](design/scoring-and-standings.md) |
| fix a known problem | [Backlog](BACKLOG.md) |
| put a copy online | [Setup](SETUP.md) |

## How it works now

| Document | Subject |
| --- | --- |
| [Architecture](ARCHITECTURE.md) | the parts, the start of the app, how a change travels, a map of the code |
| [Data and security](design/data-and-security.md) | every stored document, its limits, and who may read and write it |
| [Accounts and parties](design/accounts-and-parties.md) | sign-in, starting and joining a party, invites, several parties, app lock, tutorial |
| [Posts and media](design/posts-and-media.md) | the post sheet, photos and video, the feed, reactions, comments, voiding, reporting |
| [Scoring and standings](design/scoring-and-standings.md) | points, the week, ranks and ties, streaks, badges, challenges, seasons |
| [Penalties](design/penalties.md) | nominations, the secret vote, ties, the result and its proof |
| [AI suggestions](design/ai-suggestions.md) | suggested tasks, penalties and points, and what happens without AI |
| [Rendering and input](design/rendering-and-input.md) | drawing the screen, taps, gestures, keyboard, sounds and vibration |
| [Demo team](design/demo-team.md) | the sample party inside the app |
| [Usage reports](design/usage-reports.md) | usage and error reports, and first-visit statistics |
| [iPhone app](design/ios-app.md) | the shell around the website and its native features |
| [Build and tests](design/build-and-tests.md) | the build, security policy, deploy, every test file |
| [Class demo and film](design/class-demo-and-film.md) | the tools for presenting the app; not part of the product |

## What it looks like

| Document | Subject |
| --- | --- |
| [UI overview](ui/README.md) | principles, layout and the navigation map |
| [Screens](ui/screens.md) | every screen and sheet, with its states, labels and controls |
| [Interactions](ui/interactions.md) | buttons, forms, sheets, gestures, motion, sound, accessibility |
| [Design system](DESIGN.md) | colors, type, spacing, components; checked by `npm run lint:design` |

## Not built yet

Each of these is a proposal, listed in the order of [the backlog](BACKLOG.md), which also has the known problems.

| Document | Subject |
| --- | --- |
| [Closing the week](planned/weekly-close.md) | final standings and last place fixed at one moment for everyone |
| [Member management](planned/member-management.md) | remove a member, change the code, hand over a party |
| [Phone notifications](planned/push-notifications.md) | comments, votes and the end of the week, when the app is closed |
| [Pick now, photo later](planned/pick-now-photo-later.md) | choose a task today and add the proof when it is done |
| [QR code invites](planned/qr-code-invites.md) | join a party by scanning |
| [Join with a name](planned/join-with-a-name.md) | an invited person joins first and makes an account later |
| [Group vote on a post](planned/group-vote-on-a-post.md) | members question a post and vote on it |
| [Scores checked by the server](planned/server-checked-scores.md) | points and limits that can't be changed from a phone |

The iPhone release has its own guide: [App Store](APPSTORE.md).

## Guides

| Guide | Task |
| --- | --- |
| [Setup](SETUP.md) | put the app online, settings, cost, security |
| [Admin](ADMIN.md) | read the usage and error reports |
| [First-time statistics](FTUE.md) | measure a new person's first five minutes |
| [iPhone app, step by step](NATIVE.md) | build it and run it on a phone |
| [App Store](APPSTORE.md) | publish it |

## History

[The redesign plan](UI-REWORK-PLAN.md) from November explains why the interface looks the way it does. It describes a plan, so the
specifications above win where they differ.

## Writing here

- Name functions, files and headings. Don't give line numbers: they change with every edit.
- Say how it works now. If it should work differently, say so under "Where it differs from what is intended" and add it to the backlog.
- When a planned feature is built, move its document from `planned/` to `design/` and correct it.
