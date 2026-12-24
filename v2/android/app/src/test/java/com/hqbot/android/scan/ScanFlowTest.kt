package com.hqbot.android.scan

import org.junit.Assert.*
import org.junit.Test

class ScanFlowTest {
    private class Feed(private val released: () -> Unit = {}) : CameraFeed {
        var starts = 0
        var closes = 0
        val lights = mutableListOf<Boolean>()
        val taps = mutableListOf<ScanPoint>()
        override fun start() { starts++ }
        override fun close() { closes++; released() }
        override fun light(enabled: Boolean) { lights += enabled }
        override fun focus(point: ScanPoint) { taps += point }
    }

    private class Host(val demo: Boolean = false, var granted: Boolean = true) {
        var owner = true
        var foreground = true
        var closes = 0
        var launches = 0
        var accepts: (String) -> Boolean = { true }
        val submitted = mutableListOf<String>()
        val flow = ScanFlow(
            demo,
            current = { owner }, foreground = { foreground },
            permission = { check(!demo); granted },
            onCode = { submitted += it; accepts(it) },
            onClose = { closes++ }
        )
        val epoch get() = flow.state.epoch
        val phase get() = flow.state.phase

        fun live(feed: Feed = Feed(), controls: Boolean = true): Feed {
            flow.reconcile()
            assertEquals(ScanPhase.Opening, phase)
            flow.attach(epoch, feed)
            flow.ready(epoch, controls, controls)
            assertEquals(ScanPhase.Live, phase)
            return feed
        }

        fun prompt(): Long {
            flow.useCamera(epoch)
            assertEquals(ScanPhase.Asking, phase)
            flow.launch(epoch) { launches++ }
            return epoch
        }

        fun pick(): Long {
            flow.choosePhoto(epoch)
            assertEquals(ScanPhase.Picking, phase)
            flow.launch(epoch) { launches++ }
            return epoch
        }
    }

    @Test fun permissionRequiresIntentARealGrantAndTheFocusedWindow() {
        val h = Host(granted = false)
        h.foreground = false
        h.flow.reconcile()
        assertEquals(ScanPhase.Waiting, h.phase)
        h.foreground = true
        h.flow.reconcile()
        assertEquals(ScanPhase.Permission, h.phase)
        val first = h.prompt()
        h.flow.launch(first) { fail() }
        h.flow.permissionReturned(first, true)
        assertEquals(ScanPhase.Denied, h.phase)
        val second = h.prompt()
        h.foreground = false
        h.flow.pause()
        h.granted = true
        h.flow.permissionReturned(second, true)
        h.flow.permissionReturned(second, false)
        assertEquals(ScanPhase.Asking, h.phase)
        h.foreground = true
        h.flow.reconcile()
        assertEquals(ScanPhase.Opening, h.phase)
        assertEquals(2, h.launches)
    }

    @Test fun stoppedPromptAndLateCameraEventsCannotReviveAnAttempt() {
        val h = Host(granted = false)
        h.flow.reconcile()
        val retired = h.prompt()
        h.flow.pause(stopped = true)
        assertEquals(ScanPhase.Paused, h.phase)
        val next = h.prompt()
        h.granted = true
        h.flow.permissionReturned(retired, true)
        assertEquals(ScanPhase.Asking, h.phase)
        h.flow.permissionReturned(next, false)
        assertEquals(ScanPhase.Denied, h.phase)
        h.flow.useCamera(h.epoch)
        val camera = h.epoch
        h.flow.close()
        val late = Feed()
        h.flow.attach(camera, late)
        h.flow.ready(camera, true, true)
        h.flow.cameraFailed(camera)
        h.flow.decoded(camera, QrRead.Code("late"))
        assertEquals(0, late.starts)
        assertEquals(1, late.closes)
        assertEquals(ScanPhase.Closed, h.phase)
        assertTrue(h.submitted.isEmpty())
        assertEquals(1, h.closes)
    }

    @Test fun blurReleasesTorchAndRequiresAnExplicitResumeWithFreshCallbacks() {
        val h = Host()
        val camera = h.live()
        val old = h.epoch
        h.flow.light(old, true)
        h.flow.light(old, true)
        h.flow.focus(old, ScanPoint.Center)
        assertEquals(listOf(true), camera.lights)
        assertEquals(listOf(ScanPoint.Center), camera.taps)
        h.foreground = false
        h.flow.pause()
        h.flow.pause(stopped = true)
        h.foreground = true
        h.flow.reconcile()
        assertEquals(1, camera.closes)
        assertEquals(ScanPhase.Paused, h.phase)
        assertFalse(h.flow.state.torch)
        h.flow.useCamera(h.epoch)
        val fresh = h.live(controls = false)
        h.flow.decoded(old, QrRead.Code("old"))
        h.flow.cameraFailed(old)
        h.flow.detach(camera)
        h.flow.light(h.epoch, true)
        h.flow.focus(h.epoch, ScanPoint.Center)
        assertTrue(fresh.lights.isEmpty())
        assertTrue(fresh.taps.isEmpty())
        assertTrue(h.submitted.isEmpty())
        assertEquals(ScanPhase.Live, h.phase)
        h.flow.detach(fresh)
        assertEquals(1, fresh.closes)
        assertEquals(ScanPhase.Paused, h.phase)
    }

    @Test fun revokedPermissionBlocksDeliveryEvenBeforeALifecycleNotification() {
        val h = Host()
        val camera = h.live()
        h.granted = false
        h.flow.decoded(h.epoch, QrRead.Code("late"))
        assertTrue(h.submitted.isEmpty())
        assertEquals(ScanPhase.Denied, h.phase)
        assertEquals(1, camera.closes)
        assertFalse(h.flow.state.hasTorch)
    }

    @Test fun releasePrecedesHostValidationAndDuplicateFramesCannotReenter() {
        val h = Host()
        val camera = h.live()
        val first = h.epoch
        h.accepts = {
            assertEquals(1, camera.closes)
            h.flow.decoded(first, QrRead.Code("reentrant"))
            false
        }
        h.flow.decoded(first, QrRead.Missing)
        assertEquals(ScanPhase.Live, h.phase)
        h.flow.decoded(first, QrRead.Code("sample"))
        h.flow.decoded(first, QrRead.Code("sample"))
        assertEquals(listOf("sample"), h.submitted)
        assertEquals(ScanPhase.Invalid, h.phase)
        assertEquals(0, h.closes)
        h.flow.useCamera(h.epoch)
        val next = h.live()
        h.accepts = { true }
        h.flow.decoded(first, QrRead.Code("old"))
        h.flow.decoded(h.epoch, QrRead.Code("sample"))
        h.flow.close()
        h.flow.dispose()
        assertEquals(ScanPhase.Closed, h.phase)
        assertEquals(listOf("sample", "sample"), h.submitted)
        assertEquals(1, next.closes)
        assertEquals(1, h.closes)
    }

    @Test fun malformedAndAmbiguousInputNeverReachesTheParent() {
        for (read in listOf(
            QrRead.Multiple, QrRead.Invalid, QrRead.Unreadable,
            QrRead.Code("   "), QrRead.Code("z".repeat(16_385)), QrRead.Code("\uD800")
        )) {
            val h = Host()
            val camera = h.live()
            h.flow.decoded(h.epoch, read)
            assertEquals(1, camera.closes)
            assertFalse(h.flow.state.camera)
            assertTrue(h.submitted.isEmpty())
            assertEquals(0, h.closes)
        }
    }

    @Test fun ownerLossDuringCaptureOrReleaseNeverCallsIntoTheNextForm() {
        for (onRelease in listOf(false, true)) {
            val h = Host()
            val camera = h.live(Feed { if (onRelease) h.owner = false })
            if (!onRelease) h.owner = false
            h.flow.decoded(h.epoch, QrRead.Code("fictional"))
            h.owner = true
            h.flow.reconcile()
            h.flow.close()
            assertEquals(1, camera.closes)
            assertEquals(ScanPhase.Closed, h.phase)
            assertEquals(0, h.closes)
            assertTrue(h.submitted.isEmpty())
        }
    }

    @Test fun pickerRequiresNoCameraGrantAndWaitsForResumeBeforeOpeningTheImage() {
        val h = Host(granted = false)
        h.flow.reconcile()
        val picker = h.pick()
        h.foreground = false
        h.flow.pause(stopped = true)
        val image = Feed()
        h.flow.picked(picker) { image }
        h.flow.picked(picker) { throw AssertionError("Duplicate result") }
        assertEquals(0, image.starts)
        h.foreground = true
        h.flow.reconcile()
        assertEquals(ScanPhase.Reading, h.phase)
        assertEquals(1, image.starts)
        h.flow.decoded(h.epoch, QrRead.Code("fictional"))
        assertEquals(1, image.closes)
        assertEquals(listOf("fictional"), h.submitted)
        assertEquals(1, h.closes)
    }

    @Test fun anAlreadyDisposedOwnerCannotKeepAStalledFeedAlive() {
        var disposed = false
        val flow = ScanFlow(
            demo = false, current = { check(!disposed); true },
            foreground = { true }, permission = { true },
            onCode = { throw AssertionError("Stale code") }, onClose = { fail() }
        )
        flow.reconcile()
        val feed = Feed()
        flow.attach(flow.state.epoch, feed)
        disposed = true
        flow.reconcile()
        assertEquals(ScanPhase.Closed, flow.state.phase)
        assertEquals(1, feed.closes)
    }

    @Test fun switchingSourcesCancelsCameraAndEpochGuardsBothDirections() {
        val h = Host()
        val camera = h.live()
        val cameraEpoch = h.epoch
        val picker = h.pick()
        assertEquals(1, camera.closes)
        h.flow.decoded(cameraEpoch, QrRead.Code("old frame"))
        val image = Feed()
        h.flow.picked(picker) { image }
        val photoEpoch = h.epoch
        h.foreground = false
        h.flow.pause()
        assertEquals(1, image.closes)
        h.foreground = true
        val nextPicker = h.pick()
        h.flow.picked(picker) { throw AssertionError("Stale picker") }
        h.flow.picked(nextPicker) { Feed() }
        h.flow.decoded(photoEpoch, QrRead.Code("old image"))
        assertEquals(ScanPhase.Reading, h.phase)
        h.flow.decoded(h.epoch, QrRead.Missing)
        assertEquals(ScanPhase.Missing, h.phase)
        assertTrue(h.flow.state.photoFailure)
        assertTrue(h.submitted.isEmpty())
        h.flow.picked(h.pick(), null)
        assertEquals(ScanPhase.Missing, h.phase)
        assertTrue(h.flow.state.photoFailure)
    }

    @Test fun cancellingThePickerKeepsTheOriginalChoiceAndNeverRestartsCameraOrTorch() {
        val first = Host(granted = false)
        first.flow.reconcile()
        first.flow.picked(first.pick(), null)
        assertEquals(ScanPhase.Permission, first.phase)
        val live = Host()
        val camera = live.live()
        live.flow.light(live.epoch, true)
        live.flow.picked(live.pick(), null)
        live.flow.reconcile()
        assertEquals(ScanPhase.Paused, live.phase)
        assertEquals(1, camera.starts)
        assertEquals(1, camera.closes)
        assertFalse(live.flow.state.torch)
    }

    @Test fun stalePendingSelectionAndFailedLaunchAreRecoverableWithoutOpeningAnything() {
        val h = Host(granted = false)
        h.flow.reconcile()
        h.flow.choosePhoto(h.epoch)
        h.flow.launch(h.epoch) { throw IllegalStateException() }
        assertEquals(ScanPhase.PhotoError, h.phase)
        val picker = h.pick()
        h.foreground = false
        h.flow.picked(picker) { throw AssertionError("No access after owner change") }
        h.owner = false
        h.foreground = true
        h.flow.reconcile()
        assertEquals(ScanPhase.Closed, h.phase)
        assertTrue(h.submitted.isEmpty())
    }

    @Test fun demoHasNoHardwarePermissionOrPickerPathAndUsesOnlyTheFictionalSample() {
        val h = Host(demo = true)
        h.flow.reconcile()
        val epoch = h.epoch
        val camera = Feed()
        h.flow.attach(epoch, camera)
        h.flow.choosePhoto(epoch)
        h.flow.useCamera(epoch)
        h.flow.launch(epoch) { fail() }
        h.flow.decoded(epoch, QrRead.Code("ignored"))
        assertEquals(ScanPhase.Sample, h.phase)
        assertEquals(0, camera.starts)
        assertTrue(h.submitted.isEmpty())
        h.accepts = { throw IllegalArgumentException() }
        h.flow.sample(epoch)
        assertEquals(ScanPhase.Invalid, h.phase)
        h.flow.sample(epoch)
        h.accepts = { true }
        h.flow.sample(h.epoch)
        val sample = "hermes://connect?url=https%3A%2F%2Fstudio.example.test"
        assertEquals(listOf(sample, sample), h.submitted)
        assertEquals(ScanPhase.Closed, h.phase)
        assertEquals(1, h.closes)
    }
}
