package com.hqbot.android.teammates

import org.json.JSONObject

internal val helperEvents = setOf(
    "subagent.spawn_requested", "subagent.start", "subagent.tool", "subagent.progress", "subagent.complete",
)

internal fun helperStatus(value: String?): HelperStatus = when (value) {
    "running" -> HelperStatus.Running
    "queued" -> HelperStatus.Queued
    "dispatched" -> HelperStatus.Dispatched
    "completed", "ok", "success" -> HelperStatus.Done
    "interrupted", "cancelled", "canceled", "incomplete" -> HelperStatus.Stopped
    "timeout", "timed_out" -> HelperStatus.Timeout
    "failed", "error", "rejected", "stalled", "failure" -> HelperStatus.Failed
    else -> HelperStatus.Unknown
}

private fun JSONObject.childId() = id("subagent_id")?.takeUnless {
    it.startsWith("delegate-tool:") || it.startsWith("delegation:") || it.startsWith("saved:")
}

private fun JSONObject.signature(child: String): HelperIdentity? {
    if (has("display_content") && displayText().isBlank()) return null
    val goal = words("goal", 8192)
    val start = instant("started_at")
    val delegation = id("delegation_id")
    val session = id("child_session_id")
    if (goal.isBlank() && start == null && delegation == null && session == null) return null
    if (str("goal")?.trim()?.let { it != goal } == true) return null
    if (has("started_at") && !isNull("started_at") && start == null) return null
    for (key in listOf("parent_id", "delegation_id", "child_session_id")) {
        if (has(key) && !isNull(key) && str(key) != "" && id(key) == null) return null
    }
    return HelperIdentity(child, start, delegation, session, id("parent_id"), goal, words("model", 128))
}

private fun String.extendsGoal(other: String): Boolean {
    if (other == this || isEmpty() || other.isEmpty()) return true
    val prefix = when {
        other.endsWith("…") -> other.dropLast(1)
        other.endsWith("...") -> other.dropLast(3)
        else -> return false
    }
    return prefix.isNotBlank() && startsWith(prefix)
}

/** Events may omit fields present on a roster. Conflicting evidence can never grant control. */
private fun HelperIdentity?.conflicts(with: HelperIdentity?): Boolean {
    if (this == null || with == null) return false
    return id != with.id || (start != null && with.start != null && start != with.start) ||
        (delegation != null && with.delegation != null && delegation != with.delegation) ||
        (childSession != null && with.childSession != null && childSession != with.childSession) ||
        (parent != null && with.parent != null && parent != with.parent) ||
        (!goal.extendsGoal(with.goal) && !with.goal.extendsGoal(goal))
}

private fun HelperIdentity?.including(next: HelperIdentity?): HelperIdentity? {
    if (this == null || next == null) return this ?: next
    return copy(start = start ?: next.start, delegation = delegation ?: next.delegation,
        childSession = childSession ?: next.childSession, parent = parent ?: next.parent,
        goal = if (goal.length > next.goal.length) goal else next.goal, model = model.ifEmpty { next.model })
}

private fun JSONObject.fileNames(key: String, written: Boolean): List<HelperFile> {
    val files = optJSONArray(key) ?: return emptyList()
    return (0 until minOf(100, files.length())).mapNotNull {
        val raw = files.opt(it) as? String ?: return@mapNotNull null
        if (raw.contains("://") || raw.contains("transcript", true)) return@mapNotNull null
        val name = publicWords(raw.substringAfterLast('/').substringAfterLast('\\'), 180)
        if (name.isBlank() || name == "." || name == "..") null else HelperFile(name, written)
    }
}

private fun JSONObject.stepPreview(tool: String?, key: String): String {
    // A terminal preview can be the entire command. Only its action belongs here.
    if (tool in setOf("terminal", "exec", "execute_code", "shell", "bash", "delegate_task", "clarify",
            "message_agent", "send_message", "send_bot_message")) return ""
    val preview = publicField(key, 600)
    return when {
        preview.startsWith('{') || preview.startsWith('[') -> ""
        tool in setOf("read", "read_file", "write", "write_file", "edit_file", "edit", "patch") ->
            preview.substringAfterLast('/').substringAfterLast('\\')
        else -> preview
    }
}

private fun JSONObject.newSteps(type: String, at: Long): List<HelperStep> = buildList {
    if (!has("display_content")) {
        for (row in optJSONArray("output_tail")?.objects(24).orEmpty()) {
            if (row.isPrivate()) continue
            val tool = row.id("tool", 100)
            val preview = row.stepPreview(tool, "preview")
            if (tool != null || preview.isNotEmpty()) {
                add(HelperStep(toolCaption(tool), preview, at, row.bool("is_error") == true))
            }
        }
    }
    when (type) {
        "subagent.tool" -> {
            val tool = id("tool_name", 100)
            val key = if (has("tool_preview")) "tool_preview" else "text"
            add(HelperStep(toolCaption(tool), stepPreview(tool, key), at, bool("error") == true))
        }
        "subagent.progress" -> {
            val text = publicField("text", 1000)
            if (text.isNotBlank()) add(HelperStep("Progress", text, at))
        }
    }
}

private fun addSteps(previous: List<HelperStep>, incoming: List<HelperStep>): List<HelperStep> {
    if (incoming.isEmpty()) return previous
    val next = previous.toMutableList()
    // Completions can repeat the recent tool stream. Match the longest overlapping suffix.
    fun same(a: HelperStep, b: HelperStep) =
        a.title == b.title && a.detail == b.detail && a.failed == b.failed
    val overlap = (minOf(previous.size, incoming.size) downTo 1).firstOrNull { n ->
        (0 until n).all { i -> same(previous[previous.size - n + i], incoming[i]) }
    } ?: 0
    next.addAll(incoming.drop(overlap))
    return next.takeLast(100)
}

/** A parsed list is all-or-nothing for controls. Duplicate identities cannot authorize a change. */
internal class HelperRoster private constructor(
    val children: Map<String, JSONObject>, val failed: List<JSONObject>,
) {
    companion object {
        fun parse(reply: JSONObject, scope: TeammateScope): HelperRoster? {
            val list = reply.optJSONArray("subagents") ?: if (!reply.has("subagents") &&
                reply.optJSONArray("delegations") != null) org.json.JSONArray() else return null
            if (list.length() > 512 || !reply.matchesScope(scope) || reply.isPrivate() ||
                reply.has("display_content")) return null
            val children = linkedMapOf<String, JSONObject>()
            for (i in 0 until list.length()) {
                val row = list.optJSONObject(i) ?: return null
                if (row.isPrivate() || !row.matchesScope(scope)) return null
                val id = row.childId() ?: return null
                if (id == scope.runtimeId || id == scope.sessionId || children.put(id, row) != null) return null
            }
            return HelperRoster(children, reply.optJSONArray("delegations")?.objects(100).orEmpty()
                .filter { !it.isPrivate() && it.matchesScope(scope) })
        }
    }
}

/** Mutated only inside the owning controller's lock. */
internal class HelperBook {
    private val rows = linkedMapOf<String, HelperRun>()
    private val retired = mutableSetOf<String>()
    private val conflicted = mutableSetOf<String>()
    private var nextNumber = 1
    private var nativeSeen = false
    var version: Long = 0L
        private set
    fun values(): List<HelperRun> = rows.values.toList()
    fun find(id: String) = rows[id]

    fun clear() {
        rows.clear()
        retired.clear()
        conflicted.clear()
        version++
    }

    fun startTurn(keep: Set<String>) {
        nativeSeen = false
        val completed = rows.values.filter { !it.status.live && it.id !in keep }
        retired.addAll(completed.filter { it.status.terminal || it.settled }.map { it.id })
        for (row in completed) rows.remove(row.id)
        version++
    }

    fun endTurn() {
        if (rows.entries.removeAll { it.value.callId != null && it.value.status.live }) version++
    }

    fun event(event: TeammateEvent, now: Long) {
        val p = event.payload
        val type = event.type
        if (p.isPrivate()) return
        if (type == "tool.progress" && p.str("name") == "delegate_task") {
            val call = p.id("tool_id") ?: return
            val row = rows.values.singleOrNull { it.callId == call && !it.settled && it.runId == event.runId } ?: return
            val detail = p.publicField("message", 1000)
            if (detail.isNotBlank()) {
                rows[row.id] = row.copy(steps = addSteps(row.steps, listOf(HelperStep("Progress", detail, now))))
            }
            return
        }
        if (type in setOf("tool.start", "tool.complete") && p.str("name") == "delegate_task") {
            if (nativeSeen) return
            for (child in delegated(p, type == "tool.complete", now, event.runId)) {
                val old = rows[child.id]
                if (old?.settled == true || child.id in retired) continue
                rows[child.id] = child.copy(
                    assignment = if (child.assignment == "Delegated task" && old != null)
                        old.assignment else child.assignment,
                    startedMillis = old?.startedMillis ?: child.startedMillis,
                    requestedRoute = child.requestedRoute.ifBlank { old?.requestedRoute.orEmpty() },
                    steps = old?.steps.orEmpty(),
                    runId = old?.runId ?: child.runId,
                )
                version++
            }
            return
        }
        if (type !in helperEvents) return
        val id = p.childId() ?: return
        if (id in retired || id == event.scope.sessionId || id == event.scope.runtimeId) return
        val old = rows[id]
        if (old?.settled == true || (old?.status?.terminal == true && type != "subagent.complete")) return
        if (old == null && type !in setOf("subagent.start", "subagent.spawn_requested", "subagent.complete")) return
        if (old?.status == HelperStatus.Inactive && type !in setOf("subagent.start", "subagent.complete")) return
        if (!nativeSeen) {
            rows.entries.removeAll { it.value.callId != null }
            nativeSeen = true
        }
        val done = type == "subagent.complete"
        val wire = helperStatus(p.str("status"))
        val status = when {
            done -> wire.takeIf { it.terminal } ?: HelperStatus.Failed
            wire.terminal -> wire
            type == "subagent.spawn_requested" && old?.status == HelperStatus.Running -> old.status
            type == "subagent.spawn_requested" -> HelperStatus.Queued
            type == "subagent.start" -> if (wire == HelperStatus.Queued) wire else HelperStatus.Running
            else -> old?.status ?: HelperStatus.Unknown
        }
        val duration = p.duration("duration_seconds")
        val start = old?.startedMillis ?: p.instant("started_at") ?: if (done) duration?.let { now - it } else now
        val count = p.whole("tool_count")?.coerceAtMost(1_000_000)?.toInt()
        val oldCount = old?.tools ?: 0
        val delegation = p.id("delegation_id")
        val index = p.whole("task_index")?.takeIf { it < 10000 }?.toInt()
        val observed = p.signature(id)
        val assignment = if (p.has("display_content")) "" else p.words("goal", 8192)
        val base = old ?: HelperRun(id, assignment.ifBlank { "Delegated task" }, status, start, number = nextNumber++)
        if (base.identity.conflicts(observed) || base.observed.conflicts(observed) ||
            base.delegation != null && delegation != null && base.delegation != delegation ||
            base.taskIndex != null && index != null && base.taskIndex != index ||
            base.runId != null && event.runId != null && base.runId != event.runId) {
            conflicted.add(id)
            rows[id] = base.copy(verified = false, acceptsGuidance = false)
            version++
            return
        }
        val route = p.record("route")?.takeUnless { it.isPrivate() || p.has("display_content") }
        val summary = if (done) p.publicField("summary", 16384) else ""
        val next = base.copy(
            assignment = if (base.assignment == "Delegated task" || assignment.length > base.assignment.length)
                assignment.ifBlank { base.assignment } else base.assignment,
            observed = base.observed.including(observed),
            status = status, startedMillis = start,
            endedMillis = if (status.terminal) duration?.let { d -> start?.plus(d) } ?: now else null,
            model = p.words("model", 128).ifBlank { base.model },
            route = p.words("route_label", 128).ifBlank { route?.words("label", 128).orEmpty().ifBlank { base.route } },
            refused = base.refused || route?.bool("refused") == true,
            fallback = base.fallback || route?.bool("fallback_activated") == true,
            tools = maxOf(oldCount, count ?: if (type == "subagent.tool") oldCount + 1 else 0),
            steps = addSteps(base.steps, p.newSteps(type, now)),
            files = if (p.has("display_content")) base.files else
                (base.files + p.fileNames("files_read", false) + p.fileNames("files_written", true))
                .distinct().takeLast(100),
            report = summary.ifBlank { base.report },
            acceptsGuidance = status.live && base.acceptsGuidance && p.bool("accepting_steer") != false,
            verified = status.live && base.verified && id !in conflicted,
            runId = base.runId ?: event.runId, delegation = delegation ?: base.delegation,
            taskIndex = index ?: base.taskIndex, settled = done, missing = 0,
        )
        rows[id] = next
        // Tool progress is frequent. Preserve it while a roster read is in flight.
        // Invalidate that read only for evidence that could change who is controllable.
        if (old == null || base.status != next.status || base.observed != next.observed ||
            base.verified != next.verified || base.acceptsGuidance != next.acceptsGuidance ||
            base.assignment != next.assignment || base.refused != next.refused ||
            base.delegation != next.delegation || base.taskIndex != next.taskIndex ||
            base.settled != next.settled || base.runId != next.runId || base.missing != next.missing) version++
    }

    fun reconcile(roster: HelperRoster, now: Long) {
        if (roster.children.isNotEmpty()) {
            nativeSeen = true
            rows.entries.removeAll { it.value.callId != null }
        }
        for ((id, row) in rows.toMap()) {
            if (!row.status.live || id in roster.children || row.callId != null) continue
            // Keep the first missed row visible, but remove controls immediately.
            val absent = row.missing + 1
            rows[id] = row.copy(
                status = if (absent >= 2) HelperStatus.Inactive else row.status,
                endedMillis = if (absent >= 2) now else null,
                verified = false, acceptsGuidance = false, missing = absent,
            )
        }
        for ((id, child) in roster.children) {
            val old = rows[id]
            if (id in retired || old?.settled == true || old?.status?.terminal == true) continue
            val identity = child.signature(id)
            val status = helperStatus(child.str("status"))
            val start = child.instant("started_at") ?: old?.startedMillis
            val name = if (child.has("display_content")) "" else child.words("goal", 8192)
            val base = old ?: HelperRun(id, name.ifBlank { "Delegated task" }, status, start, number = nextNumber++)
            if (base.identity != null && identity != null && base.identity != identity ||
                base.observed.conflicts(identity) ||
                base.delegation != null && identity?.delegation != null && base.delegation != identity.delegation) {
                conflicted.add(id)
                rows[id] = base.copy(verified = false, acceptsGuidance = false, status = HelperStatus.Unknown)
                continue
            }
            val verified = identity != null && status.live && id !in conflicted &&
                !child.has("display_content") && (name.isNotBlank() || base.assignment != "Delegated task") &&
                name != HIDDEN_TEXT && base.assignment != HIDDEN_TEXT
            val count = child.whole("tool_count")?.coerceAtMost(1_000_000)?.toInt() ?: 0
            val tool = child.id("last_tool", 100)
            val steps = if (tool != null && (base.steps.isEmpty() || count > base.tools)) {
                addSteps(base.steps, listOf(HelperStep(toolCaption(tool), "", if (old == null) start else now)))
            } else base.steps
            rows[id] = base.copy(
                assignment = if (base.assignment == "Delegated task" || name.length > base.assignment.length)
                    name.ifBlank { base.assignment } else base.assignment,
                status = status, startedMillis = start, endedMillis = if (status.terminal) now else null,
                model = child.words("model", 128).ifBlank { base.model },
                tools = maxOf(base.tools, count), steps = steps, missing = 0,
                identity = identity ?: base.identity, observed = base.observed.including(identity),
                delegation = child.id("delegation_id") ?: base.delegation,
                verified = verified, acceptsGuidance = verified && child.bool("accepting_steer") == true,
            )
        }
        for (failure in roster.failed) {
            val delegation = failure.id("delegation_id") ?: continue
            val index = failure.whole("task_index")?.takeIf { it < 10000 }?.toInt() ?: 0
            val id = "delegation:$delegation:$index"
            if (id in retired || rows.values.any {
                    it.id == id || it.delegation == delegation && (it.taskIndex ?: 0) == index
                }) continue
            val status = helperStatus(failure.str("status")).takeIf { it.terminal } ?: HelperStatus.Failed
            rows[id] = HelperRun(
                id, failure.words("goal", 8192).ifBlank { "Delegated task" }, status,
                failure.instant("dispatched_at"), failure.instant("completed_at"),
                delegation = delegation, taskIndex = index, settled = true,
            )
        }
        version++
    }

    fun unverify() {
        for ((id, child) in rows.toMap()) {
            if (child.verified) rows[id] = child.copy(verified = false, acceptsGuidance = false)
        }
        version++
    }

    fun setOutput(id: String, text: String, truncated: Boolean) {
        val row = rows[id] ?: return
        if (row.status.live) rows[id] = row.copy(output = text, shortened = truncated)
    }

    fun inactive(id: String, now: Long) {
        val row = rows[id] ?: return
        if (!row.status.live) return
        rows[id] = row.copy(status = HelperStatus.Inactive, endedMillis = now,
            verified = false, acceptsGuidance = false)
        version++
    }
}
