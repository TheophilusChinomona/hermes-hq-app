package com.hqbot.android.dictation

import com.hqbot.android.calls.callWave
import java.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DictationTranscriptionTest {
    private val target = DictationTarget("studio", "jasper", false)
    private fun wave() = callWave(shortArrayOf(100, -100, 450, -450), 0, 4)

    @Test fun oneProfileScopedWavRequestAndNoChatOrRecordingCommands() = runBlocking {
        val bytes = wave()
        val encoded = Base64.getEncoder().encodeToString(bytes)
        var calls = 0
        val text = transcribeDictation(bytes, target, { target }) { path, method, body, profile ->
            calls++
            assertEquals("/api/audio/transcribe", path)
            assertEquals("POST", method)
            assertEquals("jasper", profile)
            assertEquals(2, body.length())
            assertEquals("audio/wav", body.getString("mime_type"))
            assertEquals("data:audio/wav;base64,$encoded", body.getString("data_url"))
            JSONObject().put("transcript", "  Bring the yellow ribbon.  ")
        }
        assertEquals(1, calls)
        assertEquals("Bring the yellow ribbon.", text)
        assertTrue(bytes.all { it == 0.toByte() })
    }

    @Test fun disconnectedDemoAndChangedTargetsCannotReceiveTheClip() {
        val noRequest: suspend (String, String, JSONObject, String) -> JSONObject = { _, _, _, _ ->
            throw AssertionError("Unexpected upload")
        }
        for (current in listOf(null, target.copy(profile = "wren"), target.copy(account = "other"),
                target.copy(demo = true))) {
            val bytes = wave()
            assertThrows(DictationFailure::class.java) {
                runBlocking { transcribeDictation(bytes, target, { current }, noRequest) }
            }
            assertTrue(bytes.all { it == 0.toByte() })
        }
        for (bad in listOf(target.copy(demo = true), target.copy(account = ""), target.copy(profile = " "))) {
            assertThrows(DictationFailure::class.java) {
                runBlocking { transcribeDictation(wave(), bad, { bad }, noRequest) }
            }
        }
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { transcribeDictation(ByteArray(46), target, { target }, noRequest) }
        }
    }

    @Test fun lossOfOwnershipDuringEncodingOrInFlightRejectsTheResult() {
        var checks = 0
        assertThrows(DictationFailure::class.java) {
            runBlocking {
                transcribeDictation(wave(), target, { if (++checks == 1) target else null }) { _, _, _, _ ->
                    throw AssertionError("Cancelled during encoding")
                }
            }
        }
        var current = target
        assertThrows(DictationFailure::class.java) {
            runBlocking {
                transcribeDictation(wave(), target, { current }) { _, _, _, _ ->
                    current = target.copy(profile = "wren")
                    JSONObject().put("transcript", "obsolete")
                }
            }
        }
    }

    @Test fun cancellationDropsLateRepliesAndClearsTheLocalBuffer() = runBlocking {
        val bytes = wave()
        val started = CompletableDeferred<Unit>()
        val reply = CompletableDeferred<JSONObject>()
        val job = launch {
            transcribeDictation(bytes, target, { target }) { _, _, _, _ ->
                started.complete(Unit)
                reply.await()
            }
            throw AssertionError("Cancelled request delivered words")
        }
        started.await()
        job.cancelAndJoin()
        reply.complete(JSONObject().put("transcript", "late"))
        assertTrue(bytes.all { it == 0.toByte() })
    }

    @Test fun responsesMustBeCompleteAndNeverEchoServiceErrors() {
        val invalid = listOf(
            JSONObject(), JSONObject().put("transcript", 1),
            JSONObject().put("transcript", "x".repeat(WORD_LIMIT + 1)),
            JSONObject().put("transcript", "(unavailable: speech-to-text is off on the gateway)"),
            JSONObject().put("transcript", "(unavailable)"),
            JSONObject().put("transcript", "obsolete").put("ok", false),
            JSONObject().put("transcript", "obsolete").put("error", "internal detail"),
            JSONObject().put("transcript", "obsolete").put("success", false),
            JSONObject().put("transcript", "obsolete").put("partial", true),
            JSONObject().put("transcript", "obsolete").put("streaming", true),
            JSONObject().put("transcript", "obsolete").put("type", "delta"),
            JSONObject().put("transcript", "obsolete").put("status", "pending"),
            JSONObject().put("transcript", "obsolete").put("final", "true")
        )
        for (reply in invalid) {
            val error = assertThrows(DictationFailure::class.java) { dictationTranscript(reply) }
            assertEquals(DictationNote.Provider, error.note)
            assertFalse(error.message.orEmpty().contains("internal detail"))
        }
        assertEquals("", dictationTranscript(JSONObject().put("transcript", "(No speech detected)")))
        assertEquals("Windy.", dictationTranscript(JSONObject().put("final", true).put("transcript", "Windy.")))
    }
}
