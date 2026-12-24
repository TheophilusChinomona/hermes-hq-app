package com.hqbot.android.stepshots

import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal class ShotApi(override var demo: Boolean = false) : HqApi {
    override var accountId = "studio-account"
    override var profile = "ivy"
    override var profiles = listOf("ivy", "wren")
    override var readOnly = true
    val reads = mutableListOf<Pair<String, String>>()
    var file: suspend () -> ByteArray = { throw AssertionError("Unexpected file request") }

    override suspend fun download(path: String, profile: String): ByteArray {
        reads += path to profile
        return file()
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        throw AssertionError("No discovery or folder requests")
    override suspend fun rpc(method: String, params: JSONObject): JSONObject = throw AssertionError("No RPC")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("No upload")
}

internal const val CHAT = "studio+3"
internal const val LIVE = "runtime-3"
internal const val PATH = "/home/fixture/.hermes/profiles/ivy/cache/images/computer_use_123.png"
internal const val SCREEN = "/Users/fixture/.hermes/screenshots/shot-0007.png"
internal const val PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aL8AAAAASUVORK5CYII="
internal fun obj(vararg fields: Pair<String, Any>) = JSONObject().apply {
    for ((k, v) in fields) put(k, v)
}
internal fun imageResult(data: String = PNG) = obj("_multimodal" to true, "content" to JSONArray()
    .put(obj("type" to "image_url", "image_url" to obj("url" to data))))
internal fun historyRow(id: String = "c1", result: Any = "Shareable screenshot saved to $PATH") =
    obj("role" to "tool", "tool_name" to "computer_use", "tool_call_id" to id, "content" to result)
internal fun liveRow(id: String = "c1") = obj("tool_id" to id, "name" to "computer_use", "result" to imageResult())

class StepImageParserTest {
    private val api = ShotApi()
    private val parser = StepImageParser(api, CHAT, LIVE, 8)

    @Test fun publicHistoryAndLiveUseTheirOwnCallEvenWithInterleavedFinishes() {
        fun assistantCall(id: String, action: String) = obj("id" to id,
            "function" to obj("name" to "computer_use", "arguments" to obj("action" to action).toString()))
        val calls = JSONArray().put(assistantCall("c1", "click")).put(assistantCall("c2", "scroll"))
        assertNull(parser.history(obj("role" to "assistant", "tool_calls" to calls)))
        val second = checkNotNull(parser.history(historyRow("c2").put("timestamp", 1_700_000_002L)))
        val first = checkNotNull(parser.history(historyRow("c1", obj("screenshot_path" to SCREEN).toString())
            .put("timestamp", 1_700_000_001_000L).put("session_id", CHAT)))
        assertEquals("Scrolled", second.caption)
        assertEquals("Clicked", first.caption)
        assertEquals(1_700_000_002_000L, second.capturedAtMillis)
        assertEquals(listOf(second, first), parser.steps)
        assertEquals(listOf(first), visibleSteps(api, CHAT, LIVE, parser.steps, first))

        val begin = obj("tool_id" to "c3", "name" to "browser_navigate",
            "args" to obj("url" to "https://example.invalid/account?q=private"))
        assertNull(parser.event("tool.start", begin))
        assertNull(parser.event("tool.progress", liveRow("c3")))
        val finish = obj("tool_id" to "c3", "result" to imageResult())
        val live = checkNotNull(parser.event(obj("session_id" to LIVE, "type" to "tool.complete",
            "payload" to finish, "execution_generation" to 8, "admission_id" to "turn-3")))
        assertEquals("c3", live.callId)
        assertEquals("turn-3", live.admissionId)
        assertEquals("Opened a page", live.caption)
        assertEquals("StepImage", live.toString())
        assertTrue(live.source is StepSource.Inline)
        assertSame(live, parser.steps.first())
        assertTrue(api.reads.isEmpty())
    }

    @Test fun savedFileWinsOverInlineAndNoInputArgumentBecomesAnImage() {
        val both = imageResult().put("meta", obj("screenshot_path" to PATH))
        val live = checkNotNull(parser.event("tool.complete", liveRow().put("result", both)))
        assertEquals(0, live.inlineChars)
        assertEquals(PATH, (live.source as StepSource.File).path)
        assertSame(live, parser.history(historyRow()))
        val text = checkNotNull(parser.event("tool.complete", liveRow("c2")
            .put("result_text", "Done. (Screenshot path: $SCREEN)")))
        assertEquals(SCREEN, (text.source as StepSource.File).path)
        val fromArray = checkNotNull(parser.history(historyRow("c3",
            JSONArray().put(obj("type" to "text", "text" to "Screenshot saved to $SCREEN")).toString())))
        assertEquals(SCREEN, (fromArray.source as StepSource.File).path)
        val strings = checkNotNull(parser.history(historyRow("c4", imageResult().toString())))
        assertTrue(strings.source is StepSource.Inline)
        val input = obj("screenshot_path" to PATH, "text" to "screenshot saved to $PATH")
        assertNull(parser.history(historyRow("c5", "Done").put("args", input)))
        assertNull(parser.event("tool.start", liveRow("c6")))
        assertEquals(4, parser.steps.size)
    }

    @Test fun deniesUnscopedAmbiguousAndStaleEvidence() {
        for ((key, value) in listOf("session_id" to CHAT, "runtime_session_id" to "earlier",
            "session_key" to "other", "sessionId" to "other", "runtime_id" to "other", "callId" to "other",
            "stored_session_id" to "other", "profile" to "wren", "accountId" to "other",
            "profile_name" to false, "demo" to true, "tool_call_id" to "conflict",
            "role" to "assistant", "name" to "browser", "execution_generation" to 7,
            "execution_generation" to 8.5, "tool_id" to "", "tool_id" to JSONObject.NULL)) {
            assertNull(key, parser.event("tool.complete", liveRow().put(key, value)))
        }
        val envelope = obj("type" to "tool.complete", "payload" to liveRow())
        assertNull(parser.event(envelope))
        assertNull(parser.event(envelope.put("session_id", "other")))
        assertNull(parser.event(envelope.put("session_id", LIVE).put("phase", "analysis")))
        assertNull(parser.event("tool.complete", liveRow().put("result", imageResult().put("profile", "wren"))))
        for ((key, value) in listOf("session_id" to LIVE, "role" to "user", "tool_name" to "terminal",
            "tool_name" to "computer_useevil", "name" to "browser_click", "tool_call_id" to 7)) {
            assertNull(key, parser.history(historyRow().put(key, value)))
        }
        assertNull(parser.history(historyRow().apply { remove("tool_call_id") }))
        val noRuntime = StepImageParser(api, CHAT, "")
        assertNull(noRuntime.event("tool.complete", liveRow()))
        assertNotNull(noRuntime.history(historyRow()))
        for (bad in listOf("", ".", "..", "draft-new", "room:group", "other/chat", "a?x=y", "a#b", "x\n")) {
            assertNull(StepImageParser(api, bad, LIVE).history(historyRow()))
        }
        assertTrue(parser.steps.isEmpty())
    }

    @Test fun noHiddenFailedProjectedOrIncompleteBodiesLeakThrough() {
        for ((key, value) in listOf("model_only" to true, "hidden" to true, "display_kind" to "auto_continue",
            "display_kind" to "content_refused", "display_kind" to "failed_turn", "display_kind" to "internal",
            "display_metadata" to obj("model_only" to true), "display_metadata" to """{"model_only":true}""",
            "display_metadata" to "{invalid", "channel" to "analysis", "phase" to " Thinking ",
            "is_error" to true, "error" to "failed", "ok" to false, "truncated" to true, "status" to "running",
            "display_content" to JSONObject.NULL, "display_content" to "", "display_content" to "Withheld")) {
            assertNull(key, parser.history(historyRow().put(key, value)))
            assertNull(key, parser.event("tool.complete", liveRow().put(key, value)))
        }
        val hiddenPart = obj("image_url" to PNG, "display_metadata" to obj("model_only" to true))
        val privateData = JSONArray().put(hiddenPart).put(obj("type" to "input_image", "image_url" to PNG))
            .put(obj("type" to "reasoning", "text" to "Screenshot path: $PATH"))
        assertNull(parser.history(historyRow(result = privateData)))
        assertNull(parser.history(historyRow(result = imageResult().put("success", false))))
        assertNull(parser.history(historyRow(result = imageResult().put("display_content", ""))))
        val shown = checkNotNull(parser.history(historyRow().put("display_content", "Screenshot path: $SCREEN")))
        assertEquals(SCREEN, (shown.source as StepSource.File).path)
        assertNull(parser.history(historyRow().put("display_content", "")))
        assertFalse(shown.available)
        assertTrue(parser.steps.isEmpty())
    }

    @Test fun redactionAndFailureRevokeOnlyTheAffectedAdmission() {
        fun event(type: String, run: String, payload: JSONObject) = obj("type" to type,
            "session_id" to LIVE, "admission_id" to run, "payload" to payload)
        val begin = obj("tool_id" to "same", "name" to "computer_use_preview",
            "args" to obj("action" to "double_click"))
        assertNull(parser.event(event("tool.start", "first", begin)))
        val finish = obj("tool_id" to "same", "result" to imageResult())
        val a = checkNotNull(parser.event(event("tool.complete", "first", finish)))
        val b = checkNotNull(parser.event(event("tool.complete", "second", liveRow("same"))))
        assertEquals("Double-clicked", a.caption)
        assertEquals("first", a.admissionId)
        assertEquals("second", b.admissionId)
        assertEquals(2, parser.steps.size)
        assertNull(parser.event("tool.complete", liveRow("same")))
        assertNull(parser.event(event("tool.complete", "first", finish).put("model_only", true)))
        assertFalse(a.available)
        assertEquals(listOf(b), parser.steps)
        assertNull(parser.event(event("tool.failed", "second", obj("tool_id" to "same"))))
        assertFalse(b.available)
        assertTrue(parser.steps.isEmpty())
    }

    @Test fun withheldOrConflictingStartsDoNotImputeAPublicResult() {
        for ((id, marker) in listOf("one" to "hidden", "two" to "model_only", "three" to "is_error")) {
            assertNull(parser.event("tool.start", liveRow(id).put(marker, true)))
            assertNull(parser.event("tool.complete", liveRow(id)))
        }
        parser.event("tool.start", liveRow("different").put("name", "browser_screenshot"))
        assertNull(parser.event("tool.complete", liveRow("different")))
        parser.event("tool.start", liveRow("conflict"))
        parser.event("tool.start", liveRow("conflict").put("name", "browser_vision"))
        assertNull(parser.event("tool.complete", liveRow("conflict")))
        assertTrue(parser.steps.isEmpty())
    }

    @Test fun staleCompletionDoesNotConsumeAnotherTurnsStartOrReuseAnUnscopedCall() {
        val old = checkNotNull(parser.history(historyRow(result = imageResult())))
        parser.event("tool.start", obj("name" to "computer_use", "tool_id" to "c1", "admission_id" to "turn"))
        assertNull(parser.event("tool.complete", liveRow().put("admission_id", "other")))
        val result = checkNotNull(parser.event("tool.complete",
            liveRow().put("admission_id", "turn").apply { remove("name") }))
        assertEquals("turn", result.admissionId)
        assertFalse(old.available)
        assertNull(parser.history(historyRow(result = "Screenshot path: $PATH")))
        assertSame(result, parser.steps.single())
        assertSame(result, parser.history(historyRow(result = imageResult())))
    }

    @Test fun onlyGeneratedRasterFilesInsideTheExpectedFolders() {
        for (valid in listOf(PATH, SCREEN, "/studio/cache/images/computer_use_234.png",
            "~/.hermes/cache/images/computer_use_ab12.JPG",
            """C:\Users\fixture\.hermes\screenshots\shot-0001.png""")) {
            assertTrue(valid, screenshotFile(valid, "ivy", "computer_use"))
        }
        val browser = "/home/fixture/.hermes/cache/screenshots/browser_screenshot_9.webp"
        assertTrue(screenshotFile(browser, "ivy", "browser_click"))
        assertFalse(screenshotFile(browser, "ivy", "computer_use"))
        for (bad in listOf("https://example.invalid$SCREEN", "file://$SCREEN", "content://provider$SCREEN",
            "blob:$SCREEN", "/tmp/picture.png", "/tmp/computer_use_123.png", "/tmp/.ssh/cache/images/computer_use_1.png",
            PATH.replace("ivy", "wren"), "/$PATH", "$PATH?x=1", "$PATH#fragment", "$PATH.exe",
            "$PATH\u0000", PATH.replace("123", "../other"), PATH.replace("/home/", "/../"),
            PATH.replace("/fixture/", "/%2e%2e/"), PATH.replace("fixture", "a\\b"),
            PATH.replace("fixture", "a\u202Eb"), PATH.replace("fixture", "x".repeat(1024)),
            PATH.replace("computer_use_123", "notes"), SCREEN.removePrefix("/"), SCREEN.replace("png", "svg"))) {
            assertFalse(bad, screenshotFile(bad, "ivy", "computer_use"))
            assertNull(bad, parser.history(historyRow(result = obj("screenshot_path" to bad))))
        }
        assertNull(parser.history(historyRow(result = "Screenshot path: $PATH?download")))
    }

    @Test fun rejectsNonImagesMalformedBodiesAndOversizedInlinePayloads() {
        for (bad in listOf("data:image/svg+xml;base64,AAAA", "data:image/gif;base64,AAAA",
            "data:text/html;base64,AAAA", "data:image/png;base64,AA=A", "data:image/png;base64,AAA!",
            "data:image/png;base64,AAAA\n", "https://example.invalid/a.png", "file:///a.png")) {
            assertNull(parser.history(historyRow(result = imageResult(bad))))
        }
        assertNull(inlineMime("data:image/png;base64," + "A".repeat(INLINE_LIMIT)))
        assertNull(parser.history(historyRow(result = "{bad screenshot saved to $PATH")))
        assertNull(parser.history(historyRow(result = "[".repeat(100) + "]".repeat(100))))
        assertNull(parser.history(historyRow(result = imageResult().toString() + " trailing")))
        assertTrue(api.reads.isEmpty())
    }

    @Test fun staleAnchorsCannotFallThroughToTheNewestPictureOrAnotherClient() {
        val first = checkNotNull(parser.history(historyRow()))
        val second = checkNotNull(parser.history(historyRow(result = "Screenshot path: $SCREEN")))
        assertFalse(first.available)
        assertTrue(visibleSteps(api, CHAT, LIVE, parser.steps, first).isEmpty())
        assertTrue(visibleSteps(ShotApi(), CHAT, LIVE, parser.steps, second).isEmpty())
        assertTrue(visibleSteps(api, "different", LIVE, parser.steps, second).isEmpty())
        assertTrue(visibleSteps(api, CHAT, "other", parser.steps, second).isEmpty())
        assertTrue(visibleSteps(api, CHAT, LIVE, emptyList(), second).isEmpty())
        assertEquals(listOf(second), visibleSteps(api, CHAT, LIVE, listOf(second, second), null))
        api.profile = "wren"
        assertTrue(parser.steps.isEmpty())
        api.profile = "ivy"
        assertFalse(second.available)
        assertTrue(parser.steps.isEmpty())
    }

    @Test fun computerIsLimitedToTwentyButOlderResultsRetainTheirOwnAction() {
        val old = checkNotNull(parser.history(historyRow("old")))
        repeat(GALLERY_LIMIT) { parser.history(historyRow("call-$it")) }
        val recent = visibleSteps(api, CHAT, LIVE, parser.steps, null)
        assertEquals(GALLERY_LIMIT, recent.size)
        assertFalse(old in recent)
        assertEquals(listOf(old), visibleSteps(api, CHAT, LIVE, parser.steps, old))
    }

    @Test fun inlineBudgetEvictsOldInlinePicturesWithoutDroppingSmallFileReferences() {
        val file = checkNotNull(parser.history(historyRow("file")))
        val body = imageResult("data:image/png;base64," + "A".repeat(3 * 1024 * 1024))
        val old = checkNotNull(parser.history(historyRow("large-1", body)))
        assertNotNull(parser.history(historyRow("large-2", body)))
        assertNotNull(parser.history(historyRow("large-3", body)))
        assertTrue(file.available)
        assertFalse(old.available)
        assertEquals(3, parser.steps.size)
        assertTrue(parser.steps.sumOf { it.inlineChars } <= 8 * 1024 * 1024)
        assertTrue(api.reads.isEmpty())
    }

    @Test fun oldestReferencesAreRevokedAndClearingDropsInlinePictures() {
        val first = checkNotNull(parser.history(historyRow("first", imageResult())))
        repeat(STEP_LIMIT) { parser.history(historyRow("call-$it")) }
        assertEquals(STEP_LIMIT, parser.steps.size)
        assertFalse(first.available)
        assertEquals(0, first.inlineChars)
        val latest = checkNotNull(parser.event("tool.complete", liveRow("last")))
        assertSame(latest, parser.steps.first())
        parser.clear()
        assertFalse(latest.available)
        assertNull(parser.event("tool.complete", liveRow("late")))
        assertNull(parser.history(historyRow("late")))
        assertTrue(parser.steps.isEmpty())
        assertTrue(api.reads.isEmpty())
    }
}
