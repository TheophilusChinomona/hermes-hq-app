package com.hqbot.android.library

import com.hqbot.android.HqApi
import java.io.ByteArrayInputStream
import java.util.Collections
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** A failing default prevents tests from quietly using an unanticipated endpoint. */
internal class LibraryFixture(override val demo: Boolean = false) : HqApi {
    override var accountId = UUID.randomUUID().toString()
    override var profile = "Studio"
    override var profiles = listOf("Studio", "default", "Fern")
    val calls = Collections.synchronizedList(mutableListOf<String>())
    var get: (String, String) -> JSONObject = { path, _ -> error("Unexpected GET $path") }
    var post: (String, JSONObject) -> JSONObject = { method, _ -> error("Unexpected RPC $method") }
    var fetch: (String, String) -> ByteArray = { path, _ -> error("Unexpected download $path") }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        assertEquals("GET", method)
        assertNull(body)
        calls.add("$profile $path")
        return get(path, profile)
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        calls.add(method)
        return post(method, params)
    }

    override suspend fun download(path: String, profile: String): ByteArray {
        calls.add("$profile $path")
        return fetch(path, profile)
    }

    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("Library never overwrites gateway files")
}

class LibraryWireTest {
    @Test fun canonicalPathsStayInsideTheirFolder() {
        assertEquals("/Home/Two words", GatewayPath.normal("/Home/Two words/"))
        assertEquals("/mail/blue sky.png", GatewayPath.fromReference("file:///mail/blue%20sky.png"))
        assertEquals("/mail/plan+1.pdf", GatewayPath.fromReference("sandbox:/mail/plan+1.pdf"))
        assertEquals("C:\\Docs\\A\\B.txt", GatewayPath.join("C:/Docs", "A/B.txt"))
        assertEquals("C:\\", GatewayPath.parent("C:\\Docs"))
        assertNull(GatewayPath.parent("\\\\studio\\share"))
        assertEquals("\\\\studio\\share", GatewayPath.parent("\\\\studio\\share\\folder"))
        assertNull(GatewayPath.parent("/"))
        assertEquals("~/", GatewayPath.parent("~/Notes"))
        assertEquals("plot.pdf", GatewayPath.relativeTo("/books/plot.pdf", "/books"))
        assertNull(GatewayPath.relativeTo("/books2/plot.pdf", "/books"))
        for (bad in listOf("x", "//outside", "/./x", "/a//b", "/a/../b", "/a/.git/config", "/.env.local",
            "/home/.ssh/key", "/home/.hermes/profiles/team/auth.json", "/home/bad\u202Ename", "/a\\b")) {
            assertNull(bad, GatewayPath.normal(bad))
        }
        assertNull(GatewayPath.fromReference("file:///work/%2e%2e/x.md"))
        assertNull(GatewayPath.join("/work", "/elsewhere.txt"))
        assertNull(GatewayPath.join("/work", "../elsewhere.txt"))
        assertFalse(validSession("draft-new"))
        assertFalse(validSession("a/b"))
        assertFalse(validBot("all"))
        assertFalse(json("profile" to 4).belongsTo("Studio"))
    }

    @Test fun listingsIgnoreRedirectionAndMarkLinksAsInert() {
        val rows = listOf(
            json("name" to "z.txt", "path" to "/p/z.txt", "size" to 5),
            json("name" to "shortcut", "isDirectory" to true, "isSymlink" to true),
            json("name" to "Notes", "isDirectory" to true),
            json("name" to "other", "path" to "/q/other"),
            json("name" to "../escape"), json("name" to ".env"), json("name" to "z.txt")
        )
        val entries = directoryItems("/p", json("entries" to jsonArray(rows)))
        assertEquals(listOf("Notes", "shortcut", "z.txt"), entries.map { it.name })
        assertTrue(entries[0].directory)
        assertTrue(entries[1].link)
        assertFalse(entries[1].directory)
        assertEquals(5L, entries.last().size)
    }

    @Test fun fileReadsUseTheOwningBotAndEscapeTheQueryExactlyOnce() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api, "chat+3", "/Work")
        assertEquals("/Work", client.root("Studio", null).first)
        assertEquals("/Other", client.root("Studio", "/Other").first)
        assertEquals("", client.sessionFor("Fern"))
        assertTrue(api.calls.isEmpty())
        val path = "/Work/A + B.md"
        val query = "?path=%2FWork%2FA%20%2B%20B.md&session_id=chat%2B3"
        api.get = { url, bot ->
            when (url) {
                "/api/fs/default-cwd" -> { assertEquals("Fern", bot); json("cwd" to "/Fern") }
                "/api/fs/stat$query" -> json("path" to path, "size" to 4, "stamp" to "s1", "profile" to "Studio")
                "/api/fs/read-text$query" -> json("text" to "Plan\npassword=fiction", "truncated" to true)
                else -> error("Bad URL $url")
            }
        }
        assertEquals("/Fern", client.root("Fern", null).first)
        val file = LibraryFile("Studio", path, client.sessionFor("Studio"))
        val preview = client.preview(file)
        assertEquals("Plan\n[redacted]", preview.text)
        assertTrue(preview.truncated)
        assertEquals("s1", preview.info.stamp)
        api.fetch = { url, bot ->
            assertEquals("/api/fs/download$query", url)
            assertEquals("Studio", bot)
            "Plan".toByteArray()
        }
        assertEquals("Plan", client.bytes(file).readUtf8())
        api.fetch = { _, _ -> "Changed".toByteArray() }
        assertTrue(runCatching { client.bytes(file) }.isFailure)
        val before = api.calls.size
        assertTrue(runCatching { client.bytes(file, 3, preview.info) }.isFailure)
        assertEquals(before, api.calls.size)
    }

    @Test fun folderFallbackNeverSendsAnotherBotsChatPath() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api, "current", "/Studio/Confidential")
        assertEquals("/Studio/Confidential", client.chooserStart("Studio", null))
        assertEquals("/", client.chooserStart("Fern", null))
        assertEquals("/Fern/Notes", client.chooserStart("Fern", "/Fern/Notes"))
        assertEquals("/", client.chooserStart("Fern", "../other"))
        assertTrue(runCatching { client.root("missing", "/chosen") }.isFailure)
        assertTrue(api.calls.isEmpty())
        val demo = LibraryClient(LibraryFixture(true), "outside", "/outside")
        assertEquals("/", demo.chooserStart("Studio", null))
    }

    @Test fun accountChangesProfileMismatchesAndLinksStopReads() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api)
        val file = LibraryFile("Studio", "/Studio/a.md")
        api.get = { _, _ -> json("profile" to "Fern", "size" to 1) }
        assertTrue(runCatching { client.preview(file) }.isFailure)
        api.get = { _, _ -> json("size" to 1, "is_symlink" to true) }
        assertTrue(runCatching { client.preview(file) }.isFailure)
        api.get = { _, _ -> json("size" to 1, "path" to "/elsewhere") }
        assertTrue(runCatching { client.preview(file) }.isFailure)
        api.get = { _, _ -> api.accountId = "changed"; json("size" to 1) }
        assertTrue(runCatching { client.stat(file) }.isFailure)
        assertTrue(runCatching { client.stat(file) }.isFailure)
        assertEquals(4, api.calls.size)
        assertTrue(api.calls.all { it.startsWith("Studio /api/fs/stat?") })
        val fresh = LibraryClient(api)
        api.profiles = listOf("Studio")
        assertTrue(runCatching { fresh.read("/api/fs/default-cwd", "Fern") }.isFailure)
        assertEquals(4, api.calls.size)
    }

    @Test fun gitReviewSeparatesStagesChecksScopeAndRechecksRowsBeforeDiff() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api)
        val name = "src/A + B.kt"
        val staged = json("path" to name, "status" to "M", "staged" to true, "added" to 5, "removed" to 2)
        val working = json("path" to name, "status" to "M", "staged" to false, "added" to 2, "removed" to 1)
        var files = listOf(staged, working, staged, json("path" to "src/test.md", "status" to "?"),
            json("path" to "src2/demo.md"), json("path" to "src/.env"), json("path" to "src/../other"),
            json("path" to "src/node_modules/temp"), json("path" to "src/build/out"))
        api.get = { path, _ ->
            when {
                path == "/api/fs/git-root?path=%2Fp%2Fsrc" -> json("root" to "/p")
                path == "/api/git/status?path=%2Fp" -> json("branch" to "studio", "files" to jsonArray(listOf(
                    json("path" to name, "staged" to true, "unstaged" to true))))
                path == "/api/git/review/list?path=%2Fp&scope=uncommitted" -> json("files" to jsonArray(files))
                path.startsWith("/api/git/review/diff?path=%2Fp&file=src%2FA%20%2B%20B.kt&scope=uncommitted&staged=") ->
                    json("diff" to "@@ -3 +4 @@\n-old\n+new\n+token=fiction")
                else -> error(path)
            }
        }
        val list = client.changes("Studio", "/p/src")
        assertEquals("studio", list.branch)
        assertEquals(listOf("A + B.kt", "test.md"), list.files.map { it.name })
        val first = list.files.first()
        assertEquals(7, first.added)
        assertEquals(3, first.removed)
        assertEquals("Staged and unstaged", first.stageLabel)
        val parts = client.diff("Studio", list, first)
        assertEquals(listOf(true, false), parts.map { it.staged })
        assertTrue(parts.all { it.text.endsWith("+[redacted]") })
        assertTrue(runCatching { client.diff("Studio", list, list.files.last()) }.isFailure)
        files = emptyList()
        assertTrue(runCatching { client.diff("Studio", list, first) }.isFailure)
        assertEquals(2, api.calls.count { "/review/diff?" in it })
    }

    @Test fun demoExercisesTheSameSurfacesWithoutCallingTheRealApi() = runBlocking {
        val api = LibraryFixture(demo = true)
        val client = LibraryClient(api, "outside", "/outside")
        val root = client.root(client.profile, null).first
        assertEquals("/Studio", root)
        assertTrue(client.directory(client.profile, root).any { it.directory })
        val changes = client.changes(client.profile, root)
        assertEquals(2, client.diff(client.profile, changes, changes.files.first()).size)
        val artifacts = ArtifactIndex(client).load(client.bots)
        assertTrue(artifacts.artifacts.any { it.count == 2 && it.file.name == "Orders.csv" })
        val original = client.board()
        assertTrue(original.pins.all { original.available(it) })
        assertEquals(4, client.readTile(original.pins.first { it.isHtml }).document?.cards?.size)
        assertTrue(client.readTile(original.pins.first { it.live == "usage" }).document!!.cards.isNotEmpty())
        assertTrue(client.readTile(original.pins.first { it.live == "jobs" }).document!!.cards.isNotEmpty())
        assertEquals(0x89, client.readTile(original.pins.first { it.kind == "image" }).image!!.first().toInt() and 255)
        val updated = client.commit(original, BoardEdit.Page(null, "Examples", "globe", "sample"))
        assertEquals(updated.pages, client.board().pages)
        assertFalse(LibraryClient(LibraryFixture(true)).board().pages.any { it.id == "sample" })
        assertTrue(api.calls.isEmpty())
    }

    @Test fun streamLimitsFormattingAndDiffLineNumbersAreDeterministic() = runBlocking {
        val bytes = "1234".toByteArray()
        assertArrayEquals(bytes, readLimited(ByteArrayInputStream(bytes), 4))
        assertTrue(runCatching { readLimited(ByteArrayInputStream(bytes), 3) }.isFailure)
        assertEquals("report.md", exportName("/a/../report.md"))
        assertTrue(exportName("🌻".repeat(80) + ".pdf").toByteArray().size <= 164)
        assertFalse(canViewExternally("page.html"))
        assertTrue(canViewExternally("plan.pdf"))
        assertTrue(runCatching { byteArrayOf(0xC0.toByte()).readUtf8() }.isFailure)
        val table = delimited("\uFEFFName,Total\r\n\"Oak, light\",5\r\n\"A\n\"\"B\"\"\",3\r\n", ',')
        assertEquals(listOf("Oak, light", "5"), table.rows[1])
        assertEquals(listOf("A\n\"B\"", "3"), table.rows[2])
        assertFalse(table.clipped)
        assertEquals(listOf(listOf("")), delimited("\"\"", ',').rows)
        val long = "line\n".repeat(4000) + "x".repeat(500_000)
        val chunks = textBlocks(long)
        assertEquals(long, chunks.joinToString(""))
        assertTrue(chunks.all { part -> part.count { it == '\n' } <= 80 && part.length <= 3200 })
        assertTrue(diffLines("+" + "a".repeat(8000)).single().text.endsWith("Line truncated"))
        assertTrue(delimited("one\ttwo\tthree", '\t', columnLimit = 2).clipped)
        assertTrue(delimited("one\ntwo", ',', rowLimit = 1).clipped)
        val text = "123🌱456\nabcd"
        val blocks = textBlocks(text, 4)
        assertEquals(text, blocks.joinToString(""))
        assertTrue(blocks.none { it.last().isHighSurrogate() })
        val lines = diffLines("--- old\n+++ new\n@@ -12,3 +15,3 @@\n unchanged\n-old\n+new\n@@ -21 +24 @@\n+there")
        assertEquals(DiffLine(" unchanged", "12", "15", ' '), lines[3])
        assertEquals(DiffLine("-old", "13", "", '-'), lines[4])
        assertEquals(DiffLine("+new", "", "16", '+'), lines[5])
        assertEquals("24", lines.last().after)
    }
}
