package com.hqbot.android

import okhttp3.WebSocket
import org.json.JSONArray
import org.json.JSONObject

internal data class CheckinsQaTask(
    val id: String, val title: String, val pitch: String, val plan: String, val source: String,
) {
    fun json() = obj("card_id" to id, "title" to title, "pitch" to pitch, "action_prompt" to plan,
        "source" to source, "status" to "pending")

    companion object {
        val LABELS = CheckinsQaTask("pt-labels", "Outline the label set", "Four frames need labels.",
            "Outline four labels for review.", "Frame notes")
        val PROOF = CheckinsQaTask("pt-proof", "Compare the two proofs", "The proofs have different margins.",
            "Compare the margins. Keep both proofs unchanged.", "Print notes")
        // The same card ID on another Bot is deliberately unrelated.
        val IVY = CheckinsQaTask("pt-proof", "Sort the seed packets", "Three packets need sorting.",
            "Sort by planting date.", "Seed notes")
        val TRAY = CheckinsQaTask("pt-tray", "Plan the seed tray", "Two rows are still empty.",
            "Sketch the two rows for review.", "Garden notes")
        val OLD = CheckinsQaTask("pt-old", "Retired print list", "This earlier suggestion was replaced.",
            "List the earlier prints.", "Old notes")
    }
}

/** Only the mock gateway owns this state. Each history read builds a fresh, original tool result.
 * It never copies later plugin decisions into that result, even across a new app process. */
internal class CheckinsQaBot(val profile: String, val name: String, val stored: String, val runtime: String) {
    var socket: WebSocket? = null
    var resumes = 0
    var announcements = 0
    var stateReads = 0
    var overviews = 0
    var installed = true
    var dashboard = false
    val version = "0.8.0-beta.3"
    val settings = obj("enabled" to true, "paused_until" to "", "checkin_time" to "08:10",
        "finds_go_to" to "chat", "daily_message_budget" to 3)
    var manual = false
    var scheduleIssue = false
    var offer = ""
    var loop = false
    var cards = emptyList<CheckinsQaTask>()
    var older = false
    val states = mutableMapOf<String, String>()
    var partial = false
    var changedPlan = false
    var expireOnUndo = false
    var running = false
    var sent: JSONObject? = null
    var queued: JSONObject? = null

    fun profileRow() = obj("name" to profile, "display_name" to name, "canonical_session" to obj("id" to stored),
        "ui_meta_revisions" to obj(), "model" to "Test model")
    fun sidebarRow() = obj("id" to stored, "profile" to profile, "title" to "$name notebook")
    fun directory() = JSONArray().apply {
        if (dashboard && installed) put(obj("name" to "hermes-hq-proactive", "label" to "Proactivity",
            "description" to "Open items and check-ins.", "version" to version, "entry" to "dist/index.js",
            "icon" to "Sunrise", "has_api" to true, "profile" to profile, "tab" to obj("path" to "/proactive")))
    }

    fun status() = obj("version" to version, "profile" to profile, "timezone" to "UTC",
        "schedule_trouble" to if (scheduleIssue) obj("job" to "brief", "kind" to "degraded") else null,
        "settings" to settings, "last_check" to if (manual) obj("summary" to "The frame labels need review.") else null,
        "budgets" to obj("messages_used_today" to 1, "messages_limit_today" to 3))

    fun overview() = obj("profile" to profile, "status" to status(),
        "deck_tasks" to JSONArray(cards.map { card ->
            card.json().put("status", states[card.id] ?: "pending").apply {
                if (changedPlan) put("action_prompt", "A different plan from another device.")
            }
        }),
        "pending_offers" to JSONArray().apply {
            if (offer.isNotEmpty()) put(obj("id" to "mount", "title" to "Review the mount", "summary" to offer))
        },
        "loops" to JSONArray().apply {
            if (loop) put(obj("id" to "paper", "title" to "Choose the paper", "status" to "open",
                "detail" to "Two weights are available."))
        },
        "checkins" to JSONArray().apply {
            if (manual) put(obj("id" to "run-one", "slot" to "manual", "started_at" to "09:20 UTC",
                "outcome" to "One set of labels", "card_ids" to JSONArray().put("pt-labels")))
        })

    private fun result(tasks: List<CheckinsQaTask>) = obj("ok" to true, "profile" to profile,
        "session_id" to runtime, "shown" to tasks.size, "intro" to "Studio suggestions:",
        "tasks" to JSONArray(tasks.map { it.json() }))

    private fun deckRow(id: Int, call: String, tasks: List<CheckinsQaTask>) =
        obj("row_id" to id, "role" to "tool", "tool_call_id" to call, "name" to "proactive_task_deck",
            "result" to result(tasks))

    fun snapshot(): JSONObject {
        val rows = JSONArray().put(obj("role" to "user", "row_id" to 1, "content" to
            if (profile == "default") "Saved studio note" else "Saved garden note"))
        if (older) rows.put(deckRow(4, "old-deck", listOf(CheckinsQaTask.OLD)))
        if (cards.isNotEmpty()) rows.put(deckRow(7, "studio-deck", cards))
        sent?.let { rows.put(obj("role" to "user", "row_id" to 8, "content" to it.getString("text"),
            "submission_id" to it.getString("submission_id"), "delivery" to "sent")) }
        return obj("profile" to profile, "stored_session_id" to stored, "session_id" to runtime,
            "subscription_id" to "sub-$profile", "execution_generation" to 2, "revision" to 5 + resumes,
            "last_sequence" to sequence, "messages" to rows, "running" to running,
            "pending" to JSONArray().apply { queued?.let { put(it) } })
    }

    var sequence = 0L
        private set
    private fun push(type: String, payload: JSONObject) {
        sequence++
        val params = obj("type" to type, "session_id" to runtime, "execution_generation" to 2,
            "subscription_id" to "sub-$profile", "seq" to sequence, "payload" to payload)
        check(checkNotNull(socket).send(obj("method" to "event", "params" to params).toString()))
    }

    // The app receives events on its authenticated socket. A replay gap requests normal session.resume.
    fun reload() = push("session.replay_gap", obj())

    fun streamNewDeck() {
        older = true
        cards = listOf(CheckinsQaTask.LABELS, CheckinsQaTask.PROOF)
        val candidate = obj("title" to "Unadmitted proposal", "pitch" to "This is only an argument.",
            "action_prompt" to "Unreviewed proposal text")
        push("tool.start", obj("name" to "proactive_task_deck", "tool_id" to "studio-deck",
            "arguments" to obj("tasks" to JSONArray().put(candidate))))
        push("tool.complete", obj("name" to "proactive_task_deck", "tool_id" to "studio-deck",
            "result" to result(cards)))
        // A later refused call must not replace the admitted deck or surface its content.
        push("tool.complete", obj("name" to "proactive_task_deck", "tool_id" to "refused",
            "result" to result(listOf(CheckinsQaTask.OLD)).put("ok", false)))
        push("message.complete", obj("text" to ""))
    }
}
