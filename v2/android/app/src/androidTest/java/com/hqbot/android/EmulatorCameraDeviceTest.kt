package com.hqbot.android

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.hqbot.android.camera.CameraSheet
import com.hqbot.android.scan.SetupScanner
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** Real Camera2 surface and codec on scripts/emulator_test.py's synthetic rear lens only.
 * No files, chooser, network, system camera handoff, external storage or real camera. */
class EmulatorCameraDeviceTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    @Before fun syntheticDeviceOnly() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue("Requires the isolated camera fixture", args.getString("emulatedLens") == "true" &&
            Build.HARDWARE in setOf("ranchu", "goldfish") && ui.activity.packageName == "com.hqbot.android.debug")
        assertEquals(PackageManager.PERMISSION_GRANTED, ui.activity.checkSelfPermission(Manifest.permission.CAMERA))
    }

    private fun waitFor(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        ui.waitUntil(20_000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
        return ui.onNode(matcher)
    }

    private fun click(tag: String) = waitFor(hasTestTag("inline-camera." + tag) and isEnabled()).performClick()

    @Test fun camera2RetakeAndRejectedHandoffRetainTheReviewedJpeg() {
        var visible by mutableStateOf(true)
        val samples = mutableListOf<ByteArray>()
        var closes = 0
        ui.setContent {
            MaterialTheme {
                if (visible) CameraSheet(false, "off", {}, { visible }, { bytes ->
                    samples.add(bytes.copyOf())
                    bytes.fill(0)
                    samples.size == 2
                }, { closes++; visible = false }, { fail("Unexpected system camera") })
            }
        }
        click("shutter")
        waitFor(hasTestTag("inline-camera.review"))
        click("retake")
        click("shutter")
        waitFor(hasTestTag("inline-camera.review"))
        ui.runOnIdle { assertTrue(samples.isEmpty()) }
        click("use")
        waitFor(hasTestTag("inline-camera.rejected"))
        ui.runOnIdle { assertEquals(0, closes) }
        click("use")
        ui.waitUntil(10_000) { !visible }
        ui.runOnIdle {
            assertEquals(1, closes)
            assertEquals(2, samples.size)
            assertArrayEquals(samples.first(), samples.last())
        }
        try {
            val jpeg = samples.last()
            val source = runBlocking {
                checkNotNull(normalizePhoto("Photo.jpg", "image/jpeg", 8 * 1024 * 1024, 1024) { jpeg.inputStream() })
            }
            val photo = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            source.open().use { BitmapFactory.decodeStream(it, null, photo) }
            assertEquals("image/jpeg", photo.outMimeType)
            assertTrue(photo.outHeight in 1..1024 && photo.outWidth in 1..1024)
        } finally { samples.forEach { it.fill(0) } }
    }

    @Test fun qrPreviewReleasesTheLensForAChatWithoutStagingACode() {
        var scan by mutableStateOf(true)
        var chat by mutableStateOf(false)
        var unexpected = 0
        ui.setContent {
            MaterialTheme {
                if (scan) SetupScanner(false, { scan }, { unexpected++; false }, { scan = false })
                if (chat) CameraSheet(false, "off", {}, { chat }, { unexpected++; false },
                    { chat = false }, { unexpected++ })
            }
        }
        waitFor(hasText("Center one setup or pairing code in the frame."))
        waitFor(hasTestTag("setup-scanner.close")).performClick()
        ui.waitUntil(5_000) { !scan }
        ui.runOnIdle { chat = true }
        waitFor(hasTestTag("inline-camera.shutter") and isEnabled())
        click("close")
        ui.waitUntil(5_000) { !chat }
        ui.runOnIdle { assertEquals(0, unexpected) }
    }
}
