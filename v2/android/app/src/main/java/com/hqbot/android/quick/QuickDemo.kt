package com.hqbot.android.quick

import org.json.JSONArray

private const val BRIEF = "D1E3E990-C2F6-4AE6-A6C9-D48B85500301"
private const val PROOF = "D1E3E990-C2F6-4AE6-A6C9-D48B85500302"
private const val BRIEF_TEXT = "Give me three highlights about {{topic}} and one question to follow up."
private const val PROOF_TEXT = "Review {{section}} for clarity. Suggest two edits and explain each one."

internal fun demoBoard(blank: QuickBoard, scope: QuickScope): QuickBoard {
    val pages = listOf(
        page(HOME, "Home", "house.fill"),
        page("studio", "Studio", "briefcase.fill"),
        page("team", "Team", "bubble.left.and.bubble.right.fill")
    )
    val prompts = JSONArray()
        .put(obj("id" to BRIEF, "title" to "Three highlights", "text" to BRIEF_TEXT, "updated" to 790000000))
        .put(obj("id" to PROOF, "title" to "Quick proof", "text" to PROOF_TEXT, "updated" to 790000001))
    val root = if (blank.root.has(LIBRARY)) blank.root else blank.root.patch(LIBRARY to prompts)
    val tiles = buildList<QuickTile> {
        var location = HOME
        fun card(kind: String, title: String, footprint: String, bot: String = "", vararg fields: Pair<String, Any?>) {
            val base = makeTile(kind, scope.copy(profile = bot.ifEmpty { "default" }), location, "demo-$location-$footprint-$size")
            val tile = base.change("name" to title, *fields).resize(footprint)
            add(if (bot.isEmpty()) tile else tile.change("bot" to bot, "botName" to sampleBots.getValue(bot)))
        }
        card("inline-ask", "Ask Otto", "wide", "default")
        card("quick-ask", "Ask Ivy", "mini", "ivy", "showAvatar" to true)
        card("prompt", "Brief", "mini", "herald", "promptId" to BRIEF, "message" to BRIEF_TEXT)
        card("add-task", "Task", "mini")
        card("search", "Chats", "mini")
        card("tasks", "Today", "wide")
        card("routine", "Morning review", "wide", "", "steps" to JSONArray()
            .put(obj("id" to "brief", "kind" to "send", "bot" to "herald", "botName" to "Herald",
                "message" to "What changed in {{project}} since yesterday?"))
            .put(obj("id" to "review", "kind" to "send", "bot" to "ivy", "botName" to "Ivy",
                "message" to "List two decisions we need for {{project}}."))
            .put(obj("id" to "tasks", "kind" to "open-page", "page" to "tasks", "pageName" to "Tasks")))
        card("section", "At a glance", "banner")
        card("needs-you", "Needs You", "wide")
        card("usage", "Usage", "small", "juno")
        card("gateway-status", "Gateway", "small")

        location = "studio"
        card("goal", "Field guide", "wide", "", "goalId" to "guide", "goalName" to "Field guide")
        card("kanban", "Publishing", "wide", "", "boardSlug" to "guide", "boardName" to "Publishing")
        card("job-card", "Upcoming Jobs", "wide")
        card("dashboard-tile", "Studio update", "small", "", "pin" to "default\u001f/Studio/Reports/Brief.html", "pinName" to "Studio update")
        card("prompt", "Quick proof", "small", "wren", "promptId" to PROOF, "message" to PROOF_TEXT)
        card("section", "Activity", "banner")
        card("active-runs", "Active Now", "wide")
        card("live-peek", "Browser & Screen", "wide")
        card("proactivity", "Check-ins", "wide", "ivy")

        location = "team"
        card("group-chat", "Launch Room", "wide", "", "roomKey" to "gw:default/launch", "roomName" to "Launch Room")
        card("chat-session", "Reading list", "wide", "ivy", "sessionId" to "reading-list", "sessionTitle" to "Reading list")
        card("approvals", "Questions", "wide")
        card("section", "My Bots", "banner")
        for ((id, name) in sampleBots) card("bot-card", name, "small", id)
    }
    return blank.copy(root = root, pages = pages, tiles = tiles, selected = HOME)
}

internal val sampleTasks = listOf("Choose a cover sketch", "Proof the introduction", "List the photo credits")

internal fun QuickBoard.demoDone(): Set<String> {
    if (!root.flag("_quickDemo")) return emptySet()
    val list = root.optJSONArray("_quickDemoDone") ?: return setOf(sampleTasks.first())
    return list.values().filterIsInstance<String>().filter { it in sampleTasks }.toSet()
}

internal fun QuickBoard.checkSample(name: String, done: Boolean): QuickBoard {
    if (!root.flag("_quickDemo") || name !in sampleTasks) return this
    val next = if (done) demoDone() + name else demoDone() - name
    return copy(root = root.patch("_quickDemoDone" to next.array()))
}

internal fun demoFeed(scope: QuickScope, done: Set<String>): QuickFeed {
    val remaining = sampleTasks.filterNot { it in done }
    val cards = buildList<QuickCardSummary> {
        for ((id, name) in sampleBots) {
            val status = when (id) {
                "default" -> "Ready to plan"
                "ivy" -> "Reading field notes"
                "herald" -> "Brief ready"
                "wren" -> "Waiting for a decision"
                else -> "Checking totals"
            }
            add(QuickCardSummary("bot-card", profile = id, name = name, summary = status))
            add(QuickCardSummary("project", "guide-$id", id, "Field guide"))
        }
        for (owner in listOf("") + sampleBots.keys) {
            for (period in listOf(7, 30, 90)) add(QuickCardSummary(
                "usage", period.toString(), owner, "Usage", "${period * 1200} tokens",
                listOf("$period days · ${period + 2} chats"), trend = List(period) { ((it * 7 + 4) % 11 + 2).toFloat() }
            ))
            val today = QuickCardSummary("tasks", "today", owner, "Today", "${done.size} of 3 done", sampleTasks,
                count = remaining.size, progress = done.size / 3f)
            add(today)
            add(today.copy(target = "list:guide", name = "Field guide"))
            add(QuickCardSummary("tasks", "upcoming", owner, "Upcoming", "Tomorrow", listOf("Check print margins", "Review the index")))
            add(QuickCardSummary("tasks", "inbox", owner, "Inbox", "1 task", listOf("Draft a short description")))
            add(QuickCardSummary("tasks", "bots", owner, "Bots", "2 assigned", listOf("Ivy · References", "Juno · Page count")))
            add(QuickCardSummary("proactivity", profile = owner, name = "Check-ins", summary = "One suggestion",
                lines = listOf("Review unused illustrations", "Next check-in tomorrow")))
            add(QuickCardSummary("live-peek", profile = owner, name = "Browser & Screen",
                summary = if (owner in listOf("", "ivy")) "Ivy · Browser in use" else "No active view"))
            val jobs = listOf(
                QuickCardSummary("job-card", "herald|brief", "herald", "Morning brief", "Weekdays · 8 AM"),
                QuickCardSummary("job-card", "juno|totals", "juno", "Weekly totals", "Fridays · 3 PM")
            ).filter { owner.isEmpty() || it.profile == owner }
            add(QuickCardSummary("job-card", profile = owner, name = "Upcoming Jobs",
                summary = if (jobs.isEmpty()) "No jobs scheduled" else "Next up",
                lines = jobs.map { "${it.name} · ${it.summary}" }))
            if (owner.isEmpty()) addAll(jobs)
            val board = QuickCardSummary("kanban", "guide", owner, "Publishing", "3 ready · 2 in progress",
                listOf("Cover lettering", "Index review", "Illustration credits"))
            add(board)
            add(board.copy(target = ""))
            add(board.copy(columnStatus = "ready", summary = "3 ready"))
        }
        add(QuickCardSummary("goal", "guide", name = "Field guide", summary = "${5 + done.size} of 8 · On pace",
            lines = listOf("Ivy and Wren", remaining.firstOrNull() ?: "All tasks complete"), progress = (5 + done.size) / 8f))
        add(QuickCardSummary("group-chat", "gw:default/launch", name = "Launch Room", summary = "Studio opening",
            lines = listOf("Plan the first tour.")))
        add(QuickCardSummary("chat-session", "reading-list", "ivy", "Reading list", "Ivy · Field guide",
            listOf("Three sources ready for review.")))
        add(QuickCardSummary("dashboard-tile", "default\u001f/Studio/Reports/Brief.html", name = "Studio update", summary = "Weekly priorities"))
        add(QuickCardSummary("dashboard-page", HOME, name = "Main"))
        add(QuickCardSummary("dashboard-page", "files", name = "Files"))
        add(QuickCardSummary("needs-you", name = "Needs You", summary = "Wren is waiting",
            lines = listOf("Choose a cover direction") + remaining.take(2), count = 1 + remaining.size))
        add(QuickCardSummary("active-runs", name = "Active Now", summary = "2 Bots · 1 helper",
            lines = listOf("Ivy · Reading", "Juno · Checking totals", "Helper · Sorting references")))
        add(QuickCardSummary("approvals", name = "Questions", summary = "One decision in Wren’s chat",
            lines = listOf("Cover direction"), count = 1))
        add(QuickCardSummary("gateway-status", name = "Gateway", summary = "Demo · Offline",
            lines = listOf("5 Bots · 3 chats")))
    }
    return QuickFeed(scope.account, cards, completeKinds = setOf("job-card", "goal", "group-chat", "chat-session",
        "dashboard-tile", "dashboard-page", "project"))
}

/** Deliberately local, deterministic sample. No prompt is sent or logged. */
internal fun sampleReply(tile: QuickTile, question: String): QuickReply {
    val text = when (tile.bot) {
        "ivy" -> "The reading list has three sources. I’d start with the illustrated guide and compare its examples."
        "herald" -> "Today’s brief covers the cover sketch, the introduction and the credits list."
        "wren" -> "The introduction is ready for a final pass. Try shortening its first paragraph."
        "juno" -> "Six of nine chapters are ready. Three remain before the final review."
        else -> when {
            question.contains("cover", true) -> "Try the leaf sketch for the cover. Its outline also works at thumbnail size."
            question.contains("job", true) -> "The morning brief comes first, followed by the weekly totals on Friday."
            else -> "Start with the cover sketch, then proof the introduction. Wren is waiting on the cover direction."
        }
    }
    return QuickReply(tile.id, tile.bot, question, text, "demo-answer-${newId()}")
}
