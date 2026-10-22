# Putting Receipts online for anyone

**Live now:** <https://receipts-crew.web.app> — Firebase project `receipts-crew-88047`, Hosting site `receipts-crew`.

The app is one file (`podium-or-penalty.html`). `node build.mjs` turns it into a deployable site in `site/`.
It runs on **Firebase** (Google's free-to-start backend): sign-in, a live database, and hosting.

## Using it
- Send people the link. They sign in with Google or email, then **Start a party** or **Join a party**.
- **Invite friends:** Me → More → Party & tasks → **Invite** (also a banner on Home while the party is small). It opens
  the phone's share sheet with a link like `https://receipts-crew.web.app/?join=ABCDE`. Tapping it signs them in and
  opens "You're invited to your party" with the code filled in. They can also type the 5-letter code on the Join screen.
- **On a phone:** Home offers "Add Receipts to your home screen". Android/Chrome shows an install prompt; on iPhone,
  open the link in Safari → Share → **Add to Home Screen**. It then opens full-screen like an app.
- To show it off: open your party → Me → More → Settings → **Fill with demo activity** (owner only).

## Updating later
Edit `podium-or-penalty.html`, then:
```bash
npm run deploy      # builds the site, publishes the security rules + the website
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
npm run test:rules   # 43 checks of the security rules against a local emulator
npm run dev          # full local copy at http://127.0.0.1:5000 (sign-in + database emulated)
```
After `npm run dev`, rebuild with `node build.mjs --emulator`; browsers cache the page, so reload with `/?v=2`.
(`npm run deploy` always rebuilds for the real project first.)

## What it costs
Firebase's free plan (Spark) includes 1 GB of data, 50,000 database reads and 20,000 writes per day, and free
hosting. Every time someone opens a party the app loads that party's posts, so a busy group opening the app many
times a day can use up the daily reads. If you hit that, switching the project to the pay-as-you-go plan
(Blaze) costs cents at friend-group scale. Photos and clips are stored inside the database, so they count toward
the 1 GB.

## Task / punishment suggestions ("AI")
On the hosted site, **Generate tasks**, **Suggest points** and **Generate penalties** work out of the box: they
build suggestions from the group's description with no account or key needed (they're keyword-based, not a language model).

**Optional — real Claude suggestions** (needs the Firebase pay-as-you-go plan and an Anthropic API key; *not yet tested against the live API*):
1. Get a key at <https://console.anthropic.com>.
2. Add `"functions": { "source": "functions" }` to `firebase.json`, then:
   ```bash
   npx firebase functions:secrets:set ANTHROPIC_API_KEY
   npx firebase deploy --only functions
   ```
3. Copy the printed function URL into `firebase-config.json` as `"aiEndpoint": "https://…/ai"`, then `npm run deploy`.
Requests are limited to 30 per person per hour, and if the call fails the app falls back to the built-in suggestions.

## Known limits / next steps before a big public launch
- **Moderation:** only a party's creator can void a post. There's no report/block button yet.
- **Privacy/legal:** a plain-language privacy and house-rules page ships at `/privacy.html` (`assets/privacy.html`). Read it and make it yours — it isn't legal advice, and it has no contact address yet. Take extra care if friends under 18 will use it.
- **Party codes** are 5 characters — fine for friend groups; a longer code or join-approval step is safer if codes get shared widely.
- **Suggestions** on the hosted site are keyword-based unless you enable the optional Claude function above.
- **Scale:** the app downloads a whole party's posts when opened. Fine for hundreds of posts; thousands will need paging.
- **No email verification or password rules** beyond Firebase's defaults (6+ characters).
