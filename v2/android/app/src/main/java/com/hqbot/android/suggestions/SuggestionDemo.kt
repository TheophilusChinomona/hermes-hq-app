package com.hqbot.android.suggestions

import com.hqbot.android.HqApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

data class SuggestionDemoState(
    val connected: Boolean = true,
    val generation: Long = 1,
    val readOnly: Boolean = false,
    val shared: Map<String, SuggestionStatus> = emptyMap(),
    val sentTitles: List<String> = emptyList(),
)

/**
 * A fictional chat and independent, in-memory plugin. "Connected" only changes which
 * simulated operations are available. Nothing is ever passed to a parent API.
 */
class SuggestionDemo(
    override val accountId: String = "studio-demo",
    override val profile: String = "otto",
    session: String = "open-studio", runtime: String = "open-studio-live",
) : HqApi {
    override val profiles = listOf(if (profile == "default") "default" else "otto", "herald", "ivy", "wren", "juno")
    override val demo = true
    val scope = SuggestionScope.forChat(this, session, runtime)
    val store = SuggestionStore()
    private val mutable = MutableStateFlow(SuggestionDemoState())
    val state: StateFlow<SuggestionDemoState> = mutable.asStateFlow()

    private fun row(id: String, title: String, pitch: String, plan: String, source: String, icon: String) =
        JSONObject().put("card_id", "pt-demo-$id").put("title", title).put("pitch", pitch)
            .put("action_prompt", plan).put("source", source).put("icon", icon)

    val deck: SuggestionDeck = run {
        val tasks = JSONArray()
            .put(row("agenda", "Draft the open studio agenda",
                "Ivy has a welcome tour and two workshops booked. I can fit them around the lunch break.",
                "Use Ivy’s booking notes to draft a one-page agenda with setup breaks. Leave it here for review.",
                "Ivy · Workshop calendar", "calendar"))
            .put(row("guide", "Compare the entrance signs",
                "Wren has two layouts ready. I can check how clearly each points visitors to the workshop.",
                "Compare both layouts for legibility and directions. List one improvement for each.",
                "Wren · Design notes", "compare"))
            .put(row("reply", "Draft a reply for volunteers",
                "Herald collected three questions about arrival times. I can turn the answers into one short note.",
                "Draft a note with the arrival window and a reminder to bring a name badge. Keep it unsent.",
                "Herald · Volunteer notes", "draft"))
            .put(row("kit", "Check the workshop supplies",
                "Juno counted the sketchbooks yesterday. I can compare that count with the guest list.",
                "Compare the supply count with the guest list and flag any gaps. Do not order anything.",
                "Juno · Supply list", "research"))
        val result = JSONObject().put("ok", true).put("intro", "Ideas for open studio")
            .put("shown", tasks.length()).put("tasks", tasks)
        val tool = JSONObject().put("role", "tool").put("name", DECK_TOOL)
            .put("tool_call_id", "studio-deck").put("result", result)
        requireNotNull(SuggestionParser(scope).history(tool, "otto-reply"))
    }

    fun connection(): SuggestionConnection {
        val s = state.value
        return SuggestionConnection(this, scope, s.generation, s.connected, !s.readOnly, active = true)
    }

    fun setConnected(connected: Boolean) {
        val s = state.value
        mutable.value = s.copy(connected = connected, generation = s.generation + 1)
    }

    fun setReadOnly(readOnly: Boolean) {
        val s = state.value
        mutable.value = s.copy(readOnly = readOnly, generation = s.generation + 1)
    }

    /** Works while this imaginary device is offline. Reconnect or refresh to see the change. */
    fun changeElsewhere(id: String, status: SuggestionStatus) {
        require(deck.tasks.any { it.id == id })
        require(status in setOf(SuggestionStatus.PENDING, SuggestionStatus.STARTED, SuggestionStatus.COMPLETED,
            SuggestionStatus.HIDDEN, SuggestionStatus.WITHDRAWN, SuggestionStatus.EXPIRED))
        val s = state.value
        val changed = if (status == SuggestionStatus.PENDING) s.shared - id else s.shared + (id to status)
        mutable.value = s.copy(shared = changed)
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        val s = state.value
        require(s.connected && profile == this.profile && body == null && (method == "GET" || !s.readOnly))
        val response = JSONObject().put("ok", true)
        when {
            path == "$PLUGIN/cards" && method == "PUT" -> return response
            path == "$PLUGIN/status" && method == "GET" -> return response.put("version", "0.8.0-beta.3")
            path == STATES_PATH && method == "GET" -> {
                val states = JSONObject()
                for ((id, status) in s.shared) states.put(id, status.name.lowercase())
                return response.put("states", states)
            }
            method == "POST" -> {
                val verb = path.substringAfterLast('/')
                val id = path.substringBeforeLast('/').substringAfterLast('/')
                require(path == taskPath(id, verb))
                val old = s.shared[id] ?: SuggestionStatus.PENDING
                val next = when {
                    verb == "hide" && old == SuggestionStatus.PENDING -> SuggestionStatus.HIDDEN
                    verb == "unhide" && old == SuggestionStatus.HIDDEN -> SuggestionStatus.PENDING
                    verb == "start" && old == SuggestionStatus.PENDING -> SuggestionStatus.STARTED
                    else -> old
                }
                changeElsewhere(id, next)
                return response.put("task", JSONObject().put("card_id", id).put("status", next.name.lowercase()))
            }
            else -> error("Unsupported demo request")
        }
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        val s = state.value
        require(s.connected && !s.readOnly && method == "prompt.submit")
        require(params.value("session_id") == scope.runtimeSessionId && params.value("profile") == profile)
        val task = deck.tasks.single { startText(it) == params.value("text") }
        require(inputId(deck, task) == params.value("input_id") && task.id !in s.shared)
        mutable.value = s.copy(
            shared = s.shared + (task.id to SuggestionStatus.STARTED),
            sentTitles = s.sentTitles + task.title,
        )
        return JSONObject().put("status", "started").put("admission_id", "demo-${task.id}")
            .put("ref", JSONObject().put("session_id", scope.runtimeSessionId))
    }

    override suspend fun download(path: String, profile: String): ByteArray = error("No demo downloads")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("No demo uploads")
}
