package com.hqbot.android.clawpages

import java.time.LocalDate
import org.json.JSONObject

internal fun ClawReader.dreaming(): ClawPage = tabs(
    if (can("doctor.memory.status")) ClawLink("Scene") { dreamStatus(false) } else null,
    if (can("doctor.memory.dreamDiary")) ClawLink("Diary") { dreamDiary() } else null,
    if (can("doctor.memory.status")) ClawLink("Advanced") { dreamStatus(true) } else null,
)

private suspend fun ClawReader.dreamStatus(advanced: Boolean): ClawPage {
    val result = read("doctor.memory.status", forAgent())
    checkAgent(result)
    val embedding = result.obj("embedding")
    val status = rows(
        "Memory engine",
        row("Provider", result.text("provider")),
        row("Health", result.obj("health")?.text("status")?.human()),
        row("Search", result.bool("searchRuntimeRegistered").words("Available", "Unavailable")),
        row("Embeddings", if (embedding?.bool("checked") == false) "Not checked"
            else embedding?.bool("ok").words("Ready", "Unavailable")),
        row("Model", embedding?.text("model")),
    )
    val dream = result.obj("dreaming")
        ?: return page(status, ClawNote("The current memory engine didn’t report dreaming activity."))
    val enabled = dream.bool("enabled")
    val phaseList = listOf("light", "deep", "rem").mapNotNull { name ->
        val phase = dream.obj("phases")?.obj(name) ?: return@mapNotNull null
        name.human() to phase
    }
    val phases = phaseList.map { (name, raw) ->
        val state = when {
            enabled == false || raw.bool("enabled") == false -> "Off"
            raw.bool("managedCronPresent") == true -> "Active"
            raw.bool("managedCronPresent") == false -> "Not scheduled"
            else -> null
        }
        val next = raw.whenAt("nextRunAtMs")
        val details = page(
            rows("Schedule",
                row("Status", state), row("Next run", next), row("Time zone", dream.text("timezone")),
                row("Lookback", raw.integer("lookbackDays")?.let { count(it, "day") }),
                row("Limit", raw.integer("limit")),
            ),
            rows("Criteria",
                row("Minimum score", raw.num("minScore")?.let(::number)),
                row("Minimum recalls", raw.integer("minRecallCount")),
                row("Minimum unique queries", raw.integer("minUniqueQueries")),
                row("Recency half-life", raw.integer("recencyHalfLifeDays")?.let { count(it, "day") }),
                row("Maximum age", raw.integer("maxAgeDays")?.let { count(it, "day") }),
                row("Minimum pattern strength", raw.num("minPatternStrength")?.let(::number)),
            ),
        )
        ClawRow(name, next, badge = state, next = details.link(name))
    }
    val sweep = phaseList.mapNotNull { (_, raw) ->
        raw.stamp("nextRunAtMs")?.takeIf { raw.bool("enabled") != false && enabled != false }
    }.minOrNull()
    val overview = stats(
        stat("Short-term memories", dream.integer("shortTermCount")),
        stat("Signals", dream.integer("totalSignalCount")),
        stat("Promoted today", dream.integer("promotedToday")),
        stat("Promoted so far", dream.integer("promotedTotal")),
    )
    val phaseGroup = group("Phases", phases)
    val memoryLinks = listOf(
        "Recent" to "shortTermEntries", "Signals" to "signalEntries", "Promoted" to "promotedEntries",
    ).mapNotNull { (title, field) ->
        val entries = dream.objects(field, 200).mapNotNull { raw ->
            val text = raw.text("snippet", limit = 4096) ?: return@mapNotNull null
            val last = raw.whenAt("lastRecalledAt")
            val promoted = raw.whenAt("promotedAt")
            val details = page(
                ClawNote(text),
                rows("Signals",
                    row("Total", raw.integer("totalSignalCount")),
                    row("Recalls", raw.integer("recallCount")),
                    row("Daily", raw.integer("dailyCount")),
                    row("Grounded", raw.integer("groundedCount")),
                    row("Light phase", raw.integer("lightHits")),
                    row("REM phase", raw.integer("remHits")),
                    row("Last recalled", last), row("Promoted", promoted),
                ),
            )
            ClawRow(text.take(180), raw.integer("totalSignalCount")?.let { count(it, "signal") },
                promoted ?: last, next = details.link("Memory"))
        }
        if (entries.isEmpty()) return@mapNotNull null
        val page = ClawPage(listOf(ClawGroup(title, entries)), search = "Search memories")
        ClawRow(title, count(entries.size, "entry", "entries"), next = page.link(title))
    }
    return if (advanced) page(
        status,
        rows("Dreaming",
            row("Status", enabled.words()), row("Time zone", dream.text("timezone")),
            row("Storage", dream.text("storageMode")?.human()), row("Separate reports", dream.bool("separateReports").words()),
            row("Last promoted", dream.whenAt("lastPromotedAt")),
        ),
        phaseGroup,
        stats(stat("Recall signals", dream.integer("recallSignalCount")),
            stat("Daily signals", dream.integer("dailySignalCount")),
            stat("Grounded signals", dream.integer("groundedSignalCount")),
            stat("Phase signals", dream.integer("phaseSignalCount"))),
        group("Review", memoryLinks),
    ) else page(
        ClawNight(enabled, time(sweep), dream.text("timezone")),
        overview, phaseGroup, group("Memory overview", memoryLinks),
    )
}

internal data class DiaryEntry(val title: String, val text: String)

internal fun diaryEntries(value: String): List<DiaryEntry> {
    val start = "<!-- openclaw:dreaming:diary:start -->"
    val end = "<!-- openclaw:dreaming:diary:end -->"
    val diary = value.take(512 * 1024).substringAfter(start).substringBefore(end)
        .replace(Regex("""(?s)<!--.*?(?:-->|\z)"""), "")
    val entries = mutableListOf<DiaryEntry>()
    val lines = mutableListOf<String>()
    fun emit() {
        val content = lines.joinToString("\n").trim()
        lines.clear()
        if (content.isEmpty() || content == "# Dream Diary" || entries.size >= 200) return
        val first = content.substringBefore('\n').trim()
        val heading = when {
            first.length > 2 && first.startsWith('*') && first.endsWith('*') -> first.trim('*')
            first.startsWith("## ") || first.startsWith("### ") -> first.trimStart('#', ' ')
            else -> null
        }
        val body = if (heading == null) content else content.substringAfter('\n', "")
        val text = display(body, 16_384) ?: return
        entries.add(DiaryEntry(display(heading, 160) ?: "Entry ${entries.size + 1}", text))
    }
    diary.lineSequence().forEach { if (it.trim() == "---") emit() else lines.add(it) }
    emit()
    return entries
}

private suspend fun ClawReader.dreamDiary(): ClawPage {
    val raw = read("doctor.memory.dreamDiary", forAgent())
    checkAgent(raw)
    val entries = if (raw.bool("found") == false || raw.markedPrivate()) emptyList()
        else diaryEntries(raw.opt("content") as? String ?: "")
    val rows = entries.map { entry ->
        ClawRow(entry.title, entry.text, next = page(ClawNote(entry.text)).link(entry.title))
    }
    val note = raw.whenAt("updatedAtMs")?.let { "Updated $it" }
    return ClawPage(listOfNotNull(group("Dream diary", rows, note)), search = "Search diary",
        empty = "The diary is empty. Refresh after the next dream sweep.")
}

internal fun ClawReader.memoryImport(): ClawPage = tabs(
    if (can("migrations.memory.plan")) ClawLink("Import plan") { migrationPlan() } else null,
    if (can("memory.sessionBackfill.preview")) ClawLink("From past sessions") {
        ClawPage(
            blocks = listOf(ClawNote("Preview up to 14 days of past sessions. Leave the dates blank to start with the available range. No memories will be added.")),
            form = ClawForm("Preview", dates = true) { _, from, to, _ ->
                ClawLink("Session preview") { backfillPreview(from, to) }
            },
        )
    } else null,
)

private suspend fun ClawReader.migrationPlan(): ClawPage {
    val raw = read("migrations.memory.plan", forAgent())
    checkAgent(raw)
    validPage(raw.array("providers") != null || raw.array("sources") != null)
    val sources = raw.objects("providers", 64).ifEmpty { raw.objects("sources", 64) }
    val rows = sources.mapNotNull { provider ->
        val name = provider.text("label", "providerId", "id") ?: return@mapNotNull null
        val found = provider.bool("found") ?: provider.bool("detected")
        val items = provider.objects("items", 500)
        val summary = provider.obj("summary")
        fun amount(key: String, status: String): Int? = summary?.integer(key)
            ?: if (provider.array("items") != null) items.count { it.id("status") == status } else null
        val planned = amount("planned", "planned")
        val conflicts = amount("conflicts", "conflict")
        val sections = items.groupBy { item ->
            item.obj("details")?.text("collectionLabel", "sourceLabel") ?: "Files"
        }.mapNotNull { (label, entries) ->
            val files = entries.mapIndexed { i, item ->
                val detail = item.obj("details")
                val file = detail?.text("relativePath")?.substringAfterLast('/')?.substringAfterLast('\\')
                    ?: detail?.text("sourceLabel") ?: "Item ${i + 1}"
                val status = item.text("status")?.human()
                ClawRow(file, item.text("reason", "message"), badge = status, tag = status)
            }
            group(label, files)
        }
        val metrics = stats(
            stat("Planned", planned), stat("Conflicts", conflicts),
            stat("Skipped", amount("skipped", "skipped")), stat("Errors", amount("errors", "error")),
            stat("Conversations", provider.integer("conversationCount")), stat("Size", bytes(provider.long("sizeBytes"))),
        )
        val detail = ClawPage(
            listOfNotNull(
                provider.text("description")?.let { ClawNote(it) },
                rows("Source", row("Detection", found.words("Found", "Not found")),
                    row("Confidence", provider.text("confidence")?.human())),
                metrics,
            ) + sections,
            search = if (sections.isNotEmpty()) "Search items" else null,
            filterName = "Status", empty = "No matching files in this source.",
        )
        ClawRow(name, listText(planned?.let { "$it planned" }, conflicts?.let { count(it, "conflict") },
            provider.integer("conversationCount")?.let { count(it, "conversation") }),
            badge = found.words("Found", "Not found"), next = detail.link(name))
    }
    return page(
        ClawNote("Review what OpenClaw found for this Bot. This preview leaves existing memories unchanged."),
        group("Sources", rows) ?: ClawNote("No import sources were found. Refresh after adding an export on the gateway."),
    )
}

internal suspend fun ClawReader.backfillPreview(from: LocalDate?, to: LocalDate?): ClawPage {
    validPage(from == null || to == null || !to.isBefore(from))
    val params = forAgent().put("limitDays", 14)
    if (from != null) params.put("from", from.toString())
    if (to != null) params.put("to", to.toString())
    val raw = read("memory.sessionBackfill.preview", params)
    checkAgent(raw)
    val byAgent = raw.objects("agents").firstOrNull { it.id("agentId") == profile }
    val totals = if (raw.array("agents") != null) byAgent else raw
    val days = raw.objects("perDay", 14).mapNotNull { day ->
        val date = day.text("day") ?: return@mapNotNull null
        val samples = day.strings("sample", 8).map { ClawRow(it) }
        val detail = group("Sample memories", samples)?.let { page(it).link(date) }
        ClawRow(date, day.integer("candidateCount")?.let { count(it, "candidate") }, next = detail)
    }
    return page(
        stats(stat("Days", raw.integer("days")), stat("Candidates", raw.integer("candidates")),
            stat("Staged", raw.integer("staged")), stat("Sessions", totals?.integer("sessions")),
            stat("Eligible", totals?.integer("eligible")), stat("Already indexed", totals?.integer("alreadyIndexed")),
            stat("Estimated entries", totals?.integer("estimatedEntries"))),
        if (raw.bool("truncated") == true) ClawNote("Only part of this range was scanned. Choose a shorter range to see more.") else null,
        group("By day", days),
        empty = "No candidate memories for this Bot in the selected range.",
    )
}
