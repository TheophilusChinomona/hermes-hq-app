package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal const val QA_MADE_FILE = "/studio/Counts.tile.json"
internal const val QA_COPY_FILE = "/studio/Variation.tile.json"

/** A maker has a live runtime, a distinct durable chat, one admission and one generation. */
internal class DashboardMakerWire(private val gate: DashboardQaGate) {
    private class Turn(val number: Int, val id: String, val prompt: String) {
        val runtime = "maker-runtime-$number"
        val stored = "maker-store-$number"
        val admission = "accepted-$number"
        val generation = 70 + number
        var sent = false
        var result: String? = null
        var stale = false
        var receipts = 0
        var transcripts = 0

        fun receipt() = obj("admission_id" to admission, "input_id" to id,
            "ref" to obj("session_id" to runtime, "profile_id" to "default"),
            "execution_generation" to if (stale) generation + 1 else generation,
            "status" to if (result == null) "started" else "terminal",
            "outcome" to if (result == null) null else "completed")

        fun transcript(): JSONObject {
            val path = requireNotNull(result)
            require(sent && !stale)
            fun row(n: Int, role: String, text: String) = obj("row_kind" to "message", "role" to role,
                "row_id" to n, "session_id" to stored, "profile" to "default", "input_id" to id,
                "admission_id" to admission, "execution_generation" to generation, "text" to text)
            val rows = JSONArray().put(row(1, "user", prompt))
                .put(row(2, "tool", "MEDIA:/studio/Unselected.tile.json"))
                .put(row(3, "assistant", "The print count is ready.\nMEDIA:$path"))
            return obj("session_id" to stored, "profile" to "default", "rows" to rows,
                "order" to "latest", "reset" to false, "next_cursor" to JSONObject.NULL)
        }
    }

    private val turns = mutableListOf<Turn>()
    private val documents = mutableMapOf<String, String>()
    private val reads = ArrayDeque<Triple<String, String, String>>()
    private var approved: Turn? = null

    @Synchronized fun verify() {
        gate.verify()
        check(approved == null && reads.isEmpty()) { "Missing reviewed source read or send" }
    }

    @Synchronized fun expectFiles(vararg sources: Pair<String, Int>) {
        verify()
        for ((path, turn) in sources) {
            for (method in listOf("stat", "download", "stat"))
                reads.addLast(Triple(method, path, "maker-store-$turn"))
        }
    }

    @Synchronized fun expectPreview(path: String, turn: Int) {
        verify()
        for (method in listOf("stat", "download")) reads.addLast(Triple(method, path, "maker-store-$turn"))
    }

    @Synchronized fun allowSend(review: String, source: Pair<String, Int>?) {
        verify()
        val id = review.substringAfterLast("\n\nTile request ")
        require(UUID.fromString(id).toString() == id && turns.none { it.id == id })
        if (source != null) expectFiles(source, source)
        approved = Turn(turns.size + 1, id, review)
        gate.allow("describe", "new chat", "submit")
    }

    @Synchronized fun rpc(method: String, input: JSONObject): JSONObject {
        return when (method) {
            "runtime.describe" -> {
                gate.saw("describe")
                require(input.length() == 0)
                obj("profile_id" to "default", "session_create" to obj("sources" to JSONArray().put("gui"),
                    "parameters" to JSONArray(listOf("source", "request_id", "yolo"))))
            }
            "session.create" -> {
                gate.saw("new chat")
                val turn = requireNotNull(approved)
                sameDashboardJson(input, obj("source" to "gui", "profile" to "default",
                    "request_id" to turn.id, "yolo" to false))
                turns.add(turn)
                obj("session_id" to turn.runtime, "stored_session_id" to turn.stored, "profile" to "default",
                    "info" to obj("profile_name" to "default", "profile_id" to "default", "source" to "gui",
                        "desktop_protocol" to "hermes-gateway-v1", "edit_approval_policy" to "ask", "yolo" to false),
                    "message_count" to 0, "running" to false, "messages" to JSONArray(),
                    "pending" to JSONArray(), "prompts" to JSONArray())
            }
            "prompt.submit" -> {
                gate.saw("submit")
                val turn = requireNotNull(approved)
                require(turn === turns.last() && !turn.sent && reads.isEmpty())
                sameDashboardJson(input, obj("profile" to "default", "session_id" to turn.runtime,
                    "input_id" to turn.id, "text" to turn.prompt))
                turn.sent = true
                approved = null
                turn.receipt()
            }
            "prompt.receipt" -> {
                val turn = turns.last()
                require(turn.sent)
                sameDashboardJson(input, obj("session_id" to turn.runtime, "admission_id" to turn.admission))
                turn.receipts++
                turn.receipt()
            }
            "session.transcript" -> {
                val turn = turns.last()
                sameDashboardJson(input, obj("session_id" to turn.stored, "profile" to "default",
                    "order" to "latest", "limit" to 90))
                turn.transcripts++
                turn.transcript()
            }
            else -> error("Unexpected maker operation")
        }
    }

    @Synchronized fun complete(path: String, title: String, value: Int, stale: Boolean = false) {
        verify()
        val turn = turns.last()
        check(turn.sent && turn.result == null && turn.receipts > 0 && turn.transcripts == 0)
        turn.stale = stale
        turn.result = path
        replace(path, title, value)
    }

    @Synchronized fun correctReceipt() {
        val turn = turns.last()
        check(turn.stale && turn.transcripts == 0)
        turn.stale = false
    }

    @Synchronized fun replace(path: String, title: String, value: Int) {
        documents[path] = obj("source" to "Print ledger", "seconds" to 0, "cards" to JSONArray()
            .put(obj("kind" to "metric", "title" to title, "value" to value))).toString()
    }

    @Synchronized fun file(request: RecordedRequest, route: String): MockResponse {
        val (operation, path, sid) = reads.removeFirst()
        require(request.method == "GET" && route == "/api/fs/$operation")
        dashboardQuery(request, "profile" to "default", "path" to path, "session_id" to sid)
        val content = documents.getValue(path)
        return if (operation == "stat") dashboardStat(path, "default", sid, content)
        else dashboardDownload(path, content)
    }

    @Synchronized fun finish(count: Int) {
        verify()
        check(turns.size == count && turns.all { it.sent && it.transcripts >= 3 && it.receipts >= 4 })
        check(JSONObject(documents.getValue(QA_MADE_FILE)).rows("cards").single().getInt("value") ==
            if (count == 1) 18 else 17)
        if (count == 3) check(JSONObject(documents.getValue(QA_COPY_FILE)).rows("cards").single().getInt("value") == 23)
    }
}
