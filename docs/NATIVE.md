# Receipts as an iPhone app: step by step

The `ios/` folder is an Xcode project made with Capacitor. The app is a native shell that loads the hosted site
(`https://receipts-crew.web.app`, set in `capacitor.config.json`). Web changes reach the app when you run
`npm run deploy`, with no App Store release. Only native changes (icon, permissions, plugins, bundle ID) need a new build.

The app has been built with Xcode and looked at in the Simulator. There is no record of a test on a real phone, so check the camera,
the haptics and Face ID there first. How the app works is described in [iPhone app](design/ios-app.md).

## Part 1: Get your Mac ready (about an hour, mostly waiting)
1. Open the **App Store**, search **Xcode**, install it (about 10 GB). Open it once, accept the license and let it install extra components.
2. In Terminal, point the command line at Xcode:
   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   ```
3. Xcode → **Settings → Accounts → +** → sign in with your Apple ID. A free account is enough to run on your own phone.
4. For TestFlight and the App Store, enrol in the **Apple Developer Program** at developer.apple.com/programs ($99/year). Approval can take a day or two.
5. Xcode → Settings → **Components** (or Platforms) → download the latest iOS Simulator runtime.

## Part 2: Run it in the Simulator
```bash
cd receipts        # the folder this repository is in
npm ci             # the first time
npm run build      # makes site/, which is copied into the app; needs firebase-config.json (SETUP.md, step 4)
npx cap sync ios
npx cap open ios
```
1. Xcode opens the project. In the left sidebar click **App** (blue icon), then the **App** target.
2. **Signing & Capabilities** tab → tick *Automatically manage signing* → set **Team** to your Apple ID or developer team.
   If it complains the Bundle Identifier is taken, change it (Part 5).
3. At the top, choose a device such as *iPhone 16* and press **Run** (the play button).
4. The app should open on the Receipts login page. Try email sign-in and take a photo (the Simulator has a sample library).
   If you see a blank white screen, open Xcode's Debug area (bottom) and look for a red error line.

## Part 3: Run it on your own iPhone
1. Plug the phone in, unlock it, tap **Trust**.
2. On the phone: Settings → Privacy & Security → **Developer Mode** → On (it restarts).
3. In Xcode pick your phone from the device menu and press Run.
4. First launch: Settings → General → **VPN & Device Management** → your Apple ID → **Trust**.
5. With a free Apple ID the app stops opening after 7 days. Press Run again to renew it. A paid account lasts a year.

## Part 4: Send it to testers with TestFlight
1. At appstoreconnect.apple.com → **Apps → + → New App**: platform iOS, name *Receipts*, primary language, the Bundle ID from Xcode, any SKU (for example `receipts-1`).
2. In Xcode choose **Any iOS Device (arm64)** as the target, then **Product → Archive**.
3. When the Organizer opens: **Distribute App → App Store Connect → Upload**. Accept the defaults.
4. After 10 to 30 minutes the build appears in App Store Connect → **TestFlight**. Answer the export compliance question: no non-exempt encryption (already declared in `Info.plist`).
5. Add testers: **Internal Testing** (people on your App Store Connect team, instant) or **External Testing** (anyone with an email, needs a short Beta App Review). They install the free *TestFlight* app and tap your invite.

## Part 5: Before the App Store
- **Bundle ID** is the `appId` in `capacitor.config.json`. It is permanent once you create the app in App Store Connect. To change it first, edit the Bundle Identifier in Xcode and `appId`, then run `npx cap sync ios`.
- **Version and build**: Xcode target → General → Version (for example 1.0) and Build (1). The build number must go up with every upload.
- **App Store listing** needs: screenshots (6.9-inch iPhone size is required; take them in the Simulator with Cmd+S), a description, keywords, a support URL, and a **privacy policy URL**: `https://receipts-crew.web.app/privacy.html`.
- **App Privacy questionnaire**: the app collects email address, name, photos/videos, user content and usage data (linked to the user, for app functionality and analytics). No tracking.
- **Age rating**: answer the questionnaire honestly. User-generated content (photos, comments) means you must offer reporting and blocking. Both are built: posts, comments and people can be reported, people can be blocked, and you read the reports with `npm run admin -- reports`. A penalty video has no report button of its own; only the person can be reported.
- **Review notes**: give Apple a test account and a party code so they can see real content. Make a throwaway account on the live site for this and write its details in the review notes field.

## Why Apple might reject it, and the fix
- **4.2 "just a website"**: the most likely rejection. The app has haptics, an app lock (Face ID, Touch ID or passcode), an offline page and a browser for links inside the app ([all phone features](design/ios-app.md#phone-features)). Most of them don't work until a newer version of the site is published with `npm run deploy` ([why](design/ios-app.md#where-it-differs-from-what-is-intended)). Not built: a native camera and photo picker (`@capacitor/camera`) and push notifications (`@capacitor/push-notifications`, which needs an Apple push key and a paid Firebase plan for the server side). `@capacitor/share` is installed but not used; sharing goes through the web function.
- **5.1.1(v) account deletion**: required. Already there (Settings → Delete my account).
- **Sign in with Apple (4.8)**: required if you offer Google sign-in. The app doesn't: it hides the Google button and offers email sign-in only, so this rule doesn't apply.
- **Google sign-in** is blocked in embedded web views anyway.

## Updating later
- Site change only: `npm run deploy`. The app picks it up the next time it opens.
- Native change, also to `capacitor.config.json` or `assets/offline.html`: `npm run build`, `npx cap sync ios`, bump the Build number, Archive, upload, then add the new build to TestFlight.

## Troubleshooting
| Symptom | Likely cause and fix |
|---|---|
| `xcodebuild requires Xcode` | Step 2 of Part 1 not done. |
| "No signing certificate" / "Failed to register bundle identifier" | Pick a Team; make the Bundle ID unique. |
| White screen, nothing loads | No internet in the Simulator, or the site URL in `capacitor.config.json` is wrong. Check it opens in Safari. |
| Camera button does nothing in the Simulator | The Simulator has no camera. Test the camera on a real phone; use the photo library in the Simulator. |
| No Google button | Expected inside the app (see above). Use email sign-in. |
| App stops opening after a week | Free Apple ID limit. Press Run again, or join the paid program. |
