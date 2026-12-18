#!/usr/bin/env bash
# Exercise the same dynamic UIColors across theme changes in Catalyst or on a disposable iOS simulator.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
work="$(mktemp -d /tmp/hqb-themes.XXXXXXXX)"
trap 'rm -rf "$work"' EXIT
python3 -B - "$work" <<'PY'
from pathlib import Path
import sys
sys.path.insert(0, "scripts")
from workspace import SOURCE, REV, run
folder = Path(sys.argv[1])
run("git", "-C", SOURCE, "archive", "-o", folder / "theme.tar", REV,
    "HermesKit/Theme", "Shared/DeviceWord.swift", "App/Theme/ThemeTrait.swift",
    "App/Settings/AppearanceSetting.swift", "App/Settings/AppPreferences.swift",
    "App/Settings/AppIcon/AppIconChoice.swift", "App/Bots/BotChatsUnder.swift",
    "App/Chat/Menus/ThinkingDrive.swift")
run("tar", "-xf", "theme.tar", cwd=folder)
PY
cd "$work"
apply_theme() {
  git apply --include='HermesKit/Theme/*' --include='App/Theme/ThemeTrait.swift' "$root/native/$1.patch"
}
if [[ -n "${1:-}" ]]; then
  apply_theme mobile-workspace
  apply_theme native-themes
  apply_theme mobile-parity
  git apply --include='App/Settings/AppIcon/AppIconChoice.swift' "$root/native/phone-icons.patch"
  sdk="$(xcrun --sdk iphonesimulator --show-sdk-path)"
  options=(-target arm64-apple-ios26.0-simulator)
else
  apply_theme native-themes
  sdk="$(xcrun --sdk macosx --show-sdk-path)"
  support="$sdk/System/iOSSupport"
  options=(-target "$(uname -m)-apple-ios26.0-macabi" -F "$support/System/Library/Frameworks" -I "$support/usr/include" -L "$support/usr/lib")
fi
apply_theme hq-shared-themes
# Compile the actual preference models without the window manager, haptics, or app icon installer.
# Keep the process's standard defaults untouched, even if a test aborts.
python3 - <<'PY'
from pathlib import Path

def model(path, start, end="\n}"):
    source = Path("App", path + ".swift").read_text()
    first = source.index(start)
    return source[first:source.index(end, first)] + "\n}"

Path("Preferences.swift").write_text("\n".join([
    "import UIKit",
    "private enum UserDefaults { static var standard: Foundation.UserDefaults { AppearanceControls.defaults } }",
    model("Settings/AppearanceSetting", "enum AppearanceSetting:", "    static func apply(to window:"),
    "extension AppearanceSetting { static func applyEverywhere() {} }",
    model("Settings/AppPreferences", "nonisolated enum WorkingRing {"),
    model("Bots/BotChatsUnder", "nonisolated enum BotChatsStyle:"),
    model("Chat/Menus/ThinkingDrive", "enum ThinkingDrive:", "    var feel:"),
    model("Settings/AppIcon/AppIconChoice", "nonisolated struct AppIconChoice:"),
    model("Settings/AppIcon/AppIconChoice", "nonisolated enum AppIconLook:"),
]))
PY
SDKROOT="$sdk" xcrun swiftc -swift-version 6 -sdk "$sdk" "${options[@]}" Shared/DeviceWord.swift \
  HermesKit/Theme/{Theme*,Skin*,OpenClaw*,Portal*}.swift App/Theme/ThemeTrait.swift Preferences.swift \
  "$root/tests/ios-models/AppearanceControls.swift" \
  "$root/tests/ios-models/ThemeMatrix.swift" -o "$work/check"
if [[ -n "${1:-}" ]]; then
  xcrun simctl spawn "$1" "$work/check"
else
  "$work/check"
fi
