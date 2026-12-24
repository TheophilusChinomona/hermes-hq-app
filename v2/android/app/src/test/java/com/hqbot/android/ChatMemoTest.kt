package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChatMemoTest {
    private val pick = Picked("local", "voice-memo.m4a", "audio/mp4", 3)
    private val draft = Draft("The gallery", listOf(pick), recording = DraftMemo(pick.id, "Brass samples"))
    private val path = "/studio/Voice notes/voice-memo-2.m4a"

    @Test fun nativeRepresentationPreservesTypedTextAndDistinguishesGeneratedNames() {
        val reference = "MEDIA:\"$path\"\n\nVoice memo transcript: Brass samples"
        assertEquals(reference, ChatMemo.reference(path, "  Brass\nsamples  "))
        val parsed = ChatMemo.read("  " + reference.replace("\n", "\r\n") + "\r\n\r\nThe gallery ")!!
        assertEquals(path, parsed.path)
        assertEquals("Voice Memo", parsed.title)
        assertEquals(draft.renderedText(), parsed.summary)
        assertEquals("Brass samples\n\nThe gallery", parsed.copyText)
        assertEquals("ChatMemo", parsed.toString())
        assertEquals("Ivy.WAV", ChatMemo.read("MEDIA:\"C:\\studio\\Ivy.WAV\"")!!.title)
    }

    @Test fun noTranscriptAndDisabledSpeechNeverExposeGatewayPaths() {
        for (caption in listOf("", "Voice memo transcript: (unavailable)",
            "Voice memo transcript: (unavailable: speech-to-text is off on the gateway)")) {
            val text = "MEDIA:\"$path\"\n\n$caption"
            assertEquals("Voice Memo: (no transcript)", ChatMemo.read(text)!!.copyText)
            assertEquals("Review", ChatMemo.read("$text\n\nReview")!!.copyText)
        }
        assertEquals("(No speech detected)", ChatMemo.read(ChatMemo.reference(path, "(No speech detected)")!!)!!.words)
    }

    @Test fun onlyAbsoluteLocalAudioPathsAreRecognized() {
        for (bad in listOf("relative.wav", "~/voice.wav", "../a.wav", "/draft/../e.wav", "file:///a.wav",
            "https://example.test/voice.wav", "//elsewhere/voice.wav", "\\\\pc\\notes\\voice.wav",
            "/a\\bad.aac", "/a.bad.mp4", "/bad\nlink.wav", "/a\"b.wav", "/wavfile", "/bad\u0001.wav")) {
            assertNull(bad, ChatMemo.reference(bad, ""))
            assertNull(bad, ChatMemo.read("MEDIA:\"$bad\""))
        }
        assertNull(ChatMemo.read("Mentioned MEDIA:\"$path\""))
        assertNull(ChatMemo.read("MEDIA:\"$path\" in prose"))
    }

    private fun saved(words: String, caption: String = "") = Bubble.parse(obj(
        "id" to "memo", "role" to "user", "content" to (ChatMemo.reference(path, words)!! + "\n\n" + caption)
    ), 0)!!

    @Test fun memoTextAndCaptionSurviveCacheWithoutExposingTheReference() {
        val original = saved("Brass samples", "The gallery")
        val cached = Bubble.parse(JSONObject(original.json().toString()), 0)!!
        for (row in listOf(original, cached)) {
            val memo = row.memoPresentation()!!
            assertEquals("Brass samples", memo.primary)
            assertEquals("The gallery", memo.secondary)
            assertEquals("Brass samples\n\nThe gallery", memo.copyText)
            assertEquals(path, memo.file.path)
            assertEquals("MemoPresentation", memo.toString())
            assertTrue(ChatIndex.find(listOf(row), "Voice Memo").hits.isEmpty())
            assertTrue(ChatIndex.find(listOf(row), "studio").hits.isEmpty())
            assertEquals(memo.copyText.indexOf("gallery"), ChatIndex.find(listOf(row), "Gallery").hits.single().offset)
        }
    }

    @Test fun captionReplacesAbsentTranscriptAndPlaceholderIsNotSearchable() {
        val caption = saved("", "Keep this caption").memoPresentation()!!
        assertEquals("Keep this caption", caption.primary)
        assertEquals("", caption.secondary)
        assertEquals("Keep this caption", caption.copyText)
        val blank = saved("")
        assertEquals("Voice memo (no transcript)", blank.memoPresentation()!!.primary)
        assertTrue(ChatIndex.find(listOf(blank), "transcript").hits.isEmpty())
    }

    @Test fun ordinaryFilesAndUnsettledRowsCannotBecomeMemoControls() {
        val row = saved("Brass samples")
        val file = row.media.single()
        assertNull(row.copy(media = listOf(file.copy(recorded = false))).memoPresentation())
        assertNull(row.copy(media = listOf(file, file)).memoPresentation())
        assertNull(row.copy(media = listOf(file.copy(mime = "video/mp4"))).memoPresentation())
        assertNull(row.copy(text = "My audio").memoPresentation())
        assertNull(row.copy(role = "assistant").memoPresentation())
        assertNull(row.copy(partial = true).memoPresentation())
        val selected = Bubble.parse(obj("role" to "user", "content" to row.text,
            "attachments" to JSONArray().put(obj("path" to path))), 0)!!
        assertNull(selected.memoPresentation())
    }

    @Test fun singleLineCaptionsCannotAddDirectives() {
        assertEquals("Oak @file:/studio", normalizedCaption("Oak\r\n\t@file:/studio"))
        assertThrows(GatewayError::class.java) { normalizedCaption("bad\u0000") }
        assertThrows(GatewayError::class.java) { normalizedCaption("x".repeat(MAX_MEMO_WORDS + 1)) }
    }

    @Test fun attachmentMetadataAndMemoReferenceShareOnePreview() {
        val row = obj("role" to "user", "attachments" to JSONArray().put(obj("path" to path)))
        val raw = ChatMemo.reference(path, "Brass samples") + "\n\nThe gallery"
        val content = hydrateMedia(raw, row)
        assertEquals(draft.renderedText(), content.text)
        assertEquals("audio/mp4", content.media.single().mime)
        assertEquals(path, content.media.single().path)
        assertTrue(hydrateMedia(raw, obj("role" to "assistant")).text.startsWith("Voice memo transcript:"))
    }

    @Test fun restoredDraftRequiresOneMatchingFileAndAnExplicitCapture() {
        assertEquals(draft, Draft.parse(draft.json()))
        assertNull(Draft.parse(draft.copy(recording = null).json()).recording)
        assertNull(Draft.parse(draft.copy(files = emptyList()).json()).recording)
        assertNull(DraftMemo.read(draft.recording!!.json(), listOf(pick, pick)))
        for (other in listOf(pick.copy(id = "different"), pick.copy(mime = "audio/wav"),
            pick.copy(name = "other.m4a"), pick.copy(bytes = MAX_MEMO_BYTES + 1))) {
            assertNull(DraftMemo.read(draft.recording.json(), listOf(other)))
        }
    }

    @Test fun retryCanChangeTheCaptionWithoutUploadingAgainOrChangingAnotherChat() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        val calls = mutableListOf<String>()
        val api = object : HqApi by demo {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                assertEquals("file.attach", method)
                val name = params.getString("name")
                calls += name
                return obj("attached" to true, "path" to if (name == pick.name) path else "/notes.txt",
                    "ref_text" to "@file:/$name")
            }
        }
        val transfers = ChatTransfers(api, GatewayHttp("https://invalid.example", obj()) {})
        val request = draft.copy(files = listOf(Picked("a", "notes.txt", "text/plain", 1), pick),
            links = listOf("https://studio.example/design"))
        suspend fun turn(d: Draft, runtime: String = "r1"): String {
            val chat = ChatSnapshot(ThreadRef("ivy", "test", "Example"), runtime)
            val prepared = transfers.prepare(chat, d, d.files, null) { ByteArray(it.bytes) }
            return submitParams(chat, d, ModelChoice(), prepared.references, prepared.images, true, obj()).text("text")
        }
        val first = turn(request)
        assertTrue(first.startsWith("MEDIA:\"$path\"\n\nVoice memo transcript: Brass samples\n\n@url:"))
        assertTrue(first.endsWith("@file:/notes.txt\n\nThe gallery"))
        assertEquals(first.replace("Brass samples", "Revised"), turn(request.copy(recording = DraftMemo(pick.id, "Revised"))))
        assertEquals(2, calls.size)
        assertEquals(first, turn(request, "r2"))
        assertEquals(4, calls.size)
        assertFalse(turn(request.copy(recording = null)).contains("Voice memo transcript:"))
    }

    @Test fun absentGatewayAudioPathRetainsTheOrdinaryFileReference() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        val api = object : HqApi by demo {
            override suspend fun rpc(method: String, params: JSONObject) =
                obj("attached" to true, "path" to "unverified.m4a", "ref_text" to "@file:/note")
        }
        val chat = ChatSnapshot(ThreadRef("ivy", "test", "Example"), "r1")
        val files = ChatTransfers(api, GatewayHttp("https://invalid.example", obj()) {})
            .prepare(chat, draft, draft.files, null) { ByteArray(it.bytes) }
        assertEquals(listOf("@file:/note"), files.references)
    }

    @Test fun transcriptionIsAnIndependentRequestAndDiscardsTheSource() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        var requests = 0
        var previous: JSONObject? = null
        val api = object : HqApi by demo {
            override val demo = false
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                requests++
                assertEquals("/api/audio/transcribe", path)
                assertEquals("POST", method)
                assertEquals("ivy", profile)
                assertEquals("data:audio/mp4;base64,AQID", body!!.getString("data_url"))
                previous = body
                return obj("transcript" to "Test\nphrase")
            }
        }
        val bytes = byteArrayOf(1, 2, 3)
        assertEquals("Test phrase", transcribeMemo(api, "ivy", pick, { true }) { bytes })
        assertArrayEquals(ByteArray(3), bytes)
        assertFalse(previous!!.has("data_url"))
        assertEquals(1, requests)
    }

    @Test fun changedOwnerPreventsReadingAndRejectsLateTranscription() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        var current = false
        var reads = 0
        var requests = 0
        val api = object : HqApi by demo {
            override val demo = false
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                requests++
                current = false
                return obj("transcript" to "Wrong chat")
            }
        }
        suspend fun attempt(profile: String) = runCatching {
            transcribeMemo(api, profile, pick, { current }) { reads++; ByteArray(3) }
        }
        assertTrue(attempt("ivy").isFailure)
        current = true
        assertTrue(attempt("missing").isFailure)
        assertEquals(0, reads)
        assertTrue(attempt("ivy").isFailure)
        assertEquals(1, requests)
    }

    @Test fun demoUsesNoRecordingOrNetwork() = runTest {
        val api = DemoGateway("ivy", SampleWorkspace(), this) {}
        assertTrue(transcribeMemo(api, "ivy", pick, { true }) { error("No real audio") }.contains("brass"))
    }
}
