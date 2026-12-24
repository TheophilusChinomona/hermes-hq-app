package com.hqbot.android

import android.app.Activity
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.*

/** Only enabled for explicitly requested captures on the disposable sample device.
 * Check the owning workspace before and after giving window animations time to settle. */
internal fun ComposeTestRule.captureSample(
    activity: Activity,
    name: String,
    requireSample: () -> Unit,
) {
    if (InstrumentationRegistry.getArguments().getString("screens") != "true") return
    require(name.matches(Regex("[a-z0-9_.-]+")))
    val instrument = InstrumentationRegistry.getInstrumentation()
    val ui = this
    waitForIdle()
    requireSample()
    // Compose can be idle before SurfaceFlinger presents the captured frame on a loaded emulator.
    if (android.os.Build.VERSION.SDK_INT >= 29) repeat(2) {
        val frame = java.util.concurrent.CountDownLatch(1)
        ui.runOnUiThread {
            val decor = activity.window.decorView
            decor.viewTreeObserver.registerFrameCommitCallback { frame.countDown() }
            decor.postInvalidateOnAnimation()
        }
        assertTrue(frame.await(8, java.util.concurrent.TimeUnit.SECONDS))
    }
    // WindowManager animates dialogs outside the Activity and Compose test clock.
    // Allow a complete transition before reading a screen used for visual review.
    android.os.SystemClock.sleep(300)
    instrument.waitForIdleSync()
    requireSample()
    // For a single app surface read the window directly. Under emulation a
    // display screenshot can still be several tabs behind the committed UI.
    val bitmap = if (name.startsWith("bot-") && ui.onAllNodes(isRoot()).fetchSemanticsNodes().size == 1)
        ui.onRoot().captureToImage().asAndroidBitmap()
    else checkNotNull(instrument.uiAutomation.takeScreenshot())
    if (name == "bot-brain") {
        val about = checkNotNull(android.graphics.BitmapFactory.decodeFile(
            File(activity.cacheDir, "fixture-bot-info.png").path))
        try {
            assertFalse("The Brain tab still displays the About frame", about.sameAs(bitmap))
        } finally {
            about.recycle()
        }
    }
    File(activity.cacheDir, "fixture-$name.png").outputStream().use {
        assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
    }
    bitmap.recycle()
}
