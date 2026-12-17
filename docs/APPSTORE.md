# Putting Receipts on the App Store: the complete guide

Read this top to bottom once, then work through the checklists. Apple changes its rules and screens often, so where a
label here doesn't match what you see, trust the screen. Build steps (Xcode, signing, running on a phone) are in [NATIVE.md](NATIVE.md);
this guide covers everything from "the app runs" to "it is live", and what to do after.

Rough timeline: accounts and paperwork 1 to 3 days (mostly waiting), code changes for review 1 to 3 days, TestFlight 2 to 7 days,
App Review usually 1 to 3 days per attempt. Plan for at least one rejection; most first submissions of web-wrapper apps get one.

---------------------------------------------------------------------------------------------------------------------

## Phase 0. Decide and prepare

**Decide these first** (they are hard to change later):
| Decision | Recommendation |
|---|---|
| Apple account type | **Individual** is fastest (your name shows as the seller). **Organization** needs a D-U-N-S number and a registered business and takes weeks. Use Individual. |
| App name (30 characters) | "Receipts" is probably taken. Have 3 fallbacks ready, e.g. "Receipts: Friend Goals", "Receipts Crew", "Receipts Party". Names are first come, first served. |
| Bundle ID | The `appId` in `capacitor.config.json` (permanent once the app record is created). |
| Price | Free, no in-app purchases. This keeps review simple (no payment rules, no tax forms). |
| Countries | Start with the US (or wherever your friends are). You can add more later. |
| Minimum age | 12+ or 13+ is realistic because of user-generated photos and comments. |

**Things you need on hand:** an Apple ID with two-factor authentication on, a credit card and photo ID for enrolment, a support
email address you check, a phone number, your Mac with Xcode (see `NATIVE.md`, Part 1).

---------------------------------------------------------------------------------------------------------------------

## Phase 1. Join the Apple Developer Program

**If you're under 18:** Apple's developer agreement generally requires the account holder to be an adult where they live (18 in most US states), so a 17-year-old usually can't enroll alone. The usual route is a **parent or guardian enrolls as the Individual** (their legal name, ID and card). You still build and run everything; they own the account and accept the agreements. Check the current rules on the enrollment page, since they vary by country and change. Two practical points: the app will list their name as the seller, and they're legally responsible for it, so show them the report/block and privacy setup first. Or wait until you turn 18 and enroll yourself.

1. Go to **developer.apple.com/programs/enroll** and sign in with your Apple ID.
2. Choose **Individual / Sole Proprietor**. Enter your legal name and address exactly as on your ID.
3. Apple may ask to verify your identity in the **Apple Developer** app on an iPhone or iPad (photo ID scan). Do this on your phone.
4. Pay $99 USD per year. Approval is often within a day, sometimes up to a week.
5. When approved you get an email. Then open **appstoreconnect.apple.com** and accept the **Paid Apps / Free Apps agreements** under *Business → Agreements*. Free apps only need the free-apps agreement. Without it you can't submit.
6. In App Store Connect → **Users and Access** you can invite others (testers or co-owners) later.

---------------------------------------------------------------------------------------------------------------------

## Phase 2. Code changes to make BEFORE you submit

These are the things Apple actually rejects apps like this for. Much of it is built. What is left is marked **Open**; do that first.

### 2.1 Don't look like "just a website" (Guideline 4.2, Minimum Functionality)
Apple rejects thin wrappers. Receipts has real functionality, and at least two native touches let the reviewer see an app:
- **Built:** haptics on buttons, gestures and posting (`@capacitor/haptics`; a submitted vote has none of its own), an app lock with Face ID, Touch ID or passcode, other web pages in a browser inside the app, and a branded page when there is no internet (`assets/offline.html`). The list is in [iPhone app](design/ios-app.md#phone-features).
- **Open:** publish a newer version of the site with `npm run deploy`. The version that was online on December 17 is too old for most of these features ([why](design/ios-app.md#where-it-differs-from-what-is-intended)).
- **Open, optional:** native camera / photo picker (`@capacitor/camera`) for posting proof and profile photos. The app uses ordinary file inputs.
- **Open, optional:** native share sheet (`@capacitor/share`). The plugin is installed, but sharing uses `navigator.share`.
- **Open, optional:** push notifications (best, but needs an Apple push key and a server; the free Firebase plan can't send them from a server function).

### 2.2 Sign in (Guideline 4.8)
Apple requires an equivalent privacy-preserving option (Sign in with Apple) when you offer third-party social login.
- **Done:** the website offers Google sign-in, but the iOS app hides the button and has email + password only. Google sign-in is blocked in embedded web views anyway. Since 2024 Apple accepts apps whose only login is the app's own email account.
- **The alternative** is to add Sign in with Apple (needs a Services ID and Firebase Apple provider setup).

### 2.3 User-generated content safety (Guideline 1.2): REQUIRED
Because people post photos, videos and comments, Apple requires **all four**:
1. **A way to report** a post, comment or person. **Built:** the ⋯ menu on a post, the flag on a comment, **Report** on a profile. **Open:** a penalty video has no report button of its own.
2. **A way to block** abusive users. **Built:** it hides their posts and comments for you, and Settings → Blocked people undoes it.
3. **Filtering/moderation**: your party creator can void posts; state this in review notes. **Open:** add a rule that reports are reviewed within 24 hours.
4. **Published contact info**. **Open:** support email in the app (Settings) and on the support page.

The **terms** line at sign-up is built: whoever creates an account agrees to the house rules in `privacy.html` ("nothing abusive, hateful or sexual").
Reports are saved in Firestore (`reports` collection) and read with `npm run admin -- reports`. Nobody is notified when one arrives, so look regularly.

### 2.4 Account deletion (Guideline 5.1.1(v))
Required if you can create accounts. Already done: Settings → Delete my account. It deletes the login, the profile and the posts; what stays is listed in [data and security](design/data-and-security.md#deletion). **Open:** it fails for someone who still has a party on their list that its creator has deleted. In the review notes say where it is.

### 2.5 Permissions text (Guideline 5.1.1)
Already in `Info.plist` for camera, photo library, microphone and Face ID. Keep the wording honest and specific. **Open:** the microphone text says that sound is recorded, but the app keeps clips without sound. If you add contacts or notifications later, add their strings too.

### 2.6 Links and external behaviour
- The privacy policy link must work: `https://receipts-crew.web.app/privacy.html`. Check that it mentions photos, videos, comments, telemetry, and account deletion, and gives a contact email.
- Don't mention Android, other stores, or "add to home screen" inside the iOS app. Receipts no longer has an install prompt, so there is nothing to hide.
- Don't show a "Download the app" prompt inside the app.

### 2.7 Quality bar
Test on a real iPhone: signing up, joining by invite link, posting a photo and a video, reactions, voting, deleting the account, airplane mode, rotating, small phone (iPhone SE size), large text sizes. Apple rejects crashes and dead buttons (Guideline 2.1).

**Invite links and the app:** a link in iMessage opens Safari, not the app. For links to open the app, you'd add **Universal Links** (an `apple-app-site-association` file on the site plus the Associated Domains capability). Optional for v1; without it people join by opening the link in Safari or entering the party code in the app.

---------------------------------------------------------------------------------------------------------------------

## Phase 3. Create the app record in App Store Connect

1. appstoreconnect.apple.com → **Apps → + → New App**.
2. Fill in: Platforms **iOS**; Name (30 chars); Primary language **English (U.S.)**; Bundle ID (pick from the list, which appears after Xcode has registered it when you first ran with your team, or create it under developer.apple.com → Certificates, Identifiers & Profiles → Identifiers); SKU (any private string, e.g. `receipts-ios-1`); User Access **Full Access**.
3. You land on the app's page with the left sidebar. The sections below are filled in there.

---------------------------------------------------------------------------------------------------------------------

## Phase 4. The store listing (copy you can paste and edit)

Under **iOS App → 1.0 Prepare for Submission**.

**Name (30):** Receipts: Friend Goals
**Subtitle (30):** Post proof. Beat your friends.
**Promotional text (170, editable any time without review):**
Log tasks with a photo, earn points, and see who's ahead each week. Whoever is last does a penalty the group picks.

**Description (4000):**
Receipts is a weekly points game for you and your friends.

Make a party, add the tasks you all want to do (study, workouts, chores, practice, anything), and post a photo or short video as proof each time you finish one. Points add up on a live leaderboard that resets every Monday.

Whoever is in last place does a penalty. The group nominates ideas, votes, and the loser has to follow through. Not sure what to pick? Penalty ideas are built in.

WHAT YOU CAN DO
• Start a party and invite friends by text, email or link
• Post tasks with photo or video proof
• Earn points and keep daily streaks
• Follow weekly and all-time standings
• React and comment on each other's posts
• Vote on the weekly penalty
• Share the week's results as a picture
• Add a profile photo

Your posts are only visible to the people in your party.

**Keywords (100 characters, comma separated, no spaces after commas):**
goals,habits,friends,accountability,challenge,leaderboard,tasks,study,workout,streak,group,points

**Support URL:** a real page with contact info. Use `https://receipts-crew.web.app/privacy.html` if it lists your support email, or make a `support.html`.
**Marketing URL:** optional. **Privacy Policy URL:** `https://receipts-crew.web.app/privacy.html` (required).
**Copyright:** `2026 Your Name`.

**Category:** Primary **Lifestyle** (or Social Networking, which triggers extra UGC scrutiny; Lifestyle or Productivity is safer). Secondary: Productivity.

**Screenshots** (required; PNG or JPEG, no alpha, no device frames needed):
- **6.9-inch iPhone (1320 × 2868)** is required. Apple scales it for smaller phones.
- 3 to 10 screenshots. Suggested order: standings, a post with photo, the post flow, penalty vote, invite sheet, profile.
- Capture in Xcode's Simulator with an *iPhone 16 Pro Max* (or the current 6.9-inch model): Cmd+S saves to the Desktop. Use a party with realistic names; don't show real friends' faces or emails without permission.
- iPad screenshots are only needed if the app supports iPad. In Xcode (target → General → Deployment Info) untick iPad to make it iPhone-only, which avoids a whole set of screenshots and layouts.

**App icon:** 1024 × 1024 PNG, no transparency, already in the project (`AppIcon-512@2x.png`). Check it looks good small; no text that becomes unreadable.

**Version "What's New":** "First release."

---------------------------------------------------------------------------------------------------------------------

## Phase 5. App Privacy ("nutrition label")

App Store Connect → **App Privacy → Get Started**. You must answer for your app AND anything in it (Firebase). Receipts' honest answers:

Data collected, all **linked to the user**, **not used for tracking**:
| Data type | Why (purpose) |
|---|---|
| Contact Info: Email Address | App Functionality (account) |
| Contact Info: Name | App Functionality (display name) |
| Photos or Videos | App Functionality (task proof, profile photo) |
| Other User Content (captions, comments, bios) | App Functionality |
| Identifiers: User ID | App Functionality, Analytics |
| Usage Data: Product Interaction | Analytics (screens and buttons) |
| Diagnostics: Crash/Performance data | App Functionality / Analytics (error reports) |

Answer **No** to: "Do you or your third-party partners use data for tracking?" (no ads, no data brokers, no cross-app tracking).
Phone numbers and emails typed into the invite sheet are **not collected** (they stay on the device and go through the user's own Messages/Mail), so don't list Contacts.
If you later add Firebase Analytics or crash reporting SDKs, update this.

Also complete: **Age Rating questionnaire** (App Information → Age Rating). Answer "Frequent/Intense" for none of the violence, sexual, gambling questions. Say **Yes** to user-generated content/unrestricted web access only as it truthfully applies (UGC yes; no open web browsing). Expect 12+ or 13+. Then **Content Rights**: you own or have rights to everything. **Export compliance**: uses only standard encryption (HTTPS); already set `ITSAppUsesNonExemptEncryption = false`. **App Store Connect → App Information → Privacy Policy URL**.

Also fill **Pricing and Availability**: Free, all territories or select. **EU Digital Services Act "trader" status**: if you distribute in the EU you must declare whether you are a trader (someone acting for business). For a free hobby app answer non-trader; if you chose trader you must publish an address and phone number. Skipping this limits EU availability.

---------------------------------------------------------------------------------------------------------------------

## Phase 6. Build, upload and TestFlight

1. In Xcode: target → General → set **Version** `1.0` and **Build** `1`. Deployment target iOS 16 or later is sensible.
2. Choose **Any iOS Device (arm64)** → **Product → Archive** (takes a few minutes).
3. Organizer → select the archive → **Distribute App → App Store Connect → Upload** → defaults → Upload.
4. In App Store Connect → **TestFlight** the build shows "Processing" for 10 to 30 minutes, then "Missing Compliance" → answer (no non-exempt encryption) so it becomes testable.
5. **Internal testing:** create a group, add yourself/teammates (must be users in your App Store Connect team). Install **TestFlight** from the App Store on your phone, accept the invite, install, and run through your full test list (Phase 2.7).
6. **External testing:** create a group, add emails or a public link, fill *Test Information* (what to test, contact email), submit for **Beta App Review** (usually under a day). Then friends install via TestFlight; builds last 90 days.
7. Fix bugs, bump **Build** to 2, 3, ... for each new upload (Version can stay 1.0).

---------------------------------------------------------------------------------------------------------------------

## Phase 7. Submit for App Review

1. App Store Connect → your app → **iOS App → 1.0 Prepare for Submission**. Under **Build**, click **+** and choose the TestFlight build.
2. Check every section has a green tick: screenshots, description, keywords, support URL, age rating, privacy, pricing.
3. **App Review Information** (this decides success more than you'd think):
   - **Sign-in required: yes.** Provide a **demo account**: create a throwaway account on the live site just for Apple, join it to a party that has realistic sample posts, and write its email and password in the fields. Keep the account working for the whole review. Don't use your real password.
   - **Contact info**: your name, phone, email (Apple calls if something blocks them).
   - **Notes**: paste something like:
     > Receipts is a social accountability game for friend groups. Sign in with the demo account, open the party "<name>" (code XXXXX), and you can: post a task with a photo (the Simulator/photo library works), react and comment, view standings, and vote on a penalty. User-generated content safety: posts, comments and people can be reported and people can be blocked; the party creator can void posts; reports are reviewed within 24 hours at <support email>. Account deletion: Settings → Delete my account. The app loads its interface from our own server so we can ship fixes quickly; all features work through our own backend (Firebase). No in-app purchases, ads or tracking.
4. **Version Release:** choose *Manually release this version* for your first launch so you control the day, or *Automatically after approval*.
5. Click **Add for Review**, then **Submit to App Review**. Status goes Waiting for Review → In Review (hours) → Pending Developer Release / Ready for Sale, or **Rejected** / **Metadata Rejected**.

---------------------------------------------------------------------------------------------------------------------

## Phase 8. If it's rejected

Rejection is normal and not final. Open the message in App Store Connect → **Resolution Center**. It names the guideline number. Typical ones for Receipts:
| Guideline | What it means | Fix |
|---|---|---|
| **4.2 Minimum Functionality** | Feels like a website | Add native features (2.1). In the reply, list what is native and what is app-specific (camera, share, haptics, offline screen, accounts). |
| **1.2 User-Generated Content** | Missing report/block/moderation/contact | Point to the report and block features (2.3), close what is still open there, and describe the moderation process. |
| **4.8 Login Services** | Google login without Apple login | Reply that the app offers only its own email accounts (2.2), or add Sign in with Apple. |
| **2.1 App Completeness** | Crash, bug, or demo account didn't work | Test the demo account from scratch; fix; resubmit. |
| **5.1.1 Data Collection and Storage** | Privacy label or permission text mismatch, no deletion | Match the label to reality; make deletion work. |
| **5.1.2 Data Use** | Tracking wording | Make sure telemetry is described and no ad tracking exists. |
| **2.3.x Accurate Metadata** | Screenshots/description don't match | Use real screenshots; remove claims you don't have. |
Reply in the Resolution Center (polite, specific), fix, upload a new build (Build + 1) if code changed, attach it, and resubmit. Metadata-only rejections don't need a new build. You can also **appeal** via the link in the message if you think Apple is wrong.

---------------------------------------------------------------------------------------------------------------------

## Phase 9. After approval

- **Release** if you chose manual: Prepare for Submission page → *Release This Version*. It appears in the store within about an hour (up to a day to show everywhere).
- **Share the link:** apps.apple.com/app/id<your numeric Apple ID> (found under App Information → General). Add this link to your site and invites.
- **Updating the web content** needs no review (just `npm run deploy`). Keep it that way, but note Apple's rule: you can't change the app's core purpose or add features that would have been rejected, by remote content.
- **Native updates:** bump the version (1.0.1), build number, Archive, upload, TestFlight if you like, then **+ Version or Platform** in App Store Connect, add "What's New", submit. Review is again about a day.
- **Watch:** App Store Connect → **Analytics** (downloads, sessions, crashes) and **Ratings and Reviews** (reply to reviews). Your own dashboard (`npm run admin -- dashboard`) shows usage and errors; the new version string will show in "App versions".
- **Yearly:** renew the $99 membership or the app is pulled from the store. Certificates renew automatically with Xcode managed signing.
- **Annual Apple requirements:** each spring Apple raises the minimum Xcode/iOS SDK for new uploads. Update Xcode when App Store Connect warns you.

---------------------------------------------------------------------------------------------------------------------

## Master checklist
- [ ] Apple Developer Program active, agreements accepted
- [x] Xcode installed; app runs on Simulator
- [ ] App tested on a real iPhone
- [x] Google sign-in hidden in-app
- [x] Report, block and the terms line at sign-up built (1.2)
- [ ] Support contact published (1.2)
- [x] At least two native features (haptics, app lock)
- [ ] Newer version of the site published, so that these features work (2.1)
- [x] No install prompt in the app
- [ ] Privacy policy updated (photos, comments, analytics, deletion, contact) and live
- [ ] Account deletion tested end to end
- [ ] App record created; name, subtitle, description, keywords, support URL
- [ ] 6.9-inch screenshots (3 to 10); icon 1024 × 1024 without transparency
- [ ] App Privacy labels, age rating, EU trader status, pricing set
- [ ] Build uploaded, export compliance answered, tested via TestFlight
- [ ] Demo account created and written in review information, with notes
- [ ] Submitted; reply to Resolution Center promptly if asked

## Decisions only you can make
Which name; Individual account; free vs paid; categories (Lifestyle vs Social Networking); whether to add push notifications now or later; whether to stay with email-only inside the app or add Sign in with Apple.
