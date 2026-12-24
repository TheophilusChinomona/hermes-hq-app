package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** Per sample Bot. Changes are confined to this workspace and never create a real schedule. */
internal class SampleCheckIns {
    private val settings = obj("enabled" to true, "daily_message_budget" to 2, "checkin_days" to "weekdays",
        "finds_go_to" to "ideas", "watch_all_bots" to false, "watch_bots" to JSONArray())
    private val offers = mutableListOf(
        obj("id" to "materials", "title" to "Review the sample finishes", "summary" to "Oak and brass are ready for review.", "tier" to 2),
        obj("id" to "invite", "title" to "Check the invitation draft", "draft_content" to "Fictional draft for review.")
    )
    private val loops = mutableListOf(obj("id" to "lobby", "title" to "Confirm delivery time", "status" to "open"))
    private val history = mutableListOf(obj("id" to "first", "slot" to "morning", "outcome" to "Two suggestions",
        "started_at" to "Monday at 8 AM", "card_ids" to JSONArray(listOf("materials", "invite"))))
    fun request(path: String, method: String, body: JSONObject?): JSONObject {
        val route = path.removePrefix("$CHECK_IN_PATH/")
        when {
            route == "overview" && method == "GET" -> return obj(
                "status" to obj("version" to "0.8.0", "settings" to settings.copyObject(), "timezone" to "America/Chicago",
                    "gbrain_available" to true, "last_check" to obj("summary" to "The studio has three open items."),
                    "budgets" to obj("offers_limit_today" to 5, "offers_used_today" to 2)),
                "pending_offers" to JSONArray(offers), "loops" to JSONArray(loops), "checkins" to JSONArray(history))
            route == "settings" && method == "PATCH" && body != null -> for (key in body.keys()) {
                val value = body.get(key)
                settings.put(key, if (key == "paused_until" && value == "tomorrow")
                    java.time.Instant.now().plusSeconds(86400).toString() else value)
            }
            route == "checkin" && method == "POST" && body?.text("slot") == "manual" ->
                history.add(0, obj("id" to id(), "slot" to "Manual", "started_at" to "Just now", "outcome" to "Sample completed"))
            method == "PATCH" && route == "loops/lobby" -> loops.clear()
            method == "POST" && route.startsWith("offers/") && route.endsWith("/respond") ->
                offers.removeAll { it.text("id") == route.split("/")[1] }
            else -> throw statusError(404)
        }
        return obj("ok" to true)
    }
}
