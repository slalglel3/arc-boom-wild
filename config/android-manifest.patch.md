# Android Manifest & Build Patch Checklist (Arc-Boom)

Apply these rules whenever generating or updating the Capacitor Android project (`npx cap add android` / `android/`):

## 1. Landscape-Only Orientation (`android/app/src/main/AndroidManifest.xml`)
- Set on `<activity android:name=".MainActivity" ...>`:
  - `android:screenOrientation="sensorLandscape"`
  - Ensure `android:configChanges` includes `orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|locale|layoutDirection|fontScale|screenLayout|density|uiMode`
- Zero portrait mode support or orientation branching.

## 2. Security & Backup Hardening (`AndroidManifest.xml`)
- Set `<application android:allowBackup="false" ...>`.
- Note on network permissions:
  - Keep `android.permission.INTERNET` and `android:usesCleartextTraffic="true"` ONLY for LAN/PC WebSocket server testing builds (`androidScheme: 'http'`, `cleartext: true`).
  - Strip `INTERNET` permission and enforce `cleartext: false` if packaging a strict offline-only release.

## 3. SDK Compatibility & v1/v2 Signing (`android/variables.gradle` & `android/app/build.gradle`)
- **Enforce `minSdkVersion = 23`** (Android 6.0 Marshmallow) so Android build tools always generate v1 (JAR) signatures alongside v2.
- **Kotlin stdlib duplicate-class constraints** inside `android/app/build.gradle` `dependencies { ... }`:
  ```groovy
  constraints {
      implementation("org.jetbrains.kotlin:kotlin-stdlib-jdk7:1.8.22") {
          because("kotlin-stdlib-jdk7 is now part of kotlin-stdlib")
      }
      implementation("org.jetbrains.kotlin:kotlin-stdlib-jdk8:1.8.22") {
          because("kotlin-stdlib-jdk8 is now part of kotlin-stdlib")
      }
  }
  ```

## 4. Persistent Keystore & Dual v1+v2 `apksigner` Rules
- Never exclude `*.SF`, `*.RSA`, or `*.DSA` in `packaging.resources.excludes`.
- Always sign with a persistent project keystore (never ephemeral per-build keystores) to prevent `INSTALL_FAILED_UPDATE_INCOMPATIBLE` on app updates.
- Enable both v1 and v2 signing in `signingConfigs` (`v1SigningEnabled true`, `v2SigningEnabled true`) and verify with:
  ```bash
  apksigner sign --min-sdk-version 23 --v1-signing-enabled true --v2-signing-enabled true ...
  apksigner verify --verbose <output.apk>
  ```
  Confirm both v1 (JAR) and v2 (APK Signature Scheme v2) report `true`.
