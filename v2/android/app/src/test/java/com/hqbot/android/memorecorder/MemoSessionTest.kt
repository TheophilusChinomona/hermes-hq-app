package com.hqbot.android.memorecorder

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

/** Only synthetic PCM, a manual clock and main-thread callbacks. No Android context or devices. */
class MemoSessionTest {
    @Test fun optionalSendNeedsAVisibleRecipientAndAnUninterruptedTake() {
        for (reason in listOf("hidden", "short", "interrupted", "lost owner", "permission", "cancel", "lock",
            "near lock", "not ready", "background", "valid")) {
            val f = Fixture()
            var current = true
            var sends = 0
            val release = MemoRelease("Maple", { current }) { _, _ -> error("No transport in this test") }
            val hold = MemoHold(release)
            hold.attach(f.session) { epoch, target ->
                assertEquals(f.id, epoch)
                assertTrue(f.state.canReview)
                assertSame(release, target)
                sends++
            }
            f.session.started(f.id)
            assertEquals("Maple", hold.recipient)
            if (reason != "hidden") hold.showedRecipient()
            f.capture(ShortArray(if (reason == "short") 8 else MEMO_RATE))
            when (reason) {
                "lost owner" -> f.owns = false
                "permission" -> f.granted = false
                "cancel" -> hold.move(MemoDrag.Cancel)
                "lock" -> hold.move(MemoDrag.Lock)
                "near lock" -> hold.move(MemoDrag.NearLock)
                "not ready" -> current = false
                "background" -> f.foreground = false
            }
            hold.finish(interrupted = reason == "interrupted")
            hold.finish()
            assertEquals(reason, if (reason == "valid") 1 else 0, sends)
            assertNull(hold.recipient)
        }
    }

    @Test fun releaseNeverUsesAnEarlierTakeAfterARetake() {
        val f = Fixture()
        val hold = MemoHold(MemoRelease("Maple", { true }) { _, _ -> false })
        hold.attach(f.session) { _, _ -> fail("Unexpected submission") }
        f.session.started(f.id)
        hold.showedRecipient()
        f.capture(ShortArray(MEMO_RATE))
        f.session.discard(f.id, DiscardAction.Retake)
        f.record(held = true)
        f.capture(ShortArray(MEMO_RATE))
        hold.finish()
        assertTrue(f.state.held)
    }

    @Test fun composerHoldAlwaysReviewsOnLiftEvenDuringTheFirstSecond() {
        val f = Fixture()
        val hold = MemoHold()
        hold.attach(f.session)
        f.session.started(f.id)
        f.capture(shortArrayOf(4, 2, 1, 3))
        hold.finish()
        assertEquals(MemoPhase.Review, f.state.phase)
        assertFalse(f.state.streaming)
        assertEquals(4, f.state.frames)
        assertEquals(1, f.stops)
        assertEquals(0, f.closes)
        hold.finish()
        hold.attach(f.session)
        assertEquals(1, f.stops)
    }

    @Test fun releaseBeforeCompositionAndDuringSetupNeverLeavesTheMicrophoneOn() {
        val f = Fixture()
        MemoHold().apply { finish(); attach(f.session) }
        assertEquals(0, f.permissionChecks)
        assertEquals(1, f.closes)
        val next = Fixture()
        val hold = MemoHold()
        hold.attach(next.session)
        val token = next.id
        hold.finish()
        next.session.started(token)
        assertEquals(MemoPhase.Ready, next.state.phase)
        assertEquals(MemoNotice.Empty, next.state.notice)
        assertFalse(next.state.streaming)
        assertEquals(1, next.stops)
    }

    @Test fun composerSwipeToCancelClearsTheAudioAndDismisses() {
        val f = Fixture(true)
        val hold = MemoHold()
        hold.attach(f.session)
        hold.move(MemoDrag.Cancel)
        hold.finish()
        assertEquals(1, f.closes)
        assertEquals(0, f.state.frames)
        assertEquals(MemoPhase.Closed, f.state.phase)
    }

    @Test fun explicitSlideLockSurvivesFingerLiftAndStillRequiresReview() {
        for (before in listOf(false, true)) {
            val f = Fixture(true)
            val hold = MemoHold()
            if (before) hold.move(MemoDrag.Lock)
            hold.attach(f.session)
            if (!before) hold.move(MemoDrag.Lock)
            hold.move(MemoDrag.Cancel)
            hold.finish()
            assertEquals(MemoPhase.Locked, f.state.phase)
            f.session.stop(f.id)
            assertTrue(f.state.canReview)
            assertEquals(0, f.closes)
        }
    }

    @Test fun aHoldCannotStartAnotherSessionOrBypassRevokedPermission() {
        val f = Fixture()
        f.granted = false
        val hold = MemoHold()
        hold.attach(f.session)
        assertEquals(MemoNotice.Denied, f.state.notice)
        f.granted = true
        hold.attach(f.session)
        assertFalse(f.state.streaming)
        val next = Fixture(true)
        hold.attach(next.session)
        assertEquals(MemoPhase.Ready, next.state.phase)
        hold.finish()
        assertFalse(next.state.streaming)
    }

    @Test fun interruptedHoldPreservesReviewAndLateEventsCannotStopARetake() {
        val f = Fixture(true)
        val hold = MemoHold()
        hold.attach(f.session)
        hold.finish(interrupted = true)
        assertEquals(MemoNotice.Interrupted, f.state.notice)
        assertTrue(f.state.canReview)
        f.session.discard(f.id, DiscardAction.Retake)
        val other = MemoHold()
        other.attach(f.session)
        f.session.interrupt()
        f.session.discard(f.id, DiscardAction.Retake)
        f.begin(true)
        other.move(MemoDrag.Cancel)
        other.finish()
        assertTrue(f.state.held)
        assertEquals(MemoDrag.Hold, f.state.drag)
        assertEquals(MemoPhase.Holding, f.state.phase)
    }

    private class Fixture(val demo: Boolean = false) {
        var owns = true
        var foreground = true
        var granted = true
        var permissionChecks = 0
        var prompt: Long? = null
        var clock = 0L
        var stops = 0
        var closes = 0
        var available: (Boolean) -> Boolean = { true }
        val session = MemoSession(
            demo, current = { owns }, foreground = { foreground },
            permitted = { permissionChecks++; granted }, now = { clock },
            stopAudio = { stops++ }, onClose = { closes++ }, audioAvailable = { available(it) }
        )
        val state get() = session.state
        val id get() = state.epoch

        fun begin(held: Boolean = false) = session.begin(id, held) { prompt = it }

        fun record(held: Boolean = false): Long {
            val token = checkNotNull(begin(held))
            if (!demo) session.started(token)
            return token
        }

        fun capture(input: ShortArray) = session.captured(id, input, input.size)

        fun review() {
            record()
            if (!demo) capture(shortArrayOf(-1, 0, 1, 2))
            session.stop(id)
            assertEquals(MemoPhase.Review, state.phase)
        }
    }

    @Test fun occupiedOrUnknownAudioStopsBeforeCaptureAndNeverStartsOnRecovery() {
        val f = Fixture()
        val attempt = checkNotNull(f.begin())
        f.available = { error("Audio service unavailable") }
        assertFalse(f.session.checkAudio(attempt))
        assertEquals(MemoNotice.Busy, f.state.notice)
        assertEquals(MemoPhase.Ready, f.state.phase)
        assertEquals(1, f.stops)
        f.available = { true }
        f.session.started(attempt)
        assertFalse(f.session.checkAudio(attempt))
        assertFalse(f.state.streaming)
    }

    @Test fun mutedCaptureRetainsTheTakeAndPlaybackDoesNotRequireAnActiveMicrophone() {
        val f = Fixture()
        val initial = f.record()
        f.capture(shortArrayOf(10, 20, -2, 4, 10))
        f.available = { capturing -> !capturing }
        assertFalse(f.session.checkAudio(initial))
        assertEquals(MemoNotice.Interrupted, f.state.notice)
        assertEquals(MemoPhase.Review, f.state.phase)
        assertEquals(5, f.state.frames)
        f.session.togglePlayback(f.id)
        assertFalse(f.session.checkAudio(initial))
        assertTrue(f.session.checkAudio(f.id))
        f.available = { false }
        assertFalse(f.session.checkAudio(f.id))
        assertFalse(f.state.playing)
        assertEquals(5, f.state.frames)
    }

    @Test fun sampleDoesNotQueryPlatformAudio() {
        val f = Fixture(demo = true)
        var checked = false
        f.available = { checked = true; false }
        assertTrue(f.session.checkAudio(f.record()))
        assertFalse(checked)
    }

    @Test fun initialStateAndPermissionResponsesNeverOpenTheMicrophone() {
        val f = Fixture()
        assertEquals(MemoPhase.Ready, f.state.phase)
        assertEquals(0, f.permissionChecks)
        f.granted = false
        assertNull(f.begin(held = true))
        val first = checkNotNull(f.prompt)
        assertEquals(MemoPhase.Asking, f.state.phase)
        assertNull(f.begin())
        f.foreground = false
        f.session.interrupt()
        f.session.permissionResult(first, false)
        assertEquals(MemoNotice.Denied, f.state.notice)
        f.foreground = true
        assertNull(f.begin())
        val second = checkNotNull(f.prompt)
        f.granted = true
        f.session.permissionResult(first, true)
        assertEquals(MemoPhase.Asking, f.state.phase)
        f.session.permissionResult(second, true)
        assertEquals(MemoPhase.Ready, f.state.phase)
        assertEquals(MemoNotice.Granted, f.state.notice)
        assertFalse(f.state.streaming)
        assertEquals(0, f.stops)
        assertNotNull(f.begin())
    }

    @Test fun deniedLauncherAndLostOwnerFailClosed() {
        val f = Fixture()
        f.granted = false
        assertNull(f.session.begin(f.id, false) { error("Unavailable") })
        assertEquals(MemoNotice.Denied, f.state.notice)
        f.begin()
        val prompt = checkNotNull(f.prompt)
        f.owns = false
        f.session.permissionResult(prompt, true)
        assertEquals(MemoPhase.Closed, f.state.phase)
        assertNull(f.begin())
        assertEquals(0, f.closes)
    }

    @Test fun slideThresholdsRespectNarrowWidthsAndCancellationWinsDiagonals() {
        assertEquals(MemoDrag.Hold, memoDrag(200f, -69.9f, -39.9f))
        assertEquals(MemoDrag.Cancel, memoDrag(200f, -70f, 0f))
        assertEquals(MemoDrag.Cancel, memoDrag(600f, -120f, -100f))
        assertEquals(MemoDrag.NearLock, memoDrag(600f, -119f, -40f))
        assertEquals(MemoDrag.Lock, memoDrag(600f, 0f, -72f))
        val f = Fixture()
        val id = f.record(held = true)
        f.session.move(id, MemoDrag.Cancel)
        f.session.move(id, MemoDrag.Hold)
        f.session.move(id, MemoDrag.Lock)
        f.session.release(id)
        assertEquals(MemoPhase.Locked, f.state.phase)
        assertFalse(f.state.held)
        assertEquals(0, f.stops)
    }

    @Test fun holdClockStartsAtMicrophoneConfirmationAndReleaseOnlyReviews() {
        for (elapsed in listOf(999L, 1_000L)) {
            val f = Fixture()
            val token = checkNotNull(f.begin(held = true))
            f.clock = 2_000
            f.session.started(token)
            f.capture(shortArrayOf(42))
            f.clock += elapsed
            f.session.release(token)
            val locked = elapsed < 1_000
            assertEquals(if (locked) MemoPhase.Locked else MemoPhase.Review, f.state.phase)
            assertEquals(if (locked) 0 else 1, f.stops)
            assertEquals(0, f.closes)
        }
    }

    @Test fun releasingDuringStartupLocksButSlidingLeftRetiresDelayedStarts() {
        val f = Fixture()
        val tap = checkNotNull(f.begin(held = true))
        f.session.release(tap)
        f.session.started(tap)
        assertEquals(MemoPhase.Locked, f.state.phase)
        f.session.discard(tap, DiscardAction.Retake)
        val cancel = checkNotNull(f.begin(held = true))
        f.session.move(cancel, MemoDrag.Cancel)
        f.session.release(cancel)
        f.session.started(cancel)
        assertEquals(MemoPhase.Ready, f.state.phase)
        assertEquals(2, f.stops)
        assertEquals(0, f.closes)
    }

    @Test fun pointerCancellationAndAudioFailureCannotRestartOrAccept() {
        val f = Fixture()
        val token = f.record(held = true)
        f.capture(shortArrayOf(10, 20, 30))
        f.session.release(token, canceled = true)
        assertEquals(MemoNotice.Interrupted, f.state.notice)
        assertEquals(MemoPhase.Review, f.state.phase)
        f.session.discard(f.id, DiscardAction.Retake)
        val next = checkNotNull(f.begin())
        f.session.interrupt(MemoNotice.Busy)
        f.session.started(next)
        assertEquals(MemoPhase.Ready, f.state.phase)
        assertEquals(MemoNotice.Busy, f.state.notice)
        assertEquals(2, f.stops)
        assertFalse(f.state.streaming)
        assertEquals(0, f.closes)
    }

    @Test fun pauseAndResumeConcatenateExactSamplesAndIgnoreStaleInput() {
        val f = Fixture()
        val first = f.record()
        f.capture(shortArrayOf(1, 2))
        f.session.pause(first)
        assertEquals(1, f.stops)
        assertEquals(MemoPhase.Paused, f.state.phase)
        f.granted = false
        assertNull(f.begin())
        f.granted = true
        f.session.permissionResult(checkNotNull(f.prompt), true)
        assertEquals(MemoPhase.Paused, f.state.phase)
        val next = f.record()
        f.session.captured(first, shortArrayOf(999), 1)
        f.session.stop(first)
        f.capture(shortArrayOf(3, 4))
        f.session.stop(next)
        assertEquals(2, f.stops)
        assertEquals(4, f.state.frames)
        assertEquals(48, f.state.levels.size)
        f.session.togglePlayback(f.id)
        val scratch = ShortArray(4)
        assertEquals(4, f.session.previewSamples(f.id, 0, scratch))
        assertArrayEquals(shortArrayOf(1, 2, 3, 4), scratch)
    }

    @Test fun lockOrFocusLossStopsCaptureAndPlaybackWithoutAutomaticResume() {
        val f = Fixture()
        val token = f.record()
        f.capture(ShortArray(2_000) { 5 })
        f.foreground = false
        assertFalse(f.session.streamValid(token))
        assertEquals(MemoPhase.Review, f.state.phase)
        assertEquals(MemoNotice.Interrupted, f.state.notice)
        assertEquals(1, f.stops)
        f.session.togglePlayback(f.id)
        assertFalse(f.state.playing)
        f.foreground = true
        assertFalse(f.session.streamValid(token))
        assertFalse(f.state.playing)
        f.session.togglePlayback(f.id)
        val play = f.id
        f.session.played(play, 650)
        f.session.interrupt()
        f.session.played(play, 999)
        assertEquals(2, f.stops)
        assertEquals(650, f.state.position)
        assertFalse(f.state.playing)
        assertEquals(0, f.closes)
    }

    @Test fun permissionRevocationStopsInputAndTheLastReadIsIgnored() {
        val f = Fixture()
        f.record()
        f.capture(shortArrayOf(6, 7))
        f.granted = false
        f.capture(shortArrayOf(8, 9))
        assertEquals(MemoPhase.Review, f.state.phase)
        assertEquals(MemoNotice.Denied, f.state.notice)
        assertEquals(2, f.state.frames)
        assertEquals(1, f.stops)
    }

    @Test fun backgroundAndOwnerGuardsAlsoCoverPendingStartupAndLiveReads() {
        val f = Fixture()
        f.foreground = false
        assertNull(f.begin())
        assertEquals(0, f.permissionChecks)
        f.foreground = true
        val opening = checkNotNull(f.begin())
        f.foreground = false
        f.session.started(opening)
        assertFalse(f.state.capturing)
        assertEquals(1, f.stops)
        f.foreground = true
        val active = f.record()
        f.capture(shortArrayOf(10, 20))
        f.owns = false
        f.capture(shortArrayOf(30))
        f.owns = true
        f.session.started(active)
        assertEquals(MemoPhase.Closed, f.state.phase)
        assertEquals(0, f.state.frames)
        assertEquals(2, f.stops)
        assertEquals(0, f.closes)
    }

    @Test fun ownerLossPurgesTheTakeAndInvalidatesEveryOldAction() = runBlocking {
        val f = Fixture()
        f.review()
        f.session.togglePlayback(f.id)
        val id = f.id
        f.owns = false
        assertEquals(0, f.session.previewSamples(id, 0, ShortArray(4)))
        f.owns = true
        f.session.add(id) { _, _ -> throw AssertionError("Handoff after switching chats") }
        f.session.dispose()
        assertEquals(MemoPhase.Closed, f.state.phase)
        assertEquals(0, f.state.frames)
        assertTrue(f.state.levels.isEmpty())
        assertEquals(2, f.stops)
        assertEquals(0, f.closes)
    }

    @Test fun demoIsSilentAndInteractiveWithoutAnyPermissionChecks() = runBlocking {
        val f = Fixture(demo = true)
        f.granted = false
        val id = f.record(held = true)
        f.session.release(id)
        f.session.demoTick(id, MEMO_RATE)
        f.capture(shortArrayOf(12, 34, 56))
        f.session.pause(id)
        val paused = f.state.frames
        f.session.demoTick(id, MEMO_RATE)
        assertEquals(paused, f.state.frames)
        f.record()
        f.session.demoTick(f.id, MEMO_RATE)
        f.session.stop(f.id)
        assertEquals(paused + MEMO_RATE, f.state.frames)
        assertTrue(f.state.levels.distinct().size > 3)
        f.session.togglePlayback(f.id)
        assertEquals(0, f.session.previewSamples(f.id, 0, ShortArray(10)))
        f.session.played(f.id, 800)
        assertEquals(800, f.state.position)
        var offered: ByteArray? = null
        f.session.add(f.id) { bytes, type ->
            assertEquals("audio/wav", type)
            assertFalse(f.state.playing)
            offered = bytes
            true
        }
        assertEquals(0, f.permissionChecks)
        assertNull(f.prompt)
        val wav = checkNotNull(offered)
        assertEquals(44 + 2 * (paused + MEMO_RATE), wav.size)
        assertTrue((44 until wav.size).all { wav[it] == 0.toByte() })
        assertEquals(1, f.closes)
    }

    @Test fun anArmedSlideLeftStillCancelsWhenTheTakeReachesItsLimit() {
        val f = Fixture(demo = true)
        val id = f.record(held = true)
        f.session.move(id, MemoDrag.Cancel)
        f.session.demoTick(id, Int.MAX_VALUE)
        f.session.release(id)
        assertEquals(MemoPhase.Ready, f.state.phase)
        assertEquals(0, f.state.frames)
        assertEquals(1, f.stops)
        assertEquals(0, f.closes)
    }

    @Test fun limitStopsAtReviewAndLongDiscardCanBeKeptOrConfirmed() {
        val f = Fixture(demo = true)
        val token = f.record(held = true)
        f.session.demoTick(token, Int.MAX_VALUE)
        f.session.release(token)
        assertEquals(DEMO_FRAMES, f.state.frames)
        assertEquals(MemoPhase.Review, f.state.phase)
        assertEquals(MemoNotice.Limit, f.state.notice)
        assertEquals(1, f.stops)
        f.session.discard(f.id, DiscardAction.Retake)
        assertFalse(f.state.canReview)
        f.session.discard(f.id, DiscardAction.Close)
        assertTrue(f.state.canReview)
        assertEquals(DEMO_FRAMES, f.state.frames)
        f.session.discard(f.id, DiscardAction.Close)
        f.session.confirmDiscard(f.id)
        f.session.confirmDiscard(f.id)
        assertEquals(MemoPhase.Closed, f.state.phase)
        assertEquals(1, f.closes)
    }

    @Test fun playbackSeeksAreBoundedAndNeverStartAPausedPreview() {
        val f = Fixture()
        f.review()
        f.session.seek(f.id, Float.NaN)
        assertEquals(0, f.state.position)
        f.session.seek(f.id, 0.5f)
        assertFalse(f.state.playing)
        f.session.cycleSpeed(f.id)
        assertEquals(MemoSpeed.Faster, f.state.speed)
        f.session.togglePlayback(f.id)
        val first = f.id
        assertEquals(2, f.state.position)
        f.session.seek(first, -1f)
        f.session.played(first, 4)
        assertEquals(0, f.state.position)
        assertTrue(f.state.playing)
        f.session.cycleSpeed(f.id)
        assertEquals(MemoSpeed.DoubleTime, f.state.speed)
        f.session.played(f.id, 4)
        assertFalse(f.state.playing)
        assertEquals(0, f.state.position)
        f.session.seek(f.id, 2f)
        assertEquals(4, f.state.position)
        f.session.togglePlayback(f.id)
        assertEquals(0, f.state.position)
        f.session.interrupt(MemoNotice.Playback)
        assertEquals(MemoNotice.Playback, f.state.notice)
        assertFalse(f.state.playing)
        assertTrue(f.state.canReview)
    }

    @Test fun emptyAndUnreviewedTakesCannotReachTheCallback() = runBlocking {
        val f = Fixture()
        var offers = 0
        val accept: suspend (ByteArray, String) -> Boolean = { _, _ -> offers++; true }
        f.session.add(f.id, accept)
        f.record()
        f.session.add(f.id, accept)
        f.session.stop(f.id)
        assertEquals(MemoNotice.Empty, f.state.notice)
        f.session.add(f.id, accept)
        f.record()
        f.capture(shortArrayOf(5))
        f.session.pause(f.id)
        f.session.add(f.id, accept)
        f.session.discard(f.id, DiscardAction.Retake)
        f.session.add(f.id, accept)
        assertEquals(0, offers)
        assertEquals(0, f.closes)
    }

    @Test fun rejectedAndThrowingHandoffsKeepUnmodifiedAudioUntilExplicitRetry() = runBlocking {
        val f = Fixture()
        f.review()
        val first = f.id
        var offers = 0
        var rejected: ByteArray? = null
        var immutable: ByteArray? = null
        f.session.add(first) { bytes, _ ->
            offers++
            immutable = bytes.copyOf()
            rejected = bytes
            bytes.fill(77)
            false
        }
        assertTrue(checkNotNull(rejected).all { it == 0.toByte() })
        assertEquals(MemoNotice.Rejected, f.state.notice)
        f.session.add(first) { _, _ -> offers++; true }
        assertEquals(1, offers)
        f.session.add(f.id) { bytes, _ ->
            offers++
            assertArrayEquals(checkNotNull(immutable), bytes)
            throw IllegalStateException()
        }
        assertTrue(f.state.canReview)
        assertEquals(2, offers)
        assertEquals(0, f.closes)
        var retained: ByteArray? = null
        f.session.add(f.id) { bytes, type ->
            offers++
            assertEquals("audio/wav", type)
            assertEquals(0, f.closes)
            retained = bytes
            true
        }
        assertEquals(3, offers)
        assertEquals(1, f.closes)
        assertEquals(MemoPhase.Closed, f.state.phase)
        assertArrayEquals(checkNotNull(immutable), checkNotNull(retained))
    }

    @Test fun aSuspendedOfferBlocksAllOtherActionsAndClosesExactlyOnce() = runBlocking {
        val f = Fixture()
        f.review()
        val gate = CompletableDeferred<Boolean>()
        var offers = 0
        val pending = launch(start = CoroutineStart.UNDISPATCHED) {
            f.session.add(f.id) { _, _ -> offers++; gate.await() }
        }
        assertEquals(MemoPhase.Adding, f.state.phase)
        f.session.add(f.id) { _, _ -> offers++; true }
        f.session.togglePlayback(f.id)
        f.session.discard(f.id, DiscardAction.Close)
        assertEquals(MemoPhase.Adding, f.state.phase)
        assertEquals(1, offers)
        assertEquals(0, f.closes)
        gate.complete(true)
        pending.join()
        f.session.dispose()
        assertEquals(1, f.closes)
    }

    @Test fun cancellationWipesAnUnacceptedCopyAndDoesNotRetryOrCloseAnotherChat() = runBlocking {
        for (ownerLost in listOf(false, true)) {
            val f = Fixture()
            f.review()
            val gate = CompletableDeferred<Boolean>()
            var bytes: ByteArray? = null
            val pending = launch(start = CoroutineStart.UNDISPATCHED) {
                f.session.add(f.id) { data, _ -> bytes = data; gate.await() }
            }
            f.owns = !ownerLost
            f.session.interrupt()
            pending.join()
            assertTrue(pending.isCancelled)
            assertTrue(checkNotNull(bytes).all { it == 0.toByte() })
            assertEquals(if (ownerLost) MemoPhase.Closed else MemoPhase.Review, f.state.phase)
            assertEquals(0, f.closes)
        }
    }
}
