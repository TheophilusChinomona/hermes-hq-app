package com.hqbot.android.calls

import org.junit.Assert.*
import org.junit.Test

class CallTurnTest {
    private val initial = ChatUpdate(id = "old", reply = "Nothing to replay.")
    private fun listen(options: CallOptions = CallOptions()) = CallTurn().chat(initial, 0).start(options, 10)
    private fun waiting(options: CallOptions = CallOptions()) = listen(options).let { it.heard(it.ticket, "My turn.", 20) }
    private fun reply(running: Boolean = false) = ChatUpdate(running, "Monday afternoon is free.", "final")

    @Test fun enteringPermissionReturningAndHistoryNeverStartACall() {
        val ready = CallTurn().chat(initial, 0).chat(reply(), 10)
        assertEquals(CallStage.Ready, ready.stage)
        assertEquals(0, ready.sent)
        assertEquals(ready, ready.resume(20))
        assertEquals(ready, ready.heard(0, "old transcript", 30))
        assertEquals(ready, ready.finishedSpeech(0, 40))
        assertEquals(ready, ready.approve(0))
        assertTrue(ready.lines.isEmpty())
        assertEquals(setOf("old", "final"), ready.knownIds)
        assertEquals(CallStage.Ready, ready.chat(reply(true), 50).start(CallOptions(), 60).stage)
    }

    @Test fun onlyOneNewFinalReplyCanSpeakThenTheMicReopens() {
        val capture = listen()
        val processing = capture.transcribing(capture.ticket)
        assertEquals(CallStage.Transcribing, processing.stage)
        val submitted = processing.heard(capture.ticket, "  My turn.\n", 20)
        assertEquals(1, submitted.sent)
        assertEquals("My turn.", submitted.lines.single().text)
        assertEquals(CallStage.Waiting, submitted.stage)
        assertEquals(submitted, submitted.heard(capture.ticket, "duplicate", 30))
        val busy = submitted.chat(reply(true), 40)
        assertEquals(CallStage.Waiting, busy.stage)
        assertEquals(0, busy.replies)
        val speaking = busy.chat(reply(), 50)
        assertEquals(CallStage.Speaking, speaking.stage)
        assertEquals(1, speaking.replies)
        assertEquals(speaking, speaking.chat(reply(), 51))
        assertEquals(speaking, speaking.finishedSpeech(capture.ticket, 52))
        val again = speaking.finishedSpeech(speaking.ticket, 55)
        assertEquals(CallStage.Listening, again.stage)
        assertEquals(again, again.chat(reply(), 60))
        assertEquals(again, again.heard(capture.ticket, "late", 60))
        val second = again.heard(again.ticket, "New question", 70)
        assertEquals(second, second.chat(reply().copy(reply = "Edited"), 80))
        assertEquals(second, second.chat(initial, 90))
        assertEquals(2, second.sent)
    }

    @Test fun aReplyRequiresBothFinalTextAndAFreshStableId() {
        val wait = waiting()
        assertEquals(wait, wait.chat(initial.copy(reply = "changed same id"), 50))
        assertEquals(wait, wait.chat(reply().copy(id = ""), 60))
        assertEquals(wait, wait.chat(reply().copy(reply = " "), 70))
        assertEquals(CallStage.Speaking, wait.chat(reply(), 80).stage)
        assertEquals(CallStage.Held, wait.chat(reply().copy(reply = "<analysis>hidden</analysis>"), 80).stage)
    }

    @Test fun holdLosesAllOutstandingTicketsAndNeedsExplicitResume() {
        val first = listen()
        val held = first.hold("Audio changed")
        assertEquals(CallStage.Held, held.stage)
        assertEquals(held, held.heard(first.ticket, "from the old mic", 150))
        val updated = held.chat(reply(), 160)
        assertEquals(CallStage.Held, updated.stage)
        val resumed = updated.resume(170)
        assertEquals(CallStage.Listening, resumed.stage)
        assertTrue(resumed.ticket > first.ticket)
        assertEquals(resumed, resumed.failure(first.ticket, "late failure"))
        assertEquals(resumed, resumed.heard(first.ticket, "stale after resume", 180))
        assertEquals(CallStage.Waiting, resumed.heard(resumed.ticket, "new", 200).chat(reply(), 210).stage)
    }

    @Test fun holdAndEndWhileSpeakingDoNotReopenOrResubmit() {
        val speaking = waiting().chat(reply(), 40)
        val held = speaking.hold()
        assertEquals(held, held.finishedSpeech(speaking.ticket, 60))
        val end = speaking.end()
        assertEquals(end, end.finishedSpeech(speaking.ticket, 80))
        assertEquals(end, end.start(CallOptions(), 90))
        assertEquals(end, end.resume(90))
        assertEquals(end, end.heard(speaking.ticket, "stale", 100))
        assertEquals(end, end.end())
    }

    @Test fun mutedInputDiscardsRecognitionButDoesNotCutOffPendingOutput() {
        val listening = listen()
        val muted = listening.toggleMic(50)
        assertEquals(CallStage.Muted, muted.stage)
        assertEquals(muted, muted.heard(listening.ticket, "cancelled", 60))
        assertEquals(CallStage.Listening, muted.toggleMic(70).stage)
        val pending = waiting()
        val waitMuted = pending.toggleMic(35)
        assertEquals(pending.ticket, waitMuted.ticket)
        val speaking = waitMuted.chat(reply(), 40)
        assertEquals(CallStage.Speaking, speaking.stage)
        assertEquals(CallStage.Muted, speaking.finishedSpeech(speaking.ticket, 100).stage)
        assertEquals(CallStage.Muted, speaking.toggleSpeech(150).stage)
    }

    @Test fun silentReplyCompletesOnlyTheAdmittedTurn() {
        val silent = waiting(CallOptions(readReplies = false)).chat(reply(), 40)
        assertEquals(CallStage.Listening, silent.stage)
        assertEquals(1, silent.replies)
        val speaking = waiting().chat(reply(), 80)
        val stopped = speaking.toggleSpeech(100)
        assertEquals(CallStage.Listening, stopped.stage)
        assertFalse(stopped.options.readReplies)
        assertEquals(stopped, stopped.finishedSpeech(speaking.ticket, 120))
        assertEquals(CallStage.Listening, stopped.toggleSpeech(130).chat(reply(), 140).stage)
    }

    @Test fun reviewEditsAreStagedAndCannotBeSubmittedTwice() {
        val mic = listen(CallOptions(review = true))
        val review = mic.heard(mic.ticket, "after lunch", 20).edit("Monday after lunch")
        assertEquals(0, review.sent)
        assertEquals(CallStage.Review, review.stage)
        assertEquals(review, review.approve(mic.ticket))
        val sent = review.approve(review.ticket)
        assertEquals("Monday after lunch", sent.lines.single().text)
        assertEquals(sent, sent.approve(review.ticket))
        val discarded = review.discard(review.ticket, 100)
        assertEquals("", discarded.draft)
        assertEquals(0, discarded.sent)
        assertEquals(discarded, discarded.approve(review.ticket))
        assertEquals(0, review.hold().approve(review.ticket).sent)
    }

    @Test fun noInputOrSpeechDuringChatConflictsAndSensitiveRequests() {
        val blocked = initial.copy(blocked = true)
        assertFalse(CallTurn().chat(blocked, 1).canStart)
        for (stage in listOf(listen(), waiting(), waiting().chat(reply(), 45))) {
            val held = stage.chat(blocked, 50)
            assertEquals(CallStage.Held, held.stage)
            assertEquals(held, held.resume(70))
            assertEquals(held, held.heard(stage.ticket, "Yes", 80))
            assertEquals(CallStage.Held, held.chat(initial, 90).stage)
        }
        val other = listen().chat(initial.copy(running = true), 50)
        assertEquals(CallStage.Held, other.stage)
        assertEquals(0, other.sent)
        val question = waiting().chat(reply().copy(blocked = true), 70)
        assertEquals(0, question.replies)
    }

    @Test fun standaloneStopCommandsNeverReachTheBot() {
        val listening = listen()
        for (text in listOf("Stop.", "HEy Hermes, stop listening!", "okay, PLEASE stop", "That’s all.",
            "End the conversation", "Good-bye!", "Never mind", "Stop it!", "  Hey, cancel.")) {
            val end = listening.heard(listening.ticket, text, 100)
            assertEquals(text, CallStage.Ended, end.stage)
            assertEquals(0, end.sent)
        }
        for (text in listOf("stop the job", "Tell Hermes to stop listening", "don't cancel that", "bye for now")) {
            assertEquals(text, 1, listening.heard(listening.ticket, text, 100).sent)
        }
    }

    @Test fun echoDoesNotSendAReplyBackToTheBotOrTriggerAStopWord() {
        val speaking = waiting().chat(reply(), 50)
        val ready = speaking.finishedSpeech(speaking.ticket, 100)
        val echo = ready.heard(ready.ticket, "Monday afternoon is free!", 200)
        assertEquals(CallStage.Listening, echo.stage)
        assertEquals(1, echo.sent)
        assertEquals(2, echo.heard(echo.ticket, "Monday afternoon is free", 6000).sent)
        assertTrue(likelyEcho("The next appointment", "The next appointment is at noon."))
        assertFalse(likelyEcho("Yes", "Yes, you can."))
        val stop = waiting().chat(reply().copy(reply = "Stop!"), 300)
        val again = stop.finishedSpeech(stop.ticket, 400)
        assertEquals(CallStage.Listening, again.heard(again.ticket, "stop", 420).stage)
    }

    @Test fun silenceIsBoundedAndCancelledTicketsStayInvalid() {
        val first = listen()
        val second = first.heard(first.ticket, "  ", 30_000)
        assertEquals(CallStage.Listening, second.stage)
        assertNotEquals(first.ticket, second.ticket)
        val held = second.heard(second.ticket, "", 120_010)
        assertEquals(CallStage.Held, held.stage)
        assertEquals(0, held.sent)
    }

    @Test fun secretAndPhoneProposalsPauseForReviewWithoutSpeaking() {
        val first = listen()
        assertEquals(0, first.heard(first.ticket, "My password is sample", 50).sent)
        val plan = "[Studio](hermes://phone-call?to=%2B12125550142&goal=Ask)"
        val paused = waiting().chat(ChatUpdate(false, plan, "phone"), 50)
        assertEquals(CallStage.Held, paused.stage)
        assertEquals(0, paused.replies)
        assertEquals(CallStage.Held, waiting().chat(ChatUpdate(false, "token=sample", "test"), 60).stage)
    }

    @Test fun interruptedAndReorderedTurnsPreserveConsentAndDeliveryInvariants() {
        val random = java.util.Random(831)
        var submissions = 0
        var spoken = 0
        repeat(120) { sequence ->
            var value = CallTurn().chat(initial, 0)
            val settings = CallOptions(review = sequence % 2 == 0, readReplies = sequence % 3 != 0)
            val read = mutableSetOf<String>()
            repeat(200) { step ->
                val before = value
                val ticket = before.ticket - if (random.nextInt(4) == 0) 1L else 0L
                val now = step * 1000L
                // Mix arbitrary stale callbacks with expected actions so later phases
                // (especially explicit review) also receive substantial coverage.
                val action = if (random.nextBoolean()) random.nextInt(18) else when (before.stage) {
                    CallStage.Ready -> if (before.canStart) 0 else 16
                    CallStage.Held -> if (before.blocked || before.running) 16 else 1
                    CallStage.Listening, CallStage.Transcribing -> 6
                    CallStage.Review -> 9
                    CallStage.Waiting -> 15
                    CallStage.Speaking -> 11
                    CallStage.Muted -> 3
                    CallStage.Ended -> error("unexpected automatic end")
                }
                val id = "reply-" + if (random.nextBoolean()) random.nextInt(12) else step
                value = when (action) {
                    0 -> before.start(settings, now)
                    1 -> before.resume(now, settings)
                    2 -> before.hold()
                    3 -> before.toggleMic(now)
                    4 -> before.toggleSpeech(now)
                    5 -> before.transcribing(ticket)
                    6, 7 -> before.heard(ticket, "New question", now)
                    8 -> before.heard(ticket, "", now)
                    9 -> before.approve(ticket)
                    10 -> before.discard(ticket, now)
                    11 -> before.finishedSpeech(ticket, now)
                    12 -> before.chat(ChatUpdate(running = true, id = id, reply = "generating"), now)
                    13 -> before.chat(ChatUpdate(blocked = true), now)
                    14 -> before.failure(ticket, "audio stopped")
                    else -> before.chat(ChatUpdate(id = id, reply = "Final $id"), now)
                }
                assertTrue(value.ticket in before.ticket..before.ticket + 1)
                assertTrue(value.replies <= value.sent)
                assertTrue(value.sent in before.sent..before.sent + 1)
                if (before.stage == CallStage.Ready && action != 0) assertEquals(CallStage.Ready, value.stage)
                if (before.stage == CallStage.Held && action != 1) assertEquals(CallStage.Held, value.stage)
                if (value.capturing) assertFalse(value.muted || value.blocked || value.running)
                if (value.sent != before.sent) {
                    submissions++
                    assertTrue(before.inForegroundCall)
                    assertFalse(before.blocked || before.running)
                    assertEquals(before.ticket, ticket)
                    assertEquals(CallStage.Waiting, value.stage)
                    if (before.options.review) {
                        assertEquals(9, action)
                        assertEquals(CallStage.Review, before.stage)
                    } else {
                        assertTrue(action in 6..7)
                        assertTrue(before.capturing)
                    }
                }
                if (value.replies > before.replies) {
                    assertTrue(action in 15..17)
                    assertEquals(CallStage.Waiting, before.stage)
                    assertFalse(id in before.knownIds)
                    assertTrue(read.add(id))
                    if (value.stage == CallStage.Speaking) spoken++
                }
            }
            val ended = value.end()
            assertEquals(ended, ended.heard(value.ticket, "late", 201_000).resume(202_000).approve(value.ticket))
        }
        assertTrue("Only $submissions submissions exercised", submissions > 100)
        assertTrue("Only $spoken replies exercised", spoken > 10)
    }

    @Test fun focusLossAtEveryPhaseInvalidatesAllFutureCallbacks() {
        val first = listen()
        val review = listen(CallOptions(review = true)).let { it.heard(it.ticket, "text", 20) }
        val wait = waiting()
        val speaking = wait.chat(reply(), 30)
        for (active in listOf(first, first.transcribing(first.ticket), review, wait, speaking, first.toggleMic(25))) {
            val held = active.hold()
            val late = held.heard(active.ticket, "late", 80).approve(active.ticket)
                .finishedSpeech(active.ticket, 90).chat(reply(), 100)
            assertEquals(CallStage.Held, late.stage)
            assertEquals(active.lines, late.lines)
            assertEquals(active.sent, late.sent)
        }
    }
}
