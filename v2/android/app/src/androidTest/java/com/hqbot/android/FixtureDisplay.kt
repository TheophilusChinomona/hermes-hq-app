package com.hqbot.android

import android.app.KeyguardManager
import android.os.ParcelFileDescriptor
import android.os.PowerManager
import android.os.SystemClock
import androidx.test.platform.app.InstrumentationRegistry

private fun command(text: String) = ParcelFileDescriptor.AutoCloseInputStream(
    InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(text)
).bufferedReader().use { it.readText().trim() }

/** No persistent OS changes or system confirmations on a personal device. */
internal fun requireTestDisplay(avd: String) {
    val harness = InstrumentationRegistry.getInstrumentation()
    val app = harness.targetContext
    val power = app.getSystemService(PowerManager::class.java)
    val guard = app.getSystemService(KeyguardManager::class.java)
    check(BuildConfig.DEBUG && app.packageName == "com.hqbot.android.debug" &&
        avd.matches(Regex("HQTest_[0-9a-f]{16}")) &&
        command("getprop ro.boot.qemu") == "1" &&
        command("getprop ro.boot.qemu.avd_name") == avd &&
        !guard.isDeviceSecure && !guard.isKeyguardLocked && power.isInteractive)
}

/** Extra pass requested only by check_device_permissions on a new, unprovisioned AVD. */
internal fun withFixtureDisplayOff(checkNotice: () -> Unit) {
    val avd = InstrumentationRegistry.getArguments().getString("cycleTestDisplay")
        ?: return checkNotice()
    requireTestDisplay(avd)
    val harness = InstrumentationRegistry.getInstrumentation()
    val app = harness.targetContext
    val power = app.getSystemService(PowerManager::class.java)
    val guard = app.getSystemService(KeyguardManager::class.java)
    try {
        command("input keyevent KEYCODE_SLEEP")
        waitForPlatform("Screen did not lock") { !power.isInteractive && guard.isKeyguardLocked }
        checkNotice()
        check(!power.isInteractive && guard.isKeyguardLocked) { "Notification action woke the screen" }
    } finally {
        command("input keyevent KEYCODE_WAKEUP")
        waitForPlatform("Display did not resume") { power.isInteractive }
        if (!guard.isDeviceSecure && guard.isKeyguardLocked) command("wm dismiss-keyguard")
        waitForPlatform("Emulator did not return to the test") { !guard.isKeyguardLocked }
    }
}

internal fun waitForPlatform(description: String, ready: () -> Boolean) {
    val until = SystemClock.elapsedRealtime() + 12_000
    while (!ready() && SystemClock.elapsedRealtime() < until) SystemClock.sleep(80)
    check(ready()) { description }
}
