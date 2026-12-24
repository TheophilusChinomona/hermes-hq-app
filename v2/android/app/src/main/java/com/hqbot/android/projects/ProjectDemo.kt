package com.hqbot.android.projects

// Demo search and the screen see the same fictional edits for this account and scope, in memory only.
// The store has no API client, file handle or network transport.
private val demos = linkedMapOf<Pair<String, String>, DemoProjects>()
internal fun discardDemoProjects(account: String) {
    synchronized(demos) { demos.keys.removeAll { it.first == account } }
}
internal fun demoSource(account: String, profile: String): DemoProjects = synchronized(demos) {
    val key = account to if (com.hqbot.android.Account.sample(account)) "default" else profile
    demos.getOrPut(key) {
        if (demos.size >= 8) demos.remove(demos.keys.first())
        DemoProjects(key.second)
    }
}

internal class DemoProjects(
    owner: String = "default",
    private val now: Long = System.currentTimeMillis(),
) : ProjectSource {
    private val names = linkedMapOf("default" to "Otto", "ivy" to "Ivy", "herald" to "Herald", "wren" to "Wren", "juno" to "Juno")
    override val profile = owner.takeIf { it in names } ?: "default"
    override val profiles = names.keys.toList()
    private val base = "/home/demo/Projects"
    private val studio = "$base/studio"
    private val book = "$base/field-guide"
    private val trip = "$base/summer-trip"
    private val brand = "$base/brand"
    private val archive = "$base/spring"
    private var serial = 0
    private val lock = Any()

    private fun chat(
        id: String, bot: String, title: String, text: String, age: Int, root: String = "",
        branch: String = "", pinned: Boolean = false, unread: Boolean = false, working: Boolean = false,
        needs: Boolean = false, archived: Boolean = false,
    ) = ProjectChat(
        id, bot, title, text, now - age * 60_000L, root, branch = branch, repo = if (root == book) root else "",
        pinned = pinned, unread = unread, working = working, needsInput = needs, archived = archived,
    )

    private val guideChats = listOf(
        chat("guide-index", "ivy", "Index by season", "The index is ready to review.", 11, book, "index/seasons"),
        chat("guide-type", "default", "Improve text contrast", "One contrast check is failing.", 13, book, "fix/contrast"),
        chat("guide-map", "herald", "Trail markers", "Checking the map labels.", 18, book, "map/labels", working = true),
        chat("guide-print", "wren", "Printable layout", "The print styles are on the main branch.", 1560, book, "print/sheets"),
        chat("guide-font", "juno", "Font samples", "A draft with two styles.", 3250, book, "type/samples"),
    )
    private val guideRepo = ProjectRepo(book, "Field guide", listOf(BranchLane("main", book, true, 0)) +
        guideChats.map { BranchLane(it.branch, count = 1, sessions = setOf(it.key)) })

    private fun project(id: String, name: String, owner: String, root: String, description: String,
                        rows: List<ProjectChat>, extra: String? = null, archived: Boolean = false): Project =
        Project(
            id, name, owner, root, description,
            folders = listOfNotNull(ProjectFolder(root, primary = true), extra?.let { ProjectFolder(it, "Samples") }),
            repos = if (root == book) listOf(guideRepo) else emptyList(),
            archived = archived, active = id == "studio", count = rows.count { !it.archived },
            chats = rows, updated = rows.maxOfOrNull { it.time ?: 0 },
        )

    private var projects = listOf(
        project("studio", "Studio renovation", "default", studio, "Plans, samples and reference photos.", listOf(
            chat("finish", "ivy", "Finish samples", "Brushed or polished brass?", 3, studio, needs = true),
            chat("floor", "ivy", "Floor plan", "I marked the new entrance on the plan.", 25, studio, pinned = true),
            chat("photos", "ivy", "Reference photos", "Three examples of oak shelving.", 1750, studio),
            chat("budget", "herald", "First estimate", "The estimate is filed.", 24_000, studio, archived = true),
        ), "$base/samples"),
        project("guide", "Field guide", "ivy", book, "A pocket guide to the woodland paths.", guideChats),
        project("summer", "Summer trip", "wren", trip, "Routes and packing lists.", listOf(
            chat("route", "wren", "Choose a route", "Comparing the two ridge trails.", 9, trip, working = true),
            chat("pack", "wren", "Packing list", "I added a rain cover.", 360, trip),
        )),
        project("brand", "Brand refresh", "juno", brand, "Color and type studies.", listOf(
            chat("palette", "juno", "Palette options", "The new swatches are ready.", 38, brand, unread = true),
            chat("flyer", "herald", "Poster variations", "Two landscape layouts.", 380, brand),
        )),
        project("spring", "Spring catalog", "herald", archive, "A finished photo catalog.", listOf(
            chat("proof", "herald", "Final proof", "The spring issue is complete.", 48_000, archive),
        ), archived = true),
    )
    private var other = listOf(
        chat("weekly", "default", "Weekly priorities", "The sample review is first on Friday.", 70, pinned = true),
        chat("meeting", "herald", "Meeting notes", "The recap is ready.", 1920),
    )
    private var prefs = ProjectPreferences(
        options = mapOf(
            studio to ProjectOptions(favorite = true, defaultBot = "default", look = ProjectLook(color = 6)),
            book to ProjectOptions(defaultBot = "ivy", coding = true, branchRows = true, look = ProjectLook(symbol = "book.fill", color = 8)),
            trip to ProjectOptions(look = ProjectLook(color = 9)),
            brand to ProjectOptions(look = ProjectLook(emoji = "🎨", color = 11)),
        ),
        botNames = names, favoriteOrder = listOf(studio),
    )
    private var links = listOf(RepositoryLink(book, book, "main", "example/field-guide"))
    private val folders = mutableSetOf("/", "/home", "/home/demo", "/home/demo/.studio", base, "$base/samples", "$base/sketchbook", "$base/experiments").apply {
        addAll(projects.map { it.root })
    }
    private val checks = Checks(CheckState.Passed, 2, 0, 0, listOf(
        CheckRun("Build", CheckState.Passed), CheckRun("Reading order", CheckState.Passed),
    ))
    private val reviews = mutableMapOf(
        guideChats[0].key to ReviewStatus(PullItem(
            PullState.Open, 24, "example/field-guide", "index/seasons", "main", "Group the index by season",
            size = ChangeSize(2, 3, 1), checks = checks,
            files = listOf(
                ChangedFile("guide/index.md", 2, 1, patch = "@@ -6,2 +6,3 @@\n # Index\n-All entries\n+Spring entries\n+Summer entries"),
                ChangedFile("guide/cover.png", 1, 0, binary = true),
            ),
            comments = listOf("Ivy · The index includes both seasons."),
        ), listOf(PullItem(PullState.Merged, 18, "example/field-guide", "index/layout", "main", "Index layout")), hasItems = true),
        guideChats[1].key to ReviewStatus(PullItem(
            PullState.Open, 23, "example/field-guide", "fix/contrast", "main", "Improve contrast in captions",
            size = ChangeSize(1, 1, 1), checks = Checks(CheckState.Failed, 1, 1, 0, listOf(
                CheckRun("Contrast", CheckState.Failed, "The smallest captions need a darker foreground."),
                CheckRun("Build", CheckState.Passed),
            )), files = listOf(ChangedFile("styles/captions.css", 1, 1, patch = "@@ -7 +7 @@\n-color: gray;\n+color: dimgray;")),
        ), hasItems = true),
        guideChats[2].key to ReviewStatus(PullItem(
            PullState.Draft, 22, "example/field-guide", "map/labels", "main", "Label the ridge route",
            checks = Checks(CheckState.Running, 1, 0, 1, listOf(CheckRun("Map labels", CheckState.Running))),
        ), hasItems = true),
        guideChats[3].key to ReviewStatus(PullItem(PullState.Merged, 20, "example/field-guide", "print/sheets", "main"), hasItems = true),
        guideChats[4].key to ReviewStatus(PullItem(PullState.Draft, branch = "type/samples", base = "main"), hasItems = true),
    )

    internal fun findChat(bot: String, sid: String) = synchronized(lock) {
        val project = projects.firstOrNull { p -> p.chats.any { it.profile == bot && it.id == sid } }
        (project?.chats ?: other).singleOrNull { it.profile == bot && it.id == sid }?.let { it to project }
    }

    internal fun record(id: String, chat: ProjectChat) = synchronized(lock) {
        projects = projects.map { row ->
            if (row.id != id) row else {
                val chats = listOf(chat) + row.chats.filterNot { it.key == chat.key }
                row.copy(chats = chats, updated = chat.time, count = chats.count { !it.archived })
            }
        }
    }

    override suspend fun directory(includeRecents: Boolean) = synchronized(lock) { ProjectDirectory(projects, other) }
    override suspend fun preferences() = synchronized(lock) { prefs }

    override suspend fun settings(key: String, before: ProjectOptions, next: ProjectOptions): ProjectPreferences = synchronized(lock) {
        if (prefs[key] != before) throw ProjectFailure(CHANGED_ELSEWHERE)
        prefs = prefs.with(key, next)
        prefs
    }

    override suspend fun reorder(before: List<String>, next: List<String>): ProjectPreferences = synchronized(lock) {
        if (prefs.order != before && prefs.order != next) throw ProjectFailure(CHANGED_ELSEWHERE)
        prefs = prefs.copy(order = next.distinct())
        prefs
    }

    override suspend fun change(project: Project?, action: ProjectChange): Project? = synchronized(lock) {
        validateChange(project, action)
        if (action is ProjectChange.Create) {
            var path = normalized(action.folder).replace(Regex("^~/"), "/home/demo/")
            if (path.isBlank()) {
                path = (1..5).map { suggestedFolder(action.name, it).replaceFirst("~/", "/home/demo/") }
                    .firstOrNull { trial -> projects.none { it.root == trial } }
                    ?: throw ProjectFailure("Choose a different folder.")
            }
            if (projects.any { it.root == path }) throw ProjectFailure("Another project already uses this folder.")
            val made = this.project("demo-${++serial}", action.name.trim(), profile, path, action.description.trim(), emptyList())
            projects = projects + made
            folders += path
            return@synchronized made
        }
        val current = projects.firstOrNull { it.id == project?.id } ?: throw ProjectFailure("This project was removed.")
        if (action == ProjectChange.Delete) {
            other = mergeChats(other, current.chats)
            projects = projects.filterNot { it.id == current.id }
            return@synchronized null
        }
        val changed = when (action) {
            is ProjectChange.Edit -> current.copy(name = action.name.trim(), description = action.description.trim())
            is ProjectChange.Link -> {
                val path = normalized(action.path).replaceFirst(Regex("^~/"), "/home/demo/")
                folders += path
                current.copy(
                    folders = current.folders + ProjectFolder(path, action.label.trim(), current.folders.isEmpty()),
                    root = current.root.ifEmpty { path },
                )
            }
            is ProjectChange.Primary -> current.copy(root = action.path,
                folders = current.folders.map { it.copy(primary = it.path == action.path) })
            is ProjectChange.Unlink -> {
                val left = current.folders.filterNot { it.path == action.path }
                val root = left.firstOrNull { it.primary }?.path ?: left.firstOrNull()?.path.orEmpty()
                current.copy(root = root, folders = left.map { it.copy(primary = it.path == root) })
            }
            is ProjectChange.Activate -> current.copy(active = action.enabled)
            is ProjectChange.Archive -> current.copy(archived = action.archived, active = current.active && !action.archived)
            else -> error("Unexpected project change")
        }
        projects = projects.map {
            if (it.id == current.id) changed
            else if (action is ProjectChange.Activate && action.enabled && it.profile == current.profile) it.copy(active = false)
            else it
        }
        changed
    }

    override suspend fun chats(project: Project, previous: ChatPage?): ChatPage = synchronized(lock) {
        val row = projects.firstOrNull { it.id == project.id } ?: throw ProjectFailure("This project was removed.")
        ChatPage(row.chats, row.repos)
    }

    override suspend fun search(text: String, directory: ProjectDirectory, scoped: Project?) = synchronized(lock) {
        if (text.isBlank()) ChatSearch() else ChatSearch(
            (scoped?.chats ?: (projects.flatMap { it.chats } + other)).filter { it.matches(text) },
        )
    }

    override suspend fun folder(path: String?, typed: String): FolderPage = synchronized(lock) {
        val here = path ?: folderStarts(typed, "/home/demo", base).first { it in folders }
        if (here !in folders) throw ProjectFailure("This folder isn’t there anymore.")
        FolderPage(here, folders.filter { parentFolder(it) == here }.sorted().map { ProjectFolder(it) })
    }

    override suspend fun models(profile: String) = listOf(
        ProjectModel("demo", "Meadow", "Demo"), ProjectModel("demo", "Spruce", "Demo"),
    )

    override suspend fun links() = synchronized(lock) { links }
    override suspend fun link(project: Project, before: RepositoryLink?, path: String?, publicRepo: String): RepositoryLink? = synchronized(lock) {
        if (links.firstOrNull { it.project == project.key } != before) throw ProjectFailure(CHANGED_ELSEWHERE)
        val next = path?.let {
            if (!validFolder(it, false)) throw ProjectFailure("Choose a gateway folder.")
            val name = publicRepository(publicRepo) ?: throw ProjectFailure("Enter a GitHub repository as owner/repo.")
            RepositoryLink(project.key, normalized(it), "main", name.ifBlank { "example/field-guide" }, name.isNotBlank())
        }
        links = links.filterNot { it.project == project.key } + listOfNotNull(next)
        next
    }

    override suspend fun reviews(chats: List<ProjectChat>, detail: Boolean) = synchronized(lock) {
        chats.associate { it.key to (reviews[it.key] ?: ReviewStatus(PullItem(PullState.None))) }
    }

    override suspend fun mark(chat: ProjectChat, closed: Boolean) {
        synchronized(lock) {
            val current = reviews[chat.key] ?: throw ProjectFailure("This chat has no review status.")
            reviews[chat.key] = current.copy(manual = closed)
        }
    }

    override suspend fun pin(chat: ProjectChat, pinned: Boolean) {
        synchronized(lock) {
            fun List<ProjectChat>.updated() = map { if (it.key == chat.key) it.copy(pinned = pinned) else it }
            projects = projects.map { it.copy(chats = it.chats.updated()) }
            other = other.updated()
        }
    }

    override suspend fun move(chat: ProjectChat, target: Project) {
        synchronized(lock) {
            if (projects.none { it.id == target.id && !it.archived } || target.root.isEmpty())
                throw ProjectFailure("Choose a current project with a working folder.")
            other = other.filterNot { it.key == chat.key }
            projects = projects.map { row ->
                val left = row.chats.filterNot { it.key == chat.key }
                val rows = if (row.id == target.id) mergeChats(left, listOf(chat.copy(cwd = target.root, projectId = row.id))) else left
                row.copy(chats = rows, count = rows.count { !it.archived })
            }
        }
    }
}
