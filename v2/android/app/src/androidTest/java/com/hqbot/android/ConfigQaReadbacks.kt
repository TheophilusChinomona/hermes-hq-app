package com.hqbot.android

import androidx.compose.ui.test.*
import okhttp3.HttpUrl
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

/** Gateway-owned outcomes exposed through the same directory and live session APIs
 * used by Android. ConfigQaGateway serializes calls to this object. */
internal class ConfigQaReadbacks {
    private var journal = false
    private var discovery: JSONObject? = null
    private val reads = mutableSetOf<String>()

    fun history(record: JSONObject) {
        val policy = record.getJSONObject("compression")
        check(policy.getBoolean("enabled") && policy.getInt("protect_last_n") == 7)
        check(policy.getDouble("threshold") == 0.35 && policy.getDouble("target_ratio") == 0.2)
        journal = true
    }

    fun projects(record: JSONObject) {
        val desktop = record.getJSONObject("desktop")
        check(desktop.getBoolean("repo_scan_enabled"))
        check(record.getJSONObject("terminal").getString("cwd") == "/studio/bench")
        val roots = desktop.namesOf("repo_scan_roots")
        val excluded = desktop.namesOf("repo_scan_exclude_paths")
        val rows = JSONArray()
        for (folder in roots - excluded.toSet()) {
            val name = if (folder == "/studio/print room") "Paper proofs" else "Excluded archive"
            rows.put(obj("id" to "scan-${rows.length()}", "name" to name, "primary_path" to folder,
                "isAuto" to true, "sessionCount" to 1, "previewSessions" to JSONArray().put(
                    obj("id" to "layout", "profile" to "default", "title" to "Layout notes", "cwd" to folder))))
        }
        discovery = obj("projects" to rows)
    }

    fun handles(route: String) = journal && route == "/api/profiles/sessions/sidebar" ||
        discovery != null && route in setOf("/api/profiles/sessions", "/api/fs/default-cwd")

    fun read(url: HttpUrl): JSONObject {
        if (url.encodedPath == "/api/profiles/sessions/sidebar") {
            require(journal)
            return obj("recents" to obj("sessions" to JSONArray()
                .put(obj("id" to "room", "profile" to "default", "title" to "Gallery plans"))
                .put(obj("id" to "proof-log", "profile" to "default", "title" to "Proof journal",
                    "message_count" to 80, "last_active" to timeNow() / 1000))))
        }
        require(url.queryParameterValues("profile") == listOf("default"))
        return if (url.encodedPath == "/api/fs/default-cwd") obj("cwd" to "/studio/bench")
        else obj("sessions" to JSONArray())
    }

    fun rpc(method: String, params: JSONObject): JSONObject? {
        if (discovery != null && method in setOf("projects.list", "projects.tree")) {
            require(!params.has("profile") || params.opt("profile") == "default")
            reads += method
            return if (method == "projects.list") obj("projects" to JSONArray()) else discovery
        }
        if (!journal) return null
        val id = params.text("session_id")
        if (method == "session.resume" && id == "proof-log") {
            reads += method
            val rows = JSONArray()
            for (n in 1..80) rows.put(obj("row_id" to n, "role" to if (n % 2 == 1) "user" else "assistant",
                "content" to "Paper proof $n"))
            return obj("session_id" to "proof-runtime", "stored_session_id" to id, "profile" to "default",
                "execution_generation" to 4, "subscription_id" to "proof-stream", "revision" to 80,
                "messages" to rows, "message_count" to rows.length())
        }
        if (id != "proof-runtime" || method != "session.usage") return null
        reads += method
        return obj("session_id" to id, "stored_session_id" to "proof-log", "profile" to "default",
            "usage" to obj("total" to 35000, "context_used" to 35000, "context_max" to 100000, "compressions" to 0))
    }

    fun verify() {
        if (journal) check(reads.containsAll(setOf("session.resume", "session.usage")))
        if (discovery != null) check(reads.containsAll(setOf("projects.list", "projects.tree")))
    }
}

internal fun ConfigQaUi.reviewContext() {
    wire.readbacks(history = true)
    restart()
    chat()
    tab("sessions")
    tap(hasText("Proof journal"))
    until { ui.runOnIdle { model.chat?.rows?.lastOrNull()?.text == "Paper proof 80" } }
    await(hasTestTag("transcript"))
    ui.assertVisibleReply("Paper proof 80")
    val recent = (74..80).map { "Paper proof $it" }
    ui.runOnIdle {
        assertEquals("proof-log", model.selected?.sid)
        assertEquals("default", model.selected?.profile)
        val state = checkNotNull(model.chat)
        assertEquals(80, state.rows.size)
        assertEquals(recent, state.rows.takeLast(7).map { it.text })
    }
    tap(hasContentDescription("Chat Actions"))
    tap(popup and hasText("Session Info"))
    await(hasTestTag("session.info"))
    await(hasText("35%", substring = true))
    // Only the gateway estimates context. A usage tick must preserve the transcript.
    event("session.usage", obj("usage" to obj("context_used" to 20000, "context_max" to 100000,
        "compressions" to 1, "total" to 37000)), "proof-runtime")
    await(hasText("20%", substring = true))
    ui.runOnIdle {
        val state = checkNotNull(model.chat)
        assertEquals(1L, state.liveInfo.usage.compressions)
        assertEquals(20000L, state.liveInfo.usage.used)
        assertEquals(80, state.rows.size)
        assertEquals(recent, state.rows.takeLast(7).map { it.text })
    }
    tap(hasTestTag("session.info.back"))
    await(hasTestTag("transcript"))
    ui.assertVisibleReply("Paper proof 80")
    chat()
}

internal fun ConfigQaUi.reviewProjects() {
    wire.readbacks(history = false)
    tab("sessions")
    tap(hasText("Projects"))
    await(hasText("Paper proofs") and hasClickAction())
    until { ui.runOnIdle { !model.projectIndex["default"].isNullOrEmpty() } }
    ui.runOnIdle {
        val project = model.projectIndex.getValue("default").single()
        assertEquals("default", project.profile)
        assertEquals("Paper proofs", project.name)
        assertEquals("/studio/print room", project.folder)
        assertFalse(project.saved)
    }
    ui.onNodeWithText("Excluded archive").assertDoesNotExist()
    chat()
}
