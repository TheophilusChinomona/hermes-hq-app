package com.hqbot.android.projects

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test

/** Android's mockable android.jar has no JSON behavior. Only the wire suites need a working org.json runtime. */
internal fun requireJsonRuntime() {
    val works = try {
        val probe = JSONObject()
        probe.put("probe", 1)
        probe.optInt("probe") == 1
    } catch (e: RuntimeException) {
        if ("not mocked" !in e.message.orEmpty() && "Stub!" !in e.message.orEmpty()) throw e
        false
    }
    assumeTrue("Wire tests need Android org.json or its JVM test implementation", works)
}

internal fun fixtureRoster(data: JSONObject, revision: Long = 5L): JSONObject = json(
    "profiles" to JSONArray().put(json(
        "name" to "default", "display_name" to "Otto", "is_default" to true,
        "ui_meta_revisions" to json(SESSION_DOCUMENT to revision),
        "ui_meta" to json(
            SESSION_DOCUMENT to json("v" to 1, "at" to 1800000000000.75, "by" to "Demo", "data" to data),
            "hermes-hq-sync.pins" to json("v" to 1),
        ),
    )).put(json("name" to "ivy", "display_name" to "Ivy")),
)

class ProjectWireTest {
    @Before fun jsonRuntime() = requireJsonRuntime()

    @Test fun listAndTreeJoinPreservesPrimaryLinkActiveIdAndStampedLanes() {
        val list = JSONObject("""{
            "active_id":"book","projects":[
                {"id":"book","name":"Field guide","description":null,"slug":"field-guide",
                 "folders":[{"path":"/drafts"},{"path":"/work/book/","is_primary":true,"label":"Home"}]},
                {"id":"empty","name":"Empty","archived":true}
            ]}""")
        val tree = JSONObject("""{"projects":[
          {"id":"book","label":"Old label","path":"/work/book","sessionCount":5,"hasMore":true,
           "sessionIds":["saved","tip"],
           "previewSessions":[{"id":"same","title":"A","last_active":1800000000,"pinned":true},
             {"id":"scheduled","source":"cron"}],
           "shelfSessions":[{"id":"same","profile":"ivy","title":"B"},"saved"],
           "repos":[{"id":"root","label":"Pages","path":"/src","groups":[
              {"id":"main","label":"trunk","path":"/trees/book","isMain":true,"isGit":true,
               "sessions":[{"id":"same","preview":"Fictional text"},{"id":"tip","profile":"ivy","git_branch":"topic"}]}
           ]}]},
          {"id":"home","isNoProject":true,"previewSessions":[{"id":"misc","title":"Notes"}]}]}""")
        val saved = readListing(list, "default", false)
        val directory = combineDirectory(saved, readListing(tree, "default", true), emptyList())
        val book = checkNotNull(directory.find("book"))
        assertTrue(book.active && book.saved && book.hasMore)
        assertEquals("Field guide", book.name)
        assertEquals("", book.description)
        assertEquals("/work/book", book.root)
        assertEquals("Home", book.folders.single { it.primary }.label)
        assertEquals(setOf("saved", "tip"), book.sessionIds)
        assertEquals(4, book.chatCount())
        assertEquals(3, book.chats.size)
        val merged = book.chats.single { it.profile == "default" && it.id == "same" }
        assertEquals("A", merged.title)
        assertEquals("Fictional text", merged.preview)
        assertTrue(merged.pinned)
        assertEquals(1_800_000_000_000L, merged.time)
        assertEquals("trunk", merged.branch)
        assertTrue(book.repos.single().lanes.single().main)
        assertTrue(book.paths.contains("/trees/book"))
        assertEquals("misc", directory.other.single().id)
        assertTrue(directory.find("empty")!!.archived)
    }

    @Test fun pageSupportsLegacyDirectSessionsAndNestedCursorFormats() {
        val project = fixtureProject(profile = "ivy")
        val first = readChatPage(JSONObject("""{"project":{"id":"book","has_more":true,"next_cursor":"next",
            "shelfSessions":[{"id":"one"}],"sessions":[{"id":"two"}]},
            "sessions":[{"id":"three"},{"id":"two","unread":true}]}"""), project, 50)
        assertEquals(setOf("one", "two", "three"), first.chats.map { it.id }.toSet())
        assertTrue(first.chats.all { it.profile == "ivy" })
        assertTrue(first.chats.single { it.id == "two" }.unread)
        assertTrue(first.hasMore)
        assertEquals("next", first.cursor)
        val last = readChatPage(JSONObject("""{"sessions":[{"id":"end"}],"hasMore":false}"""), project, 50)
        assertFalse(last.hasMore)
        assertEquals("end", last.chats.single().id)
        expectProblem("verify") { readChatPage(JSONObject("""{"project":{"id":"other"}}"""), project, 50) }
        expectProblem("verify") { readChatPage(JSONObject("""{"project":null}"""), project, 50) }
        expectProblem("list") { readListing(JSONObject(), "default", false) }
    }

    @Test fun hiddenAndBackgroundRowsCannotComeBackThroughAnotherTreeLane() {
        val tree = JSONObject("""{"id":"a","previewSessions":[{"id":"one","hidden":true},{"id":"two","source":"kanban"}],
          "repos":[{"groups":[{"label":"main","sessions":[{"id":"one"},{"id":"two"},{"id":"three"}]}]}]}""")
        assertEquals(listOf("three"), readProject(tree, "default", null, true)!!.chats.map { it.id })
        val hit = readChat(JSONObject("""{"session_id":"chat","snippet":"A <mark>match</mark> here","profile":"ivy"}"""),
            "default", searchHit = true)
        assertEquals("A match here", hit?.preview)
        assertEquals("ivy", hit?.profile)
        assertNull(readChat(JSONObject("""{"session_id":"cron_hidden"}"""), "default", searchHit = true))
    }

    @Test fun anotherListCannotReintroduceHiddenPreviewsOrHideADifferentBotsChat() {
        val tree = readProject(JSONObject("""{"id":"book","previewSessions":[
            {"id":"same","hidden":true},{"id":"task","source":"subagent"}]}"""), "default", null, true)!!
        val directory = combineDirectory(listOf(fixtureProject()), listOf(tree),
            listOf(fixtureChat("same"), fixtureChat("same", "ivy"), fixtureChat("task")))
        val visible = directory.projects.single().chats.single()
        assertEquals("ivy", visible.profile)
        val page = readChatPage(JSONObject("""{"project":{"id":"book","sessions":[
            {"id":"early"},{"id":"task"},{"id":"same","profile":"ivy"}]},
            "sessions":[{"id":"early","hidden":true}]}"""), directory.projects.single(), 50)
        assertEquals(listOf(visible.key), page.chats.map { it.key })
        assertTrue(fixtureChat("early").key in page.hiddenKeys)
    }

    @Test fun folderPickerIncludesDotFoldersButSkipsFilesNavigationAndMislabeledChildren() {
        val reply = JSONObject("""{"entries":[
            {"name":"site10","path":"/p/site10","isDirectory":true},
            {"name":"site2","path":"/p/site2","is_directory":true},
            {"name":".studio","path":"/p/.studio","isDirectory":true},
            {"name":".env","path":"/p/.env","isDirectory":false},
            {"name":".","path":"/p/.","isDirectory":true},
            {"name":"..","path":"/p/..","isDirectory":true},
            {"name":"mismatch","path":"/p/other","isDirectory":true},
            {"name":"photo","path":"/p/photo","isDirectory":false},
            {"name":"outside","path":"/other/outside","isDirectory":true}
        ]}""")
        val folders = readFolder("/p", reply).folders
        assertEquals("/p/.studio", folders.single { it.name == ".studio" }.path)
        assertEquals(listOf("site2", "site10"), folders.map { it.name }.filterNot { it == ".studio" })
        expectProblem("permissions") { readFolder("/p", json("error" to "EACCES")) }
        expectProblem("anymore") { readFolder("/p", json("error" to "not-found")) }
        assertEquals("%2Fa%20%26%20b%3F%23%25", encoded("/a & b?#%"))
    }

    @Test fun settingsPatchPreservesOtherDevicesFieldsAndUsesExpectedRevision() {
        val data = JSONObject("""{
            "projectBots":{"/book":"default","/studio":"herald"},
            "projectPins":{"/book":["ivy\u001fold"]},
            "projectLooks":{"/book":{"emoji":"🌿","color":1,"future":"kept"}},
            "projectNewChat":{"/book":{"model":"Oak","provider":"demo","reasoning":"low","extra":true}},
            "projectAutoDone":{"/book":"7+merged"},
            "favoriteProjects":["/other"],"projectOrder":["/studio","/book"],
            "botThreads":[{"key":"safe"}],"unrelated":{"keep":4}
        }""")
        val doc = sessionDocument(fixtureRoster(data))
        val prefs = doc.preferences()
        assertEquals("Otto", prefs.botName("default"))
        assertEquals(listOf("/studio", "/book"), prefs.order)
        val old = prefs["/book"]
        assertEquals("default", old.defaultBot)
        assertEquals(AutoDone(7, true), old.autoDone)
        assertEquals(listOf("ivy\u001fold"), old.pins)
        val next = old.copy(defaultBot = "ask", branchRows = true, coding = true, favorite = true,
            reasoning = "high", look = ProjectLook(symbol = "book.fill", color = 0))
        val changed = doc.patched("/book", old, next)
        assertEquals(next, changed.preferences()["/book"])
        assertEquals("default", doc.preferences()["/book"].defaultBot)
        val params = changed.writeParams(FIXTURE_NOW - 99)
        assertEquals(5L, params.getJSONObject("ui_meta_expected_revisions").getLong(SESSION_DOCUMENT))
        val meta = params.getJSONObject("ui_meta")
        assertEquals(1, meta.length())
        val envelope = meta.getJSONObject(SESSION_DOCUMENT)
        assertEquals(FIXTURE_NOW + 1, envelope.getLong("at"))
        val result = envelope.getJSONObject("data")
        assertEquals(4, result.getJSONObject("unrelated").getInt("keep"))
        assertEquals("herald", result.getJSONObject("projectBots").getString("/studio"))
        assertEquals(1, result.getJSONArray("botThreads").length())
        assertEquals("kept", result.getJSONObject("projectLooks").getJSONObject("/book").getString("future"))
        assertFalse(result.getJSONObject("projectLooks").getJSONObject("/book").has("emoji"))
        assertTrue(result.getJSONObject("projectNewChat").getJSONObject("/book").getBoolean("extra"))
        assertEquals(listOf("/other", "/book"), result.getJSONArray("favoriteProjects").words())
    }

    @Test fun reorderedProjectsKeepOtherSyncFieldsAndRejectRacingReorders() {
        val initial = listOf("/other", "/a", "/b")
        val next = listOf("/other", "/b", "/a")
        val doc = sessionDocument(fixtureRoster(json("projectOrder" to JSONArray(initial), "keep" to true)))
        val changed = doc.reordered(initial, next)
        assertEquals(next, changed.preferences().order)
        assertTrue(changed.data.getBoolean("keep"))
        assertEquals(initial, doc.preferences().order)
        assertSame(changed, changed.reordered(initial, next))
        expectProblem("another device") { changed.reordered(initial, listOf("/a", "/other", "/b")) }
    }

    @Test fun concurrentUnrelatedEditsRebaseButSameFieldChangeIsRejected() {
        val base = ProjectOptions(defaultBot = "default", pins = listOf("default\u001fold"))
        val doc = sessionDocument(fixtureRoster(JSONObject("""{
          "projectBots":{"/p":"ivy"},"projectKeep":{"/p":true},"projectPins":{"/p":["ivy\u001fnew","default\u001fold"]}
        }""")))
        val changed = doc.patched("/p", base, base.copy(pins = emptyList(), localPins = true))
        val after = changed.preferences()["/p"]
        assertEquals(listOf("ivy\u001fnew"), after.pins)
        assertEquals("ivy", after.defaultBot)
        assertTrue(after.keep && after.localPins)
        expectProblem("changed") { doc.patched("/p", base, base.copy(defaultBot = "wren")) }
        expectProblem("too large") { doc.copy(data = json("extra" to "x".repeat(60_001))).writeParams(0) }
    }

    @Test fun explicitFolderResetOverridesImportedIconAndPreservesConcurrentFields() {
        val row = Project("studio", "Studio", "ivy", icon = "🌿", color = "Teal")
        val blank = SessionDocument("default", 3L, 1L, JSONObject(), emptyMap())
        val key = row.key
        val initial = blank.preferences()[key]
        assertEquals("🌿", row.effectiveLook(initial).emoji)
        val reset = blank.patched(key, initial, initial.withLook(ProjectLook()))
        assertEquals(0, reset.data.getJSONObject("projectLooks").getJSONObject(key).length())
        val folder = reset.preferences()[key]
        assertTrue(row.effectiveLook(folder).empty)
        val tile = ProjectLook(symbol = "star.square.fill", color = 6)
        val picked = reset.patched(key, folder, folder.withLook(tile))
        val current = picked.preferences()[key]
        val updated = JSONObject(picked.data.toString())
        updated.getJSONObject("projectLooks").getJSONObject(key).put("otherClient", "new")
        val latest = picked.copy(data = updated)
        val change = latest.patched(key, current, current.withLook(tile.copy(color = 7)))
        val saved = change.data.getJSONObject("projectLooks").getJSONObject(key)
        assertEquals("new", saved.getString("otherClient"))
        assertEquals(7, saved.getInt("color"))
        assertEquals("star.square.fill", saved.getString("symbol"))
        assertFalse(saved.has("style"))
        expectProblem("changed") { change.patched(key, current, current.withLook(ProjectLook())) }
    }

    @Test fun unknownEnvelopeVersionIsNeverOverwrittenAndLegacyRevisionsAreOptional() {
        val roster = fixtureRoster(JSONObject())
        val row = roster.getJSONArray("profiles").getJSONObject(0)
        row.getJSONObject("ui_meta").getJSONObject(SESSION_DOCUMENT).put("v", 2)
        expectProblem("version") { sessionDocument(roster) }
        row.remove("ui_meta")
        row.remove("ui_meta_revisions")
        val doc = sessionDocument(roster)
        assertTrue(doc.preferences().options.isEmpty())
        assertFalse(doc.writeParams(10).has("ui_meta_expected_revisions"))
        assertEquals("default", doc.profile)
    }

    @Test fun reviewParsesOnlyTypedFactsAndStripsOversizeOrInvalidFields() {
        val row = JSONObject("""{"state":"open","repo":"example/guide","number":24,"branch":"topic",
          "size":{"files":2,"additions":12,"deletions":1},
          "items":[{"state":"merged","repo":"example/guide","number":20},
            {"state":"open","repo":"example/guide","number":24,"branch":"topic","title":"Review",
             "url":"https://github.com/example/guide/pull/24",
             "checks":{"state":"failed","passed":1,"failed":1,"running":0,
                "runs":[{"name":"Contrast","state":"failed","summary":"Needs attention","url":"https://example.invalid"},
                        {"name":"Other","state":"bad"}]},
             "files":[{"path":"src/guide","additions":12,"deletions":1,"patch":"@@ -1 +1 @@\n-a\n+b"},
                      {"path":"art","additions":0,"deletions":0,"binary":true,"patch":"ignored"}]}]}""")
        val status = readReview(row, true)
        assertEquals(24L, status.lead.number)
        assertEquals(20L, status.others.single().number)
        assertEquals("Review", status.lead.title)
        assertEquals("+12 −1", status.lead.size?.counts)
        assertEquals("Contrast", status.lead.checks!!.runs.single().name)
        assertNull(status.lead.checks!!.runs.single().url)
        assertNull(status.lead.files.last().patch)
        assertTrue(readReview(row, false).lead.files.isEmpty())
        assertTrue(readReview(row, false).lead.checks!!.runs.isEmpty())
        val bad = readReview(JSONObject("""{"state":"unknown-value","number":-1,
            "size":{"files":"2","additions":12.5,"deletions":-1},
            "checks":{"state":"passed","passed":0,"failed":0,"running":0}}"""), false)
        assertNull(bad.lead.number)
        assertNull(bad.lead.checks)
        assertNull(bad.lead.size)
        assertEquals(PullState.Unknown, bad.state)
        val big = json("state" to "open", "files" to JSONArray().put(json("path" to "book", "patch" to "a".repeat(22_000))))
        val file = readReview(big, true).lead.files.single()
        assertEquals(20_000, file.patch?.length)
        assertTrue(file.cut)
    }

    @Test fun modelCatalogUsesOnlyAvailableAuthenticatedChoices() {
        val rows = JSONObject("""{"providers":[
            {"slug":"demo","name":"Demo","models":["Oak","Oak","Fir"],"unavailable_models":["Fir"]},
            {"slug":"other","authenticated":false,"models":["Birch"]}]}""")
        assertEquals(listOf(ProjectModel("demo", "Oak", "Demo")), readModels(rows))
    }
}
