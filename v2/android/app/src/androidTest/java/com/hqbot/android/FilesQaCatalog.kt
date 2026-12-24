package com.hqbot.android

import com.hqbot.android.FilesQaDocuments.LEDGER
import com.hqbot.android.FilesQaDocuments.ORDER
import com.hqbot.android.FilesQaDocuments.PHOTO
import org.json.JSONArray
import org.json.JSONObject

/** A second, older chat window and a two-page message history are independent cursors. */
internal class FilesQaCatalog(private val scenario: FilesQaCase) {
    private var older = false
    private var scan = 0
    private val read = mutableSetOf<String>()

    fun winterRows() = JSONArray()
        .put(obj("profile" to "ivy", "id" to "1", "row_id" to 1, "role" to "user",
            "content" to "Ivy’s winter session"))
        .put(obj("profile" to "ivy", "id" to "2", "row_id" to 2, "role" to "assistant",
            "content" to "See [the schedule]($LEDGER)"))

    @Synchronized fun requestOlder() {
        check(scenario == FilesQaCase.ARCHIVE && !older && "ivy/winter/0" in read)
        older = true
    }

    @Synchronized fun changeIndex() {
        check(scenario == FilesQaCase.RESCAN && scan < 2)
        check("default/early/1" in read)
        read.clear()
        scan++
    }

    @Synchronized fun verify() {
        when (scenario) {
            FilesQaCase.ARCHIVE -> check(older && "default/photo/0" in read)
            FilesQaCase.RESCAN -> check(scan == 2 && "default/early/1" in read)
            FilesQaCase.HIDE, FilesQaCase.UNPIN ->
                check(read.containsAll(listOf("default/late/0", "default/early/1", "ivy/late/0")))
            FilesQaCase.REVIEW -> check("ivy/winter/0" in read)
            else -> check(read.isEmpty())
        }
    }

    @Synchronized fun index(route: String, query: Map<String, String>): JSONObject {
        val bot = query.getValue("profile")
        require(bot in setOf("default", "ivy"))
        val offset = query.getValue("offset").toInt()
        val result = obj("profile" to bot)
        val archive = scenario in setOf(FilesQaCase.ARCHIVE, FilesQaCase.REVIEW)
        require(archive || scenario in setOf(FilesQaCase.HIDE, FilesQaCase.UNPIN, FilesQaCase.RESCAN))
        if (route == "/api/profiles/sessions") {
            require(query == mapOf("profile" to bot, "limit" to "50", "offset" to offset.toString(),
                "min_messages" to "1", "archived" to "exclude", "order" to "recent"))
            val chats = JSONArray()
            fun chat(id: String, title: String, time: Long, count: Int = 1) {
                chats.put(obj("id" to id, "title" to title, "profile" to bot,
                    "last_active" to time, "message_count" to count))
            }
            when {
                offset == 50 -> {
                    require(older && bot == "default")
                    chat("photo", "Autumn swatches", 1_650_000_000L)
                }
                offset != 0 -> error("Unexpected chat window")
                archive && bot == "ivy" -> chat("winter", "Winter inventory", 1_690_000_000L, 2)
                scenario == FilesQaCase.ARCHIVE -> {
                    // A full first window without forcing fifty transcript downloads.
                    chat("recent", "Recent work", 1_750_000_000L)
                    repeat(49) { n ->
                        chats.put(obj("id" to "internal-$n", "profile" to bot, "source" to "subagent"))
                    }
                }
                archive -> Unit
                bot == "ivy" -> chat("late", "Ivy copies", 1_680_000_000L)
                else -> {
                    chat("late", "Latest order", 1_710_000_000L)
                    chat("early", "Early order", 1_700_000_000L, 2)
                }
            }
            return result.put("sessions", chats)
        }
        val sid = route.removePrefix("/api/sessions/").removeSuffix("/messages")
        require(route == "/api/sessions/$sid/messages")
        require(query == mapOf("profile" to bot, "limit" to "100", "offset" to offset.toString(),
            "order" to "oldest", "include_compacted" to "true"))
        val key = "$bot/$sid/$offset"
        if (key == "ivy/winter/0") {
            require(archive)
            read += key
            return result.put("session_id", sid).put("messages", winterRows())
                .put("pagination", obj("limit" to 100, "has_more" to false, "total" to 2))
        }
        val message = obj("profile" to bot, "role" to "assistant", "id" to "$sid-$offset")
        val content = when (key) {
            "default/recent/0" -> { require(scenario == FilesQaCase.ARCHIVE); "The paper is ready." }
            "default/photo/0" -> { require(older); "MEDIA:$PHOTO" }
            "default/late/0", "ivy/late/0" -> { require(!archive); "Saved $ORDER" }
            "default/early/0" -> {
                require(!archive)
                if (scan == 1) "Draft /archive/partial.txt" else "See $ORDER and $ORDER"
            }
            "default/early/1" -> {
                require("default/early/0" in read)
                if (scan == 1) result.put("reset", true)
                if (scan == 2) "The duplicate was removed." else "Revised $ORDER"
            }
            else -> error("Unexpected indexed session")
        }
        read += key
        val more = key == "default/early/0"
        return result.put("session_id", sid).put("messages", JSONArray().put(message.put("content", content)))
            .put("pagination", obj("limit" to 1, "has_more" to more, "total" to if (sid == "early") 2 else 1))
    }
}
