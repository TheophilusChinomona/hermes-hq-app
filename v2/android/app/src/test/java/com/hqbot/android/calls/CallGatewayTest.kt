package com.hqbot.android.calls

import com.hqbot.android.HqApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal class FictionalCallApi : HqApi {
    override var accountId = "fixture"
    override var profile = "jasper"
    override val profiles = listOf("jasper", "scout")
    override var demo = false
    val owner get() = CallOwner(accountId, profile, "jasper-main", demo)
    val requests = mutableListOf<String>()
    var handler: (String, JSONObject) -> JSONObject = { _, _ -> error("Unexpected request") }
    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        requests.add("$method $path $profile")
        return handler(path, if (method == "GET") JSONObject() else requireNotNull(body))
    }
    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        requests.add(method)
        return handler(method, params)
    }
    override suspend fun download(path: String, profile: String): ByteArray = error("No media download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("No audio files")
}

class CallGatewayTest {
    private val sample = shortArrayOf(0, 1, -1, 32000, -32000)
    private val wav get() = callWave(sample, 0, sample.size)

    @Test fun matchesHqPcmWaveAndTranscriptContract() = runBlocking {
        val view = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals("RIFF", String(wav, 0, 4))
        assertEquals(wav.size - 8, view.getInt(4))
        assertEquals("WAVEfmt ", String(wav, 8, 8))
        assertEquals(1, view.getShort(22).toInt())
        assertEquals(16000, view.getInt(24))
        assertEquals(32000, view.getInt(28))
        assertEquals(16, view.getShort(34).toInt())
        assertEquals("data", String(wav, 36, 4))
        assertEquals(sample.size * 2, view.getInt(40))
        sample.indices.forEach { assertEquals(sample[it], view.getShort(44 + it * 2)) }
        val api = FictionalCallApi()
        api.handler = { path, body ->
            assertEquals("/api/audio/transcribe", path)
            assertEquals(2, body.length())
            assertEquals("audio/wav", body.getString("mime_type"))
            assertEquals("data:audio/wav;base64," + Base64.getEncoder().encodeToString(wav), body.getString("data_url"))
            JSONObject().put("transcript", "  Original sample.  ")
        }
        assertEquals("Original sample.", CallGateway(api.owner, api).transcribe(wav))
        assertEquals(listOf("POST /api/audio/transcribe jasper"), api.requests)
    }

    @Test fun noDemoTrafficOrWrongOwnerRequests() {
        for (mutate in listOf<(FictionalCallApi) -> Unit>(
            { it.profile = "scout" }, { it.accountId = "different" }, { it.demo = true }
        )) {
            val api = FictionalCallApi()
            val gateway = CallGateway(api.owner, api)
            mutate(api)
            assertThrows(CallProblem::class.java) { runBlocking { gateway.transcribe(wav) } }
            assertThrows(CallProblem::class.java) { runBlocking { gateway.speak("Hello") } }
            assertThrows(CallProblem::class.java) { runBlocking { gateway.phoneResults() } }
            assertTrue(api.requests.isEmpty())
        }
        val api = FictionalCallApi().apply { demo = true }
        assertThrows(CallProblem::class.java) { runBlocking { CallGateway(api.owner, api).transcribe(wav) } }
        assertTrue(api.requests.isEmpty())
    }

    @Test fun invalidWavesAreRejectedBeforeLeavingTheDevice() {
        val api = FictionalCallApi()
        for (bad in listOf(ByteArray(20), ByteArray(64), wav.copyOf(wav.size - 1),
            wav.also { it[24] = 1 }, wav.also { it[0] = 0 }, wav.also { it[22] = 2 })) {
            assertThrows(IllegalArgumentException::class.java) { runBlocking { CallGateway(api.owner, api).transcribe(bad) } }
        }
        assertTrue(api.requests.isEmpty())
    }

    @Test fun malformedPartialAndFailedTranscriptsAreNeverFinal() {
        for (response in listOf(
            JSONObject().put("ok", false).put("transcript", "not okay"),
            JSONObject().put("partial", "preview").put("transcript", "draft"),
            JSONObject().put("success", false).put("transcript", "failed"),
            JSONObject().put("status", "pending").put("transcript", "draft"),
            JSONObject().put("final", "false").put("transcript", "draft"),
            JSONObject().put("type", "delta").put("transcript", "unfinished"),
            JSONObject().put("type", "partial").put("transcript", "preview"),
            JSONObject().put("final", false).put("transcript", "unfinished"),
            JSONObject().put("streaming", true).put("transcript", "draft"),
            JSONObject().put("transcript", 1),
            JSONObject().put("transcript", "a".repeat(40001)),
            JSONObject().put("error", "problem").put("transcript", "obsolete"),
            JSONObject().put("transcript", "(unavailable)")
        )) {
            val api = FictionalCallApi()
            api.handler = { _, _ -> response }
            val failure = assertThrows(CallProblem::class.java) { runBlocking { CallGateway(api.owner, api).transcribe(wav) } }
            assertFalse(failure.notice.contains("problem"))
        }
    }

    @Test fun accountChangesDuringRequestInvalidateTheResult() {
        val api = FictionalCallApi()
        api.handler = { _, _ -> api.profile = "scout"; JSONObject().put("transcript", "late") }
        assertThrows(CallProblem::class.java) { runBlocking { CallGateway(api.owner, api).transcribe(wav) } }
        assertEquals(1, api.requests.size)
    }

    @Test fun speechUsesOnlyEmbeddedAudioFromSelectedBot() = runBlocking {
        val api = FictionalCallApi()
        api.handler = { _, body ->
            assertEquals(1, body.length())
            assertEquals("Read this", body.getString("text"))
            JSONObject().put("data_url", "data:audio/mpeg;base64,YQ==")
        }
        assertArrayEquals(byteArrayOf(97), CallGateway(api.owner, api).speak("Read this"))
        assertEquals(listOf("POST /api/audio/speak jasper"), api.requests)
        for (kind in listOf("mpeg", "wav", "x-wav", "flac", "ogg", "aac", "mp4", "webm")) {
            assertArrayEquals(byteArrayOf(97), speechBytes(JSONObject().put("data_url", "data:audio/$kind;base64,YQ==")))
        }
    }

    @Test fun noRemoteResourcesMalformedOrOversizedClips() {
        for (url in listOf("https://example.org/file.wav", "data:text/html;base64,YQ==", "data:audio/mpeg;base64,",
            "data:audio/wav;base64,abc!", "data:audio/wav;base64,YQ==\n", "data:audio/mpeg;base64," + "A".repeat(8388608))) {
            assertThrows(CallProblem::class.java) { speechBytes(JSONObject().put("data_url", url)) }
        }
        assertThrows(CallProblem::class.java) {
            speechBytes(JSONObject().put("data_url", "data:audio/mpeg;base64,YQ==").put("ok", false))
        }
    }

    @Test fun aPlayablePayloadWithIncompleteStatusDoesNotStartSpeech() {
        val clip = "data:audio/mpeg;base64,YQ=="
        for (status in listOf("pending", "partial", "failed", "cancelled")) {
            assertThrows(CallProblem::class.java) {
                speechBytes(JSONObject().put("data_url", clip).put("status", status))
            }
        }
        assertArrayEquals(byteArrayOf(97),
            speechBytes(JSONObject().put("data_url", clip).put("status", "completed").put("final", true)))
    }

    @Test fun silenceAndClicksCannotProduceAudioToUpload() {
        val detector = VoiceActivity()
        val silence = ShortArray(18 * CALL_RATE)
        repeat(900) { i ->
            if (i == 5) silence.fill(12000, 5 * 320, 6 * 320)
            assertEquals(i == 899, detector.append(silence, i * 320, 320))
        }
        assertNull(detector.wave(silence))
    }

    @Test fun endOfPhraseAfterPauseKeepsOnlyShortLeadInAndTail() {
        val detector = VoiceActivity()
        val samples = ShortArray(3 * CALL_RATE)
        samples.fill(1000, CALL_RATE, CALL_RATE + 3200)
        repeat(115) { i -> assertEquals(i == 114, detector.append(samples, i * 320, 320)) }
        val encoded = checkNotNull(detector.wave(samples))
        assertEquals(44 + 2 * (CALL_RATE / 3 + 3200 + CALL_RATE / 4), encoded.size)
        transcriptBody(encoded)
    }

    @Test fun fallbackSkipsCompletedChunksAndNeverRetriesTheGateway() = runBlocking {
        val calls = mutableListOf<String>()
        playSpeech(listOf("A", "B", "C"), true, remote = { text, start ->
            calls += "remote $text"
            if (text == "B") error("fixture failure")
            start()
        }, local = { calls += "local $it" }, fallback = { calls += "fallback" })
        assertEquals(listOf("remote A", "remote B", "fallback", "local B", "local C"), calls)
    }

    @Test fun interruptionOrUnknownPlaybackProgressCannotReplayAnything() {
        val calls = mutableListOf<String>()
        assertThrows(CallProblem::class.java) {
            runBlocking {
                playSpeech(listOf("A", "B"), true, remote = { _, start -> start(); error("stopped partway") },
                    local = { calls += it }, fallback = { calls += "fallback" })
            }
        }
        assertThrows(CancellationException::class.java) {
            runBlocking {
                playSpeech(listOf("A", "B"), true, remote = { _, _ -> throw CancellationException() },
                    local = { calls += it }, fallback = { calls += "fallback" })
            }
        }
        assertTrue(calls.isEmpty())
    }
}
