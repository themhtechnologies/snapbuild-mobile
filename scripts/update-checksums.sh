#!/usr/bin/env bash
# Rewrites shell/android/verification-metadata.xml, the checksum of everything an Android build downloads. Run it after
# changing a library, Capacitor or the Android plugin's dependencies, read the difference, then commit it.
# Needs Java 21, the Android SDK and the network. It starts from an empty Gradle cache, so nothing already on this
# machine is taken on trust.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
OUT="$ROOT/work-checksums"
LIST="$ROOT/shell/android/verification-metadata.xml"

export GRADLE_USER_HOME="$OUT.gradle-home"
rm -rf "$OUT.gradle-home"
node scripts/generate.mjs --config fixtures/example.mobile.json --platform android --out "$OUT" --release --no-verify

KEY="$OUT/throwaway.p12"
keytool -genkeypair -keystore "$KEY" -storetype PKCS12 -storepass throwaway -keypass throwaway -alias upload \
  -keyalg RSA -keysize 2048 -validity 2 -dname "CN=throwaway"
export ANDROID_KEYSTORE_PATH="$KEY" ANDROID_KEYSTORE_PASSWORD=throwaway ANDROID_KEY_ALIAS=upload ANDROID_KEY_PASSWORD=throwaway

# The three builds of the workflow: build, preview and release.
(cd "$OUT/android" && ./gradlew --no-daemon --init-script "$ROOT/shell/android/mirror.init.gradle" \
  --write-verification-metadata sha256 assembleDebug assembleRelease bundleRelease)

# aapt2 is one file per operating system: add the ones this machine did not download (GitHub builds on Linux).
node scripts/add-aapt2.mjs "$OUT/android/gradle/verification-metadata.xml"

cp "$OUT/android/gradle/verification-metadata.xml" "$LIST"
# Stop the Gradle processes that used the temporary cache (this one only), so nothing writes into it after it is removed.
(cd "$OUT/android" && ./gradlew --stop)
rm -rf "$OUT" "$OUT.gradle-home"
echo "wrote $LIST"
