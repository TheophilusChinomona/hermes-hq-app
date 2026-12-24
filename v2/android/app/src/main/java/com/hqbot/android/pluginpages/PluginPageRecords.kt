package com.hqbot.android.pluginpages

import org.json.JSONArray
import org.json.JSONObject

/** Only display fields from known responses survive decoding. No opaque plugin payload reaches Compose. */
internal data class PageRecord(
    val section: String,
    val title: String,
    val body: String = "",
    val detail: String = "",
    val done: Boolean? = null,
)

internal fun PageRead.Records.filtered(query: String, openOnly: Boolean): List<PageRecord> {
    val words = query.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }
    return rows.filter { row ->
        (!openOnly || row.done == false) && words.all { word ->
            listOf(row.title, row.body, row.detail, row.section).any { it.contains(word, ignoreCase = true) }
        }
    }
}

private const val MAX_ROWS = 500
private val cardId = Regex("[a-zA-Z0-9_-]{1,64}")

private fun JSONObject.array(key: String): JSONArray {
    val items = optJSONArray(key) ?: invalid()
    if (items.length() > MAX_ROWS) throw PageProblem(PluginPageIssue.TOO_LARGE)
    return items
}

private fun JSONObject.words(key: String, limit: Int = 500): String {
    if (isNull(key)) return ""
    return visibleText(stringField(key) ?: invalid(), limit)
}

private fun JSONObject.title(key: String = "title"): String = words(key).ifBlank { invalid() }

private fun JSONObject.strings(key: String): List<String> {
    if (!has(key)) return emptyList()
    val entries = array(key)
    return List(entries.length()) { visibleText(entries.opt(it) as? String ?: invalid(), 2_000) }
        .filter(String::isNotBlank)
}

private fun JSONObject.count(key: String, noun: String): String {
    if (!has(key)) return ""
    val number = opt(key) as? Number ?: invalid()
    val value = number.toLong()
    if (value !in 0..Int.MAX_VALUE.toLong() || value.toDouble() != number.toDouble()) invalid()
    return if (value == 1L) "1 $noun" else "$value ${noun}s"
}

private fun joined(vararg words: String): String = words.filter(String::isNotBlank).joinToString(" · ")

internal fun readRecords(root: JSONObject, scope: PageScope, page: PluginPageLink): PageRead.Records {
    if (page.profile !in scope.profiles || page.destination != scope.destination(page.profile, page.plugin, page.pageKey)) invalid()
    if (page.preview != PluginPagePreview.DATA) throw PageProblem(PluginPageIssue.UNSUPPORTED)
    fun verify(row: JSONObject) = row.checkScope(scope, page.profile, page.plugin, page.pageKey)
    verify(root)
    root.checkReply()

    fun objects(parent: JSONObject, key: String): List<JSONObject> {
        if (!parent.has(key)) return emptyList()
        val entries = parent.array(key)
        return List(entries.length()) { index ->
            (entries.optJSONObject(index) ?: invalid()).also { verify(it) }
        }
    }

    val rows = mutableListOf<PageRecord>()
    var remaining = 512 * 1024
    fun add(row: PageRecord) {
        remaining -= row.title.length + row.body.length + row.detail.length
        if (remaining < 0 || rows.size == MAX_ROWS) throw PageProblem(PluginPageIssue.TOO_LARGE)
        rows.add(row)
    }

    when (page.plugin) {
        "field-notes", "notes" -> {
            val fieldNotes = page.plugin == "field-notes"
            val key = if (fieldNotes) "notes" else "items"
            if (!root.has(key)) invalid()
            val seen = mutableSetOf<String>()
            for (note in objects(root, key)) {
                if (fieldNotes) {
                    val id = note.stringField("id")?.takeIf(String::isNotBlank) ?: invalid()
                    if (!seen.add(id)) invalid()
                }
                val done = if (fieldNotes) note.opt("done") as? Boolean ?: invalid() else null
                add(PageRecord("Notes", note.title(), note.words("body", 16_000),
                    if (fieldNotes) note.words("tag", 100) else "", done))
            }
        }

        "memory-wiki" -> {
            if (listOf("subjects", "daily_logs", "recent_sessions", "notes").none(root::has)) invalid()
            fun counts(row: JSONObject) = joined(
                row.count("session_count", "session"), row.count("message_count", "message")
            )
            for (subject in objects(root, "subjects")) {
                val keywords = subject.strings("keywords").joinToString(" · ")
                val snippets = subject.strings("snippets").joinToString("\n")
                add(PageRecord("Subjects", subject.title("name"), snippets, joined(counts(subject), keywords)))
            }
            for (day in objects(root, "daily_logs")) {
                val work = objects(day, "work_items").map { it.title("text") }
                val subjects = objects(day, "subjects").map { it.title("name") }
                add(PageRecord("Daily logs", day.title("date"), work.joinToString("\n"),
                    joined(counts(day), subjects.joinToString(", "))))
            }
            for (session in objects(root, "recent_sessions")) {
                add(PageRecord("Recent sessions", session.title(), session.words("preview", 2_000)))
            }
            if (root.has("notes")) {
                val notes = root.optJSONObject("notes") ?: invalid()
                verify(notes)
                if (!notes.has("memory") && !notes.has("user")) invalid()
                notes.strings("memory").forEach { add(PageRecord("Memory", it)) }
                notes.strings("user").forEach { add(PageRecord("User notes", it)) }
            }
        }

        "hermes-hq-proactive" -> {
            if (listOf("deck_tasks", "pending_offers", "loops", "checkins").none(root::has)) invalid()
            for (task in objects(root, "deck_tasks")) {
                if (task.stringField("status") != "pending") continue
                if (!cardId.matches(task.stringField("card_id").orEmpty())) invalid()
                add(PageRecord("Pending tasks", task.title(), task.words("pitch", 2_000)))
            }
            for (offer in objects(root, "pending_offers")) {
                val delivery = offer.stringField("delivered_to")
                if (delivery == "ideas" || delivery == "checkin" ||
                    (delivery == "chat" && offer.stringField("said_at").isNullOrBlank())
                ) continue
                add(PageRecord("Waiting for you", offer.title(), offer.words("summary", 2_000)))
            }
            for (loop in objects(root, "loops")) {
                if (loop.has("status") && loop.stringField("status") != "open") continue
                add(PageRecord("Open items", loop.title(), loop.words("detail", 2_000)))
            }
            for (check in objects(root, "checkins")) {
                val outcome = check.words("outcome")
                if (outcome.isBlank()) continue
                add(PageRecord("Check-ins", outcome, detail = joined(check.words("slot"), check.words("started_at"))))
            }
        }

        else -> throw PageProblem(PluginPageIssue.UNSUPPORTED)
    }
    return PageRead.Records(rows)
}
