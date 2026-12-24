package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

internal const val CHECK_IN_PATH = "/api/plugins/hermes-hq-proactive"
private const val BASE_CHECK_INS = "0.6.0-beta.6"
private val timeOfDay = Regex("(?:[01]\\d|2[0-3]):[0-5]\\d")
private val versionPattern = Regex("""v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?(?:\+[\w.-]+)?""")
internal fun supportsChecks(current: String, required: String = BASE_CHECK_INS): Boolean {
    fun parse(s: String): List<Int>? {
        val parts = versionPattern.matchEntire(s)?.groupValues ?: return null
        return (1..4).map { if (it == 4 && parts[it].isEmpty()) Int.MAX_VALUE else parts[it].toIntOrNull() ?: return null }
    }
    val a = parse(current) ?: return false
    val b = parse(required) ?: return false
    return a.indices.firstOrNull { a[it] != b[it] }?.let { a[it] > b[it] } ?: true
}

/** Matches HQ's check-in plugin. An older plugin may display its status without exposing write controls. */
internal data class CheckOption(val key: String, val label: String, val initial: Any, val choices: Map<String, String> = emptyMap(),
    val range: IntRange? = null, val minVersion: String = BASE_CHECK_INS, val main: Boolean = false, val note: String = "") {
    fun available(version: String, profile: String) = (!main || profile == "default") && supportsChecks(version, minVersion)
    fun valid(value: Any, profiles: List<String>, owner: String = "default"): Boolean = when {
        initial is Boolean -> value is Boolean
        initial is Int -> value is Int && (range?.contains(value) ?: choices.containsKey(value.toString()))
        initial is List<*> -> value is List<*> && value.size <= 12 && value.distinct().size == value.size &&
            value.all { it is String && it.length in 1..60 && !it.equals(owner, ignoreCase = true) && it in profiles }
        value !is String -> false
        choices.isNotEmpty() -> value in choices
        initial is String && initial.matches(timeOfDay) -> value.matches(timeOfDay)
        else -> value.length <= 2000
    }
    fun display(value: Any) = when (value) {
        is Boolean -> if (value) "On" else "Off"
        is List<*> -> value.joinToString().ifEmpty { "None" }
        else -> choices[value.toString()] ?: value.toString().ifEmpty { "None" }
    }
}

internal val checkGroups = linkedMapOf(
    "Check-ins" to listOf(
        CheckOption("enabled", "Enable check-ins", false),
        CheckOption("paused_until", "Pause", "", mapOf("" to "Resume", "tomorrow" to "Pause until tomorrow"), minVersion = "0.8.0-beta.1")
    ),
    "Delivery" to listOf(
        CheckOption("autonomy_mode", "Speak up", "prep", mapOf("observe" to "Quiet tracking", "prep" to "Send suggestions", "full" to "Overdue first")),
        CheckOption("finds_go_to", "Send suggestions to", "chat", mapOf("chat" to "Bot chat", "ideas" to "Tasks · Ideas", "page" to "Check-ins only")),
        CheckOption("daily_message_budget", "Extra nudges a day", 1, range = 0..10),
        CheckOption("chat_lookup", "Look up details in chat", true)
    ),
    "Schedule" to listOf(
        CheckOption("checkin_days", "Active days", "daily", mapOf("daily" to "Every day", "weekdays" to "Weekdays")),
        CheckOption("morning_checkin", "Morning check-in", true),
        CheckOption("checkin_time", "Morning time", "08:00"),
        CheckOption("morning_all_clear", "Include an all clear", true),
        CheckOption("midday_checkin", "Midday check-in", false),
        CheckOption("midday_time", "Midday time", "13:00"),
        CheckOption("live_radar_hours", "Daytime heads-ups", 0, mapOf("0" to "Off", "2" to "Every 2 hours", "3" to "Every 3 hours", "4" to "Every 4 hours")),
        CheckOption("evening_lookahead", "Night-before heads-up", false, minVersion = "0.7.0-beta.1"),
        CheckOption("evening_time", "Evening time", "20:30", minVersion = "0.7.0-beta.1"),
        CheckOption("quiet_start", "Quiet hours start", "22:00"),
        CheckOption("quiet_end", "Quiet hours end", "08:00")
    ),
    "What to watch" to listOf(
        CheckOption("scan_recent_chats", "Read recent chats", true),
        CheckOption("scout_tools_enabled", "Read connected apps", true, note = "Include linked mail, calendar and work apps."),
        CheckOption("watch_all_bots", "Read other Bots’ reports", true, main = true,
            note = "Include all other Bots when no teammates are selected."),
        CheckOption("watch_bots", "Teammate Bots", emptyList<String>()),
        CheckOption("gbrain_enabled", "Read GBrain knowledge", false, minVersion = "0.8.0-beta.3"),
        CheckOption("focus_note", "Watch for", ""),
        CheckOption("skip_note", "Leave alone", "")
    ),
    "Follow-ups and cost" to listOf(
        CheckOption("in_turn_enabled", "Bring up open items during chats", true),
        CheckOption("max_context_loops", "Open items per chat", 3, range = 0..8),
        CheckOption("pattern_detection_enabled", "Detect recurring patterns", false),
        CheckOption("idle_sweep_enabled", "Refresh open items when idle", true),
        CheckOption("allow_llm_in_sweep", "Use the model while idle", true, note = "Uses your model allowance and may incur costs."),
        CheckOption("scan_lookback_hours", "Chat history", 72, mapOf("24" to "1 day", "48" to "2 days", "72" to "3 days", "168" to "1 week", "336" to "2 weeks")),
        CheckOption("stale_waiting_days", "Days until follow-up", 3, range = 1..30),
        CheckOption("cli_read_enabled", "Allow read-only command-line tools", false, note = "Supported local tools may read mail and calendar directly.")
    )
)
internal val checkOptions = checkGroups.values.flatten().associateBy { it.key }
internal data class CheckItem(val kind: String, val id: String, val title: String, val detail: String, val due: String,
    val draft: Boolean, val urgent: Boolean)
internal data class CheckReport(
    val version: String, val settings: Map<String, Any>, val zone: String, val brain: Boolean, val paused: Boolean,
    val note: String, val next: String, val summary: String, val problem: String, val retry: String?,
    val budget: String, val items: List<CheckItem>, val history: List<Pair<String, String>>
) {
    companion object {
        fun parse(data: JSONObject): CheckReport {
            val status = data.optJSONObject("status") ?: data
            if (!status.has("version") && status.optJSONObject("settings") == null) throw GatewayError("Check-ins didn’t return a status.")
            val fields = status.child("settings")
            val budget = status.child("budgets")
            val inbox = status.child("inbox")
            val settings = checkOptions.mapValues { (key, option) ->
                val v = fields.opt(key)
                when (val default = option.initial) {
                    is Boolean -> v as? Boolean ?: default
                    is Int -> v as? Int ?: default
                    is List<*> -> fields.namesOf(key).take(300)
                    else -> v as? String ?: default
                }
            }.toMutableMap()
            if (status.opt("enabled") is Boolean) settings["enabled"] = status.getBoolean("enabled")
            status.text("autonomy_mode").takeIf(String::isNotEmpty)?.let { settings["autonomy_mode"] = it }
            if (!fields.has("checkin_time") && fields.optInt("brief_hour", -1) in 0..23)
                settings["checkin_time"] = fields.optInt("brief_hour").toString().padStart(2, '0') + ":00"
            if (!fields.has("morning_checkin") && fields.has("daily_brief_enabled"))
                settings["morning_checkin"] = fields.optBoolean("daily_brief_enabled")
            settings["finds_go_to"] = fields.text("finds_go_to").ifEmpty { inbox.text("where", "goes_to").ifEmpty { "chat" } }
            val until = status.text("paused_until").ifEmpty { fields.text("paused_until") }
            val paused = runCatching { Instant.parse(until).isAfter(Instant.now()) }.getOrDefault(false)
            settings["paused_until"] = until
            settings["daily_message_budget"] = fields.optInt("daily_message_budget",
                budget.optInt("messages_limit_today", budget.optInt("messages_limit_24h", budget.optInt("offers_limit_24h", 1))))
            val toChat = inbox.optBoolean("to_chat", settings["finds_go_to"] == "chat")
            val kind = if (toChat) "messages" else "offers"
            val used = budget.optInt(kind + "_used_today", budget.optInt(kind + "_used_24h", 0))
            val limit = budget.optInt(kind + "_limit_today", budget.optInt(kind + "_limit_24h",
                if (toChat) settings["daily_message_budget"] as Int else -1))
            val quantity = if (limit < 0) used.toString() else "$used of $limit"
            val metric = if (toChat) "nudges" else "suggestions"
            val trouble = status.child("schedule_trouble")
            val slot = trouble.text("job").ifEmpty { listOf("brief", "midday", "evening", "radar").find {
                status.text(it + "_job") in setOf("degraded", "unavailable") }.orEmpty() }
            val unsupported = trouble.text("kind") == "unsupported" || status.text(slot + "_job") == "unavailable"
            val problem = when {
                slot.isEmpty() -> ""
                unsupported -> "This gateway cannot schedule check-ins."
                else -> "The $slot schedule needs attention."
            }
            val retry = if (unsupported) null else mapOf("brief" to "checkin_time", "morning" to "checkin_time",
                "midday" to "midday_time", "evening" to "evening_time", "radar" to "live_radar_hours")[slot]
            val items = listOf("task" to "deck_tasks", "offer" to "pending_offers", "loop" to "loops").flatMap { (type, key) ->
                data.rows(key).take(500).mapNotNull { row ->
                    val identifier = row.text(if (type == "task") "card_id" else "id")
                    val title = row.text("title")
                    if (title.isEmpty() || !identifier.matches(Regex("[A-Za-z0-9_-]{1,128}"))) return@mapNotNull null
                    if (type == "task" && (row.text("status") != "pending" || identifier.length > 64)) return@mapNotNull null
                    if (type == "loop" && row.text("status") !in setOf("", "open")) return@mapNotNull null
                    if (type == "offer" && (row.text("delivered_to") in setOf("ideas", "checkin") ||
                        row.text("delivered_to") == "chat" && row.text("said_at").isEmpty())) return@mapNotNull null
                    CheckItem(type, identifier, title, row.text("why", "summary", "pitch", "detail"), row.text("due_at"),
                        row.text("draft_content").isNotBlank(), row.optInt("tier") >= 2)
                }
            }.distinctBy { it.kind to it.id }.sortedByDescending { it.urgent }
            val history = data.rows("checkins").take(100).filter { it.text("id").isNotEmpty() }.map {
                it.text("slot").ifBlank { "Manual" } to listOf(it.text("finished_at", "started_at"), it.text("outcome"),
                    it.namesOf("card_ids").size.let { n -> if (n == 1) "1 suggestion" else "$n suggestions" }).filter(String::isNotBlank).joinToString(" · ")
            }
            return CheckReport(status.text("version"), settings, status.text("timezone"), status.optBoolean("gbrain_available"), paused,
                listOf(inbox.text("note"), status.child("missed_checkin").text("reason")).filter(String::isNotBlank).joinToString(" · "),
                status.child("next_checkin").text("at"), status.child("last_check").text("summary").ifBlank { status.child("last_sweep").text("summary") },
                problem, retry, "$quantity $metric today", items, history)
        }
    }
}

internal class CheckIns(val api: HqApi) {
    private fun checked(response: JSONObject): JSONObject {
        for (data in listOfNotNull(response, response.optJSONObject("status"))) {
            for (key in listOf("profile", "profile_id")) {
                if (data.has(key) && data.opt(key) != api.profile) throw statusError(409)
            }
        }
        return response
    }

    suspend fun read(): CheckReport {
        val result = try { api.request("$CHECK_IN_PATH/overview") }
        catch (e: GatewayError) {
            if (e.code != 404) throw e
            api.request("$CHECK_IN_PATH/status")
        }
        return CheckReport.parse(checked(result))
    }

    private suspend fun write(path: String, method: String, data: JSONObject): CheckReport {
        if (api.readOnly) readOnlyError()
        val receipt = checked(api.request("$CHECK_IN_PATH/$path", method, data))
        if (receipt.opt("ok") == false) throw GatewayError("The gateway declined the change. Refresh the status.")
        return try { read() } catch (_: java.io.IOException) {
            throw GatewayError("The request was accepted. Refresh to check the result before trying again.")
        }
    }

    suspend fun change(before: CheckReport, changes: Map<String, Any>): CheckReport {
        val current = read()
        if (changes.isEmpty() || before.version != current.version) throw statusError(409)
        // An explicit team overrides the all-Bots fallback. A concurrent edit to either
        // field can change who the user agreed to include, even on a sparse PATCH.
        val team = setOf("watch_bots", "watch_all_bots")
        val teamChange = team.any(changes::containsKey)
        if (teamChange && team.any { before.settings[it] != current.settings[it] }) throw statusError(409)
        val body = JSONObject()
        for ((key, value) in changes) {
            val field = checkOptions[key] ?: throw statusError(400)
            if (before.settings[key] != current.settings[key]) throw statusError(409)
            if (!field.available(current.version, api.profile) || key == "gbrain_enabled" && value == true && !current.brain ||
                key == "finds_go_to" && value == "page" && !supportsChecks(current.version, "0.8.0-beta.1")) throw statusError(403)
            if (!field.valid(value, api.profiles, api.profile)) throw GatewayError("Check the value for " + field.label + ".")
            body.put(key, if (value is List<*>) JSONArray(value) else value)
        }
        val result = write("settings", "PATCH", body)
        if (teamChange && team.any { result.settings[it] != (changes[it] ?: current.settings[it]) })
            throw GatewayError("The teammate selection changed. Refresh to check who is included.")
        if (!changes.all { (key, value) ->
            if (key == "paused_until") result.paused == (value == "tomorrow") else result.settings[key] == value
        }) throw GatewayError("Some changes weren’t confirmed. Refresh to review the current settings.")
        return result
    }

    suspend fun runNow(): CheckReport {
        if (read().settings["enabled"] != true) throw GatewayError("Turn on check-ins first.")
        return write("checkin", "POST", obj("slot" to "manual"))
    }

    suspend fun retrySchedule(before: CheckReport): CheckReport {
        val current = read()
        val key = current.retry ?: throw statusError(409)
        if (key != before.retry || before.settings[key] != current.settings[key]) throw statusError(409)
        return write("settings", "PATCH", obj(key to current.settings[key]))
    }

    suspend fun respond(item: CheckItem, accept: Boolean): CheckReport {
        if (item !in read().items) throw statusError(409)
        return when (item.kind) {
            "loop" -> write("loops/" + item.id, "PATCH", obj("status" to if (accept) "resolved" else "dropped"))
            "offer" -> {
                if (item.draft && accept) throw GatewayError("Review the draft in the Bot’s chat.")
                write("offers/" + item.id + "/respond", "POST", obj("action" to if (accept) "accept" else "dismiss"))
            }
            "task" -> {
                if (accept) throw GatewayError("Review this suggestion in chat.")
                write("tasks/" + item.id + "/hide", "POST", JSONObject())
            }
            else -> throw statusError(400)
        }
    }
}
