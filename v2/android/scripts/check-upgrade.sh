#!/usr/bin/env bash
# Run only on a disposable emulator. No package data is cleared. Only the test's own namespace is removed.
set -euo pipefail
: "${ANDROID_HOME:?Set ANDROID_HOME}"
: "${ANDROID_SERIAL:?Select the disposable Android emulator}"
[[ "$ANDROID_SERIAL" == emulator-* && $# -eq 1 ]] || { echo "Use check-upgrade.sh /path/to/previous-debug.apk on an emulator." >&2; exit 2; }
older="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/.."
tools="$ANDROID_HOME/build-tools/35.0.0"
newer="app/build/outputs/apk/debug/app-debug.apk"
suite="app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"
test_id=$(uuidgen)
pkg=com.hqbot.android.debug
runner="$pkg.test/androidx.test.runner.AndroidJUnitRunner"
device() {
  "$ANDROID_HOME/platform-tools/adb" -P "${ANDROID_ADB_SERVER_PORT:-5037}" -s "$ANDROID_SERIAL" "$@"
}
[[ "$(device shell getprop ro.kernel.qemu | tr -d '\r')" == 1 ||
   "$(device shell getprop ro.boot.qemu | tr -d '\r')" == 1 ]] || exit 2
verify() {
  local info
  info=$("$tools/aapt" dump badging "$1")
  [[ "$info" == "package: name='$2' "* ]] || { echo "Unexpected package for $1" >&2; return 1; }
  if [[ "$2" == "$pkg" ]]; then [[ "$info" == *application-debuggable* ]] || return 1; fi
  "$tools/apksigner" verify --print-certs "$1" | awk '/certificate SHA-256 digest:/ {print $NF}'
}
cert=$(verify "$newer" "$pkg")
[[ -n "$cert" && "$cert" == "$(verify "$older" "$pkg")" && "$cert" == "$(verify "$suite" "$pkg.test")" ]] ||
  { echo "Use two HQ debug builds and a test APK signed by the same development key." >&2; exit 2; }
phase() {
  echo "Checking $1"
  local result
  result=$(device shell am instrument -w -e class com.hqbot.android.UpgradeDeviceTest \
    -e upgradePhase "$1" -e upgradeId "$test_id" "$runner" | tr -d '\r')
  echo "$result"
  grep -q '^OK (1 test)' <<< "$result"
}
candidate() { device install -r -t "$newer"; }
previous() { device install -r -t -d "$older"; }
recover() {
  local status="$?"
  trap - EXIT
  candidate && phase cleanup || status=1
  exit "$status"
}
echo "Testing two development builds on $ANDROID_SERIAL"
shasum -a 256 "$older" "$newer"
candidate
device install -r -t "$suite"
trap recover EXIT
previous
phase seed
candidate
phase upgrade
device shell am force-stop "$pkg"
phase reopen
previous
phase rollback
