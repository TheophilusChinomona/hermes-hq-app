package com.hqbot.android.clawpages

import java.time.LocalDate
import org.json.JSONObject

internal fun ClawReader.meetings(): ClawPage = tabs(
    if (can("transcripts.list") || can("transcripts.status")) ClawLink("Meetings") { transcriptList() } else null,
    if (can("logbook.days") || can("logbook.status")) ClawLink("Logbook") { logbook() } else null,
)

private data class MeetingFilters(
    val query: String = "",
    val after: LocalDate? = null,
    val before: LocalDate? = null,
    val provider: String? = null,
) {
    fun params(agent: String, cursor: String?): JSONObject {
        val p = JSONObject().put("limit", 40).put("agentId", agent)
        if (query.isNotBlank()) p.put("query", query.trim().take(256))
        if (after != null) p.put("startedAfter", "${after}T00:00:00.000Z")
        if (before != null) p.put("startedBefore", "${before}T00:00:00.000Z")
        if (provider != null) p.put("providerId", provider)
        if (cursor != null) p.put("cursor", cursor)
        return p
    }
}

private data class Meeting(
    val selector: String,
    val title: String,
    val overview: String?,
    val provider: String?,
    val start: String?,
    val end: String?,
    val length: String?,
    val people: String?,
    val lines: Int?,
    val active: Boolean,
    val hasSummary: Boolean,
) {
    fun overviewRows(): ClawGroup? = rows("Meeting",
        row("Provider", provider), row("Started", start), row("Ended", end),
        row("Duration", length), row("Participants", people), row("Utterances", lines),
    )
}

private suspend fun ClawReader.transcriptList(
    filters: MeetingFilters = MeetingFilters(),
    cursor: String? = null,
    pageNumber: Int = 1,
): ClawPage {
    val status = if (cursor == null) optional("transcripts.status") else null
    val providers = status?.objects("providers", 64).orEmpty().mapNotNull { p ->
        val id = p.id("providerId") ?: return@mapNotNull null
        val label = p.text("name", "providerId") ?: return@mapNotNull null
        id to ClawRow(label, p.labels("sourceKinds"), badge = p.text("availability")?.human())
    }
    val sources = group("Sources", providers.map { it.second })
    val capture = stats(
        stat("Transcripts", status?.bool("enabled").words()),
        stat("Active recordings", status?.array("active")?.length()),
    )
    if (!can("transcripts.list")) {
        return page(capture, sources, empty = "No meeting sources are available.")
    }
    val result = read("transcripts.list", filters.params(profile, cursor))
    validPage(result.array("sessions") != null)
    val entries = result.objects("sessions", 100).filter { it.matchesProfile(profile) }.mapNotNull { raw ->
        val selector = raw.id("selector") ?: return@mapNotNull null
        Meeting(
            selector, raw.text("title") ?: "Meeting", raw.text("overview", "summary", limit = 4096),
            raw.text("providerName", "providerId"), raw.whenAt("startedAt", "startedAtMs"),
            raw.whenAt("endedAt", "stoppedAt", "endedAtMs"), duration(raw.long("durationMs")),
            raw.labels("participants"), raw.integer("utteranceCount"),
            raw.bool("active") == true, raw.bool("hasSummary") == true,
        )
    }.distinctBy { it.selector }.map { meeting ->
        ClawRow(
            meeting.title, meeting.overview?.take(200), listText(meeting.provider, meeting.start, meeting.length),
            when {
                meeting.active -> "Live"
                meeting.hasSummary -> "Summary"
                else -> null
            },
            next = if (can("transcripts.get")) ClawLink(meeting.title) { meetingReader(meeting) }
            else page(meeting.overview?.let { ClawNote(it, "Overview") }, meeting.overviewRows()).link(meeting.title),
        )
    }
    val next = result.id("nextCursor")?.takeUnless { it == cursor }?.let {
        ClawNext("Next page", ClawLink("Meetings · Page ${pageNumber + 1}") {
            transcriptList(filters, it, pageNumber + 1)
        })
    }
    val description = listText(
        display(filters.query), filters.after?.let { "After $it" }, filters.before?.let { "Before $it" },
        filters.provider?.let { id -> providers.firstOrNull { it.first == id }?.second?.label },
    )
    val form = if (cursor == null && filters == MeetingFilters()) ClawForm(
        submitLabel = "Find meetings", searchLabel = "Search transcripts", dates = true,
        choices = providers.map { (id, row) -> id to row.label },
    ) { query, from, to, provider ->
        ClawLink("Meeting results") { transcriptList(MeetingFilters(query, from, to, provider)) }
    } else null
    return ClawPage(
        blocks = listOfNotNull(
            description?.let { ClawNote(it, "Filters") },
            group("Transcripts", entries) ?: ClawNote("No meetings found for this Bot. Try different filters or refresh."),
            next, capture, sources,
        ),
        form = form,
    )
}

private suspend fun ClawReader.meetingReader(
    meeting: Meeting,
    query: String = "",
    cursor: String? = null,
): ClawPage {
    val params = JSONObject().put("selector", meeting.selector).put("includeUtterances", true).put("limit", 100)
    if (query.isNotBlank()) params.put("query", query.trim().take(256))
    if (cursor != null) params.put("cursor", cursor)
    val raw = read("transcripts.get", params)
    checkAgent(raw)
    val echoed = raw.id("selector") ?: raw.obj("session")?.id("selector")
    validPage(echoed == null || echoed == meeting.selector)
    validPage(raw.has("utterances") || raw.has("summary"))
    val summary = raw.obj("summary")
    val overview = summary?.text("markdown", "overview", limit = 16_384) ?: meeting.overview
    val summaryPage = page(
        overview?.let { ClawNote(it, "Overview") },
        group("Decisions", summary?.strings("decisions").orEmpty().map { ClawRow(it) }),
        group("Action items", summary?.strings("actionItems").orEmpty().map { ClawRow(it) }),
        listText(summary?.text("source"), summary?.text("model"))?.let { ClawNote(it, "Summary source") },
        meeting.overviewRows(),
    )
    val ids = mutableSetOf<String>()
    val utterances = raw.objects("utterances", 100).mapNotNull { u ->
        val id = u.id("id") ?: u.integer("sequence")?.toString()
        if (id != null && !ids.add(id)) return@mapNotNull null
        val text = u.text("text", limit = 8192) ?: return@mapNotNull null
        ClawRow(u.text("speakerLabel") ?: "Speaker", text, u.whenAt("startedAt", "startedAtMs"))
    }
    val next = raw.id("nextCursor")?.takeUnless { it == cursor }?.let {
        ClawNext("Next utterances", ClawLink("Transcript") { meetingReader(meeting, query, it) })
    }
    val transcript = ClawPage(
        blocks = listOfNotNull(
            group("Transcript", utterances) ?: ClawNote("No matching utterances were returned."),
            next,
        ),
        form = if (query.isBlank() && cursor == null) ClawForm("Find in transcript", "Search utterances") { q, _, _, _ ->
            ClawLink("Transcript results") { meetingReader(meeting, q) }
        } else null,
    )
    return if (query.isNotBlank() || cursor != null) transcript
    else tabs(summaryPage.link("Summary"), transcript.link("Transcript"))
}

private suspend fun ClawReader.logbook(): ClawPage {
    val status = optional("logbook.status")
    val capture = status?.obj("capture")
    val active = status?.bool("captureEnabled") ?: capture?.bool("enabled") ?: status?.bool("capturing")
    val paused = status?.bool("capturePaused") ?: capture?.bool("paused")
    val days = optional("logbook.days")
    val list = days?.array("days").elements(120).mapNotNull { day ->
        val raw = day as? JSONObject
        val date = raw?.id("day", "date") ?: day as? String ?: return@mapNotNull null
        if (runCatching { LocalDate.parse(date) }.isFailure) return@mapNotNull null
        val notes = listText(
            raw?.integer("cards", "entryCount")?.let { count(it, "entry", "entries") },
            raw?.integer("activeMinutes")?.let { "$it min active" },
            raw?.integer("frameCount")?.let { count(it, "frame") },
        )
        ClawRow(date, raw?.text("summary"), notes,
            next = if (can("logbook.timeline")) ClawLink(date) { logbookDay(date) } else null)
    }
    return page(
        rows("Capture",
            row("Recording", if (paused == true) "Paused" else active.words()),
            row("Interval", (status?.integer("captureIntervalSeconds") ?: capture?.integer("intervalSeconds"))?.let { "$it sec" }),
            row("Last recorded", status?.whenAt("lastFrameAtMs")),
            row("Analysis", (status?.bool("analysisRunning") ?: status?.bool("analyzing")).words("Running", "Idle")),
            row("Pending frames", status?.integer("pendingFrames")),
            row("Storage", bytes(status?.long("storageBytes"))),
        ),
        group("Days", list) ?: if (days != null) ClawNote("No logbook days have been recorded.") else null,
        empty = "No logbook information is available.",
    )
}

private suspend fun ClawReader.logbookDay(day: String): ClawPage {
    val raw = read("logbook.timeline", JSONObject().put("day", day))
    validPage(raw.id("date", "day")?.let { it == day } != false)
    val entries = (raw.array("cards") ?: raw.array("entries") ?: throw IncompletePage())
        .elements().filterIsInstance<JSONObject>().mapNotNull { card ->
            val title = card.text("title") ?: return@mapNotNull null
            val from = card.text("startTime") ?: card.whenAt("startMs", "startAt")
            val to = card.text("endTime") ?: card.whenAt("endMs", "endAt")
            val interval = listOfNotNull(from, to).joinToString(" – ")
            val apps = listText(card.text("appPrimary", "app"), card.text("appSecondary"), card.text("category"))
            val detail = card.text("detail", limit = 4096)
            val summary = card.text("summary", limit = 2048)
            ClawRow(title, summary, listText(interval, apps), next = detail?.let {
                page(ClawNote(it, title), rows("Activity", row("Time", interval), row("Apps", apps))).link(title)
            })
        }
    return ClawPage(
        blocks = listOfNotNull(raw.text("summary")?.let { ClawNote(it, "Day summary") }, group("Timeline", entries)),
        search = "Search timeline", empty = "No entries for this day.",
    )
}

internal fun ClawReader.custodian(): ClawPage = tabs(
    if (can("openclaw.chat.history")) ClawLink("Saved history") {
        val history = read("openclaw.chat.history", JSONObject().put("limit", 60))
        validPage(history.array("turns") != null)
        val turns = history.objects("turns", 60).mapNotNull { turn ->
            val role = turn.id("role")
            if (role != "user" && role != "assistant") return@mapNotNull null
            if (turn.opt("masked") == true || turn.opt("hidden") == true || turn.opt("private") == true ||
                turn.bool("sensitive") == true || turn.bool("isSecret") == true || turn.has("secretStore")) {
                return@mapNotNull null
            }
            val text = turn.text("text", limit = 8192) ?: return@mapNotNull null
            ClawTurn(role == "user", text, turn.whenAt("at", "atMs"))
        }
        ClawPage(buildList {
            add(ClawNote("Saved conversations with the gateway’s caretaker."))
            if (turns.isEmpty()) add(ClawNote("No saved conversations yet."))
            addAll(turns)
            add(ClawDraft("What needs attention on this OpenClaw gateway? Please summarize without making changes."))
        })
    } else null,
    if (can("openclaw.changes.list")) ClawLink("Changes") { custodianChanges() } else null,
)

private suspend fun ClawReader.custodianChanges(cursor: String? = null): ClawPage {
    val params = JSONObject().put("limit", 30)
    if (cursor != null) params.put("beforeCursor", cursor)
    val result = read("openclaw.changes.list", params)
    validPage(result.array("entries") != null)
    val items = result.objects("entries", 30).distinctBy { it.id("id") }.mapNotNull { item ->
        if (item.id("id") == null) return@mapNotNull null
        val summary = if (item.bool("opaqueChange") == true) "Change details unavailable"
            else item.text("summary") ?: return@mapNotNull null
        ClawRow(summary, listText(item.text("kind")?.human(), item.text("source")?.human()), item.whenAt("at"),
            badge = if (item.bool("invalid") == true) "Invalid" else null)
    }
    val next = result.id("nextCursor")?.takeUnless { it == cursor }?.let {
        ClawNext("Earlier changes", ClawLink("Changes") { custodianChanges(it) })
    }
    return ClawPage(listOfNotNull(group("Gateway changes", items), next),
        search = "Search changes", empty = "No gateway changes were returned.")
}
