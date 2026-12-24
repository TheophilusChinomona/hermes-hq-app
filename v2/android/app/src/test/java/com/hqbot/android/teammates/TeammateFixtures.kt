package com.hqbot.android.teammates

import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
import java.time.ZoneOffset

internal const val TEST_NOW = 1_800_000_000_000L

internal fun obj(vararg entries: Pair<String, Any?>): JSONObject =
    JSONObject().apply { for ((key, value) in entries) put(key, value ?: JSONObject.NULL) }

internal fun array(vararg entries: Any): JSONArray = JSONArray().apply { entries.forEach { put(it) } }

internal fun child(id: String, goal: String = "Check $id", steer: Boolean = true) =
    obj("subagent_id" to id, "goal" to goal, "model" to "Gallery", "status" to "running",
        "started_at" to (TEST_NOW / 1000 - 80), "accepting_steer" to steer,
        "tool_count" to 1, "last_tool" to "read_file")

internal fun receipt(id: String, target: String = "ivy", state: String = "working", seconds: Long = 40) =
    obj("delivery_id" to id, "target" to target, "state" to state, "since" to TEST_NOW / 1000 - seconds,
        "target_handle" to target, "preview" to "Checking the gallery.")

internal fun task(value: String, status: String = "in_progress", note: String = "") =
    obj("content" to value, "status" to status, "note" to note)

internal fun todo(revision: Int, run: String? = "proof", title: String = "Proof") =
    obj("revision" to revision, "todos" to array(task(title))).apply { if (run != null) put("admission_id", run) }

internal fun row(index: Int, text: String, role: String = "user", run: String? = null) =
    obj("role" to role, "text" to text, "row_id" to index, "timestamp" to TEST_NOW / 1000 + index)
        .apply { if (run != null) put("admission_id", run) }

internal fun report(i: Int, text: String = "Report $i", run: String? = null) =
    row(i, text, run = run).put("display_kind", "async_delegation_complete")

internal fun tool(i: Int, text: String = "Detail $i", run: String? = null, name: String = "read_file") =
    row(i, text, "tool", run).put("name", name).put("tool_call_id", "step-$i")

internal class TestApi : HqApi {
    override var accountId = "sample-account"
    override var profile = "otto"
    override var profiles = listOf("otto", "ivy", "wren")
    override var demo = false
    val calls = mutableListOf<Pair<String, JSONObject>>()
    var roster = array(child("map"), child("proof"))
    var waits = obj("sender" to profile, "deliveries" to array(receipt("one"), receipt("two", "wren")))
    var handler: suspend (String, JSONObject) -> JSONObject = ::reply

    suspend fun reply(method: String, params: JSONObject): JSONObject = when (method) {
        "subagent.list" -> obj("subagents" to roster)
        "bot_delivery.list" -> waits
        "subagent.tail" -> obj("subagent_id" to params.str("subagent_id"), "available" to true,
            "text" to "Reading the map.")
        "subagent.steer" -> obj("subagent_id" to params.str("subagent_id"), "status" to "queued",
            "text" to params.str("text"))
        "subagent.interrupt" -> obj("subagent_id" to params.str("subagent_id"), "found" to true)
        else -> throw AssertionError("Unexpected method $method")
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        assertTrue(method in TeammateMethod.entries.map { it.wire })
        calls.add(method to JSONObject(params.toString()))
        return handler(method, params)
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        throw AssertionError("Unexpected HTTP")
    override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("Unexpected download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("Unexpected upload")

    fun methods() = calls.map { it.first }
    fun changes() = calls.filter { it.first == "subagent.steer" || it.first == "subagent.interrupt" }
}

internal class TeamFixture(
    val api: TestApi = TestApi(),
    val scope: TeammateScope = TeammateScope("sample-account", "otto", "gallery", "runtime", 8L, "connection",
        mainChat = true),
    restored: TeammateLocal? = null,
    reload: (suspend (TeammateScope) -> TeammateSnapshot?)? = null,
) {
    var access = TeammateAccess(scope, api, authenticated = true, connected = true, foreground = true,
        readOnly = false, methods = TeammateMethod.entries.toSet(), targets = listOf(
            TeammateTarget("sample-account", "ivy", "ivy-main"), TeammateTarget("sample-account", "wren", "wren-main")))
    var local: TeammateLocal? = null
    var clock = TEST_NOW
    val controller = TeammateController(access, { access }, restored, { local = it }, reload, { clock }, ZoneOffset.UTC)
    val state get() = controller.state.value
    fun helper(id: String) = state.helpers.single { it.id == id }
    fun snap(vararg rows: JSONObject, plan: JSONObject? = null, activeRun: String? = null): TeammateSnapshot {
        val values = obj("session_id" to scope.runtimeId, "stored_session_id" to scope.sessionId,
            "execution_generation" to scope.generation, "display_messages" to array(*rows))
        if (plan != null) values.put("todo_state", plan)
        return TeammateSnapshot(scope, values, activeRun = activeRun)
    }
    fun event(type: String, payload: JSONObject, seq: Long? = null, run: String? = null) =
        controller.event(TeammateEvent(scope, type, payload, seq, run, clock))
    suspend fun prepare(id: String = "map", action: HelperAction = HelperAction.Steer): HelperReview {
        assertTrue(controller.refreshHelpers())
        assertTrue(controller.open(TeamPage.Child(id)))
        controller.draft(id, "  Start by the window  ")
        assertTrue(controller.review(id, action))
        return requireNotNull(controller.navigation.value.review)
    }
}
