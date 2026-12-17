# AI suggestions

Receipts can write three things for a group: a task list from a description of the group, a list of penalties from a description of how harsh they should be, and a point value for one task. Everything it writes is a suggestion that a person can edit before it is saved.

On the hosted site and in the iPhone app the suggestions come from Google's Gemini through **Firebase AI Logic**, a Firebase service that lets a web page call Gemini without a server of its own. On claude.ai the page asks Claude. If Gemini cannot be reached, the hosted site uses lists built into the page.

The code is in `podium-or-penalty.html`, from the section headed "AI task generation" to the vote section. The prompts for Gemini are in `prompts-src/`, and `scripts/build-prompts.mjs` prepares them for publishing. How to turn the service on for a new project is in [SETUP.md](../SETUP.md#ai-suggestions-task-lists-penalties-point-values).

## How it works

```mermaid
flowchart TD
    A["User asks for tasks, penalties or points"] --> B["aiJson"]
    B --> C{"Where is the page running?"}
    C -->|"claude.ai"| D["Claude, with the prompt built in the page"]
    C -->|"hosted site"| E{"ai is true in the config?"}
    E -->|"yes"| F["Template on model 1"]
    F -->|"busy, timeout or unreadable"| G["Template on model 2"]
    G -->|"busy, timeout or unreadable"| H["Template on model 3"]
    F -->|"request refused"| I["Built-in lists"]
    G -->|"request refused"| I
    H -->|"failed"| I
    E -->|"no"| I
    D --> J["Check and clean the reply"]
    F -->|"answer"| J
    G -->|"answer"| J
    H -->|"answer"| J
    I --> J
    J -->|"enough usable items"| K["Review screen, then save"]
    J -->|"too few"| L["Message: try a more specific description"]
```

### The three features

| Feature | Where in the app | Who can use it | Sent to the model |
|---|---|---|---|
| Task list | "Suggest tasks" when [starting a party](accounts-and-parties.md) with a suggested list, "Regenerate tasks" later in such a party | The party's creator | The description of the group, the number of tasks, and up to 40 names of existing tasks |
| Penalties | "Generate penalties" under Profile, More, "Party & tasks" | The party's creator | The description of how harsh they should be, and the number 10 |
| Points | "Suggest points" beside a new task | Any member | The task's name and the party's category names |

On a site with `ai: true` the two buttons in "Party & tasks" end in "with AI". Nothing is saved without a tap. The task list and the penalties open in an editable review list. "Suggest points" fills in the points field, and the category field if it is empty.

### A call on the hosted site

1. The button handler reads the text and calls `generateTasksWithAI()`, `generatePunishmentsWithAI()` or `suggestTaskPoints()`.
2. `aiJson()` chooses the source. `hostedAi()` calls the template, first on the main model and then on the two spares.
3. `callAiTemplate()` sends a POST request to `https://firebasevertexai.googleapis.com/v1beta/projects/<project>/templates/<id>:templateGenerateContent`. The body holds only the template's inputs. The headers carry the Firebase API key, the user's sign-in token and an App Check token. **App Check** is a Firebase service that shows that a request comes from the real site. Each attempt is stopped after 25 seconds.
4. `parseAiJson()` reads the reply as JSON, also when it is wrapped in a code block or surrounded by other text.
5. The `adapt` function in `AI_TPL` turns the reply into the shape the app uses.
6. A `sanitize...` function checks a list; `suggestTaskPoints()` checks points itself (see [Checking what comes back](#checking-what-comes-back)).

`hostedAi()` moves on to the next model after status 429 (too many requests), any status of 500 or higher, a timeout, a lost connection or a reply that is not JSON. Any other 4xx status stops it, because another model would not help with a wrong request or missing permission.

## How it is put together

### Templates

The prompts live on the server as **templates**. The site sends a template's name and a few inputs. A setting in the Firebase console makes AI Logic accept only templates, so nobody can use the site's key to send a prompt of their own ([SETUP.md](../SETUP.md)).

| Template | Inputs | Output | Output limit |
|---|---|---|---|
| `gen-tasks` | `theme`, `count`, optional `avoid` | `categories[]`, each with `category` and `tasks[]` of `name`, `points`, `freq_type`, `freq_amount` | 6,000 tokens |
| `gen-penalties` | `severity`, `count` | `penalties[]` with `text` | 2,000 tokens |
| `suggest-points` | `task`, optional `categories` | `points`, `category` | 300 tokens |

The instructions are in the system part of each template, and what the user typed is in the user part. All three ask for a low thinking level. The penalty prompt requires that every penalty is safe, legal and reasonable to do. It rules out danger, illegal acts, hate, sexual content, humiliation over a personal trait, sharing private photos or messages, and buying anything.

`npm run build:prompts` writes each file in `prompts-src/` three times into `prompts/`, with the placeholder `@@MODEL@@` replaced:

| Suffix | Model | Tried |
|---|---|---|
| none | `gemini-3.6-flash` | first |
| `-b` | `gemini-3.5-flash-lite` | second |
| `-c` | `gemini-3.1-flash-lite` | third |

`prompts/` is generated but committed. `npm run deploy:ai` builds and publishes it, using `firebase.ai.json`. `npm run deploy` does not publish templates.

### Functions and state

| Name | Responsibility |
|---|---|
| `aiJson(prompt, localFn, tpl)` | Returns `{ data, source }`. `source` is `"ai"` or `"basic"` (built-in). Throws only outside the hosted site |
| `AI_TPL` | For each feature: the template id, its inputs, and `adapt` |
| `hostedAi`, `callAiTemplate`, `aiHeaders`, `parseAiJson` | The request to Gemini |
| `getSample()` | The object with which the page asks Claude on claude.ai, or `null` |
| `buildTaskGenPrompt`, `buildPointSuggestPrompt`, `buildPunishmentGenPrompt` | The prompts for claude.ai. The hosted site does not use them |
| `localTaskData`, `localPointSuggestion`, `localPunishments` | The built-in suggestions |
| `sanitizeGeneratedTasks`, `sanitizeGeneratedFreq`, `sanitizeGeneratedPunishments` | Check the reply |
| `aiErrorCopy(reason, kind)` | The message for each way a request can fail |
| `S.aiGen`, `S.punGen` | The open review: `status` (`idle`, `loading`, `done`, `error`), the items, `error`, `source`. In memory only |
| `S.sampleAvailable` | `false` hides all AI buttons. It is always `true` on the hosted site |

Stored on the party document: `theme` (the description), `customTasks` (tasks from a generated list have `source: "ai"`; saving a regenerated list replaces those and keeps the others), `punishmentPool` and `themeGenCount`. In `firebase-config.json`, `ai: true` turns the service on and `appCheckSiteKey` is the reCAPTCHA Enterprise key for App Check.

Each result also adds an `ai` event to the usage reports: the kind, whether it worked, how long it took, and for lists the number of items and whether the built-in list answered. The text itself is not included. `npm run admin` sums them up, see [ADMIN.md](../ADMIN.md).

### Limits

| Constant or place | Value | Meaning |
|---|---|---|
| `MIN_AI_TASK_COUNT`, `MAX_AI_TASK_COUNT` | 5, 30 | How many tasks can be asked for. The default is 15 |
| `MIN_AI_PTS`, `MAX_AI_PTS` | 3, 40 | Points in a generated list. A single task can have 1 to 50 |
| `MAX_AI_CATS` | 8 | Categories in a list |
| `MIN_PUN_OK`, `MAX_PUN` | 5, 15 | The fewest and most usable penalties. Ten are asked for |
| `MAX_AI_GENERATIONS` | 5 | Saved task lists per party, counted in `themeGenCount`. The first list counts too. After that the Regenerate button is gone, but edits can still be saved |
| Text fields | 300 and 200 characters | Description of the group, and how harsh penalties should be |

### Checking what comes back

A reply is never used as it arrives.

- **Tasks:** names are trimmed to 60 characters and categories to 28. Empty names, repeats and tasks the party already has are dropped. Points are rounded and kept between 3 and 40, and a missing number becomes 10. Limits are kept between 1 and 5 a day or 1 and 7 a week, and an invalid limit is removed.
- **Penalties:** texts are trimmed to 160 characters. Empty ones, repeats and penalties already in the party's list are dropped.
- **Points:** rounded and kept between 1 and 50. A blank answer becomes 10.
- **Too few:** a task list needs at least half of the number asked for, and never fewer than three. Penalties need at least five. Otherwise the whole reply is rejected with the reason `empty`.

The meaning of the text is not checked. The app relies on the prompt, on the model's own filters and on the person who reviews the list.

### The built-in lists

These need no network. `localTaskData()` compares the words of the description with the keywords of 20 subjects in `GEN_DOMAINS`, such as sport, study, music or home. It uses the best match, and a second one if it scores at least 60 percent as well. It spreads the tasks over about one category per four tasks, adds from `GEN_EXTRA`, and fills up from `GEN_GENERIC`. The order is random, so another try gives a different list. Many sports have their own skills in `SPORT_SKILLS`.

`localPunishments()` looks for words such as "mild" or "harsh" and mixes ten from three lists. `localPointSuggestion()` looks for words that suggest a short, normal or long task, and uses a duration such as "30 minutes" if the name contains one.

When a built-in list is used for tasks or penalties, the review says "The AI couldn't be reached, so these are basic suggestions". A list from a model says "Written by AI".

### On claude.ai

The page can also run as an artifact on claude.ai, without Firebase. `getSample()` then returns an object whose `json()` function asks Claude. The app sends the full prompt, asks for the `default` model tier for task lists and the `quick` tier for the rest, and turns off caching. The differences from the hosted site are:

- There is no built-in fallback. If Claude does not answer, `aiErrorCopy()` explains why, and the app does not try again by itself.
- If claude.ai offers no AI, all AI buttons are hidden. The same is true when the file is opened on its own.
- Task limits can also be a cooldown in hours. The Gemini template only knows limits per day and per week.

## Costs and quotas

- The project uses the free tier of the Gemini Developer API, with no billing account. There is no charge, and the limits are per model.
- [SETUP.md](../SETUP.md) gives about five requests a minute for the first model. That number is not in the code and was not checked for this document.
- One tap makes one to three requests. In the worst case it waits 75 seconds (three times 25).
- The limits are shared by everyone who uses the site. The app has no limit per person.
- On the free tier Google may use what is sent to improve its products. The privacy page (`assets/privacy.html`) says so.

## Why it is this way

- **Templates on the server.** The site can only run these three prompts and cannot be used to send arbitrary text to Gemini (recorded in [SETUP.md](../SETUP.md)).
- **Three models.** The free tier limits requests per model, so a busy model hands over to the next one (comment above `AI_VARIANTS`).
- **A built-in fallback that says so.** Generating should always give something to work with, but the keyword lists are much weaker than the AI, so the review screens name them.
- **Whole-word keywords.** Matching parts of words used to give wrong subjects: "app" matched "apartment" and "act" matched "practicing". A study group once got sports tasks (commit `7894cc6`).
- **No Cloud Function.** An earlier version had an optional, untested Cloud Function for AI replies (commit `8329edb`). It was removed when AI Logic was added (commit `7894cc6`).
- **Blank points become 10.** A blank answer used to turn into 1 point (commit `49ad357`).
- **Buttons are hidden when there is no AI,** so that nobody taps a button that can only fail (comment in `boot()`).

## Where it differs from what is intended

- **Regenerating loses the description.** "Regenerate" should write a new list for the group's saved description, `S.party.theme`. It reads `S.onbDraft.theme`, which is only filled while a party is being created. After a reload the description that is sent is empty. After creating another party it can be the wrong one.
- **The fallback often fails when regenerating.** The built-in lists are small, and tasks the party already has are removed. In a check with six descriptions and 15 tasks, a second list was rejected in 46 to 100 percent of tries. Penalties are worse: the built-in lists hold 11 to 14 for one description, so once ten are in the party's list, a second request with the same description always fails. The user is then told to try a more specific description, which does not help.
- **An AI reply with too few usable items also ends in that message.** The built-in list is not tried in that case.
- **The limit of five does not limit requests.** It counts saves from the "Regenerate task list" sheet, including saves with only hand edits. Generating without saving is unlimited, and so are penalties and points.
- **Some ordinary words match the wrong subject.** "go" is a keyword for board games, so "friends who go to the gym" also gets chess tasks.
- **Four keywords never match.** `web dev*`, `3d print*`, `build session*` and `board game*` contain a space and a `*`. `kwHit()` treats a key with a space as a fixed phrase, so it looks for the star itself.
- **"The AI couldn't be reached" also appears when no AI is set up,** for example in the local development build. "Suggest points" never says that the built-in guess answered.
- **Edits in the review lists can be lost.** The rows are drawn again from memory when the number of tasks is changed, when a new list is requested, or when the party updates behind the sheet. Text that was typed but not saved is gone.
- **A few built-in penalties break the rules given to the AI.** "Post an old embarrassing photo in the group chat" is one.

The regenerate, limit and lost-edit problems were found by reading the code and were not reproduced in a running app.

## Tests

| File | Covers | Run |
|---|---|---|
| `tests/logic.test.mjs` | The built-in task lists for seven kinds of group and for odd input, cleaning of tasks, a message for every error | `npm run test:logic` |
| `tests/units.test.mjs` | Replies from a stand-in model for all three features, built-in points and penalties, `build-prompts.mjs`, and that `prompts/` matches `prompts-src/` | `npm run test:units` |

Nothing tests `hostedAi()`, `callAiTemplate()`, `parseAiJson()`, `AI_TPL` or the calls to Claude: the tests replace `aiJson()`. Whether the published templates and model names work can only be seen on the live site.

## Changing it

- **Wording:** edit `prompts-src/*.prompt`, never `prompts/`. Run `npm run build:prompts`, commit both folders, then `npm run deploy:ai`. Make the same change in the matching `build...Prompt()` function, or claude.ai and the hosted site will drift apart.
- **Models:** change `VARIANTS` in `scripts/build-prompts.mjs`. The suffixes must match `AI_VARIANTS` in the page. Update the table in [SETUP.md](../SETUP.md) too.
- **New input or output field:** change the template, `AI_TPL` and the `sanitize...` function together. Publish the templates before the site, because old pages keep calling the old names.
- **More data sent to Gemini:** update `assets/privacy.html` first. It lists exactly what is sent.
- **New address:** the Content-Security-Policy in `build.mjs` allows `https://*.googleapis.com`. Any other host has to be added there.
- **New keywords:** check them against ordinary sentences. A key without `*` matches the whole word and its plural, and a key with a space matches a phrase. The two can't be combined.
