package com.hqbot.android.teammates

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject

/**
 * Deliberately final. No context, client, storage, socket, network, credentials or user data.
 * Guidance changes only a flag. Nothing entered by a user is copied into the fixture.
 */
internal class FictionalTeammateApi(private val base: Long) : HqApi {
    override val accountId = "fictional-gallery"
    override val profile = "otto"
    override val profiles = listOf("otto", "wren", "ivy")
    override val demo = true
    private val live = linkedMapOf(
        "proof" to "Compare the two print proofs in daylight and under the gallery lights. Check whether the smallest captions remain legible and flag any changes needed before the exhibit opens.",
        "labels" to "Check the label count against the gallery map.",
    )
    private val guided = mutableSetOf<String>()
    var stopped: (String) -> Unit = {}

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        error("No HTTP in the sample")
    override suspend fun download(path: String, profile: String): ByteArray = error("No files in the sample")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("No files in the sample")

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        check(params.str("profile") == profile)
        if (method == "bot_delivery.list") {
            return JSONObject().put("sender", profile).put("deliveries", JSONArray().apply {
                put(JSONObject().put("delivery_id", "paper").put("target", "wren").put("target_handle", "Wren")
                    .put("state", "waiting_on_you").put("waiting_on", "clarify")
                    .put("since", (base - 120000L) / 1000L).put("preview", "Which paper should the sample use?"))
                put(JSONObject().put("delivery_id", "wall").put("target", "ivy").put("target_handle", "Ivy")
                    .put("state", "working").put("since", (base - 20000L) / 1000L)
                    .put("preview", "Checking the spacing between frames."))
            })
        }
        check(params.str("session_id") == "gallery-live")
        if (method == "subagent.list") return JSONObject().put("subagents", JSONArray().apply {
            for ((id, goal) in live) {
                put(JSONObject().put("goal", goal).put("status", "running").put("accepting_steer", true)
                    .put("started_at", (base - if (id == "proof") 82000L else 37000L) / 1000L)
                    .put("model", "Gallery").put("subagent_id", id).put("tool_count", 1)
                    .put("last_tool", if (id == "proof") "read_file" else "search_files"))
            }
        })
        val id = params.id("subagent_id") ?: error("Choose a helper")
        check(id in live)
        val response = JSONObject().put("subagent_id", id)
        return when (method) {
            "subagent.tail" -> response.put("available", true).put("text", when {
                id in guided -> "New guidance is queued for the next checkpoint."
                id == "proof" -> "The cream paper keeps the fine lines visible in daylight."
                else -> "The map shows six places for wall labels."
            })
            "subagent.steer" -> {
                check(!params.str("text").isNullOrBlank())
                guided.add(id)
                response.put("status", "queued")
            }
            "subagent.interrupt" -> {
                live.remove(id)
                stopped(id)
                response.put("found", true)
            }
            else -> error("Unsupported sample method")
        }
    }
}

internal class FictionalTeammates(
    private val base: Long = System.currentTimeMillis(),
    clock: () -> Long = System::currentTimeMillis,
) {
    private val api = FictionalTeammateApi(base)
    val scope = TeammateScope(api.accountId, api.profile, "gallery", "gallery-live", 1L,
        "fixture", mainChat = true, demo = true)
    var access by mutableStateOf(TeammateAccess(
        scope, api, authenticated = true, connected = true, foreground = true, readOnly = false,
        methods = TeammateMethod.entries.toSet() - TeammateMethod.Progress,
        targets = listOf(TeammateTarget(api.accountId, "wren", "paper-room"),
            TeammateTarget(api.accountId, "ivy", "frame-room")),
    ))
    private var revision = 1L
    val controller = TeammateController(access, { access }, reload = { snapshot() }, clock = clock)

    init {
        controller.snapshot(snapshot())
        for (id in listOf("proof", "labels")) {
            controller.event(TeammateEvent(scope, "subagent.start",
                JSONObject().put("subagent_id", id).put("status", "running"), runId = "gallery-plan"))
            controller.event(TeammateEvent(scope, "subagent.tool",
                JSONObject().put("subagent_id", id).put("tool_name", if (id == "proof") "read_file" else "search_files")
                    .put("tool_preview", if (id == "proof") "print-proofs.md" else "wall labels")
                    .put("tool_count", 1), runId = "gallery-plan"))
        }
        api.stopped = { child ->
            controller.event(TeammateEvent(scope, "subagent.complete",
                JSONObject().put("subagent_id", child).put("status", "interrupted")
                    .put("summary", "Stopped at the last completed step."), runId = "gallery-plan"))
        }
    }

    private fun plan(): JSONObject {
        val complete = revision >= 3L
        val middle = revision >= 2L
        fun step(title: String, status: String) = JSONObject().put("content", title).put("status", status)
        val steps = JSONArray().put(step("Collect the proofs", "completed"))
            .put(step("Check the captions", if (middle) "completed" else "in_progress")
                .put("note", "Check the smallest print first."))
            .put(step("Review the map", if (complete) "completed" else if (middle) "in_progress" else "pending"))
        return JSONObject().put("revision", revision).put("admission_id", "gallery-plan")
            .put("todos", steps).put("summary", "Prepare the gallery display")
            .put("markdown", "- [x] Collect the proofs\nKeep one copy by the entrance.")
            .put("updated_at", base + revision * 1000L)
    }

    fun advance() {
        revision++
        controller.event(TeammateEvent(scope, "todo.updated", plan(), runId = "gallery-plan"))
    }

    fun snapshot(): TeammateSnapshot {
        val raw = JSONObject().put("session_id", scope.runtimeId).put("stored_session_id", scope.sessionId)
            .put("execution_generation", scope.generation).put("todo_state", plan())
        val rows = JSONArray()
        fun row(n: Int, role: String, text: String, run: String): JSONObject {
            val value = JSONObject().put("role", role).put("text", text).put("row_id", n)
                .put("timestamp", (base - (10 - n) * 5000L) / 1000L).put("admission_id", run)
            rows.put(value)
            return value
        }
        row(1, "user", "Check the display materials.", "materials")
        row(2, "user", "The sample kit contains two warm whites.", "paper")
            .put("display_kind", "async_delegation_complete")
        row(3, "tool", "Linen and chalk are ready for comparison.", "paper")
            .put("name", "read_file").put("tool_call_id", "paper-list")
        row(4, "user", "Six frames are available.", "frames")
            .put("display_kind", "async_delegation_complete")
        row(5, "tool", "Six frames match the floor plan.", "frames")
            .put("name", "search_files").put("tool_call_id", "frame-list")
        row(6, "assistant", "Both sets of materials are ready.", "frames")
        row(7, "user", "Compare the proofs and count the labels.", "gallery-plan")
        row(8, "tool", "Proofs A and B are ready.", "gallery-plan")
            .put("name", "read_file").put("tool_call_id", "proof-check")
        row(9, "assistant", "I have the two proofs.", "gallery-plan")
            .put("display_commentary", JSONArray().put("The labels use the smaller type size."))
        return TeammateSnapshot(scope, raw.put("display_messages", rows).put("running", true),
            activeRun = "gallery-plan")
    }
}

/** Standalone, scrollable demo body. No app bar or navigation graph required. */
@Composable
fun TeammateSample(modifier: Modifier = Modifier) {
    var sample by remember { mutableStateOf(FictionalTeammates()) }
    var destination by remember { mutableStateOf<TeammateTarget?>(null) }
    key(sample) {
        val controller = sample.controller
        DisposableEffect(controller) { onDispose { controller.close() } }
        val target = destination
        if (target != null) {
            BackHandler { destination = null }
            Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp)) {
                Text("Fictional chat", style = MaterialTheme.typography.titleMedium)
                ActivityHint(if (target.profile == "wren") "Wren is waiting for a paper choice." else "Ivy is checking the frames.")
                TextButton(onClick = { destination = null }) { Text("Back to gallery") }
            }
        } else {
            Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Gallery review", style = MaterialTheme.typography.titleLarge)
                ActivityHint("Fictional activity. Everything stays in memory.")
                val state by controller.state.collectAsState()
                state.updates.forEach { TeammateUpdateLine(controller, it) }
                Text("Both sets of materials are ready.")
                Text("Compare the proofs and count the labels.", style = MaterialTheme.typography.titleSmall)
                TeammateHelperLine(controller, "row:7")
                TeammateShelf(controller, visibleRequests = setOf("row:7"))
                HorizontalDivider()
                Subheading("Inspector")
                TeammateInspector(controller)
                Row(Modifier.fillMaxWidth(), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                    Text("Read-only gateway", Modifier.weight(1f))
                    Switch(checked = sample.access.readOnly,
                        onCheckedChange = { sample.access = sample.access.copy(readOnly = it) })
                }
                Button(onClick = { sample.advance() }, enabled = state.progress?.completed == false) {
                    Text("Advance progress")
                }
                TextButton(onClick = { sample = FictionalTeammates() }) { Text("Reset sample") }
            }
            TeammateHost(controller, observe = true, onOpenChat = { destination = it })
        }
    }
}
