package com.hqbot.android.teammates

import java.text.Normalizer
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import org.json.JSONObject

/** Use the same key as the parent iterates its public transcript. No timestamp matching. */
fun teammateRowKey(row: JSONObject): String? {
    val number = if (row.has("row_id")) row.whole("row_id") else row.whole("id")
    if (number != null && number > 0) return "row:$number"
    if (row.str("role") in setOf("tool", "function")) {
        return row.id("tool_call_id")?.let { "call:$it" }
    }
    return null
}

internal data class SavedHistory(
    val groups: List<SavedGroup> = emptyList(),
    val byRun: Map<String, List<SavedUpdate>> = emptyMap(),
    val helpers: List<HelperRun> = emptyList(),
    val requests: Map<String, String> = emptyMap(),
) {
    fun attach(card: TaskProgress?): TaskProgress? = card?.copy(timeline = card.runId?.let(byRun::get).orEmpty())
}

private val protectedTools = setOf(
    "clarify", "ask_to_act", "ask_user", "request_user_input", "request_approval", "draft_message",
    "send_message", "order_card", "proactive_task_deck", "message_alert", "shopping_card", "show_flights",
    "show_hotels", "image_generate", "text_to_speech", "tasks_complete",
)
private val housekeeping = setOf("todo", "todo_list", "react_to_message")
private val editTools = setOf("edit_file", "write_file", "patch", "apply_patch", "edit", "write")
private val normalReply = setOf("", "normal", "message", "assistant", "reply", "text")
private val normalPerson = setOf("", "normal", "message", "user", "text")
private val stateBarriers = setOf(
    "pending", "running", "queued", "streaming", "started", "interrupted", "blocked", "waiting_on_you",
    "waiting", "unknown", "stopping", "cancelled", "canceled", "rejected", "failed", "error", "timeout",
)
private val failWords = Regex("""(?i)\b(?:failed|error|interrupted|stalled|killed|crashed|timed out|cancelled|exit code -?[1-9])\b""")
private val taskHeader = Regex("""(?m)^--- [✓✗⚠] TASK \d+/\d+(?:: [^\n]*)? {2}\(status=[^\n]*\) ---\n""")
private val reportHeader = Regex("""(?m)^--- (?:RESULT|ERROR) ---\n""")
private val footer = Regex("""(?im)^(?:Full live transcript\b|\[INTERNAL NOTIFICATION|Transcript path:)""")
private val internalSuffix = Regex("""\[INTERNAL NOTIFICATION [^\n]*]$""")
private val delegationId = Regex("""^\[ASYNC DELEGATION[^\]\n]*[—–-]\s*(deleg_[A-Za-z0-9_-]+)]""")
private val incoming = Regex("""(?is)^\[?Message from (?:agent '([^'\n]+)'|🤖\s*([^:\]\n]+))]?:?\s*(.+)$""")
private val cron = Regex("""^(?:\[Cron delivery: ([^\]\n]{1,160})]|Cronjob Response: ([^\n]{1,160})|\[Cronjob "([^"\n]{1,160})" output\b[^\]\n]*])[ \t]*(?:\n|$)""")
private val deliveryTarget = Regex("""(?m)^(?:Command:).{0,2048}?(?:\bpeer\s+dm\s+|/hermes\s+-p\s+)'?([A-Za-z0-9_.-]{1,128})""")
private val duplicateTitleSpace = Regex("""\s+""")
private val direct = Regex("""(?i)(?:@user\b|^you(?:r|\b)|\b(?:your|you asked|do you|would you|for you)\b|[?？]|!\[|MEDIA:|```|~~~)""")

private fun safeBody(value: String): String {
    val cleaned = value.trim()
    // A structured result can contain private sidecars. Its parent tool inspector owns it.
    if (cleaned.startsWith('{') || cleaned.startsWith("[{")) return ""
    return publicWords(cleaned, 16384)
}

internal fun reportBody(value: String): String {
    val text = value.replace("\r\n", "\n").trim().replace(internalSuffix, "").trimEnd()
    fun body(part: String): String {
        val trimmed = part.take(footer.find(part)?.range?.first ?: part.length).trim()
        val marker = "\n--- JOB OUTPUT ---\n"
        return safeBody(if (trimmed.startsWith("Cron job ") && marker in trimmed) trimmed.substringAfter(marker) else trimmed)
    }
    return when {
        text.startsWith("[ASYNC DELEGATION BATCH") ->
            taskHeader.split(text, limit = 17).drop(1).map(::body).filter(String::isNotEmpty).joinToString("\n\n")
        text.startsWith("[ASYNC DELEGATION") -> {
            val start = reportHeader.find(text) ?: return ""
            body(text.substring(start.range.last + 1))
        }
        text.startsWith("[IMPORTANT:") -> {
            val output = text.substringAfter("\nOutput:", "").substringBefore("\n]").trim()
            if (output.isEmpty()) "" else body(output)
        }
        else -> body(text)
    }.take(16384)
}

private fun JSONObject.hasFailure(): Boolean {
    if (bool("is_error") == true || bool("ok") == false || bool("success") == false ||
        str("status") in setOf("failed", "error", "timeout", "cancelled", "interrupted")) return true
    val error = opt("error")
    return error != null && error !== JSONObject.NULL && error != false && error != ""
}

private fun JSONObject.blocked(): Boolean {
    if (str("status") in stateBarriers || hasFailure()) return true
    if (listOf("pending", "streaming", "is_streaming", "running", "stopped", "tool_failed", "attention",
            "failed", "requires_action", "needs_attention", "question", "waiting_on_you", "truncated",
            "archived", "output_risk", "prompt_id", "reply_to", "reply_context", "source_message_id",
            "reaction", "voice", "sender", "thread_id", "room_id", "delivery", "approval").any {
            has(it) && !isNull(it) && opt(it) != false && opt(it) != ""
        }) return true
    return listOf("files", "attachments", "reactions").any {
        has(it) && !isNull(it) && optJSONArray(it)?.length() != 0
    }
}

private enum class Lane { Boundary, Skip, Small, Answer }
private data class Projected(
    val lane: Lane,
    val item: SavedUpdate? = null,
    val replace: Boolean = false,
    val job: String? = null,
    val bot: String? = null,
    val trigger: Boolean = false,
) {
    val talk: Boolean get() = item?.kind in setOf(
        UpdateKind.Incoming, UpdateKind.Outgoing, UpdateKind.Helper, UpdateKind.Background,
    ) && !trigger
}
private val barrier = Projected(Lane.Boundary)
private val skip = Projected(Lane.Skip)

/**
 * Preserve transcript order, including equal timestamps and out-of-order tool completions.
 * Rebuild from the complete loaded window after pagination. A selected member locates the
 * widened group even when the first row changes.
 */
internal fun savedHistory(snapshot: TeammateSnapshot, zone: ZoneId): SavedHistory? {
    val source = snapshot.value.optJSONArray("display_messages") ?: return null
    if (source.length() > 50_000) return null
    val scope = snapshot.scope
    val counts = mutableMapOf<String, Int>()
    for (i in 0 until source.length()) {
        val key = source.optJSONObject(i)?.let(::teammateRowKey) ?: continue
        counts[key] = (counts[key] ?: 0) + 1
    }
    val timeline = mutableMapOf<String, MutableList<SavedUpdate>>()
    val slots = mutableListOf<HelperRun>()
    // A completion may be distant from its request. Preserve ambiguity across the whole loaded window.
    val slotByDelegation = mutableMapOf<String, Int>()
    val requests = mutableMapOf<String, String>()
    val conflicts = mutableSetOf<String>()
    val rows = mutableListOf<Projected>()
    var request: String? = null
    var previousDay: Long? = null
    val active = snapshot.activeRun
    val busy = snapshot.value.bool("running") == true
    var lastRequest = -1
    if (busy || active != null) {
        lastRequest = (source.length() - 1 downTo 0).firstOrNull {
            val row = source.optJSONObject(it)
            row?.str("role") == "user" && row.str("display_kind").orEmpty() in normalPerson
        } ?: 0
    }

    fun project(row: JSONObject, i: Int): Projected {
        val role = row.str("role") ?: return barrier
        val kind = row.str("display_kind").orEmpty()
        val meta = row.record("display_metadata")
        val tool = role == "tool" || role == "function"
        val name = row.id("name", 128) ?: row.id("tool_name", 128)
        val run = row.id("admission_id")
        val stable = teammateRowKey(row)
        val key = stable ?: "projection:$i"
        if (!row.matchesScope(scope) || row.str("row_kind") == "compaction" ||
            stable != null && counts[stable] != 1 || key in snapshot.protectedRows) {
            request = null
            return barrier
        }
        if (row.isPrivate()) {
            if (role == "user" || tool && name in protectedTools || row.blocked() || meta?.blocked() == true ||
                row.str("status") in stateBarriers || kind in setOf("failed_turn", "content_refused")) {
                request = null
                return barrier
            }
            return skip
        }
        if (row.str("phase")?.trim()?.equals("commentary", true) == true ||
            row.str("channel")?.trim()?.equals("commentary", true) == true || kind == "commentary") return skip
        val at = row.instant("timestamp")
        val raw = row.displayText().replace("\r\n", "\n").trim()
        val projected = row.has("display_content")
        val label = meta?.words("display_text", 300).orEmpty()
        val guarded = row.blocked() || meta?.blocked() == true
        val live = (active != null && active == run) ||
            (lastRequest >= 0 && (run == null || active == null) && i >= lastRequest)
        val restricted = guarded || live
        fun item(
            type: UpdateKind, title: String, body: String = "", step: TeammateStep? = null,
            failed: Boolean = false, shortened: Boolean = false,
        ) = SavedUpdate(key, type, title, body, at, run, step, row.duration("duration_s"), failed, shortened)
        fun small(update: SavedUpdate, replace: Boolean = true, job: String? = null, bot: String? = null,
                  trigger: Boolean = false): Projected {
            if (restricted || update.failed) return barrier
            val complete = stable != null && !update.shortened && update.body != HIDDEN_TEXT && update.title != HIDDEN_TEXT
            return Projected(Lane.Small, update, replace && complete, job, bot, trigger)
        }
        if (tool) {
            if (name == null || name in protectedTools || kind !in setOf("", "normal", "message", "tool")) {
                request = null
                return barrier
            }
            val result = when {
                projected -> row.record("display_content")
                else -> row.record("result") ?: row.record("content") ?: row.record("text")
            }
            val failed = row.hasFailure() || result?.hasFailure() == true || meta?.hasFailure() == true
            if (name in housekeeping && !failed) return if (restricted) barrier else skip
            if (result?.isPrivate() == true || row.has("output_risk") && row.opt("output_risk") != false ||
                projected && raw.isEmpty()) return barrier
            val call = row.id("tool_call_id")
            val ref = stable?.let { TeammateStep(scope, it, call, run) }
            val quiet = name in editTools
            val owner = if (run == null) request else null // Resolve known runs only after checking for duplicate admissions.
            val nested = if (name == "delegate_task" && !guarded) delegated(row, true, at, run, owner) else emptyList()
            for (child in nested) {
                child.delegation?.let { id ->
                    slotByDelegation[id] = if (id in slotByDelegation) -1 else slots.size
                }
                slots.add(child)
            }
            val approved = when {
                nested.isNotEmpty() -> nested.joinToString("\n\n") { child ->
                    listOf(child.assignment, child.status.label, child.report).filter(String::isNotEmpty).joinToString("\n")
                }.take(16384)
                name in setOf("message_agent", "send_bot_message", "delegate_task") -> ""
                !projected && name in setOf("exec", "terminal", "shell", "execute_code", "bash") -> ""
                else -> safeBody(raw)
            }
            val step = item(if (quiet) UpdateKind.Files else UpdateKind.Tool, toolCaption(name), approved, ref,
                failed, row.bool("truncated") == true || raw.length > 16384)
            if (run != null && (failed || !guarded)) timeline.getOrPut(run) { mutableListOf() }.add(step)
            if (failed || restricted || nested.any { it.status == HelperStatus.Failed || it.status == HelperStatus.Timeout } ||
                (raw.isEmpty() && result == null && !row.has("is_error") && !row.has("display_payload_ref"))) return barrier
            if (name == "message_agent" || name == "send_bot_message") {
                val args = if (projected) null else row.record("args")?.takeUnless { it.isPrivate() }
                val target = args?.words("target", 100).orEmpty()
                val words = if (projected) safeBody(raw) else ""
                if (target.isEmpty()) return barrier
                return small(step.copy(kind = UpdateKind.Outgoing, title = "To $target", body = words),
                    replace = false, bot = target)
            }
            return small(step, replace = !quiet && approved.isNotEmpty() && name != "delegate_task")
        }
        if (guarded || (projected && raw.isEmpty())) {
            request = null
            return barrier
        }
        if (role == "assistant" && kind in normalReply) {
            val text = safeBody(raw)
            if (run != null) {
                val comments = row.optJSONArray("display_commentary")
                if (comments != null) for (j in 0 until minOf(comments.length(), 32)) {
                    val words = publicWords(comments.opt(j) as? String, 4096)
                    if (words.isNotEmpty() && words != text) {
                        timeline.getOrPut(run) { mutableListOf() }.add(
                            item(UpdateKind.Note, "Note", words).copy(key = "$key:commentary:$j")
                        )
                    }
                }
            }
            request = null
            if (live || text.isEmpty() || text.length >= 600 || direct.containsMatchIn(text) ||
                row.has("tool_calls") || row.has("author") || row.has("sender_id")) return barrier
            return Projected(Lane.Answer, item(UpdateKind.Interim, "Bot update", text))
        }
        if (role !in setOf("user", "system", "assistant")) return barrier
        if (kind in setOf("model_switch", "personality_switch", "model_fallback")) {
            val title = when (kind) {
                "model_switch" -> "Model changed"
                "personality_switch" -> "Personality changed"
                else -> "Model fallback"
            }
            return small(item(UpdateKind.Note, title, label), replace = label.isNotEmpty())
        }
        if (kind == "scheduled_wake" || kind == "loop_wakeup") {
            request = null
            return small(item(UpdateKind.Scheduled, label.ifBlank { "Scheduled check" }), false, trigger = true)
        }
        if (role == "assistant") return barrier
        val automatic = kind in setOf("internal_notification", "async_delegation_complete", "process_complete")
        // Never recast an ordinary person's quotation as a helper or a Bot message.
        if (role == "user" && kind in normalPerson) {
            request = stable
            if (run != null && stable != null && requests.put(run, stable)?.let { it != stable } == true) conflicts.add(run)
            return barrier
        }
        if (!automatic || raw.isEmpty()) {
            request = null
            return barrier
        }
        val scheduled = cron.find(raw)
        if (scheduled != null) {
            request = null
            val title = publicWords(scheduled.groupValues.drop(1).firstOrNull(String::isNotEmpty), 160)
            val body = safeBody(raw.substring(scheduled.range.last + 1)
                .replace(Regex("""^\(job_id: [^)\n]*\)\s*"""), "").trimStart('-', '\n', ' ')
                .substringBefore("\nTo stop or manage this job").substringBefore("\nNote: The agent cannot see"))
            if (title.isEmpty() || body.isEmpty() || '?' in body || '？' in body) return barrier
            return small(item(UpdateKind.Scheduled, title, body), false,
                Normalizer.normalize(title, Normalizer.Form.NFKC).lowercase(Locale.ROOT).replace(duplicateTitleSpace, " "),
                trigger = true)
        }
        val from = incoming.matchEntire(raw)
        if (from != null) {
            request = null
            val sender = publicWords(from.groupValues[1].ifBlank { from.groupValues[2] }, 100)
            val body = safeBody(from.groupValues[3])
            if (sender.isEmpty() || body.isEmpty() || '?' in body || '？' in body) return barrier
            return small(item(UpdateKind.Incoming, "From $sender", body), false, bot = sender)
        }
        if (raw.contains("bot_mode_dm.py") && raw.contains("--run-delivery")) {
            request = null
            val output = raw.substringAfter("\nOutput:", "").substringBefore("\n]").trim()
            val parsed = parsedRecord(output) ?: return barrier
            val sender = publicWords(deliveryTarget.find(raw)?.groupValues?.get(1), 100)
            val reply = parsed.publicField("reply", 16384)
            if (parsed.hasFailure() || sender.isEmpty() || reply.isEmpty()) return barrier
            return small(item(UpdateKind.Incoming, "From $sender", reply), false, bot = sender)
        }
        val process = kind == "process_complete" || raw.startsWith("[IMPORTANT:")
        val helper = kind == "async_delegation_complete" || raw.startsWith("[ASYNC DELEGATION")
        val body = if (helper || process) reportBody(raw) else if (projected) safeBody(raw) else label
        val failed = failWords.containsMatchIn(label + " " + raw.lineSequence().firstOrNull().orEmpty()) ||
            (meta?.opt("exit_code") as? Number)?.toDouble()?.let { it != 0.0 } == true || raw.contains("--- ✗ TASK") ||
            raw.contains("--- ⚠ TASK") || raw.contains("--- ERROR ---") || raw.contains("\nStatus: failed")
        if (failed || body.isEmpty() || '?' in body || '？' in body) {
            request = null
            return barrier
        }
        val update = when {
            process -> item(UpdateKind.Background, "Background task finished", body)
            helper -> {
                val id = delegationId.find(raw)?.groupValues?.get(1)
                val slot = id?.let(slotByDelegation::get)?.takeIf { it >= 0 }
                if (slot != null) {
                    val previous = slots[slot]
                    if (previous.status == HelperStatus.Dispatched || previous.status == HelperStatus.Unknown) {
                        slots[slot] = previous.copy(status = HelperStatus.Done, report = body, endedMillis = at)
                    }
                } else request = null
                val count = meta?.whole("task_count")?.takeIf { it in 2..1000 }
                item(UpdateKind.Helper, label.ifBlank { count?.let { "$it helpers finished" } ?: "Helper finished" }, body)
            }
            else -> {
                request = null
                item(UpdateKind.Note, "Background update", body)
            }
        }
        return small(update, replace = (process || helper) && raw.length <= 16384, trigger = !process && !helper)
    }

    for (i in 0 until source.length()) {
        val row = source.optJSONObject(i)
        val projection = if (row == null) barrier else project(row, i)
        val time = projection.item?.atMillis ?: row?.instant("timestamp")
        val day = time?.let { Instant.ofEpochMilli(it).atZone(zone).toLocalDate().toEpochDay() }
        if (day != null && previousDay != null && previousDay != day && projection.lane != Lane.Skip) rows.add(barrier)
        if (day != null && projection.lane != Lane.Skip) previousDay = day
        rows.add(projection)
    }
    return SavedHistory(groupUpdates(rows), timeline.mapValues { it.value.toList() }, slots, requests - conflicts)
}

private fun groupUpdates(rows: List<Projected>): List<SavedGroup> {
    val folded = mutableSetOf<Int>()
    fun earlierJob(index: Int): String? {
        for (j in index - 1 downTo maxOf(0, index - 8)) {
            val row = rows[j]
            if (row.job != null) return row.job
            if (row.lane == Lane.Boundary || row.lane == Lane.Answer || row.trigger || row.talk) break
        }
        return null
    }
    fun superseded(index: Int, job: String): Boolean {
        var newer = false
        for (j in index + 1..minOf(rows.lastIndex, index + 160)) {
            val row = rows[j]
            when {
                row.lane == Lane.Boundary || row.talk -> return false
                row.job == job -> newer = true
                row.trigger -> return false
                row.lane == Lane.Answer -> return newer
            }
        }
        return false
    }
    // Keep answers to the person. Fold a short interim only between two completed
    // deliveries with a later answer. Never guess the recipient from a display name.
    fun betweenReplies(index: Int): Boolean {
        var started = false
        for (j in index - 1 downTo maxOf(0, index - 160)) {
            val row = rows[j]
            if (row.lane == Lane.Boundary || row.trigger) break
            if (row.talk) {
                started = true
                break
            }
        }
        if (!started) return false
        var moreWork = false
        for (j in index + 1..minOf(rows.lastIndex, index + 160)) {
            val row = rows[j]
            if (row.lane == Lane.Boundary || row.trigger) return false
            if (row.talk) moreWork = true
            if (moreWork && row.lane == Lane.Answer) return true
        }
        return false
    }
    for (index in rows.indices) {
        if (rows[index].lane != Lane.Answer) continue
        val job = earlierJob(index)
        if (if (job == null) betweenReplies(index) else superseded(index, job)) folded.add(index)
    }
    val groups = mutableListOf<SavedGroup>()
    val current = mutableListOf<Projected>()
    var hasTalk = false
    var hasTrigger = false
    var currentJob: String? = null
    fun finish() {
        if (current.isEmpty()) return
        val members = current.mapNotNull { it.item }
        val bots = current.mapNotNull { it.bot }.distinct()
        val job = current.mapNotNull { it.job }.distinct().singleOrNull()
        val reports = members.count { it.kind == UpdateKind.Helper }
        // Ordinary tool-only runs already have a home in the parent chat.
        if (members.any { it.kind !in setOf(UpdateKind.Tool, UpdateKind.Files, UpdateKind.Interim) }) {
            val title = when {
                members.size == 1 -> members.first().title
                bots.isNotEmpty() -> "With " + bots.take(3).joinToString(", ")
                job != null -> current.first { it.job == job }.item?.title ?: "Scheduled updates"
                reports > 1 -> "$reports helper reports"
                reports == 1 -> "Helper report"
                else -> "Updates"
            }
            groups.add(SavedGroup(members.first().key, title, members, current.all { it.replace }))
        }
        current.clear()
        hasTalk = false
        hasTrigger = false
        currentJob = null
    }
    for ((index, row) in rows.withIndex()) {
        when {
            row.lane == Lane.Skip -> continue
            row.lane == Lane.Small || index in folded -> {
                if (row.trigger && (hasTalk || hasTrigger && currentJob != row.job)) finish()
                if (row.trigger) {
                    hasTrigger = true
                    currentJob = row.job
                }
                if (row.talk) hasTalk = true
                current.add(row)
            }
            else -> finish()
        }
    }
    finish()
    return groups
}
