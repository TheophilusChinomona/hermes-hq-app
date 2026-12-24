package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

internal enum class SessionsQaCase {
    BROWSE, TRIAGE, FLAGS, RENAME, ARCHIVE, DELETE, BRANCH, THREAD,
    EDIT, REGENERATE, REWIND, EXCERPT, EXPORT, FIND
}

/** Fictional wire records. IDs deliberately repeat across profiles and skip numbers within a chat. */
internal object SessionsQaData {
    const val HOME_DRAFT = "Leave this on the studio desk"
    const val SIDE_DRAFT = "Keep this separate from the proof"
    const val TITLE = "Binding plan"
    const val IVY_TITLE = "Ivory proof"
    const val RENAMED = "Revised linen cover"
    const val FIRST = "Keep the cover plain."
    const val ANCHOR = "Use a folded strip."
    const val PROMPT = "Count the blue sheets."
    const val OLD = "There were six."
    const val EDITED = "Count the green sheets instead."
    const val ANSWER = "There are nine."
    const val THREAD_ASK = "How wide is the strip?"
    const val FOLLOW_UP = "Give the width in points too."
    const val THREAD_REPLY = "Two inches."
    const val FOLLOW_REPLY = "That makes 144 points."
    const val PASSAGE = "Use the blue fold.\nKeep both edges flush."
    const val QUESTION = "Does this work for vellum?"
    const val QUOTED = "> Use the blue fold.\n> Keep both edges flush.\n\nDoes this work for vellum?"
    const val SOURCE = "Private preface 🪶. The thin paper may wrinkle near the seam. " +
        "Use the blue fold.\nKeep both edges flush. Leave the cover open until morning. Private postscript."
    const val EARLIEST = "First sketch for the folio"
    const val MATCHES = "Copper on paper, COPPER on linen."
    const val MIDDLE = "Thin copper wire."
    // Taller than the viewport. The first occurrence needs its own scroll within the bubble.
    val OLDEST = "The first Copper proof.\n" + (1..40).joinToString("\n") { "Other paper sample $it" }
    const val BOOKLET = "cover-notes.txt"
    const val PRIVATE = "fictional-pigment-value"
    const val FINISHED = "Finished the proof."
    const val PROOF = "Proof waiting for review"

    fun user(id: Int, words: String) = obj("row_id" to id, "role" to "user", "content" to words)
    fun reply(id: Int, words: String) = obj("row_id" to id, "role" to "assistant", "content" to words)

    fun seed(scenario: SessionsQaCase): List<SessionsQaChat> {
        val now = timeNow()
        val sameTitle = scenario in setOf(SessionsQaCase.BROWSE, SessionsQaCase.RENAME)
        val maple = SessionsQaChat("default", "folio", TITLE, now - 60_000, 27)
        val ivy = SessionsQaChat("ivy", "folio", if (sameTitle) TITLE else IVY_TITLE, now - 120_000, 53)
        ivy.rows += user(11, "Ivy keeps the ivory sample.")
        maple.rows += user(11, FIRST)
        val chats = mutableListOf(
            SessionsQaChat("default", "room", "Gallery plans", now, 5).apply {
                rows += user(1, "Saved studio note")
            },
            SessionsQaChat("ivy", "ivy-home", "Ivy desk", now - 10_000, 8).apply {
                rows += user(1, "Ivy’s studio note")
            },
            maple, ivy,
            SessionsQaChat("default", "atlas", "Atlas index", now - 45L * 86_400_000, 81).apply {
                pinned = true
                rows += user(11, "Leave this index pinned.")
            }
        )
        when (scenario) {
            SessionsQaCase.BROWSE -> {
                maple.project = "Blue ledger"
                ivy.project = "Green ledger"
            }
            SessionsQaCase.TRIAGE -> {
                chats += SessionsQaChat("default", "press", PROOF, now - 86_400_000, 19).apply {
                    rows += user(21, "Check the proof.")
                    running = true
                    approval = true
                }
            }
            SessionsQaCase.BRANCH, SessionsQaCase.THREAD -> {
                maple.rows += reply(37, ANCHOR)
                maple.rows += user(94, PROMPT)
                maple.running = scenario == SessionsQaCase.THREAD
            }
            SessionsQaCase.EDIT, SessionsQaCase.REGENERATE, SessionsQaCase.REWIND -> {
                maple.rows += reply(37, ANCHOR)
                maple.rows += user(94, PROMPT)
                maple.rows += reply(143, OLD)
                if (scenario != SessionsQaCase.REGENERATE) {
                    maple.rows += user(170, "Set the proof aside.")
                    maple.rows += reply(244, "Done with the proof.")
                }
            }
            SessionsQaCase.EXCERPT -> maple.rows += reply(37, SOURCE)
            SessionsQaCase.EXPORT -> {
                maple.rows.clear()
                maple.rows += user(3, EARLIEST).put("attachments", JSONArray().put(obj(
                    "name" to BOOKLET, "path" to "/studio/$BOOKLET", "mime" to "text/plain")))
                maple.rows += reply(5, "token=$PRIVATE")
                repeat(102) { n -> maple.rows += user(n + 10, "Folios in drawer " + (n + 1)) }
                maple.rows += user(150, PROMPT)
                maple.rows += reply(151, OLD)
            }
            SessionsQaCase.FIND -> {
                maple.rows.clear()
                maple.rows += user(2, OLDEST)
                repeat(12) { n -> maple.rows += user(n + 10, "Earlier paper sample " + (n + 1)) }
                maple.rows += reply(44, MIDDLE)
                maple.rows += user(51, "Look for metal samples.")
                maple.rows += reply(82, MATCHES)
            }
            else -> Unit
        }
        return chats
    }
}

internal class SessionsQaChat(
    val profile: String, val sid: String, var title: String, var updated: Long, var revision: Int,
    val runtime: String = "active-$profile-$sid",
) {
    val key = "$profile/$sid"
    val generation = if (profile == "ivy") 8 else 3
    val rows = mutableListOf<JSONObject>()
    var pinned = false
    var unread = false
    var archived = false
    var running = false
    var approval = false
    var project = ""
    val folder get() = if (project.isEmpty()) "" else "/studio/$profile/ledger"

    fun summary() = obj("id" to sid, "profile" to profile, "title" to title, "last_active" to updated,
        "message_count" to rows.size, "preview" to rows.lastOrNull()?.text("content"),
        "pinned" to pinned, "unread" to unread, "archived" to archived,
        "last_read_at" to if (unread) 0L else updated,
        "project" to project.takeIf { it.isNotEmpty() }, "project_id" to "ledger".takeIf { project.isNotEmpty() },
        "cwd" to folder, "status" to when {
            approval -> "needs-input"
            running -> "working"
            else -> "idle"
        })

    fun snapshot(omit: Boolean) = obj("session_id" to runtime, "stored_session_id" to sid, "profile" to profile,
        "title" to title, "revision" to revision, "execution_generation" to generation, "running" to running,
        "subscription_id" to "stream-$runtime", "info" to obj("profile_name" to profile, "cwd" to folder),
        "message_count" to rows.size, "messages_omitted" to omit,
        "messages" to if (omit) JSONArray() else JSONArray(rows),
        "prompts" to if (approval) JSONArray().put(obj("kind" to "approval", "prompt_id" to "review-proof",
            "execution_generation" to generation, "label" to "Inspect the paper proof",
            "choices" to JSONArray(listOf("once", "deny")))) else JSONArray())
}
