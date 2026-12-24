package com.hqbot.android.speech

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlin.coroutines.CoroutineContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechPlaybackTest {
    private val local = SpeechPlan(null, 1f, gateway = false, recover = false)
    private val remote = SpeechPlan(null, 1.25f, gateway = true, recover = true)

    private class Focus(val interrupt: (String) -> Unit) : SpeechFocus {
        var closed = false
        var sameRoute = true
        override fun current() = !closed && sameRoute
        override fun close() { closed = true }
    }

    private class Device : SpeechDevice {
        override var connected = true
        var denyFocus = false
        val focus = mutableListOf<Focus>()
        val requests = mutableListOf<Pair<String, Boolean>>()
        val clips = mutableListOf<Clip>()
        var beforeClip: suspend (String, Boolean) -> Unit = { _, _ -> }
        var active = 0
        var peak = 0
        var outputs = 0

        override suspend fun voices() = emptyList<InstalledVoice>()

        override fun focus(lost: (String) -> Unit): SpeechFocus {
            if (denyFocus) throw SpeechProblem(BUSY_AUDIO)
            return Focus(lost).also { focus.add(it) }
        }

        override fun output(plan: SpeechPlan): SpeechOutput {
            outputs++
            return object : SpeechOutput {
                override suspend fun prepare(text: String, gateway: Boolean): SpeechClip {
                    requests.add(text to gateway)
                    beforeClip(text, gateway)
                    return Clip().also { clips.add(it) }
                }

                override fun close() { outputs-- }
            }
        }

        inner class Clip : SpeechClip {
            var closed = false
            var attempts = 0
            var startCallback: () -> Unit = {}
            var routeCallback: () -> Unit = {}
            private var result: CompletableDeferred<Boolean>? = null

            override suspend fun play(started: () -> Unit, outputChanged: () -> Unit): Boolean {
                check(!closed)
                val completion = CompletableDeferred<Boolean>()
                result = completion
                active++
                peak = maxOf(peak, active)
                attempts++
                startCallback = started
                routeCallback = outputChanged
                started()
                return try {
                    completion.await()
                } finally {
                    active--
                    result = null
                }
            }

            fun finish() { result?.complete(true) }
            fun fail() { result?.completeExceptionally(GatewayProblem(CLIP_FAILED)) }
            override fun pause() { result?.complete(false) }
            override fun close() {
                closed = true
                result?.cancel()
            }
        }
    }

    private class Fixture(scope: CoroutineScope) {
        val device = Device()
        val issues = mutableListOf<String>()
        val updates = mutableListOf<SpeechStatus>()
        var foreground = true
        val player = SpeechPlayback(
            scope, device, { foreground }, { updates.add(it) }, { issues.add(it) }, Dispatchers.Unconfined
        )
        val status get() = player.status

        fun released() {
            assertEquals(SpeechPhase.Idle, status.phase)
            assertTrue(device.focus.all { it.closed })
            assertTrue(device.clips.all { it.closed })
            assertEquals(0, device.active)
            assertEquals(0, device.outputs)
            assertTrue(device.peak <= 1)
        }
    }

    // All suspension points are controlled by the test, with no timer, service or Android main loop.
    private fun scenario(block: Fixture.() -> Unit) = runBlocking<Unit> {
        val fixture = Fixture(CoroutineScope(coroutineContext + Dispatchers.Unconfined))
        try {
            fixture.block()
        } finally {
            fixture.player.dispose()
        }
    }

    @Test fun rapidPauseAndResumeBeforeFirstDispatchOnlyAcquireFocusOnce() = runBlocking<Unit> {
        val queue = ArrayDeque<Runnable>()
        val dispatcher = object : CoroutineDispatcher() {
            override fun dispatch(context: CoroutineContext, block: Runnable) { queue.addLast(block) }
        }
        fun drain() {
            while (queue.isNotEmpty()) queue.removeFirst().run()
        }
        val device = Device()
        val player = SpeechPlayback(CoroutineScope(coroutineContext + dispatcher), device,
            { true }, {}, {}, dispatcher)
        try {
            player.toggle("First.", null, local)
            player.pause()
            player.resume()
            drain()
            assertEquals(SpeechPhase.Playing, player.status.phase)
            assertEquals(1, device.focus.size)
        } finally {
            player.dispose()
            drain()
        }
        assertTrue(device.focus.all { it.closed })
        assertEquals(0, device.active)
    }

    @Test fun sameReplyStopsWhileAnotherTakesOverIncludingIdenticalText() = scenario {
        player.toggle("A reply.", "one", local)
        assertEquals(SpeechPhase.Playing, status.phase)
        assertTrue(player.matches("A reply.", "one"))
        val old = device.clips.single()
        val lost = device.focus.single().interrupt
        player.toggle("A reply.", "two", local)
        assertTrue(old.closed)
        assertEquals(1, device.active)
        assertTrue(player.matches("A reply.", "two"))
        old.startCallback()
        old.routeCallback()
        lost(FOCUS_LOST)
        assertEquals(SpeechPhase.Playing, status.phase)
        player.toggle("A reply.", "two", local)
        released()
        assertTrue(issues.isEmpty())
    }

    @Test fun textOnlyToggleAndPreviewShareOneOutput() = scenario {
        player.toggle("First.", null, local)
        player.toggle("First.", null, local)
        released()
        player.toggle("Second.", null, local)
        player.start("Sample.", null, ReadingKind.AndroidPreview, local)
        assertEquals(ReadingKind.AndroidPreview, status.kind)
        assertFalse(player.matches("Sample.", null))
        assertEquals(1, device.active)
        player.toggle("Third.", null, local)
        assertEquals(ReadingKind.Reply, status.kind)
        device.clips.last().finish()
        released()
    }

    @Test fun repeatedPauseAndResumeReuseTheClipAndDropOldFocusEvents() = scenario {
        player.toggle("Please read this.", null, remote)
        val clip = device.clips.single()
        val firstLease = device.focus.single()
        val oldRoute = clip.routeCallback
        firstLease.interrupt(FOCUS_LOST)
        assertEquals(SpeechPhase.Paused, status.phase)
        assertEquals(FOCUS_LOST, status.notice)
        assertEquals(0, device.active)
        assertTrue(firstLease.closed)
        player.resume()
        firstLease.interrupt(AUDIO_CHANGED)
        oldRoute()
        assertEquals(SpeechPhase.Playing, status.phase)
        clip.routeCallback()
        assertEquals(AUDIO_CHANGED, status.notice)
        assertEquals(SpeechPhase.Paused, status.phase)
        repeat(3) {
            player.resume()
            player.pause()
        }
        player.resume()
        assertEquals(6, clip.attempts)
        assertEquals(1, device.requests.size)
        clip.finish()
        released()
    }

    @Test fun unpluggingWhileWaitingForAClipCannotStartItOnTheSpeaker() = scenario {
        val pending = CompletableDeferred<Unit>()
        device.beforeClip = { _, _ -> pending.await() }
        player.toggle("Pending.", null, remote)
        assertEquals(SpeechPhase.Preparing, status.phase)
        device.focus.single().sameRoute = false
        pending.complete(Unit)
        assertEquals(SpeechPhase.Paused, status.phase)
        assertEquals(AUDIO_CHANGED, status.notice)
        assertEquals(0, device.clips.single().attempts)
        player.resume()
        assertEquals(1, device.clips.single().attempts)
        assertEquals(1, device.requests.size)
        player.stop()
        released()
    }

    @Test fun pausingAPendingRequestDoesNotAdvanceToTheNextSentence() = scenario {
        val pending = CompletableDeferred<Unit>()
        device.beforeClip = { _, _ -> pending.await() }
        player.toggle("First. Second.", null, remote)
        player.pause()
        pending.complete(Unit)
        assertEquals(SpeechPhase.Paused, status.phase)
        assertEquals(1, device.requests.size)
        assertEquals(0, device.active)
        player.resume()
        device.clips.first().finish()
        assertEquals(2, status.part)
        assertEquals(2, status.count)
        assertEquals(2, device.requests.size)
        player.stop()
        released()
    }

    @Test fun stopDiscardsAnUncooperativeLateClipAndCannotFinishANewerReading() = scenario {
        val late = CompletableDeferred<Unit>()
        device.beforeClip = { _, gateway -> if (gateway) withContext(NonCancellable) { late.await() } }
        val latest = try {
            player.toggle("Old reply.", null, remote)
            player.stop()
            player.toggle("New reply.", null, local)
            device.clips.single()
        } finally {
            late.complete(Unit)
        }
        assertTrue(player.matches("New reply.", null))
        assertEquals(SpeechPhase.Playing, status.phase)
        assertTrue(device.clips.filter { it !== latest }.all { it.closed && it.attempts == 0 })
        latest.finish()
        released()
        assertTrue(issues.isEmpty())
    }

    @Test fun recoveryContinuesFromOnlyTheFirstUnplayedSentence() = scenario {
        device.beforeClip = { text, gateway ->
            if (gateway && text == "Second!") throw GatewayProblem(GATEWAY_FAILED)
        }
        player.toggle("First. Second! Third.", null, remote)
        device.clips.single().finish()
        assertFalse(status.gateway)
        assertEquals(2, status.part)
        assertEquals(1, issues.size)
        device.clips.last().finish()
        device.clips.last().finish()
        assertEquals(
            listOf("First." to true, "Second!" to true, "Second!" to false, "Third." to false),
            device.requests
        )
        released()
    }

    @Test fun failureAfterStartingNeverReplaysOrContinues() = scenario {
        player.toggle("First. Second.", null, remote)
        device.clips.single().fail()
        assertEquals(listOf("First." to true), device.requests)
        assertEquals(listOf(CLIP_FAILED), issues)
        released()
    }

    @Test fun overlyFragmentedRecoveryDoesNotSendEvenTheFirstPart() = scenario {
        player.toggle("Go. ".repeat(513), null, remote)
        assertTrue(device.requests.isEmpty())
        assertTrue(issues.single().contains("Android voice"))
        released()
    }

    @Test fun stoppingAPausedReadingMakesDelayedResumeAndRouteEventsInert() = scenario {
        player.toggle("First. Second.", null, remote)
        val routeEvent = device.clips.single().routeCallback
        player.pause()
        player.stop()
        routeEvent()
        player.resume()
        assertEquals(1, device.requests.size)
        assertEquals(1, device.focus.size)
        released()
        assertTrue(issues.isEmpty())
    }

    @Test fun noAutomaticRecoveryForAGatewayPreviewOrWhenDisabled() = scenario {
        device.beforeClip = { _, _ -> throw GatewayProblem(GATEWAY_FAILED) }
        player.start("Example.", null, ReadingKind.GatewayPreview, remote.copy(recover = false))
        assertEquals(listOf("Example." to true), device.requests)
        assertEquals(listOf(GATEWAY_FAILED), issues)
        released()
    }

    @Test fun permissionAndFocusAreRequiredBeforeSendingAndAfterAnInterruption() = scenario {
        device.connected = false
        player.toggle("First.", null, remote)
        assertEquals(NO_GATEWAY, issues.last())
        assertTrue(device.requests.isEmpty())
        device.connected = true
        device.denyFocus = true
        player.toggle("Next.", null, remote)
        assertEquals(BUSY_AUDIO, issues.last())
        assertTrue(device.requests.isEmpty())
        device.denyFocus = false
        player.toggle("Next.", null, remote)
        player.pause()
        device.denyFocus = true
        player.resume()
        assertEquals(SpeechPhase.Paused, status.phase)
        assertEquals(BUSY_AUDIO, status.notice)
        assertEquals(0, device.active)
        player.stop()
        released()
    }

    @Test fun lostForegroundAndDisposalNeverReactivateAutomatically() = scenario {
        foreground = false
        player.toggle("No.", null, local)
        assertTrue(device.requests.isEmpty())
        foreground = true
        player.toggle("First. Second.", null, remote)
        foreground = false
        device.clips.single().finish()
        assertEquals(SpeechPhase.Paused, status.phase)
        player.resume()
        assertEquals(1, device.requests.size)
        foreground = true
        assertEquals(SpeechPhase.Paused, status.phase)
        player.dispose()
        player.resume()
        player.toggle("No.", null, local)
        assertEquals(1, device.requests.size)
        released()
    }

    @Test fun blockedTextAndUnknownErrorsNeverReachAnotherSinkOrLeakDetails() = scenario {
        player.toggle("A short sentence. Password: [hidden]", null, remote)
        assertEquals(PRIVATE_WORDS, issues.single())
        assertTrue(device.requests.isEmpty())
        player.toggle("```\nexample\n```", null, local)
        assertEquals(NO_WORDS, issues.last())
        assertTrue(device.requests.isEmpty())
        device.beforeClip = { _, _ -> error("internal fixture detail") }
        player.toggle("Hello.", null, remote)
        assertEquals(READ_FAILED, issues.last())
        assertEquals(1, device.requests.size)
        released()
    }

    @Test fun theFictionalDeviceSupportsPlaybackAndMissingVoiceRecoveryWithoutAudio() = runBlocking<Unit> {
        val device = DemoSpeech()
        val issues = mutableListOf<String>()
        val player = SpeechPlayback(CoroutineScope(coroutineContext + Dispatchers.Unconfined), device,
            { true }, {}, { issues.add(it) }, Dispatchers.Unconfined)
        try {
            assertFalse(device.connected)
            assertTrue(device.voices().size > 1)
            player.start(DEMO_REPLY, null, ReadingKind.DemoReply, local)
            assertEquals(SpeechPhase.Playing, player.status.phase)
            assertTrue(player.status.count > 1)
            player.pause(FOCUS_LOST)
            assertEquals(SpeechPhase.Paused, player.status.phase)
            player.resume()
            assertEquals(SpeechPhase.Playing, player.status.phase)
            player.stop()
            device.unavailable = true
            player.toggle("A sample.", null, local)
            assertEquals(NO_VOICE, issues.single())
            assertEquals(SpeechPhase.Idle, player.status.phase)
            device.unavailable = false
            player.toggle("A sample.", null, local)
            assertEquals(SpeechPhase.Playing, player.status.phase)
        } finally {
            player.dispose()
        }
    }
}
