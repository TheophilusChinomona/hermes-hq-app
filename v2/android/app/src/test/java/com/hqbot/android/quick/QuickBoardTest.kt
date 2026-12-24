package com.hqbot.android.quick

import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal val studioScope = QuickScope("studio", "ivy", listOf("default", "ivy", "herald", "wren", "juno"))
internal val emptyFeed = QuickFeed(studioScope.account)

internal class FictionalApi(
    override val accountId: String = studioScope.account,
    override val profile: String = studioScope.profile,
    override val profiles: List<String> = studioScope.profiles,
    override val demo: Boolean = false
) : HqApi {
    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        error("Unexpected gateway request")
    override suspend fun rpc(method: String, params: JSONObject): JSONObject = error("Unexpected RPC")
    override suspend fun download(path: String, profile: String): ByteArray = error("Unexpected download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("Unexpected upload")
}

internal fun action(kind: String, id: String = kind, vararg fields: Pair<String, Any?>): QuickTile =
    makeTile(kind, studioScope, id = id).change(*fields)

internal fun boardOf(vararg items: QuickTile): QuickBoard =
    readBoard(obj("version" to 1, "seeded" to true, "tiles" to items.map { it.original }.array()), studioScope)

class QuickBoardTest {
    @Test fun usesTheNativeKindAndStepVocabulary() {
        val kinds = """
            new-chat memo talk send open-chat add-task run-job page search dashboard-tile
            tasks goal needs-you bot-card group-chat chat-session job-card kanban gateway-status
            usage approvals active-runs inline-ask live-peek proactivity prompt slash-command
            quick-ask dashboard-page files-folder link routine section
        """.trimIndent().split(Regex("\\s+"))
        assertEquals(33, kinds.size)
        assertEquals(kinds.toSet(), quickTypes.keys)
        assertEquals(setOf("run-job", "send", "slash-command", "open-page", "open-chat", "open-tile"), stepTitles.keys)
        assertEquals(7, sizeNames.size)
        val board = boardOf(*kinds.map { action(it) }.toTypedArray())
        assertTrue(board.tiles.all { it.supported })
        val restored = readBoard(JSONObject(board.state().toString()), studioScope)
        assertEquals(kinds, restored.tiles.map { it.kind })
        assertEquals(board.tiles.map { it["symbol"] }, restored.tiles.map { it["symbol"] })
        assertEquals(board.tiles.map { it["color"] }, restored.tiles.map { it["color"] })
    }

    @Test fun startsOnceForTheFirstBotAndRespectsAnIntentionallyEmptyBoard() {
        val blank = JSONObject()
        val first = readBoard(blank, studioScope)
        assertEquals(starterIds, first.tiles.map { it.id })
        assertEquals("default", first.find("starter-new-chat")?.bot)
        assertFalse(first.find("starter-new-chat")!!.data.flag("flag"))
        assertEquals(0, blank.length())
        assertTrue(readBoard(first.copy(tiles = emptyList()).state(), studioScope).tiles.isEmpty())
        assertTrue(readBoard(blank, studioScope.copy(profiles = emptyList())).tiles.isEmpty())
        assertTrue(readBoard(obj("tiles" to JSONArray(), "seeded" to true), studioScope.copy(demo = true)).tiles.isEmpty())
    }

    @Test fun migratesRetiredFavoriteLinksOnceWithoutSelfLinks() {
        val original = obj("hqn.favorites" to listOf("review", "webhooks", "favorites", "review", "quick-actions", "unknown").array())
        val migrated = readBoard(original, studioScope)
        assertEquals(starterIds + listOf("favorite-review", "favorite-webhooks"), migrated.tiles.map { it.id })
        assertFalse(migrated.state().has("hqn.favorites"))
        assertEquals(migrated.tiles.map { it.id }, readBoard(migrated.state(), studioScope).tiles.map { it.id })
        assertTrue(original.has("hqn.favorites"))
        val self = action("page", "self", "page" to "favorites")
        assertTrue(boardOf(self).tiles.isEmpty())
    }

    @Test fun keepsOpaqueRecordsAndExtensionsThroughRenameMoveAndResize() {
        val raw = JSONObject("""{
           "version":8,
           "pages":[{"id":"desk","name":"Desk","theme":{"future":true}}],
           "tiles":[
             {"id":"a","kind":"send","name":"Notes","bot":"ivy","message":"Hello","future":[1,2]},
             {"id":"later","kind":"future-card","name":"Keep","payload":{"v":7}},
             {"id":"bad","kind":"send","name":"Broken","message":false},
             "unknown-entry",
             {"id":"a","kind":"search","name":"Duplicate"}
           ]
        }""")
        val original = raw.toString()
        val first = readBoard(raw, studioScope)
        assertEquals(4, first.tiles.size)
        assertEquals(listOf("main", "desk"), first.pages.map { it.id })
        assertTrue(first.tiles.first().supported)
        assertTrue(first.tiles.drop(1).none { it.supported })
        val updated = first.put(first.find("a")!!.change("name" to "Brief").resize("mini").onPage("desk"))
        val next = updated.state()
        assertEquals(original, raw.toString())
        assertEquals(8, next.getInt("version"))
        assertTrue(next.getJSONArray("pages").getJSONObject(1).getJSONObject("theme").getBoolean("future"))
        val tiles = next.getJSONArray("tiles")
        assertEquals(2, tiles.getJSONObject(0).getJSONArray("future").length())
        assertEquals(7, tiles.getJSONObject(1).getJSONObject("payload").getInt("v"))
        assertFalse(tiles.getJSONObject(2).getBoolean("message"))
        assertEquals("unknown-entry", tiles.getString(3))
        assertNull(quickFavoritesDocument(next))
        val future = quickFavoritesDocument(boardOf(first.find("later")!!).state())!!
        assertEquals(7, future.getJSONArray("tiles").getJSONObject(0).getJSONObject("payload").getInt("v"))
    }

    @Test fun malformedEnvelopesCannotEraseTheOriginal() {
        for (item in listOf(
            obj("tiles" to "bad"),
            obj("tiles" to JSONArray(), "pages" to JSONArray().put("bad")),
            obj("pages" to JSONArray().put(obj("id" to "a", "name" to 4)))
        )) {
            val model = readBoard(item, studioScope)
            assertTrue(model.locked)
            assertSame(item, model.state())
            assertNull(quickFavoritesDocument(item))
            assertSame(item, quickPersonalPage(FictionalApi(), item))
        }
        val original = boardOf(action("tasks")).state()
        assertSame(original, withQuickFavorites(original, obj("tiles" to JSONArray())))
        assertNull(quickFavoritesDocument(JSONObject()))
    }

    @Test fun scopedSelectionFiltersAndLibraryStayOnDevice() {
        val local = boardOf(action("tasks"))
            .putPage(page("desk", "Desk", "briefcase.fill")).copy(onlyHere = true)
            .savePrompt(null, "Brief", "Make a short outline.")
            .state().patch("dismissedExplore" to true, "routineReviews" to obj("a" to 1))
        val incoming = obj("tiles" to JSONArray().put(action("search").data),
            "pages" to JSONArray().put(page("desk", "Revised").data),
            "futureBoardField" to 42, "hideOtherGateways" to false, "currentPage" to HOME)
        val installed = withQuickFavorites(local, incoming)
        val next = readBoard(installed, studioScope)
        assertEquals("desk", next.selected)
        assertTrue(next.onlyHere)
        assertEquals(1, next.prompts.size)
        assertEquals("Revised", next.current.name)
        val outgoing = quickFavoritesDocument(next.state())!!
        assertEquals(setOf("tiles", "pages", "futureBoardField"), outgoing.keys().asSequence().toSet())
        assertEquals(42, outgoing.getInt("futureBoardField"))
        outgoing.getJSONArray("tiles").getJSONObject(0).put("name", "Outside change")
        assertEquals("Search Chats", next.tiles.single().title)
        val empty = withQuickFavorites(installed, obj("tiles" to JSONArray(), "pages" to JSONArray()))
        assertEquals(HOME, readBoard(empty, studioScope).selected)
        assertTrue(readBoard(empty, studioScope).tiles.isEmpty())
    }

    @Test fun pagesKeepHomeFirstAndReturnActionsOnRemoval() {
        val original = boardOf(action("search"), action("tasks").onPage("work"))
            .putPage(page("work", "Work")).putPage(page("team", "Team"))
        assertEquals(listOf(HOME, "team", "work"), original.stepPage("team", -1).pages.map { it.id })
        assertSame(original, original.stepPage("work", -1))
        assertSame(original, original.removePage(HOME))
        val removed = original.choose("work").removePage("work")
        assertEquals(HOME, removed.selected)
        assertEquals(listOf("search", "tasks"), removed.onPage().map { it.id })
        assertFalse(removed.find("tasks")!!.data.has("pageId"))
        assertEquals("work", original.find("tasks")!!.pageId)
    }

    @Test fun movingAnActionLeavesOtherPagesInTheirOriginalSlots() {
        val board = boardOf(action("memo"), action("talk").onPage("other"), action("tasks"), action("search"))
            .putPage(page("other", "Other")).choose(HOME)
        val next = board.move("memo", 2)
        assertEquals(listOf("tasks", "talk", "search", "memo"), next.tiles.map { it.id })
        assertSame(board, board.move("talk", 0))
        val copy = next.find("tasks")!!.duplicate()
        assertEquals(copy.id, next.insertAfter("tasks", copy).tiles[1].id)
        assertNotEquals("tasks", copy.id)
        assertEquals(3, next.remove("talk").tiles.size)
    }

    @Test fun searchIncludesCollapsedSectionsAndOtherPagesButNotBodies() {
        val section = action("section", "s", "collapsed" to true)
        val board = boardOf(
            section, action("send", "a", "name" to "Blue notes", "message" to "contents-only"),
            action("section", "end"), action("search", "b", "name" to "Browse"),
            action("tasks", "c", "name" to "Blue list").onPage("desk")
        ).putPage(page("desk", "Desk")).choose(HOME)
        assertEquals(listOf("s", "end", "b"), board.visible(studioScope).map { it.id })
        assertEquals(1, board.sectionCount("s"))
        assertEquals(4, board.visible(studioScope, editing = true).size)
        assertEquals(listOf("a", "c"), board.visible(studioScope, "BLUE").map { it.id })
        assertTrue(board.visible(studioScope, "contents-only").isEmpty())
        val other = board.put(section.change("gatewayId" to "other"))
        assertTrue(other.visible(studioScope).any { it.id == "a" })
        assertFalse(other.copy(onlyHere = true).visible(studioScope).any { it.id == "s" })
    }

    @Test fun filterUsesKnownTargetsAndKeepsEveryActionReachableInEdit() {
        val job = action("run-job", "brief", "job" to "herald|brief", "name" to "Daily brief")
        val page = pageShortcut("webhooks", studioScope, HOME, "hooks")
        val unavailable = action("open-chat", "old", "bot" to "missing")
        val section = action("section", "heading")
        val all = boardOf(section, job, page, unavailable, action("usage")).copy(onlyHere = true)
        val scope = studioScope.copy(routes = quickRouteIds - "webhooks")
        val complete = emptyFeed.copy(completeKinds = setOf("job-card"))
        assertEquals(listOf("heading", "brief", "usage"), all.visible(scope).map { it.id })
        assertEquals(listOf("heading", "usage"), all.visible(scope, feed = complete).map { it.id })
        assertEquals(listOf("brief"), all.visible(scope, "daily").map { it.id })
        assertTrue(all.visible(scope, "daily", feed = complete).isEmpty())
        assertEquals(all.tiles, all.visible(scope, editing = true, feed = complete))
        assertEquals(all.tiles, all.copy(onlyHere = false).visible(scope, feed = complete))
    }

    @Test fun personalEntryTargetsOnlyThisBotAndNeverReseedsDeletedCards() {
        val api = FictionalApi()
        val first = readBoard(quickPersonalPage(api, JSONObject()), studioScope)
        assertEquals("personal-ivy", first.selected)
        assertTrue(first.onPage().all { it.bot == "ivy" })
        val empty = first.copy(tiles = first.onPage(HOME)).choose(HOME)
        val back = readBoard(quickPersonalPage(api, empty.state()), studioScope)
        assertEquals(first.selected, back.selected)
        assertTrue(back.onPage().isEmpty())
        assertEquals(first.pages.size, back.pages.size)
        val untouched = JSONObject()
        assertSame(untouched, quickPersonalPage(FictionalApi(profile = "missing"), untouched))
    }
}
