#!/usr/bin/env bash
# Runs the Android build, from the generated project's android/ folder: gradle.sh <task>...
# Google's copy of Maven Central is asked first (shell/android/mirror.init.gradle). Gradle gives up when a repository
# answers with an error instead of trying the next one, so a build that fails on a download is run once more without it.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

./gradlew --no-daemon --init-script "$HERE/../shell/android/mirror.init.gradle" "$@" 2>&1 | tee "$LOG"
CODE=${PIPESTATUS[0]}
[ "$CODE" -eq 0 ] && exit 0

# A file that does not match its checksum is not a download problem: stop there.
grep -q "Dependency verification failed" "$LOG" && exit "$CODE"
grep -Eq "Could not (GET|HEAD|download|resolve)|Received status code (429|5[0-9][0-9])" "$LOG" || exit "$CODE"

echo "::warning::A library download failed. Trying once more, without Google's copy of Maven Central."
./gradlew --no-daemon "$@"
