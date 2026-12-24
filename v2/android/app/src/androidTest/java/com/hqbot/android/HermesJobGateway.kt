package com.hqbot.android

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject

/** Ordered writes for one fresh GatewayDeviceTest. Reads may race the Jobs tab's badge refresh. */
internal enum class HermesJobCase(vararg val changes: String) {
    LIFECYCLE("pause", "resume", "delete"),
    RESTRICTED(),
    WEEKLY("create", "time"),
    SCRIPT("rename"),
    QUICK("quick", "undo"),
    FIRST("quick", "trigger"),
    UNCERTAIN("uncertain"),
    TEMPLATE("instantiate"),
    STALE_TEMPLATE(),
    HISTORY("resume", "trigger", "pause"),
    ONCE("trigger", "pause"),
    OVERDUE("trigger"),
    FAILURES(),
    INBOX("read", "unread"),
    RECEIPT("wrong receipt")
}

/**
 * Hermes REST schedules and Inbox RPC share one in-memory gateway across app restarts.
 * No production scheduler, demo model, disk file, command or outgoing connection is used here.
 * The duplicate IDs are intentional. A job, session or receipt is meaningful only with its Bot.
 */
internal class HermesJobGateway(private val scenario: HermesJobCase, origin: String) {
    private val port = origin.substringAfterLast(':').toInt()
    private val jobs = linkedMapOf<Pair<String, String>, JSONObject>()
    private val histories = mutableMapOf<Pair<String, String>, MutableList<JSONObject>>()
    private val deliveries = mutableMapOf<Pair<String, String>, JSONObject>()
    private val reads = mutableMapOf<String, Int>()
    private val instant = Instant.now().minusSeconds(60)
    private val target = when (scenario) {
        HermesJobCase.TEMPLATE, HermesJobCase.STALE_TEMPLATE, HermesJobCase.QUICK,
        HermesJobCase.FIRST, HermesJobCase.UNCERTAIN, HermesJobCase.INBOX -> "default"
        else -> "ivy"
    }
    private val zone = ZoneId.of("Pacific/Kiritimati")
    private val nextWednesday = LocalDate.now(zone).plusWeeks(2).with(TemporalAdjusters.next(DayOfWeek.WEDNESDAY))
    private val outputPath = "/fictional/ivy/cron/output/proof/2025-01-08_09-00-00.md"
    private var completed = 0
    private var pending: String? = null
    private var awaitingList: String? = null
    private var rechecked = false
    private var templateChanged = false
    private var runFinished = false
    @Volatile private var rejected: String? = null

    init {
        require(origin == "https://127.0.0.1:$port" && port in 1..65535)
        val maple = seed("default", "proof", "Maple register", "Count the folded paper.")
        val ivy = seed("ivy", "proof", "Ivy register", "Check the copper proofs.")
        when (scenario) {
            HermesJobCase.LIFECYCLE -> {
                maple.put("name", "Proof register")
                ivy.put("name", "Proof register")
            }
            HermesJobCase.RESTRICTED -> ivy.put("read_only", true)
            HermesJobCase.SCRIPT -> {
                pause(ivy, true)
                ivy.put("no_agent", true).put("script", "fixture-count")
                    .put("schedule", "every 3h").put("deliver", "paper_archive").remove("prompt")
            }
            HermesJobCase.ONCE -> pause(ivy, true)
            HermesJobCase.HISTORY -> {
                pause(ivy, true)
                ivy.put("hermes_home", "/fictional/ivy/").put("last_run_at", "2025-01-08T09:00:00Z")
                    .put("last_status", "ok")
                addRun(ivy, "cron_output:proof:2025-01-08_09-00-00", "Filed proof", "Earlier preview",
                    Instant.parse("2025-01-08T09:00:00Z"), source = "cron_output")
            }
            HermesJobCase.FAILURES -> {
                fail(maple, instant, "The paper rack is empty.")
                fail(ivy, instant, "The copper rack is empty.")
                val paused = seed("ivy", "quiet", "Quiet register", "Count the ink.")
                fail(paused, instant, "Old failure while paused.")
                pause(paused, true)
            }
            HermesJobCase.INBOX, HermesJobCase.RECEIPT -> {
                for (job in listOf(maple, ivy)) {
                    job.put("deliver", "inbox")
                    val owner = job.getString("profile")
                    deliveries[owner to "paper-letter"] = delivery(job, "paper-letter", "Fresh envelope", true)
                    addRun(job, "paper-letter", "Envelope run", "Fresh envelope", instant)
                }
                val older = seed("default", "older", "Archive register", "Count the stored proofs.")
                deliveries["default" to "old-letter"] = delivery(older, "old-letter", "Folded yesterday", false)
            }
            else -> Unit
        }
    }

    private val originalMaple = jobs.getValue("default" to "proof").toString()

    private fun seed(owner: String, id: String, name: String, prompt: String): JSONObject {
        val job = obj("id" to id, "profile" to owner, "name" to name, "prompt" to prompt,
            "schedule" to cron("0 9 * * *"), "enabled" to true, "state" to "scheduled", "deliver" to "local",
            "timezone" to "UTC", "created_at" to "2025-01-01T08:00:00Z",
            "next_run_at" to instant.plusSeconds(86_400).toString(), "revision" to 1,
            "gateway_options" to obj("keep_history" to true))
        check(jobs.put(owner to id, job) == null)
        return job
    }

    private fun cron(expression: String) = obj("kind" to "cron", "expr" to expression, "display" to expression)

    private fun setWeeklyTime(job: JSONObject, time: LocalTime) {
        val at = nextWednesday.atTime(time).atZone(zone).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)
        job.put("timezone", zone.id).put("next_run_at", at)
    }

    private fun pause(job: JSONObject, paused: Boolean) {
        job.put("enabled", !paused).put("state", if (paused) "paused" else "scheduled")
    }

    private fun fail(job: JSONObject, at: Instant, error: String) {
        job.put("last_status", "error").put("last_run_at", at.toString()).put("last_error", error)
    }

    private fun addRun(job: JSONObject, session: String, name: String, preview: String, at: Instant,
                       active: Boolean = false, source: String = "cron") {
        val key = job.getString("profile") to job.getString("id")
        val row = obj("profile" to key.first, "job_id" to key.second, "id" to session, "source" to source,
            "title" to name, "preview" to preview, "is_active" to active, "started_at" to at.epochSecond,
            "status" to if (active) "running" else "ok")
        histories.getOrPut(key) { mutableListOf() }.add(0, row)
    }

    private fun delivery(job: JSONObject, session: String, preview: String, unread: Boolean) =
        obj("profile" to job.getString("profile"), "session_id" to session, "job_id" to job.getString("id"),
            "job_name" to job.getString("name"), "unread" to unread, "running" to false,
            "preview" to preview, "delivered_at" to instant.minusSeconds(if (unread) 0L else 86_400L).epochSecond)

    private fun blueprint() = obj("key" to "stock-review", "title" to "Stock digest",
        "description" to "Prepare a stock report for one material.",
        "prefill" to obj("time" to if (templateChanged) "14:45" else "07:15"),
        "fields" to JSONArray()
            .put(obj("name" to "material", "type" to "text", "label" to "Material",
                "default" to "A color or material", "help" to "Name one material."))
            .put(obj("name" to "recurrence", "label" to "Calendar", "type" to "enum",
                "options" to JSONArray(listOf("weekdays", "weekends")), "strict" to true))
            .put(obj("name" to "time", "type" to "time", "label" to "Digest time", "default" to "08:00"))
            .put(obj("name" to "notes", "label" to "Notes", "type" to "textarea", "optional" to true))
            .put(obj("name" to "deliver", "label" to "Destination", "type" to "enum",
                "default" to "origin", "strict" to false)))

    // Changes from a second client or the scheduler never mutate the app's copy of a response.
    @Synchronized fun completeWeeklyRun() {
        check(scenario == HermesJobCase.WEEKLY && completed == 1 && histories.isEmpty())
        val job = jobs.getValue("ivy" to "weekly")
        job.put("last_run_at", instant.toString()).put("last_status", "ok")
        addRun(job, "weekly-sample", "First weekly proof", "Saved before editing", instant)
    }

    @Synchronized fun changeScriptElsewhere() {
        check(scenario == HermesJobCase.SCRIPT && completed == 0)
        jobs.getValue("ivy" to "proof").put("revision", 2).put("name", "Remote register").put("schedule", "every 5h")
    }

    @Synchronized fun reviseTemplate() {
        check(scenario == HermesJobCase.STALE_TEMPLATE && !templateChanged)
        templateChanged = true
    }

    @Synchronized fun finishManualRun() {
        check(scenario == HermesJobCase.HISTORY && completed == 2 && !runFinished)
        val key = "ivy" to "proof"
        val job = jobs.getValue(key)
        check(job.getString("state") == "running")
        job.put("state", "scheduled").put("last_status", "ok").put("last_run_at", instant.toString())
        histories.getValue(key).first().put("is_active", false).put("status", "ok")
        runFinished = true
    }

    @Synchronized fun moveIvyDeadline(overdue: Boolean) {
        check(scenario == HermesJobCase.OVERDUE)
        jobs.getValue("ivy" to "proof").put("next_run_at", instant.plusSeconds(if (overdue) -3600L else 86_400L).toString())
    }

    @Synchronized fun failAgain() {
        check(scenario == HermesJobCase.OVERDUE && completed == 1)
        fail(jobs.getValue("ivy" to "proof"), instant.plusSeconds(30), "The second proof failed.")
    }

    @Synchronized fun readOnAnotherDevice() {
        check(scenario == HermesJobCase.RECEIPT && completed == 1)
        deliveries.getValue("ivy" to "paper-letter").put("unread", false)
    }

    @Synchronized fun job(owner: String, id: String): JSONObject? = jobs[owner to id]?.copyObject()
    @Synchronized fun unread(owner: String) = deliveries.getValue(owner to "paper-letter").getBoolean("unread")
    @Synchronized fun count(key: String): Int = reads[key] ?: 0
    @Synchronized fun readBack(): Boolean = pending == null && awaitingList == null

    fun checkRequests() {
        rejected?.let { throw AssertionError(it) }
    }

    @Synchronized fun verify() {
        checkRequests()
        check(pending == null) { "Missing reviewed Hermes operation $pending in $scenario" }
        check(awaitingList == null) { "Missing post-write read of $awaitingList in $scenario" }
        check(jobs.getValue("default" to "proof").toString() == originalMaple) { "Changed the wrong Bot's job" }
    }

    @Synchronized fun finish() {
        verify()
        check(completed == scenario.changes.size) { "Only $completed reviewed changes completed in $scenario" }
        check(count("jobs:all") > 0 || scenario in setOf(HermesJobCase.INBOX, HermesJobCase.RECEIPT))
        if (scenario == HermesJobCase.ONCE) {
            val restored = jobs.getValue("ivy" to "proof")
            check(!restored.getBoolean("enabled") && restored.getString("state") == "paused")
            check(count("jobs:ivy") >= 3)
        }
        if (scenario == HermesJobCase.RECEIPT) check(unread("default") && !unread("ivy"))
        if (scenario == HermesJobCase.INBOX) check(unread("default") && unread("ivy"))
    }

    @Synchronized fun expect(action: String) {
        verify()
        check(scenario.changes.getOrNull(completed) == action)
        pending = action
        rechecked = false
    }

    private fun saw(key: String) {
        reads[key] = count(key) + 1
        if (key == awaitingList) awaitingList = null
        if (pending == "instantiate" && key == "templates:$target" ||
            pending in listOf("pause", "resume", "delete", "trigger", "time", "rename", "undo") && key == "jobs:$target") {
            rechecked = true
        }
    }

    private fun accept(action: String, owner: String, preflight: Boolean = true) {
        require(owner == target && action == pending && (!preflight || rechecked))
        pending = null
        awaitingList = when (scenario) {
            HermesJobCase.INBOX, HermesJobCase.RECEIPT -> "inbox:$owner"
            HermesJobCase.LIFECYCLE, HermesJobCase.WEEKLY -> "jobs:$owner"
            else -> "jobs:all"
        }
        completed++
    }

    // Strict object shape and scalar types, independent of production's JSON comparison and form encoding.
    private fun exact(actual: Any?, expected: Any) {
        when (expected) {
            is JSONObject -> {
                require(actual is JSONObject && actual.length() == expected.length())
                for (key in expected.keys()) exact(actual.get(key), expected.get(key))
            }
            is JSONArray -> {
                require(actual is JSONArray && actual.length() == expected.length())
                for (i in 0 until expected.length()) exact(actual.get(i), expected.get(i))
            }
            else -> require(actual == expected)
        }
    }

    private fun reject(kind: String, error: Exception) {
        val lines = error.stackTrace.filter { it.fileName == "HermesJobGateway.kt" }.map { it.lineNumber }
        rejected = rejected ?: "Unexpected Hermes $kind in $scenario at lines $lines, expected ${pending ?: "read"}"
    }

    @Synchronized fun rpc(method: String, params: JSONObject): JSONObject? {
        val delivery = params.optString("session_id") in setOf("paper-letter", "letter-rt") &&
            method in setOf("session.resume", "session.transcript")
        val picker = method == "model.options" && scenario == HermesJobCase.WEEKLY && params.optBoolean("explicit_only")
        if (!picker && !delivery && !method.startsWith("inbox.") && !method.startsWith("cron.")) return null
        return try {
            val owner = if (delivery) params.optString("profile", "default") else params.getString("profile")
            require(owner == "default" || owner == "ivy")
            when (method) {
                "session.resume", "session.transcript" -> {
                    require(delivery && owner == "default" && scenario == HermesJobCase.INBOX &&
                        completed == 1 && !unread(owner))
                    val rows = JSONArray().put(obj("row_id" to 1, "role" to "assistant", "content" to "Maple filed nine prints."))
                    if (method == "session.resume") {
                        require(params.getString("session_id") == "paper-letter")
                        saw("resume:default")
                    }
                    obj("session_id" to "letter-rt", "stored_session_id" to "paper-letter",
                        "profile" to owner, "execution_generation" to 1, "subscription_id" to "maple-letter",
                        "info" to obj("profile_name" to owner, "title" to "Maple register"),
                        "messages" to rows, "rows" to rows, "prompts" to JSONArray())
                }
                "model.options" -> {
                    exact(params, obj("profile" to "ivy", "explicit_only" to true,
                        "include_unconfigured" to false, "picker_usage" to false))
                    saw("picker:ivy")
                    obj("profile" to "ivy", "providers" to JSONArray().put(obj("slug" to "studio",
                        "models" to JSONArray(listOf("paper-1", "paper-2")))))
                }
                "inbox.list" -> {
                    exact(params, obj("limit" to 200, "profile" to owner))
                    saw("inbox:$owner")
                    val rows = deliveries.filterKeys { it.first == owner }.values
                    obj("profile" to owner, "items" to JSONArray(rows.toList()),
                        "unread_count" to rows.count { it.getBoolean("unread") }).copyObject()
                }
                "inbox.read" -> {
                    val read = params.opt("read")
                    require(read is Boolean)
                    exact(params, obj("profile" to owner, "session_id" to "paper-letter", "read" to read))
                    val row = deliveries.getValue(owner to "paper-letter")
                    require(row.getBoolean("unread") == read)
                    if (scenario == HermesJobCase.RECEIPT) {
                        require(read)
                        accept("wrong receipt", owner, preflight = false)
                        obj("profile" to owner, "session_id" to "different-letter", "unread" to false)
                    } else {
                        accept(if (read) "read" else "unread", owner, preflight = false)
                        row.put("unread", !read)
                        obj("profile" to owner, "session_id" to "paper-letter", "unread" to !read)
                    }
                }
                else -> error("Hermes schedules must use REST")
            }
        } catch (e: Exception) {
            reject("RPC", e)
            obj("ok" to false)
        }
    }

    @Synchronized fun http(request: RecordedRequest, path: String): MockResponse? {
        val session = path.startsWith("/api/sessions/") && path.endsWith("/messages") &&
            path !in setOf("/api/sessions/room/messages", "/api/sessions/rt/messages")
        if (!session && !path.startsWith("/api/cron") && !path.startsWith("/api/inbox") &&
            path != "/api/fs/read-text") return null
        return try {
            val url = checkNotNull(request.requestUrl)
            // GatewayDeviceTest checks the authority on the client before dispatch.
            require(request.handshake != null && url.encodedPath == path)
            val owner = checkNotNull(url.queryParameter("profile"))
            val get = request.method == "GET"
            val jobsPath = "/api/cron/jobs"
            require(owner in setOf("default", "ivy") || owner == "all" && get && path == jobsPath)
            fun query(vararg extras: Pair<String, String>) {
                require(url.querySize == extras.size + 1 && extras.all { url.queryParameter(it.first) == it.second })
            }
            val answer = if (get) {
                require(request.bodySize == 0L)
                when {
                    path == jobsPath -> {
                        query()
                        saw("jobs:$owner")
                        if (scenario == HermesJobCase.RESTRICTED && owner == "all") {
                            return MockResponse().setResponseCode(404)
                        }
                        // The old endpoint can include a different Bot's identically keyed row.
                        val rows = jobs.filterKeys {
                            owner == "all" || it.first == owner || scenario == HermesJobCase.RESTRICTED
                        }.values
                        obj("profile" to owner, "jobs" to JSONArray(rows.toList()),
                            "read_only" to (scenario == HermesJobCase.RESTRICTED && owner == "ivy"))
                    }
                    path == "/api/cron/blueprints" -> {
                        query()
                        require(owner == target)
                        saw("templates:$owner")
                        val items = JSONArray()
                        if (scenario in setOf(HermesJobCase.TEMPLATE, HermesJobCase.STALE_TEMPLATE)) {
                            items.put(blueprint())
                        }
                        obj("blueprints" to items)
                    }
                    path == "/api/cron/delivery-targets" -> {
                        query()
                        require(owner == target)
                        saw("targets:$owner")
                        obj("targets" to JSONArray()
                            .put(obj("id" to "local", "name" to "Local history"))
                            .put(obj("id" to "bot-chat:default", "name" to "Maple desk", "home_target_set" to true))
                            .put(obj("id" to "paper_wire", "name" to "Unlinked desk", "home_target_set" to false)))
                    }
                    path.startsWith("$jobsPath/") && path.endsWith("/runs") -> {
                        query("limit" to "100")
                        val id = path.removePrefix("$jobsPath/").removeSuffix("/runs")
                        require(owner == target && jobs.containsKey(owner to id))
                        saw("runs:$owner:$id")
                        val rows = JSONArray(histories[owner to id].orEmpty())
                        if (scenario == HermesJobCase.HISTORY) {
                            rows.put(obj("id" to "other-room", "profile" to "default", "job_id" to id,
                                "title" to "Foreign session"))
                            rows.put(obj("id" to "cron_output:other:2025-01-01_09-00-00", "source" to "cron_output",
                                "profile" to owner, "title" to "Foreign document"))
                        }
                        obj("profile" to owner, "job_id" to id, "runs" to rows)
                    }
                    path == "/api/fs/read-text" -> {
                        query("path" to outputPath)
                        require(scenario == HermesJobCase.HISTORY && owner == "ivy" && count("runs:ivy:proof") > 0)
                        saw("file:ivy")
                        obj("path" to outputPath, "binary" to false, "truncated" to false,
                            "text" to "Filed result. Four silver sheets.")
                    }
                    session -> {
                        query("limit" to "100", "order" to "newest")
                        messages(owner, path.removePrefix("/api/sessions/").removeSuffix("/messages"))
                    }
                    else -> error("Unexpected Jobs read")
                }
            } else {
                query()
                require(owner == target && scenario != HermesJobCase.RESTRICTED)
                val raw = request.body.clone().readUtf8()
                val body = if (raw.isEmpty()) obj() else JSONObject(raw)
                when (request.method) {
                    "POST" -> when (path) {
                        jobsPath -> create(owner, body)
                        "$jobsPath/capture/trigger" -> {
                            require(scenario == HermesJobCase.FIRST && count("jobs:default") >= 3)
                            exact(body, obj())
                            accept("trigger", owner)
                            jobs.getValue(owner to "capture").put("last_run_id", "first-run")
                        }
                        "/api/cron/blueprints/instantiate" -> instantiate(owner, body)
                        else -> {
                            exact(body, obj())
                            val operation = path.substringAfterLast('/')
                            require(path == "$jobsPath/proof/$operation" && operation in setOf("pause", "resume", "trigger"))
                            action(owner, operation)
                        }
                    }
                    "PUT" -> edit(owner, path, body)
                    "DELETE" -> {
                        exact(body, obj())
                        val undo = scenario == HermesJobCase.QUICK
                        val id = if (undo) "capture" else "proof"
                        require(path == "$jobsPath/$id" && jobs.containsKey(owner to id))
                        accept(if (undo) "undo" else "delete", owner)
                        jobs.remove(owner to id)
                        obj("profile" to owner, "id" to id, "deleted" to true)
                    }
                    else -> error("Unexpected Jobs write")
                }
            }
            MockResponse().setHeader("Content-Type", "application/json").setBody(answer.toString())
        } catch (e: Exception) {
            reject("HTTP", e)
            MockResponse().setResponseCode(400)
        }
    }

    private fun create(owner: String, body: JSONObject): JSONObject {
        val weekly = scenario == HermesJobCase.WEEKLY
        val expected = if (weekly) {
            obj("name" to "Proof timetable", "prompt" to "Review the copper samples.",
                "schedule" to "45 23 * * 3", "deliver" to "inbox,bot-chat:default", "provider" to "studio",
                "model" to "paper-2", "skills" to JSONArray(listOf("proofs", "lighting")))
        } else {
            obj("prompt" to "Sort the paper", "schedule" to "5 8 * * 1-5",
                "deliver" to "local", "skills" to JSONArray())
        }
        exact(body, expected)
        val uncertain = scenario == HermesJobCase.UNCERTAIN
        accept(if (weekly) "create" else if (uncertain) "uncertain" else "quick", owner, preflight = false)
        val job = seed(owner, if (weekly) "weekly" else "capture", body.optString("name", body.getString("prompt")),
            body.getString("prompt"))
        for (key in body.keys()) job.put(key, body.get(key))
        job.put("schedule", cron(body.getString("schedule")))
        if (weekly) {
            require(count("picker:ivy") == 1)
            setWeeklyTime(job, LocalTime.of(23, 45))
        }
        if (scenario == HermesJobCase.FIRST) {
            pending = "trigger"
            rechecked = false
        }
        // The schedule landed, but the successful response lacks its identity. Retrying would duplicate it.
        return if (uncertain) obj("ok" to true) else job
    }

    private fun instantiate(owner: String, body: JSONObject): JSONObject {
        require(!templateChanged)
        exact(body, obj("blueprint" to "stock-review", "values" to obj("material" to "vellum",
            "recurrence" to "weekdays", "time" to "07:15", "deliver" to "inbox")))
        accept("instantiate", owner)
        val values = body.getJSONObject("values")
        val (hour, minute) = values.getString("time").split(':').map { it.toInt() }
        return seed(owner, "digest", "Stock digest", "Count ${values.getString("material")} for the studio.")
            .put("schedule", cron("$minute $hour * * 1-5")).put("deliver", values.getString("deliver"))
            .apply { remove("next_run_at") }
    }

    private fun edit(owner: String, path: String, body: JSONObject): JSONObject {
        val weekly = scenario == HermesJobCase.WEEKLY
        val id = if (weekly) "weekly" else "proof"
        require(path == "/api/cron/jobs/$id")
        val job = jobs.getValue(owner to id)
        val updates = body.getJSONObject("updates")
        if (weekly) {
            exact(body, obj("updates" to obj("schedule" to "35 6 * * 3")))
            require(histories.getValue(owner to id).single().getString("id") == "weekly-sample")
            accept("time", owner)
            job.put("schedule", cron(updates.getString("schedule")))
            setWeeklyTime(job, LocalTime.of(6, 35))
        } else {
            exact(body, obj("updates" to obj("name" to "Reviewed register")))
            require(job.getInt("revision") == 2 && job.getString("schedule") == "every 5h")
            accept("rename", owner)
            job.put("name", updates.getString("name"))
        }
        return obj("job" to job.put("revision", job.getInt("revision") + 1))
    }

    private fun action(owner: String, action: String): JSONObject {
        val job = jobs.getValue(owner to "proof")
        val startingPaused = scenario == HermesJobCase.ONCE && action == "trigger"
        require(job.getBoolean("enabled") == (action != "resume" && !startingPaused) && job.getString("state") != "running")
        accept(action, owner)
        when {
            action != "trigger" -> pause(job, action == "pause")
            startingPaused -> {
                pause(job, false)
                job.put("last_run_at", instant.toString())
                pending = "pause"
                rechecked = false
            }
            scenario == HermesJobCase.HISTORY -> {
                job.put("state", "running")
                addRun(job, "new-proof", "Live proof", "Pending proof", instant, active = true)
            }
            scenario == HermesJobCase.OVERDUE -> {
                require(Instant.parse(job.getString("next_run_at")) < instant.minusSeconds(900))
                fail(job, instant, "The first proof failed.")
                addRun(job, "failed-proof", "Failed copper proof", "The first proof failed.", instant)
                histories.getValue(owner to "proof").first().put("status", "error")
            }
            else -> error("Unexpected manual run")
        }
        return job.put("revision", job.getInt("revision") + 1)
    }

    private fun messages(owner: String, id: String): JSONObject {
        require(owner == target)
        val rows = JSONArray()
        when (id) {
            "new-proof" -> {
                require(scenario == HermesJobCase.HISTORY && count("runs:ivy:proof") > 0 && completed >= 2)
                if (runFinished) {
                    rows.put(obj("role" to "assistant", "content" to JSONArray()
                        .put(obj("type" to "output_text", "text" to "Six copper sheets."))
                        .put(obj("type" to "image", "text" to "Image metadata"))))
                    rows.put(obj("role" to "tool", "content" to "Internal tally"))
                    rows.put(obj("role" to "assistant", "content" to "New result."))
                }
            }
            "weekly-sample" -> {
                require(scenario == HermesJobCase.WEEKLY && count("runs:ivy:weekly") > 0)
                rows.put(obj("role" to "assistant", "content" to "The original copper proof is intact."))
            }
            "paper-letter" -> {
                require(deliveries.containsKey(owner to id) && count("inbox:$owner") >= 2)
                val response = if (owner == "ivy") "Ivy filed three prints." else "Maple filed nine prints."
                rows.put(obj("role" to "assistant", "content" to response))
                rows.put(obj("role" to "user", "content" to "Internal instructions"))
            }
            else -> error("Unreviewed session opened")
        }
        saw("messages:$owner:$id")
        return obj("profile" to owner, "session_id" to id, "messages" to rows, "pagination" to obj("order" to "newest"))
    }
}
