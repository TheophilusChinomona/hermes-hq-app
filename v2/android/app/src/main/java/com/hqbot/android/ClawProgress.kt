package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.launch
import org.json.JSONObject

internal data class ProgressStep(val text: String, val status: String) {
    val label get() = when (status) {
        "completed" -> "Done"
        "in_progress" -> "In progress"
        else -> "Not started"
    }
}

internal data class ClawPlan(val revision: Long, val steps: List<ProgressStep>, val notes: String) {
    val active: ProgressStep? get() = steps.firstOrNull { it.status == "in_progress" }
    val done: Int get() = steps.count { it.status == "completed" }
    val complete: Boolean get() = steps.isNotEmpty() && done == steps.size
    val count: String get() = if (steps.isEmpty()) "" else "$done of " + steps.size
    fun visible(dismissed: Long?, finishing: Boolean) = dismissed != revision && (active != null || finishing && complete)
    companion object {
        fun read(reply: JSONObject, ref: ThreadRef): ClawPlan? {
            if (reply.isNull("card")) return null
            val raw = reply.optJSONObject("card") ?: throw statusError(409)
            if (!progressMatches(reply, ref) || !progressMatches(raw, ref)) throw statusError(409)
            val rows = raw.optJSONArray("steps")
            if (rows != null && rows.length() > 100) throw statusError(409)
            val steps = raw.rows("steps").mapNotNull { row ->
                val step = (row.opt("step") as? String)?.trim()?.take(800)?.takeIf { it.isNotBlank() }
                    ?: return@mapNotNull null
                ProgressStep(maskFields(step), row.text("status"))
            }
            val checklist = Regex("""^[-*+]?\s*\[([ xX])]\s+(.+)$""")
            val notes = (raw.opt("markdown") as? String).orEmpty().take(8192).lineSequence().mapNotNull {
                val line = maskFields(it.trim())
                val match = checklist.matchEntire(line) ?: return@mapNotNull line.trimStart('#', ' ')
                val item = match.groupValues[2].trim()
                if (steps.any { it.text == item }) null else (if (match.groupValues[1] == " ") "☐ " else "☑ ") + item
            }.joinToString("\n").trim()
            if (steps.isEmpty() && notes.isBlank()) return null
            return ClawPlan(raw.optLong("revision", 1).coerceAtLeast(1), steps, notes)
        }
    }
}

internal fun progressMatches(data: JSONObject, ref: ThreadRef, requireKey: Boolean = false): Boolean {
    if (ref.fresh || data.has("agentId") && data.opt("agentId") != ref.profile) return false
    if (!data.has("sessionKey")) return !requireKey
    val key = data.opt("sessionKey") as? String ?: return false
    if (key.isBlank()) return false
    val prefix = "agent:" + ref.profile + ":"
    return key == ref.sid || ref.sid.startsWith(prefix) && !key.startsWith("agent:") &&
        data.opt("agentId") == ref.profile && ref.sid.removePrefix(prefix) == key
}

/** Lives on a single gateway connection. Events carry no card or notes across conversation boundaries. */
internal class ProgressUpdates {
    val events = MutableSharedFlow<JSONObject>(extraBufferCapacity = 32,
        onBufferOverflow = kotlinx.coroutines.channels.BufferOverflow.DROP_OLDEST)
    val dismissed = mutableStateMapOf<String, Long>()
    fun changed(data: JSONObject) {
        val session = (data.opt("sessionKey") as? String)?.takeIf { it.length in 1..512 } ?: return
        events.tryEmit(obj("sessionKey" to session, "agentId" to data.opt("agentId")))
    }
}

@Composable internal fun ClawChatProgress(m: HqModel, inspector: Boolean = false) {
    val api = m.api as? ClawGateway ?: return
    val ref = m.selected ?: return
    if (ref.fresh || api.profile != ref.profile || !m.online || !api.can("progressCard.get") ||
        !inspector && !m.prefs.optBoolean("showTaskProgress", true)) return
    key(api, ref.key) { ProgressPanel(m, api, ref, inspector) }
}

@Composable private fun ProgressPanel(m: HqModel, api: ClawGateway, ref: ThreadRef, inspector: Boolean) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    val updates = api.progress
    var current by remember { mutableStateOf<ClawPlan?>(null) }
    var details by remember { mutableStateOf(false) }
    var finished by remember { mutableStateOf<Long?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    var request by remember { mutableLongStateOf(0L) }
    fun valid() = m.api === api && m.currentGateway(api) && ref.key == m.selected?.key
    fun params() = obj("sessionKey" to ref.sid, "agentId" to api.profile)
    suspend fun load() {
        if (!valid()) return
        val sequence = ++request
        try {
            val next = ClawPlan.read(api.rpc("progressCard.get", params()), ref)
            if (!valid() || request != sequence) return
            val old = current
            if (old == next) return
            val hidden = updates.dismissed[ref.key]
            finished = if (old?.active != null && old.revision != hidden && next?.complete == true) next.revision else null
            if (hidden != next?.revision) updates.dismissed.remove(ref.key)
            current = next
            if (next == null) details = false
            notice = ""
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { notice = "Couldn’t update the plan. Try again after reconnecting." }
    }
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            updates.events.filter { progressMatches(it, ref, true) }.conflate().onStart { emit(obj()) }.collect { load() }
        }
    }
    LaunchedEffect(finished) {
        if (finished != null) { delay(3000); finished = null }
    }
    val plan = current ?: return
    if (inspector) {
        LinkRow("Task progress", "tasks", plan.count.ifBlank { "View notes" }, { details = true })
    } else if (plan.visible(updates.dismissed[ref.key], finished == plan.revision)) {
        Surface(shape = MaterialTheme.shapes.medium, color = well,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp).testTag("task-progress")) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).clickable(onClickLabel = "View task progress") { details = true }
                    .padding(start = 14.dp, top = 9.dp, bottom = 9.dp)) {
                    Text("Task progress · " + plan.count, style = MaterialTheme.typography.labelMedium, color = accent)
                    Text(plan.active?.text ?: "All steps completed", style = MaterialTheme.typography.bodyMedium,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                ActionIcon("Dismiss task progress", Icons.Rounded.Close) { updates.dismissed[ref.key] = plan.revision }
            }
        }
    }
    if (details) AlertDialog(onDismissRequest = { details = false },
        title = { Text("Task progress") },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (plan.count.isNotEmpty()) Text(plan.count + " completed", color = muted)
            plan.steps.forEach {
                Column {
                    Text(it.label, color = if (it.status == "in_progress") accent else muted,
                        style = MaterialTheme.typography.labelMedium)
                    Text(it.text)
                }
            }
            if (plan.notes.isNotEmpty()) Text(plan.notes)
            if (notice.isNotEmpty()) Text(notice)
            if (refreshing) LinearProgressIndicator(Modifier.fillMaxWidth())
        } },
        confirmButton = { TextButton({ details = false }) { Text("Done") } },
        dismissButton = {
            if (!ref.protected && api.can("progressCard.refresh")) TextButton({
                if (!valid() || refreshing) return@TextButton
                refreshing = true
                notice = ""
                scope.launch {
                    try {
                        api.rpc("progressCard.refresh", params().put("idempotencyKey", id()))
                        for (wait in listOf(0L, 1000L, 2000L, 4000L, 8000L)) {
                            if (!valid() || current?.revision != plan.revision) break
                            delay(wait)
                            if (current?.revision == plan.revision) load()
                        }
                        if (current?.revision == plan.revision) notice = "No update yet. Try again in a moment."
                    } catch (e: CancellationException) { throw e }
                    catch (_: Exception) { notice = "Couldn’t confirm the update. Check the plan before retrying." }
                    finally { refreshing = false }
                }
            }, enabled = !refreshing) { Text("Ask for update") }
            else TextButton({ scope.launch { load() } }) { Text("Reload") }
        })
}
