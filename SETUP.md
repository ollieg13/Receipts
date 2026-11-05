# Putting Receipts online for anyone

**Live now:** <https://receipts-crew.web.app> — Firebase project `receipts-crew-88047`, Hosting site `receipts-crew`.

The app is one file (`podium-or-penalty.html`). `node build.mjs` turns it into a deployable site in `site/`: a proper page,
the style and the script as separate files (so the page can forbid inline scripts), and the privacy and not-found pages.
It runs on **Firebase** (Google's free-to-start backend): sign-in, a live database, and hosting.

## Using it
- Send people the link. They sign in with Google or email, then **Start a party** or **Join a party**.
- **Invite friends:** Profile → More → Party & tasks → **Invite** (also a banner on Home while the party is small). It opens
  the phone's share sheet with a link like `https://receipts-crew.web.app/?join=ABCDE`. Tapping it signs them in and
  opens "You're invited to your party" with the code filled in. They can also type the 5-letter code on the Join screen.
- **On a phone:** Home offers "Add Receipts to your home screen". Android/Chrome shows an install prompt; on iPhone,
  open the link in Safari → Share → **Add to Home Screen**. It then opens full-screen like an app.
- To show it off: open your party → Profile → More → Settings → **Fill with demo activity** (party creator only).

## Updating later
Edit `podium-or-penalty.html`, then:
```bash
npm run deploy      # builds the site, publishes the security rules + the website
npm run deploy:ai   # only if you changed the prompt templates in prompts-src/
```
People get the new version the next time they open it.

## How it was set up (to redo it on another project)
You need a Google account (use a personal one — school accounts often can't create cloud projects, and the project
would go away with the account) and Node. Everything runs from this folder.

1. **Sign in:** `npx firebase login`
2. **Create the project, accept the terms (once per Google account).** The command line can create the Google Cloud
   project, but adding Firebase to it needs you to accept Firebase's terms in the browser:
   open <https://console.firebase.google.com> → **Create a project** → name it. (If `npx firebase projects:create`
   stops with "Failed to add Firebase … 403", this is why — and it leaves an empty Google Cloud project behind that
   you can delete at <https://console.cloud.google.com/cloud-resource-manager>.)
3. **Point the folder at it:** put the project id in `.firebaserc` (`{"projects": {"default": "<project-id>"}}`).
4. **Register the web app and save its config:**
   ```bash
   npx firebase apps:create web "Receipts" --project <project-id>
   npx firebase apps:sdkconfig WEB <app-id> --project <project-id> --json
   ```
   Copy `apiKey`, `projectId`, `storageBucket`, `messagingSenderId`, `appId` into **`firebase-config.json`**
   (see `firebase-config.example.json`), and set `authDomain` to your hosting domain, e.g. `receipts-crew.web.app`
   (this keeps Google sign-in working on iPhones). These values are meant to be public; the security rules protect data.
5. **Database + rules:** `npx firebase deploy --only firestore --project <project-id>` — turns on Firestore, creates the
   database in the US (`nam5`) and publishes `firestore.rules`.
6. **Sign-in methods:** create **`firebase.auth.json`** (git-ignored, it holds your email) and deploy it:
   ```json
   { "auth": { "providers": {
       "emailPassword": true,
       "googleSignIn": { "oAuthBrandDisplayName": "Receipts", "supportEmail": "you@gmail.com",
         "authorizedRedirectUris": ["https://<site>.web.app/__/auth/handler"] } } } }
   ```
   ```bash
   npx firebase deploy --only auth --config firebase.auth.json --project <project-id>
   ```
7. **A nicer web address (optional):** the project's own address is `<project-id>.web.app`. For a shorter one,
   `npx firebase hosting:sites:create <site>` and add `"site": "<site>"` to the `hosting` block of `firebase.json`.
8. **Publish:** `npm run deploy`. It prints the Hosting URL.

## Testing locally (no cloud, no account)
```bash
npm test             # everything below, in one go (needs Java for the Firestore emulator)
npm run test:logic   # scores, ranks, weeks, streaks, limits, votes, the built-in suggestions
npm run test:rules   # the security rules, one allowed and one refused case per rule
npm run test:e2e     # several people using the real app code at once, through the real rules
npm run test:safety  # hostile or broken data in the database: every screen still draws, nothing becomes markup
npm run test:artifact# the same app on claude.ai's plain document database
npm run test:build   # what `node build.mjs` produces: no inline scripts, strict policy, files that run
npm run dev          # full local copy at http://127.0.0.1:5000 (sign-in + database emulated)
```
After `npm run dev`, rebuild with `node build.mjs --emulator` and reload with `/?v=2` (browsers cache the page).
(`npm run deploy` always rebuilds for the real project first.)

## What it costs
Firebase's free plan (Spark) includes 1 GB of data, 50,000 database reads and 20,000 writes per day, and free
hosting. The AI suggestions use Gemini's free tier, which has per-minute limits but no charge.
Every time someone opens a party the app loads that party's posts, so a busy group opening the app many times a day can use up
the daily reads. If you hit that, switching the project to the pay-as-you-go plan
(Blaze) costs cents at friend-group scale. Photos and clips are stored inside the database, so they count toward
the 1 GB.

## AI suggestions (task lists, penalties, point values)
The hosted site writes these with Google's Gemini through **Firebase AI Logic**, on the free Gemini Developer API
tier (no billing account). The prompts live on the server as templates, so the site can only run those three
prompts. It can't be used to send arbitrary text to Gemini.

- `prompts-src/` holds the three templates: `gen-tasks`, `gen-penalties` and `suggest-points`. `npm run build:prompts`
  writes each one three times into `prompts/`, once per model (`gemini-3.6-flash`, then `gemini-3.5-flash-lite`, then
  `gemini-3.1-flash-lite`). The free tier limits requests per model (about 5 a minute on the first one), so the site
  tries them in that order.
- If none of them answer, the site falls back to a basic keyword-based list built into the page, and the screen says
  so ("The AI couldn't be reached, so these are basic suggestions"). Lists the AI wrote say "Written by AI".
- To change the wording of the suggestions, edit `prompts-src/*.prompt` and run `npm run deploy:ai`.

To turn it on for a new project:
1. In the console, open **Build → AI Logic → Get started**, choose the **Gemini Developer API**, and enable it.
2. `npm run deploy:ai` publishes the templates (the script sets the experimental flag `FIREBASE_CLI_EXPERIMENTS=ailogic`
   that the command needs).
3. Set `"ai": true` in `firebase-config.json`, then `npm run deploy`.
4. In AI Logic → Settings, turn on the option that only allows server prompt templates.
5. **App Check** (required for AI Logic from November 2, 2026): create a reCAPTCHA Enterprise key for your site's domain
   in Google Cloud, register the web app under **App Check → Apps** with that key, put the key in `firebase-config.json`
   as `appCheckSiteKey`, and redeploy. Once the App Check metrics show the app's requests as verified, switch on
   enforcement for **Firebase AI Logic**.

The task descriptions people type are sent to Google's Gemini; `assets/privacy.html` says so.

## Security settings
What the code itself enforces (and `npm test` checks):

- **Database rules** (`firestore.rules`): only members read a party; a member can only write as themselves (their own profile,
  posts, reactions, ballots and nominations); the shared task and penalty lists are open to every member; everything else about
  a party (its name, deleting it, voiding posts, seasons) is the creator's. Every document has a fixed shape and size limit, so
  nothing but what the app itself writes can be stored. Only a demo party's creator can backdate things.
- **The page** is served with a Content-Security-Policy that allows scripts only from this site and the Google hosts Firebase
  needs, plus `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and `Permissions-Policy` headers (`firebase.json`).
  Everything read back from the database is also checked before a screen uses it.
- **The AI service** only runs the server-side prompt templates, and requires App Check.
- **Usage and error reports** go to a write-only `telemetry` collection: the app can add a report about the signed-in person (one a
  minute, size-limited, expiring) and nothing in the app can read, change or delete one. Only the project owner reads them, with
  `npm run admin` (see `ADMIN.md`). Reports expire after 90 days; the admin tool deletes expired ones each time it runs (Firestore's
  own automatic deletion needs the paid plan: `npm run admin -- setup` turns it on if the project has it).

Settings on the Firebase project itself (one-time; the first two are not part of a deploy). **Both are already on for the live
project** (turned on November 2, 2026); do them again on any new project:

- **Password length.** The sign-up form asks for 8+ characters. To require it on the server too: Firebase console →
  Authentication → Settings → Password policy → set the minimum length to 8 and enforce it. (Leave "force upgrade on sign-in" off,
  so people with an older, shorter password can still log in.)
- **Delete protection** so the database can't be removed by accident:
  `npx firebase firestore:databases:update "(default)" --delete-protection ENABLED --project <project-id>`
- **App Check for the database and sign-in.** It's enforced for the AI service. To also enforce it for Firestore and
  Authentication: in the console open App Check, watch the "verified requests" numbers for a few days of normal use, then switch
  enforcement on. That stops scripts that aren't a real browser from using up the free daily limits.
- Already on: email addresses are protected against guessing, and the web API key in `firebase-config.js` (which is meant to be
  public) is restricted by API, so it can't be used to call Gemini directly.

## Known limits / next steps before a big public launch
- **Moderation:** only a party's creator can void a post. There's no report or ban button: anyone who knows
  a party's code can rejoin it, so a member who has to be kept out means moving everyone to a new party.
- **Leaving a party** only hides it from your list. You stay a member (your posts stay too) and can rejoin with the code.
  Deleting your account removes your posts from every party you're in or have left.
- **Weeks** begin on Monday in each person's own time zone (a post counts for the week it was made in on the poster's clock).
- **Privacy/legal:** a plain-language privacy and house-rules page ships at `/privacy.html` (`assets/privacy.html`). Read it and make it yours — it isn't legal advice, and it has no contact address yet. Take extra care if friends under 18 will use it.
- **Party codes** are 5 characters — fine for friend groups; a longer code or join-approval step is safer if codes get shared widely.
- **AI limits:** Gemini's free tier allows only a few requests per minute. A busy group may see the basic fallback list now and then.
- **Scale:** the app downloads a whole party's posts when opened. Fine for hundreds of posts; thousands will need paging.
- **No email verification.** Anyone can sign up with any email address. The live project requires 8+ characters for new passwords (the password policy above); a new project accepts 6+ until you switch that on.
