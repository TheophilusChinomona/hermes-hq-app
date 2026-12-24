"""Check the real Android permission gates and launcher aliases on a new test AVD.

Use scripts/emulator_test.py. No microphone capture or live gateway is involved.
The emulator, its settings, and both test packages are disposed together.
"""
import argparse
import os
from pathlib import Path
import re

from device_workflows import PACKAGE, RUNNER, artifacts, emulator
import workflows


def check(apks):
    files = artifacts(apks)
    adb, _ = emulator()
    api = int(adb("shell", "getprop", "ro.build.version.sdk"))
    for apk in files:
        if "Success" not in adb("install", "-t", str(apk)):
            raise RuntimeError("Unable to install " + apk.name)

    def run(label, selector, flag, value, *extras):
        if selector not in workflows.method_index():
            raise RuntimeError("Unknown instrumentation test")
        result = adb("shell", "am", "instrument", "-w", "-e", flag, value, *extras,
                     "-e", "class", workflows.PACKAGE + "." + selector, RUNNER)
        if not re.search(r"^OK \(1 test\)$", result, re.MULTILINE):
            raise AssertionError(label + " failed\n" + result[-1400:])
        print("Passed", label, flush=True)

    def call(label, allowed):
        run(label, "VoiceProgressDeviceTest#notificationPermissionMuteAndEndAreBoundToTheVisibleCall",
            "requireVoiceNotice", "true" if allowed else "false")

    run("switch launcher, share targets and shortcuts",
        "LauncherDeviceTest#onTheDisposablePhoneOnlySwitchLauncherAndRestoreSharingAndShortcutTargets",
        "fixtureLauncher", "true")
    if api >= 33:
        adb("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    call("microphone denied", False)
    adb("shell", "pm", "grant", PACKAGE, "android.permission.RECORD_AUDIO")
    call("mute and end from the ongoing notification", True)
    if api >= 35:
        # emulator() verified the exact disposable AVD before installing either
        # package. Use the normal swipe lock, with no account or PIN enrolled.
        adb("shell", "locksettings", "set-disabled", "false")
        adb("shell", "settings", "put", "secure", "lock_screen_lock_after_timeout", "0")
        avd = os.environ["HQ_TEST_AVD"]
        run("mute and end the synthetic call while the screen stays locked",
            "VoiceProgressDeviceTest#notificationPermissionMuteAndEndAreBoundToTheVisibleCall",
            "cycleTestDisplay", avd)
        run("clear finished reply progress with a locked screen",
            "GatewayDeviceTest#liveReplyNotificationStopsWithoutInterruptingAndOnlyOpensTheOwningChat",
            "cycleTestDisplay", avd)
    if api >= 33:
        adb("shell", "pm", "revoke", PACKAGE, "android.permission.POST_NOTIFICATIONS")
        call("notifications revoked while microphone access remains", False)
    if api >= 35:
        for kind in ("Tasks", "Tile"):
            run("pin, open and clear a " + kind + " widget in the launcher",
                "WidgetLauncherDeviceTest#pinOpenAndWithdrawTheReviewedHomeScreenContent",
                "widgetAvd", os.environ["HQ_TEST_AVD"], "-e", "widgetKind", kind)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apks", type=Path, help="Directory containing the debug and test APKs.")
    check(parser.parse_args().apks)
