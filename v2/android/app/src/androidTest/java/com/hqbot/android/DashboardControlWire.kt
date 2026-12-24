package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONObject

/** The attachment and approved tile deliberately have identical paths, bytes and chat IDs. */
internal class DashboardControlWire(private val gate: DashboardQaGate) {
    private var edition = 12
    private var nextEdition: Int? = null
    private var attachment = false
    private var attachmentReads = 0
    private var checks = 0

    private fun page() = """
        <meta name="hq-tile-refresh" content="0">
        <h2>Proof count $edition</h2>
        <button data-hermes-send="$QA_CONTROL_WORDS">Prepare proof note</button>
        <button onclick="window.hermes.refresh()">Read counts</button>
        <button disabled data-hermes-send="Do not send">Disabled</button>
        <button data-hermes-send="/brief">Command</button>
        <button onclick="hermes.send('One'); hermes.send('Two')">Two actions</button>
        <script>window.hermes.send("Unreviewed script")</script>
    """.trimIndent()

    @Synchronized fun attachment(open: Boolean) {
        gate.verify()
        check(open != attachment)
        if (!open) check(attachmentReads > 0)
        attachment = open
    }

    @Synchronized fun expectPreview() = gate.allow("stat", "download")

    @Synchronized fun expectReview(stale: Boolean = false, refresh: Boolean = false) {
        if (stale) edition++
        if (refresh) {
            nextEdition = 19
            gate.allow("stat", "download", "stat", "stat", "download")
        } else gate.allow("stat", "download", "stat")
        checks = 0
    }

    @Synchronized fun file(request: RecordedRequest, route: String): MockResponse {
        require(request.method == "GET" && route in listOf("/api/fs/stat", "/api/fs/download", "/api/fs/read-text"))
        dashboardQuery(request, "profile" to "default", "session_id" to "room", "path" to QA_CHAT_FILE)
        val name = route.substringAfterLast('/')
        val text = page()
        if (attachment) {
            if (name != "stat") attachmentReads++
        } else {
            gate.saw(name)
            // The approved refresh must validate the exact old bytes before requesting a fresh reading.
            if (++checks == 3) nextEdition?.let { edition = it; nextEdition = null }
        }
        return when (name) {
            "stat" -> dashboardStat(QA_CHAT_FILE, "default", "room", text)
            "download" -> dashboardDownload(QA_CHAT_FILE, text)
            else -> dashboardReply(obj("profile" to "default", "session_id" to "room",
                "path" to QA_CHAT_FILE, "text" to text, "truncated" to false))
        }
    }

    @Synchronized fun peerRevision() { check(attachment); edition = 44 }

    @Synchronized fun checkPageReads(sent: Boolean) {
        check(!attachment && attachmentReads == 3)
        check(edition == if (sent) 27 else 44)
    }

    @Synchronized fun chatSend(input: JSONObject, expected: String) {
        gate.saw("send reviewed note")
        require(input.opt("session_id") == "rt" && input.opt("text") == expected &&
            (input.isNull("profile") || input.opt("profile") == "default") &&
            !input.has("truncate_before_row_id") && !input.has("api_text"))
        edition = 27
    }
}
