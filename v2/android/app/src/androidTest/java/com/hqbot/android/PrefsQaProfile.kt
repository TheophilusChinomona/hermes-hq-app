package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.util.ArrayDeque

/** A settings server for Ivy. All other profiles and all unreviewed writes are refused.
 * The script distinguishes the two preflight reads from the read after a write.
 */
internal class PrefsQaProfile {
    enum class Result { COMPLETE, THEME_ONLY, LOST_REPLY }

    private val settings = obj(
        "profile" to "ivy",
        "display" to obj("theme" to "dark", "personality" to "concise", "caption" to PREFS_QA_PRIVATE),
        "agent" to obj("max_turns" to 52, "api_key" to PREFS_QA_PRIVATE),
        "toolsets" to JSONArray(listOf("terminal", "memory")),
        "approvals" to obj("mode" to "manual"),
        "mcp_servers" to obj("studio" to obj("env" to obj("INK_TOKEN" to PREFS_QA_PRIVATE))),
        "password" to PREFS_QA_PRIVATE,
    )
    private val defaults = obj(
        "profile" to "ivy", "display" to obj("theme" to "light"),
        "agent" to obj("max_turns" to 90), "toolsets" to JSONArray(listOf("terminal")),
    )
    private val steps = ArrayDeque<String>()
    private var expected: JSONObject? = null
    private var outcome = Result.COMPLETE
    private var active = false
    @Volatile var puts = 0
        private set

    @Synchronized fun current() = settings.copyObject()
    @Synchronized fun peerTheme(value: String) { settings.getJSONObject("display").put("theme", value) }
    @Synchronized fun peerDefault(limit: Int) { defaults.getJSONObject("agent").put("max_turns", limit) }

    @Synchronized fun expect(vararg calls: String, patch: JSONObject? = null, result: Result = Result.COMPLETE) {
        settled()
        require(calls.count { it == "put" } == if (patch == null) 0 else 1)
        active = true
        steps.addAll(calls.toList())
        expected = patch?.copyObject()
        outcome = result
    }

    @Synchronized fun settled() {
        check(steps.isEmpty() && expected == null) { "Incomplete Bot settings review or readback" }
        check(settings.child("agent").text("api_key") == PREFS_QA_PRIVATE &&
            settings.child("display").text("caption") == PREFS_QA_PRIVATE &&
            settings.text("password") == PREFS_QA_PRIVATE &&
            settings.child("mcp_servers").child("studio").child("env").text("INK_TOKEN") == PREFS_QA_PRIVATE)
    }

    @Synchronized fun respond(request: RecordedRequest, path: String): MockResponse? {
        // Unrelated startup reads retain the stock fixture's behavior.
        if (!active && request.method == "GET") return null
        require(request.requestUrl?.encodedQuery == "profile=ivy")
        val next = steps.removeFirst()
        if (next == "put") {
            require(path == "/api/config" && request.method == "PUT")
            val body = JSONObject(request.body.clone().readUtf8())
            val patch = checkNotNull(expected)
            require(prefsQaEqual(body, obj("config" to patch)))
            expected = null
            puts++
            // Only the leaves present in the received request can change the live record.
            val applied = body.getJSONObject("config")
            for (key in applied.keys()) {
                if (outcome == Result.THEME_ONLY && key != "display") continue
                when (key) {
                    "display", "agent" -> {
                        val branch = applied.getJSONObject(key)
                        for (leaf in branch.keys()) settings.getJSONObject(key).put(leaf, branch.get(leaf))
                    }
                    "toolsets" -> settings.put(key, applied.getJSONArray(key))
                    else -> error("Unexpected settings branch")
                }
            }
            if (outcome == Result.LOST_REPLY) return MockResponse().setResponseCode(503)
            return json(obj("ok" to true, "profile" to "ivy"))
        }
        require(request.method == "GET" && request.bodySize == 0L)
        val baseline = next == "defaults"
        require(path == if (baseline) "/api/config/defaults" else "/api/config")
        return when (next) {
            "defaults" -> json(defaults)
            "read" -> json(settings)
            "unavailable" -> MockResponse().setResponseCode(503)
            "wrong" -> json(settings.copyObject().put("profile", "default"))
            else -> error("Unknown profile response")
        }
    }

    private fun json(value: JSONObject) = MockResponse().setHeader("Content-Type", "application/json")
        .setBody(value.toString())
}
