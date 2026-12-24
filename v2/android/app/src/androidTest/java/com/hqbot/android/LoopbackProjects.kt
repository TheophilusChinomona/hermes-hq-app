package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject

internal enum class ProjectCase(val coding: Boolean = false) {
    OWNERS, DIRECTORY, DEFAULTS, PINS, LOOK, FOLDERS, REPOSITORY(true), CHECKS(true), MERGE(true), MARK(true)
}

internal enum class ProjectEdit { BOT, MODEL, REASONING, LOCAL_PINS, PIN, UNPIN, LOOK, RESET, FOLDER, REPO, CLOSE, REOPEN }

/**
 * A fictional Sessions document and repository, served by GatewayDeviceTest's own authenticated
 * loopback dispatcher. The two Bots intentionally use the same stored chat ID. Paths, branches,
 * checks and patches are data only. No files, repositories or external clients are opened here.
 */
internal class LoopbackProjects(
    val scenario: ProjectCase,
    private val maple: JSONObject,
    private val room: JSONObject,
) {
    private val sessions = "hermes-hq-sync.sessions"
    private val reviews = "/api/plugins/hermes-hq-push/sessions/"
    private val atlas = "/studio/atlas"
    private val annex = "$atlas/annex"
    private val differentFolders = scenario == ProjectCase.OWNERS || scenario == ProjectCase.DIRECTORY
    private val orchard = "/nursery/atlas"
    private val proof = "$atlas/Proof drawer"
    private val owners = listOf("default", "ivy")
    private val timestamps = mapOf("default" to 1_800_000_000L, "ivy" to 1_800_000_100L)
    private var revision = 7
    private var stamp = 1_800_000_000_000L
    private var data = obj(
        "projectOrder" to JSONArray(listOf(atlas, annex)),
        "projectBots" to obj(atlas to "default", annex to "default"),
        "projectNewChat" to obj(atlas to obj("futureOption" to "preserve"),
            annex to obj("provider" to "loft", "model" to "paper-light", "reasoning" to "low")),
        "projectLooks" to obj(atlas to obj("emoji" to "🌱", "color" to "8", "border" to "soft"),
            annex to obj("symbol" to "book.fill", "color" to 9)),
        "projectPinsLocal" to obj(atlas to false),
        "projectPins" to obj(atlas to JSONArray(), annex to JSONArray().put("default\u001fold")),
        "codingProjects" to obj(atlas to scenario.coding),
        "projectBranchRows" to obj(atlas to true),
        "projectAutoDone" to obj(atlas to "never+merged"),
        "projectSorts" to obj(atlas to if (scenario == ProjectCase.MERGE) "newest" else "needs-me-first"),
        "recentPreview" to true,
    )
    private var linkedFolder = false
    private var renamed = false
    private var publicRepo = if (scenario == ProjectCase.REPOSITORY) null else "example/paper-atlas"
    private var manual = false
    private var merged = false
    private var conflict = false
    private var pending: ProjectEdit? = null
    private var rechecked = false
    private val accepted = mutableListOf<ProjectEdit>()
    private val reads = mutableMapOf<String, Int>()
    private var opening: String? = null
    @Volatile private var failure: String? = null

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun verify() {
        checkRequests()
        check(pending == null && opening == null) { "Outstanding project action: $pending, $opening" }
    }

    @Synchronized fun count(name: String) = reads[name] ?: 0

    private fun read(name: String) {
        reads[name] = count(name) + 1
        val preflight = when (pending) {
            null -> return
            ProjectEdit.FOLDER -> "projects.list"
            ProjectEdit.REPO -> "repositories"
            else -> "settings"
        }
        if (name == preflight) rechecked = true
    }

    // Arm a single write only when the corresponding visible control is about to be activated.
    @Synchronized fun expect(edit: ProjectEdit) {
        verify()
        pending = edit
        rechecked = false
    }

    @Synchronized fun openChat(profile: String) {
        verify()
        require(profile in owners)
        opening = profile
    }

    private fun applied(edit: ProjectEdit) {
        require(edit == pending)
        if (edit != ProjectEdit.CLOSE && edit != ProjectEdit.REOPEN) require(rechecked)
        accepted += edit
        pending = null
    }

    @Synchronized fun changeReasoningElsewhere() {
        verify()
        require(scenario == ProjectCase.DEFAULTS && accepted.last() == ProjectEdit.MODEL)
        data.getJSONObject("projectNewChat").getJSONObject(atlas).put("reasoning", "medium")
        revision++
        stamp++
    }

    @Synchronized fun renameElsewhere() {
        verify()
        require(scenario == ProjectCase.FOLDERS && linkedFolder)
        renamed = true
    }

    @Synchronized fun relinkElsewhere() {
        verify()
        require(scenario == ProjectCase.REPOSITORY && publicRepo == "example/paper-atlas")
        publicRepo = "example/print-edition"
    }

    @Synchronized fun mergeElsewhere() {
        verify()
        require(scenario == ProjectCase.MERGE && count("resume ivy") == 1)
        merged = true
    }

    // Android JSONObject equality is by identity. Reject extra keys, dropped fields, type
    // changes and reordered arrays without logging the request or a raw response.
    private fun exact(value: Any?, expected: Any) {
        when (expected) {
            is JSONObject -> {
                require(value is JSONObject && value.length() == expected.length())
                for (key in expected.keys()) exact(value.get(key), expected.get(key))
            }
            is JSONArray -> {
                require(value is JSONArray && value.length() == expected.length())
                for (i in 0 until expected.length()) exact(value.get(i), expected.get(i))
            }
            else -> require(value == expected)
        }
    }

    private fun reject(error: Exception) {
        val lines = error.stackTrace.filter { it.fileName == "LoopbackProjects.kt" }.map { it.lineNumber }
        failure = failure ?: "Rejected $scenario project request at $lines, pending $pending"
    }

    private fun profiles(input: JSONObject): JSONObject {
        if (input.opt("include_sessions") == false) read("settings")
        val envelope = obj("v" to 1, "at" to stamp, "by" to "Tablet", "data" to data.copyObject())
        val primary = maple.copyObject().put("ui_meta", obj(sessions to envelope))
            .put("ui_meta_revisions", obj(sessions to revision))
        return obj("profiles" to JSONArray().put(primary).put(obj("name" to "ivy", "display_name" to "Ivy")))
    }

    private fun configure(input: JSONObject): JSONObject {
        val edit = checkNotNull(pending)
        require(rechecked)
        val next = data.copyObject()
        fun group(key: String) = next.getJSONObject(key)
        when (edit) {
            ProjectEdit.BOT -> group("projectBots").put(atlas, "ivy")
            ProjectEdit.MODEL -> group("projectNewChat").getJSONObject(atlas)
                .put("model", "paper-draft").put("provider", "loom")
            ProjectEdit.REASONING -> group("projectNewChat").getJSONObject(atlas).put("reasoning", "high")
            ProjectEdit.LOCAL_PINS -> group("projectPinsLocal").put(atlas, true)
            ProjectEdit.PIN -> group("projectPins").put(atlas, JSONArray().put("ivy\u001fside"))
            ProjectEdit.UNPIN -> group("projectPins").put(atlas, JSONArray())
            ProjectEdit.LOOK, ProjectEdit.RESET -> {
                val look = group("projectLooks").getJSONObject(atlas)
                look.remove("emoji")
                look.remove("symbol")
                look.remove("color")
                if (edit == ProjectEdit.LOOK) look.put("symbol", "star.square.fill").put("color", 6)
            }
            else -> error("Unexpected Sessions write")
        }
        val at = input.getJSONObject("ui_meta").getJSONObject(sessions).getLong("at")
        require(at > stamp)
        exact(input, obj("name" to "default",
            "ui_meta" to obj(sessions to obj("v" to 1, "at" to at, "by" to "Android", "data" to next)),
            "ui_meta_expected_revisions" to obj(sessions to revision)))
        if (edit == ProjectEdit.LOOK && !conflict) {
            // A newer client updated an unknown field between the fresh read and compare-and-swap.
            conflict = true
            rechecked = false
            data.getJSONObject("projectLooks").getJSONObject(atlas).put("border", "stitch")
            data.put("recentPreview", false)
            revision++
            stamp++
            return obj("applied" to obj("ui_meta" to false, "ui_meta_conflicts" to JSONArray().put(sessions)))
        }
        applied(edit)
        stamp = at
        revision++
        data = next
        return obj("ok" to true, "applied" to obj("ui_meta" to true))
    }

    private fun chat(profile: String): JSONObject {
        val first = profile == "default"
        val folder = if (differentFolders && !first) orchard else atlas
        return obj("id" to "side", "profile" to profile, "title" to if (first) "Cover notes" else "Index cards",
            "project_id" to "folio", "cwd" to folder, "git_repo_root" to folder,
            "git_branch" to if (first) "fix/cover" else "index/tabs", "pinned" to false, "unread" to false,
            "last_active" to timestamps.getValue(profile), "last_read_at" to timestamps.getValue(profile))
    }

    private fun project(): JSONObject {
        val folders = JSONArray().put(obj("path" to atlas, "is_primary" to true))
        if (linkedFolder) folders.put(obj("path" to proof, "label" to "Ink trays", "is_primary" to false))
        return obj("id" to "folio", "name" to if (renamed) "Revised atlas" else "Paper atlas",
            "primary_path" to "$atlas/", "folders" to folders, "icon" to "📒", "color" to "Red")
    }

    private fun listing(tree: Boolean): JSONObject {
        val first = project()
        val second = obj("id" to "annex", "name" to "Press annex", "primary_path" to annex)
        if (tree) {
            first.put("sessionCount", 3).put("previewSessions", JSONArray().put(chat("default"))
                .put(obj("id" to "proof-job", "profile" to "default", "title" to "Hidden proof", "source" to "job")))
            second.put("sessionCount", 0)
        }
        return obj("projects" to JSONArray().put(first).put(second))
    }

    private fun projectChats(params: JSONObject): JSONObject {
        val id = params.getString("project_id")
        require(id == "folio" || id == "annex")
        exact(params, obj("project_id" to id, "session_limit" to 50))
        read("chats $id")
        if (id == "annex") return obj("id" to id, "sessions" to JSONArray())
        val lanes = owners.map { profile ->
            val row = chat(profile)
            obj("label" to row.getString("git_branch"), "isGit" to true, "sessionCount" to 1,
                "path" to "$atlas/worktrees/$profile", "sessions" to JSONArray().put(row))
        }
        return obj("project" to obj("id" to id, "repos" to JSONArray().put(
            obj("path" to atlas, "label" to "Atlas", "groups" to JSONArray(lanes)))))
    }

    private fun history(profile: String) = JSONArray().put(obj("row_id" to 21, "role" to "user",
        "content" to if (profile == "ivy") "The tabs are numbered." else "The cover uses blue ink."))

    private fun resume(input: JSONObject): JSONObject {
        val profile = input.text("profile").ifBlank { "default" }
        require(profile == opening && input.text("session_id") == "side")
        opening = null
        read("resume $profile")
        return obj("session_id" to "folio-$profile", "stored_session_id" to "side", "profile" to profile,
            "execution_generation" to 2, "revision" to 5, "subscription_id" to "paper-$profile",
            "messages" to history(profile))
    }

    // The socket itself, not a project_id or a chat id, determines the owner.
    // Both ids occur on both Bots. Incorrect routing still gets a valid result for
    // the wrong folder, so the test must verify the folder and its conversations.
    private fun scopedRead(profile: String, method: String, input: JSONObject): JSONObject {
        require(profile in owners)
        val root = if (profile == "ivy") orchard else atlas
        val title = if (profile == "ivy") "Orchard atlas" else "Paper atlas"
        read(method)
        read("$method $profile")
        return when (method) {
            "projects.tree", "projects.list" -> {
                val tree = method == "projects.tree"
                exact(input, if (tree) obj("preview_limit" to 3) else obj())
                val project = obj("id" to "folio", "name" to title, "primary_path" to root)
                if (tree) project.put("sessionCount", 1).put("previewSessions", JSONArray().put(chat(profile)))
                obj("projects" to JSONArray().put(project))
            }
            "projects.project_sessions" -> {
                exact(input, obj("project_id" to "folio", "session_limit" to 50))
                read("chats folio")
                obj("id" to "folio", "sessions" to JSONArray().put(chat(profile)))
            }
            else -> error("Unexpected scoped project change")
        }
    }

    @Synchronized fun rpc(method: String, input: JSONObject, projectOwner: String?): JSONObject? {
        return try {
            when {
                method == "profiles.list" -> profiles(input)
                method == "session.resume" && input.text("session_id") == "side" -> resume(input)
                method == "session.transcript" && input.text("session_id").startsWith("folio-") -> {
                    val profile = input.text("session_id").removePrefix("folio-")
                    require(profile in owners)
                    obj("session_id" to "folio-$profile", "profile" to profile,
                        "execution_generation" to 2, "rows" to history(profile))
                }
                method in setOf("session.create", "session.workspace.move", "session.mutate", "prompt.submit",
                    "slash.exec", "config.set", "approval.respond") -> error("Unexpected chat action")
                method == "profiles.configure" || method.startsWith("projects.") -> {
                    val params = input.copyObject()
                    if (differentFolders) {
                        val owner = requireNotNull(projectOwner)
                        if (params.has("profile")) require(params.remove("profile") == owner)
                        return scopedRead(owner, method, params)
                    }
                    if (params.has("profile")) require(params.remove("profile") == "default")
                    when (method) {
                        "profiles.configure" -> configure(params)
                        "projects.list", "projects.tree" -> {
                            val tree = method == "projects.tree"
                            exact(params, if (tree) obj("preview_limit" to 3) else obj())
                            read(method)
                            listing(tree)
                        }
                        "projects.project_sessions" -> projectChats(params)
                        "projects.add_folder" -> {
                            exact(params, obj("id" to "folio", "path" to proof, "label" to "Ink trays"))
                            require(!linkedFolder && !renamed)
                            applied(ProjectEdit.FOLDER)
                            linkedFolder = true
                            obj("ok" to true, "project" to project())
                        }
                        else -> error("Unexpected project operation")
                    }
                }
                else -> null
            }
        } catch (e: Exception) {
            reject(e)
            obj("ok" to false)
        }
    }

    private fun repository(name: String) = obj("project" to atlas, "path" to atlas,
        "main" to "main", "mirror" to true, "public_repo" to name)

    private fun review(profile: String, detail: Boolean): JSONObject {
        val cover = profile == "default"
        val state = if (!cover && merged) "merged" else "open"
        val checks = obj("state" to if (cover) "failed" else "passed", "passed" to if (cover) 1 else 2,
            "failed" to if (cover) 1 else 0, "running" to 0)
        val item = obj("state" to state, "number" to if (cover) 41 else 42, "repo" to "example/paper-atlas",
            "branch" to if (cover) "fix/cover" else "index/tabs", "base" to "main",
            "title" to if (cover) "Darken the cover" else "Number the tabs",
            "size" to obj("files" to 1, "additions" to 1, "deletions" to 1))
        if (state == "open") item.put("checks", checks)
        if (detail && cover) {
            checks.put("runs", JSONArray()
                .put(obj("state" to "failed", "name" to "Ink contrast", "summary" to "Caption is too faint."))
                .put(obj("state" to "passed", "name" to "Layout")))
            item.put("files", JSONArray().put(obj("path" to "print/cover.txt", "additions" to 1, "deletions" to 1,
                "patch" to "@@ -7 +12 @@\n-Pale caption\n+Deep blue caption")))
            item.put("comments", JSONArray().put(obj("author" to "Maple", "body" to "Try darker ink.")))
        }
        return obj("id" to "side", "profile" to profile, "state" to state, "number" to item.getInt("number"),
            "manual" to (cover && manual), "items" to JSONArray().put(item))
    }

    private fun reviewStatus(profile: String, body: JSONObject): JSONObject {
        require(scenario.coding && profile in owners)
        val detail = body.opt("detail") == true
        val expected = obj("sessions" to JSONArray().put(obj("profile" to profile, "id" to "side")))
        if (detail) expected.put("fresh", true).put("detail", true)
        exact(body, expected)
        val key = if (detail) "detail $profile" else "summary $profile"
        read(key)
        // A stale detail for the same ID on the wrong Bot must yield a retry, never an action.
        val stale = scenario == ProjectCase.MARK && key == "detail default" && count(key) == 1
        return obj("sessions" to JSONArray().put(review(if (stale) "ivy" else profile, detail)))
    }

    private fun search(profile: String, term: String?): JSONObject {
        require(profile in owners && scenario == ProjectCase.PINS && term == "foil & ink")
        read("search $profile")
        val hits = JSONArray()
        if (profile == "ivy") {
            hits.put(obj("session_id" to "side", "profile" to "ivy", "snippet" to "Use <mark>foil</mark> & ink."))
        } else {
            // Unknown folder, sibling folder, disallowed source and a different owner in one result set.
            hits.put(obj("session_id" to "old", "title" to "Annex receipt"))
                .put(obj("session_id" to "proof", "cwd" to "$annex/desk", "title" to "Annex proof"))
                .put(obj("session_id" to "proof-job", "title" to "Hidden proof", "project_id" to "folio"))
                .put(obj("session_id" to "wrong", "profile" to "ivy", "title" to "Wrong owner", "cwd" to atlas))
        }
        return obj("results" to hits)
    }

    private fun folder(path: String?): JSONObject {
        require(scenario == ProjectCase.FOLDERS && (path == atlas || path == proof))
        read("folder $path")
        val entries = JSONArray()
        if (path == atlas) entries.put(obj("name" to "Proof drawer", "path" to proof, "isDirectory" to true))
            .put(obj("name" to "Notes", "path" to "$atlas/Notes", "isDirectory" to false))
            .put(obj("name" to "Other", "path" to "/studio/Other", "isDirectory" to true))
        return obj("entries" to entries)
    }

    @Synchronized fun http(request: RecordedRequest, route: String): MockResponse? {
        val verb = request.method
        val url = checkNotNull(request.requestUrl)
        val profile = url.queryParameter("profile").orEmpty()
        val projectList = route == "/api/profiles/sessions" && url.queryParameter("limit") == "200" &&
            url.queryParameter("archived") in setOf("exclude", "only") && profile != "all"
        val browse = scenario == ProjectCase.FOLDERS && count("chats folio") > 0 &&
            route in setOf("/api/profiles", "/api/fs/default-cwd", "/api/fs/list")
        val catalog = scenario == ProjectCase.DEFAULTS && accepted.lastOrNull() == ProjectEdit.BOT &&
            route == "/api/model/options" && url.queryParameter("explicit_only") == "1"
        val scopedSearch = scenario == ProjectCase.PINS && route in setOf("/api/sessions/search", "/api/sessions/old")
        val sessionRead = route == "/api/profiles/sessions/sidebar" || route == "/api/sessions/side"
        val mutation = route.startsWith("/api/files/mkdir") ||
            (route.startsWith("/api/sessions/") && (verb != "GET" || route.endsWith("/mutation-snapshot")))
        if (!projectList && !browse && !catalog && !scopedSearch && !sessionRead && !mutation &&
            !route.startsWith(reviews + "pr-")) return null
        return try {
            fun body() = JSONObject(request.body.clone().readUtf8())
            if (verb == "GET") require(request.bodySize == 0L)
            val result = when {
                route == "/api/profiles/sessions/sidebar" && verb == "GET" ->
                    obj("recents" to obj("sessions" to JSONArray().put(room).put(chat("default")).put(chat("ivy"))))
                projectList && verb == "GET" -> {
                    val archived = url.queryParameter("archived") == "only"
                    require((profile == "default" || differentFolders && profile == "ivy") && url.queryParameter("offset") == "0" &&
                        url.queryParameter("order") == "recent" && url.queryParameter("min_messages") == (if (archived) "0" else "1"))
                    read(if (archived) "archived" else "recent")
                    obj("sessions" to when {
                        archived -> JSONArray()
                        differentFolders -> JSONArray().put(chat(profile))
                        else -> JSONArray().put(room)
                    })
                }
                route == "/api/sessions/search" && verb == "GET" -> {
                    require(url.querySize == 2)
                    search(profile, url.queryParameter("q"))
                }
                route == "/api/sessions/old" && verb == "GET" -> {
                    require(profile == "default" && scenario == ProjectCase.PINS)
                    read("resolve old")
                    obj("id" to "old", "profile" to profile, "title" to "Annex receipt", "cwd" to annex)
                }
                route == "/api/sessions/side" && verb == "GET" -> chat(profile)
                catalog && verb == "GET" -> {
                    require(profile == "ivy" && url.querySize == 2 && scenario == ProjectCase.DEFAULTS)
                    read("models")
                    obj("providers" to JSONArray()
                        .put(obj("slug" to "loom", "name" to "Loom", "authenticated" to true,
                            "models" to JSONArray(listOf("paper-draft", "hidden-proof")),
                            "unavailable_models" to JSONArray().put("hidden-proof")))
                        .put(obj("slug" to "barn", "authenticated" to false, "models" to JSONArray().put("hidden-press"))))
                }
                browse && verb == "GET" -> {
                    require(profile == "default")
                    when (route) {
                        "/api/profiles" -> obj("profiles" to JSONArray().put(
                            obj("name" to "default", "is_default" to true, "path" to "/studio/.hermes")))
                        "/api/fs/default-cwd" -> obj("cwd" to "/studio")
                        else -> folder(url.queryParameter("path"))
                    }
                }
                route.startsWith(reviews) -> {
                    require(url.querySize == 1 && profile in owners)
                    when (verb to route.removePrefix(reviews)) {
                        "GET" to "pr-repos" -> {
                            require(profile == "default" && scenario.coding)
                            read("repositories")
                            val repos = JSONArray().put(obj("project" to annex, "path" to annex,
                                "main" to "trunk", "public_repo" to "example/annex"))
                            publicRepo?.let { repos.put(repository(it)) }
                            obj("repos" to repos)
                        }
                        "PUT" to "pr-repos" -> {
                            require(profile == "default" && publicRepo == null)
                            exact(body(), obj("project" to atlas, "path" to atlas, "public_repo" to "example/paper-atlas"))
                            applied(ProjectEdit.REPO)
                            publicRepo = "example/paper-atlas"
                            obj("repo" to repository("example/paper-atlas"))
                        }
                        "POST" to "pr-status" -> reviewStatus(profile, body())
                        "PUT" to "pr-mark" -> {
                            require(profile == "default" && scenario == ProjectCase.MARK)
                            exact(body(), obj("id" to "side", "profile" to "default", "closed" to !manual))
                            applied(if (manual) ProjectEdit.REOPEN else ProjectEdit.CLOSE)
                            manual = !manual
                            obj("ok" to true, "closed" to manual)
                        }
                        else -> error("Unexpected review verb")
                    }
                }
                else -> error("Unexpected session or filesystem change")
            }
            MockResponse().setHeader("Content-Type", "application/json").setBody(result.toString())
        } catch (e: Exception) {
            reject(e)
            MockResponse().setResponseCode(400)
        }
    }

    @Synchronized fun finish() {
        verify()
        for (key in listOf("projects.list", "projects.tree", "settings", "recent", "archived", "chats folio"))
            check(count(key) > 0) { "Missing $key read in $scenario" }
        if (scenario.coding) {
            for (key in listOf("repositories", "summary default", "summary ivy"))
                check(count(key) > 0) { "Missing $key read in $scenario" }
        }
        val expected = when (scenario) {
            ProjectCase.OWNERS, ProjectCase.DIRECTORY -> {
                for (owner in owners) {
                    check(count("projects.tree $owner") > 0 && count("projects.list $owner") > 0)
                    check(count("projects.project_sessions $owner") > 0)
                }
                emptyList()
            }
            ProjectCase.DEFAULTS -> {
                check(count("models") > 0 && count("chats annex") > 0)
                listOf(ProjectEdit.BOT, ProjectEdit.MODEL, ProjectEdit.REASONING)
            }
            ProjectCase.PINS -> {
                check(count("search default") > 0 && count("search ivy") > 0 && count("resolve old") > 0)
                listOf(ProjectEdit.LOCAL_PINS, ProjectEdit.PIN, ProjectEdit.UNPIN)
            }
            ProjectCase.LOOK -> {
                check(conflict && data.getJSONObject("projectLooks").getJSONObject(atlas).getString("border") == "stitch")
                listOf(ProjectEdit.LOOK, ProjectEdit.RESET)
            }
            ProjectCase.FOLDERS -> {
                check(renamed && count("folder $atlas") > 0 && count("folder $proof") > 0)
                listOf(ProjectEdit.FOLDER)
            }
            ProjectCase.REPOSITORY -> {
                check(publicRepo == "example/print-edition")
                listOf(ProjectEdit.REPO)
            }
            ProjectCase.CHECKS -> {
                check(count("detail default") > 0 && count("resume default") == 1)
                emptyList()
            }
            ProjectCase.MERGE -> {
                check(merged && count("detail ivy") > 0 && count("summary ivy") >= 2)
                emptyList()
            }
            ProjectCase.MARK -> {
                check(count("detail default") >= 4 && !manual)
                listOf(ProjectEdit.CLOSE, ProjectEdit.REOPEN)
            }
        }
        check(accepted == expected) { "Incorrect project edits in $scenario: $accepted" }
    }
}
