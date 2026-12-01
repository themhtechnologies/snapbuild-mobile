#!/usr/bin/env bash
# Builds the Android shell against a local stand-in server, installs and launches it on a running emulator, and checks
# what the app did (the same three checks as the iOS smoke test):
#   - the web view loaded the page and the native sign-in plugin is registered      (GET /ping?plugin=true)
#   - the page's navigation to /auth/login was caught and a native sign-in began    (GET /ping?started=1)
#   - the web view never loaded /auth/login itself                                  (no plain GET /auth/login)
# The emulator reaches this machine as 10.0.2.2. It cannot finish a sign-in: that needs a real, verified App Link domain.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT=8787
OUT=work-android-smoke
LOG="$PWD/server-android.log"
: > "$LOG"
node ci/fake-server.mjs "$PORT" > "$LOG" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
sleep 1

node scripts/generate.mjs --config fixtures/android-smoke.mobile.json --platform android --out "$OUT" --insecure-http
(cd "$OUT/android" && bash ../../scripts/gradle.sh assembleDebug)
APK="$(find "$OUT/android/app/build/outputs/apk/debug" -name '*.apk' | head -1)"
[ -n "$APK" ] || { echo "no apk built"; exit 1; }

adb wait-for-device
adb install -r "$APK"
adb shell monkey -p dev.snapbuild.smoke -c android.intent.category.LAUNCHER 1

ok() { grep -q "$1" "$LOG"; }
for i in $(seq 1 60); do
  if ok "REQ GET /ping?started=1"; then break; fi
  sleep 2
done
echo "--- server log"; cat "$LOG"
adb exec-out screencap -p > smoke-android.png || true
adb logcat -d -s Capacitor:* NativeAuth:* AndroidRuntime:E | tail -60 || true

fail=0
ok "REQ GET /ping?plugin=true" || { echo "FAIL: the native sign-in plugin is not registered in the web view"; fail=1; }
ok "REQ GET /ping?started=1" || { echo "FAIL: the sign-in navigation was not caught (no native sign-in began)"; fail=1; }
if grep -q "REQ GET /auth/login?return" "$LOG"; then echo "FAIL: the web view loaded /auth/login itself"; fail=1; fi
[ "$fail" = 0 ] && echo "PASS: plugin registered, sign-in navigation caught, web view stayed off /auth/login"
exit "$fail"
