package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/**
 * A pre-hosting mobile gateway. Two profiles refer to one version-2 room by name.
 * Session titles, stored IDs and runtime IDs deliberately have different meanings.
 */
internal class LoopbackAppRoom(private val owner: JSONObject, ivy: JSONObject) {
    private var revision = 4
    private var title = ""
    private val messages = JSONArray()
    private val mirror get() = owner.child("ui_meta").child(META)
    private val log get() = mirror.child("rooms")
        .getJSONObject(if (mirror.getInt("version") < 3) NAME else "name:$NAME").rows("log")

    init {
        for (profile in listOf(owner, ivy)) {
            profile.put("ui_meta", obj("hermes-bots" to obj("group" to NAME, "groups" to JSONArray(listOf(NAME)))))
            profile.child("ui_meta_revisions").put("hermes-bots", 2)
        }
        val seats = JSONArray().put(obj("name" to "default", "handle" to "hermes", "color" to "teal"))
            .put(obj("name" to "ivy", "handle" to "ivy"))
        val first = obj("id" to "sample", "at" to 1_760_000_000_000L,
            "from" to obj("kind" to "member", "name" to "default"), "text" to PREVIOUS)
        val room = obj("revision" to 3, "members" to seats, "log" to JSONArray().put(first),
            "margin" to obj("unit" to "mm"))
        owner.child("ui_meta").put(META, obj("version" to 2, "rooms" to obj(NAME to room),
            "deleted" to obj("Old proofs" to 2), "edition" to "spring"))
        owner.child("ui_meta_revisions").put(META, revision)
    }

    fun call(method: String, p: JSONObject): JSONObject {
        when (method) {
            "groups.capabilities", "groups.list" -> throw GroupRpcFailure(-32601, "Method not found")
            "profiles.configure" -> return save(p)
        }
        require(p.text("profile") == "ivy")
        val session = p.text("session_id")
        val expected = "Group: $NAME · " + log[1].getString("thread")
        return when (method) {
            "session.resume" -> {
                if (session == expected && title.isEmpty()) throw GroupRpcFailure(4007, "Session not found")
                require(title == expected && session == STORED)
                snapshot()
            }
            "session.create" -> {
                require(title.isEmpty() && p.getString("title") == expected && p.getBoolean("hidden") &&
                    p.getBoolean("room_plumbing") && p.getBoolean("follow_profile_config") &&
                    p.text("idempotency_key").isNotBlank())
                title = expected
                snapshot()
            }
            "prompt.submit" -> {
                require(title == expected && session == RUNTIME && messages.length() == 0)
                val prompt = p.getString("text")
                require(prompt.startsWith("[Group chat: \"$NAME\"] You are @ivy,") &&
                    PREVIOUS in prompt && log[1].getString("text") in prompt)
                messages.put(obj("role" to "user", "content" to prompt))
                messages.put(obj("role" to "assistant", "content" to ANSWER))
                messages.put(obj("role" to "assistant", "hidden" to true, "channel" to "analysis", "content" to PRIVATE))
                // The gateway completed the work, but could not return a usable receipt.
                // Keep the socket alive so recovery is independent of reconnect timing.
                throw GroupRpcFailure(-32000, "Receipt unavailable")
            }
            else -> error("Unexpected legacy group action")
        }
    }

    private fun snapshot() = obj("profile" to "ivy", "session_id" to RUNTIME, "stored_session_id" to STORED,
        "info" to obj("profile_name" to "ivy", "title" to title, "stored_session_id" to STORED),
        "title" to title, "hidden" to true, "room_plumbing" to true, "running" to false,
        "message_count" to messages.length(), "messages" to messages, "messages_omitted" to false,
        "pending" to JSONArray(), "open_requests" to JSONArray())

    private fun save(p: JSONObject): JSONObject {
        val meta = p.getJSONObject("ui_meta")
        val expected = p.getJSONObject("ui_meta_expected_revisions")
        require(p.text("name") == "default" && meta.length() == 1 && expected.length() == 1 &&
            expected.getLong(META) == revision.toLong())
        val next = meta.getJSONObject(META)
        val room = next.getJSONObject("rooms").getJSONObject("name:$NAME")
        require(next.getInt("version") == 3 && room.getInt("revision") == revision + 1 &&
            room.getJSONArray("log").length() == log.size + 1)
        owner.child("ui_meta").put(META, next.copyObject())
        revision++
        owner.child("ui_meta_revisions").put(META, revision)
        return obj("ok" to true, "applied" to obj("ui_meta" to true, "ui_meta_revisions" to obj(META to revision)))
    }

    companion object {
        const val META = "hermes-bots-groups"
        const val NAME = "Paper archive"
        const val PREVIOUS = "The deckled paper is ready."
        const val ANSWER = "I chose the blue sheet."
        const val PRIVATE = "Internal worksheet for Ivy only"
        const val STORED = "ivy-archive-stored"
        const val RUNTIME = "ivy-archive-runtime"
    }
}
