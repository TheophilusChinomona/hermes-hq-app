package com.hqbot.android.suggestions

import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject

internal fun fields(vararg pairs: Pair<String, Any>): JSONObject =
    JSONObject().apply { for ((key, value) in pairs) put(key, value) }

internal fun rows(vararg items: Any): JSONArray = JSONArray().apply { for (item in items) put(item) }

internal val studio = SuggestionScope("studio", "otto", "open-studio", false, "open-studio-live")
internal const val TASK_ID = "pt-agenda"
internal const val TITLE = "Draft the studio agenda"
internal const val PITCH = "Ivy saved the workshop times."
internal const val PLAN = "Use the workshop times.\nKeep the draft here."

internal fun card(id: String = TASK_ID, title: String = TITLE, pitch: String = PITCH): JSONObject =
    fields("card_id" to id, "title" to title, "pitch" to pitch, "action_prompt" to PLAN,
        "source" to "Ivy · Studio calendar", "icon" to "draft")

internal fun result(vararg tasks: JSONObject) = fields("ok" to true, "tasks" to rows(*tasks), "shown" to tasks.size)

internal fun tool(payload: Any, id: String = "deck-1", name: String = DECK_TOOL) =
    fields("role" to "tool", "tool_name" to name, "tool_call_id" to id, "content" to payload)

internal fun parsed(
    scope: SuggestionScope = studio,
    entry: JSONObject = card(),
    call: String = "deck-1",
    reply: String = "otto-reply",
) = requireNotNull(SuggestionParser(scope).history(tool(result(entry), call), reply))

internal class LocalDecisions {
    val files = mutableMapOf<String, String>()
    var refusing = false
    fun store() = SuggestionStore(
        load = { files[it] },
        save = { key, value -> check(!refusing); files[key] = value },
    )
}

internal data class Request(val method: String, val path: String, val profile: String, val body: JSONObject?)

internal class StudioApi(
    override val accountId: String = studio.accountId,
    override val profile: String = studio.profile,
    override val demo: Boolean = false,
) : HqApi {
    override val profiles = listOf("otto", "ivy", "herald", "wren", "juno")
    val requests = mutableListOf<Request>()
    val posts get() = requests.filter { it.method == "POST" }
    val prompts = mutableListOf<JSONObject>()
    val states = JSONObject()
    var version: String = "0.8.0-beta.3"
    var partial = false
    var overview: JSONObject = fields("deck_tasks" to JSONArray())
    var intercept: suspend (Request) -> JSONObject? = { null }
    var submit: suspend (JSONObject) -> JSONObject = {
        fields("status" to "started", "admission_id" to "studio-turn",
            "ref" to fields("session_id" to it.getString("session_id")))
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        val req = Request(method, path, profile, body)
        requests.add(req)
        intercept(req)?.let { return it }
        require(profile == this.profile && body == null)
        return when {
            method == "PUT" && path == "$PLUGIN/cards" -> fields("ok" to true)
            method == "GET" && path == "$PLUGIN/status" -> fields("version" to version)
            method == "GET" && path == STATES_PATH -> fields("states" to states, "partial" to partial)
            method == "GET" && path == "$PLUGIN/overview" -> overview
            method == "POST" -> {
                val id = path.substringBeforeLast('/').substringAfterLast('/')
                val status = when (path) {
                    "$PLUGIN/tasks/$id/hide" -> "hidden"
                    "$PLUGIN/tasks/$id/unhide" -> "pending"
                    "$PLUGIN/tasks/$id/start" -> "started"
                    else -> error("Unexpected fixture write")
                }
                if (status == "pending") states.remove(id) else states.put(id, status)
                fields("ok" to true, "task" to fields("card_id" to id, "status" to status))
            }
            else -> error("Unexpected fixture read")
        }
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        check(method == "prompt.submit")
        prompts.add(params)
        return submit(params)
    }

    override suspend fun download(path: String, profile: String): ByteArray = error("No fixture downloads")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("No fixture uploads")
}

internal class StudioChat(
    val api: StudioApi = StudioApi(),
    val scope: SuggestionScope = studio,
    store: SuggestionStore = SuggestionStore(),
    entry: JSONObject = card(),
    online: Boolean = true,
    writable: Boolean = true,
) {
    var binding = SuggestionConnection(api, scope, 1L, online, writable, active = true)
    var now = 1_890_000_000_000L
    val submissions = mutableListOf<SuggestionSubmission>()
    val deck = parsed(scope, entry)
    val task = deck.tasks.single()
    val session = SuggestionSession(scope, store, { binding }, { submissions.add(it) }, { now })
    val state get() = session.state.value
    val status get() = state.items.single().status

    init { update() }

    fun update(decisions: List<SuggestionDecision> = emptyList()) = session.setReplies(listOf(deck), decisions)

    fun reconnect() {
        binding = binding.copy(connected = true, generation = binding.generation + 1)
        update()
    }

    fun review() = requireNotNull(session.review(deck, task))
    suspend fun start() = session.confirm(review())
    suspend fun hide() = session.hide(deck, task)
    suspend fun undo() = session.undo(deck, task)
}
