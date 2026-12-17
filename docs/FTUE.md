# First-five-minutes statistics (FTUE)

What a new person does in their first five minutes with Receipts: which steps they reach, where they get stuck, and where
they stop. The numbers go to **PostHog** through a small server of our own.

```
the app  ──POST /v1/ftue──▶  ingest server (server/ftue)  ──Capture v1──▶  PostHog
                             checks every field against catalog.mjs
                             Node: also keeps its own log ─▶ npm run ftue:report
```

It is **off** until `firebase-config.json` names the server. It is separate from the usage and error reports in
[ADMIN.md](ADMIN.md): those start after sign-in and are tied to accounts; this starts before sign-in and isn't. How both are built is
in [usage reports](design/usage-reports.md).

## What counts
- **A new person** is a device that has never saved anything for the app before. Devices that used it earlier are skipped.
  Signing in to an account that already exists ends the visit there (`logged_in`, then `ftue_ended` with `returning`).
- **Five minutes** means five minutes with the app on screen. Time in another app doesn't count. A first visit not used up
  within a day is closed as `expired`.
- **Activated** means a first post saved in a real party. Posts in a demo team carry `demo: true` and are counted apart.

## The journey, and what is recorded
Arrive (direct or by invite link) → sign-in screen → create an account → start, join or try a demo → set up the party →
walkthrough → Home → look around → new post: photo or video, task, caption, Post → react and comment → invite friends →
settings → leave.

Every event also carries the screen it happened on, milliseconds since first open, milliseconds of on-screen time and a
sequence number. Each report carries the platform (web, home-screen app, iPhone app), system, browser, whether it is inside
another app's browser, light or dark, language, screen width band, how they arrived (direct or invite) and the build.

<!--catalog-->
| Event | Recorded when | Properties | At most |
|---|---|---|---|
| **Arriving** | | | |
| `app_opened` | the very first time the app is opened on a device | – | 1 |
| `app_reopened` | the page is loaded again inside the first five minutes | – | 10 |
| `app_ready` | the first real screen is drawn | `load_ms` | 10 |
| `auth_screen_viewed` | the sign-in screen shows | `invited` | 1 |
| `in_app_browser_warned` | the page is inside another app's browser and says so | – | 1 |
| `login_link_copied` | the link is copied to open in a real browser | – | 2 |
| `privacy_opened` | the privacy page link is tapped | – | 2 |
| **Account** | | | |
| `auth_mode_switched` | switching between Log in and Create account | `to`: signin / signup | 6 |
| `field_started` | the first keystroke in a field | `field` | 1 per `field` |
| `auth_submitted` | Log in, Create account or Google is pressed | `method`: password / google; `mode`: signin / signup | 10 |
| `auth_failed` | signing in or up fails | `method`: password / google; `code` | 10 |
| `password_reset_requested` | Forgot password is tapped | – | 3 |
| `signed_up` | a new account is made | `method`: password / google / other | 1 |
| `logged_in` | an existing account signs in (this ends the first-time window) | `method`: password / google / other | 1 |
| **Setup** | | | |
| `chooser_viewed` | the start-or-join screen shows | – | 1 |
| `path_chosen` | Start a party, Join with a code or Try a demo team is picked | `path`: create / join / demo | 2 per `path` |
| `setup_step_viewed` | a setup screen shows | `step`: basics / mode / theme / review / join | 1 per `step` |
| `setup_back` | going back during setup | – | 8 |
| `basics_submitted` | Continue is pressed on the party name screen | – | 3 |
| `avatar_changed` | the avatar or profile photo is changed | `how`: shuffle / color / photo_open / photo_set / remove | 2 per `how` |
| `form_blocked` | something stops them: a missing field, a wrong code, a task limit | `why` | 3 per `why` |
| `party_mode_picked` | own tasks or AI-made tasks is picked | `mode`: personal / themed | 3 |
| `ai_requested` | AI suggestions are asked for | `kind`: tasks / penalties / points | 3 per `kind` |
| `ai_result` | AI suggestions come back or fail | `kind`: tasks / penalties / points; `ok`; `ms`; `reason` | 5 |
| `ai_list_edited` | the suggested task list is changed | `how`: add / remove / regenerate | 3 per `how` |
| `ai_skipped` | AI task suggestions are skipped | – | 1 |
| `join_submitted` | Join the party is pressed | – | 6 |
| `party_created` | a party is made | `mode`: personal / themed; `tasks` | 2 |
| `party_joined` | a party is joined | `via`: invite / code | 2 |
| `invite_declined` | someone who came by invite link chooses not to join | – | 1 |
| `demo_started` | a demo team is being set up | – | 2 |
| `demo_ready` | the demo team is ready | `ms` | 2 |
| `demo_failed` | the demo team couldn't be set up | – | 2 |
| `party_entered` | they are inside a party, however they got there | `how`: created / joined / demo | 1 |
| **Tour** | | | |
| `tour_started` | the walkthrough starts | `kind` | 1 |
| `tour_step` | a walkthrough slide is reached | `i` | 1 per `i` |
| `tour_interacted` | the practice post in the walkthrough is tapped | – | 1 |
| `tour_ended` | the walkthrough is finished or skipped | `how`: done / skip; `i` | 1 |
| `tour_cta` | the walkthrough's post or invite button is used | `to`: post / invite | 1 |
| **Exploring** | | | |
| `home_viewed` | Home is seen for the first time | – | 1 |
| `screen_viewed` | any other screen or sheet is seen for the first time | `screen` | 1 per `screen` |
| `feed_scrolled` | Home is scrolled half way, or nearly to the end | `depth` | 1 per `depth` |
| `feed_sorted` | Latest or Top posts is switched | `to` | 2 |
| `feed_refreshed` | pull to refresh | – | 2 |
| `story_opened` | a person in the strip at the top of Home is tapped | – | 2 |
| `media_opened` | a photo or video is opened full screen | – | 3 |
| `profile_opened` | someone's profile is opened | – | 3 |
| `activity_opened` | notifications are opened | – | 1 |
| `summary_opened` | the weekly summary is opened | – | 1 |
| `party_switcher_opened` | the party switcher is opened | – | 2 |
| `penalty_action` | something is done in the penalty vote | `what`: open_vote / nominate / start_voting / ballot | 2 per `what` |
| **Inviting** | | | |
| `invite_opened` | the invite sheet is opened | – | 3 |
| `invite_recipient_added` | a phone number or email is added to the invite | – | 3 |
| `invite_sent` | an invite is sent, shared or copied | `via`: text / email / share / copy; `n` | 5 |
| `code_copied` | the party code is copied | – | 3 |
| `results_shared` | results or a nudge are shared | `what`; `ok` | 2 |
| **Posting** | | | |
| `composer_opened` | the new post sheet opens | `from` | 5 |
| `draft_restored` | an unfinished post comes back | – | 2 |
| `media_picker_opened` | Photo or Video is tapped | `kind`: photo / video | 2 per `kind` |
| `media_added` | a photo or video is ready | `kind`: photo / video; `ms` | 5 |
| `media_failed` | a photo or video can't be read | `kind`: photo / video | 5 |
| `media_cleared` | the chosen photo or video is removed | – | 3 |
| `task_picked` | a task is chosen, from the list or by making a new one | `how`: existing / new | 5 |
| `task_changed` | Change task is tapped | – | 3 |
| `task_filter_used` | a task category is tapped | – | 1 |
| `task_create_opened` | New task is tapped | – | 2 |
| `task_created` | their own task is made | – | 3 |
| `post_submitted` | Post is pressed | `media`: photo / video / none; `note` | 5 |
| `post_succeeded` | the post is saved (the moment that matters) | `media`: photo / video; `pts`; `note` | 5 |
| `post_failed` | the post can't be saved | – | 5 |
| `composer_abandoned` | the new post sheet is closed without posting | `stage`: empty / media / task / caption | 5 |
| **Social** | | | |
| `reaction_added` | they react to a post | – | 3 |
| `reaction_picker_opened` | the reaction picker is opened | – | 1 |
| `comments_opened` | comments are opened | – | 3 |
| `comment_sent` | they comment | – | 3 |
| `content_reported` | something is reported | – | 2 |
| **Settings** | | | |
| `setting_changed` | a setting is changed | `key`: theme / sounds / autoplay / ticker / lock / stats | 2 per `key` |
| `feedback_opened` | Send feedback is opened | – | 2 |
| `feedback_sent` | feedback is sent (not its text) | – | 2 |
| **Trouble** | | | |
| `error_seen` | something breaks (the kind and code only, never the message) | `src`; `code` | 3 per `src` |
| `offline` | the phone loses its connection | – | 3 |
| **Leaving** | | | |
| `app_hidden` | the app is put away or closed (the screen says where they were) | – | 15 |
| `app_returned` | they come back | `away_s` | 15 |
| `logged_out` | they log out | – | 1 |
| `account_deleted` | they delete their account | – | 1 |
| `ftue_ended` | the first-time window closes, with a summary | `reason`: time / expired / returning / logout / deleted; `furthest`; `steps`; `posted`; `active_s` | 1 |
<!--/catalog-->

The table is generated from `server/ftue/catalog.mjs` (`npm run ftue:report -- --catalog`). To add an event: add it there
and to `FTUE_EVENTS` in `podium-or-penalty.html`, trigger it, and paste the new table here. The tests fail if any of that
is missed.

`setting_changed` still allows the value `ticker`, but the app no longer has that setting, so it isn't sent.

## Funnels
| Funnel | Steps |
|---|---|
| Activation | `app_opened` → `auth_screen_viewed` → `auth_submitted` → `signed_up` → `party_entered` → `composer_opened` → `post_submitted` → `post_succeeded` |
| Arrived by invite link | (entry = invite) `app_opened` → `signed_up` → `party_joined` → `composer_opened` → `post_succeeded` |
| Started a party | `signed_up` → `party_created` → `invite_opened` → `invite_sent` |
| First post: the photo | `composer_opened` → `media_added` → `post_submitted` → `post_succeeded` |
| First post: the task | `composer_opened` → `task_picked` → `post_submitted` → `post_succeeded` |

The first post has two funnels because the photo and the task are chosen in either order: someone making their first task
names it before adding the photo. Don't join them into one ordered funnel. `composer_abandoned`, broken down by `stage`,
shows how far the people who gave up had got.

## Run it on this computer
```bash
npm run ftue:server
```
```bash
RCPT_FTUE=http://localhost:8790 node build.mjs --emulator --out /tmp/receipts-ftue-site
```
Serve that folder (with the Firebase emulators running), use the app, then:
```bash
npm run ftue:report
```
To watch events arrive in a browser, start it with the view page instead and open http://localhost:8790/:
```bash
npm run ftue:view
```
The page shows each event as it lands, the funnels, a table of every action on the list (how many new devices did each,
found-it-alone and invited side by side) and the friction. Activity inside a demo team isn't counted as the real thing. It is
off without `--view`, and even then answers only a browser on the same computer (not the network, not through a proxy). It
reads the server's own log, never PostHog, so there is no such page for the Cloudflare Worker. To label a screenshot of test
data, put `FTUE_VIEW_NOTE="Test runs, not real users"` in front of the command.

The server keeps events in `ftue-data/` (not committed), one JSON line each, and deletes them after 90 days. Add
`POSTHOG_API_KEY=phc_…` in front of `npm run ftue:server` to forward them too; anything collected before that is sent as
soon as the key is there.

## Put it online (your steps)
These need accounts of your own, so none of it has been done.

1. **PostHog.** Make a project and copy its **project token** (starts `phc_`). Note the region, US or EU.
2. **The server.** Either of:
   - **Cloudflare Worker** (has a free plan). In `server/ftue/wrangler.toml` set `FTUE_ORIGINS` to the site and
     `POSTHOG_HOST` to your region (`https://us.i.posthog.com` or `https://eu.i.posthog.com`), then:
     ```bash
     cd server/ftue && npx wrangler secret put POSTHOG_API_KEY
     ```
     ```bash
     cd server/ftue && npx wrangler deploy
     ```
     The Worker keeps nothing itself, so `ftue:report` has nothing to read; use PostHog.
   - **Any machine that runs Node 20 or newer**, behind HTTPS:
     `FTUE_ORIGINS=https://receipts-crew.web.app FTUE_TRUST_PROXY=1 POSTHOG_API_KEY=phc_… node server/ftue/node.mjs`
     (`FTUE_TRUST_PROXY` only if a proxy in front sets `x-forwarded-for`). Keep `ftue-data/` on a disk that survives restarts.
3. **The app.** Add to `firebase-config.json`, then deploy:
   ```json
   "ftue": { "url": "https://receipts-ftue.YOUR-NAME.workers.dev" }
   ```
   The build then lets the page talk to that address and adds the "First-visit statistics" section to the privacy page.
4. **Check that events arrive** in PostHog's Activity page after opening the site in a private window. This matters:
   PostHog answers "ok" even to a well-formed token that belongs to no project.
5. **Funnels in PostHog:** Product analytics → New insight → Funnel. Event names have the prefix `ftue_`
   (`ftue_app_opened`, `ftue_post_succeeded`, …). Add the steps from the table above, set the conversion window to 1 day,
   and break down by `entry`, `platform` or `os`. For friction, make a trend of `ftue_form_blocked` broken down by `why`,
   and of `ftue_auth_failed` by `code`. These are set up by hand; no script creates them.

## Privacy and limits
- The only identifier is a random number made on the device. No account id, name, email, party code, caption, comment,
  photo or typed text is sent: the server drops any event or property not in the catalog, and the tests check this.
- Events go to PostHog as anonymous (no person profile). PostHog sees the server's network address, not the person's. The
  server uses the sender's address only to limit floods and never writes it down. The Cloudflare or hosting provider sees it,
  as any web host does.
- Nothing is sent when the browser asks not to be tracked (Global Privacy Control or Do Not Track), or after Profile → More →
  Settings → **Share setup stats** is switched off.
- Anyone can post to the endpoint (it has to work before sign-in), so fake events are possible. Limits: 90 requests a minute
  per address, 400 events per device, 50,000 a day, 48 KB per request. They are held in memory, so a restart (or a new
  Worker instance) starts them over. Treat the numbers as product signals, not an audit log.
- The App Store's privacy answers need updating if the iPhone app ships with this on (see [APPSTORE.md](APPSTORE.md)):
  product interaction and diagnostics, not linked to identity.

## Where it lives
| File | What |
|---|---|
| `server/ftue/catalog.mjs` | the list of events, properties and funnels |
| `server/ftue/core.mjs` | the endpoint: checks, cleaning, limits (Node and Worker) |
| `server/ftue/posthog.mjs` | forwarding to PostHog's Capture v1 API, with retries |
| `server/ftue/node.mjs`, `worker.mjs` | the two ways to run it |
| `server/ftue/report.mjs` | the funnel report from the Node server's log |
| `server/ftue/dashboard.mjs` | the same, as a live page (`npm run ftue:view`) |
| `podium-or-penalty.html` | the "first-time experience" section and its hooks |
| `tests/ftue.test.mjs` | `npm run test:ftue` |

Tested against a stand-in PostHog and with the Worker run under Node. It has **not** been run against the real PostHog or
deployed to Cloudflare.
