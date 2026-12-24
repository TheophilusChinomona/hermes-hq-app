package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject

internal enum class FilesQaCase {
    ARCHIVE, RESCAN, FOLDERS, OWNERSHIP, DIFFS, MOVED, PINNED_CHANGES, NOTES, SHEETS, HIDE, UNPIN, REVIEW, ASK, LIMITED
}

/** Only installed by the W30–W35 tests. The existing harness owns login, TLS and the socket. */
internal class FilesQaGateway(
    val scenario: FilesQaCase,
    maple: JSONObject,
    room: JSONObject,
    private val messages: List<JSONObject>
) {
    val reads = FilesQaReads()
    val catalog = FilesQaCatalog(scenario)
    val pins = FilesQaPins(scenario)

    private val gallery = room.copyObject().put("cwd", FilesQaDocuments.HOME)
    private val owner = maple.copyObject().put("canonical_session", gallery)
    private val winter = obj("id" to "winter", "profile" to "ivy", "title" to "Winter inventory",
        "cwd" to "/paper", "message_count" to 2)
    @Volatile private var reviewing = false
    @Volatile private var failure: String? = null

    fun approveIvyChat() {
        check(scenario == FilesQaCase.REVIEW && !reviewing)
        reviewing = true
    }

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    fun verify() {
        checkRequests()
        reads.done()
        catalog.verify()
        pins.verify()
    }

    // A rejected request fails the test even if the UI falls back to cached data. Never log
    // the URL query, HTTP headers, message body, or parameters of an unrelated RPC.
    @Synchronized private fun reject(operation: String, e: Exception) {
        val at = e.stackTrace.firstOrNull { it.fileName?.startsWith("FilesQa") == true }
        failure = failure ?: "Unexpected $operation in $scenario at ${at?.fileName}#${at?.lineNumber}"
    }

    fun http(request: RecordedRequest, route: String): MockResponse? {
        val url = request.requestUrl ?: return null
        val sidebar = route == "/api/profiles/sessions/sidebar"
        val listing = route == "/api/profiles/sessions" && url.queryParameter("min_messages") != null
        val index = listing || route.startsWith("/api/sessions/") && route.endsWith("/messages") &&
            (url.queryParameter("include_compacted") != null || route != "/api/sessions/room/messages")
        val source = route == "/api/sessions/winter"
        val file = route.startsWith("/api/fs/") || route.startsWith("/api/git/") ||
            route == "/api/files" || route.startsWith("/api/files/")
        if (!sidebar && !index && !source && !file) return null
        return try {
            require(request.method == "GET" && request.bodySize == 0L)
            require(url.queryParameterNames.size == url.querySize)
            val query = url.queryParameterNames.associateWith { requireNotNull(url.queryParameter(it)) }
            when {
                sidebar -> {
                    val chats = JSONArray().put(gallery)
                    if (scenario == FilesQaCase.REVIEW) chats.put(winter)
                    filesQaJson(obj("recents" to obj("sessions" to chats)))
                }
                source -> {
                    require(reviewing && query["profile"] == "ivy")
                    filesQaJson(winter)
                }
                index -> filesQaJson(catalog.index(route, query))
                else -> reads.take(route, query)
            }
        } catch (e: Exception) {
            reject("file HTTP request", e)
            MockResponse().setResponseCode(400)
        }
    }

    fun rpc(method: String, input: JSONObject): JSONObject? = try {
        when (method) {
            "profiles.list" -> pins.roster(owner, input)
            "profiles.configure" -> pins.configure(input)
            "session.resume" -> {
                val id = input.getString("session_id")
                val ivy = id == "winter"
                val profile = input.optString("profile", "default")
                require(if (ivy) reviewing && profile == "ivy" else id == "room" && profile == "default")
                val cwd = if (ivy) "/paper" else FilesQaDocuments.HOME
                obj("session_id" to if (ivy) "winter-rt" else "rt", "stored_session_id" to id,
                    "profile" to profile, "execution_generation" to 2, "revision" to 5,
                    "info" to obj("profile_name" to profile, "cwd" to cwd), "cwd" to cwd,
                    "messages" to if (ivy) catalog.winterRows() else JSONArray(messages),
                    "subscription_id" to "sub-$id", "prompts" to JSONArray())
            }
            "session.transcript" -> when (input.text("session_id")) {
                "room", "rt" -> {
                    require(input.optString("profile", "default") == "default")
                    null // The harness serves the original Maple transcript.
                }
                "winter", "winter-rt" -> {
                    require(reviewing && input.text("profile") == "ivy")
                    obj("session_id" to "winter-rt", "profile" to "ivy",
                        "execution_generation" to 2, "rows" to catalog.winterRows())
                }
                else -> error("Indexing must not open another chat")
            }
            "prompt.submit", "file.attach", "session.create", "session.mutate", "session.steer",
            "session.redirect", "config.set", "slash.exec" -> error("The library cannot send or execute a draft")
            else -> null
        }
    } catch (e: Exception) {
        reject(method, e)
        obj("ok" to false, "error" to "Unexpected fixture operation")
    }
}
