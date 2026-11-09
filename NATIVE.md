# Receipts as an iPhone app

The `ios/` folder is an Xcode project made with Capacitor. The app is a native shell that loads the hosted site
(`https://receipts-crew.web.app`, set in `capacitor.config.json`), so web changes reach the app on your next
`npm run deploy` with no new App Store release. Only native changes (icon, permissions, plugins) need a new build.

## One-time setup
1. Install **Xcode** from the Mac App Store, open it once and accept the license.
2. Xcode → Settings → Accounts → add your Apple ID.
3. For TestFlight and the App Store, join the **Apple Developer Program** ($99/year) at developer.apple.com.

## Build and run
```bash
npx cap sync ios
npx cap open ios
```
In Xcode: select the **App** target → Signing & Capabilities → pick your Team. Choose a simulator or your iPhone and press Run.

## Before the first upload
- **Bundle ID** is `com.ollieg13.receipts`. It is permanent once uploaded, so change it first if you want another
  (Xcode target settings, and `appId` in `capacitor.config.json`, then `npx cap sync ios`).
- Product → Archive → Distribute App → App Store Connect, then add testers in TestFlight.
- App Store Connect needs a privacy policy URL: use `https://receipts-crew.web.app/privacy.html`.
- Already set in `Info.plist`: camera, photo library and microphone descriptions, and "no non-exempt encryption".

## App Review risk
Apple rejects apps that are only a website in a frame (guideline 4.2). Receipts is more than that, but expect to be
asked. Adding native pieces helps: the native share sheet (`@capacitor/share`), the camera (`@capacitor/camera`) and
push notifications (these need a paid Firebase plan and an Apple push key). Also required: a way to delete your
account inside the app. Receipts already has "Delete my account".

## Known limits
- Google sign-in is blocked in embedded web views. Email sign-in works; Google needs a native sign-in plugin first.
- Not yet built or run anywhere: Xcode wasn't installed when this was set up.
