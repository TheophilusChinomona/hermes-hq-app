@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.communications

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

enum class CommunicationSample(val trigger: String) {
    ALL("/demo communications"), DRAFT("/demo draft"), ASK("/demo ask"), ALERTS("/demo alerts");

    companion object {
        /** Intercept locally in demo mode only, before generic slash-command or chat handling. */
        fun match(text: String, demo: Boolean): CommunicationSample? =
            if (demo) entries.firstOrNull { it.trigger == text.trim().lowercase() } else null
    }
}

enum class CommunicationDemoFault { NONE, REFUSE, LOSE_RECEIPT }

data class CommunicationDemoState(
    val revised: Boolean = false,
    val readOnly: Boolean = false,
    val fault: CommunicationDemoFault = CommunicationDemoFault.NONE,
    val attempts: Int = 0,
    val accepted: Int = 0,
)

private fun obj(vararg fields: Pair<String, Any>): JSONObject =
    JSONObject().apply { fields.forEach { (key, value) -> put(key, value) } }

/** No parent API, filesystem, platform intents or network client. The very same review and wire paths run here. */
class CommunicationDemo(val sample: CommunicationSample = CommunicationSample.ALL) : HqApi {
    override val accountId = "sample-studio"
    override val profile = "ivy"
    override val profiles = listOf(profile)
    override val demo = true
    val scope = CommunicationScope(accountId, profile, "studio-chat", "studio-chat", 1L, true)
    private val history = JSONArray()
    private val admissions = mutableSetOf<String>()
    private val mutable = MutableStateFlow(CommunicationDemoState())
    val state = mutable.asStateFlow()
    private val memory = CommunicationMemory()
    val session = CommunicationSession(scope, memory, current = { connection() })

    init {
        if (sample == CommunicationSample.ALL || sample == CommunicationSample.DRAFT) draft(false)
        if (sample == CommunicationSample.ALL || sample == CommunicationSample.ASK) {
            result("ask_to_act", "visit", obj(
                "question" to "Which studio visit should I suggest?",
                "then" to "I’ll update the visit plan.",
                "app" to "Mail", "from" to "Wren", "where" to "Studio visits", "when" to "Monday",
                "quote" to "Would you prefer a morning visit or an afternoon tour?",
                "choices" to JSONArray().put("Morning").put("Afternoon").put("Check later"),
                "recommended" to 1, "why" to "The afternoon light is better for the samples.",
                "attachments" to JSONArray().put(obj("name" to "Tour guide.pdf", "note" to "Two pages")),
                "reply_to" to obj("app" to "Mail", "to" to "wren@example.com", "from" to "studio@example.com",
                    "subject" to "Studio visit", "thread_ref" to "visits-04"),
                "replies" to JSONArray().put("Morning works for me.").put("Let’s visit after lunch.").put(""),
            ))
        }
        if (sample == CommunicationSample.ALL || sample == CommunicationSample.ALERTS) {
            val attrs = obj("app" to "Slack", "from" to "Juno", "where" to "#studio", "workspace" to "Workshop",
                "thread_id" to "lighting-9", "body" to "Can you review the lighting plan?",
                "note" to "The team needs a decision today.", "action" to "reply", "when" to "10:15 AM")
            history.put(obj("role" to "system", "row_id" to 50, "display_kind" to "plugin_card",
                "display_metadata" to obj("plugin_id" to "sample-inbox", "card_id" to "lighting",
                    "display_text" to "[Slack] Juno in #studio: Can you review the lighting plan?",
                    "directive" to obj("name" to "message_alert", "attrs" to attrs))))
            result("notify_message", "paint", obj(
                "app" to "Slack", "from" to "Wren", "where" to "#studio", "workspace" to "Workshop",
                "thread_id" to "paint-7", "body" to "Which color should we use for the door?",
                "when" to "10:30 AM", "suggested_reply" to "Let’s try the blue swatch.",
                "thread" to JSONArray().put(obj("from" to "Juno", "when" to "9:20 AM", "text" to "The swatches are here.")),
                "attachments" to JSONArray().put("Swatches.pdf"),
                "reactions" to JSONArray().put(obj("emoji" to "👍", "count" to 2)),
            ))
            result("incident_alert", "monitor", obj("app" to "Studio monitor", "where" to "Gallery",
                "title" to "Humidity sensor offline", "body" to "The next check is at noon.",
                "severity" to "Warning", "read_only" to true))
        }
        reopen()
    }

    private fun connection() = CommunicationConnection(
        this, scope, epoch = 1, active = true, authenticated = true, canonical = true,
        writable = !state.value.readOnly, idle = true, pendingDecision = false,
        capabilities = CommunicationCapabilities(drafts = true, asks = true, alerts = true),
    )

    private fun result(name: String, id: String, args: JSONObject) {
        history.put(obj("role" to "tool", "name" to name, "tool_call_id" to id,
            "admission_id" to "reply-$id", "args" to args, "result" to obj("ok" to true)))
    }

    private fun draft(revised: Boolean) {
        result("draft_message", if (revised) "revision" else "first", obj(
            "app" to "Mail", "to" to "juno@example.com", "from" to "studio@example.com",
            "cc" to JSONArray().put("wren@example.com"), "bcc" to "archive@example.com",
            "thread_ref" to "proof-22", "subject" to "Window lettering",
            "thread" to JSONArray().put(obj("from" to "Juno", "when" to "Monday", "text" to "When can we see a proof?")),
            "body" to if (revised) "The proof will be ready on Thursday afternoon." else "I’ll have a proof on Thursday.",
        ))
    }

    fun reviseDraft() {
        if (sample !in listOf(CommunicationSample.ALL, CommunicationSample.DRAFT) || state.value.revised) return
        draft(true)
        mutable.value = state.value.copy(revised = true)
        reopen()
    }

    fun nextAttempt(fault: CommunicationDemoFault) {
        mutable.value = state.value.copy(fault = fault)
    }

    fun readOnly(value: Boolean) {
        mutable.value = state.value.copy(readOnly = value)
        session.recheck()
    }

    fun reopen() = session.setTranscript(CommunicationFeed(scope).history(history))

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        require(params.item("session_id") == scope.sessionId)
        if (method == "session.transcript") return obj("session_id" to scope.sessionId, "rows" to JSONArray(history.toString()))
        require(method == "prompt.submit" && !state.value.readOnly && params.length() == 3)
        val inputId = params.getString("input_id")
        val text = params.getString("text")
        require(communicationReceipt(text) != null)
        val prior = state.value
        val rejected = prior.fault == CommunicationDemoFault.REFUSE
        val accepted = !rejected && admissions.add(inputId)
        if (accepted) history.put(obj("role" to "user", "input_id" to inputId, "text" to text))
        mutable.value = prior.copy(fault = CommunicationDemoFault.NONE, attempts = prior.attempts + 1,
            accepted = prior.accepted + if (accepted) 1 else 0)
        if (prior.fault == CommunicationDemoFault.LOSE_RECEIPT) error("Simulated interruption")
        return obj("ref" to obj("profile_id" to profile, "session_id" to scope.sessionId),
            "admission_id" to "sample-" + state.value.attempts, "input_id" to inputId,
            "sequence" to state.value.attempts, "authority_epoch" to 1, "execution_generation" to scope.generation,
            "status" to if (rejected) "terminal" else "started")
            .apply { if (rejected) put("outcome", "rejected") }
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject = error("Demo only")
    override suspend fun download(path: String, profile: String): ByteArray = error("Demo only")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject = error("Demo only")
}

/** An unscrolled item for a host LazyColumn. */
@Composable
fun CommunicationDemoCards(demo: CommunicationDemo, modifier: Modifier = Modifier) {
    val state by demo.state.collectAsState()
    CommunicationReviewHost(demo.session)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Studio demo", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        Text("Only on this device · " + state.accepted + " accepted of " + state.attempts + " attempts",
            style = MaterialTheme.typography.bodyMedium)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (!state.revised && demo.sample in listOf(CommunicationSample.DRAFT, CommunicationSample.ALL)) {
                DemoButton("Show revised draft") { demo.reviseDraft() }
            }
            if (state.fault == CommunicationDemoFault.NONE) {
                DemoButton("Refuse next request") { demo.nextAttempt(CommunicationDemoFault.REFUSE) }
                DemoButton("Lose next receipt") { demo.nextAttempt(CommunicationDemoFault.LOSE_RECEIPT) }
            } else DemoButton("Cancel simulated failure") { demo.nextAttempt(CommunicationDemoFault.NONE) }
            DemoButton(if (state.readOnly) "Resume editing" else "Make read-only") { demo.readOnly(!state.readOnly) }
            DemoButton("Reopen chat") { demo.reopen() }
        }
        CommunicationCards(demo.session)
    }
}

@Composable
private fun DemoButton(label: String, action: () -> Unit) {
    TextButton(action, Modifier.heightIn(min = 48.dp)) { Text(label) }
}

/** Standalone fixture for a bounded screen. */
@Composable
fun CommunicationDemoPanel(sample: CommunicationSample = CommunicationSample.ALL, modifier: Modifier = Modifier) {
    var demo by remember(sample) { mutableStateOf(CommunicationDemo(sample)) }
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(12.dp)
        .testTag("communications.demo"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        CommunicationDemoCards(demo)
        DemoButton("Reset demo") {
            demo.session.close()
            demo = CommunicationDemo(sample)
        }
    }
}
