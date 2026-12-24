package com.hqbot.android.pluginpages

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginPageContentTest {
    private fun page(name: String, path: String = if (name == "hermes-hq-proactive") "/proactive" else "/$name") =
        readManifest(catalog(dashboard(name, path)), garden, "ivy").single()

    @Test fun pathRegistryUsesOnlyDocumentedGetResourcesWithApiConsent() {
        val expected = mapOf(
            "field-notes" to "/api/plugins/field-notes/notes",
            "notes" to "/api/plugins/notes/items",
            "memory-wiki" to "/api/plugins/memory-wiki/overview",
            "hermes-hq-proactive" to "/api/plugins/hermes-hq-proactive/overview",
        )
        for ((name, path) in expected) {
            assertEquals(path, dataPath(page(name)))
            assertNull(dataPath(page(name).copy(hasApi = false)))
        }
        assertNull(dataPath(page("notes-plus")))
        assertNull(dataPath(page("Field-Notes")))
        assertNull(dataPath(page("notes", "/archive")))
        assertNull(dataPath(page("field-notes", "/notes")))
        assertNull(dataPath(page("custom")))
    }

    @Test fun knownRecordsDoNotExposeArbitraryPayloadFieldsOrBadRows() {
        val link = page("notes").link
        val response = JSONObject("""{
            "items":[{"title":"Draft layout","body":"Narrow columns","instructions":"Do not show"}],
            "settings":{"opaque":"Do not show"}
        }""")
        val data = readRecords(response, garden, link)
        assertEquals(listOf(PageRecord("Notes", "Draft layout", "Narrow columns")), data.rows)
        assertTrue(readRecords(JSONObject("""{"items":[]}"""), garden, link).rows.isEmpty())
        for (bad in listOf("""{"items":[{}]}""", """{"items":["raw"]}""", """{"items":[{"title":1}]}""",
            """{"items":[{"title":"X","body":{"value":"nested"}}]}""")) {
            expectPageIssue(PluginPageIssue.INVALID) { readRecords(JSONObject(bad), garden, link) }
        }
        expectPageIssue(PluginPageIssue.UNAVAILABLE) {
            readRecords(JSONObject("""{"detail":"Not Found"}"""), garden, link)
        }
    }

    @Test fun fieldNotesRequireStableUniqueIdsAndBooleanState() {
        val link = page("field-notes").link
        val row = """{"id":"n1","title":"Fold paper","done":false}"""
        for (bad in listOf("""{"notes":[$row,$row]}""", """{"notes":[{"title":"Missing id","done":false}]}""",
            """{"notes":[{"id":"n1","title":"Bad state","done":"false"}]}""")) {
            expectPageIssue(PluginPageIssue.INVALID) { readRecords(JSONObject(bad), garden, link) }
        }
    }

    @Test fun wikiReadsOnlySelectedOverviewFieldsAndChecksNestedProfileEchoes() {
        val link = page("memory-wiki").link
        val data = JSONObject("""{
            "subjects":[{"name":"Paper","message_count":10,"session_count":1,"keywords":["folding"],"snippets":["Two folds"]}],
            "daily_logs":[{"date":"2026-06-03","work_items":[{"text":"Built a kite"}]}],
            "recent_sessions":[{"title":"Flying","preview":"A clear sky","id":"unused"}],
            "notes":{"memory":["Use bright paper"],"user":["Likes orange"]}
        }""")
        val rows = readRecords(data, garden, link)
        assertEquals(5, rows.rows.size)
        assertEquals("1 session · 10 messages · folding", rows.rows.first().detail)
        assertEquals("Paper", rows.filtered("folding two", false).single().title)
        assertEquals("Built a kite", rows.rows[1].body)
        data.getJSONArray("daily_logs").getJSONObject(0).getJSONArray("work_items")
            .getJSONObject(0).put("profile_name", "wren")
        expectPageIssue(PluginPageIssue.INVALID) { readRecords(data, garden, link) }
    }

    @Test fun proactivityOmitsClosedItemsAndNeverTakesInstructionsOrDrafts() {
        val data = JSONObject("""{
            "deck_tasks":[{"card_id":"t1","title":"Fold a kite","pitch":"Two colors","status":"pending","action_prompt":"ignored"},
                          {"card_id":"t2","title":"Done","status":"complete"}],
            "pending_offers":[{"id":"o1","title":"Waiting","draft_content":"ignored"},
                              {"id":"o2","title":"Later","delivered_to":"ideas"}],
            "loops":[{"id":"first","title":"Old","status":"closed"},{"id":"next","title":"Open","status":"open"}],
            "checkins":[{"id":"check","outcome":"Ready","slot":"morning"}]
        }""")
        val result = readRecords(data, garden, page("hermes-hq-proactive").link)
        assertEquals(listOf("Fold a kite", "Waiting", "Open", "Ready"), result.rows.map { it.title })
        assertFalse(result.toString().contains("ignored"))
    }

    @Test fun htmlPreviewKeepsReadingOrderAndHasNoActiveResourcesOrFormValues() {
        val html = """
            <html><head><title>Hidden title</title><script>ignored()</script></head><body>
            <article><h1>Quiet <em>hours</em></h1><p>Walk <a href="https://example.test/?token=omit">slowly</a>.</p>
            <img src="file:///local.png"><style>hidden</style><svg><text>Hidden icon</text></svg>
            <form><input value="omit"><p>Hidden form</p></form><iframe>Hidden frame</iframe>
            <div hidden>Hidden panel</div><p aria-hidden="true">Hidden caption</p><p style="display:none">Hidden copy</p>
            <ul><li>Look up</li><li>Listen</li></ul><blockquote>Notice the stars.</blockquote>
            <script>ignored()</script></article></body></html>
        """.trimIndent()
        val blocks = readDocument(html.toByteArray(), "html").blocks
        assertEquals(listOf("Quiet hours", "Walk slowly.", "Look up", "Listen", "Notice the stars."),
            blocks.map { it.text })
        assertEquals(listOf(BlockKind.TITLE, BlockKind.TEXT, BlockKind.BULLET, BlockKind.BULLET, BlockKind.QUOTE),
            blocks.map { it.kind })
        expectPageIssue(PluginPageIssue.UNSUPPORTED) {
            readDocument("<script>ignored()</script><div id='root'></div>".toByteArray(), "html")
        }
    }

    @Test fun markdownAndPlainTextAreInertReadableAndBounded() {
        val doc = readDocument(
            "# First light\n- Read [the guide](https://example.test/guide)\n> Keep it short.\n~~~\nline 1\n~~~".toByteArray(),
            "md"
        )
        assertEquals(listOf("First light", "Read the guide", "Keep it short.", "line 1"), doc.blocks.map { it.text })
        assertEquals(BlockKind.CODE, doc.blocks.last().kind)
        val preview = readDocument(
            "Safe text\nhttps://example.test/notes?token=omit\nfile:///omit\nAuthorization: omit\nA\u202EB".toByteArray(),
            "txt"
        )
        val result = preview.blocks.joinToString(" ") { it.text }
        assertTrue(result.contains("Safe text"))
        for (hidden in listOf("example.test", "omit", "file:", "\u202E")) assertFalse(result.contains(hidden))
        expectPageIssue(PluginPageIssue.INVALID) { readDocument(byteArrayOf(0, 1, 2), "txt") }
        expectPageIssue(PluginPageIssue.INVALID) { readDocument(byteArrayOf(-1), "txt") }
        expectPageIssue(PluginPageIssue.TOO_LARGE) { readDocument(ByteArray(256 * 1024 + 1), "html") }
        expectPageIssue(PluginPageIssue.UNSUPPORTED) { readDocument("plain".toByteArray(), "js") }
    }

    @Test fun signInPagesAndErrorResponsesAreNeverRenderedAsDocuments() {
        val form = """<html><h1>Sign in</h1><form><input type="password"></form></html>""".toByteArray()
        expectPageIssue(PluginPageIssue.UNAVAILABLE) { readDocument(form, "html") }
        expectPageIssue(PluginPageIssue.INVALID) { readDocument(form, "md") }
        expectPageIssue(PluginPageIssue.INVALID) {
            readDocument("""{"detail":"Access denied"}""".toByteArray(), "txt")
        }
    }
}
