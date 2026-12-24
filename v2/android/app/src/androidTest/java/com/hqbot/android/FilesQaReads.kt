package com.hqbot.android

import com.hqbot.android.FilesQaDocuments.BOOK
import com.hqbot.android.FilesQaDocuments.CUT
import com.hqbot.android.FilesQaDocuments.DAMAGED
import com.hqbot.android.FilesQaDocuments.HOME
import com.hqbot.android.FilesQaDocuments.IVY_LOG
import com.hqbot.android.FilesQaDocuments.LEDGER
import com.hqbot.android.FilesQaDocuments.LOG
import com.hqbot.android.FilesQaDocuments.ORDER
import com.hqbot.android.FilesQaDocuments.OUTSIDE
import com.hqbot.android.FilesQaDocuments.PHOTO
import com.hqbot.android.FilesQaDocuments.PROOFS
import com.hqbot.android.FilesQaDocuments.REPO
import com.hqbot.android.FilesQaDocuments.REPORT
import com.hqbot.android.FilesQaDocuments.START
import okhttp3.mockwebserver.MockResponse
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject

internal fun filesQaJson(body: JSONObject) = MockResponse()
    .setHeader("Content-Type", "application/json").setBody(body.toString())

/**
 * A UI action authorizes only its reads, in order. Status and review/list run concurrently.
 * In particular the index, an unopened pin and a cancelled dialog have no preview grant.
 */
internal class FilesQaReads {
    private data class Get(val route: String, val query: Map<String, String>, val reply: MockResponse)
    private val pending = ArrayDeque<MutableList<Get>>()

    @Synchronized private fun expect(vararg calls: Get) {
        pending.addLast(calls.toMutableList())
    }

    @Synchronized fun take(route: String, query: Map<String, String>): MockResponse {
        val next = pending.first()
        val call = next.single { it.route == route && it.query == query }
        next.remove(call)
        if (next.isEmpty()) pending.removeFirst()
        return call.reply
    }

    @Synchronized fun done() {
        check(pending.isEmpty()) { "Missing file request for ${pending.first().first().route}" }
    }

    fun gatewayFolder() {
        expect(Get("/api/fs/default-cwd", mapOf("profile" to "ivy"),
            filesQaJson(obj("profile" to "ivy", "cwd" to "/paper"))))
        folder("/paper")
    }

    fun folder(path: String, wrongOwner: Boolean = false) {
        val bot = if (path == "/paper") "ivy" else "default"
        fun entry(name: String, dir: Boolean = false) =
            obj("name" to name, "path" to "$path/$name", "isDirectory" to dir)
        val rows = when (path) {
            "/studio" -> listOf(entry("gallery", true), entry("Print room", true), entry("Samples", true))
            HOME -> listOf(entry("Guides", true), entry("Plans", true), entry("Orders.xlsx"), entry("Partial.xlsx"))
            REPO -> listOf(entry("Signs + labels", true))
            PROOFS -> listOf(entry("layout + colors.log"), entry(".sizes.log"),
                entry("shortcut.log").put("isSymlink", true), entry("misplaced.log").put("path", "$HOME/other.log"))
            OUTSIDE -> listOf(entry("Plain.txt"))
            "/paper" -> listOf(entry("layout + colors.log"))
            "$HOME/Guides" -> listOf(entry("Start.md"))
            "$HOME/Plans" -> listOf(entry("Cut list.md"), entry("Alias.md").put("is_symlink", true))
            else -> error("No such fixture directory")
        }
        expect(Get("/api/fs/list", mapOf("profile" to bot, "path" to path),
            filesQaJson(obj("profile" to if (wrongOwner) "ivy" else bot, "entries" to JSONArray(rows)))))
    }

    // Paths with the same spelling are deliberately available under two different Bots.
    fun file(path: String, vararg reads: String, edited: Boolean = false, ivyOrder: Boolean = false) {
        val (owner, sid) = when (path) {
            PHOTO -> "default" to "photo"
            LEDGER -> "ivy" to "winter"
            ORDER -> (if (ivyOrder) "ivy" else "default") to "late"
            IVY_LOG -> "ivy" to ""
            START, CUT, LOG, BOOK, DAMAGED, REPORT -> "default" to "room"
            else -> error("Unknown file owner")
        }
        val query = mutableMapOf("profile" to owner, "path" to path)
        if (sid.isNotEmpty()) query["session_id"] = sid
        val bytes = FilesQaDocuments.bytes(path, owner, edited)
        for (read in reads) {
            val row = obj("profile" to owner, "path" to path, "session_id" to sid)
            val reply = when (read) {
                "stat" -> filesQaJson(row.put("size", bytes.size).put("isFile", true)
                    .put("stamp", if (edited) "edition-2" else "edition-1"))
                "read-text" -> filesQaJson(row.put("text", bytes.toString(Charsets.UTF_8)).put("binary", false))
                "download" -> MockResponse().setHeader("Content-Type", when (path) {
                    PHOTO -> "image/png"
                    BOOK, DAMAGED -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    REPORT -> "text/html"
                    else -> "text/markdown"
                }).setBody(Buffer().write(bytes))
                else -> error("Unscripted file operation")
            }
            expect(Get("/api/fs/$read", query, reply))
        }
    }

    fun notebook(path: String) = file(path, "stat", "download", "stat")

    fun changes(directory: String, moved: Boolean = false, legacy: Boolean = false) {
        val root = when (directory) {
            HOME -> HOME
            PROOFS -> REPO
            OUTSIDE -> null
            else -> error("Unknown fixture project")
        }
        val owner = mapOf("profile" to "default")
        expect(Get("/api/fs/git-root", owner + ("path" to directory),
            filesQaJson(obj("profile" to "default", "root" to (root ?: JSONObject.NULL)))))
        if (root == null) return
        val query = owner + ("path" to root)
        val files = JSONArray()
        val states = JSONArray()
        if (root == REPO) {
            fun change(path: String, status: String, staged: Boolean, added: Int, removed: Int) {
                files.put(obj("path" to path, "status" to status, "staged" to staged,
                    "added" to added, "removed" to removed))
            }
            val log = "Signs + labels/layout + colors.log"
            if (!moved) {
                change(log, "M", true, 1, 1)
                change(log, "M", false, 1, 1)
                states.put(obj("path" to log, "staged" to true, "unstaged" to true))
            }
            change("Signs + labels/old.log", "D", true, 0, 1)
            change("Signs + labels/build/ignored.log", "M", false, 50, 0)
            change("Signs + labels backup/elsewhere.log", "M", false, 60, 0)
        }
        val status = if (legacy) MockResponse().setResponseCode(404)
            else filesQaJson(obj("profile" to "default", "branch" to "proofs", "files" to states))
        expect(Get("/api/git/status", query, status),
            Get("/api/git/review/list", query + ("scope" to "uncommitted"),
                filesQaJson(obj("profile" to "default", "files" to files))))
    }

    fun diff(deletion: Boolean, legacy: Boolean = false) {
        changes(PROOFS, legacy = legacy)
        val name = if (deletion) "old.log" else "layout + colors.log"
        val query = mapOf("profile" to "default", "path" to REPO, "file" to "Signs + labels/$name",
            "scope" to "uncommitted")
        fun part(staged: Boolean, text: String) {
            expect(Get("/api/git/review/diff", query + ("staged" to staged.toString()),
                filesQaJson(obj("profile" to "default", "diff" to text))))
        }
        if (deletion) part(true, "@@ -1 +0,0 @@\n-Retired stencil")
        else {
            part(true, "@@ -2 +2 @@\n-Plain paper\n+Proof on vellum")
            part(false, "@@ -3 +3 @@\n-Old border\n+First proof in gold ink.")
        }
    }
}
