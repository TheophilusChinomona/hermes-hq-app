@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)

package com.hqbot.android.realtime

import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.coroutines.yield
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

private class TestPeer(val lost: (RealtimeIssue) -> Unit) : RealtimePeer {
    private val frames = Channel<String>(32)
    var answer: String? = null
    var starts = 0
    var stops = 0
    var disposals = 0
    var interrupts = 0
    var broken = false
    var failAppendAt = -1
    val outbound = mutableListOf<JSONObject>()
    var afterAppend: () -> Unit = {}
    val mic = mutableListOf<Boolean>()
    val output = mutableListOf<Boolean>()
    override suspend fun offer() = OFFER
    override suspend fun accept(answer: String) { this.answer = answer }
    override suspend fun receive(): String = frames.receive()
    override suspend fun activate() { starts++ }
    override suspend fun mute(muted: Boolean) {
        mic += muted
        yield() // The actual device switches the recorder on its native worker.
    }
    override suspend fun interrupt() { interrupts++ }
    override suspend fun append(item: RealtimeAppend) {
        if (outbound.size == failAppendAt) throw RealtimeFailure(RealtimeIssue.ReturnFailed)
        outbound += JSONObject(item.frame)
        afterAppend()
        yield()
    }
    override fun silence(silent: Boolean) { output += silent }
    override fun stopNow() { stops++ }
    override suspend fun dispose() { disposals++ }
    override fun checkAudio() {
        if (broken) throw RealtimeFailure(RealtimeIssue.Privacy)
    }

    fun frame(type: String, delta: String? = null) {
        check(frames.trySend(JSONObject().put("type", type).put("delta", delta).toString()).isSuccess)
    }
    fun input(text: String) = frame("session.input_transcript.delta", text)
    fun reply(text: String) = frame("session.output_transcript.delta", text)
    fun ask(id: String) {
        val request = JSONObject().put("type", "session.delegation.created").put("delegation",
            JSONObject().put("id", id).put("request", "Provider-supplied text").put("profile", "wrong"))
        check(frames.trySend(request.toString()).isSuccess)
    }
}

private class TestChat : RealtimeChat {
    var blocked: RealtimeIssue? = null
    var answer: RealtimeResult = RealtimeResult.Waiting
    var fail = false
    var closes = 0
    val sends = mutableListOf<String>()
    var authorized: () -> Boolean = { false }
    override fun issue() = blocked
    override fun submit(words: String, stillHere: () -> Boolean) {
        check(stillHere())
        authorized = stillHere
        sends += words
        if (fail) throw IOException("hidden transport failure")
    }
    override fun result() = answer
    override fun detach() { closes++ }
}

private class Rig(val scope: TestScope, demo: Boolean = false, session: String = "sample-chat") {
    val api = SampleGateway(demo)
    val peers = mutableListOf<TestPeer>()
    val drafts = mutableListOf<String>()
    var closes = 0
    var permission = true
    var requests = 0
    var checks = 0
    var visible = true
    var failDraft = false
    var chat = TestChat()
    var openings = 0
    val host = RealtimeController(
        api.owner.copy(session = session), scope, { api }, { visible }, { checks++; permission },
        newPeer = { TestPeer(it).also { peer -> peers += peer } },
        draft = {
            if (failDraft) throw IllegalStateException("fictional error")
            drafts += it
        },
        close = { closes++ },
        io = StandardTestDispatcher(scope.testScheduler),
        openChat = { openings++; chat }
    )
    val state get() = host.state.value
    val peer get() = peers.last()

    fun start(sample: Boolean = false) = host.start(sample) { requests++ }
    fun live() {
        start()
        scope.runCurrent()
        assertEquals(RealtimePhase.Connecting, state.phase)
        peer.frame("session.started")
        scope.runCurrent()
        assertEquals(RealtimePhase.Live, state.phase)
    }
    fun review(id: String = "request-1", words: String = "Please plan a garden."): RealtimeRequest {
        peer.input(words)
        peer.ask(id)
        scope.runCurrent()
        return requireNotNull(state.request)
    }
}

class RealtimeControllerTest {
    @Test fun eachHandoffRequiresFreshWordsAndOneForegroundDecisionThenSpeaksOnlyItsOwnResult() = runTest {
        val r = Rig(this)
        r.host.reviewRequests(true)
        r.live()
        r.peer.ask("early")
        r.peer.ask("early")
        runCurrent()
        assertNull(r.state.request)
        assertEquals("early", r.peer.outbound.single().getString("delegation_id"))
        assertEquals("session.thinking.append", r.peer.outbound.single().getString("type"))
        r.peer.input("Please ")
        r.peer.reply("Okay")
        val review = r.review(words = "draft a sign.")
        assertTrue(r.state.muted)
        assertEquals(listOf(true), r.peer.mic)
        assertEquals(1, r.peer.interrupts)
        assertEquals("Please draft a sign.", review.text)
        assertTrue(r.chat.sends.isEmpty())
        r.peer.ask("request-1")
        r.peer.ask("overlap")
        r.peer.input("Late private words")
        r.host.toggleMic()
        runCurrent()
        assertSame(review, r.state.request)
        assertEquals("overlap", r.peer.outbound.last().getString("delegation_id"))
        assertFalse(r.state.lines.any { it.words.contains("Late") })
        r.host.editRequest(review, " /run")
        r.host.approve(requireNotNull(r.state.request))
        r.host.editRequest(requireNotNull(r.state.request), "  Label\nthe thyme.  ")
        val edited = requireNotNull(r.state.request)
        r.host.approve(review)
        assertTrue(r.chat.sends.isEmpty())
        r.host.approve(edited)
        r.host.approve(edited)
        assertTrue(r.state.working)
        assertTrue(r.chat.authorized())
        assertEquals(listOf("Label the thyme."), r.chat.sends)
        r.peer.ask("busy")
        runCurrent()
        assertEquals("busy", r.peer.outbound.last().getString("delegation_id"))
        assertTrue(r.peer.outbound.none { it.getString("type") == "session.commentary.append" })
        r.chat.answer = spokenResult("**Thyme** grows in sunshine.")
        advanceTimeBy(101)
        val result = r.peer.outbound.single { it.getString("type") == "session.commentary.append" }
        assertEquals("request-1", result.getString("delegation_id"))
        assertEquals("Thyme grows in sunshine.", result.getString("content"))
        assertEquals("Thyme grows in sunshine.", r.state.lines.single { it.bot }.words)
        assertEquals("Label the thyme.", r.state.lines.single { it.reviewed }.words)
        assertEquals(listOf("Please ", "draft a sign."), r.state.lines.filter { it.mine }.map { it.words })
        assertEquals(listOf(true, false), r.peer.mic)
        assertFalse(r.state.working)
        assertFalse(r.state.muted)
        assertFalse(r.chat.authorized())
        r.peer.ask("request-1")
        r.peer.ask("busy")
        r.peer.ask("without-speech")
        runCurrent()
        assertNull(r.state.request)
        assertEquals("without-speech", r.peer.outbound.last().getString("delegation_id"))
        assertEquals(1, r.chat.sends.size)
        r.chat.answer = RealtimeResult.NoSpeech
        val second = r.review("request-2", "When should I water it?")
        r.host.approve(second)
        runCurrent()
        assertEquals("request-2", r.peer.outbound.last().getString("delegation_id"))
        assertEquals("session.thinking.append", r.peer.outbound.last().getString("type"))
        assertEquals(2, r.chat.sends.size)
        assertEquals(RealtimePhase.Live, r.state.phase)
        assertTrue(r.drafts.isEmpty())
        r.host.end()
        runCurrent()
        val bot = r.state.lines.single { it.bot }
        r.host.review(r.state.attempt, bot.id)
        assertNull(r.state.review)
        r.host.review(r.state.attempt, r.state.lines.single { it.reviewed }.id)
        assertNull(r.state.review)
        assertEquals(1, r.chat.closes)
        assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), r.api.routes)
    }

    @Test fun decliningOrStoppingConsumesTheRequestWithoutSendingOrEndingAnUnrelatedTurn() = runTest {
        val r = Rig(this)
        r.host.reviewRequests(true)
        r.live()
        val request = r.review()
        r.host.decline(request)
        r.host.approve(request)
        runCurrent()
        assertFalse(r.state.muted)
        assertEquals(RealtimeNoteKind.Declined.words, r.peer.outbound.single().getString("content"))
        r.peer.ask("new-id")
        runCurrent()
        assertEquals(RealtimeNoteKind.Unheard.words, r.peer.outbound.last().getString("content"))
        r.peer.input("Stop listening.")
        r.peer.ask("stop")
        runCurrent()
        assertEquals(RealtimePhase.Ended, r.state.phase)
        assertFalse(r.state.reconnectable)
        assertTrue(r.chat.sends.isEmpty())
        assertTrue(r.drafts.isEmpty())
    }

    @Test fun losingTheChatBeforeOrAfterReviewNeverReturnsTextOrReplays() = runTest {
        for (issue in listOf(RealtimeIssue.Changed, RealtimeIssue.ReviewChat, RealtimeIssue.Delivery)) {
            for (beforeSend in listOf(true, false)) {
                val r = Rig(this)
                r.host.reviewRequests(true)
                r.live()
                val review = r.review()
                if (beforeSend) r.chat.blocked = issue
                r.host.approve(review)
                r.chat.blocked = issue
                r.chat.answer = RealtimeResult.Answer("Do not forward")
                advanceTimeBy(101)
                assertEquals(issue, r.state.issue)
                assertEquals(if (beforeSend) 0 else 1, r.chat.sends.size)
                assertFalse(r.chat.authorized())
                assertTrue(r.peer.outbound.isEmpty())
                r.chat.blocked = null
                r.host.approve(review)
                r.host.reconnect(r.state.attempt) { fail("Not a transport disconnect") }
                advanceTimeBy(1_000)
                assertEquals(1, r.peers.size)
                assertEquals(1, r.peer.stops)
                assertEquals(1, r.chat.closes)
            }
        }
    }

    @Test fun missingAndFailedRepliesCannotFallThroughToThePreviousMessage() = runTest {
        for (test in listOf("submission", "timeout", "rejected")) {
            val r = Rig(this)
            r.host.reviewRequests(true)
            r.live()
            r.chat.fail = test == "submission"
            if (test == "rejected") r.chat.answer = RealtimeResult.Stopped(RealtimeIssue.NoReply)
            val review = r.review()
            r.host.approve(review)
            advanceTimeBy(90_001)
            assertEquals(if (r.chat.fail) RealtimeIssue.Delivery else RealtimeIssue.NoReply, r.state.issue)
            r.chat.answer = RealtimeResult.Answer("A late reply.")
            r.host.approve(review)
            r.host.checkForeground()
            assertTrue(r.peer.outbound.isEmpty())
            assertEquals(1, r.chat.sends.size)
            assertEquals(1, r.peer.disposals)
            assertFalse(r.state.toString().contains("hidden"))
        }
    }

    @Test fun aPartialReturnOrFocusChangeStopsAtTheFirstUnsentChunk() = runTest {
        for (focus in listOf(true, false)) {
            val r = Rig(this)
            r.host.reviewRequests(true)
            r.live()
            r.chat.answer = RealtimeResult.Answer("a".repeat(APPEND_LIMIT * 2 + 12))
            if (focus) r.peer.afterAppend = { r.visible = false } else r.peer.failAppendAt = 1
            r.host.approve(r.review())
            runCurrent()
            assertEquals(if (focus) RealtimeIssue.Away else RealtimeIssue.ReturnFailed, r.state.issue)
            assertEquals(1, r.peer.outbound.size)
            assertEquals(1, r.chat.sends.size)
            assertEquals(1, r.peer.disposals)
            assertEquals(listOf(true), r.peer.mic)
            assertEquals(1, r.state.lines.count { it.bot })
            advanceTimeBy(2_000)
            assertEquals(1, r.peer.outbound.size)
        }
    }

    @Test fun explicitReconnectKeepsDisplayLinesButCannotResubmitOrAnswerThePreviousId() = runTest {
        val r = Rig(this)
        r.host.reviewRequests(true)
        r.live()
        val first = r.peer
        val chat = r.chat
        val request = r.review()
        val attempt = r.state.attempt
        r.host.approve(request)
        first.lost(RealtimeIssue.Connection)
        r.host.reconnect(attempt) { fail("Still releasing") }
        runCurrent()
        assertEquals(1, r.peers.size)
        assertTrue(r.state.reconnectable)
        assertFalse(chat.authorized())
        chat.answer = RealtimeResult.Answer("Too late")
        r.chat = TestChat()
        r.permission = false
        r.host.reconnect(attempt) { r.requests++ }
        assertEquals(1, r.requests)
        r.permission = true
        r.host.permissionResult(true)
        runCurrent()
        assertEquals(1, r.peers.size)
        r.host.reconnect(attempt) { fail("Already granted") }
        r.host.reconnect(attempt) { fail("Stale button") }
        runCurrent()
        r.peer.frame("session.started")
        first.lost(RealtimeIssue.Connection)
        first.reply("Stale reply")
        r.host.approve(request)
        r.peer.ask("request-1")
        runCurrent()
        assertEquals(RealtimePhase.Live, r.state.phase)
        assertEquals(attempt + 1, r.state.attempt)
        assertEquals(RealtimeNoteKind.Unheard.words, r.peer.outbound.single().getString("content"))
        assertEquals(listOf("Please plan a garden."), r.state.lines.map { it.words })
        assertTrue(r.chat.sends.isEmpty())
        assertEquals(1, chat.sends.size)
        val fresh = r.review("next", "Fresh words")
        assertEquals("Fresh words", fresh.text)
        assertEquals(listOf(1L, 2L), r.state.lines.map { it.id })
        r.host.end()
        runCurrent()
        assertEquals(2, r.api.routes.count { it == RELEASE_PATH })
        assertTrue(r.api.calls.filter { it.path == SESSION_PATH }.all { !requireNotNull(it.body).has("history") })
    }

    @Test fun sampleOnAConnectedAccountCannotReachTheCoordinatorOrOpenAudio() = runTest {
        val r = Rig(this)
        r.host.reviewRequests(true)
        r.start(sample = true)
        r.host.nextSample()
        r.host.nextSample()
        val request = requireNotNull(r.state.request)
        assertEquals("Can you ask the Bot to draft a garden sign?", request.text)
        r.host.approve(request)
        advanceTimeBy(401)
        assertTrue(r.state.lines.last().bot)
        r.host.disconnectSample()
        val before = r.state.lines
        r.host.reconnect(r.state.attempt) { fail("No permission needed") }
        assertEquals(before, r.state.lines)
        assertNull(r.state.request)
        assertEquals(0, r.openings)
        assertEquals(0, r.checks)
        assertTrue(r.api.calls.isEmpty())
        assertTrue(r.peers.isEmpty())
        assertTrue(r.chat.sends.isEmpty())
        assertTrue(r.drafts.isEmpty())
        r.host.end()
    }

    @Test fun openingOrGrantingPermissionNeverStartsAndLostPermissionStopsImmediately() = runTest {
        val r = Rig(this)
        r.permission = false
        runCurrent()
        assertEquals(0, r.checks)
        assertEquals(0, r.requests)
        r.start()
        r.start()
        assertEquals(1, r.requests)
        assertEquals(RealtimePhase.Permission, r.state.phase)
        r.host.permissionResult(false)
        assertEquals(RealtimeIssue.Permission, r.state.issue)
        r.start()
        r.visible = false
        r.host.away()
        r.permission = true
        r.host.permissionResult(true)
        r.start()
        runCurrent()
        assertTrue(r.api.calls.isEmpty())
        assertTrue(r.peers.isEmpty())
        r.visible = true
        r.live()
        r.permission = false
        r.host.checkForeground()
        assertEquals(1, r.peer.stops)
        assertEquals(RealtimeIssue.Permission, r.state.issue)
        runCurrent()
        assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), r.api.routes)
        assertEquals(1, r.peer.disposals)
    }

    @Test fun brokenPermissionLauncherAndInvalidChatNeverTouchGateway() = runTest {
        val r = Rig(this)
        r.permission = false
        r.host.start(false) { throw SecurityException() }
        assertEquals(RealtimeIssue.Permission, r.state.issue)
        r.host.leave()
        r.host.permissionResult(true)
        r.start()
        val empty = Rig(this, session = "")
        empty.start()
        runCurrent()
        assertEquals(RealtimeIssue.Chat, empty.state.issue)
        assertEquals(0, empty.checks)
        assertTrue(empty.api.calls.isEmpty())
        assertTrue(r.api.calls.isEmpty())
        assertEquals(1, r.closes)
    }

    @Test fun disconnectedSampleOnARealAccountOnlyPreviewsAFictionalDraft() = runTest {
        val r = Rig(this)
        r.permission = false
        r.start(sample = true)
        val initial = r.state.lines
        assertEquals(2, initial.size)
        r.host.toggleMic()
        r.host.nextSample()
        assertEquals(initial, r.state.lines)
        r.host.toggleMic()
        r.host.nextSample()
        assertEquals(4, r.state.lines.size)
        r.host.nextSample()
        assertEquals(RealtimeIssue.Handoff, r.state.issue)
        assertEquals(RealtimePhase.Ended, r.state.phase)
        r.host.review(r.state.attempt, initial.last().id)
        assertNull(r.state.review)
        r.host.review(r.state.attempt, initial.first().id)
        r.host.edit("Plant some basil.")
        r.host.addToDraft(requireNotNull(r.state.review))
        assertEquals("Plant some basil.", r.state.preview)
        assertTrue(r.drafts.isEmpty())
        assertEquals(0, r.checks)
        assertEquals(0, r.requests)
        assertTrue(r.peers.isEmpty())
        assertTrue(r.api.calls.isEmpty())
    }

    @Test fun demoOnlyInsertsAfterDeliberateReviewAndNeverConnects() = runTest {
        val r = Rig(this, demo = true)
        r.start()
        assertEquals(RealtimeIssue.Chat, r.state.issue)
        r.start(sample = true)
        r.host.review(r.state.attempt, 1)
        assertNull(r.state.review)
        r.host.end()
        r.host.review(r.state.attempt, 1)
        val first = requireNotNull(r.state.review)
        r.host.cancelReview()
        r.host.addToDraft(first)
        assertTrue(r.drafts.isEmpty())
        r.host.review(r.state.attempt, 1)
        r.host.edit("My sample")
        val approved = requireNotNull(r.state.review)
        r.host.addToDraft(approved)
        r.host.addToDraft(approved)
        assertEquals(listOf("My sample"), r.drafts)
        assertEquals(1, r.closes)
        assertEquals(0, r.checks)
        assertTrue(r.api.calls.isEmpty())
        assertTrue(r.peers.isEmpty())
    }

    @Test fun earlyCancelAndUnavailableStatusDoNotAcquireAudioOrReopen() = runTest {
        val r = Rig(this)
        r.start()
        r.host.end()
        runCurrent()
        assertFalse(r.state.finishing)
        assertTrue(r.api.calls.isEmpty())
        r.host.setup()
        r.api.status = { JSONObject("""{"ok":true,"available":false}""") }
        r.start()
        r.start()
        runCurrent()
        assertEquals(RealtimeIssue.Unavailable, r.state.issue)
        r.host.checkForeground()
        advanceTimeBy(50_000)
        assertEquals(listOf(STATUS_PATH), r.api.routes)
        assertTrue(r.peers.isEmpty())
    }

    @Test fun aValidAnswerAndStartedEventPrecedeAnyRecordingAndMuteIsIndependentOfPlayback() = runTest {
        val r = Rig(this)
        r.start()
        r.start()
        runCurrent()
        assertEquals(ANSWER, r.peer.answer)
        assertEquals(0, r.peer.starts)
        assertEquals(1, r.peers.size)
        r.peer.frame("session.started")
        r.peer.frame("session.started")
        runCurrent()
        assertEquals(1, r.peer.starts)
        r.host.toggleMic()
        assertEquals(listOf(true), r.peer.mic)
        r.host.toggleMic()
        runCurrent()
        assertEquals(listOf(true), r.peer.mic)
        assertTrue(r.state.muted)
        r.peer.input("Should not be displayed.")
        r.peer.reply("Here is a response.")
        runCurrent()
        assertFalse(r.state.lines.single().mine)
        r.host.toggleSound()
        assertEquals(0, r.peer.interrupts)
        r.host.interrupt()
        r.host.interrupt()
        r.host.toggleMic()
        runCurrent()
        assertEquals(1, r.peer.interrupts)
        assertEquals(listOf(true, false), r.peer.mic)
        assertEquals(listOf(true), r.peer.output)
        assertFalse(r.state.muted)
        assertTrue(r.state.silent)
        r.host.end()
        r.host.end()
        runCurrent()
        assertEquals(1, r.peer.stops)
        assertEquals(1, r.peer.disposals)
        assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), r.api.routes)
        assertTrue(r.drafts.isEmpty())
    }

    @Test fun lateSessionResultIsOnlyReleasedAndNeverAppliedAfterFocusLoss() = runTest {
        val r = Rig(this)
        val answer = CompletableDeferred<JSONObject>()
        r.api.session = { withContext(NonCancellable) { answer.await() } }
        r.start()
        runCurrent()
        assertEquals(listOf(STATUS_PATH, SESSION_PATH), r.api.routes)
        r.peer.lost(RealtimeIssue.Focus)
        assertEquals(1, r.peer.stops)
        assertTrue(r.state.finishing)
        r.host.setup()
        r.start()
        answer.complete(audioSession())
        runCurrent()
        assertEquals(RealtimeIssue.Focus, r.state.issue)
        assertFalse(r.state.finishing)
        assertEquals(0, r.peer.starts)
        assertNull(r.peer.answer)
        assertEquals(1, r.peer.disposals)
        assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), r.api.routes)
        assertEquals(1, r.peers.size)
    }

    @Test fun handoffCanOnlyStageExplicitlyReviewedUserWordsOnce() = runTest {
        val r = Rig(this)
        r.live()
        r.peer.input("Please draft ")
        r.peer.input("a garden sign.")
        r.peer.reply("A sign?")
        r.peer.frame("session.delegation.created")
        runCurrent()
        assertEquals(1, r.peer.stops)
        assertEquals(RealtimeIssue.Handoff, r.state.issue)
        assertEquals("Please draft a garden sign.", r.state.lines.first().words)
        r.host.review(r.state.attempt, r.state.lines.last().id)
        assertNull(r.state.review)
        r.host.review(r.state.attempt, r.state.lines.first().id)
        val original = requireNotNull(r.state.review)
        r.host.edit("password: fake")
        r.host.addToDraft(requireNotNull(r.state.review))
        r.host.edit("   ")
        r.host.addToDraft(requireNotNull(r.state.review))
        r.host.edit("  Please make\na sign. ")
        r.host.addToDraft(original)
        val reviewed = requireNotNull(r.state.review)
        r.visible = false
        r.host.addToDraft(reviewed)
        assertTrue(r.drafts.isEmpty())
        r.visible = true
        r.host.addToDraft(reviewed)
        r.host.addToDraft(reviewed)
        assertEquals(listOf("Please make a sign."), r.drafts)
        assertEquals(1, r.closes)
        assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), r.api.routes)
        assertTrue(r.state.lines.isEmpty())
    }

    @Test fun aLostRouteOrWindowCannotReopenAndLateCallbacksCannotStopANewCall() = runTest {
        val r = Rig(this)
        r.live()
        val first = r.peer
        val old = r.state.attempt
        first.input("First.")
        runCurrent()
        first.lost(RealtimeIssue.Route)
        r.host.away()
        runCurrent()
        assertEquals(RealtimeIssue.Route, r.state.issue)
        assertEquals(1, first.stops)
        r.start()
        runCurrent()
        assertEquals(1, r.peers.size)
        r.host.setup()
        r.live()
        first.lost(RealtimeIssue.Focus)
        first.input("Late.")
        r.peer.input("Second.")
        runCurrent()
        assertEquals(RealtimePhase.Live, r.state.phase)
        assertEquals("Second.", r.state.lines.single().words)
        r.host.away()
        runCurrent()
        assertEquals(RealtimeIssue.Away, r.state.issue)
        r.host.review(old, 1)
        assertNull(r.state.review)
        r.host.dispose()
        assertTrue(r.state.lines.isEmpty())
        assertEquals(0, r.closes)
        assertEquals(2, r.api.routes.count { it == RELEASE_PATH })
    }

    @Test fun changedProfileOrRuntimeMicPrivacyStopsWithoutForwarding() = runTest {
        val r = Rig(this)
        r.live()
        r.peer.broken = true
        r.host.checkForeground()
        runCurrent()
        assertEquals(RealtimeIssue.Privacy, r.state.issue)
        r.host.setup()
        r.live()
        r.peer.input("No transfer.")
        runCurrent()
        r.api.profile = "jasper"
        r.host.checkForeground()
        runCurrent()
        r.host.review(r.state.attempt, 1)
        assertNull(r.state.review)
        assertEquals(1, r.peer.stops)
        assertTrue(r.api.calls.all { it.profile == "ivy" })
        assertEquals(1, r.api.routes.count { it == RELEASE_PATH })
        assertTrue(r.drafts.isEmpty())
    }

    @Test fun rawFailuresAndTimeoutsAreSanitizedAndDoNotRetry() = runTest {
        val r = Rig(this)
        r.api.status = { throw IOException("sensitive fixture detail") }
        r.start()
        runCurrent()
        assertEquals(RealtimeIssue.Gateway, r.state.issue)
        assertFalse(r.state.toString().contains("sensitive"))
        r.host.setup()
        r.api.status = { delay(12_000); JSONObject() }
        r.start()
        advanceTimeBy(10_001)
        assertEquals(RealtimeIssue.Timeout, r.state.issue)
        assertTrue(r.peers.isEmpty())
        assertEquals(listOf(STATUS_PATH, STATUS_PATH), r.api.routes)

        val unanswered = Rig(this)
        unanswered.start()
        advanceTimeBy(15_001)
        assertEquals(RealtimeIssue.Timeout, unanswered.state.issue)
        assertEquals(0, unanswered.peer.starts)
        assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), unanswered.api.routes)
    }

    @Test fun explicitStopNeedsASettledWholePhraseAndSilenceHasABoundedCost() = runTest {
        val r = Rig(this)
        r.live()
        r.peer.input("stop")
        advanceTimeBy(1_000)
        r.peer.input(" watering the basil")
        advanceTimeBy(1_000)
        assertEquals(RealtimePhase.Live, r.state.phase)
        r.peer.frame("input_audio_buffer.speech_started")
        r.peer.input("Stop listening.")
        advanceTimeBy(1_501)
        assertEquals(RealtimePhase.Ended, r.state.phase)
        assertTrue(r.drafts.isEmpty())
        r.host.setup()
        r.live()
        advanceTimeBy(115_000)
        r.peer.input("Hello.")
        advanceTimeBy(119_999)
        assertEquals(RealtimePhase.Live, r.state.phase)
        advanceTimeBy(2)
        assertEquals(RealtimeIssue.Idle, r.state.issue)
        assertEquals(2, r.api.routes.count { it == RELEASE_PATH })
    }

    @Test fun explicitHourLimitAlsoAppliesDuringAnOngoingConversation() = runTest {
        val r = Rig(this)
        r.live()
        repeat(59) {
            advanceTimeBy(60_000)
            r.peer.input("More. ")
            runCurrent()
        }
        assertEquals(RealtimePhase.Live, r.state.phase)
        advanceTimeBy(60_001)
        assertEquals(RealtimeIssue.Limit, r.state.issue)
        assertEquals(1, r.peer.stops)
        assertEquals(1, r.peer.disposals)
    }

    @Test fun aServiceErrorOrUnsolicitedRequestCannotBeStagedOrStartAnotherSession() = runTest {
        for (event in listOf("error", "session.closed", "session.delegation.created",
            "response.function_call_arguments.done")) {
            val r = Rig(this)
            r.live()
            r.peer.reply("This is from the voice.")
            r.peer.frame(event)
            runCurrent()
            assertEquals(RealtimePhase.Ended, r.state.phase)
            r.host.review(r.state.attempt, r.state.lines.single().id)
            assertNull(r.state.review)
            assertTrue(r.drafts.isEmpty())
            assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), r.api.routes)
            assertEquals(1, r.peer.stops)
            assertEquals(1, r.peer.disposals)
        }
    }

    @Test fun disposalDuringAnUnmuteCannotRestartTheMicOrAcceptLatePhrases() = runTest {
        val r = Rig(this)
        r.live()
        r.host.toggleMic()
        runCurrent()
        r.host.toggleMic()
        assertTrue(r.state.changingMic)
        r.host.dispose()
        r.peer.input("Late.")
        r.peer.lost(RealtimeIssue.Route)
        r.host.toggleMic()
        r.start()
        runCurrent()
        assertEquals(1, r.peer.stops)
        assertEquals(1, r.peer.disposals)
        assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), r.api.routes)
        assertEquals(1, r.peers.size)
        assertTrue(r.state.lines.isEmpty())
        assertEquals(0, r.closes)
    }

    @Test fun draftCallbackFailureNeverReplaysTheOriginalConfirmation() = runTest {
        val r = Rig(this)
        r.live()
        r.peer.input("Draft a sign.")
        runCurrent()
        r.host.end()
        runCurrent()
        r.host.review(r.state.attempt, 1)
        val selection = requireNotNull(r.state.review)
        r.failDraft = true
        r.host.addToDraft(selection)
        r.failDraft = false
        r.host.addToDraft(selection)
        assertEquals(RealtimeIssue.Draft, r.state.issue)
        assertEquals(0, r.closes)
        assertTrue(r.drafts.isEmpty())
    }
}
