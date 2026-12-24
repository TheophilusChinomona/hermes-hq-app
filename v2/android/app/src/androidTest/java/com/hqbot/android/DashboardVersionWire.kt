package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

internal const val QA_VERSION_FILE = "/studio/Edition.html"
private const val FOLDER = "/studio/Edition.versions"
private const val INDEX = "$FOLDER/versions.json"

/** Two iOS-format saved designs and a third, as-yet unsaved design on Ivy's gateway. */
internal class DashboardVersionWire(private val gate: DashboardQaGate) {
    private fun page(title: String, value: Int) =
        """<h2>$title</h2><script type="application/json" id="hq-tile">{"seconds":0,"cards":[{"kind":"metric","title":"$title","value":$value}]}</script>"""

    // The pinned desktop and iOS markup digest excludes data but includes the static heading.
    private fun design(title: String): String {
        val markup = """<h2>$title</h2><script type="application/json"></script>"""
        return MessageDigest.getInstance("SHA-256").digest(markup.toByteArray())
            .take(10).joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }
    }

    private fun saved(n: Int, title: String) = obj("number" to n, "file" to "v$n.html",
        "at" to 1_790_000_000 + n, "kind" to if (n == 1) "made" else "changed",
        "what" to "Print run $n", "design" to design(title), "future" to "retain")
    private val first = page("Blue edition", 31)
    private val second = page("Amber edition", 42)
    private val latest = page("Copper edition", 54)
    private val versions = JSONArray().put(saved(1, "Blue edition")).put(saved(2, "Amber edition"))
    private val files = mutableMapOf(
        QA_VERSION_FILE to page("Copper edition", 53),
        "$FOLDER/v1.html" to first,
        "$FOLDER/v2.html" to second,
        INDEX to obj("current" to 2, "versions" to versions, "futureRoot" to 77).toString()
    )
    private var approved = false
    private val downloaded = mutableMapOf<String, Int>()
    private var readback: String? = null
    private var readStep = 0
    private var changed = false

    @Synchronized fun allowPreview() {
        check(!approved && downloaded.isEmpty())
        approved = true
    }

    @Synchronized fun reviseLiveData() {
        gate.verify()
        check(!changed && downloaded.containsKey("$FOLDER/v1.html") && downloaded.containsKey("$FOLDER/v2.html"))
        changed = true
        files[QA_VERSION_FILE] = latest
    }

    @Synchronized fun allowRestore() {
        check(changed && files.getValue(QA_VERSION_FILE) == latest)
        gate.allow("backup v3", "publish index", "restore v1")
    }

    private fun write(path: String, text: String) {
        require(changed && readback == null)
        when (path) {
            "$FOLDER/v3.html" -> {
                gate.saw("backup v3")
                require(path !in files && text == latest)
            }
            INDEX -> {
                gate.saw("publish index")
                val next = JSONObject(text)
                val saved = next.getJSONArray("versions").getJSONObject(2)
                val at = saved.getDouble("at")
                require(at.isFinite() && at > 0)
                val expected = JSONArray(versions.toString()).put(obj("number" to 3, "at" to at, "kind" to "outside",
                    "file" to "v3.html", "design" to design("Copper edition")))
                sameDashboardJson(next, obj("current" to 1, "versions" to expected, "futureRoot" to 77))
            }
            QA_VERSION_FILE -> {
                gate.saw("restore v1")
                require(text == first && files[path] == latest && files["$FOLDER/v3.html"] == latest)
            }
            else -> error("A saved copy must not be replaced")
        }
        files[path] = text
        readback = path
        readStep = 0
    }

    @Synchronized fun http(request: RecordedRequest, route: String): MockResponse {
        require(approved)
        if (route == "/api/fs/write-text") {
            require(request.method == "POST")
            dashboardQuery(request, "profile" to "ivy")
            val body = JSONObject(request.body.clone().readUtf8())
            val path = body.getString("path")
            val content = body.getString("content")
            sameDashboardJson(body, obj("path" to path, "content" to content, "session_id" to "side"))
            write(path, content)
            return dashboardReply(obj("profile" to "ivy", "session_id" to "side", "ok" to true,
                "path" to path, "byteSize" to content.toByteArray().size))
        }
        require(request.method == "GET")
        val path = requireNotNull(request.requestUrl?.queryParameter("path"))
        if (readback != null) {
            val required = if (readStep == 1) "/api/fs/download" else "/api/fs/stat"
            require(path == readback && route == required)
            if (++readStep == 3) readback = null
        }
        if (route == "/api/fs/list") {
            dashboardQuery(request, "profile" to "ivy", "path" to path)
            val paths = when (path) {
                "/studio" -> listOf(QA_VERSION_FILE, FOLDER)
                FOLDER -> files.keys.filter { it.startsWith("$FOLDER/") }
                else -> error("Unexpected folder")
            }
            val entries = paths.map { obj("name" to it.substringAfterLast('/'), "path" to it,
                "isDirectory" to (it == FOLDER), "isSymlink" to false) }
            return dashboardReply(obj("profile" to "ivy", "path" to path, "entries" to JSONArray(entries),
                "total" to entries.size, "truncated" to false))
        }
        dashboardQuery(request, "profile" to "ivy", "session_id" to "side", "path" to path)
        val bytes = files.getValue(path)
        return when (route) {
            "/api/fs/stat" -> dashboardStat(path, "ivy", "side", bytes)
            "/api/fs/download" -> {
                downloaded[path] = (downloaded[path] ?: 0) + 1
                dashboardDownload(path, bytes)
            }
            else -> error("Unexpected version request")
        }
    }

    @Synchronized fun finish() {
        gate.verify()
        check(readback == null && files.getValue(QA_VERSION_FILE) == first)
        check(files["$FOLDER/v1.html"] == first && files["$FOLDER/v2.html"] == second && files["$FOLDER/v3.html"] == latest)
        check(JSONObject(files.getValue(INDEX)).getInt("current") == 1)
        check(downloaded.keys == files.keys)
    }
}
