package com.hqbot.android.calls

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CallLiveTest {
    private fun grokEvent(raw: String) = GrokFrames().read(raw)
    private val settings = CallOptions(grokLive = true)
    private val endpoint = "wss://api.x.ai/v1/realtime?model=demo"
    private fun setup() = JSONObject().put("url", endpoint).put("client_secret", JSONObject().put("value", "fictional-unit"))
        .put("session_update", JSONObject("""{"type":"session.update","session":{"audio":{"input":{"format":{"rate":16000}},"output":{"format":{"rate":24000}}}}}"""))
    private val final = GrokEvent.FinalInput("input-1", "Check the drawings.")
    private val ask = GrokEvent.Ask("call-1", "Review the drawings.")
    private fun GrokExchange.accept(value: GrokEvent) = receive(value, false) {}

    @Test fun statusAloneDoesNotRequestCredentialsOrOpenASession() = runBlocking {
        val api = FictionalCallApi()
        api.handler = { _, _ -> JSONObject("""{"ok":true,"engines":{"grok-live":{"available":true},"gpt-live":{"available":false}}}""") }
        val state = CallGateway(api.owner, api).status()
        assertEquals(true, state.grok)
        assertEquals(false, state.gpt)
        assertEquals(listOf("GET /api/audio/voice-live/status jasper"), api.requests)
    }

    @Test fun failedAndUnavailableStatusNeverProvisionAConversation() {
        for (reply in listOf("""{"ok":false}""", """{"engines":{"grok-live":{"available":false}}}""")) {
            val api = FictionalCallApi()
            api.handler = { _, _ -> JSONObject(reply) }
            assertThrows(CallProblem::class.java) { runBlocking { CallGateway(api.owner, api).openGrok() } }
            assertEquals(listOf("GET /api/audio/voice-live/status jasper"), api.requests)
        }
    }

    @Test fun provisionOnlyTheReviewedEngineWithoutChatHistoryOrDraft() = runBlocking {
        val api = FictionalCallApi()
        api.handler = { path, body ->
            if (path.endsWith("status")) JSONObject("""{"available":true,"mode":"grok-live"}""")
            else {
                assertEquals("""{"engine":"grok-live"}""", body.toString())
                setup()
            }
        }
        val result = CallGateway(api.owner, api).openGrok()
        assertEquals(16000, result.rate)
        assertEquals(endpoint, result.url)
        assertEquals("xai-client-secret.fictional-unit", result.protocol)
        assertFalse(result.toString().contains("fictional-unit"))
        assertFalse(result.update.contains("fictional-unit"))
        assertEquals(listOf("GET /api/audio/voice-live/status jasper", "POST /api/audio/voice-live/session jasper"), api.requests)
    }

    @Test fun legacyGrokRequiresPositiveReadinessAndUsesNoExtraBody() = runBlocking {
        val api = FictionalCallApi()
        api.handler = { path, body ->
            when (path) {
                LIVE_ROOT + "status" -> JSONObject()
                LEGACY_GROK + "status" -> JSONObject().put("ok", true).put("available", true)
                LEGACY_GROK + "session" -> {
                    assertEquals(0, body.length())
                    JSONObject().put("token", "demo-fixture").put("url", endpoint)
                }
                else -> error("Unexpected path")
            }
        }
        val setup = CallGateway(api.owner, api).openGrok()
        assertEquals(24000, setup.rate)
        assertTrue(setup.update.contains("ask_agent"))
        assertEquals(3, api.requests.size)
    }

    @Test fun onlyTheSupportedXaiAudioEndpointAndFormatAreAccepted() {
        for (value in listOf("https://api.x.ai/v1/realtime", "wss://api.x.ai.example.invalid/v1/realtime",
            "wss://sample@api.x.ai/v1/realtime", "wss://api.x.ai:8443/v1/realtime", "wss://api.x.ai/elsewhere",
            "wss://api.x.ai/v1/realtime#extra", "wss://api.x.ai/v1/realtime?model=fictional-unit")) {
            val result = assertThrows(CallProblem::class.java) { grokSetup(setup().put("url", value)) }
            assertFalse(result.notice.contains("fictional-unit"))
        }
        val mismatch = setup()
        mismatch.getJSONObject("session_update").getJSONObject("session").getJSONObject("audio")
            .getJSONObject("output").getJSONObject("format").put("rate", 16000)
        assertThrows(CallProblem::class.java) { grokSetup(mismatch) }
        assertThrows(CallProblem::class.java) { grokSetup(setup().put("token", "invalid\nkey")) }
    }

    @Test fun onlyFinalInputAndCompletedOutputCanAdvanceALiveTurn() {
        assertNull(grokEvent("""{"type":"conversation.item.input_audio_transcription.delta","delta":"never send"}"""))
        assertNull(grokEvent("""{"type":"conversation.item.input_audio_transcription.updated","transcript":"preview"}"""))
        val exchange = GrokExchange()
        val completed = checkNotNull(grokEvent("""{"type":"conversation.item.input_audio_transcription.completed","item_id":"input-1","transcript":"Hello"}"""))
        val heard = mutableListOf<String>()
        repeat(2) { assertNull(exchange.receive(completed, false) { heard += it }) }
        assertEquals(listOf("Hello"), heard)
        assertNull(exchange.accept(checkNotNull(grokEvent("""{"type":"response.audio_transcript.delta","delta":"Hi"}"""))))
        assertNull(exchange.accept(checkNotNull(grokEvent("""{"type":"response.output_audio.delta","delta":"AAAAAA=="}"""))))
        val result = checkNotNull(exchange.accept(GrokEvent.Done("r-1")))
        assertEquals("Hi", result.output)
        assertEquals("Hello", result.input)
        val wave = liveWave(checkNotNull(result.pcm))
        assertEquals(24_000, ByteBuffer.wrap(wave).order(ByteOrder.LITTLE_ENDIAN).getInt(24))
        val call = CallTurn().start(settings, 0)
        val speaking = call.liveResult(call.ticket, result, 10)
        assertEquals(CallStage.Speaking, speaking.stage)
        assertEquals(speaking, speaking.liveResult(call.ticket, result, 20))
        assertThrows(CallProblem::class.java) { exchange.accept(GrokEvent.Done("r-1")) }
    }

    @Test fun handoffNeedsNewFinalSpeechThenOneReviewAndExplicitSubmission() {
        assertThrows(CallProblem::class.java) { GrokExchange().accept(ask) }
        val exchange = GrokExchange()
        exchange.accept(final)
        exchange.accept(ask)
        exchange.accept(ask)
        val result = checkNotNull(exchange.accept(GrokEvent.Done("r1")))
        val listening = CallTurn().start(settings, 0)
        assertEquals(listening, listening.heard(listening.ticket, "bypass", 5))
        val review = listening.liveResult(listening.ticket, result, 10)
        assertEquals(CallStage.Review, review.stage)
        assertEquals(0, review.sent)
        assertEquals("Check the drawings.", review.spokenRequest)
        assertEquals("Review the drawings.", review.draft)
        val approved = review.approve(review.ticket)
        assertEquals(CallStage.Waiting, approved.stage)
        assertEquals(1, approved.sent)
        assertEquals(approved, approved.approve(review.ticket))
        assertEquals(0, review.discard(review.ticket, 20).sent)
        assertEquals(0, review.hold().approve(review.ticket).sent)
        assertNull(exchange.accept(final))
        assertThrows(CallProblem::class.java) { exchange.accept(GrokEvent.Ask("call-2", "Another request")) }
    }

    @Test fun stopAndCancelledEventsHaveNoAudioOrHandoff() {
        val listening = CallTurn().start(settings, 0)
        val ended = listening.liveResult(listening.ticket, GrokResult("Hey Hermes, stop listening.", "", null, ask), 20)
        assertEquals(CallStage.Ended, ended.stage)
        assertEquals(0, ended.sent)
        val partial = GrokExchange().apply { accept(final); accept(GrokEvent.Audio(byteArrayOf(1, 2))) }
        for (status in listOf("cancelled", "failed", "incomplete")) {
            val event = checkNotNull(grokEvent("""{"type":"response.done","response":{"status":"$status"}}"""))
            assertThrows(CallProblem::class.java) { partial.accept(event) }
        }
        assertEquals(GrokEvent.Failed, grokEvent("""{"type":"response.audio.delta","delta":"abc!"}"""))
        assertEquals(GrokEvent.Failed, grokEvent("""{"type":"response.audio.delta","delta":"YQ=="}"""))
        assertEquals(GrokEvent.Failed, grokEvent("""{"type":"response.function_call_arguments.done","name":"other"}"""))
    }

    @Test fun framesDeduplicateEventsWithoutSuppressingRepeatedWordsOrSilence() {
        val receiver = GrokFrames()
        val exchange = GrokExchange()
        exchange.accept(final)
        val transcript = """{"event_id":"a","type":"response.audio_transcript.delta","response_id":"r","delta":"ha "}"""
        val audio = """{"event_id":"b","type":"response.audio.delta","response_id":"r","delta":"AAA="}"""
        for (frame in listOf(transcript, audio)) {
            exchange.accept(requireNotNull(receiver.read(frame)))
            assertNull(receiver.read(frame))
        }
        exchange.accept(requireNotNull(receiver.read(transcript.replace("\"a\"", "\"c\""))))
        exchange.accept(requireNotNull(receiver.read(audio.replace("\"b\"", "\"d\""))))
        val done = """{"type":"response.done","response":{"id":"r","status":"completed"}}"""
        val response = requireNotNull(exchange.accept(requireNotNull(receiver.read(done))))
        assertEquals("ha ha", response.output)
        assertArrayEquals(ByteArray(4), response.pcm)
        assertNull(receiver.read(done))
        assertNull(receiver.read(audio.replace("\"b\"", "\"late\"")))
        assertNull(receiver.read(transcript.replace("\"a\"", "\"stale\"")))
    }

    @Test fun interleavedOrMalformedLiveResponseIdsNeverJoinTwoReplies() {
        val reader = GrokFrames()
        val chunk = """{"type":"response.audio.delta","response_id":"one","delta":"AAA="}"""
        assertTrue(reader.read(chunk) is GrokEvent.Audio)
        assertEquals(GrokEvent.Failed, reader.read(chunk.replace("one", "two")))
        assertEquals(GrokEvent.Failed, reader.read("""{"type":"response.done","response":{"id":"two"}}"""))
        assertEquals(GrokEvent.Failed, reader.read("""{"type":"session.updated","event_id":"malformed id"}"""))
    }

    @Test fun speakingAHandoffResultCannotCreateAnotherTask() {
        val exchange = GrokExchange()
        assertThrows(CallProblem::class.java) { exchange.receive(ask, true) {} }
        val frames = grokAnswer("call-1", "Reviewed.", true)
        val answer = JSONObject(frames.first()).getJSONObject("item")
        assertEquals("call-1", answer.getString("call_id"))
        assertEquals("Reviewed.", JSONObject(answer.getString("output")).getString("answer"))
        assertEquals("none", JSONObject(frames.last()).getJSONObject("response").getString("tool_choice"))
        assertEquals(1, grokAnswer("call-1", "Declined.", false).size)
        assertThrows(IllegalArgumentException::class.java) { grokAnswer("call-1", "password=fixture", true) }
    }
}
