package com.hqbot.android

internal data class DrawerPrimary(val bot: Bot, val conversation: ThreadRef)
internal data class DrawerDirectory(val primary: List<DrawerPrimary>, val conversations: List<ThreadRef>) {
    val count get() = primary.size + conversations.size
}

/** Use the roster's canonical ID. A visible chat called "Bot Chat" can be an ordinary conversation. */
internal fun primaryThread(bot: Bot, rows: List<ThreadRef>): ThreadRef {
    val existing = if (bot.primaryChat.isNotBlank())
        rows.firstOrNull { it.profile == bot.key && it.sid == bot.primaryChat }
    // Older gateways lack a canonical ID. Only the unique, unscoped legacy Bot Chat can be reused.
    else rows.singleOrNull {
        it.profile == bot.key && it.hidden && !it.fresh && it.title == "Bot Chat" &&
            !it.archived && !it.protected && it.origin == null && it.planChat == null &&
            it.projectId.isBlank() && it.project.isBlank() && it.cwd.isBlank()
    }
    return existing ?: ThreadRef(bot.key, bot.primaryChat, "Bot Chat", hidden = true)
}

/** Match the row to what a tap opens, even if another chat was active more recently. */
internal fun rosterChat(bot: Bot, rows: List<ThreadRef>, deleting: Set<String> = emptySet()): ThreadRef? {
    val main = primaryThread(bot, rows)
    if (main.key in deleting || main.archived) return null
    if (main.fresh) return rows.filter { it.profile == bot.key && it.key !in deleting && !it.archived && !it.hidden }
        .maxByOrNull(ThreadRef::updated)
    if (main.sid != bot.primaryChat || main.protected) return main
    return when {
        bot.primaryUpdated > main.updated ||
            (bot.primaryUpdated == main.updated && main.preview.isBlank() && bot.primaryPreview.isNotBlank()) ->
            main.copy(preview = bot.primaryPreview, updated = bot.primaryUpdated)
        else -> main
    }
}

internal fun drawerMatch(row: ThreadRef, filter: String, term: String, pins: Set<String>,
                         state: ChatSnapshot?, draft: Draft?): Boolean {
    val matches = term.isBlank() ||
        listOf(row.title, row.project, row.preview, draft?.text.orEmpty()).any { it.contains(term, true) } ||
        state?.rows?.any { it.text.contains(term, true) } == true
    return matches && when (filter) {
        "Unread" -> row.unread
        "Working" -> row.working(state)
        "Pinned" -> row.key in pins
        "Needs You" -> row.needsAnswer(state)
        "Drafts" -> draft?.canSend == true
        else -> true
    }
}

/** A task's chat opens from its task. The plain list leaves it out; a filter or a search still finds it. */
internal fun drawerListsTasks(filter: String, query: String) = filter != "All" || query.isNotBlank()

internal fun drawerDirectory(
    roster: List<Bot>, rows: List<ThreadRef>, filter: String, query: String, pins: Set<String>,
    chats: Map<String, ChatSnapshot>, drafts: Map<String, Draft>, deleting: Set<String>,
): DrawerDirectory {
    val grouped = rows.groupBy(ThreadRef::profile)
    val primary = mutableListOf<DrawerPrimary>()
    val chatsFound = mutableListOf<ThreadRef>()
    val term = query.trim()
    for (bot in roster.distinctBy(Bot::key)) {
        val owned = grouped[bot.key].orEmpty()
        val main = primaryThread(bot, owned)
        val matchText = if (term.isNotBlank() && (bot.name.contains(term, true) || bot.key.contains(term, true))) "" else term
        if (!main.archived && main.key !in deleting && drawerMatch(main, filter, matchText, pins, chats[main.key], drafts[main.key])) {
            primary.add(DrawerPrimary(bot, main))
        }
        chatsFound += drawerItems(main, owned.filterNot { it.key in deleting }, main.sid,
            filter, matchText, pins, chats, drafts)
    }
    return DrawerDirectory(primary, chatsFound.sortedWith(
        compareByDescending<ThreadRef> { it.key in pins }.thenByDescending { it.updated }))
}

internal fun ThreadRef.drawerProject(): String? {
    if (project.isBlank() && projectId.isBlank()) return null
    return threadKey(profile, if (projectId.isNotBlank()) "id/" + projectId else "folder/" + threadKey(cwd, project))
}
