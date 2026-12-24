package com.hqbot.android.phone

import com.hqbot.android.calls.studioPlan
import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject

internal const val DEMO_TO = "+12125550142"
internal const val DEMO_FROM = "+12125550100"
internal const val DEMO_EVENTS = "https://events.example.org/studio"
internal const val DEMO_QUESTIONS = "https://questions.example.org/studio"
internal val studioProposal = PhoneProposal(studioPlan)

/**
 * Entirely in memory. Uses the same JSON adapter, verification, durable-intent logic and
 * presentation as a real account. Does not instantiate a network client, read a key, invoke
 * a vault, prompt for device approval, open a browser or call the host's draft handler.
 */
internal class PhoneDemo : PhoneWire {
    private val numbers = mutableListOf(
        line("studio-line", DEMO_FROM, "studio-voice"),
        line("second-line", "+12125550101", "second-voice")
    )
    private val apps = mutableListOf(
        jsonOf("id" to "studio-voice", "application_name" to "Studio calls", "active" to true,
            "webhook_event_url" to DEMO_EVENTS, "outbound" to jsonOf("outbound_voice_profile_id" to "studio-route")),
        jsonOf("id" to "second-voice", "application_name" to "Studio spare", "active" to false,
            "webhook_event_url" to DEMO_EVENTS)
    )
    private val profiles = mutableListOf(
        jsonOf("id" to "studio-route", "name" to "Studio outbound", "enabled" to true,
            "whitelisted_destinations" to JSONArray(listOf("US", "CA")))
    )
    private val assistants = mutableListOf(
        jsonOf("id" to "studio-assistant", "name" to "Studio assistant", "model" to "fictional",
            "enabled_features" to JSONArray(listOf("telephony")), "telephony_settings" to jsonOf(
                "noise_suppression" to "aicoustics", "recording_settings" to jsonOf("enabled" to false, "channels" to "dual"))),
        jsonOf("id" to "second-assistant", "name" to "Studio spare", "model" to "fictional",
            "enabled_features" to JSONArray(), "telephony_settings" to jsonOf("noise_suppression" to "off",
                "recording_settings" to jsonOf("enabled" to false)))
    )
    private val calls = mutableListOf<StudioCall>()
    private val seen = mutableSetOf<String>()

    private class StudioCall(val id: String, val opening: String, val asks: Boolean) {
        val control = "v3:studio-$id"
        val leg = "leg-$id"
        val conversation = "conversation-$id"
        val start: Instant = Instant.now().minusSeconds(6)
        var answer: String? = null
        var ended = false
    }

    private fun line(id: String, from: String, app: String) = jsonOf(
        "id" to id, "phone_number" to from, "status" to "active",
        "country_iso_alpha2" to "US", "connection_id" to app
    )

    fun initialBook() = PhoneBook(PhoneAccount(null, "offline-studio",
        SavedPhone("studio-line", DEMO_FROM, "studio-voice", "Studio calls", "studio-assistant",
            "Studio assistant", "", false, PhoneHook.parse(DEMO_QUESTIONS), phoneHash(DEMO_EVENTS),
            "studio-route", listOf("US", "CA"))))

    private fun messages(call: StudioCall): JSONArray {
        fun row(role: String, text: String, offset: Long) = jsonOf("role" to role, "text" to text,
            "sent_at" to call.start.plusSeconds(offset).toString())
        val rows = JSONArray()
        rows.put(row("assistant", call.opening, 0))
        rows.put(row("user", "<emotion>Good afternoon.</emotion>", 1))
        if (call.asks) {
            val args = jsonOf("question" to "Which day works?", "choices" to JSONArray(listOf("Monday", "Tuesday")))
            val tools = listOf("first", "second").map {
                jsonOf("id" to it, "function" to jsonOf("name" to "ask_owner", "arguments" to args.toString()))
            }
            rows.put(row("assistant", "", 2).put("tool_calls", JSONArray(tools)))
            rows.put(row("tool", """{"http_status":200}""", 3))
        }
        call.answer?.let { answer ->
            rows.put(row("user", if (answer in setOf("Monday", "Tuesday")) "The studio has a $answer opening."
                else "Thanks. I’ll check the studio calendar.", 7))
        }
        return rows
    }

    private fun events(call: StudioCall): JSONArray {
        fun event(name: String, offset: Long) = jsonOf("name" to name,
            "occurred_at" to call.start.plusSeconds(offset).toString(), "payload" to jsonOf("payload" to
                jsonOf("call_leg_id" to call.leg, "call_control_id" to call.control,
                    "hangup_cause" to "normal_clearing")))
        val events = JSONArray().put(event("call.initiated", -2)).put(event("call.answered", 0))
        if (call.ended) events.put(event("call.hangup", 37))
        return events
    }

    override suspend fun exchange(request: PhoneRequest): JSONObject = synchronized(this) {
        val raw = handle(request)
        JSONObject(raw.toString()) // Never let a reader mutate the fixture's saved state.
    }

    private fun handle(r: PhoneRequest): JSONObject {
        val path = r.parts
        val body = r.body
        val write = r.method != PhoneMethod.GET
        if (write) check(seen.add(checkNotNull(r.once)))
        fun ok(data: Any) = jsonOf("data" to data)
        fun done() = ok(jsonOf("result" to "ok"))
        val group = when {
            path.first() == "phone_numbers" -> numbers
            path.first() == "call_control_applications" -> apps
            path.first() == "outbound_voice_profiles" -> profiles
            path.take(2) == listOf("ai", "assistants") -> assistants
            else -> null
        }
        if (group != null) {
            val index = if (path.first() == "ai") 2 else 1
            val id = path.getOrNull(index)
            if (id == null) {
                if (!write) return ok(JSONArray(group))
                check(r.method == PhoneMethod.POST && group !== numbers)
                val created = JSONObject(checkNotNull(body).toString()).put("id", "created-${phoneId()}")
                group.add(created)
                return ok(created)
            }
            val item = group.singleOrNull { it.word("id") == id } ?: throw PhoneRefused(404)
            if (write) {
                check(r.method == if (group === assistants) PhoneMethod.POST else PhoneMethod.PATCH)
                val update = checkNotNull(body)
                update.keys().forEach { item.put(it, update.get(it)) }
            }
            return ok(item)
        }
        when (path.first()) {
            "balance" -> return ok(jsonOf("balance" to "50.00", "currency" to "USD"))
            "calls" -> {
                if (path.size == 1) {
                    check(r.method == PhoneMethod.POST && body?.word("to") == DEMO_TO)
                    val assistant = checkNotNull(body).getJSONObject("assistant")
                    val call = StudioCall(checkNotNull(r.once), assistant.getString("greeting"),
                        assistant.getJSONArray("tools").objects().any { it.word("type") == "webhook" })
                    calls.add(call)
                    return ok(jsonOf("call_control_id" to call.control, "call_leg_id" to call.leg))
                }
                val call = calls.single { it.control == path[1] }
                if (path.size == 2 && !write) return ok(jsonOf("call_control_id" to call.control,
                    "is_alive" to !call.ended, "call_duration" to if (call.ended) 37 else null))
                check(path[2] == "actions" && r.method == PhoneMethod.POST)
                if (call.ended) throw PhoneRefused(422, ended = true)
                when (path[3]) {
                    "hangup" -> call.ended = true
                    "ai_assistant_add_messages" -> {
                        val commands = checkNotNull(body).getJSONArray("messages").objects()
                        commands.firstOrNull { it.word("role") == "tool" }?.let {
                            call.answer = JSONObject(it.getString("content")).getString("answer")
                        }
                    }
                    else -> error("Unexpected demo call action")
                }
                return done()
            }
            "call_events" -> return ok(events(calls.single { it.leg == r.query["filter[leg_id]"] }))
            "ai" -> {
                check(path[1] == "conversations" && !write)
                if (path.size == 2) {
                    val call = calls.single { "eq.${it.control}" == r.query["metadata->call_control_id"] }
                    return ok(JSONArray().put(jsonOf("id" to call.conversation, "metadata" to
                        jsonOf("call_control_id" to call.control))))
                }
                val call = calls.single { it.conversation == path[2] }
                if (path[3] == "messages") return ok(messages(call))
                check(path[3] == "conversations-insights")
                val summary = if (call.answer.orEmpty() in setOf("Monday", "Tuesday"))
                    "The studio has a ${call.answer} opening." else "The studio answered the call."
                return ok(JSONArray().put(jsonOf("status" to "completed", "conversation_insights" to
                    JSONArray().put(jsonOf("result" to summary)))))
            }
        }
        throw PhoneRefused(404)
    }
}
