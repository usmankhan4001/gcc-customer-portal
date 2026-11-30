# Android app (Capacitor shell)

Status: configuration and notes only. Nothing here has been installed, built or run: the build machine had no
Java or Android SDK. Treat every step below as untested until you have done it once.

## How it works

- The app is a WebView that loads the deployed portal (`CAP_SERVER_URL`). Web releases reach the app without an
  app update. Sign-in is the normal web cookie. The token API (`/api/v1/auth/*`) is for a future native client and
  is not used by this shell.
- Native bridge: Capacitor injects `window.Capacitor.Plugins` into the page. `src/lib/native-bridge.ts` uses
  `PushNotifications` (register, send the token to `POST /api/v1/devices`, open the tapped notification) and `App`
  (open app links). `LogoutButton` removes the token on sign-out. No Capacitor package is needed in the web app.
- Deep links: a link to the portal opens the same path in the app. Links to other sites are ignored.
- Camera: document upload uses the normal file field, and Android offers camera or files. No camera plugin.
  Check on a real phone that the camera choice appears; if not, add `@capacitor/camera`.
- Biometric lock: NOT built. It needs a plugin (none is part of Capacitor itself). Choose one, add it here, and call
  it on app resume (`App` plugin, `appStateChange`) before showing the page.
- Payments and file downloads that leave the portal's address open in the phone's browser. With app links verified,
  the payment return link should open the app again. Test this, and confirm your payment flow against Play policy.

## Before the first build

1. Install Node, Android Studio (with its bundled JDK) and the Android SDK. Required versions:
   https://capacitorjs.com/docs/getting-started/environment-setup
2. Confirm the application id `com.gccstartup.portal` in `capacitor.config.ts`. It is permanent once uploaded.
3. Firebase: create a project, add an Android app with that id, download `google-services.json`.
   Create a service-account key with permission to send messages and set it as `FCM_SERVICE_ACCOUNT_JSON` on the web
   server only. Neither file goes into git.

## Create the Android project

```bash
cd mobile
npm install
export CAP_SERVER_URL=https://<portal address>     # PowerShell: $env:CAP_SERVER_URL='https://...'
npm run add:android
cp /path/to/google-services.json android/app/
npm run sync
```

Add inside the main `<activity>` of `android/app/src/main/AndroidManifest.xml`:

```xml
<intent-filter android:autoVerify="true">
    <action android:name="android.intent.action.VIEW" />
    <category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" />
    <data android:scheme="https" android:host="<portal host name>" />
</intent-filter>
```

Add inside `<manifest>` (Android 13 and later asks the person before showing notifications):

```xml
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
```

Set the app icon with Android Studio (New, Image Asset) from `public/icons/icon-512.png`. Commit `android/` once it
works. Set `versionCode` (raise it for every upload) and `versionName` in `android/app/build.gradle`.

## Build a signed AAB

1. `npm run sync`, then `npm run open`.
2. Android Studio: Build, Generate Signed App Bundle / APK, Android App Bundle.
3. "Create new" upload keystore the first time. Store the file and passwords outside the repository and back them up.
4. Choose the `release` variant. The bundle is written to `android/app/release/app-release.aab`.

## Internal testing release

1. Play Console: create the app, then Testing, Internal testing, Create new release. Keep Play App Signing on.
2. Upload the AAB, add testers by email, roll out, and open the opt-in link on a phone.
3. Play Console, Setup, App signing: copy the SHA-256 fingerprint of the app signing key (add the upload key's too if
   you install builds directly). On the web server set `ANDROID_APP_ID` and `ANDROID_CERT_SHA256` (comma separated).
4. Check `https://<portal>/.well-known/assetlinks.json`, reinstall, and tap a portal link such as `/vault`.
5. Privacy policy URL: `https://<portal>/legal/privacy` (still a DRAFT). Account deletion URL:
   `https://<portal>/legal/delete-account`.

## Acceptance checks on a phone

- [ ] Signed AAB builds
- [ ] Internal-track install works
- [ ] A link to `/vault` opens the vault in the app
- [ ] A test notification arrives and opens the right screen
- [ ] Upload from camera works
- [ ] Delete account removes the account (use a test account)
- [ ] Sign-out stops notifications

## Data safety form: draft answers to check

Based on what the web code collects. The owner is responsible for the final answers, including the SDKs added here.

| Data type | Collected | Why | Passed to |
|---|---|---|---|
| Name, email, phone number | Yes | Account, orders, messages | Email, WhatsApp and payment providers |
| Country of residence | Yes | Orders | |
| Files and documents, identity documents | Yes | Company registration | File storage provider; owner to list banks and registries |
| Purchase history | Yes | Orders and renewals | Payment provider |
| App activity | Yes | Analytics | PostHog |
| Device or other identifiers | Yes | Notifications | Google (FCM) |
| Card details | No, entered with Stripe | | |

- Encrypted in transit: yes, if the portal is served only over https.
- Deletion: people can request it in the app and at the account deletion URL.
- "Shared" versus processed by a service provider, optional versus required, and retention: owner to decide.
