package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/** Only the cases that press Send in a new chat may create a session or submit
 * anything. As in gateway/session_controls.py, canonical create resumes the new
 * reference with identical stored and runtime IDs. Never let an unexpected submission
 * reach GatewayDeviceTest's ordinary room, even if the UI reports success. */
internal class ConfigQaTurns {
    private data class Turn(
        val number: Int, val words: String, val input: String, val folder: String?,
        val picture: ByteArray?, val botFolder: String,
    ) {
        val runtime = "palette-run-$number"
        val stored = runtime
        val path = "/studio/samples/$number/Swatch.png"
    }
    private var current: Turn? = null
    private var serial = 0
    private val verbs = ArrayDeque<String>()
    val idle get() = verbs.isEmpty()
    val waiting get() = verbs.firstOrNull() ?: "no new action"

    fun expect(words: String, input: String, folder: String?, picture: ByteArray?, botFolder: String): String {
        check(idle && input.isNotBlank() && words.isNotBlank() && !words.startsWith('/'))
        val turn = Turn(++serial, words, input, folder, picture, botFolder)
        current = turn
        verbs.addLast("session.create")
        if (picture != null) verbs.addLast("image.attach_bytes")
        verbs.addLast("prompt.submit")
        return turn.runtime
    }

    fun respond(method: String, params: JSONObject): JSONObject? {
        when (method) {
            "session.create", "image.attach_bytes", "prompt.submit" -> require(verbs.firstOrNull() == method)
            "slash.exec", "approval.respond", "clarify.respond", "session.interrupt", "session.mutate",
            "session.compress", "session.steer", "session.redirect", "config.set", "profiles.configure",
            "image.attach", "file.attach", "reload.mcp", "message.react" -> error("Unexpected action")
            else -> return null
        }
        val turn = checkNotNull(current)
        require(!params.has("profile") || params.opt("profile") == "default")
        if (method != "session.create") require(params.opt("session_id") == turn.runtime)
        val reply = when (method) {
            "session.create" -> {
                require(!params.has("project_id") && !params.has("messages") && !params.has("session_id"))
                if (turn.folder == null) require(!params.has("cwd") && !params.optBoolean("cwd_explicit"))
                else require(params.opt("cwd") == turn.folder && params.opt("cwd_explicit") == true)
                obj("session_id" to turn.runtime, "stored_session_id" to turn.stored, "profile" to "default",
                    "info" to obj("profile_name" to "default", "cwd" to (turn.folder ?: turn.botFolder),
                        "source" to params.text("source"), "stored_session_id" to turn.stored),
                    "subscription_id" to "stream-${turn.number}", "execution_generation" to 2, "revision" to 1,
                    "messages" to JSONArray(), "message_count" to 0, "running" to false)
            }
            "image.attach_bytes" -> {
                require(params.opt("filename") == "Swatch.png")
                require(params.opt("content_base64") == Base64.getEncoder().encodeToString(checkNotNull(turn.picture)))
                require(!params.has("path"))
                obj("attached" to true, "path" to turn.path, "mime" to "image/png")
            }
            else -> {
                require(params.opt("text") == turn.words && params.opt("submission_id") == "hq-${turn.input}")
                require(!params.has("api_text") && !params.has("truncate_before_row_id"))
                if (turn.picture == null) require(!params.has("attachments"))
                else configQaExact(params.opt("attachments"),
                    JSONArray().put(obj("path" to turn.path, "mime" to "image/png")))
                obj("status" to "started", "admission_id" to "admit-${turn.number}", "user_row_id" to 1,
                    "execution_generation" to 2, "ref" to obj("session_id" to turn.runtime, "profile_id" to "default"))
            }
        }
        verbs.removeFirst()
        return reply
    }
}
