# App Store and Google Play readiness

Checked on 11 December 2026 against Apple's App Review Guidelines, Apple's upload requirements, and Google Play's
User Data, Permissions, Payments and target API policies. The rules change, so check them again before submitting.

## Where the app stands

| Rule | Status |
|---|---|
| Apple 5.1.1(v), Google Play: delete your account inside the app | Done: Account, Privacy and your data, Delete my account. Edge function `delete-account`. |
| Google Play: a web page to request deletion without the app | Done: `/delete-account.html` |
| Apple 5.1.1(i), Google Play: privacy policy in the app and on the store listing | Done: `/privacy.html`, linked on sign-in, consent and Account |
| Apple 1.5: support URL with a way to contact you | Done: `/support.html` |
| Apple 5.1.2(i): explicit permission before sending personal data to a third-party AI | Done: the consent screen names Anthropic's Claude; everyone agrees again once (`CONSENT_UPDATED` in `src/lib.js`) |
| Apple 5.1.1(ii): clear purpose strings | Done in `app.json` (location, camera, photos). No microphone string, because the phone app does not record yet |
| Apple 5.1.1(iv), 5.1.2: never force a permission to use the app | Done: drivers can clock in without location (they tap the arrival buttons); camera falls back to the photo library |
| Background location (Apple 2.5.4, Google Play declaration) | Not used. Location is only collected while the app is open. Background location is blocked in the Android build, so no Play declaration or video is needed |
| Apple 3.1.1/3.1.3, Google Play Payments: no outside payment for digital subscriptions | Done: the phone app shows only the plan and status. Prices, Choose Paid, invoices and EFT details stay on the website (`STORE_APP` in `src/lib.js`). Load prices are for trucking, a physical service, which is allowed |
| Apple 4.8: Sign in with Apple | Not needed: the app uses only its own email/cell number logins. If Google or Facebook sign-in is ever added, Sign in with Apple must be added too |
| Apple 2.1: demo account for the reviewer | Needs reviewer logins with sample loads (see below) |
| Apple 4.2: more than a website in a wrapper | The phone app is native (React Native). Still to add before submission: native push notifications and voice notes |
| Apple: built with the iOS 26 SDK (since 28 April 2026) | Expo SDK 58 builds with Xcode 26 on EAS |
| Google: target Android 16, API 36 (since 31 August 2026) | Expo SDK 58 targets it |
| Apple privacy manifest | Added in `app.json` (UserDefaults, reason CA92.1; no tracking) |
| iPad | iPad builds now allow all orientations, which current iPad multitasking rules expect |
| Accessibility | Buttons, tabs, fields and alerts have roles and labels; text scales with the phone's text size. Test with VoiceOver and TalkBack before submitting |

## Still to build before the first store submission

1. Native push notifications (expo-notifications, an APNs key from the Apple account, FCM for Android). Today notifications only work on the website.
2. Native voice notes (expo-audio). When added, also add the microphone purpose string and remove `RECORD_AUDIO` from `blockedPermissions` in `app.json`.
3. Native voice and video calls (react-native-webrtc in an EAS custom build; Expo Go cannot do calls). Messages already work in the native app; calls show a "use the website for now" note. When calls are added natively, add to `app.json`: iOS `NSMicrophoneUsageDescription` "Voice notes and voice or video calls with your control room, clients or drivers in Messages. Only used while you record or are on a call.", change `NSCameraUsageDescription` to "Take photos of the truck check, delivery notes and Messages, and show your face on video calls you start or answer.", add Android `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` (remove `RECORD_AUDIO` from `blockedPermissions`), and use CallKit / ConnectionService only if calls must ring when the app is closed (needs native push first).
4. Deploy the `delete-account` edge function (Verify JWT ON) and upload the new website build so the three pages are live.

## What Tristan needs to do (accounts, fees, store forms)

- Apple Developer Program, about US$99 a year. Enrolling as an organisation needs a D-U-N-S number for the company (free).
- Google Play Console, a once-off US$25. New personal accounts must run a closed test with testers for 14 days before going public; an organisation account avoids that.
- Make sure the privacy@tsnkunye.co.za mailbox (used on the privacy, support and deletion pages) is read. Confirm the company's registered name, and the Information Officer registered with the Information Regulator.
- Create reviewer logins (one control room, one driver, one client) with sample loads, and keep them working during review.
- Fill in Apple's App Privacy answers and Google's Data safety form using the tables below.

## App Review notes (paste into App Store Connect)

> TSN Kunye Fleet is a business app for South African trucking companies. Accounts are created by a transporter
> for its own staff; there is no public sign-up in the app. Subscriptions are sold to companies outside the app
> (enterprise service, 3.1.3(c)); the app has no purchases and no links to payment.
> Demo logins: control room [email] / [password]; driver cell [number] / [password]; client [email] / [password].
> Location is used only while a driver is clocked in with the app open. Account deletion: Account, Privacy and your data, Delete my account.

## Apple App Privacy answers

Data is not used for tracking and not linked to third-party advertising.

| Data type | Collected | Linked to the person | Purpose |
|---|---|---|---|
| Name, email, phone number | Yes | Yes | App functionality |
| Precise location | Yes (drivers, app open only) | Yes | App functionality |
| Photos | Yes | Yes | App functionality |
| Audio (voice notes, website only for now) | Website only | Yes | App functionality |
| Other user content (issues, Help chat questions, Messages) | Yes | Yes | App functionality, customer support |
| Sensitive info (ID, licence, PrDP copies) | Yes (drivers) | Yes | App functionality |
| User ID | Yes | Yes | App functionality |
| Crash data, analytics, advertising data | No | | |

## Google Play Data safety answers

- Data is encrypted in transit: Yes. Users can request deletion: Yes (in the app and the web page).
- Collected: personal info (name, email, phone, government ID images), precise location, photos, audio (website only for now), messages (Help chat and in-app Messages between control rooms, clients and drivers; calls are peer to peer and not recorded), app activity (job events).
- Shared: none in Google's sense (service providers acting for us do not count as sharing).
- Purposes: app functionality, account management, fraud prevention and security (document checks).
- Background location: none.
