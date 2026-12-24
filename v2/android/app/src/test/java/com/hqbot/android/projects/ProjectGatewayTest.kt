package com.hqbot.android.projects

import java.util.Collections
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class ProjectGatewayTest {
    private data class Call(val method: String, val path: String, val data: JSONObject, val owner: String?)

    /** No transport. Unhandled calls (including message sends) fail instead of returning a permissive default. */
    private class Gateway(profile: String = "default", val answer: (Call) -> JSONObject) :
        FixtureApi(profile = profile, demo = false) {
        val calls: MutableList<Call> = Collections.synchronizedList(mutableListOf())
        private fun handle(call: Call): JSONObject {
            calls.add(call)
            return answer(call)
        }

        override suspend fun rpc(method: String, params: JSONObject): JSONObject {
            assertFalse("Profile is already selected by the parent", params.has("profile"))
            return handle(Call("RPC", method, params, null))
        }

        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
            handle(Call(method, path, body ?: JSONObject(), profile))
    }

    private fun book(
        name: String = "Field guide",
        root: String = "/work/book",
        archived: Boolean = false,
    ) = json("id" to "book", "name" to name, "primary_path" to root, "archived" to archived)

    private fun listing(vararg rows: JSONObject) = json("projects" to JSONArray(rows.toList()))

    @Before fun jsonRuntime() = requireJsonRuntime()

    @Test fun summaryLookupCombinesTreeAndSavedOnTheSelectedConnectionWithoutOpeningAChat() = runBlocking<Unit> {
        val api = Gateway("ivy") { call ->
            when (call.path) {
                "profiles.list" -> fixtureRoster(json("projectNewChat" to json("/work/book" to
                    json("model" to "Oak", "provider" to "demo", "reasoning" to "high"))))
                "projects.list" -> listing(book(), json("id" to "kit", "name" to "Design kit", "archived" to true))
                    .put("active_id", "book")
                "projects.tree" -> {
                    assertEquals(3, call.data.getInt("preview_limit"))
                    listing(book(), json("id" to "home", "isNoProject" to true))
                }
                else -> error("Unexpected request")
            }
        }
        val rows = projects(api)
        assertEquals(listOf("book", "kit"), rows.map { it.id })
        assertTrue(rows.all { it.profile == "ivy" })
        assertTrue(rows.first().active)
        assertEquals("/work/book", rows.first().folder)
        assertTrue(rows.last().archived)
        assertEquals("Oak", rows.first().model)
        assertEquals("demo", rows.first().provider)
        assertEquals("high", rows.first().reasoningEffort)
        assertEquals(3, api.calls.size)
        assertTrue(api.calls.all { it.method == "RPC" })
    }

    @Test fun missingTreeKeepsSavedProjectsAndBrokenListsNeverMasqueradeAsEmpty() = runBlocking<Unit> {
        val older = Gateway {
            if (it.path == "projects.list") listing(book()) else throw IllegalStateException("-32601")
        }
        val result = projectSource(older).directory(false)
        assertTrue(result.projects.single().saved)
        assertNotNull(result.warning)
        val malformed = Gateway { JSONObject() }
        expectWriteProblem("load projects") { projects(malformed) }
    }

    @Test fun autoFolderRetryFollowsOnlyAnExplicitCollisionAndDoesNotActivate() = runBlocking<Unit> {
        val paths = mutableListOf<String>()
        val api = Gateway("ivy") { call ->
            when (call.path) {
                "/api/files/mkdir" -> {
                    assertEquals("POST", call.method)
                    assertEquals("ivy", call.owner)
                    val path = call.data.getString("path")
                    paths.add(path)
                    json("ok" to true, "path" to path.replaceFirst("~", "/home/demo"))
                }
                "projects.create" -> {
                    assertFalse(call.data.getBoolean("use"))
                    assertEquals("Field guide", call.data.getString("name"))
                    assertEquals("Birds", call.data.getString("description"))
                    val root = call.data.getJSONArray("folders").getString(0)
                    assertEquals(paths.last().replaceFirst("~", "/home/demo"), root)
                    if (paths.size == 1) throw IllegalStateException("5063")
                    json("project" to book(root = root))
                }
                else -> throw AssertionError(call.path)
            }
        }
        val created = projectSource(api).change(null, ProjectChange.Create(" Field guide ", " Birds ", ""))
        assertEquals(listOf("~/Projects/field-guide", "~/Projects/field-guide-2"), paths)
        assertEquals("/home/demo/Projects/field-guide-2", created?.root)
        assertEquals("ivy", created?.profile)
        assertEquals(4, api.calls.size)
    }

    @Test fun ambiguousCreationAndChosenFolderAreNeverRetried() = runBlocking<Unit> {
        val api = Gateway { call ->
            assertEquals("projects.create", call.path)
            assertEquals("/work/hand picked", call.data.getJSONArray("folders").getString(0))
            json("project" to null)
        }
        expectWriteProblem("confirm") {
            projectSource(api).change(null, ProjectChange.Create("Field guide", "", "/work/hand picked/"))
        }
        assertEquals(1, api.calls.size)
        val taken = Gateway { call ->
            if (call.path == "/api/files/mkdir") json("path" to call.data.getString("path"))
            else throw ProjectFailure("5063")
        }
        expectWriteProblem("5063") { projectSource(taken).change(null, ProjectChange.Create("Field guide", "", "")) }
        assertEquals(5, taken.calls.count { it.path == "projects.create" })
        assertEquals("~/Projects/field-guide-5", taken.calls.last().data.getJSONArray("folders").getString(0))
    }

    @Test fun mkdirCanConfirmTheRequestedPathAndTimeoutIdsDoNotTriggerDuplicateCreates() = runBlocking<Unit> {
        val api = Gateway { call ->
            when (call.path) {
                "/api/files/mkdir" -> json("ok" to true)
                "projects.create" -> {
                    assertEquals("~/Projects/field-guide", call.data.getJSONArray("folders").getString(0))
                    throw ProjectFailure("Request 150632 timed out")
                }
                else -> throw AssertionError(call.path)
            }
        }
        expectWriteProblem("timed out") { projectSource(api).change(null, ProjectChange.Create("Field guide", "", "")) }
        assertEquals(2, api.calls.size)
    }

    @Test fun changedAndCrossProfileTargetsCannotBeOverwrittenOrDeleted() = runBlocking<Unit> {
        val api = Gateway { call ->
            assertEquals("projects.list", call.path)
            listing(book(name = "Revised elsewhere"))
        }
        val source = projectSource(api)
        expectWriteProblem("changed") { source.change(fixtureProject(), ProjectChange.Delete) }
        expectWriteProblem("own Bot") { source.change(fixtureProject(profile = "ivy"), ProjectChange.Edit("New", "")) }
        expectWriteProblem("available") { source.change(fixtureProject(id = "gone"), ProjectChange.Archive(true)) }
        assertEquals(2, api.calls.size)
    }

    @Test fun projectEditsAndLinkedFolderActionsUseStableIdsAndTheExactPath() = runBlocking<Unit> {
        val api = Gateway { call ->
            if (call.path == "projects.list") listing(book()) else {
                assertEquals("book", call.data.getString("id"))
                when (call.path) {
                    "projects.update" -> {
                        assertEquals("Guide", call.data.getString("name"))
                        assertEquals("", call.data.getString("description"))
                        assertFalse(call.data.has("folders"))
                        json("project" to book("Guide"))
                    }
                    "projects.add_folder" -> {
                        assertEquals("/work/photos", call.data.getString("path"))
                        assertEquals("Photos", call.data.getString("label"))
                        json("project" to book().put("folders", JSONArray().put(json("path" to "/work/photos"))))
                    }
                    "projects.set_primary", "projects.remove_folder" -> {
                        assertEquals("/work/book", call.data.getString("path"))
                        json("project" to if (call.path == "projects.set_primary") book() else book(root = ""))
                    }
                    else -> throw AssertionError(call.path)
                }
            }
        }
        val source = projectSource(api)
        val p = fixtureProject()
        assertEquals("Guide", source.change(p, ProjectChange.Edit(" Guide ", " "))?.name)
        assertEquals(2, source.change(p, ProjectChange.Link("/work/photos/", " Photos "))?.folders?.size)
        assertEquals(p.root, source.change(p, ProjectChange.Primary(p.root))?.root)
        assertEquals("", source.change(p, ProjectChange.Unlink(p.root))?.root)
        assertEquals(4, api.calls.count { it.path == "projects.list" })
    }

    @Test fun archivingRestoringActivationAndRemovalRequireMatchingReceipts() = runBlocking<Unit> {
        var active = false
        var archived = false
        var deleted = false
        fun saved() = if (deleted) listing() else listing(book(archived = archived)).put("active_id", if (active) "book" else JSONObject.NULL)
        val api = Gateway { call ->
            when (call.path) {
                "projects.list" -> saved()
                "projects.archive" -> {
                    archived = !call.data.getBoolean("restore")
                    saved()
                }
                "projects.set_active" -> {
                    assertTrue(call.data.has("id"))
                    active = !call.data.isNull("id")
                    json("active_id" to if (active) call.data.getString("id") else null)
                }
                "projects.delete" -> {
                    assertEquals("book", call.data.getString("id"))
                    deleted = true
                    saved()
                }
                else -> throw AssertionError(call.path)
            }
        }
        val source = projectSource(api)
        val on = checkNotNull(source.change(fixtureProject(), ProjectChange.Activate(true)))
        assertTrue(on.active)
        val off = checkNotNull(source.change(on, ProjectChange.Activate(false)))
        assertFalse(off.active)
        val past = checkNotNull(source.change(off, ProjectChange.Archive(true)))
        assertTrue(past.archived)
        val current = checkNotNull(source.change(past, ProjectChange.Archive(false)))
        assertFalse(current.archived)
        assertNull(source.change(current, ProjectChange.Delete))
        assertTrue(deleted)
        val stale = projectSource(Gateway { listing(book()) })
        expectWriteProblem("confirm") { stale.change(fixtureProject(), ProjectChange.Delete) }
        expectWriteProblem("confirm") { stale.change(fixtureProject(), ProjectChange.Archive(true)) }
    }

    @Test fun pagingMergesOlderChatsOnceAndStopsOnAnUnchangedCursor() = runBlocking<Unit> {
        val api = Gateway { call ->
            when {
                call.path.startsWith("/api/profiles/sessions?") -> {
                    assertTrue(call.path.contains("archived=only"))
                    JSONObject("""{"sessions":[{"id":"past","cwd":"/work/book/sub"},{"id":"else","cwd":"/work/booklet"}]}""")
                }
                call.path == "projects.project_sessions" -> {
                    assertEquals("book", call.data.getString("project_id"))
                    val next = call.data.has("cursor")
                    if (next) {
                        assertEquals("older", call.data.getString("cursor"))
                        assertEquals(50, call.data.getInt("limit"))
                        assertFalse(call.data.has("session_limit"))
                    } else assertEquals(50, call.data.getInt("session_limit"))
                    val page = JSONArray().put(json("id" to "one"))
                    if (next) page.put(json("id" to "two"))
                    json("project" to json("id" to "book", "previewSessions" to page, "hasMore" to true, "nextCursor" to "older"))
                }
                else -> throw AssertionError(call.path)
            }
        }
        val source = projectSource(api)
        val project = fixtureProject()
        val first = source.chats(project)
        assertTrue(first.hasMore)
        assertTrue(first.chats.single { it.id == "past" }.archived)
        val second = source.chats(project, first)
        assertFalse(second.hasMore)
        assertNotNull(second.warning)
        assertEquals(setOf("one", "two", "past"), second.chats.map { it.id }.toSet())
        assertEquals(3, api.calls.size)
    }

    @Test fun legacyPagingIncreasesOnlyTheSessionLimitAndHonorsTheCap() = runBlocking<Unit> {
        val api = Gateway { call ->
            assertEquals("projects.project_sessions", call.path)
            assertFalse(call.data.has("cursor"))
            assertFalse(call.data.has("limit"))
            json("project" to book().put("hasMore", true))
        }
        val source = projectSource(api)
        val p = fixtureProject()
        val older = source.chats(p, ChatPage(emptyList(), hasMore = true, limit = 50))
        assertTrue(older.hasMore)
        assertEquals(100, api.calls.first().data.getInt("session_limit"))
        val end = source.chats(p, older.copy(limit = 450))
        assertEquals(500, api.calls.last().data.getInt("session_limit"))
        assertFalse(end.hasMore)
        assertNotNull(end.warning)
    }

    @Test fun fullTextLookupHydratesOnlyUnresolvedHitsAndHonorsNestedBoundariesAndProfile() = runBlocking<Unit> {
        val project = fixtureProject(chats = listOf(fixtureChat("known")))
        val directory = ProjectDirectory(listOf(project, fixtureProject("inner", root = "/work/book/art")))
        val api = Gateway { call ->
            assertEquals("GET", call.method)
            assertEquals("default", call.owner)
            when (call.path) {
                "/api/sessions/search?q=Blue%20%26%20gold" -> JSONObject("""{"results":[
                    {"session_id":"known","snippet":"<mark>Blue</mark>"},
                    {"session_id":"known","snippet":"duplicate"},
                    {"session_id":"other","profile":"ivy","cwd":"/work/book"},
                    {"session_id":"inner","cwd":"/work/book/art/images"},
                    {"session_id":"cron_skipped"},
                    {"session_id":"a/b"},
                    {"session_id":"missing"}
                ]}""")
                "/api/sessions/a%2Fb" -> json("id" to "a/b", "cwd" to "/work/book/drafts")
                "/api/sessions/missing" -> json("id" to "unrelated", "cwd" to "/work/book")
                else -> throw AssertionError(call.path)
            }
        }
        val source = projectSource(api)
        assertTrue(source.search("   ", directory, project).chats.isEmpty())
        val result = source.search(" Blue & gold ", directory, project).chats
        assertEquals(listOf("known", "a/b"), result.map { it.id })
        assertEquals("Chat known", result.first().title)
        assertEquals("Blue", result.first().preview)
        assertEquals(3, api.calls.size)
    }

    @Test fun scopedSearchPreservesEqualIdsAndPartialFailuresAcrossParticipatingBots() = runBlocking<Unit> {
        val chat = fixtureChat("same")
        val project = fixtureProject(chats = listOf(chat, chat.copy(profile = "ivy"), chat.copy(profile = "wren")))
        val api = Gateway { call ->
            assertEquals("/api/sessions/search?q=Blue", call.path)
            if (call.owner == "wren") throw IllegalStateException("Offline")
            json("results" to JSONArray().put(json("session_id" to "same", "snippet" to "Blue")))
        }
        val answer = projectSource(api).search("Blue", ProjectDirectory(listOf(project)), project)
        assertEquals(setOf("default", "ivy"), answer.chats.map { it.profile }.toSet())
        assertTrue(answer.partial)
        assertEquals(setOf("default", "ivy", "wren"), api.calls.map { it.owner }.toSet())
    }

    @Test fun folderStartFallsBackToTheGatewayHomeAndNeverTouchesLocalStorage() = runBlocking<Unit> {
        val api = Gateway("ivy") { call ->
            assertEquals("ivy", call.owner)
            when (call.path) {
                "/api/profiles" -> JSONObject("""{"profiles":[{"name":"default","path":"/home/demo/.hermes"}]}""")
                "/api/fs/default-cwd" -> json("cwd" to "/work")
                "/api/fs/list?path=%2Fhome%2Fdemo%2FNew%20site" -> json("error" to "enoent")
                "/api/fs/list?path=%2Fhome%2Fdemo%2FProjects" -> json("entries" to JSONArray())
                else -> throw AssertionError(call.path)
            }
        }
        assertEquals("/home/demo/Projects", projectSource(api).folder(null, "~/New site").path)
        assertEquals(4, api.calls.size)
        expectWriteProblem("folder") { projectSource(api).folder("/work/../tmp") }
        assertEquals(4, api.calls.size)
    }

    @Test fun repositoryWritesRecheckCurrentLinkAndUnlinkOnlyThatProject() = runBlocking<Unit> {
        val p = fixtureProject()
        val endpoint = REVIEW_ROOT + "pr-repos"
        var link: JSONObject? = null
        val api = Gateway { call ->
            assertEquals("default", call.owner)
            when (call.method) {
                "GET" -> {
                    assertEquals(endpoint, call.path)
                    json("repos" to JSONArray(listOfNotNull(link)))
                }
                "PUT" -> {
                    assertEquals(endpoint, call.path)
                    assertEquals(p.key, call.data.getString("project"))
                    assertEquals("/work/mirror", call.data.getString("path"))
                    assertEquals("example/field-guide", call.data.getString("public_repo"))
                    link = call.data.put("mirror", true).put("main", "trunk")
                    json("repo" to link)
                }
                "DELETE" -> {
                    assertEquals("$endpoint?project=%2Fwork%2Fbook", call.path)
                    link = null
                    json("ok" to true)
                }
                else -> throw AssertionError(call.path)
            }
        }
        val source = projectSource(api)
        val saved = checkNotNull(source.link(p, null, "/work/mirror/", "https://github.com/example/field-guide.git"))
        assertTrue(saved.mirror)
        assertEquals("trunk", saved.main)
        expectWriteProblem("changed") { source.link(p, null, "/other", "") }
        assertNull(source.link(p, saved, null, ""))
        assertEquals(listOf("GET", "PUT", "GET", "GET", "DELETE"), api.calls.map { it.method })
    }

    @Test fun reviewsBatchPerOwnerAndDoNotTrustExtraRowsOrCrossProfileIds() = runBlocking<Unit> {
        val chats = (0..32).map { fixtureChat("chat-$it") } + fixtureChat("chat-0", "ivy")
        val api = Gateway { call ->
            assertEquals("POST", call.method)
            assertEquals(REVIEW_ROOT + "pr-status", call.path)
            val sessions = call.data.getJSONArray("sessions").objects()
            assertTrue(sessions.all { it.getString("profile") == call.owner })
            assertTrue(sessions.size in 1..32)
            val rows = sessions.map { row ->
                json("profile" to call.owner, "id" to row.getString("id"),
                    "state" to if (call.owner == "ivy") "merged" else "open")
            }
            json("sessions" to JSONArray(rows).put(json("profile" to "wren", "id" to "unexpected", "state" to "closed")))
        }
        val source = projectSource(api)
        val bulk = source.reviews(chats + chats.first(), false)
        assertEquals(34, bulk.size)
        assertEquals(PullState.Open, bulk.getValue(chats.first().key).state)
        assertEquals(PullState.Merged, bulk.getValue(chats.last().key).state)
        assertEquals(listOf(32, 1, 1), api.calls.map { it.data.getJSONArray("sessions").length() })
        assertTrue(api.calls.none { it.data.has("detail") || it.data.has("fresh") })
        source.reviews(listOf(chats.last()), true)
        assertTrue(api.calls.last().data.getBoolean("fresh"))
        assertTrue(api.calls.last().data.getBoolean("detail"))
        val unrelated = Gateway { JSONObject("""{"sessions":[{"id":"chat-0","profile":"default","state":"open"}]}""") }
        expectWriteProblem("status") { projectSource(unrelated).reviews(listOf(chats.last()), true) }
    }

    @Test fun omittedBulkReviewIsUnknownAndCannotBeUsedAsADetailedAnswer() = runBlocking<Unit> {
        val source = projectSource(Gateway { json("sessions" to JSONArray()) })
        val chat = fixtureChat()
        val summary = source.reviews(listOf(chat), false)
        assertEquals(PullState.Unknown, summary.getValue(chat.key).state)
        expectWriteProblem("status") { source.reviews(listOf(chat), true) }
    }

    @Test fun manualReviewMarkOnlyWritesTheLocalHqStatusAndChecksTheReceipt() = runBlocking<Unit> {
        val api = Gateway { call ->
            assertEquals("PUT", call.method)
            assertEquals("ivy", call.owner)
            assertEquals(REVIEW_ROOT + "pr-mark", call.path)
            assertEquals("ivy", call.data.getString("profile"))
            assertEquals("review", call.data.getString("id"))
            assertEquals(3, call.data.length())
            json("ok" to true, "closed" to true)
        }
        val source = projectSource(api)
        val chat = fixtureChat("review", "ivy")
        source.mark(chat, true)
        expectWriteProblem("confirm") { source.mark(chat, false) }
        assertEquals(2, api.calls.size)
    }

    @Test fun sharedPinUsesTheCorrectBotsSnapshotAndGuardsAgainstMissingRevisions() = runBlocking<Unit> {
        val chat = fixtureChat("a b", "ivy")
        val api = Gateway { call ->
            assertEquals("ivy", call.owner)
            when (call.method) {
                "GET" -> {
                    assertEquals("/api/sessions/a%20b/mutation-snapshot", call.path)
                    json("exists" to true, "runtime_revision" to 9, "runtime_generation" to 2)
                }
                "PATCH" -> {
                    assertEquals("/api/sessions/a%20b", call.path)
                    assertEquals("ivy", call.data.getString("profile"))
                    assertTrue(call.data.getBoolean("pinned"))
                    assertEquals(9, call.data.getInt("expected_revision"))
                    assertEquals(2, call.data.getInt("expected_generation"))
                    assertTrue(call.data.getString("request_id").isNotBlank())
                    json("ok" to true, "pinned" to true)
                }
                else -> throw AssertionError(call.path)
            }
        }
        projectSource(api).pin(chat, true)
        assertEquals(listOf("GET", "PATCH"), api.calls.map { it.method })
        val noRevision = Gateway { json("exists" to true) }
        expectWriteProblem("verify") { projectSource(noRevision).pin(chat, true) }
        assertEquals(1, noRevision.calls.size)
    }

    @Test fun emptyPinReceiptRequiresAMatchingReadBackAndNeverRetriesTheWrite() = runBlocking<Unit> {
        val api = Gateway { call ->
            when {
                call.path.endsWith("/mutation-snapshot") -> json("exists" to true, "runtime_revision" to 1)
                call.method == "PATCH" -> JSONObject()
                else -> json("id" to "sample", "profile" to "ivy", "pinned" to true)
            }
        }
        expectWriteProblem("confirm") { projectSource(api).pin(fixtureChat(), true) }
        assertEquals(listOf("GET", "PATCH", "GET"), api.calls.map { it.method })
    }

    @Test fun moveUsesWorkspaceRpcAndNeverChangesAChatOwnedByAnotherBot() = runBlocking<Unit> {
        val p = fixtureProject()
        val api = Gateway { call ->
            assertEquals("session.workspace.move", call.path)
            assertEquals("sample", call.data.getString("session_key"))
            assertEquals("/work/book", call.data.getString("cwd"))
            assertEquals(2, call.data.length())
            json("cwd" to "/work/book/")
        }
        val source = projectSource(api)
        expectWriteProblem("Bot") { source.move(fixtureChat(bot = "ivy"), p) }
        expectWriteProblem("current") { source.move(fixtureChat(), p.copy(archived = true)) }
        source.move(fixtureChat(root = "/elsewhere"), p)
        assertEquals(1, api.calls.size)
    }

    @Test fun conflictRereadsTheDefaultDocumentAndPreservesTheOtherDevicesChanges() = runBlocking<Unit> {
        var revision = 5L
        val api = Gateway("ivy") { call ->
            when (call.path) {
                "profiles.list" -> {
                    assertFalse(call.data.getBoolean("include_sessions"))
                    val data = json("unrelated" to revision)
                    if (revision == 6L) data.put("projectKeep", json("/work/book" to true))
                    fixtureRoster(data, revision)
                }
                "profiles.configure" -> {
                    assertEquals("default", call.data.getString("name"))
                    assertEquals(revision, call.data.getJSONObject("ui_meta_expected_revisions").getLong(SESSION_DOCUMENT))
                    val meta = call.data.getJSONObject("ui_meta")
                    assertEquals(1, meta.length())
                    val saved = meta.getJSONObject(SESSION_DOCUMENT).getJSONObject("data")
                    assertEquals(revision, saved.getLong("unrelated"))
                    assertEquals("ivy", saved.getJSONObject("projectBots").getString("/work/book"))
                    if (revision == 5L) {
                        revision++
                        json("applied" to json("ui_meta_conflicts" to json(SESSION_DOCUMENT to revision)))
                    } else {
                        assertTrue(saved.getJSONObject("projectKeep").getBoolean("/work/book"))
                        json("ok" to true, "applied" to json("ui_meta" to true))
                    }
                }
                else -> throw AssertionError(call.path)
            }
        }
        val before = ProjectOptions()
        val saved = projectSource(api).settings("/work/book", before, before.copy(defaultBot = "ivy"))
        assertTrue(saved["/work/book"].keep)
        assertEquals("ivy", saved["/work/book"].defaultBot)
        assertEquals(4, api.calls.size)
    }

    @Test fun competingPreferenceEditsAbortAndAConfirmedNoOpDoesNotWrite() = runBlocking<Unit> {
        val api = Gateway { call ->
            assertEquals("profiles.list", call.path)
            fixtureRoster(json("projectBots" to json("/work/book" to "ivy")))
        }
        val source = projectSource(api)
        val before = ProjectOptions()
        expectWriteProblem("another device") {
            source.settings("/work/book", before, before.copy(defaultBot = "wren"))
        }
        val saved = source.settings("/work/book", before, before.copy(defaultBot = "ivy"))
        assertEquals("ivy", saved["/work/book"].defaultBot)
        assertEquals(2, api.calls.size)
    }

    @Test fun repeatedConflictsAndMissingAcknowledgmentAreNeverReportedAsSaved() = runBlocking<Unit> {
        val before = ProjectOptions()
        val next = before.copy(keep = true)
        val conflicts = Gateway { call ->
            if (call.path == "profiles.list") fixtureRoster(JSONObject())
            else json("applied" to json("ui_meta_conflicts" to JSONArray().put(SESSION_DOCUMENT)))
        }
        expectWriteProblem("another device") { projectSource(conflicts).settings("/work/book", before, next) }
        assertEquals(2, conflicts.calls.count { it.path == "profiles.configure" })
        val missing = Gateway { call ->
            if (call.path == "profiles.list") fixtureRoster(JSONObject()) else json("ok" to true)
        }
        expectWriteProblem("save") { projectSource(missing).settings("/work/book", before, next) }
        assertEquals(1, missing.calls.count { it.path == "profiles.configure" })
    }

    @Test fun cancelledDirectoryReadDoesNotBecomeAnEmptyResult() = runBlocking<Unit> {
        val api = Gateway { throw CancellationException("stopped") }
        try {
            projectSource(api).directory(false)
            fail("Expected cancellation")
        } catch (_: CancellationException) {
            // No error banner or background retry on navigation.
        }
    }
}
