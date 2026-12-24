package com.hqbot.android.clawfiles

import com.hqbot.android.HqApi
import com.hqbot.android.obj
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AgentFileTest {
    private val core = FoundFile("IDENTITY.md", core = true)
    private val note = FoundFile("notes/lamp.md")
    private val sha = "cafe".repeat(16)
    private val base = obj("agentId" to "ivy", "name" to "IDENTITY.md", "hash" to sha, "content" to "Morning")
    private fun snapshot(data: JSONObject = base) = decodeFile("ivy", core, data)

    private class Agent(var file: JSONObject) : HqApi {
        override val accountId = "studio"
        override val profile = "ivy"
        override var profiles = listOf("ivy")
        override val demo = false
        override var readOnly = false
        var current = true
        var reads = 0
        val directory = AgentDirectory(this, profile, { true }, { current })
        override suspend fun rpc(method: String, params: JSONObject): JSONObject {
            assertEquals(CORE_READ, method)
            assertEquals(profile, params.getString("agentId"))
            assertEquals("IDENTITY.md", params.getString("name"))
            reads++
            return file
        }
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject = error("HTTP")
        override suspend fun download(path: String, profile: String): ByteArray = error("HTTP")
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject = error("HTTP")
    }

    @Test fun workspaceOnlyAcceptsDirectChildrenAndConsumesAllRawOffsets() {
        val payload = JSONObject("""{"path":"notes","entries":[
            {"name":"lamp.md","path":"notes/lamp.md"},
            {"name":"right.md","path":"other/right.md"},
            {"name":"file","path":"notes/folder/file"},
            {"name":"ignore","path":"notes/ignore","kind":"link"},
            {"name":"logs","path":"notes/logs","kind":"directory"}
        ],"totalEntries":527}""")
        val page = listing("ivy", "notes", 200, payload)
        assertEquals(listOf(note, FoundFile("notes/logs", directory = true)), page.entries)
        assertEquals(205, page.next)
        assertThrows(IllegalStateException::class.java) { listing("ivy", "other", 200, payload) }
    }

    @Test fun reservedPathsAndAmbiguousIdentitiesStayOutOfTheReader() {
        for (path in listOf("", ".", "../lamp", "documents//file", "C:/file", "x%2fy", "\\file",
            ".env", ".git/config", "tokens.json", "id_ed25519", "notes/key.pem", "/absolute", "test\u202efile")) {
            assertFalse(path, validPath(path))
        }
        val payload = JSONObject("""{"files":[{"name":"IDENTITY.md"},{"name":"IDENTITY.md"},
            {"name":"SOUL.md","missing":true,"expectedAbsent":true},{"name":"wrong.md","agentId":"other"}]}""")
        assertEquals(listOf(FoundFile("SOUL.md", core = true, missing = true, optional = true)),
            listing("ivy", null, 0, payload).entries)
    }

    @Test fun mixedOwnershipAndMismatchedFileResultsAreRejected() {
        for (response in listOf(obj("agentId" to "wrong", "file" to base),
            obj("file" to obj("agentId" to "other", "content" to "mismatch")),
            obj("file" to obj("name" to "OTHER.md", "content" to "mismatch")), obj("sensitive" to true, "file" to base))) {
            assertTrue(runCatching { snapshot(response) }.isFailure)
        }
        assertTrue(runCatching { decodeFile("ivy", note, obj("path" to "other.md", "content" to "mismatch")) }.isFailure)
    }

    @Test fun shortenedProtectedAndUnversionedFilesCannotBeRewritten() {
        for ((key, value) in listOf("truncated" to true, "redacted" to true, "hash" to "short", "encoding" to "hex",
            "content" to "password: fictional", "content" to "__OPENCLAW_REDACTED__")) {
            val data = snapshot(JSONObject(base.toString()).put(key, value))
            assertFalse(data.editable)
            assertThrows(IllegalArgumentException::class.java) { FileReview(data, "new") }
        }
        assertFalse(decodeFile("ivy", note, obj("hash" to sha, "content" to "text")).editable)
    }

    @Test fun wrongOrMissingImageEncodingNeverBecomesAnEditableDocument() {
        val response = obj("encoding" to "base64", "mimeType" to "image/png", "content" to "AQIDBA==")
        val preview = decodeFile("ivy", FoundFile("lamp.png"), response)
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), preview.image)
        assertFalse(preview.editable)
        assertTrue(decodeFile("ivy", note, response.put("mimeType", "application/octet-stream")).binary)
    }

    @Test fun aReviewedSaveHasOneHashAndIsConfirmedByReadingAgain() = runBlocking<Unit> {
        val gateway = Agent(base)
        val review = FileReview(snapshot(), "Evening")
        val result = ReviewedFile.save(gateway.directory, review) {
            val body = it.consume()
            assertThrows(IllegalStateException::class.java) { it.consume() }
            assertFalse(body.has("expectedMissing"))
            assertEquals(sha, body.getString("expectedHash"))
            assertEquals("Evening", body.getString("content"))
            gateway.file = JSONObject(base.toString()).put("content", "Evening").put("hash", "a".repeat(64))
            obj("ok" to true)
        }
        assertTrue(result is FileOutcome.Verified)
        assertEquals(2, gateway.reads)
        assertTrue(runCatching { ReviewedFile.save(gateway.directory, review) { error("no second request") } }.isFailure)
        assertEquals(2, gateway.reads)
    }

    @Test fun creationOnlyAppliesToAVerifiedMissingFile() = runBlocking<Unit> {
        val gateway = Agent(obj("missing" to true))
        val review = FileReview(snapshot(gateway.file), "First draft")
        val outcome = ReviewedFile.save(gateway.directory, review) {
            val body = it.consume()
            assertTrue(body.getBoolean("expectedMissing"))
            assertFalse(body.has("expectedHash"))
            gateway.file = JSONObject(base.toString()).put("content", "First draft")
            obj("ok" to true)
        }
        assertTrue(outcome is FileOutcome.Verified)
    }

    @Test fun racingEditorRequiresSeparateReviewOfNewestHash() = runBlocking<Unit> {
        val other = JSONObject(base.toString()).put("content", "Noon").put("hash", "1".repeat(64))
        val gateway = Agent(other)
        val conflict = ReviewedFile.save(gateway.directory, FileReview(snapshot(), "Evening")) {
            fail("Stale file was submitted")
            JSONObject()
        } as FileOutcome.Changed
        assertEquals("Noon", conflict.file.content)
        assertEquals(1, gateway.reads)
    }

    @Test fun aLostReceiptChecksActualContentAndMakesNoSecondWrite() = runBlocking<Unit> {
        for (arrived in listOf(true, false)) {
            val gateway = Agent(base)
            var submissions = 0
            val outcome = ReviewedFile.save(gateway.directory, FileReview(snapshot(), "Evening")) {
                it.consume()
                submissions++
                if (arrived) gateway.file = JSONObject(base.toString()).put("content", "Evening")
                error("Receipt lost")
            }
            assertEquals(arrived, outcome is FileOutcome.Verified)
            assertEquals(1, submissions)
        }
    }

    @Test fun localReadOnlyAndRetiredOwnersCannotWrite() = runBlocking<Unit> {
        for (case in 0..2) {
            val gateway = Agent(base)
            when (case) {
                0 -> gateway.current = false
                1 -> gateway.profiles = emptyList()
                else -> gateway.readOnly = true
            }
            val result = runCatching { ReviewedFile.save(gateway.directory, FileReview(snapshot(), "Evening")) { it.consume() } }
            assertTrue(result.isFailure)
            assertEquals(0, gateway.reads)
        }
    }
}
