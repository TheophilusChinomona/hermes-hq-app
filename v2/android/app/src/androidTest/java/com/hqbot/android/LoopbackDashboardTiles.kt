package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

internal enum class DashboardQaCase { ORGANIZE, MAKE, RECOVER, LIVE, SEND, OWNER, SCHEDULE, RESTORE, PAGES, COMMENT, QUESTION, STALE_PAGE }

internal const val QA_PAGE_NOTE = "Set the proof count in larger type."
internal const val QA_PAGE_QUESTION = "How many proofs need a cover?"
internal const val QA_HEADING_REQUEST = "On Proof.html, about the heading “Proof count 12”:\n" +
    QA_PAGE_NOTE + "\n(In the page’s markup: h2:nth-child(1))\nChange the page’s file in place."
internal const val QA_WHOLE_REQUEST = "On Proof.html:\n" + QA_PAGE_QUESTION +
    "\n(File path: /studio/Proof.html)\nIf this asks to change the page, update the file in place."

internal const val QA_TILE_KEY = "hermes-hq-sync.pins"
internal const val QA_CHAT_FILE = "/studio/Proof.html"
internal const val QA_CONTROL_WORDS = "Review the two proofs before printing."

// This is a wire oracle. No production board parser, file reader, prompt builder or scheduler runs here.
internal fun sameDashboardJson(actual: Any?, expected: Any?) {
    when (expected) {
        is JSONObject -> {
            require(actual is JSONObject && actual.length() == expected.length())
            for (key in expected.keys()) sameDashboardJson(actual.get(key), expected.get(key))
        }
        is JSONArray -> {
            require(actual is JSONArray && actual.length() == expected.length())
            for (index in 0 until expected.length()) sameDashboardJson(actual.get(index), expected.get(index))
        }
        is Number -> require(actual is Number && actual.toDouble() == expected.toDouble())
        else -> require(actual == expected)
    }
}

internal fun dashboardPin(owner: String, path: String, title: String, page: String? = null, job: String? = null) =
    obj("id" to "$owner\u001f$path", "value" to path, "label" to path.substringAfterLast('/'),
        "profile" to owner, "sessionId" to if (owner == "ivy") "side" else "room",
        "sessionTitle" to if (owner == "ivy") "Plans ivy" else "Gallery plans",
        "kind" to "file", "pinnedAt" to 1_790_000_000.25, "size" to "small",
        "title" to title, "page" to page, "jobId" to job, "futurePinField" to "keep")

internal fun dashboardReply(data: JSONObject) = MockResponse().setHeader("Content-Type", "application/json")
    .setBody(data.toString())

internal fun dashboardQuery(request: RecordedRequest, vararg values: Pair<String, String>) {
    val url = requireNotNull(request.requestUrl)
    require(url.querySize == values.size && values.all { (key, value) -> url.queryParameter(key) == value })
    if (request.method == "GET") require(request.bodySize == 0L)
}

/** Explicit, ordered grants for mutations. A skipped step or a second write fails the test thread too. */
internal class DashboardQaGate {
    private val pending = ArrayDeque<String>()
    @Volatile private var failure: String? = null

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun verify() {
        checkRequests()
        check(pending.isEmpty()) { "Missing dashboard fixture operations $pending" }
    }

    @Synchronized fun allow(vararg steps: String) {
        verify()
        pending.addAll(steps.toList())
    }

    @Synchronized fun next() = pending.firstOrNull()

    @Synchronized fun saw(step: String) {
        require(pending.firstOrNull() == step)
        pending.removeFirst()
    }

    @Synchronized fun reject(operation: String, error: Exception) {
        val line = error.stackTrace.firstOrNull { "Dashboard" in it.fileName.orEmpty() }
        failure = failure ?: "Rejected dashboard $operation at ${line?.fileName}:${line?.lineNumber}, expected ${pending.firstOrNull() ?: "read"}"
    }
}

/** One instance lives through model restarts of one GatewayDeviceTest. All data is fictional. */
internal class LoopbackDashboardTiles(
    val scenario: DashboardQaCase, private val origin: String, private val maple: JSONObject
) {
    init {
        require(origin.startsWith("https://127.0.0.1:") &&
            (origin.removePrefix("https://127.0.0.1:").toIntOrNull() ?: 0) in 1..65535)
    }

    val gate = DashboardQaGate()
    val maker = DashboardMakerWire(gate)
    val updates = DashboardUpdateWire(gate)
    val history = DashboardVersionWire(gate)
    val live = DashboardControlWire(gate)
    val makesTiles = scenario == DashboardQaCase.MAKE || scenario == DashboardQaCase.RECOVER
    val pageCase = scenario in setOf(DashboardQaCase.COMMENT, DashboardQaCase.QUESTION, DashboardQaCase.STALE_PAGE)
    val expectedChat = when (scenario) {
        DashboardQaCase.SEND -> QA_CONTROL_WORDS
        DashboardQaCase.COMMENT -> QA_HEADING_REQUEST
        DashboardQaCase.QUESTION -> QA_WHOLE_REQUEST
        else -> null
    }
    val attachment = pageCase || scenario == DashboardQaCase.ORGANIZE || scenario == DashboardQaCase.LIVE
    private var revision = 41
    private var board = seed()
    private var edit: ((JSONObject, JSONObject) -> Unit)? = null
    private var uncertain = false
    private var needsReadback = false
    private var readCount = 0
    private var writeCount = 0

    private fun seed(): JSONObject {
        val pages = JSONArray().put(obj("id" to "main", "name" to "Main", "futurePageField" to 4))
        val pins = JSONArray()
        when (scenario) {
            DashboardQaCase.ORGANIZE -> pins.put(dashboardPin("ivy", QA_CHAT_FILE, "Ivy proof").put("version", 7))
            DashboardQaCase.MAKE, DashboardQaCase.RECOVER ->
                pins.put(dashboardPin("ivy", QA_MADE_FILE, "Ivy counts"))
            DashboardQaCase.COMMENT, DashboardQaCase.QUESTION, DashboardQaCase.STALE_PAGE -> Unit
            DashboardQaCase.LIVE, DashboardQaCase.SEND, DashboardQaCase.OWNER -> {
                pins.put(dashboardPin("default", QA_CHAT_FILE, "Press review"))
                pins.put(dashboardPin("ivy", QA_CHAT_FILE, "Ivy proof"))
            }
            DashboardQaCase.SCHEDULE -> {
                pages.put(obj("id" to "later", "name" to "Later"))
                pins.put(dashboardPin("ivy", QA_SCHEDULE_FILE, "Ink levels"))
                pins.put(dashboardPin("default", QA_SCHEDULE_FILE, "Other inventory", job = QA_JOB))
                pins.put(dashboardPin("ivy", "/studio/Spare.html", "Spare ink", "later", "spare"))
            }
            DashboardQaCase.RESTORE -> {
                pins.put(dashboardPin("ivy", QA_VERSION_FILE, "Print editions"))
                pins.put(dashboardPin("default", QA_VERSION_FILE, "Maple edition"))
            }
            DashboardQaCase.PAGES -> {
                pages.put(obj("id" to "paper", "name" to "Paper", "symbol" to "house.fill"))
                pages.put(obj("id" to "ink", "name" to "Ink", "symbol" to "calendar", "futurePageField" to 9))
                pins.put(dashboardPin("ivy", QA_CHAT_FILE, "Ivy proof", "ink"))
            }
        }
        return obj("v" to 1, "at" to 1_790_000_000_000L, "by" to "Fictional tablet",
            "futureEnvelopeField" to true, "data" to obj("pages" to pages, "pins" to pins, "futureDataField" to 8))
    }

    fun requireLoopback(url: HttpUrl) {
        if ("${url.scheme}://${url.host}:${url.port}" != origin) {
            val failure = IOException("Only the test gateway is permitted")
            gate.reject("origin", failure)
            throw failure
        }
    }

    @Synchronized fun data(): JSONObject = board.getJSONObject("data").copyObject()
    @Synchronized fun reads() = readCount
    @Synchronized fun writes() = writeCount

    @Synchronized fun removeReviewedPin() {
        require(scenario == DashboardQaCase.OWNER)
        competingEdit()
        val data = board.getJSONObject("data")
        val twin = data.rows("pins").single { it.text("profile") == "ivy" }
        data.put("pins", JSONArray().put(twin))
    }

    @Synchronized fun competingEdit() {
        gate.verify()
        revision++
        board.put("at", board.getLong("at") + 1).put("by", "Other tablet")
        board.getJSONObject("data").put("futureDataField", 10)
    }

    // Build the expected next document from the previous one. Only a new pin's timestamp or a new
    // page's random ID may be taken from the submitted data, after their shape is checked by the test.
    @Synchronized fun expectEdit(
        loseAcknowledgement: Boolean = false, after: List<String> = emptyList(),
        change: (expected: JSONObject, proposed: JSONObject) -> Unit
    ) {
        require(edit == null && !needsReadback)
        val readback = if (loseAcknowledgement) emptyList() else listOf("read board")
        gate.allow(*(after + "write board" + readback).toTypedArray())
        uncertain = loseAcknowledgement
        edit = change
    }

    private fun configure(input: JSONObject): JSONObject {
        gate.saw("write board")
        val next = input.getJSONObject("ui_meta").getJSONObject(QA_TILE_KEY)
        sameDashboardJson(input, obj("name" to "default", "ui_meta" to obj(QA_TILE_KEY to next),
            "ui_meta_expected_revisions" to obj(QA_TILE_KEY to revision)))
        val expected = board.copyObject()
        val stamp = next.getLong("at")
        require(stamp > board.getLong("at"))
        expected.put("by", "HQ Bot").put("at", stamp)
        requireNotNull(edit)(expected.getJSONObject("data"), next.getJSONObject("data"))
        sameDashboardJson(next, expected)
        board = next.copyObject()
        edit = null
        writeCount++
        revision++
        if (uncertain) {
            uncertain = false
            return obj("ok" to false) // Committed, but there is no receipt or definitive conflict.
        }
        needsReadback = true
        // Deliberately omit the optional new revision so ordinary edits must read the saved board.
        return obj("ok" to true, "applied" to obj("ui_meta" to true))
    }

    private fun profiles(input: JSONObject): JSONObject {
        if (input.opt("include_sessions") == false) {
            sameDashboardJson(input, obj("include_sessions" to false))
            readCount++
            if (needsReadback) {
                gate.saw("read board")
                needsReadback = false
            }
        }
        val primary = maple.copyObject().put("ui_meta", obj(QA_TILE_KEY to board.copyObject()))
            .put("ui_meta_revisions", obj(QA_TILE_KEY to revision))
        val ivy = if (scenario == DashboardQaCase.PAGES)
            obj("name" to "ivy", "display_name" to "Ivy GitHub", "description" to "GitHub code reviewer")
        else obj("name" to "ivy", "display_name" to "Ivy")
        return obj("profiles" to JSONArray().put(primary).put(ivy))
    }

    @Synchronized fun rpc(method: String, input: JSONObject): JSONObject? = try {
        when (method) {
            "profiles.list" -> profiles(input)
            "profiles.configure" -> configure(input)
            "config.set", "session.mutate", "session.redirect", "session.steer", "slash.exec",
            "file.attach", "approval.respond", "message.react" ->
                error("Unapproved mutation")
            "prompt.submit" -> if (expectedChat != null) {
                live.chatSend(input, expectedChat)
                null // Only the ordinary chat send goes through the harness's real streaming path.
            } else {
                require(makesTiles)
                maker.rpc(method, input)
            }
            "prompt.receipt", "session.create" -> {
                require(makesTiles)
                maker.rpc(method, input)
            }
            "runtime.describe" -> if (makesTiles && gate.next() == "describe") maker.rpc(method, input) else null
            "session.transcript" -> if (input.text("session_id") in setOf("rt", "room")) null else {
                require(makesTiles)
                maker.rpc(method, input)
            }
            else -> null
        }
    } catch (failure: Exception) {
        gate.reject(method, failure)
        obj("ok" to false)
    }

    @Synchronized fun http(request: RecordedRequest, route: String, signedIn: Boolean): MockResponse? {
        val schedule = route.startsWith("/api/cron/")
        val file = route.startsWith("/api/fs/") || route.startsWith("/api/files/") ||
            route == "/api/files" && request.method != "GET"
        if (!file && !schedule) return null
        if (schedule && scenario != DashboardQaCase.SCHEDULE && request.method == "GET" && route == QA_JOBS) return null
        return try {
            require(signedIn)
            // The client interceptor checks the real authority, including for HTTP/2.
            require(request.handshake != null && request.requestUrl?.encodedPath == route)
            when (scenario) {
                DashboardQaCase.MAKE, DashboardQaCase.RECOVER -> maker.file(request, route)
                DashboardQaCase.LIVE, DashboardQaCase.SEND, DashboardQaCase.OWNER,
                DashboardQaCase.COMMENT, DashboardQaCase.QUESTION, DashboardQaCase.STALE_PAGE -> live.file(request, route)
                DashboardQaCase.SCHEDULE -> updates.http(request, route)
                DashboardQaCase.RESTORE -> history.http(request, route)
                else -> error("No file access was approved")
            }
        } catch (failure: Exception) {
            gate.reject("${request.method} $route", failure)
            MockResponse().setResponseCode(409)
        }
    }

    @Synchronized fun finish() {
        gate.verify()
        check(edit == null && !needsReadback && (readCount > 0 || pageCase))
        if (pageCase) live.checkPageReads(scenario != DashboardQaCase.STALE_PAGE)
        val expected = when (scenario) {
            DashboardQaCase.ORGANIZE -> 5
            DashboardQaCase.MAKE, DashboardQaCase.PAGES -> 2
            DashboardQaCase.RECOVER, DashboardQaCase.SCHEDULE -> 1
            else -> 0
        }
        check(writeCount == expected) { "Expected $expected dashboard changes, saw $writeCount" }
    }
}

internal fun dashboardStat(path: String, owner: String, sid: String, text: String) =
    dashboardReply(obj("ok" to true, "profile" to owner, "session_id" to sid, "path" to path,
        "size" to text.toByteArray().size, "stamp" to "revision-" + text.hashCode(),
        "isFile" to true, "isDirectory" to false, "isSymlink" to false, "nlink" to 1, "mtimeMs" to 1_790_000_000_000L))

internal fun dashboardDownload(path: String, text: String) = MockResponse()
    .setHeader("Content-Type", if (path.endsWith(".html")) "text/html; charset=utf-8" else "application/json")
    .setBody(text)
