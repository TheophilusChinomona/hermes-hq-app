package com.hqbot.android.library

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class LibraryArtifactsTest {
    private val chat = ArtifactChat("Studio", "June 1", "June launch", 1_820_000_000_000L, "/Studio")
    private fun reply(text: String) = json("role" to "assistant", "content" to text)
    private fun tool(name: String, result: Any) = json("role" to "tool", "name" to name, "content" to result)

    @Test fun explicitOutputsAndPublicLinksKeepTheirChatAndIgnoreNoise() {
        val messages = listOf(
            reply("MEDIA:/Studio/June plan.md"),
            reply("Reviewed [the plan](file:///Studio/June%20plan.md). [Guide](https://studio.example.org/doc)"),
            reply("::preview{file=\"/Studio/Photo.png\"}"),
            reply("Use ./Report.pdf and /Studio/browser_screenshot_20.png"),
            reply("https://studio.example.org/view?a=1 https://studio.example.org/page#private https://127.0.0.1/a"),
            reply("https://studio.example.org/track/a https://studio.example.org/unsubscribe"),
            reply("MEDIA:/Studio/.env.local"),
            reply("/Studio/.hermes/cache/screenshots/one.jpg /Studio/.git/plan.md"),
            reply("[CONTEXT COMPACTION] /Studio/old.csv"),
            reply("MEDIA:/Studio/transient.md").put("isStreaming", true),
            reply("/Studio/wrong.md").put("profile_name", "Fern"),
            reply("/Studio/reasoning.md").put("phase", "analysis"),
            json("role" to "user", "content" to "Please read /Studio/input.pdf",
                "attachments" to jsonArray(listOf(json("path" to "/Studio/picked.xyz", "bytes" to 120),
                    json("path" to "/Studio/room.jpg", "roomFile" to true))))
        )
        val items = ArtifactCollector.page(chat, messages)
        assertEquals(setOf("/Studio/June plan.md", "https://studio.example.org/doc", "/Studio/Photo.png",
            "/Studio/Report.pdf", "/Studio/picked.xyz"), items.map { it.file.path }.toSet())
        assertEquals(2, items.single { it.file.name == "June plan.md" }.count)
        assertEquals("Guide", items.single { it.file.kind == "link" }.file.name)
        assertEquals(120L, items.single { it.file.name == "picked.xyz" }.file.bytes)
        assertTrue(items.all { it.file.session == chat.id && it.file.chat == chat.title && it.file.profile == chat.owner })
    }

    @Test fun onlySuccessfulToolProductsEnterTheIndex() {
        val rows = listOf(
            tool("image_generate", json("path" to "/Studio/sunset.png", "args" to json("path" to "/Studio/source.png"))),
            tool("write_file", """{"path":"/Studio/budget.csv","input":{"path":"/Studio/input.csv"}}"""),
            tool("web_search", json("artifact_path" to "/Studio/export.pdf", "url" to "https://internal.example.org/page")),
            tool("image_generate", json("path" to "/Studio/no.jpg", "success" to false)),
            tool("write_file", json("path" to "/Studio/no.md")).put("toolFailed", true),
            tool("write_file", """{"error":"denied","path":"/Studio/failure.md"}"""),
            tool("read_file", json("path" to "/Studio/input.md")),
            tool("terminal", json("output" to "/Studio/final.pdf /Studio/temp.png https://internal.example.org/log")),
            tool("terminal", json("output" to "/Studio/fail.pdf", "exit_code" to 1)),
            tool("browser_screenshot", json("artifact_path" to "/Studio/browser.png")),
            tool("computer_use", "MEDIA:/Studio/temp.png"),
            tool("write_file", "[".repeat(3000) + "/Studio/invalid.pdf" + "]".repeat(3000))
        )
        assertEquals(setOf("sunset.png", "budget.csv", "export.pdf", "final.pdf"),
            ArtifactCollector.page(chat, rows).map { it.file.name }.toSet())
    }

    @Test fun groupingKeepsBotsSeparateAndMakesEachSourceChatSearchable() {
        val first = LibraryFile("Studio", "/work/art.png", "one", "March catalog", time = 150)
        val second = first.copy(session = "two", chat = "April catalog", time = 300)
        val other = first.copy(profile = "Fern")
        val grouped = groupArtifacts(listOf(Artifact(first), Artifact(second, 3), Artifact(other), Artifact(second)))
        assertEquals(2, grouped.size)
        assertEquals("two", grouped.first().file.session)
        assertEquals(5, grouped.first().count)
        assertEquals(listOf("two", "one"), grouped.first().mentions.map { it.session })
        assertTrue(grouped.first().matches("MARCH"))
        assertFalse(grouped.first().matches("Fern"))
        assertNull(artifactChat(json("id" to "s", "archived" to true), "Studio"))
        assertNull(artifactChat(json("id" to "s", "profile" to "Fern"), "Studio"))
        assertNull(artifactChat(json("id" to "../s"), "Studio"))
        assertFalse(artifactChat(json("id" to "s", "running" to true, "message_count" to 2,
            "last_active" to 1_720_000_000), "Studio")!!.cacheable)
    }

    @Test fun sessionPagingUsesActualOffsetsAndOnlyReusesCompletedScans() = runBlocking {
        val api = LibraryFixture()
        var broken = false
        var messageCount = 2
        api.get = { path, bot ->
            check(bot == "Studio") { "This Bot is offline." }
            when (path) {
                "/api/profiles/sessions?limit=50&offset=0&min_messages=1&archived=exclude&order=recent" ->
                    json("items" to jsonArray(listOf(json("session_id" to "June 1", "last_active" to 1_720_000_000,
                        "message_count" to messageCount, "title" to "Design", "cwd" to "/Studio"))))
                "/api/sessions/June%201/messages?limit=100&offset=0&order=oldest&include_compacted=true" ->
                    json("session_id" to "June 1", "messages" to jsonArray(listOf(reply("MEDIA:/Studio/Brief.md").put("id", 10))),
                        "pagination" to json("has_more" to true, "limit" to 1))
                "/api/sessions/June%201/messages?limit=100&offset=1&order=oldest&include_compacted=true" -> {
                    check(!broken) { "Gateway offline" }
                    json("items" to jsonArray(listOf(reply("MEDIA:/Studio/Brief.md").put("id", 11))),
                        "pagination" to json("has_more" to false, "total" to 2))
                }
                else -> error(path)
            }
        }
        val index = ArtifactIndex(LibraryClient(api))
        val bots = listOf("Studio", "Fern")
        val first = index.load(bots)
        assertEquals(1, first.scanned)
        assertEquals(1, first.missingBots)
        assertEquals(2, first.artifacts.single().count)
        assertFalse(first.hasOlder)
        assertEquals(first, index.load(bots))
        assertEquals(2, api.calls.count { "/messages?" in it })
        broken = true
        messageCount++
        val stale = index.load(bots)
        assertEquals(1, stale.skipped)
        assertEquals(0, stale.scanned)
        assertEquals(first.artifacts, stale.artifacts)
        broken = false
        assertEquals(first, index.load(bots))
        assertEquals(6, api.calls.count { "/messages?" in it })
        index.load(bots, force = true)
        assertEquals(8, api.calls.count { "/messages?" in it })
    }

    @Test fun mismatchedTranscriptAndRepeatedPaginationDoNotLeakPartialResults() = runBlocking {
        val api = LibraryFixture()
        var wrongOwner = true
        api.get = { path, _ ->
            if (path.startsWith("/api/profiles/sessions")) json("items" to jsonArray(listOf(json("id" to "one"))))
            else json("session_id" to if (wrongOwner) "two" else "one", "pagination" to json("has_more" to true),
                "messages" to jsonArray(listOf(reply("MEDIA:/Studio/One.md").put("id", 1))))
        }
        val index = ArtifactIndex(LibraryClient(api))
        assertTrue(index.load(listOf("Studio")).artifacts.isEmpty())
        wrongOwner = false
        val result = index.load(listOf("Studio"))
        assertEquals(1, result.skipped)
        assertTrue(result.artifacts.isEmpty())
        assertEquals(3, api.calls.count { "/messages?" in it })
    }
}
