package com.hqbot.android.projects

import org.json.JSONArray
import org.json.JSONObject

internal fun json(vararg fields: Pair<String, Any?>): JSONObject = JSONObject().also { result ->
    for ((name, value) in fields) result.put(name, value ?: JSONObject.NULL)
}

internal fun JSONObject.word(name: String) = (opt(name) as? String)?.trim()?.takeIf(String::isNotEmpty)
internal fun JSONObject.flag(key: String) = opt(key) == true

internal fun JSONObject.whole(key: String): Long? {
    val value = (opt(key) as? Number)?.toDouble() ?: return null
    if (!value.isFinite() || value < 0.0 || value >= 9.0e15 || value % 1.0 != 0.0) return null
    return value.toLong()
}

internal fun JSONObject.count(key: String): Int? = whole(key)?.takeIf { it <= Int.MAX_VALUE }?.toInt()

internal fun JSONObject.time(key: String): Long? {
    val value = when (val field = opt(key)) {
        is Number -> field.toDouble()
        is String -> field.toDoubleOrNull()
        else -> null
    } ?: return null
    if (!value.isFinite() || value <= 0.0 || value > 253_402_300_799_999.0) return null
    return (if (value < 100_000_000_000.0) value * 1000 else value).toLong()
}

internal fun JSONArray?.objects(limit: Int = Int.MAX_VALUE): List<JSONObject> {
    val array = this ?: return emptyList()
    return (0 until minOf(array.length(), limit)).mapNotNull { array.optJSONObject(it) }
}

internal fun JSONArray?.words(): List<String> {
    val array = this ?: return emptyList()
    return (0 until array.length()).mapNotNull { (array.opt(it) as? String)?.trim()?.takeIf(String::isNotEmpty) }
}

internal fun JSONObject.rows(name: String, limit: Int = Int.MAX_VALUE) = optJSONArray(name).objects(limit)

internal fun JSONObject.requiredRows(name: String, failure: String): List<JSONObject> {
    val array = optJSONArray(name) ?: throw ProjectFailure(failure)
    return array.objects()
}

private val whitespace = Regex("\\s+")
private val snippets = Regex("</?(?:mark|b|em|strong)>", RegexOption.IGNORE_CASE)
private fun cleanPreview(raw: String): String = raw.take(1500).replace(snippets, "")
    .replace("\u0001", "").replace("\u0002", "").replace(whitespace, " ").trim().take(400)

internal fun readChat(
    row: JSONObject,
    owner: String,
    searchHit: Boolean = false,
    lane: String = "",
    repo: String = "",
): ProjectChat? {
    val id = row.word(if (searchHit) "session_id" else "id")?.takeIf(::validIdentifier)
        ?.takeUnless { it == "." || it == ".." } ?: return null
    val profile = (row.word("profile") ?: row.word("profile_name") ?: owner).takeIf(::validIdentifier) ?: return null
    val title = row.word("title").orEmpty()
    val source = row.word("source").orEmpty()
    val preview = row.word("preview") ?: row.word("first_message").orEmpty()
    if (!ordinaryChat(id, source, title, preview, row.flag("hidden")) ||
        row.word("_lineage_root_id")?.startsWith("cron_") == true ||
        row.word("resolved_id")?.startsWith("cron_") == true ||
        row.word("session_id")?.startsWith("cron_") == true
    ) return null
    val state = row.word("status")?.lowercase()
    val needs = row.flag("needs_input") || row.optJSONObject("needs_input") != null ||
        state in setOf("needs_input", "needsinput", "waiting")
    val working = row.flag("running") || row.flag("is_active") || state in setOf("working", "starting", "streaming", "resuming")
    val summary = (if (searchHit) row.word("snippet") else null)
        ?: (if (needs) row.word("input_detail") else null)
        ?: (if (working) row.word("step") else null)
        ?: preview
    return ProjectChat(
        id = id, profile = profile, title = cleanPreview(title).ifBlank { "Untitled chat" },
        preview = cleanPreview(summary).takeUnless { it == title }.orEmpty(),
        time = row.time("last_active") ?: row.time("started_at") ?: row.time("session_started"),
        cwd = normalized(row.word("cwd").orEmpty()), projectId = row.word("project_id"),
        branch = row.word("git_branch") ?: lane, repo = row.word("git_repo_root") ?: repo,
        pinned = row.flag("pinned"), unread = row.flag("unread"), working = working,
        needsInput = needs, archived = row.flag("archived"), source = source,
        lineageRoot = row.word("_lineage_root_id") ?: row.word("lineage_root").orEmpty(),
    )
}

internal fun readProject(row: JSONObject, profile: String, active: String?, tree: Boolean): Project? {
    val id = row.word("id")?.takeIf(::validIdentifier) ?: return null
    val folders = row.rows("folders").mapNotNull { folder ->
        val path = folder.word("path")?.let(::normalized) ?: return@mapNotNull null
        ProjectFolder(path, folder.word("label").orEmpty(), folder.flag("is_primary"))
    } + row.optJSONArray("folders").words().map { ProjectFolder(normalized(it)) }
    val chats = mutableListOf<ProjectChat>()
    val hidden = mutableSetOf<String>()
    fun consume(rows: List<JSONObject>, lane: String = "", repo: String = ""): List<ProjectChat> =
        rows.mapNotNull { raw ->
            val chat = readChat(raw, profile, lane = lane, repo = repo)
            if (chat == null) raw.word("id")?.let {
                hidden += (raw.word("profile") ?: raw.word("profile_name") ?: profile) + "\u001f" + it
            }
            chat
        }.also { chats.addAll(it) }
    consume(row.rows("previewSessions"))
    consume(row.rows("shelfSessions"))
    consume(row.rows("sessions"))
    val repos = row.rows("repos").map { repo ->
        val path = normalized(repo.word("path").orEmpty())
        val lanes = repo.rows("groups").mapNotNull { lane ->
            if (lane.flag("isKanban")) return@mapNotNull null
            val name = lane.word("label") ?: lane.word("id").orEmpty()
            val members = consume(lane.rows("sessions"), if (lane.flag("isGit")) name else "", path)
            if (name.isEmpty() || lane.opt("isGit") == false && !lane.flag("isMain")) return@mapNotNull null
            BranchLane(
                name, normalized(lane.word("path").orEmpty()), lane.flag("isMain"),
                lane.count("sessionCount") ?: lane.count("session_count"),
                members.map { it.key }.toSet(), repository = path,
            )
        }
        ProjectRepo(path, repo.word("label") ?: folderName(path).ifBlank { "Repository" }, lanes)
    }
    val root = normalized(row.word("primary_path") ?: row.word("path")
        ?: folders.firstOrNull { it.primary }?.path ?: folders.firstOrNull()?.path
        ?: repos.firstOrNull { it.path.isNotBlank() }?.path.orEmpty())
    val linked = folders.distinctBy { it.path }.map { it.copy(primary = root == it.path) }.toMutableList()
    if (!tree && root.isNotBlank() && linked.none { it.path == root }) linked.add(0, ProjectFolder(root, primary = true))
    val visible = mergeChats(chats.filterNot { it.key in hidden })
    val total = row.count("sessionCount") ?: row.count("session_count")
    return Project(
        id = id, name = row.word("name") ?: row.word("label") ?: row.word("slug") ?: id,
        profile = profile, root = root, folders = linked, repos = repos,
        archived = row.flag("archived"), active = id == active, saved = !tree,
        auto = row.flag("isAuto") || row.flag("is_auto"),
        home = row.flag("isNoProject") || row.flag("is_no_project"),
        count = total?.let { maxOf(visible.size, it - hidden.size) },
        updated = row.time("lastActive") ?: row.time("last_active"),
        hasMore = row.flag("hasMore") || row.flag("has_more"),
        sessionIds = (row.optJSONArray("sessionIds").words() + row.optJSONArray("shelfSessions").words()).toSet(),
        chats = visible, hiddenKeys = hidden, description = row.word("description").orEmpty(), slug = row.word("slug").orEmpty(),
        icon = row.word("icon").orEmpty(), color = row.word("color").orEmpty(),
    )
}

internal fun readListing(reply: JSONObject, profile: String, tree: Boolean): List<Project> {
    val rows = reply.requiredRows("projects", "Hermes couldn’t list projects. Try again.")
    val projects = rows.mapNotNull { readProject(it, profile, reply.word("active_id"), tree) }.distinctBy { it.id }
    if (projects.size != reply.optJSONArray("projects")?.length() || reply.opt("ok") == false ||
        reply.has("error") && !reply.isNull("error")
    ) throw ProjectFailure("Hermes returned an incomplete project list.")
    return projects
}

internal fun readChatPage(reply: JSONObject, project: Project, limit: Int): ChatPage {
    val node = reply.optJSONObject("project") ?: if (reply.has("repos") || reply.has("sessions")) reply else null
    if (node == null || (node.word("id") != null && node.word("id") != project.id))
        throw ProjectFailure("Hermes couldn’t verify this project’s chats. Refresh projects.")
    val payload = JSONObject(node.toString())
    if (payload.word("id") == null) payload.put("id", project.id)
    if (!payload.has("repos") && reply.has("repos")) payload.put("repos", reply.optJSONArray("repos"))
    val parsed = readProject(payload, project.profile, null, true)
        ?: throw ProjectFailure("Hermes couldn’t read the project’s chat list.")
    val extra = if (node !== reply && reply.has("sessions")) readProject(
        json("id" to project.id, "sessions" to reply.optJSONArray("sessions")), project.profile, null, true,
    ) else null
    val hidden = parsed.hiddenKeys + extra?.hiddenKeys.orEmpty() + project.hiddenKeys
    val rows = mergeChats(parsed.chats, extra?.chats.orEmpty()).filterNot { it.key in hidden }
    val cursor = reply.word("nextCursor") ?: reply.word("next_cursor") ?: node.word("nextCursor") ?: node.word("next_cursor")
    val more = reply.flag("hasMore") || reply.flag("has_more") || parsed.hasMore ||
        (cursor != null && !node.has("hasMore") && !node.has("has_more") && !reply.has("hasMore") && !reply.has("has_more"))
    return ChatPage(rows, parsed.repos, cursor, more, limit, hiddenKeys = hidden)
}

internal fun readFolder(path: String, reply: JSONObject): FolderPage {
    val reason = reply.word("error")
    if (reason != null) throw ProjectFailure(when (reason.lowercase()) {
        "not-found", "enoent" -> "This folder isn’t there anymore."
        "permission-denied", "eacces", "eperm" -> "Hermes can’t open this folder. Check its permissions."
        "not-a-directory", "enotdir" -> "This isn’t a folder."
        else -> "This folder couldn’t be opened."
    })
    val folders = reply.requiredRows("entries", "Hermes couldn’t list these folders.").mapNotNull { entry ->
        val name = entry.word("name") ?: return@mapNotNull null
        val child = normalized(entry.word("path") ?: return@mapNotNull null)
        if ((!entry.flag("isDirectory") && !entry.flag("is_directory")) || name == "." || name == ".." ||
            folderName(child) != name || !validFolder(child, false) || parentFolder(child) != normalized(path)
        ) return@mapNotNull null
        ProjectFolder(child, name)
    }.distinctBy { it.path }.sortedWith(compareBy(nameOrder) { it.name })
    return FolderPage(path, folders)
}

internal fun readModels(reply: JSONObject): List<ProjectModel> = reply.requiredRows("providers", "Couldn’t list this Bot’s models.")
    .filterNot { it.opt("authenticated") == false }.flatMap { row ->
        val provider = row.word("slug") ?: return@flatMap emptyList()
        val unavailable = row.optJSONArray("unavailable_models").words().toSet()
        row.optJSONArray("models").words().filterNot { it in unavailable }.map {
            ProjectModel(provider, it, row.word("name") ?: provider)
        }
    }.distinctBy { it.provider to it.id }

internal fun readLink(row: JSONObject): RepositoryLink? {
    val path = normalized(row.word("path") ?: return null)
    if (!validFolder(path, false)) return null
    return RepositoryLink(
        row.word("project"), path, row.word("main") ?: "main",
        row.word("public_repo")?.takeIf { publicRepository(it) == it }, row.flag("mirror"),
    )
}

private fun readChecks(value: JSONObject?, detail: Boolean): Checks? {
    val state = CheckState.parse(value?.word("state")) ?: return null
    val passed = value?.whole("passed") ?: return null
    val failed = value.whole("failed") ?: return null
    val running = value.whole("running") ?: return null
    if (passed + failed + running == 0L) return null
    val runs = if (!detail) emptyList() else value.rows("runs", 30).mapNotNull { run ->
        val name = run.word("name")?.take(120) ?: return@mapNotNull null
        val result = CheckState.parse(run.word("state")) ?: return@mapNotNull null
        CheckRun(name, result, run.word("summary").orEmpty().take(200), run.word("url")?.let(::validCheckLink))
    }
    return Checks(state, passed, failed, running, runs)
}

private fun readSize(value: JSONObject?): ChangeSize? {
    val files = value?.whole("files") ?: return null
    return ChangeSize(files, value.whole("additions") ?: return null, value.whole("deletions") ?: return null)
}

private fun readPullItem(row: JSONObject, detail: Boolean): PullItem {
    val number = row.whole("number")?.takeIf { it > 0 }
    val repo = row.word("repo").orEmpty().take(200)
    val files = if (!detail) emptyList() else row.rows("files", 50).mapNotNull { file ->
        val path = file.word("path")?.takeIf(::validIdentifier) ?: return@mapNotNull null
        val binary = file.flag("binary")
        val patch = (file.opt("patch") as? String)?.takeIf { !binary && it.isNotEmpty() }
        ChangedFile(
            path, file.whole("additions"), file.whole("deletions"), binary, patch?.take(20_000),
            !binary && (file.flag("patch_cut") || (patch?.length ?: 0) > 20_000),
        )
    }
    val comments = if (!detail) emptyList() else row.optJSONArray("comments")?.let { entries ->
        (0 until minOf(entries.length(), 50)).mapNotNull { i ->
            when (val comment = entries.opt(i)) {
                is String -> comment.trim().takeIf(String::isNotEmpty)?.take(2000)
                is JSONObject -> comment.word("body")?.let { body ->
                    listOfNotNull(comment.word("author"), body).joinToString(" · ").take(2000)
                }
                else -> null
            }
        }
    }.orEmpty()
    return PullItem(
        state = PullState.parse(row.word("state")) ?: PullState.Unknown,
        number = number, repo = repo,
        branch = row.word("branch").orEmpty(),
        base = row.word("base").orEmpty(),
        title = row.word("title").orEmpty().take(200),
        url = row.word("url")?.let { validPullLink(it, number, repo) },
        size = readSize(row.optJSONObject("size")), checks = readChecks(row.optJSONObject("checks"), detail),
        files = files, comments = comments,
    )
}

internal fun readReview(row: JSONObject, detail: Boolean): ReviewStatus {
    val summary = readPullItem(row, detail)
    val items = row.rows("items", 12).filter { PullState.parse(it.word("state")) != null }
        .map { readPullItem(it, detail) }.filterNot { it.state == PullState.None }
    val match = items.indexOfFirst { item ->
        if (summary.number != null) item.number == summary.number &&
            (summary.repo.isEmpty() || item.repo.isEmpty() || item.repo.equals(summary.repo, ignoreCase = true))
        else summary.branch.isNotBlank() && item.number == null && item.branch == summary.branch && item.repo == summary.repo
    }
    val index = if (match == -1 && row.word("state") == null && items.isNotEmpty()) 0 else match
    val lead = items.getOrNull(index)?.let { item ->
        item.copy(
            size = item.size ?: summary.size, checks = item.checks ?: summary.checks,
            repo = item.repo.ifEmpty { summary.repo }, branch = item.branch.ifEmpty { summary.branch },
            base = item.base.ifEmpty { summary.base }, title = item.title.ifEmpty { summary.title },
            files = item.files.ifEmpty { summary.files }, comments = item.comments.ifEmpty { summary.comments },
            url = item.url ?: summary.url,
        )
    } ?: summary
    return ReviewStatus(lead, items.filterIndexed { i, _ -> i != index }, row.flag("manual"), row.optJSONArray("items") != null)
}
