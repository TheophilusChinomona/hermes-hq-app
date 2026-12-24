package com.hqbot.android.teammates

import org.json.JSONObject

/** Reconstructed delegate_task rows are evidence of work only. Never give them a gateway id. */
internal fun delegated(
    p: JSONObject, complete: Boolean, at: Long?, runId: String?, requestKey: String? = null,
): List<HelperRun> {
    if (p.isPrivate() || p.str("name") != "delegate_task") return emptyList()
    val call = p.id("tool_id") ?: p.id("tool_call_id") ?: return emptyList()
    val projected = p.has("display_content")
    if (projected && p.displayText().isBlank()) return emptyList()
    val result = when {
        projected -> p.record("display_content")
        p.has("result") -> p.record("result")
        p.has("text") -> p.record("text")
        else -> p.record("content")
    }
    if (result?.isPrivate() == true || result?.has("display_content") == true) return emptyList()
    val args = if (projected) null else p.record("args")?.takeUnless { it.isPrivate() || it.has("display_content") }
    val tasks = args?.optJSONArray("tasks")
    val goals = result?.optJSONArray("goals")
    val indexed = linkedMapOf<Int, JSONObject>()
    val ambiguous = mutableSetOf<Int>()
    val entries = result?.optJSONArray("results")
    if (entries != null) for (i in 0 until minOf(entries.length(), 16)) {
        val item = entries.optJSONObject(i) ?: continue
        val idx = if (item.has("task_index")) {
            item.whole("task_index")?.takeIf { it < 16 }?.toInt() ?: continue
        } else i
        if (item.isPrivate() || item.has("display_content") && item.displayText().isBlank()) {
            ambiguous.add(idx)
            continue
        }
        if (indexed.put(idx, item) != null) ambiguous.add(idx)
    }
    val indices = sortedSetOf<Int>()
    indices.addAll(0 until minOf(16, tasks?.length() ?: 0))
    indices.addAll(0 until minOf(16, goals?.length() ?: 0))
    indices.addAll(indexed.keys)
    if (indices.isEmpty() && (args?.has("goal") == true || result?.has("summary") == true ||
            complete && !projected && p.has("summary"))) indices.add(0)
    val count = indices.size
    val failed = p.bool("is_error") == true || p.bool("error") == true || result?.bool("ok") == false ||
        !result?.str("error").isNullOrBlank() || result?.str("status") in setOf("failed", "error", "timeout")
    return indices.mapNotNull { i ->
        if (i in ambiguous) return@mapNotNull null
        val task = if (tasks == null || tasks.length() == 0) args else tasks.optJSONObject(i)
        if (task?.isPrivate() == true || task?.has("display_content") == true) return@mapNotNull null
        val entry = indexed[i]
        val projectedEntry = entry?.has("display_content") == true
        val goal = if (projectedEntry) "" else task?.words("goal", 8192).orEmpty().ifBlank {
            entry?.words("goal", 8192).orEmpty().ifBlank { publicWords(goals?.opt(i) as? String, 8192) }
        }
        val route = (entry?.record("route") ?: result?.record("route"))?.takeUnless {
            projectedEntry || it.isPrivate() || it.has("display_content")
        }
        val rejected = route?.bool("refused") == true
        val state = when {
            !complete -> HelperStatus.Running
            failed || rejected || !entry?.str("error").isNullOrBlank() -> HelperStatus.Failed
            entry != null -> helperStatus(entry.str("status") ?: "completed").let {
                if (it.live) HelperStatus.Dispatched else it
            }
            result?.str("status") == "dispatched" -> HelperStatus.Dispatched
            count == 1 && result?.has("status") == true ->
                helperStatus(result.str("status")).let { if (it.live) HelperStatus.Dispatched else it }
            count == 1 && complete && !result?.str("summary").isNullOrBlank() -> HelperStatus.Done
            else -> HelperStatus.Unknown
        }
        val duration = entry?.duration("duration_seconds") ?: p.duration("duration_s")
        val start = if (complete) duration?.let { d -> at?.minus(d)?.takeIf { it >= 0 } } else at
        val report = entry?.publicField("summary", 16384).orEmpty().ifBlank {
            if (!projectedEntry && ambiguous.isEmpty() && (count == 1 || failed)) {
                result?.publicField("summary", 16384).orEmpty().ifBlank {
                    if (complete && !projected) p.words("summary", 16384) else ""
                }
            } else ""
        }
        HelperRun(
            id = "delegate-tool:$call:$i", assignment = goal.ifBlank { "Delegated task" },
            status = state, startedMillis = start, endedMillis = if (state.terminal) at else null,
            model = entry?.words("model", 128).orEmpty().ifBlank { route?.words("model", 128).orEmpty() },
            route = listOf("label", "backend", "provider").mapNotNull {
                route?.words(it, 128)?.takeIf(String::isNotBlank)
            }.distinct().joinToString(" · "),
            requestedRoute = if (projectedEntry) "" else
                task?.words("option", 128).orEmpty().ifBlank { task?.words("profile", 128).orEmpty() },
            refused = rejected, fallback = route?.bool("fallback_activated") == true,
            report = report, runId = runId, requestKey = requestKey, callId = call,
            taskIndex = i, delegation = result?.id("delegation_id"), settled = complete,
        )
    }
}

/** Link only a unique native child and a unique slot. Never match by count, list order or a clipped label. */
internal fun mergeHelpers(
    live: List<HelperRun>, saved: List<HelperRun>, requests: Map<String, String>,
): List<HelperRun> {
    val native = live.filter { it.callId == null }
    val slots = (saved + live.filter { it.callId != null }).distinctBy { it.id }
    fun matches(child: HelperRun, slot: HelperRun): Boolean {
        val delegation = child.delegation
        if (delegation != null && slot.delegation != null) {
            if (delegation != slot.delegation) return false
            if (child.taskIndex != null && slot.taskIndex != null) return child.taskIndex == slot.taskIndex
        } else if (slot.runId == null || slot.runId != child.runId) return false
        return child.assignment == slot.assignment && child.assignment !in setOf("Delegated task", HIDDEN_TEXT) &&
            !child.assignment.endsWith('…') && !child.assignment.endsWith("...")
    }
    val byDelegation = slots.filter { it.delegation != null }.groupBy { it.delegation }
    val byRunAndGoal = slots.filter { it.runId != null }.groupBy { it.runId to it.assignment }
    val ownerCounts = mutableMapOf<String, Int>()
    val candidates = native.map { child ->
        val related = byDelegation[child.delegation].orEmpty() + byRunAndGoal[child.runId to child.assignment].orEmpty()
        val possible = related.distinctBy { it.id }.filter { matches(child, it) }
        for (slot in possible) ownerCounts[slot.id] = (ownerCounts[slot.id] ?: 0) + 1
        possible.singleOrNull()
    }
    val used = mutableSetOf<String>()
    val merged = native.mapIndexed { index, child ->
        val slot = candidates[index]?.takeIf { ownerCounts[it.id] == 1 }
        if (slot != null) used.add(slot.id)
        child.copy(
            requestKey = child.runId?.let(requests::get) ?: slot?.requestKey,
            requestedRoute = slot?.requestedRoute.orEmpty().ifBlank { child.requestedRoute },
            route = child.route.ifBlank { slot?.route.orEmpty() },
            refused = child.refused || slot?.refused == true, fallback = child.fallback || slot?.fallback == true,
            report = child.report.ifBlank { if (!child.status.live) slot?.report.orEmpty() else "" },
            verified = child.verified && slot?.refused != true && slot?.status?.terminal != true,
        )
    }
    return merged + slots.filter { it.id !in used }.map { row ->
        row.copy(requestKey = row.requestKey ?: row.runId?.let(requests::get))
    }
}
