# Putting Receipts online for anyone

The app is one file (`podium-or-penalty.html`). `node build.mjs` turns it into a deployable site in
`site/`. It runs on **Firebase** (Google's free-to-start backend): sign-in, a live database, and hosting.

You do steps 1–4 in the Firebase console (about 10 minutes). Everything after that is two commands.

## 1. Create the project
1. Go to <https://console.firebase.google.com> and sign in with a Google account.
2. **Add project** → name it (e.g. `receipts-app`) → you can turn Google Analytics **off** → Create.

## 2. Turn on sign-in
1. Left menu **Build → Authentication → Get started**.
2. **Sign-in method** tab → enable **Google** (pick a support email → Save).
3. Same tab → enable **Email/Password** (the first toggle only; leave "Email link" off → Save).

## 3. Create the database
1. **Build → Firestore Database → Create database**.
2. Pick a location close to your users (e.g. `nam5 (United States)`), then **Start in production mode** → Create.
   (The real security rules get installed by the deploy command in step 5 — don't edit them here.)

## 4. Get your web config
1. Click the **gear → Project settings → General**. Scroll to **Your apps** → click the **`</>` Web** icon.
2. Nickname `Receipts` → **Register app** (don't tick "Firebase Hosting" here).
3. You'll see a `firebaseConfig = { apiKey: ..., authDomain: ..., ... }` block. Copy it.
4. In this folder, create **`firebase-config.json`** (copy `firebase-config.example.json`) and paste the values in,
   with the keys in quotes:
   ```json
   {
     "apiKey": "AIza...",
     "authDomain": "receipts-app.firebaseapp.com",
     "projectId": "receipts-app",
     "storageBucket": "receipts-app.firebasestorage.app",
     "messagingSenderId": "1234567890",
     "appId": "1:1234567890:web:abcdef"
   }
   ```
   These values are **meant to be public** — they only identify your project. The security rules are what protect data.

## 5. Deploy
In a terminal in this folder:
```bash
npx firebase login                 # opens a browser; sign in with the same Google account
npx firebase use --add             # pick your project, give it the alias "default"
npm run deploy                     # builds the site, publishes the security rules + the website
```
When it finishes it prints **Hosting URL: https://YOUR-PROJECT.web.app** — that's the link anyone can open.

## 6. Use it
- Send people the link. They sign in with Google or email, then **Join a party** with a 5-letter code or **Start a party**.
- **On a phone:** open the link → Share → **Add to Home Screen** (iPhone Safari) or the **Install** prompt (Android Chrome).
  It opens full-screen like an app.
- To show it off: open your party → You → More → Settings → **Fill with demo activity** (owner only).

## Updating later
Edit `podium-or-penalty.html`, then `npm run deploy`. People get the new version next time they open it.

## Testing locally (no cloud, no account)
```bash
npm run test:rules   # 43 checks of the security rules against a local emulator
npm run dev          # full local copy at http://127.0.0.1:5000 (sign-in + database emulated)
```

## What it costs
Firebase's free plan (Spark) includes 1 GB of data, 50,000 database reads and 20,000 writes per day, and free
hosting. Every time someone opens a party the app loads that party's posts, so a busy group opening the app many
times a day can use up the daily reads. If you hit that, switching the project to the pay-as-you-go plan
(Blaze) costs cents at friend-group scale. Photos and clips are stored inside the database, so they count toward
the 1 GB.

## Task / punishment suggestions ("AI")
On the hosted site, **Generate tasks**, **✨ Suggest** (points) and **Generate punishments** work out of the box: they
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
- **Privacy/legal:** add a privacy policy and terms before inviting strangers (especially anyone under 18).
- **Party codes** are 5 characters — fine for friend groups; a longer code or join-approval step is safer if codes get shared widely.
- **Suggestions** on the hosted site are keyword-based unless you enable the optional Claude function above.
- **Scale:** the app downloads a whole party's posts when opened. Fine for hundreds of posts; thousands will need paging.
- **No email verification or password rules** beyond Firebase's defaults (6+ characters).
