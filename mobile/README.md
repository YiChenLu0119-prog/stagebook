# Stagebook Mobile (Capacitor — iOS / iPadOS & Android)

Native mobile wrapper for Stagebook reusing the offline single-file HTML build (`dist/Stagebook.html`) inside Capacitor 6. On iOS, iPadOS, and Android, [www-bridge/mobile-bridge.js](./www-bridge/mobile-bridge.js) installs the shared `window.StagebookDesktop` storage contract backed by `@capacitor/filesystem` (`Documents/StagebookLibrary`) and `@capacitor/share`, connecting directly to `StagebookStorage` without changing Stagebook's offline data format.

## Prerequisites

- **Python 3.10+** (runs `build.py` and `mobile/build_mobile.py`)
- **Node.js 20+** and `npm`
- **iOS / iPadOS builds**: macOS with **Xcode 15+**, Xcode Command Line Tools, and CocoaPods (`gem install cocoapods` or `brew install cocoapods`)
- **Android builds**: **Android Studio** (Giraffe / Hedgehog / Jellyfish or newer) with Android SDK 34+ and JDK 17+

## Quick Start (One-Command Build & Sync)

From the `mobile/` directory:

```sh
cd mobile

# 1. Install Capacitor dependencies & stage web assets + sync native projects
npm install && npm run sync
```

If this is your first build on this machine, generate the native platform folders once before syncing:

```sh
npx cap add ios
npx cap add android
npm run sync
```

Useful scripts in `mobile/package.json`:

| Command | Description |
| --- | --- |
| `npm run stage` | Builds `dist/Stagebook.html` and stages `mobile/www/` (HTML, `mobile-bridge.js`, `manifest.webmanifest`, icons) |
| `npm run sync` | Runs `build_mobile.py` and syncs staged assets + Capacitor plugins into `ios/` and `android/` |
| `npm run ios` | Opens `ios/App/App.xcworkspace` in Xcode |
| `npm run android` | Opens `android/` in Android Studio |

To restage `mobile/www/` without rebuilding `dist/Stagebook.html`:

```sh
python3 build_mobile.py --skip-web-build
```

## Applying Native Audio, File Sharing & LAN Patches

After running `npx cap add ios` / `npx cap add android`, apply the native patches in `mobile/native-patches/` so rehearsal MP3 playback continues when locked, `.zip` production packages open directly from AirDrop/WeChat/Files, and LAN rehearsal rooms work cleanly over rehearsal Wi-Fi.

### iOS / iPadOS

1. **Info.plist capabilities**: Merge the keys from [native-patches/ios/Info.plist.snippet.xml](./native-patches/ios/Info.plist.snippet.xml) into `ios/App/App/Info.plist`:
   - `UIBackgroundModes` (`audio`) for lock-screen / silent-switch MP3 playback.
   - `NSLocalNetworkUsageDescription`, `NSBonjourServices`, and `NSAppTransportSecurity` (`NSAllowsLocalNetworking`) for LAN rehearsal room sync.
   - `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` so casts and stage managers can also access `StagebookLibrary` directly in the iOS **Files** app.
   - `CFBundleDocumentTypes` (`.zip`) and `CFBundleURLTypes` (`stagebook://`) so AirDrop, WeChat, Mail, and Files packages route directly into Stagebook.
2. **Background audio session**: Copy [native-patches/ios/StagebookAudioSession.swift](./native-patches/ios/StagebookAudioSession.swift) into `ios/App/App/`, add it to the Xcode **App** target, and call `StagebookAudioSession.configure()` inside `application(_:didFinishLaunchingWithOptions:)` in `ios/App/App/AppDelegate.swift`.

### Android

1. **Manifest permissions & intents**: Merge the `<uses-permission>`, `android:networkSecurityConfig`, and `<intent-filter>` entries from [native-patches/android/AndroidManifest.snippet.xml](./native-patches/android/AndroidManifest.snippet.xml) into `android/app/src/main/AndroidManifest.xml`.
2. **LAN network security policy**: Copy [native-patches/android/network_security_config.xml](./native-patches/android/network_security_config.xml) to `android/app/src/main/res/xml/network_security_config.xml`.
   - Public internet connections remain HTTPS-only by default.
   - Loopback (`localhost`, `127.0.0.1`) and `.local` mDNS LAN hostnames are enabled out of the box.
   - If your rehearsal Wi-Fi router blocks mDNS and requires connecting by a raw RFC1918 IP (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), follow the comment in `network_security_config.xml` to add the host IP or enable cleartext for internal rehearsal builds.

## Distribution

### Android Direct `.apk` Team Sideloading

For quick cast and crew rehearsal distribution without Play Store review:

```sh
cd mobile
npm run sync
cd android
./gradlew assembleDebug
# Or for a signed release APK (configure signingConfigs in android/app/build.gradle):
# ./gradlew assembleRelease
```

Share the generated APK (`android/app/build/outputs/apk/debug/app-debug.apk` or `release/app-release.apk`) directly with your rehearsal team over AirDrop, WeChat, or local Wi-Fi. Recipients enable **Install unknown apps** for their file manager/browser to install.

### iOS / iPadOS TestFlight Distribution

1. Run `npm run sync && npm run ios` to open the project in Xcode.
2. Select the **App** target -> **Signing & Capabilities**: choose your Apple Developer Team and confirm Bundle Identifier `com.stagebook.app` (or your organization's unique reverse-DNS ID).
3. Under **Background Modes**, confirm **Audio, AirPlay, and Picture in Picture** is enabled.
4. Set the build destination to **Any iOS Device (arm64)** and choose **Product -> Archive**.
5. In the Xcode Organizer, click **Distribute App -> TestFlight & App Store** to upload to App Store Connect, then invite cast, crew, and stage managers via TestFlight (external groups support up to 10,000 testers for 90 days per build).

## License & Corresponding Source (GPL-3.0-only)

Stagebook is licensed under **GPL-3.0-only** ([LICENSE](../LICENSE)). Whenever you distribute compiled iOS or Android packages (including TestFlight builds or sideloaded `.apk` files), keep the corresponding Stagebook source archive (`Stagebook-v<version>-source.zip` or public Git commit matching `VERSION`) available alongside the distribution in accordance with GPL-3.0-only.
