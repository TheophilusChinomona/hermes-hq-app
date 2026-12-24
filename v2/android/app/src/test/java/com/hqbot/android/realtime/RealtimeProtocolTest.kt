package com.hqbot.android.realtime

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class RealtimeProtocolTest {
    @Test fun onlyThePinnedSessionEventsBuildSpokenLines() {
        val frames = RealtimeFrames()
        assertEquals(RealtimeEvent.Started, frames.read("""{"type":"session.started","session":{"id":"fixture"}}"""))
        val user = frames.read("""{"type":"session.input_transcript.delta","delta":"Hi ","start_ms":1,"end_ms":5}""")
            as RealtimeEvent.Fragment
        assertTrue(user.mine)
        assertEquals("Hi ", user.delta)
        val voice = frames.read("""{"type":"session.output_transcript.delta","delta":"Hello"}""") as RealtimeEvent.Fragment
        assertFalse(voice.mine)
        assertEquals("Hello", voice.delta)
        assertEquals(RealtimeEvent.SpeechStarted, frames.read("""{"type":"input_audio_buffer.speech_started"}"""))
        assertEquals(RealtimeEvent.Boundary, frames.read("""{"type":"response.done","response":{"status":"cancelled"}}"""))
        assertEquals(RealtimeEvent.Ended, frames.read("""{"type":"session.closed","reason":"closed"}"""))
        assertNull(frames.read("""{"type":"session.update","instructions":"ignored"}"""))
        assertNull(frames.read("""{"type":"conversation.item.input_audio_transcription.completed","transcript":"ignored"}"""))
    }

    @Test fun toolArgumentsAreNeverUsedAsATranscriptOrACommand() {
        val frames = RealtimeFrames()
        val request = frames.read("""{"type":"session.delegation.created","delegation":{"id":"demo","request":"click"}}""")
            as RealtimeEvent.Delegation
        assertEquals("demo", request.id)
        assertFalse(request.toString().contains("click"))
        assertEquals(RealtimeEvent.UnsupportedRequest,
            frames.read("""{"type":"response.function_call_arguments.done","arguments":"do something"}"""))
        assertNull(frames.read("""{"type":"approval","text":"yes"}"""))
        assertNull(frames.read("""{"type":"error","error":{"code":"context_injection_incomplete"}}"""))
        assertEquals(RealtimeEvent.Failed, frames.read("""{"type":"error","error":{"message":"private detail"}}"""))
        val controls = RealtimeControl.entries.map { JSONObject(it.frame) }
        val instruction = controls.single { it.getString("type") == "session.instructions.append" }
        assertEquals("The user interrupted. Stop speaking now and listen.", instruction.getString("content"))
        assertTrue(instruction.has("delegation_id") && instruction.isNull("delegation_id"))
        assertTrue(controls.filterNot { it === instruction }.all { it.length() == 1 })
        assertEquals(setOf("session.close", "session.input_audio.mute", "session.input_audio.unmute",
            "session.instructions.append"),
            controls.map { it.getString("type") }.toSet())
    }

    @Test fun differentEventIdsCannotReplayADelegationAndSessionMixupsFailClosed() {
        val frames = RealtimeFrames()
        fun ask(id: Any?, event: String) = frames.read(JSONObject().put("type", "session.delegation.created")
            .put("event_id", event).put("delegation", JSONObject().put("id", id)).toString())
        assertEquals(RealtimeEvent.Started, frames.read("""{"type":"session.started","session":{"id":"one"}}"""))
        for ((index, id) in listOf(null, 2, "", "a b", "a/b", "a\nb", "x".repeat(257)).withIndex()) {
            assertEquals(RealtimeEvent.UnsupportedRequest, ask(id, "bad$index"))
        }
        assertTrue(ask("aa-1:2.3_4", "a") is RealtimeEvent.Delegation)
        assertNull(ask("aa-1:2.3_4", "b"))
        assertNull(ask("x", "b"))
        repeat(499) { assertTrue(ask("request-$it", "event-$it") is RealtimeEvent.Delegation) }
        assertEquals(RealtimeEvent.Failed, ask("too-many", "next"))
        assertEquals(RealtimeEvent.Failed, frames.read("""{"type":"session.started","session":{"id":"two"}}"""))
        assertEquals(RealtimeEvent.Failed, frames.read("""{"type":"session.input_transcript.delta","session_id":"two","delta":"hi"}"""))
    }

    @Test fun aRequestContainsOnlyFreshUserWordsAcrossDeltasAndShortInterjections() {
        val words = RealtimeTranscript()
        words.append(RealtimeEvent.Fragment(false, "Do the old task."))
        assertNull(words.takeRequest())
        words.append(RealtimeEvent.Fragment(true, "Plan"))
        words.append(RealtimeEvent.Fragment(true, " a trip"))
        words.append(RealtimeEvent.Fragment(false, "Okay."))
        words.responseEnded()
        words.beginSpeech()
        words.append(RealtimeEvent.Fragment(true, "for Thursday."))
        assertEquals("Plan a trip for Thursday.", words.takeRequest())
        assertNull(words.takeRequest())
        words.appendReply("Sample result.")
        words.append(RealtimeEvent.Fragment(true, "First question"))
        words.append(RealtimeEvent.Fragment(false, "Here is a complete answer to the first question for you."))
        words.append(RealtimeEvent.Fragment(true, "Second question"))
        assertEquals("Second question", words.takeRequest())
        val restored = RealtimeTranscript(words.lines)
        assertNull(restored.takeRequest())
        assertTrue(restored.append(RealtimeEvent.Fragment(true, "Next")).id > words.lines.last().id)
        assertEquals("Next", restored.takeRequest())
        assertTrue(restored.lines.single { it.bot }.words == "Sample result.")
    }

    @Test fun completeAnswersPendingSpeechAndEndCommandsCannotReuseAPriorQuestion() {
        val words = RealtimeTranscript()
        words.append(RealtimeEvent.Fragment(true, "Ask about the garden."))
        words.append(RealtimeEvent.Fragment(false, "Here is a complete answer to the first question for you."))
        assertNull(words.takeRequest())
        words.append(RealtimeEvent.Fragment(true, "Old request"))
        words.beginSpeech()
        assertNull(words.takeRequest())
        words.append(RealtimeEvent.Fragment(true, "Old request"))
        words.append(RealtimeEvent.Fragment(false, "Let me check."))
        words.beginSpeech()
        words.append(RealtimeEvent.Fragment(true, "Stop listening!"))
        assertEquals("Stop listening!", words.takeRequest())
    }

    @Test fun aClippedOrSplitPrivateRequestCannotBecomeAReviewableSuffix() {
        val transcript = RealtimeTranscript()
        repeat(TRANSCRIPT_LIMIT + 1) {
            transcript.separate()
            transcript.append(RealtimeEvent.Fragment(true, "line $it"))
        }
        assertNull(transcript.takeRequest())
        transcript.append(RealtimeEvent.Fragment(true, "My password"))
        transcript.append(RealtimeEvent.Fragment(false, "Okay"))
        transcript.append(RealtimeEvent.Fragment(true, "is fictional"))
        assertNull(transcript.takeRequest())
        for (bad in listOf(" /clear", "  ", "Stop listening!", "[card answer] yes", "<voice-chat>hello",
            "password: test", "Bearer example", "MEDIA:fake", "A\u202dc", "x".repeat(6001))) {
            assertNull(delegationWords(bad))
        }
        assertEquals("Stop the timer", delegationWords("  Stop\nthe timer  "))
    }

    @Test fun commentaryIsBoundedAndPreservesUnicodeAndOnlyTheReviewedId() {
        val words = "x".repeat(APPEND_LIMIT - 1) + "🌿" + "y".repeat(2 * APPEND_LIMIT) + " \"hi\""
        val answer = spokenResult(words) as RealtimeResult.Answer
        val pieces = RealtimeAppend.reply("call.1", answer).map { JSONObject(it.frame) }
        assertTrue(pieces.size >= 3)
        pieces.forEach {
            assertEquals(setOf("type", "delegation_id", "content"), it.keys().asSequence().toSet())
            assertEquals("session.commentary.append", it.getString("type"))
            assertEquals("call.1", it.getString("delegation_id"))
            val part = it.getString("content")
            assertTrue(part.length in 1..APPEND_LIMIT)
            assertFalse(part.last().isHighSurrogate())
            assertFalse(part.first().isLowSurrogate())
        }
        assertEquals(words, pieces.joinToString("") { it.getString("content") })
        val note = JSONObject(RealtimeAppend.note("call.2", RealtimeNoteKind.Declined).frame)
        assertEquals("session.thinking.append", note.getString("type"))
        assertEquals("call.2", note.getString("delegation_id"))
        assertThrows(IllegalArgumentException::class.java) { RealtimeAppend.reply("bad/id", answer) }
        assertThrows(IllegalArgumentException::class.java) {
            RealtimeAppend.reply("call", RealtimeResult.Answer("token=example"))
        }
        for (hidden in listOf("password is fictional", "SILENT", "[NO_REPLY]", "MEDIA:fake", "x".repeat(6001))) {
            assertEquals(RealtimeResult.NoSpeech, spokenResult(hidden))
        }
    }

    @Test fun duplicateIdsAreIgnoredButIdenticalDeltasAreRetained() {
        val frames = RealtimeFrames()
        val a = """{"type":"session.input_transcript.delta","delta":"very ","event_id":"a"}"""
        val b = """{"type":"session.input_transcript.delta","delta":"very ","event_id":"b"}"""
        val transcript = RealtimeTranscript()
        transcript.append(frames.read(a) as RealtimeEvent.Fragment)
        assertNull(frames.read(a))
        transcript.append(frames.read(b) as RealtimeEvent.Fragment)
        repeat(1100) {
            assertNull(frames.read("""{"type":"session.update","event_id":"event-$it"}"""))
        }
        assertNull(frames.read(a))
        transcript.append(RealtimeEvent.Fragment(true, "green"))
        assertEquals("very very green", transcript.lines.single().words)
        transcript.separate()
        transcript.append(RealtimeEvent.Fragment(true, "Another thought."))
        transcript.append(RealtimeEvent.Fragment(false, "I see."))
        assertEquals(listOf(true, true, false), transcript.lines.map { it.mine })
        assertEquals(listOf(1L, 2L, 3L), transcript.lines.map { it.id })
    }

    @Test fun malformedAndOversizedFramesDoNotExposeTheirText() {
        val frames = RealtimeFrames()
        for (bad in listOf(
            "", "not json", "{}", """{"type":"session.input_transcript.delta","delta":7}""",
            """{"type":"session.started","event_id":"invalid/id"}""",
            JSONObject().put("type", "session.input_transcript.delta").put("delta", "a".repeat(PHRASE_LIMIT + 1)).toString(),
            "x".repeat(EVENT_LIMIT + 1)
        )) assertEquals(RealtimeEvent.Failed, frames.read(bad))
    }

    @Test fun transcriptIsBoundedAndPrivateOrTruncatedPhrasesLoseTheirPrefix() {
        val transcript = RealtimeTranscript()
        repeat(TRANSCRIPT_LIMIT + 5) {
            transcript.separate()
            transcript.append(RealtimeEvent.Fragment(true, it.toString()))
        }
        assertEquals(TRANSCRIPT_LIMIT, transcript.lines.size)
        assertEquals("5", transcript.lines.first().words)
        transcript.separate()
        transcript.append(RealtimeEvent.Fragment(true, "My pass"))
        val failure = runCatching { transcript.append(RealtimeEvent.Fragment(true, "word is fictional")) }.exceptionOrNull()
        assertEquals(RealtimeIssue.Private, (failure as RealtimeFailure).issue)
        assertFalse(transcript.lines.any { it.words.contains("pass") })
        val full = RealtimeTranscript()
        full.append(RealtimeEvent.Fragment(true, "a".repeat(PHRASE_LIMIT)))
        assertTrue(runCatching { full.append(RealtimeEvent.Fragment(true, "b")) }.isFailure)
        assertTrue(full.lines.isEmpty())
        repeat(5) {
            full.separate()
            full.append(RealtimeEvent.Fragment(true, it.toString().repeat(PHRASE_LIMIT)))
        }
        assertEquals(4, full.lines.size)
        assertEquals("1".repeat(PHRASE_LIMIT), full.lines.first().words)
    }

    @Test fun editingCannotIntroducePrivateTextOrInvisibleDirections() {
        assertEquals("How about thyme?", reviewedPhrase("  How about\nthyme?\t"))
        for (bad in listOf(" ", "x".repeat(PHRASE_LIMIT + 1), "My password is fictional",
            "Authorization: example", "token=fiction", "a\u202eb", "a\u0000b", "<think>not speech</think>",
            "[system] internal", "https://sample:demo@example.invalid", "hq://phone-call?example",
            "unpaired \uD800", "\uDC00low")) {
            assertNull(reviewedPhrase(bad))
        }
        assertTrue(isEndPhrase("Okay, stop listening!"))
        assertTrue(isEndPhrase("End the call."))
        assertFalse(isEndPhrase("Stop the kitchen timer."))
        assertFalse(isEndPhrase("Please don't say goodbye."))
    }
}
