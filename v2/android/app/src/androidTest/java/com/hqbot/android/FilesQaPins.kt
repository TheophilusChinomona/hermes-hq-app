package com.hqbot.android

import com.hqbot.android.FilesQaDocuments.LEDGER
import com.hqbot.android.FilesQaDocuments.ORDER
import com.hqbot.android.FilesQaDocuments.REPORT
import org.json.JSONArray
import org.json.JSONObject

/** The pins document belongs to default even when a file belongs to Ivy. */
internal class FilesQaPins(private val scenario: FilesQaCase) {
    enum class Edit { PIN, RENAME, REMOVE }

    private val key = "hermes-hq-sync.pins"
    private var revision = 7
    private var pending: Edit? = null
    private var checked = false
    private var readback = false
    private val applied = mutableListOf<Edit>()
    private val edits = when (scenario) {
        FilesQaCase.ARCHIVE -> listOf(Edit.PIN, Edit.RENAME)
        FilesQaCase.UNPIN -> listOf(Edit.REMOVE)
        else -> emptyList()
    }

    private fun pin(bot: String, path: String, sid: String, chat: String, name: String, time: Number) =
        obj("id" to "$bot\u001f$path", "profile" to bot, "kind" to "file", "value" to path,
            "sessionId" to sid, "sessionTitle" to chat, "label" to path.substringAfterLast('/'),
            "title" to name, "size" to "small", "pinnedAt" to time)

    private fun ledger(time: Number) = pin("ivy", LEDGER, "winter", "Winter inventory", "Winter schedule", time)
    private val seed = JSONArray().apply {
        when (scenario) {
            FilesQaCase.ASK, FilesQaCase.LIMITED ->
                put(pin("default", REPORT, "room", "Gallery plans", "Print totals", 1_700_000_000))
            FilesQaCase.REVIEW -> put(ledger(1_700_000_000))
            FilesQaCase.ARCHIVE, FilesQaCase.HIDE, FilesQaCase.UNPIN -> {
                if (scenario == FilesQaCase.UNPIN)
                    put(pin("default", ORDER, "late", "Latest order", "Maple order", 1_710_000_000))
                put(pin("ivy", ORDER, "late", "Ivy copies", "Ivy order", 1_680_000_000)
                    .put("version", 3).put("futureField", "preserve"))
            }
            else -> Unit
        }
    }
    private var envelope = obj("v" to 1, "at" to 1_700_000_000_000L, "data" to obj(
        "pages" to JSONArray().put(obj("id" to "main", "name" to "Main", "symbol" to "house.fill")),
        "pins" to seed, "layoutHint" to "preserve"))

    @Synchronized fun approve(edit: Edit) {
        check(pending == null && !readback && edits.getOrNull(applied.size) == edit)
        pending = edit
        checked = false
    }

    @Synchronized fun verify() {
        check(pending == null && !readback && applied == edits) { "Unconfirmed dashboard edit in $scenario" }
    }

    @Synchronized fun roster(maple: JSONObject, input: JSONObject): JSONObject {
        require(input.keys().asSequence().all { it in setOf("include_sessions", "profile") })
        if (input.opt("include_sessions") == false) {
            checked = true
            readback = false
        }
        val owner = maple.copyObject().put("ui_meta", obj(key to envelope.copyObject()))
            .put("ui_meta_revisions", obj(key to revision))
        if (scenario == FilesQaCase.LIMITED) owner.put("read_only", true)
        val ivy = obj("name" to "ivy", "display_name" to "Ivy", "canonical_session" to obj("id" to "ivy-home"))
        return obj("profiles" to JSONArray().put(owner).put(ivy))
    }

    @Synchronized fun configure(input: JSONObject): JSONObject {
        val edit = checkNotNull(pending)
        require(checked && !readback && input.optString("profile", "default") == "default")
        val next = input.getJSONObject("ui_meta").getJSONObject(key)
        val at = next.getLong("at")
        require(at > envelope.getLong("at"))
        val old = envelope.getJSONObject("data").rows("pins")
        val expected = when (edit) {
            Edit.PIN -> {
                val time = next.getJSONObject("data").getJSONArray("pins").getJSONObject(0).get("pinnedAt") as Number
                require(time.toDouble() == at / 1000.0)
                listOf(ledger(time)) + old
            }
            Edit.RENAME -> listOf(old.first().copyObject().put("title", "Winter timetable")) + old.drop(1)
            Edit.REMOVE -> old.filterNot { it.text("profile") == "default" && it.text("value") == ORDER }
        }
        val wanted = envelope.copyObject().put("at", at).put("by", "HQ Bot")
        wanted.getJSONObject("data").put("pins", JSONArray(expected))
        val params = obj("name" to "default", "ui_meta" to obj(key to wanted),
            "ui_meta_expected_revisions" to obj(key to revision))
        if (input.has("profile")) params.put("profile", "default")
        exact(input, params)
        revision++
        envelope = next.copyObject()
        pending = null
        applied += edit
        readback = true
        // An older gateway acknowledges the write without returning the new revision.
        // A fresh profiles.list must see the exact document before success is reported.
        return obj("ok" to true, "applied" to obj("ui_meta" to true))
    }

    private fun exact(actual: Any, expected: Any) {
        when (expected) {
            is JSONObject -> {
                require(actual is JSONObject && actual.length() == expected.length())
                for (field in expected.keys()) exact(actual.get(field), expected.get(field))
            }
            is JSONArray -> {
                require(actual is JSONArray && actual.length() == expected.length())
                for (i in 0 until expected.length()) exact(actual.get(i), expected.get(i))
            }
            is Number -> require(actual is Number && actual.toDouble() == expected.toDouble())
            else -> require(actual == expected)
        }
    }
}
