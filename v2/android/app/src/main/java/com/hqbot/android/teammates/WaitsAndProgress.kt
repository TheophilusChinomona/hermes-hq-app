package com.hqbot.android.teammates

import org.json.JSONObject

private val failureWords = mapOf(
    "cancelled" to "Cancelled", "unknown_outcome" to "Outcome unknown",
    "provider_auth_or_access" to "Provider denied access", "provider_quota_limit" to "Provider out of credits",
    "provider_rate_limit" to "Provider rate limit", "provider_server_error" to "Provider unavailable",
    "missing_config" to "No model configured", "model_unavailable" to "Model unavailable",
    "context_overflow" to "Context limit reached", "runtime_offline" to "Teammate offline",
    "queued_expired" to "Never picked up", "delivery_timeout" to "Timed out", "agent_blocked" to "Blocked",
)

internal fun teammateWaits(
    result: JSONObject, scope: TeammateScope, now: Long,
): List<TeammateWait>? {
    if (!scope.mainChat || result.str("sender") != scope.profile || result.isPrivate() || result.has("display_content") ||
        !result.matchesScope(scope)) return null
    val list = result.optJSONArray("deliveries") ?: return null
    val rows = linkedMapOf<String, TeammateWait>()
    val ambiguous = mutableSetOf<String>()
    for (item in list.objects(256)) {
        if (item.isPrivate() || !item.matchesScope(scope)) continue
        val id = item.id("delivery_id") ?: continue
        val target = item.id("target", 256) ?: continue
        if (target.equals(scope.profile, true)) continue
        val status = WaitStatus.entries.firstOrNull { it.wire == item.str("state") } ?: continue
        val since = item.instant("since")
        if (since != null && now - since >= 86_400_000L) continue
        val reason = item.str("reason")
        val detail = when (status) {
            WaitStatus.Queued -> "Queued"
            WaitStatus.Claimed -> "Picked up"
            WaitStatus.Working -> "Working"
            WaitStatus.Waiting -> if (item.str("waiting_on") == "clarify") "Question for you" else "Approval needed"
            WaitStatus.Failed -> failureWords[reason] ?: "Failed"
        }
        val row = TeammateWait(
            id, target, item.words("target_handle", 100).ifBlank { publicWords(target, 100) }.ifBlank { "Teammate" },
            status, detail, item.publicField("preview", 1500), since,
            status == WaitStatus.Failed && reason == "cancelled",
            status == WaitStatus.Failed && reason == "unknown_outcome",
        )
        val old = rows[id]
        if (old != null && old != row) ambiguous.add(id)
        rows[id] = row
    }
    return rows.values.filterNot { it.id in ambiguous }.sortedByDescending { it.attention }
}

internal fun TeammateLocal.remember(rows: List<TeammateWait>): TeammateLocal {
    val changed = rows.map { DismissedWait(it.id, it.status) }
    val ids = changed.mapTo(mutableSetOf()) { it.id }
    return copy(waits = (waits.filterNot { it.id in ids } + changed).takeLast(256))
}

internal fun List<TeammateWait>.visible(local: TeammateLocal, now: Long): List<TeammateWait> {
    val hidden = local.waits.associate { it.id to it.state }
    return filter { hidden[it.id] != it.status && (it.sinceMillis == null || now - it.sinceMillis < 86_400_000L) }
}

internal fun List<TeammateWait>.waitLabel(): String {
    val waiting = count { it.status == WaitStatus.Waiting }
    val failed = count { it.status == WaitStatus.Failed && !it.cancelled }
    return when {
        waiting == 1 -> "Teammate needs you"
        waiting > 1 -> "$waiting teammates need you"
        failed == 1 -> "Teammate failed"
        failed > 1 -> "$failed teammates failed"
        isNotEmpty() && all { it.cancelled } -> if (size == 1) "Teammate cancelled" else "$size teammates cancelled"
        else -> if (size == 1) "1 teammate" else "$size teammates"
    }
}

private val checkItem = Regex("""^(?:[-+*]\s*)?\[([xX ])]\s+(.+)$""")

internal fun planNotes(value: String, steps: List<PlanStep>): String {
    val shown = steps.mapTo(mutableSetOf()) { it.title }
    return value.lineSequence().mapNotNull { raw ->
        val line = raw.trim().replace("**", "").replace("__", "")
        val check = checkItem.matchEntire(line)
        when {
            check != null -> {
                val label = check.groupValues[2].trim()
                if (label in shown) null else (if (check.groupValues[1] == " ") "☐ " else "☑ ") + label
            }
            line.startsWith('#') -> line.trimStart('#', ' ')
            line.isNotEmpty() -> line
            else -> null
        }
    }.joinToString("\n")
}

private data class StepNode(val id: String?, val parent: String?, val step: PlanStep)

private fun JSONObject.nodeId(key: String): String? = id(key) ?: whole(key)?.toString()

/** Preserve gateway order among siblings. Dangling parents and cycles cannot hide work. */
private fun ordered(nodes: List<StepNode>): List<PlanStep> {
    val unique = nodes.mapNotNull { it.id }.groupingBy { it }.eachCount().filterValues { it == 1 }.keys
    val children = linkedMapOf<String?, MutableList<Int>>()
    for ((index, node) in nodes.withIndex()) {
        val parent = node.parent?.takeIf { it != node.id && it in unique }
        children.getOrPut(parent) { mutableListOf() }.add(index)
    }
    val seen = mutableSetOf<Int>()
    val stack = ArrayDeque<Pair<Int, Int>>()
    for (i in children[null].orEmpty().asReversed()) stack.addLast(i to 0)
    return buildList {
        while (stack.isNotEmpty()) {
            val (i, depth) = stack.removeLast()
            if (!seen.add(i)) continue
            val node = nodes[i]
            add(node.step.copy(depth = depth))
            if (node.id != null && node.id in unique) {
                for (j in children[node.id].orEmpty().asReversed()) stack.addLast(j to depth + 1)
            }
        }
        for ((i, node) in nodes.withIndex()) if (i !in seen) add(node.step)
    }
}

internal data class PlanRead(val revision: Long, val card: TaskProgress?, val fromTool: Boolean = false)

/** Null means unusable. An empty, positively versioned list can clear the previous plan. */
internal fun readPlan(
    raw: JSONObject, scope: TeammateScope, run: String? = null, fromTool: Boolean = false,
): PlanRead? {
    if (raw.isPrivate() || raw.has("display_content") || !raw.matchesScope(scope)) return null
    val claw = scope.gateway == TeammateGateway.OpenClaw
    val rev = raw.whole("revision") ?: if (claw && !raw.has("revision")) 1L else return null
    if (claw && raw.has("sessionKey") && raw.str("sessionKey") != scope.sessionId) return null
    val key = if (claw) "steps" else "todos"
    val array = raw.optJSONArray(key)
    if ((array == null && (!claw || raw.has(key))) || (array?.length() ?: 0) > 1024) return null
    val ownRun = if (claw) null else raw.id("admission_id")
    if (!claw && raw.has("admission_id") && !raw.isNull("admission_id") && ownRun == null) return null
    if (run != null && (!run.usable() || ownRun != null && run != ownRun)) return null
    val rows = array?.objects(1024).orEmpty().mapNotNull { item ->
        if (item.isPrivate() || !item.matchesScope(scope)) return@mapNotNull null
        val keys = if (claw) listOf("step") else listOf("content", "step", "title", "text")
        val title = if (item.has("display_content")) publicWords(item.displayText()) else
            keys.firstNotNullOfOrNull { item.words(it).takeIf(String::isNotBlank) }.orEmpty()
        if (title.isBlank()) return@mapNotNull null
        val state = when (item.str("status")) {
            "completed" -> PlanStatus.Completed
            "in_progress" -> PlanStatus.Active
            "cancelled", "canceled" -> PlanStatus.Cancelled
            "pending", null -> PlanStatus.Pending
            else -> PlanStatus.Unknown
        }
        val note = if (claw || item.has("display_content")) "" else
            item.words(if (item.has("note")) "note" else "notes")
        StepNode(if (claw) null else item.nodeId("id"), if (claw) null else item.nodeId("parent"),
            PlanStep(title, state, note))
    }
    if (rows.isEmpty() && (array?.length() ?: 0) > 0) return null
    val steps = ordered(rows)
    // A tool.complete summary describes the tool, not the plan.
    val summary = if (claw || fromTool) "" else raw.words("summary", 3000)
    val notes = if (fromTool) "" else planNotes(
        raw.words(if (raw.has("markdown") || claw) "markdown" else "notes", 16384), steps,
    )
    if (summary.isEmpty() && notes.isEmpty() && steps.isEmpty()) {
        return if (rev == 0L) null else PlanRead(rev, null)
    }
    val updated = if (claw) raw.whole("updatedAt")?.takeIf { it in 1L..253402300799999L }
        else raw.instant("updated_at") ?: raw.instant("updatedAt")
    return PlanRead(rev, TaskProgress(rev, if (claw) null else ownRun ?: run, summary, steps, notes, updated), fromTool)
}
