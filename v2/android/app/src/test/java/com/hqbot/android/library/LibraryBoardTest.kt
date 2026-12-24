package com.hqbot.android.library

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class LibraryBoardTest {
    private val roster = listOf("Studio", "default", "Fern")
    private fun pin(id: String, bot: String = "Studio") = json(
        "id" to id, "value" to "/Studio/$id.html", "profile" to bot, "label" to "$id.html", "kind" to "file",
        "sessionId" to "june", "sessionTitle" to "Catalog", "pinnedAt" to 1_790_100_000.25,
        "pageTitle" to "Page $id", "jobId" to "job-$id", "version" to 3, "extra" to json("v" to "future"))
    private fun original() = json("v" to 1, "at" to 1000, "future" to "untouched", "data" to json(
        "pages" to jsonArray(listOf(json("id" to "review", "name" to "Review", "symbol" to "future.symbol", "color" to 12))),
        "pins" to jsonArray(listOf(pin("alpha"), pin("beta"), pin("archived", "Fern").put("page", "review"))),
        "custom" to 8))
    private fun profiles(raw: JSONObject = original(), rev: Int? = 6): JSONObject {
        val owner = json("name" to "default", "ui_meta" to json(PINS_KEY to raw, "other_setting" to "leave alone"))
        if (rev != null) owner.put("ui_meta_revisions", json(PINS_KEY to rev))
        return json("profiles" to jsonArray(listOf(json("name" to "Studio"), owner,
            json("name" to "Fern", "ui_meta" to json("hermes-bots" to json("hidden" to true))))))
    }
    private fun board(raw: JSONObject = original()) = TileBoard.parse(profiles(raw), roster)
    private fun TileBoard.applyEdit(edit: BoardEdit) = board(changed(edit, 550L))

    @Test fun pinnedShelfDoesNotNeedRecentHistoryAndKeepsBotsSeparate() {
        val added = LibraryFile("default", "/Studio/alpha.html", "march", "Quarterly report")
        val next = board().applyEdit(BoardEdit.Add(listOf(added), "review", TileSize.Small))
        assertEquals(3, next.pinnedArtifacts("all").size)
        assertEquals(listOf(added.id), next.pinnedArtifacts("default").map { it.file.id })
        assertEquals(2, next.pinnedArtifacts("Studio").size)
        assertTrue(next.pinnedArtifacts("Fern").isEmpty())
        val removed = next.applyEdit(BoardEdit.Remove(next.pins.first { it.profile == "default" }.id))
        assertTrue(removed.pinnedArtifacts("default").isEmpty())
        assertTrue(removed.pinnedArtifacts("Studio").any { it.file.path == added.path })
    }

    @Test fun layoutFillsGapsAndAvoidsOverlapAtEveryColumnCount() {
        val small = TileSize.Small
        val layout = packTiles(listOf(TileSize.Tall, TileSize.Medium, small, small, TileSize.ExtraLarge), 3)
        assertEquals(TileCell(2, 1, 1, 1, 1), layout[2])
        assertEquals(TileCell(3, 2, 1, 1, 1), layout[3])
        assertEquals(TileCell(4, 0, 2, 3, 3), layout[4])
        assertEquals(listOf(4, 1), tileBands(layout).map { it.size })
        for (columns in 1..6) {
            val sizes = List(120) { TileSize.entries[(it * 5 + it / 7) % TileSize.entries.size] }
            val cells = packTiles(sizes, columns)
            val used = mutableSetOf<Pair<Int, Int>>()
            for (cell in cells) {
                assertTrue(cell.column >= 0 && cell.column + cell.width <= columns)
                assertEquals(sizes[cell.index].down, cell.height)
                for (x in cell.column until cell.column + cell.width)
                    for (y in cell.row until cell.row + cell.height) assertTrue(used.add(x to y))
            }
            assertEquals(cells.toSet(), tileBands(cells).flatten().toSet())
        }
    }

    @Test fun editsPreserveUnknownFieldsAndRetainHiddenSourcesWithoutReadingThem() {
        val first = board()
        assertEquals("default", first.owner)
        assertEquals(setOf("Studio", "default"), first.owners)
        assertFalse(first.available(first.find("archived")))
        assertEquals(listOf("main", "review"), first.pages.map { it.id })
        assertEquals(TileSize.Small, first.find("alpha").size)
        val edited = first.applyEdit(BoardEdit.Edit("alpha", "Top results", "review", TileSize.Tall))
        val row = edited.find("alpha")
        assertEquals("Top results", row.name)
        assertEquals("review", row.page)
        assertEquals("job-alpha", row.jobId)
        assertEquals(3, row.version)
        assertEquals("june", row.session)
        assertEquals("future.symbol", edited.page("review").symbol)
        assertEquals("untouched", edited.envelope.text("future"))
        assertEquals(1001L, edited.at)
        val data = edited.envelope.getJSONObject("data")
        assertEquals(8, data.getInt("custom"))
        assertEquals(12, data.items("pages").last().getInt("color"))
        assertEquals("future", data.items("pins").last().getJSONObject("extra").text("v"))
        assertEquals("Page alpha", first.find("alpha").name)
        assertEquals(first.pins, edited.applyEdit(BoardEdit.Undo(first)).pins)
        val changedSource = original().also { it.getJSONObject("data").items("pins").first().put("value", "/Studio/moved.html") }
        assertTrue(runCatching { board(changedSource).changed(BoardEdit.Undo(first)) }.isFailure)
    }

    @Test fun pageReorderRenameAndRemovalKeepTheMainPageAndAllPins() {
        val original = board()
        val board = original.applyEdit(BoardEdit.Page(null, "Archive", "tray.full.fill", "later"))
            .applyEdit(BoardEdit.MovePage("later", "review"))
            .applyEdit(BoardEdit.Page("review", "This week", "calendar"))
        assertEquals(listOf("Main", "Archive", "This week"), board.pages.map { it.name })
        assertEquals("main", board.applyEdit(BoardEdit.DeletePage("review")).find("archived").page)
        assertTrue(runCatching { board.changed(BoardEdit.DeletePage("main")) }.isFailure)
        assertTrue(runCatching { board.changed(BoardEdit.MovePage("review", "main")) }.isFailure)
        assertTrue(runCatching { board.changed(BoardEdit.Move("alpha", "archived")) }.isFailure)
        assertEquals(listOf("beta", "alpha", "archived"),
            board.applyEdit(BoardEdit.Move("alpha", "beta")).pins.map { it.id })
        assertEquals(listOf("alpha", "archived"), board.applyEdit(BoardEdit.Remove("beta")).pins.map { it.id })
    }

    @Test fun addingFilesAndLiveSourcesChecksBotChatDuplicatesAndShape() {
        val first = board()
        val a = LibraryFile("Studio", "/Studio/charts.png", "one", "One")
        val b = LibraryFile("Studio", "/Studio/page.html", "one", "One")
        val added = first.applyEdit(BoardEdit.Add(listOf(a, b), "main", TileSize.Banner))
        assertEquals(listOf(a.id, b.id), added.pins.take(2).map { it.id })
        assertEquals("Studio\u001f/Studio/charts.png", added.pins.first().id)
        assertEquals("image", added.pins.first().kind)
        assertTrue(added.pins[1].needsApproval)
        assertTrue(runCatching { added.changed(BoardEdit.Add(listOf(a), "review", TileSize.Small)) }.isFailure)
        assertTrue(runCatching { first.changed(BoardEdit.Add(listOf(a, b.copy(session = "two")), "main", TileSize.Small)) }.isFailure)
        assertTrue(runCatching { first.changed(BoardEdit.Add(listOf(a.copy(profile = "Fern")), "main", TileSize.Small)) }.isFailure)
        assertTrue(runCatching { first.changed(BoardEdit.Add(listOf(a.copy(path = "/Studio/../other")), "main", TileSize.Small)) }.isFailure)
        val live = first.applyEdit(BoardEdit.Live("Studio", "jobs", "review", TileSize.Large)).pins.first()
        assertEquals("jobs", live.live)
        assertNull(live.file)
        assertEquals("review", live.page)
        assertTrue(live.needsApproval)
        assertNull(liveSource("hq-live://jobs/a.tile.json"))
        assertNull(liveSource(live.value + "?owner=other"))
        assertTrue(runCatching { first.changed(BoardEdit.Live("Studio", "usage", "main", TileSize.Small, live.value)) }.isFailure)
        assertTrue(runCatching { first.changed(BoardEdit.Live("Studio", "other", "main", TileSize.Small)) }.isFailure)
    }

    @Test fun brokenOrUnknownSyncDataNeverGetsReplacedByAnEmptyBoard() {
        val malformed = listOf(original().put("v", 2), original().put("at", "1000"), original().put("data", "bad"),
            original().also { it.getJSONObject("data").put("pins", JSONArray().put(pin("a")).put(pin("a"))) },
            original().also { it.getJSONObject("data").items("pins").first().put("size", "unknown") },
            original().also { it.getJSONObject("data").items("pins").first().remove("profile") })
        malformed.forEach { assertTrue(runCatching { board(it) }.isFailure) }
        val readOnly = TileBoard.parse(profiles().put("can_write", false), roster)
        assertTrue(runCatching { readOnly.changed(BoardEdit.Remove("alpha")) }.isFailure)
        assertTrue(runCatching { board().changed(BoardEdit.Page("review", "Title", "unknown")) }.isFailure)
        val empty = TileBoard.parse(json("profiles" to jsonArray(listOf(json("name" to "default",
            "ui_meta_revisions" to JSONObject())))), roster)
        assertTrue(empty.pins.isEmpty())
        assertEquals(0L, empty.revision)
        assertEquals("main", empty.pages.single().id)
    }

    @Test fun configureOnlyTouchesPinsAndUsesTheExpectedRevision() = runBlocking {
        val api = LibraryFixture()
        api.post = { method, params ->
            when (method) {
                "profiles.list" -> { assertEquals(false, params.getBoolean("include_sessions")); profiles() }
                "profiles.configure" -> {
                    assertEquals("default", params.text("name"))
                    assertEquals(3, params.length())
                    assertEquals(6L, params.getJSONObject("ui_meta_expected_revisions").getLong(PINS_KEY))
                    assertEquals(1, params.getJSONObject("ui_meta").length())
                    val data = params.getJSONObject("ui_meta").getJSONObject(PINS_KEY).getJSONObject("data")
                    assertEquals(listOf("beta", "archived"), data.items("pins").map { it.text("id") })
                    json("ok" to true, "applied" to json("ui_meta" to true, "ui_meta_revisions" to json(PINS_KEY to 7)))
                }
                else -> error(method)
            }
        }
        val client = LibraryClient(api)
        val next = client.commit(client.board(), BoardEdit.Remove("alpha"))
        assertEquals(7L, next.revision)
        assertEquals(listOf("profiles.list", "profiles.list", "profiles.configure"), api.calls)
    }

    @Test fun staleOrConflictedDataCannotReportSuccess() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api)
        val original = board()
        val remove = BoardEdit.Remove("alpha")
        api.post = { _, _ -> profiles(rev = 7) }
        assertEquals(BOARD_CONFLICT, runCatching { client.commit(original, remove) }.exceptionOrNull()?.message)
        api.post = { _, _ -> profiles(raw = original().put("at", 1001)) }
        assertEquals(BOARD_CONFLICT, runCatching { client.commit(original, remove) }.exceptionOrNull()?.message)
        assertFalse(api.calls.contains("profiles.configure"))
        api.post = { method, _ ->
            if (method == "profiles.list") profiles()
            else json("ok" to false, "applied" to json("ui_meta_conflicts" to json(PINS_KEY to 7)))
        }
        assertEquals(BOARD_CONFLICT, runCatching { client.commit(original, remove) }.exceptionOrNull()?.message)
        api.post = { method, _ -> if (method == "profiles.list") profiles() else json("ok" to true) }
        assertTrue(runCatching { client.commit(original, remove) }.isFailure)
        api.post = { method, _ -> if (method == "profiles.list") profiles()
            else json("ok" to true, "applied" to json("ui_meta" to true)) }
        assertEquals(BOARD_CONFLICT, runCatching { client.commit(original, remove) }.exceptionOrNull()?.message)
    }

    @Test fun versionIndexRejectsInvalidNamesAndValidatesBothDesignFormats() {
        val file = LibraryFile("Studio", "/work/one.html")
        val list = TileHistory(file, "v1", "/work/one.versions")
        val digest = markupDigest("<p>Plan</p>")
        val valid = json("number" to 1, "file" to "v1.html", "design" to digest, "at" to 1234,
            "kind" to "made", "what" to "Show totals")
        fun data(vararg rows: JSONObject) = json("current" to 1, "versions" to jsonArray(rows.toList())).toString()
        assertEquals("Show totals", list.withIndex(data(valid)).versions.single().description)
        assertTrue(runCatching { list.withIndex(data(valid, valid)) }.isFailure)
        assertTrue(runCatching { list.withIndex(data(valid.cloneObject().put("file", "../elsewhere.html"))) }.isFailure)
        assertTrue(runCatching { list.withIndex(data(valid.cloneObject().put("design", "invalid"))) }.isFailure)
        assertTrue(runCatching { list.withIndex(data(valid.cloneObject().put("number", 1.2))) }.isFailure)
        assertTrue(runCatching { list.withIndex(data()) }.isFailure)
        assertEquals(markupDigest("""<p>Today</p> <script type="application/json">{"N":1}</script>"""),
            markupDigest("""<p>Today</p>  <script id="numbers" type="application/json">{"N":2}</script>"""))
        val page = """<!doctype html><meta charset="utf-8"><title>Count</title><script type="application/json" id="hq-tile">{"cards":[{"title":"Count","kind":"metric","value":"4"}],"seconds":30}</script><h2>Count</h2><p>4</p>"""
        assertNotNull(desktopDigest(page))
        assertEquals(desktopDigest(page), desktopDigest(page.replace("4", "5")))
        assertNull(desktopDigest(page + "<p>Extra</p>"))
    }

    @Test fun historyRefusesALinkOrAChangedIndexAndUsesTheOriginalSession() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api)
        val tile = LibraryFile("Studio", "/Studio/Fall.html", "s + 1")
        val history = "/Studio/Fall.versions"
        val index = "$history/versions.json"
        val page = "$history/v1.html"
        val html = "<h1>Fall preview</h1>"
        val record = json("number" to 1, "file" to "v1.html", "at" to 1790111000,
            "kind" to "made", "design" to markupDigest(html))
        val indexBytes = json("current" to 1, "versions" to jsonArray(listOf(record))).toString().toByteArray()
        var stamp = "s1"
        var link = false
        var altered = false
        fun row(path: String, type: Boolean = false) =
            json("name" to GatewayPath.label(path), "path" to path, "isDirectory" to type, "isLink" to (type && link))
        api.get = { path, bot ->
            assertEquals("Studio", bot)
            when {
                path == "/api/fs/list?path=%2FStudio" -> json("entries" to jsonArray(listOf(row(history, true))))
                path == "/api/fs/list?path=%2FStudio%2FFall.versions" -> json("entries" to jsonArray(listOf(row(page), row(index))))
                path.startsWith("/api/fs/stat?") -> {
                    assertTrue(path.endsWith("&session_id=s%20%2B%201"))
                    val file = requireNotNull(decoded(path.substringAfter("?path=").substringBefore('&')))
                    json("path" to file, "size" to if (file == index) indexBytes.size else html.length,
                        "stamp" to if (file == index) stamp else "s1")
                }
                else -> error(path)
            }
        }
        api.fetch = { path, _ ->
            val target = requireNotNull(decoded(path.substringAfter("?path=").substringBefore('&')))
            assertTrue(path.endsWith("&session_id=s%20%2B%201"))
            when (target) {
                page -> (if (altered) html.replace("Fall", "June") else html).toByteArray()
                index -> indexBytes
                else -> error(path)
            }
        }
        val saved = client.versions(tile)
        val v1 = saved.versions.single()
        assertEquals(html, client.savedVersion(saved, v1).readUtf8())
        altered = true
        assertTrue(runCatching { client.savedVersion(saved, v1) }.isFailure)
        altered = false
        stamp = "s2"
        assertTrue(runCatching { client.savedVersion(saved, v1) }.isFailure)
        val before = api.calls.count { "/download?" in it }
        link = true
        assertTrue(runCatching { client.versions(tile) }.isFailure)
        assertEquals(before, api.calls.count { "/download?" in it })
    }

    @Test fun onlyTheOwningBotsJobCanBeLinkedAndAChangedJobCannotBeSaved() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api)
        val first = board()
        val pin = first.find("alpha")
        var rows = listOf(json("id" to "foreign", "profile" to "Fern", "name" to "Other owner"),
            json("id" to "job-alpha", "profile" to "Studio", "name" to "Alpha update", "state" to "active"),
            json("id" to "../relative", "profile" to "Studio"),
            json("id" to "new", "name" to "New job", "profile" to "Studio", "prompt" to "Private job instructions"))
        api.get = { path, bot ->
            assertEquals("Studio", bot)
            assertEquals("/api/cron/jobs", path)
            json("items" to jsonArray(rows))
        }
        api.post = { method, _ -> assertEquals("profiles.list", method); profiles() }
        val jobs = client.tileJobs(pin)
        assertEquals(listOf("job-alpha", "new"), jobs.map { it.id })
        assertFalse(jobs.last().toString().contains("Private job instructions"))
        val edit = BoardEdit.Job("alpha", jobs.last())
        val linked = first.applyEdit(edit)
        assertEquals("new", linked.find("alpha").jobId)
        assertEquals("", linked.applyEdit(BoardEdit.Job("alpha", null)).find("alpha").jobId)
        assertTrue(runCatching { first.changed(BoardEdit.Job("alpha", jobs.last().copy(profile = "Fern"))) }.isFailure)
        assertTrue(runCatching { first.changed(BoardEdit.Job("alpha", jobs.last().copy(id = "../other"))) }.isFailure)
        rows.last().put("prompt", "Changed after the dialog opened")
        assertEquals(JOB_CHANGED, runCatching { client.commit(first, edit) }.exceptionOrNull()?.message)
        assertFalse(api.calls.contains("profiles.configure"))
        rows = rows + rows.last()
        assertTrue(runCatching { client.tileJobs(pin) }.isFailure)
    }

    @Test fun demoVersionAndJobWorkflowsRemainOfflineAndRejectStaleOperations() = runBlocking {
        val api = LibraryFixture(true)
        val client = LibraryClient(api)
        val first = client.board()
        val pin = first.pins.single { it.isHtml && it.value == "/Studio/Reports/Launch.html" }
        val history = client.versions(requireNotNull(pin.file))
        assertEquals(listOf(2, 1), history.versions.map { it.number })
        assertTrue(client.savedVersion(history, history.versions.first()).readUtf8().contains("hq-tile"))
        assertTrue(client.savedVersion(history, history.versions.last()).readUtf8().contains("guest list"))
        val job = client.tileJobs(pin).first()
        assertEquals(pin.jobId, job.id)
        assertTrue(job.editable && !job.paused)
        assertEquals(3, client.jobRuns(job).size)
        client.setPaused(pin, job, true)
        val paused = client.tileJobs(pin).first()
        assertTrue(paused.paused)
        assertTrue(runCatching { client.setPaused(pin, job, true) }.isFailure)
        client.setPaused(pin, paused, false)
        val next = client.commit(first, BoardEdit.Job(pin.id, null))
        assertTrue(next.find(pin.id).jobId.isEmpty())
        assertTrue(runCatching { client.setPaused(pin, job, true) }.isFailure)
        assertTrue(api.calls.isEmpty())
    }
}
