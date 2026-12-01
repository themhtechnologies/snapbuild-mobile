# snapbuild-mobile

The build for the iOS and Android apps of a [SnapBuild](https://snapbuild.dev) app. It runs in **your** GitHub account, with **your**
store accounts, and it holds no app code and no secrets.

An app made with SnapBuild is a web app on its own address. The phone app is a thin native shell (a [Capacitor](https://capacitorjs.com)
project) whose web view loads that address, plus one plugin that signs people in through the phone's own browser, so Google sign-in works
and nobody is asked to type a password into a web view. This repository makes that shell and builds it: a **preview** to try on a phone, or
a **release** uploaded to TestFlight and the Google Play internal track. You finish the store listing and press Submit for Review yourself.

## Status

Early. What runs in CI today, on GitHub's runners: the generator against the real Capacitor templates, an Android debug build, a signed
Android preview build (with a key made for the run), an iOS Simulator build, and a Simulator smoke test (the plugin is registered in the web view, and the app's sign-in navigation is caught
and starts a native sign-in). **Not yet run on a device:** the full sign-in return (needs a real, associated domain and a person at the system
prompt), signing with a real key, the iOS signed builds, and the store uploads.

## Use it

Through SnapBuild: connect your GitHub for the app, give SnapBuild the app's store ids, and ask for a build. SnapBuild writes two
files into your repository, the settings (`mobile.json` for a release, `mobile.preview.json` for a preview; see
`fixtures/example.mobile.json`, `schema/mobile.schema.json`) and a workflow like this one, then starts it:

```yaml
name: snapbuild mobile
on: workflow_dispatch
permissions:
  contents: read
  id-token: write              # lets the plan check prove which repository this is
jobs:
  mobile:
    uses: themhtechnologies/snapbuild-mobile/.github/workflows/build.yml@<tag or full commit>
    with:
      platform: both          # ios, android or both
      mode: preview           # preview, release, or build (compile only)
      tools-ref: <the same tag or full commit>
      service: https://deploy.snapbuild.dev
    secrets: inherit
```

**Pin both to the same tag or full commit, and read what you pin.** This workflow runs with your signing keys.

### Modes

| `mode` | Android | iOS |
|---|---|---|
| `preview` | A signed, non-debuggable `.apk` named after the app, on the run unzipped and kept 90 days | Signed and uploaded to TestFlight |
| `release` | A signed bundle, uploaded to the Google Play internal track when the service account is there | Signed and uploaded to TestFlight |
| `build` | An unsigned debug APK | A Simulator build |

When the Android app cannot reach its address (no connection, for example), it shows its own page with a Try again button. The
iOS app does not have this page yet.

To get the Android preview, use the Download app button on your SnapBuild account page, or open the run on GitHub (signed in) and
take the `.apk` under Artifacts.

A preview is a separate app on the phone: SnapBuild gives it its own ids (ending `.preview`), its own name and the address of the web
preview, so it installs beside the released one.

### What a pinned commit fixes

Fixed by the commit: this workflow and the generator, every outside GitHub Action (each by full commit), every npm library the
shell installs (committed lockfiles with checksums, installed with `npm ci` and no install scripts), and, for Android, Gradle itself
and every Maven library it downloads (checksums in `scripts/lib.mjs` and `shell/android/verification-metadata.xml`; a file that
differs stops the build).

Not fixed: GitHub's runner images (operating system, Xcode, Android SDK), the latest Node 22 and Java 21 releases, and, for iOS,
the Swift packages, which Capacitor's template asks for by version number with no checksum kept here.

### Android library downloads

- Google's copy of Maven Central is asked first, because Maven Central limits how often GitHub's runners may ask. If a download
  fails, the build runs once more without the copy. The checksums are the same wherever a file comes from.
- A preview keeps the downloaded libraries in your repository's Actions cache, so the next preview downloads little. A release
  downloads everything again, and Gradle itself is never cached.

### The plan check

Before it builds, the workflow asks SnapBuild whether your plan includes phone apps. It sends GitHub's own OIDC token for the run,
which names the repository, and nothing else: no code and no secrets. A repository SnapBuild has not connected, or a plan without
phone apps, stops there. If SnapBuild cannot be reached, nothing is built: start the run again a little later. Apps you have already
built keep working whatever your plan is.

### Secrets (in your repository's Actions secrets; not needed for `mode: build`)

| Secret | What |
|---|---|
| `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` | An App Store Connect team API key with Admin access (signing in the build can fail with less) |
| `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | Your Android upload keystore (SnapBuild can make one for you) |
| `PLAY_SERVICE_ACCOUNT_JSON` | For releases only: a Google Play service account (the first release of a new app has to be created in the Play Console by hand) |

Nothing is written to a file in the repository, and the workflow removes the App Store Connect key when it ends.

## What the app needs from the server

The app's deploy config lists the same ids under `mobile:` (see the SnapBuild docs). The server then serves
`/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` for your address, and the sign-in endpoints under `/auth/native/`.
Without them the phone cannot hand the sign-in back to the app.

## What is in here

| Path | What |
|---|---|
| `scripts/generate.mjs`, `scripts/lib.mjs`, `scripts/apk-name.mjs` | `mobile.json` to a Capacitor project for one platform, with the patches (iOS 17.4, ids, version, associated domains, App Link, signing from the environment) |
| `shell/base/`, `shell/icons/` | The libraries a generated project installs, with their lockfiles (`icons` adds the icon maker, used when `mobile.json` names an icon) |
| `shell/android/`, `scripts/gradle.sh`, `scripts/update-checksums.sh`, `scripts/add-aapt2.mjs` | The checksums of the Android libraries, the second place to download them from, and the scripts that use and renew them |
| `plugins/native-auth/` | The Capacitor plugin: Swift (`ASWebAuthenticationSession`, https callback) and Java (Custom Tabs, App Links) |
| `.github/workflows/build.yml` | The reusable workflow |
| `.github/workflows/ci.yml`, `ci/` | This repository's own checks, including the Simulator smoke test |
| `tests/` | Unit tests for the generator, and an integration test that runs it for real |

## Changing a library

Copy `shell/<base or icons>/package.json` and `plugins/native-auth` (as `plugins/native-auth`) into an empty folder, change the
version there, run `npm install --package-lock-only`, and copy `package.json` and `package-lock.json` back. Do both folders for a
Capacitor change, and the same after changing the plugin's `package.json`. Then `npm test` and `npm run test:integration`.

Android downloads are checked by checksum, so after that, or any other change of library or Capacitor version, run
`bash scripts/update-checksums.sh` (Java 21, the Android SDK, the network), read the difference in
`shell/android/verification-metadata.xml`, and commit it. A new Gradle version also needs its checksum in `scripts/lib.mjs`.

## How the sign-in works, briefly

1. The web view heads for the app's `/auth/login` (a signed-out visit ends there). The plugin catches that navigation.
2. The system browser opens the app's sign-in with a one-way challenge. The person signs in (Google, WorkOS, whatever the app uses).
3. The server asks "Sign in to *app* as *you*?" and, on Continue, returns to an `https` address that only this app can receive (verified through
   the associated-domain files).
4. The plugin trades the one-use code (and the secret it kept) for the app's own session cookie and puts it in the web view.

Nothing here is secret: the safety is in the server's checks (single use, 60 seconds, the secret, same origin, a verified return address),
not in hiding how it works.

## Store review

Apple's guideline 4.2 can reject an app that is only a web page. A shell like this one may need real native value to be accepted (push, sharing,
an offline screen, and so on), and guideline 4.8 can ask for a privacy-preserving sign-in option beside Google. Passing review is the
publisher's job and nobody can promise it.

## Licence

All rights reserved. The source is public so you can read what runs with your keys. You may run it only through SnapBuild, with a plan
that includes phone apps. See `LICENSE`.
