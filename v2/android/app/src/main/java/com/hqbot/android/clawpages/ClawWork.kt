package com.hqbot.android.clawpages

import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale
import org.json.JSONObject

private data class ProjectedCard(val board: String, val status: String, val archived: Boolean, val row: ClawRow)

/** Workboard is a shared team surface. Keep assignees visible without switching the active Bot. */
internal suspend fun ClawReader.workboard(): ClawPage {
    val result = read("workboard.cards.list")
    validPage(result.array("cards") != null)
    val cards = result.objects("cards", 1000).distinctBy { it.id("id") }.mapNotNull(::projectCard)
    val boards = result.objects("boards", 100).ifEmpty { listOfNotNull(result.obj("board")) }
        .filter { it.id("id") != null && (it.long("archivedAt") ?: 0) <= 0 }.distinctBy { it.id("id") }
    val active = boards.filter { it.id("kind") != "sessions" }.mapNotNull { it.id("id") }.toSet()
    val statuses = result.strings("statuses")
    val boardLinks = boards.mapNotNull { board ->
        val id = board.id("id") ?: return@mapNotNull null
        val title = board.text("name", "title") ?: "Board"
        if (board.id("kind") == "sessions") {
            if (can("workboard.sessionsBoard.read")) ClawLink(title) { sessionBoard(id) } else null
        } else {
            val columns = board.objects("columns").mapNotNull { column ->
                val key = column.id("id") ?: return@mapNotNull null
                key to (column.text("title", "label") ?: display(key)?.human() ?: "Column")
            }
            boardCards(cards.filter { it.board == id }, columns, statuses, board.text("description")).copy(boardId = id).link(title)
        }
    }
    val all = if (boards.isEmpty() || boards.size > 1) {
        val visible = cards.filter { boards.isEmpty() || it.board in active }
        boardCards(visible, emptyList(), statuses, null).link("All boards")
    } else null
    val links = listOfNotNull(all) + boardLinks
    return ClawPage(tabs = links, empty = "This gateway hasn’t shared any boards.")
}

private fun boardCards(
    cards: List<ProjectedCard>,
    columns: List<Pair<String, String>>,
    statuses: List<String>,
    description: String?,
): ClawPage {
    val live = cards.filterNot { it.archived }
    val archive = cards.filter { it.archived }
    val byStatus = live.groupBy { it.status }
    val order = (columns.map { it.first } + statuses +
        listOf("triage", "backlog", "todo", "scheduled", "ready", "running", "in_progress", "blocked", "review", "done") +
        byStatus.keys).distinct()
    val labels = columns.toMap()
    val groups = order.mapNotNull { id ->
        val lines = byStatus[id].orEmpty().map { it.row }
        group(labels[id] ?: id.human(), lines)
    }
    val archived = if (archive.isNotEmpty()) {
        val content = ClawPage(listOf(ClawGroup("Archived cards", archive.map { it.row })),
            search = "Search archived cards", filterName = "Status")
        ClawNext("Archived cards (${archive.size})", content.link("Archived cards"))
    } else null
    return ClawPage(
        listOfNotNull(description?.let { ClawNote(it) }) + groups + listOfNotNull(
            if (groups.isEmpty()) ClawNote("No active cards on this board.") else null, archived,
        ),
        search = "Search cards, Bots and labels", filterName = "Status", empty = "No active cards on this board.",
        layout = ClawLayout.Board,
    )
}

/** A card can reference the same session on several levels. Any disagreement removes the jump. */
internal fun workSession(raw: JSONObject, tile: Boolean = false): ClawConversation? {
    val sources = listOfNotNull(raw, raw.obj("execution"), raw.obj("metadata"))
    if (sources.any { it.markedPrivate() }) return null
    val names = if (tile) listOf("key", "sessionKey") else listOf("sessionKey")
    val keys = sources.flatMap { source -> names.filterNot { source.isNull(it) }.map { source.opt(it) } }
    val key = keys.distinct().singleOrNull() as? String ?: return null
    if (!key.startsWith("agent:") || key.length > 512 ||
        key.any { it.isWhitespace() || it.isISOControl() } || display(key) != key) return null
    val owner = key.removePrefix("agent:").substringBefore(':')
    if (!owner.matches(Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")) ||
        !key.startsWith("agent:$owner:") || key.endsWith(':')) return null
    val agentFields = listOf("agentId", "assigneeAgentId", "effectiveAgentId")
    if (sources.any { source -> agentFields.any { !source.isNull(it) && source.opt(it) != owner } }) return null
    return ClawConversation(owner, key)
}

private fun projectCard(raw: JSONObject): ProjectedCard? {
    val cardId = raw.id("id") ?: return null
    val title = raw.text("title") ?: "Untitled card"
    val metadata = raw.obj("metadata")
    val board = metadata?.obj("automation")?.id("boardId") ?: raw.id("boardId") ?: "default"
    val status = raw.text("status", "column") ?: "todo"
    val notes = raw.text("notes", "description", limit = 8192)
    val priority = raw.text("priority")?.human()
    val labels = raw.labels("labels")
    val agent = raw.text("agentId", "assigneeAgentId")
    val archived = (metadata?.long("archivedAt") ?: 0L) > 0L
    val comments = (metadata?.objects("comments") ?: raw.objects("comments")).mapNotNull { comment ->
        val text = comment.text("body", "text", limit = 4096) ?: return@mapNotNull null
        ClawRow(comment.text("author", "actor") ?: "Operator", text, comment.whenAt("createdAt", "createdAtMs"))
    }
    val attempts = metadata?.objects("attempts").orEmpty().mapIndexed { i, attempt ->
        ClawRow("Attempt ${i + 1}", attempt.whenAt("startedAt", "startedAtMs"), badge = attempt.text("status")?.human())
    }
    val events = raw.objects("events").ifEmpty { metadata?.objects("events").orEmpty() }.asReversed().mapNotNull { event ->
        val kind = event.text("kind") ?: return@mapNotNull null
        val label = if (kind == "moved") event.text("toStatus")?.let { "Moved to ${it.human()}" } else null
        ClawRow(label ?: kind.human(), event.whenAt("at"))
    }
    val proof = metadata?.objects("proof").orEmpty().mapNotNull { evidence ->
        val label = evidence.text("label", "title") ?: return@mapNotNull null
        ClawRow(label, evidence.text("note"), badge = evidence.text("status")?.human())
    }
    val summary = page(
        rows("Card", row("Status", status.human()), row("Assigned Bot", agent), row("Priority", priority), row("Labels", labels)),
        notes?.let { ClawNote(it, "Notes") },
        raw.text("blockedReason")?.let { ClawNote(it, "Blocked") },
        group("Proof", proof), group("Comments", comments),
    ).copy(boardId = board, cardId = cardId)
    val fallback = if (events.isEmpty() && comments.isNotEmpty()) {
        comments.asReversed().map { ClawRow("Comment added", it.detail, it.caption) } +
            listOfNotNull(raw.whenAt("createdAt", "createdAtMs")?.let { ClawRow("Created", it) })
    } else events
    val activity = page(group("Card events", fallback),
        empty = "No activity yet. Moves, attempts, proof and notes appear here.")
    val link = workSession(raw)
    val session = page(
        link,
        rows("Session", row("Bot", link?.agent), row("Execution", raw.obj("execution")?.text("status")?.human())),
        group("Attempts", attempts), empty = "This card has no available session.")
    val technical = page(
        rows("Technical details", row("Created", raw.whenAt("createdAt", "createdAtMs")),
            row("Updated", raw.whenAt("updatedAt", "updatedAtMs")), row("Completed", raw.whenAt("completedAt")),
            row("Attempts", raw.integer("attemptCount") ?: attempts.size),
            row("Failures", metadata?.integer("failureCount")),
            row("Attachments", metadata?.array("attachments")?.length() ?: raw.array("attachments")?.length()),
            row("Artifacts", metadata?.array("artifacts")?.length())),
    )
    val details = tabs(summary.link("Overview"), activity.link("Activity"), session.link("Session"), technical.link("Details"))
    val preview = listText(agent, labels, if (comments.isEmpty()) null else count(comments.size, "comment"))
    return ProjectedCard(board, status, archived, ClawRow(title, notes, preview,
        priority?.takeUnless { it == "Normal" }, details.link(title), status.human()))
}

private suspend fun ClawReader.sessionBoard(boardId: String): ClawPage {
    val params = JSONObject().put("boardId", boardId).put("view", JSONObject().put("includePeople", true))
    val result = read("workboard.sessionsBoard.read", params)
    val board = result.obj("board")
    validPage(board?.id("id")?.let { it == boardId } != false && result.array("sessions") != null)
    val columns = result.objects("columns").ifEmpty { board?.obj("sessions")?.objects("columns").orEmpty() }
    validPage(columns.isNotEmpty())
    val fallback = (columns.firstOrNull { it.bool("fallback") == true } ?: columns.last()).id("id")
    val sessions = result.objects("sessions").filter { it.matchesProfile(profile) }
    val groups = columns.mapNotNull { column ->
        val id = column.id("id") ?: return@mapNotNull null
        val label = column.text("label", "title") ?: "Column"
        val tiles = sessions.filter { (it.id("columnId") ?: fallback) == id }.map { session ->
            val title = session.text("customName", "label", "derivedTitle", "title") ?: "Conversation"
            val detail = session.obj("observerDigest")?.text("headline") ?: session.text("reason")
            val jump = workSession(session, tile = true)?.let { page(it, detail?.let { note -> ClawNote(note) }).link(title) }
            ClawRow(title, detail, session.whenAt("lastActivityAt", "updatedAt"),
                session.text("run", "status")?.human(), next = jump, tag = label)
        }
        group(label, tiles)
    }
    return ClawPage(groups, search = "Search sessions", filterName = "Column", empty = "No sessions for this Bot.",
        layout = ClawLayout.Board)
}

internal fun jobSchedule(schedule: JSONObject?): String? {
    if (schedule == null) return null
    return when (schedule.id("kind") ?: "cron") {
        "every" -> duration(schedule.long("everyMs"))?.let { "Every $it" }
        "at" -> schedule.whenAt("at")?.let { "Once · $it" } ?: "Once"
        "on-exit" -> "On process exit"
        "stream" -> "Stream trigger"
        "cron" -> {
            val expression = schedule.id("expr")
            val parts = expression?.split(Regex("""\s+""")).orEmpty()
            val minute = parts.getOrNull(0)?.toIntOrNull()
            val hour = parts.getOrNull(1)?.toIntOrNull()
            val day = parts.getOrNull(4)
            val weekly = day?.toIntOrNull()?.takeIf { it in 0..7 }?.let {
                DayOfWeek.of(if (it == 0) 7 else it).getDisplayName(TextStyle.FULL, Locale.getDefault())
            }
            val plain = if (parts.size == 5 && minute != null && minute in 0..59 && hour != null && hour in 0..23 &&
                parts[2] == "*" && parts[3] == "*" && (weekly != null || day == "*" || day == "1-5")) {
                val days = weekly ?: if (day == "1-5") "Weekdays" else "Daily"
                "$days at %02d:%02d".format(hour, minute)
            } else expression?.takeIf { it.length <= 100 && it.matches(Regex("""[0-9*/?,# \-]+""")) } ?: "Scheduled"
            listText(plain, schedule.text("tz"))
        }
        else -> "Scheduled"
    }
}

internal suspend fun ClawReader.jobs(offset: Int = 0): ClawPage {
    val params = JSONObject().put("includeDisabled", true).put("limit", 200)
    if (offset > 0) params.put("offset", offset)
    val response = read("cron.list", params)
    val list = response.array("jobs") ?: throw IncompletePage()
    val records = response.objects("jobs", 200).filter { it.matchesProfile(profile) }
        .distinctBy { it.id("id", "jobId") }
    val entries = records.mapNotNull { raw ->
        val id = raw.id("id", "jobId") ?: return@mapNotNull null
        val title = raw.text("displayName", "name") ?: "Scheduled job"
        val snapshot = jobOverview(raw)
        val state = raw.obj("state") ?: raw
        val label = when {
            raw.bool("enabled") == false -> "Paused"
            (state.long("runningAtMs") ?: 0L) > 0L -> "Running"
            state.id("lastRunStatus", "lastStatus") == "error" -> "Needs attention"
            else -> "Active"
        }
        val schedule = jobSchedule(raw.obj("schedule"))
        val caption = if (label != "Paused") state.whenAt("nextRunAtMs")?.let { "Next · $it" } else null
        val details = ClawLink(title) { jobDetails(id, snapshot) }
        ClawRow(title, schedule, caption, label, details, label)
    }
    val more = response.nextOffset(offset, list.length())?.let {
        ClawNext("Next page", ClawLink("Jobs") { jobs(it) })
    }
    val scheduler = if (can("cron.status")) ClawNext("Scheduler", ClawLink("Scheduler") {
        val state = read("cron.status")
        page(rows("Gateway scheduler", row("Scheduler", state.bool("enabled").words()),
            row("Triggers", state.bool("triggersEnabled").words()), row("All jobs", state.integer("jobs")),
            row("Next wake", state.whenAt("nextWakeAtMs"))), empty = "No scheduler information is available.")
    }) else null
    return ClawPage(
        blocks = listOfNotNull(group("Jobs", entries) ?: ClawNote("No jobs for this Bot on this page."), more, scheduler),
        search = "Search jobs", filterName = "Status",
    )
}

private fun jobOverview(raw: JSONObject): ClawPage {
    val state = raw.obj("state") ?: raw
    val delivery = raw.obj("delivery")
    val payload = raw.obj("payload")
    return page(
        raw.text("description", limit = 4096)?.let { ClawNote(it, "Description") },
        rows("Schedule", row("Status", raw.bool("enabled").words("Active", "Paused")),
            row("Bot", raw.text("agentId", "effectiveAgentId")), row("Schedule", jobSchedule(raw.obj("schedule"))),
            row("Next run", state.whenAt("nextRunAtMs")), row("Session", raw.text("sessionTarget")?.human()),
            row("Model", payload?.text("model")), row("Timeout", payload?.integer("timeoutSeconds")?.let { "$it sec" })),
        rows("Last run", row("Started", state.whenAt("lastRunAtMs")),
            row("Result", state.text("lastRunStatus", "lastStatus")?.human()),
            row("Duration", duration(state.long("lastDurationMs"))),
            row("Consecutive errors", state.integer("consecutiveErrors")),
            row("Delivery", state.text("lastDeliveryStatus")?.human())),
        rows("Delivery", row("Mode", delivery?.text("mode")?.human()), row("Channel", delivery?.text("channel")?.human())),
        empty = "No job details were returned.",
    )
}

private suspend fun ClawReader.jobDetails(id: String, snapshot: ClawPage): ClawPage {
    val response = optional("cron.get", JSONObject().put("id", id))
    val job = response?.obj("job") ?: response
    val details = if (job != null) {
        validPage(job.id("id", "jobId") == id && job.matchesProfile(profile))
        jobOverview(job)
    } else snapshot
    return tabs(details.link("Details"), if (can("cron.runs")) ClawLink("Run history") { jobHistory(id) } else null)
}

private suspend fun ClawReader.jobHistory(id: String): ClawPage {
    val response = read("cron.runs", JSONObject().put("scope", "job").put("id", id).put("limit", 100))
    validPage(response.array("entries") != null || response.array("runs") != null)
    val list = response.objects("entries", 100).ifEmpty { response.objects("runs", 100) }
    val runs = list.filter {
        it.matchesProfile(profile) && (it.id("jobId")?.let { job -> job == id } != false)
    }.map { entry ->
        val status = entry.text("status")?.human()
        val started = entry.whenAt("runAtMs", "ts") ?: "Run"
        val length = duration(entry.long("durationMs"))
        val usage = entry.obj("usage")
        val summary = entry.text("summary", limit = 8192)
        val detail = page(
            summary?.let { ClawNote(it, "Summary") },
            rows("Run", row("Status", status), row("Started", started), row("Duration", length),
                row("Delivery", entry.text("deliveryStatus")?.human()), row("Model", entry.text("model")),
                row("Provider", entry.text("provider")), row("Next run", entry.whenAt("nextRunAtMs"))),
            stats(stat("Input tokens", usage?.integer("input_tokens", "inputTokens")),
                stat("Output tokens", usage?.integer("output_tokens", "outputTokens")),
                stat("Total tokens", usage?.integer("total_tokens", "totalTokens"))),
        )
        ClawRow(started, summary?.take(220), length, status, detail.link(started), status)
    }
    return ClawPage(listOfNotNull(group("Recent runs", runs)), search = "Search runs", filterName = "Status",
        empty = "This job has no runs for the current Bot.")
}
