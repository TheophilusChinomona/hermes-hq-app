package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SessionImportTest {
    @Test fun previewBeforeImportAndOpeningAnExistingSession() = runTest {
        val fixture = SampleWorkspace()
        val gateway = DemoGateway("ivy", fixture, this) {}
        val client = SessionImporter(gateway)
        val before = fixture.chats.size
        val chat = client.list("codex").chats.single()
        assertEquals("Codex", chat.label)
        assertTrue(chat.matches("gallery"))
        val preview = client.preview(chat)
        assertEquals(2, preview.total)
        assertEquals("", preview.existing)
        assertEquals(before, fixture.chats.size)
        val result = client.import(chat, preview)
        assertEquals(result, client.preview(chat).existing)
        assertEquals(result, client.import(chat, client.preview(chat)))
        assertTrue(fixture.chats.containsKey(threadKey("ivy", result)))
        assertFalse(fixture.chats.containsKey(threadKey("default", result)))
        assertEquals(before + 1, fixture.chats.size)
    }

    @Test fun exactMobileWireAndOverlappingPages() = runTest {
        val gateway = DemoGateway("ivy", SampleWorkspace(), this) {}
        val calls = mutableListOf<Pair<String, JSONObject>>()
        val api = object : HqApi by gateway {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                calls.add(method to scopedParams(profile, method, params))
                return when (method) {
                    "session.foreign.list" -> obj("next_offset" to 50, "sessions" to JSONArray(listOf(
                        obj("title" to "Missing ID"), obj("id" to 9), obj("id" to "one", "title" to "Entry " + calls.size)
                    )))
                    "session.foreign.preview" -> obj("already_imported" to false, "truncated" to true, "total" to 42)
                    "session.foreign.import" -> obj("session_id" to "resumed")
                    else -> error("Unexpected RPC")
                }
            }
        }
        val importer = SessionImporter(api)
        val first = importer.list("other")
        assertEquals(setOf("limit", "profile"), calls.last().second.keys().asSequence().toSet())
        val second = importer.list("other", first)
        assertEquals(50, calls.last().second.getInt("offset"))
        assertNull(second.next)
        assertSame(second, importer.list("other", second))
        val only = second.chats.single()
        assertEquals("Entry 2", only.title)
        val preview = importer.preview(only)
        assertTrue(preview.truncated)
        assertEquals("resumed", importer.import(only, preview))
        for ((_, params) in calls.takeLast(2)) {
            assertEquals(setOf("id", "profile"), params.keys().asSequence().toSet())
            assertEquals("one", params.getString("id"))
            assertEquals("ivy", params.getString("profile"))
        }
    }

    @Test fun importReceiptMustNameAUsableChatOnTheReviewedBot() = runTest {
        val gateway = DemoGateway("ivy", SampleWorkspace(), this) {}
        var response = obj()
        val importer = SessionImporter(object : HqApi by gateway {
            override suspend fun rpc(method: String, params: JSONObject) = response
        })
        val chat = ForeignChat("external-1", "Sketch", "Codex", "", "", 1)
        val preview = importer.preview(chat)
        for (value in listOf(obj("profile" to "default", "session_id" to "work"),
            obj("session_id" to "../work"), obj("session_id" to "cron_output:handle"), obj("session_id" to true))) {
            response = value
            assertTrue(runCatching { importer.import(chat, preview) }.isFailure)
        }
        response = obj("session_id" to "work", "profile" to "ivy")
        assertEquals("work", importer.import(chat, preview))
        response = obj("already_imported" to "../work")
        assertTrue(runCatching { importer.preview(chat) }.isFailure)
        response = obj("profile" to "default", "sessions" to JSONArray())
        assertTrue(runCatching { importer.list("") }.isFailure)
    }

    @Test fun duplicateAndHiddenDestinationsAreNotOffered() {
        val bots = listOf(Bot("first", "Studio"), Bot("second", "Studio"), Bot("old", "Old", hidden = true),
            Bot("reuse", "Reused"), Bot("reuse", "Other"))
        val choices = workspaceBotChoices(bots, obj())
        assertEquals(listOf("first", "second"), choices.map { it.key })
        assertEquals(listOf("Studio · @first", "Studio · @second"), choices.map { workspaceBotLabel(it, choices) })
    }

    @Test fun importSearchAndBackUseTheMobileSettingsRegistry() {
        val page = Directory.search("Claude Code", Directory.shown(Engine.HERMES, obj())).single()
        assertEquals("import-sessions", page.id)
        assertEquals(listOf("more", "settings", page.id), Directory.path(page))
        assertFalse(page.supports(Engine.OPENCLAW))
        assertEquals("settings", Navigation().select("more").direct(page.id).back().page)
    }
}
