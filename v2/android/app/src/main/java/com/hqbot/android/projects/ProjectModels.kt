package com.hqbot.android.projects

import java.text.Normalizer
import java.util.Locale

/** IDs are gateway IDs. The working folder is a separate identity used by Sessions preferences. */
data class ProjectSummary(
    val id: String,
    val name: String,
    val profile: String,
    val folder: String = "",
    val description: String = "",
    val archived: Boolean = false,
    val active: Boolean = false,
    /** Optional session.create defaults. Apply only non-null fields to a new chat. */
    val provider: String? = null,
    val model: String? = null,
    val reasoningEffort: String? = null,
    val keepChats: Boolean = false,
    val notifications: String = "all",
    val saved: Boolean = true,
) {
    /** Accept native alert kinds and the corresponding desktop notification categories. */
    fun allowsNotification(kind: String): Boolean = when (kind) {
        "approval", "approval.request", "input", "approvals", "questions" -> true
        "message.complete", "turnDone", "backgroundDone", "replies", "work", "plugins" ->
            notifications != "mute" && notifications != "needsMe"
        else -> notifications != "mute"
    }
}

internal data class ProjectFolder(val path: String, val label: String = "", val primary: Boolean = false) {
    val name get() = label.ifBlank { folderName(path).ifEmpty { "/" } }
}

internal data class BranchLane(
    val name: String,
    val path: String = "",
    val main: Boolean = false,
    val count: Int? = null,
    val sessions: Set<String> = emptySet(),
    val repository: String = "",
) {
    val identity get() = Triple(repository, name, path)

    fun includes(chat: ProjectChat): Boolean {
        if (chat.key in sessions) return true
        if (repository.isNotBlank() && chat.repo.isNotBlank() && normalized(chat.repo) != repository) return false
        if (chat.branch.isBlank()) return path.isNotEmpty() && chat.cwd == path
        if (chat.branch != name) return false
        return repository.isBlank() || chat.repo.isNotBlank() || containsPath(repository, chat.cwd) ||
            (path.isNotEmpty() && containsPath(path, chat.cwd))
    }
}

internal data class ProjectRepo(val path: String, val name: String, val lanes: List<BranchLane> = emptyList())

/** Cursor pages may each contain a different selection of a repository's worktrees. */
internal fun mergedRepos(earlier: List<ProjectRepo>, later: List<ProjectRepo>): List<ProjectRepo> {
    if (earlier.isEmpty()) return later
    if (later.isEmpty()) return earlier
    return (earlier + later).groupBy { it.path.ifBlank { it.name } }.values.map { group ->
        val lanes = group.flatMap { it.lanes }.groupBy { it.identity }.values.map { versions ->
            val keys = versions.flatMap { it.sessions }.toSet()
            val count = versions.mapNotNull { it.count }.maxOrNull()?.let { maxOf(keys.size, it) }
            versions.last().copy(sessions = keys, main = versions.any { it.main }, count = count)
        }
        group.last().copy(lanes = lanes)
    }
}

/** Stable local selection. The unqualified default owner keeps existing saved selections.
 * This representation must never be used as a gateway identifier. */
internal fun projectSelection(profile: String, id: String) =
    if (profile == "default") id else "$profile\u001f$id"

internal data class Project(
    val id: String,
    val name: String,
    val profile: String,
    val root: String = "",
    val description: String = "",
    val slug: String = "",
    val folders: List<ProjectFolder> = emptyList(),
    val repos: List<ProjectRepo> = emptyList(),
    val archived: Boolean = false,
    val active: Boolean = false,
    val auto: Boolean = false,
    val saved: Boolean = true,
    val home: Boolean = false,
    val count: Int? = null,
    val updated: Long? = null,
    val hasMore: Boolean = false,
    val sessionIds: Set<String> = emptySet(),
    val chats: List<ProjectChat> = emptyList(),
    val icon: String = "",
    val color: String = "",
    val hiddenKeys: Set<String> = emptySet(),
) {
    val selection get() = projectSelection(profile, id)
    val key get() = if (home) "home" else normalized(root).ifEmpty { "id:$profile/$id" }
    val paths: List<String> get() = buildList {
        add(root)
        folders.forEach { add(it.path) }
        repos.forEach { repo ->
            add(repo.path)
            repo.lanes.forEach { add(it.path) }
        }
    }.map(::normalized).filter(String::isNotBlank).distinct()

    fun summary(options: ProjectOptions = ProjectOptions()) = ProjectSummary(
        id, name, profile, root, description, archived || options.archived, active,
        options.provider, options.model, options.reasoning, options.keep, options.notify, saved,
    )
    fun matches(query: String) = matchesWords(query, name, slug, id, description, profile, paths.joinToString(" "))
    fun chatCount(): Int? {
        val known = chats.count { !it.archived }
        return when {
            hasMore && count == 0 && known == 0 -> null
            count != null -> maxOf(count, known)
            known > 0 -> known
            else -> null
        }
    }
}

internal enum class ChatState(val label: String) {
    Needs("Needs you"), New("New"), Working("Working"), Quiet("Earlier")
}

internal data class ProjectChat(
    val id: String,
    val profile: String,
    val title: String,
    val preview: String = "",
    val time: Long? = null,
    val cwd: String = "",
    val projectId: String? = null,
    val branch: String = "",
    val repo: String = "",
    val pinned: Boolean = false,
    val unread: Boolean = false,
    val working: Boolean = false,
    val needsInput: Boolean = false,
    val archived: Boolean = false,
    val source: String = "",
    val lineageRoot: String = "",
) {
    val key get() = "$profile\u001f$id"
    val state get() = when {
        needsInput -> ChatState.Needs
        unread -> ChatState.New
        working -> ChatState.Working
        else -> ChatState.Quiet
    }

    fun matches(query: String) = matchesWords(query, title, preview, id, profile, cwd, branch, repo, source, lineageRoot)

    // Later entries can contain just a shelf ID and a branch. Keep all the useful fields from the preview.
    fun enrichedBy(other: ProjectChat): ProjectChat {
        require(other.key == key)
        return other.copy(
            title = other.title.takeUnless { it.isBlank() || it == "Untitled chat" } ?: title,
            preview = other.preview.ifBlank { preview },
            cwd = other.cwd.ifBlank { cwd },
            projectId = other.projectId ?: projectId,
            branch = other.branch.ifBlank { branch },
            repo = other.repo.ifBlank { repo },
            source = other.source.ifBlank { source },
            lineageRoot = other.lineageRoot.ifBlank { lineageRoot },
            time = listOfNotNull(time, other.time).maxOrNull(),
            pinned = pinned || other.pinned,
            unread = unread || other.unread,
            working = working || other.working,
            needsInput = needsInput || other.needsInput,
            archived = archived || other.archived,
        )
    }
}

internal fun mergeChats(vararg lists: List<ProjectChat>): List<ProjectChat> {
    val rows = linkedMapOf<String, ProjectChat>()
    lists.forEach { list ->
        list.forEach { chat -> rows[chat.key] = rows[chat.key]?.enrichedBy(chat) ?: chat }
    }
    return rows.values.sortedByDescending { it.time }
}

private val backgroundSources = setOf("cron", "oneshot", "tool", "subagent", "kanban", "automation", "scheduled", "job")
private val tileOpenings = listOf(
    "Make me a live tile for my Hermes HQ Dashboard",
    "Change my Hermes HQ Dashboard tile",
    "I rolled my Hermes HQ tile",
)

internal fun ordinaryChat(id: String, source: String, title: String, preview: String, hidden: Boolean): Boolean =
    !hidden && id.isNotBlank() && !id.startsWith("cron_") && source.trim().lowercase() !in backgroundSources &&
        title.trim() != "Bot Chat" && !title.trim().startsWith("Group: ") &&
        tileOpenings.none { preview.trimStart().startsWith(it) }

internal fun normalized(value: String): String {
    val path = value.trim()
    return path.trimEnd('/').ifEmpty { if (path.startsWith('/')) "/" else "" }
}

internal fun folderName(path: String) = normalized(path).substringAfterLast('/')
internal fun parentFolder(path: String): String? {
    val folder = normalized(path)
    if (!folder.startsWith('/') || folder == "/") return null
    return folder.substringBeforeLast('/').ifEmpty { "/" }
}

internal fun validIdentifier(value: String): Boolean =
    value.length in 1..512 && value.isNotBlank() && value.none { it.isISOControl() }

internal fun validFolder(raw: String, homeAllowed: Boolean = true): Boolean {
    val path = normalized(raw)
    return validIdentifier(path) && path != "/" &&
        (path.startsWith('/') || (homeAllowed && path.startsWith("~/"))) &&
        path.split('/').none { it == "." || it == ".." }
}

internal fun folderStarts(typed: String, home: String?, defaultFolder: String?): List<String> {
    val clean = normalized(typed)
    val user = home?.let(::normalized)?.takeIf { it.startsWith('/') && it != "/" }
    val expanded = if (user != null && (clean == "~" || clean.startsWith("~/"))) user + clean.drop(1) else clean
    return listOfNotNull(expanded, user?.let { "$it/Projects" }, user, defaultFolder, "/")
        .map(::normalized).filter { it.startsWith('/') }.distinct()
}

internal fun suggestedFolder(name: String, attempt: Int = 1): String {
    val slug = name.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-")
        .trimStart('-').take(64).trimEnd('-').ifEmpty { "project" }
    return "~/Projects/" + slug + if (attempt > 1) "-$attempt" else ""
}

internal fun isProfileHome(path: String): Boolean {
    val parts = normalized(path).split('/')
    val marker = parts.lastIndexOf(".hermes")
    return marker >= 0 && (marker == parts.lastIndex ||
        (parts.lastIndex == marker + 2 && parts[marker + 1] == "profiles"))
}

internal fun containsPath(parent: String, child: String): Boolean {
    val root = normalized(parent)
    return root.isNotEmpty() && (child == root || child.startsWith(if (root == "/") root else "$root/"))
}

// Numeric ordering keeps site2 before site10 in both the folder browser and the directory.
internal val nameOrder = Comparator<String> { left, right ->
    var a = 0
    var b = 0
    while (a < left.length && b < right.length) {
        if (left[a] in '0'..'9' && right[b] in '0'..'9') {
            val aStart = a
            val bStart = b
            while (a < left.length && left[a] in '0'..'9') a++
            while (b < right.length && right[b] in '0'..'9') b++
            val x = left.substring(aStart, a).trimStart('0')
            val y = right.substring(bStart, b).trimStart('0')
            if (x.length != y.length) return@Comparator x.length.compareTo(y.length)
            if (x != y) return@Comparator x.compareTo(y)
        } else {
            val cmp = left[a].lowercaseChar().compareTo(right[b].lowercaseChar())
            if (cmp != 0) return@Comparator cmp
            a++
            b++
        }
    }
    (left.length - a).compareTo(right.length - b)
}

private val marks = Regex("\\p{M}+")
private val spaces = Regex("\\s+")

private fun nameKey(text: String): String = Normalizer.normalize(text.trim(), Normalizer.Form.NFKD)
    .replace(marks, "").replace(spaces, " ").lowercase(Locale.ROOT)

/** Same-name projects get only enough of their real, case-sensitive folder to distinguish them. */
internal fun projectSuffixes(projects: List<Project>): Map<String, String> = buildMap {
    for (sameName in projects.groupBy { nameKey(it.name) }.values) {
        if (sameName.size < 2) continue
        val roots = sameName.groupingBy { it.root }.eachCount()
        val tails = sameName.associate { p ->
            val parts = p.root.split('/').filter(String::isNotEmpty)
            p.selection to parts.indices.reversed().map { parts.drop(it).joinToString("/") }
        }
        val counts = tails.values.flatten().groupingBy { it }.eachCount()
        for (project in sameName) {
            val suffix = tails.getValue(project.selection).firstOrNull { counts[it] == 1 } ?: project.root
            put(project.selection, if (suffix.isBlank() || roots.getValue(project.root) > 1)
                "@${project.profile} · ${project.id}" else suffix)
        }
    }
}

internal fun matchesWords(query: String, vararg words: String): Boolean {
    val clean = query.trim()
    if (clean.isEmpty()) return true
    val tokens = clean.split(spaces)
    if (tokens.all { token -> words.any { it.contains(token, ignoreCase = true) } }) return true
    if (clean.all { it.code < 128 } && words.all { word -> word.all { it.code < 128 } }) return false
    val folded = words.map(::nameKey)
    return nameKey(clean).split(spaces).all { token -> folded.any { it.contains(token) } }
}

internal fun resolveDefaultBot(stored: String?, own: List<String>, bots: List<String>): String? = when {
    stored == "ask" -> null
    stored != null && stored in bots -> stored
    else -> own.distinct().singleOrNull()
}

internal data class ProjectDirectory(
    val projects: List<Project>,
    val other: List<ProjectChat> = emptyList(),
    val home: Project? = null,
    val warning: String? = null,
    val hiddenKeys: Set<String> = emptySet(),
    val treeOnly: Boolean = false,
) {
    fun find(selection: String): Project? = projects.singleOrNull { it.selection == selection }

    fun sorted(prefs: ProjectPreferences, archived: Boolean): List<Project> {
        val recent = projects.filter { (it.archived || prefs[it.key].archived) == archived }.sortedWith(
            compareByDescending<Project> { it.chats.firstOrNull()?.time ?: it.updated }
                .thenBy(nameOrder) { it.name }.thenBy { it.id },
        )
        val order = prefs.order.distinct().withIndex().associate { it.value to it.index }
        val first = recent.indexOfFirst { it.key in order }
        // Unseen recent projects stay above the manually ordered run, older additions stay below.
        val ordered = if (first < 0) recent else recent.take(first) +
            recent.drop(first).sortedBy { order[it.key] ?: Int.MAX_VALUE }
        val stars = (prefs.order + prefs.favoriteOrder).distinct().withIndex().associate { it.value to it.index }
        return ordered.sortedWith(compareBy<Project> { it.priority(prefs) }.thenBy {
            if (prefs[it.key].favorite) stars[it.key] ?: Int.MAX_VALUE else 0
        })
    }
}

internal fun Project.priority(prefs: ProjectPreferences) = when {
    prefs[key].favorite -> 0
    chats.any { it.needsInput && !it.archived } -> 1
    else -> 2
}

/** The user can move a visible row within its priority group. Preserve unseen projects on this and other Bots. */
internal fun movedProjectOrder(
    shown: List<Project>, project: Project, direction: Int, prefs: ProjectPreferences,
): List<String>? {
    val keys = shown.map { it.key }.toMutableList()
    if (keys.distinct().size != keys.size || direction !in listOf(-1, 1)) return null
    val from = keys.indexOf(project.key)
    val to = from + direction
    if (from < 0 || to !in shown.indices || shown[to].priority(prefs) != project.priority(prefs)) return null
    keys[from] = keys[to]
    keys[to] = project.key
    val visible = keys.toSet()
    val first = prefs.order.indexOfFirst { it in visible }.coerceAtLeast(0)
    return (prefs.order.take(first) + keys + prefs.order.drop(first).filterNot { it in visible }).distinct()
}

/** A stamped membership wins. Otherwise use the longest folder boundary, including worktrees. */
internal class ProjectIndex(projects: List<Project>) {
    private val explicit = projects.associateBy { it.profile to it.id }
    private val members = buildMap<String, Project> {
        projects.forEach { project ->
            project.sessionIds.forEach { put(project.profile + "\u001f" + it, project) }
            project.chats.forEach { put(it.key, project) }
        }
    }
    private val scopedRoots = mutableMapOf<Pair<String, String>, Project>()
    private val otherRoots = mutableMapOf<String, Project>()
    private val ambiguousRoots = mutableSetOf<String>()

    init {
        for (project in projects) for (path in project.paths) {
            scopedRoots.putIfAbsent(project.profile to path, project)
            if (validFolder(path, homeAllowed = false) && !isProfileHome(path) && "//" !in path) {
                val prior = otherRoots.putIfAbsent(path, project)
                if (prior != null && prior.selection != project.selection && prior.profile == project.profile)
                    ambiguousRoots.add(path)
            }
        }
    }

    fun owner(chat: ProjectChat): Project? {
        chat.projectId?.let { explicit[chat.profile to it]?.let { p -> return p } }
        members[chat.key]?.let { return it }
        // Prefer this Bot's folders at any depth, then the closest folder shared by a different Bot.
        var path = normalized(chat.cwd)
        var fallback: Project? = null
        while (path.isNotEmpty()) {
            scopedRoots[chat.profile to path]?.let { return it }
            if (fallback == null && path !in ambiguousRoots) fallback = otherRoots[path]
            if (path == "/" || '/' !in path) break
            path = path.substringBeforeLast('/').ifEmpty { "/" }
        }
        return fallback
    }
}

internal fun combineDirectory(
    saved: List<Project>,
    tree: List<Project>,
    recent: List<ProjectChat>,
    ownFolders: Set<String> = emptySet(),
    warning: String? = null,
): ProjectDirectory {
    val nodes = tree.filterNot { it.home }
    val home = tree.firstOrNull { it.home }
    val used = mutableSetOf<Pair<String, String>>()
    val byId = nodes.associateBy { it.profile to it.id }
    val byFolder = nodes.filter { it.root.isNotEmpty() }.associateBy { it.profile to it.key }
    val combined = saved.map { p ->
        val node = byId[p.profile to p.id] ?: byFolder[p.profile to p.key]
        if (node == null) p else {
            used += (node.profile to node.id)
            p.copy(
                root = p.root.ifEmpty { node.root },
                repos = node.repos, count = node.count, updated = node.updated,
                hasMore = node.hasMore, sessionIds = node.sessionIds, chats = node.chats, hiddenKeys = node.hiddenKeys,
                icon = p.icon.ifEmpty { node.icon }, color = p.color.ifEmpty { node.color },
            )
        }
    } + nodes.filter { node ->
        (node.profile to node.id) !in used && !(node.auto && (isProfileHome(node.root) || normalized(node.root) in ownFolders))
    }
    val index = ProjectIndex(combined)
    val hidden = tree.flatMap { it.hiddenKeys }.toSet()
    val chats = mergeChats(tree.flatMap { it.chats }, recent).filterNot { it.key in hidden }
    val groups = chats.groupBy { index.owner(it)?.let { p -> p.profile to p.id } }
    return ProjectDirectory(
        projects = combined.map { it.copy(chats = groups[it.profile to it.id].orEmpty()) }
            .filterNot { it.auto && !it.saved && it.chats.isEmpty() && it.count == 0 && !it.hasMore },
        other = groups[null].orEmpty(),
        home = home,
        warning = warning, hiddenKeys = hidden,
    )
}

internal data class ChatSearch(val chats: List<ProjectChat> = emptyList(), val partial: Boolean = false)

internal data class ChatPage(
    val chats: List<ProjectChat>,
    val repos: List<ProjectRepo> = emptyList(),
    val cursor: String? = null,
    val hasMore: Boolean = false,
    val limit: Int = 50,
    val warning: String? = null,
    val hiddenKeys: Set<String> = emptySet(),
    val parts: Map<String, ChatPage> = emptyMap(),
)

internal data class FolderPage(val path: String, val folders: List<ProjectFolder>)

internal data class ProjectModel(val provider: String, val id: String, val providerName: String = provider)

internal typealias ProjectLook = com.hqbot.android.projectlook.ProjectAppearance

internal data class AutoDone(val days: Int? = null, val merged: Boolean = false) {
    val wire get() = (days?.toString() ?: "never") + if (merged) "+merged" else ""
    companion object {
        fun parse(raw: String?): AutoDone {
            val parts = raw.orEmpty().split('+')
            return AutoDone(parts.first().toIntOrNull()?.takeIf { it in listOf(3, 7, 14) }, "merged" in parts.drop(1))
        }
    }
}

internal enum class ProjectSort(val raw: String, val label: String) {
    NeedsFirst("needs-me-first", "Needs me first"), Newest("newest", "Newest"), ByStatus("by-status", "By status")
}

internal data class ProjectOptions(
    val favorite: Boolean = false,
    val archived: Boolean = false,
    val defaultBot: String? = null,
    val coding: Boolean = false,
    val branchRows: Boolean = false,
    val keep: Boolean = false,
    val localPins: Boolean = false,
    val pins: List<String> = emptyList(),
    val notify: String = "all",
    val sort: ProjectSort = ProjectSort.NeedsFirst,
    val autoDone: AutoDone = AutoDone(),
    val look: ProjectLook = ProjectLook(),
    val explicitFolder: Boolean = false,
    val model: String? = null,
    val provider: String? = null,
    val reasoning: String? = null,
) {
    fun withLook(mark: ProjectLook) = copy(look = mark, explicitFolder = mark.empty)
    fun withPin(chat: ProjectChat, set: Boolean) = copy(
        pins = if (set) listOf(chat.key) + (pins - chat.key) else pins - chat.key,
    )
}

internal data class ProjectPreferences(
    val options: Map<String, ProjectOptions> = emptyMap(),
    val order: List<String> = emptyList(),
    val botNames: Map<String, String> = emptyMap(),
    val favoriteOrder: List<String> = emptyList(),
) {
    operator fun get(key: String) = options[key] ?: ProjectOptions()
    fun with(key: String, value: ProjectOptions) = copy(
        options = options + (key to value),
        favoriteOrder = if (value.favorite) (favoriteOrder + key).distinct() else favoriteOrder - key,
    )
    fun botName(profile: String) = botNames[profile]?.takeIf { it.isNotBlank() } ?: profile
}
