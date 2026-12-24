package com.hqbot.android.camera

import org.junit.Assert.*
import org.junit.Test

/**
 * JVM-only tests. The bytes stand in for an already decoded review, never a real photo.
 *
 * Host smoke flow with the inline-camera. tag prefix
 *  - Open the demo over a nonempty draft. Find sheet, demo and viewfinder. Full
 *    camera and permission controls must be absent. Try flash, grid, zoom-2,
 *    flip, flip, shutter. Verify review shows the entire still and no attachment.
 *  - Retake, shutter, use. Reject once. Verify rejected and review stay visible,
 *    then accept the retry. Compare both payloads and check one unsent attachment.
 *  - Repeat with large text in a short window, TalkBack, Tab, Enter and Escape.
 *    Cover the window while reviewing. Resume must lead to a fresh preview.
 *  - On hardware, deny permission, then grant it explicitly. Inspect orientation
 *    and focus on both lenses and use full to check the parent's system handoff.
 */
class CameraFlowTest {
    private class Fixture(demo: Boolean = false, initial: String = "auto") {
        var current = true
        var focused = true
        var granted = true
        var checks = 0
        var prompt: Long? = null
        var releases = 0
        var closes = 0
        var systems = 0
        var releaseAction: () -> Unit = {}
        var flashAction: () -> Unit = {}
        var accept: (ByteArray) -> Boolean = { true }
        val attached = mutableListOf<ByteArray>()
        val preferences = mutableListOf<String>()
        val flow = CameraFlow(
            demo, initial,
            isCurrent = { current },
            foreground = { focused },
            hasPermission = {
                check(!demo) { "Demo inspected a device permission" }
                checks++
                granted
            },
            release = { releases++; releaseAction() },
            onFlash = { preferences.add(it); flashAction() },
            onAttach = { attached.add(it); accept(it) },
            onClose = { closes++ },
            onSystemCamera = { systems++ }
        )
        val epoch get() = flow.state.epoch
        val phase get() = flow.state.phase

        fun open() {
            flow.foregroundChanged()
            if (!flow.demo) {
                assertEquals(Phase.Opening, phase)
                flow.ready(epoch, Lens.demo(false))
            }
            assertEquals(Phase.Live, phase)
        }

        fun review(): ByteArray {
            val bytes = sample()
            assertTrue(flow.shutter(epoch))
            assertTrue(flow.develop(epoch))
            assertTrue(flow.review(epoch, bytes))
            assertEquals(Phase.Review, phase)
            return bytes
        }
    }

    @Test fun demoNeverTouchesCameraPermissionsOrSystemAndOnlyExplicitUseAttaches() {
        val f = Fixture(demo = true)
        f.granted = false
        f.open()
        f.flow.requestPermission(f.epoch) { fail("Unexpected permission request") }
        f.flow.systemCamera(f.epoch)
        f.flow.cycleFlash(f.epoch)
        f.flow.toggleGrid(f.epoch)
        f.flow.zoom(f.epoch, 22f)
        assertEquals(8f, f.flow.state.zoom, 0f)
        assertTrue(f.flow.state.grid)
        f.flow.switchLens(f.epoch)
        assertTrue(f.flow.state.front)
        assertEquals(1f, f.flow.state.zoom, 0f)
        assertEquals(Flash.Off, f.flow.state.activeFlash)
        f.flow.cycleFlash(f.epoch)
        f.flow.switchLens(f.epoch)
        assertEquals(Flash.On, f.flow.state.activeFlash)
        assertEquals(listOf("on"), f.preferences)
        f.review()
        assertTrue(f.attached.isEmpty())
        f.flow.usePhoto(f.epoch)
        assertArrayEquals(sample(), f.attached.single())
        assertEquals(1, f.closes)
        assertEquals(0, f.checks)
        assertEquals(0, f.systems)
    }

    @Test fun promptIsExplicitSingleAndWaitsForFocusAfterGrant() {
        val f = Fixture()
        f.granted = false
        f.flow.foregroundChanged()
        assertEquals(Phase.Permission, f.phase)
        assertNull(f.prompt)
        f.flow.systemCamera(f.epoch)
        f.flow.requestPermission(f.epoch) { f.prompt = it }
        assertNotNull(f.prompt)
        f.flow.requestPermission(f.epoch) { fail("Duplicate prompt") }
        f.focused = false
        f.flow.lostFocus()
        f.granted = true
        f.flow.permissionReturned(requireNotNull(f.prompt), true)
        assertEquals(Phase.Asking, f.phase)
        f.focused = true
        f.flow.foregroundChanged()
        assertEquals(Phase.Opening, f.phase)
        assertEquals(0, f.systems)
        f.flow.permissionReturned(requireNotNull(f.prompt), false)
        assertEquals(Phase.Opening, f.phase)
    }

    @Test fun refusalAndStaleOrInconsistentGrantsDoNotOpenCamera() {
        val f = Fixture()
        f.granted = false
        f.flow.foregroundChanged()
        f.flow.requestPermission(f.epoch) { f.prompt = it }
        val first = requireNotNull(f.prompt)
        f.flow.permissionReturned(first, false)
        assertEquals(Phase.Denied, f.phase)
        f.flow.requestPermission(f.epoch) { f.prompt = it }
        f.flow.permissionReturned(first, true)
        assertEquals(Phase.Asking, f.phase)
        f.flow.permissionReturned(requireNotNull(f.prompt), true)
        assertEquals(Phase.Denied, f.phase)
        f.flow.requestPermission(f.epoch) { throw IllegalStateException("No launcher") }
        assertEquals(Phase.Denied, f.phase)
        f.flow.systemCamera(f.epoch)
        assertEquals(0, f.systems)
    }

    @Test fun focusChangeAtPermissionLaunchDoesNotLeaveAnUnlaunchedPromptPending() {
        val f = Fixture()
        f.granted = false
        f.flow.foregroundChanged()
        f.releaseAction = { f.focused = false }
        f.flow.requestPermission(f.epoch) { fail("The app lost focus before launch") }
        assertEquals(Phase.Paused, f.phase)
        f.releaseAction = {}
        f.focused = true
        f.flow.foregroundChanged()
        assertEquals(Phase.Paused, f.phase)
        f.flow.retry(f.epoch)
        assertEquals(Phase.Permission, f.phase)
    }

    @Test fun duplicateResultCannotOverrideTheFirstDecisionWhileFocusIsReturning() {
        val f = Fixture()
        f.granted = false
        f.flow.foregroundChanged()
        f.flow.requestPermission(f.epoch) { f.prompt = it }
        val token = requireNotNull(f.prompt)
        f.focused = false
        f.flow.permissionReturned(token, false)
        f.granted = true
        f.flow.permissionReturned(token, true)
        f.focused = true
        f.flow.foregroundChanged()
        assertEquals(Phase.Denied, f.phase)
    }

    @Test fun backgroundWhileAskingRequiresAnExplicitResumeAndRejectsLateResult() {
        val f = Fixture()
        f.granted = false
        f.flow.foregroundChanged()
        f.flow.requestPermission(f.epoch) { f.prompt = it }
        f.flow.lostFocus(stopped = true)
        f.granted = true
        f.flow.permissionReturned(requireNotNull(f.prompt), true)
        f.flow.foregroundChanged()
        assertEquals(Phase.Paused, f.phase)
        f.flow.retry(f.epoch)
        assertEquals(Phase.Opening, f.phase)
    }

    @Test fun latePermissionCannotBelongToAnotherDraft() {
        val f = Fixture()
        f.granted = false
        f.flow.foregroundChanged()
        f.flow.requestPermission(f.epoch) { f.prompt = it }
        f.current = false
        f.granted = true
        f.flow.permissionReturned(requireNotNull(f.prompt), true)
        assertEquals(Phase.Closed, f.phase)
        f.flow.close()
        assertEquals(0, f.closes)
        assertEquals(0, f.systems)
    }

    @Test fun flashIsLocalToThisOpeningUntilParentChoosesToSaveIt() {
        val f = Fixture(initial = "bad")
        f.open()
        assertEquals(Flash.Auto, f.flow.state.flash)
        assertTrue(f.preferences.isEmpty())
        repeat(3) { f.flow.cycleFlash(f.epoch) }
        assertEquals(listOf("on", "off", "auto"), f.preferences)
        val second = Fixture(initial = "off")
        second.open()
        assertEquals(Flash.Off, second.flow.state.activeFlash)
        assertTrue(second.preferences.isEmpty())
    }

    @Test fun singleShutterReleasesBeforeReviewAndRejectsDuplicateDelivery() {
        val f = Fixture()
        f.open()
        val epoch = f.epoch
        val before = f.releases
        f.flow.usePhoto(epoch)
        assertTrue(f.flow.shutter(epoch))
        assertFalse(f.flow.shutter(epoch))
        f.flow.switchLens(epoch)
        f.flow.cycleFlash(epoch)
        f.flow.usePhoto(epoch)
        assertTrue(f.flow.develop(epoch))
        assertEquals(before + 1, f.releases)
        assertFalse(f.flow.develop(epoch))
        f.flow.usePhoto(epoch)
        val original = sample()
        assertTrue(f.flow.review(epoch, original))
        assertFalse(f.flow.review(epoch, original))
        assertArrayEquals(sample(), original)
        val duplicate = sample()
        assertFalse(f.flow.review(epoch, duplicate))
        assertTrue(duplicate.all { it == 0.toByte() })
        assertTrue(f.attached.isEmpty())
        f.flow.usePhoto(epoch)
        f.flow.usePhoto(epoch)
        f.flow.close()
        assertTrue(f.preferences.isEmpty())
        assertArrayEquals(sample(), f.attached.single())
        assertTrue(original.all { it == 0.toByte() })
        assertEquals(Phase.Closed, f.phase)
        assertEquals(1, f.closes)
    }

    @Test fun rejectedOrReentrantUseRetainsPristineBytesUntilAcceptance() {
        val f = Fixture()
        f.open()
        val original = f.review()
        val token = f.epoch
        f.accept = { copy ->
            assertNotSame(copy, original)
            assertArrayEquals(sample(), copy)
            f.flow.usePhoto(token)
            f.flow.retry(token)
            f.flow.close()
            copy.fill(0)
            false
        }
        f.flow.usePhoto(token)
        assertEquals(1, f.attached.size)
        assertTrue(f.flow.state.rejected)
        assertEquals(Phase.Review, f.phase)
        assertEquals(0, f.closes)
        assertArrayEquals(sample(), original)
        f.accept = { true }
        f.flow.usePhoto(token)
        assertArrayEquals(sample(), f.attached.last())
        assertEquals(2, f.attached.size)
        assertEquals(1, f.closes)
        assertEquals(Phase.Closed, f.phase)
    }

    @Test fun retakeErasesOriginalAndRetiresOldControlsAndErrors() {
        val f = Fixture()
        f.open()
        val stale = f.epoch
        val original = f.review()
        f.flow.retry(stale)
        assertEquals(Phase.Opening, f.phase)
        assertTrue(original.all { it == 0.toByte() })
        f.flow.ready(stale, Lens.demo(true))
        f.flow.fail(stale)
        assertEquals(Phase.Opening, f.phase)
        f.flow.ready(f.epoch, Lens.demo(false))
        f.flow.zoom(stale, 5f)
        f.flow.switchLens(stale)
        f.flow.cycleFlash(stale)
        assertFalse(f.flow.shutter(stale))
        assertEquals(1f, f.flow.state.zoom, 0f)
        assertTrue(f.preferences.isEmpty())
        f.review()
        f.flow.usePhoto(stale)
        assertTrue(f.attached.isEmpty())
        f.flow.close()
        assertTrue(f.attached.isEmpty())
    }

    @Test fun lensSwitchRestoresRearFlashButIgnoresEarlierPreviewEvents() {
        val f = Fixture(initial = "on")
        f.open()
        f.flow.zoom(f.epoch, 3f)
        f.flow.toggleGrid(f.epoch)
        val back = f.epoch
        f.flow.switchLens(back)
        assertEquals(Phase.Opening, f.phase)
        f.flow.fail(back)
        f.flow.ready(back, Lens.demo(false))
        assertEquals(Phase.Opening, f.phase)
        f.flow.ready(f.epoch, Lens.demo(true))
        assertEquals(Flash.Off, f.flow.state.activeFlash)
        assertEquals(Flash.On, f.flow.state.flash)
        assertEquals(1f, f.flow.state.zoom, 0f)
        assertTrue(f.flow.state.grid)
        assertFalse(f.flow.shutter(back))
        f.flow.switchLens(f.epoch)
        f.flow.ready(f.epoch, Lens.demo(false).copy(canSwitch = false))
        assertEquals(Flash.On, f.flow.state.activeFlash)
        f.flow.switchLens(f.epoch)
        assertEquals(Phase.Live, f.phase)
        assertFalse(f.flow.state.front)
        assertTrue(f.preferences.isEmpty())
    }

    @Test fun focusLossAtEverySensitiveBoundaryRetiresAndDropsLateData() {
        for (phase in listOf(Phase.Opening, Phase.Live, Phase.Capturing, Phase.Developing, Phase.Review)) {
            val f = Fixture()
            f.flow.foregroundChanged()
            val token = f.epoch
            val bytes = sample()
            if (phase != Phase.Opening) f.flow.ready(token, Lens.demo(false))
            if (phase in listOf(Phase.Capturing, Phase.Developing, Phase.Review)) f.flow.shutter(token)
            if (phase == Phase.Developing || phase == Phase.Review) f.flow.develop(token)
            if (phase == Phase.Review) f.flow.review(token, bytes)
            assertEquals(phase, f.phase)
            val before = f.releases
            f.focused = false
            f.flow.lostFocus()
            assertEquals(before + 1, f.releases)
            assertEquals(Phase.Paused, f.phase)
            if (phase == Phase.Review) assertTrue(bytes.all { it == 0.toByte() })
            f.focused = true
            f.flow.foregroundChanged()
            f.flow.ready(token, Lens.demo(false))
            f.flow.develop(token)
            assertFalse(f.flow.review(token, bytes))
            f.flow.usePhoto(token)
            assertTrue(bytes.all { it == 0.toByte() })
            assertEquals(Phase.Paused, f.phase)
            assertTrue(f.attached.isEmpty())
            f.flow.retry(f.epoch)
            assertEquals(Phase.Opening, f.phase)
        }
    }

    @Test fun changedOwnerFailsClosedBeforeAndAfterExternalCallbacks() {
        val stale = Fixture()
        stale.open()
        val image = stale.review()
        stale.current = false
        stale.flow.usePhoto(stale.epoch)
        assertEquals(Phase.Closed, stale.phase)
        assertTrue(image.all { it == 0.toByte() })
        assertTrue(stale.attached.isEmpty())

        val during = Fixture()
        during.open()
        during.review()
        during.accept = { during.current = false; true }
        during.flow.usePhoto(during.epoch)
        assertEquals(Phase.Closed, during.phase)
        assertEquals(0, during.closes)

        val flash = Fixture()
        flash.open()
        flash.flashAction = { flash.current = false }
        flash.flow.cycleFlash(flash.epoch)
        assertEquals(Phase.Closed, flash.phase)
        assertEquals(0, flash.closes)
    }

    @Test fun permissionRevocationFencesCaptureReviewAndFallback() {
        val f = Fixture()
        f.open()
        f.granted = false
        assertFalse(f.flow.shutter(f.epoch))
        f.flow.systemCamera(f.epoch)
        assertEquals(0, f.systems)
        assertEquals(Phase.Denied, f.phase)
        f.granted = true
        f.flow.requestPermission(f.epoch) { fail("Already granted") }
        f.flow.ready(f.epoch, Lens.demo(true))
        val data = f.review()
        f.granted = false
        f.flow.usePhoto(f.epoch)
        assertTrue(f.attached.isEmpty())
        assertTrue(data.all { it == 0.toByte() })
        assertEquals(Phase.Denied, f.phase)
    }

    @Test fun fallbackReleasesBeforeHandoffAndRechecksOwnershipAndPermission() {
        val f = Fixture()
        f.open()
        val before = f.releases
        val token = f.epoch
        f.flow.systemCamera(token)
        f.flow.systemCamera(token)
        assertEquals(before + 1, f.releases)
        assertEquals(1, f.systems)
        assertEquals(0, f.closes)
        assertEquals(Phase.Closed, f.phase)
        for (case in 0..2) {
            val other = Fixture()
            other.open()
            other.flow.fail(other.epoch)
            other.releaseAction = {
                when (case) {
                    0 -> other.current = false
                    1 -> other.granted = false
                    else -> other.focused = false
                }
            }
            other.flow.systemCamera(other.epoch)
            assertEquals(0, other.systems)
            val expected = when (case) {
                0 -> Phase.Closed
                1 -> Phase.Denied
                else -> Phase.Paused
            }
            assertEquals(expected, other.phase)
        }
    }

    @Test fun malformedPhotoIsErasedAndRetryDoesNotReplayAnOldResult() {
        val f = Fixture()
        f.open()
        val epoch = f.epoch
        f.flow.shutter(epoch)
        f.flow.develop(epoch)
        val data = byteArrayOf(1, 2, 3)
        assertFalse(f.flow.review(epoch, data))
        assertTrue(data.all { it == 0.toByte() })
        assertEquals(Phase.Failed, f.phase)
        f.flow.retry(f.epoch)
        f.flow.fail(epoch)
        assertEquals(Phase.Opening, f.phase)
        f.flow.dispose()
        f.flow.dispose()
        assertTrue(f.attached.isEmpty())
        assertEquals(0, f.closes)
    }

    companion object {
        private fun sample() = byteArrayOf(-1, -40, -1, -32, 5, 14, 23, -1, -39)
    }
}
