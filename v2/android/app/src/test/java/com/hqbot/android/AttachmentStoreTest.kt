package com.hqbot.android

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import kotlinx.coroutines.Job
import kotlinx.coroutines.job
import kotlinx.coroutines.test.runTest
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AttachmentStoreTest {
    private class Records(val copy: Boolean = true) : LocalStore {
        val files = mutableMapOf<String, ByteArray>()
        private val rows = mutableMapOf<String, String>()
        val empty get() = files.isEmpty() && rows.isEmpty()
        override fun read(key: String) = rows[key]?.let(::JSONObject)
        override fun write(key: String, data: JSONObject) { rows[key] = data.toString() }
        override fun readBinary(key: String) = files[key]
        override fun writeBinary(key: String, data: ByteArray) {
            assertTrue("Chunks must stay bounded", data.size <= PART_BYTES)
            files[key] = if (copy) data.copyOf() else data
        }
        override fun remove(key: String) { files.remove(key); rows.remove(key) }
        override fun removeHistory(account: String, legacy: Collection<String>) = Unit
        override fun removeAccount(account: String) = Unit
    }
    private val disk = Records()
    private val store = AttachmentStore(disk, "fictional")
    private fun input(data: ByteArray) = AttachmentSource("Design.pdf", "application/pdf") { data.inputStream() }

    @Test fun aMissingManifestOrPartAffectsOnlyItsOwnAttachment() = runTest {
        val first = store.stage(input(ByteArray(PART_BYTES + 40)), 2 * PART_BYTES)
        val second = store.stage(input("Hello".toByteArray()), 2 * PART_BYTES)
        assertTrue(store.present(first))
        assertTrue(store.present(second))
        disk.remove("fictional/attachment/" + first.id + "/1")
        assertFalse(store.present(first))
        assertTrue(store.present(second))
        assertEquals("Hello", store.read(second).decodeToString())
        disk.remove("fictional/attachment/" + second.id)
        assertFalse(store.present(second))
    }

    @Test fun streamBoundariesRoundTripAndWipeEveryChunk() = runTest {
        for (size in listOf(1, PART_BYTES - 1, PART_BYTES, PART_BYTES + 1, 4 * PART_BYTES + 3)) {
            val data = ByteArray(size) { (it * 13).toByte() }
            val file = store.stage(input(data), size)
            assertArrayEquals(data, store.read(file))
            val body = ChatUploadBody(store, file, coroutineContext.job) {}
            assertEquals(size.toLong(), body.contentLength())
            assertArrayEquals(data, Buffer().apply { body.writeTo(this) }.readByteArray())
            assertThrows(GatewayError::class.java) { AttachmentStore(disk, "other").read(file) }
            assertThrows(GatewayError::class.java) { store.read(file.copy(mime = "image/png")) }
            store.forget(file)
            assertTrue(disk.empty)
        }
    }

    @Test fun supportsOneHundredMegabytesWithoutOneHundredMegabytesOfBuffers() = runTest {
        val disk = Records(copy = false)
        val store = AttachmentStore(disk, "fictional")
        val size = FILE_MB * 100
        val source = AttachmentSource("Example.mp4", "video/mp4") {
            object : InputStream() {
                var remaining = size
                override fun read(): Int = error("Expected bounded block reads")
                override fun read(bytes: ByteArray, off: Int, len: Int): Int {
                    if (remaining == 0) return -1
                    return minOf(remaining, len).also { remaining -= it }
                }
            }
        }
        val file = store.stage(source, size)
        assertEquals(200, disk.files.size)
        assertEquals(1, disk.files.values.distinct().size)
        var copied = 0
        store.copyTo(file) { copied += it.size }
        assertEquals(size, copied)
        assertThrows(GatewayError::class.java) { store.read(file) }
        store.forget(file)
        assertTrue(disk.empty)
    }

    @Test fun partialFilesAreNeverUsable() = runTest {
        val data = ByteArray(PART_BYTES * 2 + 1)
        assertTrue(runCatching { store.stage(input(data), data.size - 1) }.exceptionOrNull() is GatewayError)
        assertTrue(disk.empty)
        val source = AttachmentSource("Notes.pdf", "application/pdf") {
            object : ByteArrayInputStream(data) {
                override fun read(bytes: ByteArray, off: Int, len: Int): Int {
                    if (pos > 0) throw IOException("Fictional read failure")
                    return super.read(bytes, off, len)
                }
            }
        }
        assertTrue(runCatching { store.stage(source, data.size) }.exceptionOrNull() is IOException)
        assertTrue(disk.empty)
        val pick = store.stage(input(data), data.size)
        disk.files.remove(disk.files.keys.last())
        assertThrows(GatewayError::class.java) { store.read(pick) }
        store.forget(pick)
        assertTrue(disk.empty)
    }

    @Test fun cancellingTheWriterStopsBeforeTheNextChunkAndRetainsTheDraft() = runTest {
        val data = ByteArray(PART_BYTES + 20)
        val file = store.stage(input(data), data.size)
        val job = Job()
        val body = ChatUploadBody(store, file, job) { job.cancel() }
        val sink = Buffer()
        assertThrows(IOException::class.java) { body.writeTo(sink) }
        assertEquals(PART_BYTES.toLong(), sink.size)
        assertArrayEquals(data, store.read(file))
    }

    @Test fun retryUsesOnlyConfirmedFilesOnThisSessionAndSameInput() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        var fail = true
        val calls = mutableListOf<String>()
        val api = object : HqApi by demo {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                assertEquals("file.attach", method)
                val name = params.getString("name")
                calls.add(name)
                if (name == "B.txt" && fail) throw GatewayError("Upload incomplete")
                return obj("attached" to true, "ref_text" to "@file:/files/$name", "path" to "/files/$name")
            }
        }
        val transfers = ChatTransfers(api, GatewayHttp("https://invalid.example", obj()) {})
        val files = listOf(Picked("a", "A.txt", "text/plain", 1), Picked("b", "B.txt", "text/plain", 1))
        val draft = Draft("Please review", files)
        val chat = ChatSnapshot(ThreadRef("ivy", "test", "Example"), "r1")
        suspend fun run(runtime: String) = transfers.prepare(chat.copy(runtime = runtime), draft, files, null) { byteArrayOf(1) }
        assertTrue(runCatching { run("r1") }.isFailure)
        fail = false
        val result = run("r1")
        assertEquals(listOf("A.txt", "B.txt", "B.txt"), calls)
        assertEquals("@file:/files/A.txt\n@file:/files/B.txt\n\nPlease review",
            submitParams(chat, draft, ModelChoice(), result.references, result.images, true, obj()).text("text"))
        run("r2")
        assertEquals(5, calls.size)
        transfers.forget("r1", draft.input)
        run("r1")
        assertEquals(7, calls.size)
    }

    @Test fun validatesUploadDestinationBeforeAttachingOrReleasingStagingFolder() {
        val path = StagedPath.make("C:\\Workspace\\Projects", "file.mp4")
        assertTrue(path.file.startsWith("C:/Workspace/Projects/.dispatch-attachments/"))
        assertTrue(path.file.endsWith("/file.mp4"))
        assertThrows(GatewayError::class.java) { path.verify(obj("path" to "/other")) }
        assertThrows(GatewayError::class.java) { StagedPath.make("/example", "../other") }
        assertFalse(path.released(obj("uploaded" to true, "path" to path.file)))
        assertFalse(path.released(obj("path" to "/permanent/file.mp4")))
        assertTrue(path.released(obj("uploaded" to true, "path" to "/permanent/file.mp4")))
    }

    @Test fun photoAloneGetsMobileDefaultQuestion() {
        val chat = ChatSnapshot(ThreadRef("ivy", "chat", "Example"), "runtime")
        val image = JSONArray().put(obj("path" to "/pic.jpg", "mime" to "image/jpeg"))
        assertEquals(IMAGE_QUESTION, submitParams(chat, Draft(), ModelChoice(), emptyList(), image, true, obj()).text("text"))
    }

    @Test fun aChatTitleCannotSelectAnExistingSession() {
        val thread = ThreadRef("ivy", "", "New chat", cwd = "/home/example")
        val draft = Draft("Hello", title = "Existing")
        val params = newChatParams(thread, draft, null, true)
        assertFalse(params.has("title"))
        assertTrue(params.getBoolean("follow_profile_config"))
        assertTrue(params.getBoolean("cwd_explicit"))
        assertEquals(draft.input, params.text("request_id"))
        assertEquals(draft.input, newChatParams(thread, draft, null, false).text("idempotency_key"))
        val reply = obj("session_id" to "new", "stored_session_id" to "new", "info" to obj("cwd" to "/home/example"), "message_count" to 0)
        val state = snapshot(thread, reply)
        verifyNewChat(thread, state, reply, draft, true)
        val sidecar = reply.copyObject().put("session_id", "running").put("stored_session_id", "saved")
        val distinct = snapshot(thread, sidecar)
        assertEquals("running", distinct.runtime)
        assertEquals("saved", distinct.thread.sid)
        verifyNewChat(thread, distinct, sidecar, draft, false)
        assertThrows(GatewayError::class.java) { verifyNewChat(thread, distinct, sidecar, draft, true) }
        assertThrows(GatewayError::class.java) { verifyNewChat(thread, state.copy(running = true), reply, draft, true) }
        assertThrows(GatewayError::class.java) { verifyNewChat(thread, state, reply.copyObject().put("stored_session_id", "other"), draft, true) }
        assertThrows(GatewayError::class.java) { verifyNewChat(thread, state, reply.copyObject().put("message_count", 1), draft, true) }
        assertThrows(GatewayError::class.java) { verifyNewChat(thread, state, reply.copyObject().put("info", obj("cwd" to "/other")), draft, true) }
    }
}
