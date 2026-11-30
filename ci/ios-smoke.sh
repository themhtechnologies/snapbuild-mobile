#!/usr/bin/env bash
# Builds the iOS shell for the Simulator against a local stand-in server, launches it, and checks what the app did:
#   - the web view loaded the page and the native sign-in plugin is registered      (GET /ping?plugin=true)
#   - the page's navigation to /auth/login was caught and a native sign-in began    (GET /ping?started=1)
#   - the web view never loaded /auth/login itself                                  (no plain GET /auth/login)
# It cannot finish a sign-in: that needs a person at the system prompt and a real, associated domain.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT=8787
OUT=work-ios-smoke
LOG="$PWD/server.log"
: > "$LOG"
node ci/fake-server.mjs "$PORT" > "$LOG" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
sleep 1

node scripts/generate.mjs --config fixtures/smoke.mobile.json --platform ios --out "$OUT" --insecure-http --dev-scheme snapbuildsmoke

DERIVED="$PWD/$OUT/derived"
xcodebuild -project "$OUT/ios/App/App.xcodeproj" -scheme App -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGN_IDENTITY="" build | tail -25

APP="$(find "$DERIVED/Build/Products" -maxdepth 2 -name 'App.app' | head -1)"
[ -n "$APP" ] || { echo "no App.app built"; exit 1; }

# Any available iPhone simulator on this runner.
UDID="$(xcrun simctl list devices available -j | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")).devices;for(const [rt,list] of Object.entries(d)){if(!rt.includes("iOS"))continue;const x=list.find(v=>v.name.includes("iPhone"));if(x){console.log(x.udid);break}}')"
[ -n "$UDID" ] || { echo "no iPhone simulator available"; xcrun simctl list devices available; exit 1; }
xcrun simctl boot "$UDID" || true
xcrun simctl bootstatus "$UDID" -b
xcrun simctl install "$UDID" "$APP"
BUNDLE="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP/Info.plist")"
xcrun simctl launch "$UDID" "$BUNDLE"

ok() { grep -q "$1" "$LOG"; }
for i in $(seq 1 60); do
  if ok "REQ GET /ping?started=1"; then break; fi
  sleep 2
done
echo "--- server log"; cat "$LOG"
xcrun simctl io "$UDID" screenshot smoke.png || true

fail=0
ok "REQ GET /ping?plugin=true" || { echo "FAIL: the native sign-in plugin is not registered in the web view"; fail=1; }
ok "REQ GET /ping?started=1" || { echo "FAIL: the sign-in navigation was not caught (no native sign-in began)"; fail=1; }
if grep -q "REQ GET /auth/login?return" "$LOG"; then echo "FAIL: the web view loaded /auth/login itself"; fail=1; fi
[ "$fail" = 0 ] && echo "PASS: plugin registered, sign-in navigation caught, web view stayed off /auth/login"
exit "$fail"
