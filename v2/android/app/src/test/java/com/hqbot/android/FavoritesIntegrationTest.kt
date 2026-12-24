package com.hqbot.android

import com.hqbot.android.projects.ProjectSummary
import com.hqbot.android.quick.QuickReplyState
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FavoritesIntegrationTest {
    private val doc = SharedDoc.FAVORITES
    private fun wire(data: JSONObject) = obj("v" to 1, "at" to 42, "data" to data)
    private fun card(name: String) = obj("id" to "t1", "kind" to "send", "bot" to "ivy", "name" to name, "message" to "Review")
    private fun tiles(vararg tiles: JSONObject) = obj("tiles" to JSONArray(tiles.toList()), "pages" to JSONArray())

    @Test fun projectsHonorStableIdsAndFoldersWithoutCrossingBotIdentity() {
        val p = ProjectSummary("studio", "Studio", "default", "/work", keepChats = true)
        val ref = p.newThread("default", false)
        assertEquals("studio", ref.projectId)
        assertEquals("/work", ref.cwd)
        assertEquals(p, listOf(p).forChat(ref.copy(project = "Renamed")))
        assertNull(listOf(p).forChat(ref.copy(profile = "ivy")))
        assertNull(listOf(p).forChat(ref.copy(projectId = "deleted")))
        assertEquals("", p.newThread("ivy", false).projectId)
        assertThrows(GatewayError::class.java) { p.copy(folder = "").newThread("ivy", false) }
        assertThrows(GatewayError::class.java) { p.copy(archived = true).newThread("default", false) }
    }

    @Test fun creationVerifiesProjectIdOwnerAndFreshPrimaryFolder() {
        val rows = obj("projects" to JSONArray().put(obj("id" to "studio", "profile" to "ivy", "name" to "Studio", "primary_path" to "/example")))
        val where = resolveChatLocation("ivy", rows, "studio", "Studio", "/example/")
        assertEquals("studio", where.fields().text("project_id"))
        assertTrue(where.fields().optBoolean("cwd_explicit"))
        where.verify(obj("info" to obj("profile" to "ivy", "project_id" to "studio", "cwd" to "/example")))
        assertThrows(GatewayError::class.java) { where.verify(obj("profile" to "ivy", "project_id" to "x", "cwd" to "/example")) }
        assertThrows(GatewayError::class.java) { resolveChatLocation("ivy", rows, "studio", "Studio", "/moved") }
        assertThrows(GatewayError::class.java) { resolveChatLocation("wren", rows, "studio") }
        assertThrows(GatewayError::class.java) { resolveChatLocation("ivy", rows, "studio", "Former name") }
    }

    @Test fun accountLocalRepliesAndPromptsNeverGoInTheBoard() {
        val board = tiles(card("Review"))
            .put("saved", "private").put("currentPage", "private").put("drafts", "private").put("answers", "private")
        val prefs = obj("quickBoard" to board, "saved" to obj("private" to "secret"), "snippets" to JSONArray().put("private"))
        val doc = doc.reconcile(null, doc.project(prefs), null, 12)
        assertFalse(doc.update.toString().contains("private"))
        assertEquals("Review", doc.value.rows("tiles").single().text("message"))
    }

    @Test fun emptyClientAdoptsNativeHomeWithoutWipingLocalFields() {
        val remote = tiles(card("Home")).put("pages", JSONArray().put(obj("id" to "main", "name" to "Studio", "symbol" to "heart.fill")))
        val result = doc.reconcile(null, JSONObject(), wire(remote), 999)
        assertNull(result.update)
        val prefs = obj("saved" to obj("m" to "note"), "quickBoard" to obj("hideOtherGateways" to true))
        doc.adopt(prefs, result.value)
        assertEquals("Studio", prefs.child("quickBoard").rows("pages").single().text("name"))
        assertTrue(prefs.child("quickBoard").optBoolean("hideOtherGateways"))
        assertEquals("note", prefs.child("saved").text("m"))
    }

    @Test fun rebaseKeepsExtensionsWithoutSplicingTargetsAndDeletedRowsStayDeleted() {
        val before = tiles(card("Start"), card("Remove").put("id", "t2"))
        val local = tiles(card("Phone rename"))
        val remote = tiles(card("Start").put("bot", "wren").put("future", 4), card("Old").put("id", "t2")).put("themeKey", "dusk")
        val updated = doc.reconcile(before, local, wire(remote), 77).update!!.child("data")
        val one = updated.rows("tiles").single()
        assertEquals("Phone rename", one.text("name"))
        assertEquals("ivy", one.text("bot"))
        assertEquals(4, one.getInt("future"))
        assertEquals("dusk", updated.text("themeKey"))
    }

    @Test fun rejectsRestrictedOrDuplicateFavoritesWithoutWriting() {
        for (input in listOf(tiles(card("a"), card("b")), tiles(card("a").put("password", "discard")),
            tiles(card("a").put("id", " ")), tiles(card("a")).put("_quickDemo", true))) {
            assertThrows(GatewayError::class.java) { doc.reconcile(null, JSONObject(), wire(input), 67) }
        }
    }

    @Test fun exactMessageAndBotRequiredBeforeInlineReplyCanBeShown() {
        val question = FavoriteQuestion("tile", "ivy", "1", "When?")
        val user = Bubble("u", "user", "When?", inputId = "hq-1")
        val answer = Bubble("b", "assistant", "Tomorrow")
        val base = ChatSnapshot(ThreadRef("ivy", "chat", "Plan"), "runtime", listOf(user, answer))
        assertEquals("Tomorrow", question.reply(base)?.text)
        assertEquals(QuickReplyState.Waiting, question.reply(base.copy(running = true, rows = listOf(user)))?.state)
        assertNull(question.copy(profile = "wren").reply(base))
        assertNull(question.copy(input = "other").reply(base))
        assertNull(question.reply(base.copy(rows = listOf(user.copy(text = "Edited"), answer))))
        assertNull(question.reply(base.copy(rows = listOf(user, user.copy(inputId = "2"), answer))))
        assertNull(question.reply(base.copy(rows = listOf(user, answer.copy(partial = true)))))
    }

    @Test fun legacyPinAndSearchUseOneCanonicalDestination() {
        val pages = Directory.shown(Engine.HERMES, JSONObject())
        assertEquals("quick-actions", Directory["favorites"]?.id)
        assertEquals(listOf("quick-actions", "more"), Directory.visible(listOf("favorites", "quick-actions"), pages))
        for (term in listOf("favorites", "quick actions"))
            assertEquals(1, Directory.search(term, pages).count { it.id == "quick-actions" })
    }
}
