package com.hqbot.android

import okhttp3.WebSocket
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId

internal enum class TaskCase { ASSIGN, STEPS, STALE, LISTS, TIMING, IDEAS, THREAD, QUICK, WEEK, GOAL, TEAM }

/** A separate shared planner per device case. All traffic stays on GatewayDeviceTest's loopback.
 * Compare the wire format independently of the app's forms, parser, demo and repository. */
internal class LoopbackTasks(private val scenario: TaskCase) {
    companion object {
        private const val STATUS = "/api/plugins/hermes-hq-push/status"
        private const val TASKS = "/api/plugins/hermes-hq-push/tasks"
        private const val GOALS = "/api/plugins/hermes-hq-push/goals"
        private const val DOWNLOAD = "/api/fs/download"
        private const val STAT = "/api/fs/stat"
        private const val FILE = "/studio/proofs/wrapping.md"
    }

    val today: LocalDate = LocalDate.now()
    val session = if (scenario == TaskCase.TEAM) "binding-chat" else "wrapping-chat"
    private val runtime = "run-$session"
    private val tasks = linkedMapOf<String, JSONObject>()
    private val goals = linkedMapOf<String, JSONObject>()
    private val ideas = linkedMapOf<String, JSONObject>()
    private var offer: JSONObject? = null
    private var sections = JSONArray()
    private var revision = 37
    private val settings = obj("enabled" to true, "goals" to true, "capture" to "auto", "ideas" to true,
        "ideas_bot" to "ivy", "prep_per_day" to 4, "prep_every_hours" to 3, "quiet_start" to "22:00",
        "quiet_end" to "07:00", "sort" to "smart")
    private val transcript = JSONArray()
    private val chat = obj("profile" to "ivy", "session_id" to session)

    private fun task(id: String, title: String, day: LocalDate? = today) =
        obj("id" to id, "rev" to 4, "title" to title, "who" to "me", "status" to "open",
            "due" to day?.toString(), "prep" to false, "chat" to obj()).also { tasks[id] = it }

    private fun step(id: String, title: String, done: Boolean = false, who: String = "me") =
        obj("id" to id, "title" to title, "who" to who, "done" to done)

    private fun timed(day: LocalDate, time: String): String {
        val offset = day.atTime(LocalTime.parse(time)).atZone(ZoneId.systemDefault()).offset
        val suffix = if (offset.totalSeconds == 0) "+00:00" else offset.id
        return "${day}T$time:00$suffix"
    }

    init {
        when (scenario) {
            TaskCase.STEPS -> task("labels", "Exhibition labels")
                .put("who", "together").put("bot", "ivy").put("tags", JSONArray().put("print"))
                .put("steps", JSONArray().put(step("layout", "Review layout"))
                    .put(step("font", "Select type", who = "bot")).put(step("ink", "Select ink", true)))
            TaskCase.STALE -> task("folio", "Bind the sample book").put("notes", "Use ivory paper.")
                .put("steps", JSONArray().put(step("cut", "Trim pages")).put(step("bind", "Stitch pages")))
                .put("log", JSONArray().put(obj("by" to "ivy", "at" to timed(today.minusDays(1), "11:45"),
                    "text" to "Checked the page trim")))
            TaskCase.LISTS -> {
                sections.put(obj("id" to "rack", "name" to "Drying rack", "color" to "blue",
                    "bot" to "ivy", "today" to true, "checked_at" to "2026-06-01T09:00:00Z"))
                    .put(obj("id" to "shelf", "name" to "Shelf", "color" to "green", "today" to false))
                // The response order differs from manual order. Each decoy passes just one filter.
                fun sample(id: String, position: Int, priority: Int = 1, tag: String = "ink") {
                    task(id, "Proof $id").put("section", "shelf").put("position", position)
                        .put("priority", priority).put("tags", JSONArray().put(tag))
                }
                sample("teal", 30)
                sample("sand", 40, priority = 3)
                sample("red", 10)
                sample("clay", 50, tag = "paper")
                sample("gold", 20)
            }
            TaskCase.IDEAS -> {
                fun idea(id: String, title: String, why: String) {
                    ideas[id] = obj("id" to id, "title" to title, "why" to why, "bot" to "ivy",
                        "source" to "Print desk", "state" to "new", "who" to "together")
                }
                idea("mat", "Replace the cutting mat", "The old mat has a groove.")
                idea("rail", "Label the drying rail", "The inks need separate racks.")
            }
            TaskCase.THREAD -> {
                task("wrap", "Wrap the prints").put("status", "needs_you").put("who", "together")
                    .put("bot", "ivy").put("chat", chat).put("status_note", "Linen or cotton?")
                    .put("choices", JSONArray(listOf("Linen", "Cotton")))
                    .put("made", JSONArray().put(obj("id" to "v1", "kind" to "file", "by" to "ivy",
                        "title" to "Packing guide", "ref" to "/studio/proofs/retired.md"))
                        .put(obj("id" to "v2", "kind" to "file", "by" to "ivy",
                            "title" to "Packing guide", "ref" to FILE)))
                task("stamp", "Stamp the envelope")
                transcript.put(obj("row_id" to 1, "role" to "assistant", "content" to "Which wrap should I use?"))
            }
            TaskCase.WEEK -> {
                fun shared(id: String, owner: String, days: Long) {
                    task(id, "Inspect $id", today.plusDays(days)).put("who", "together").put("bot", owner)
                }
                shared("silk", "ivy", 8)
                shared("cotton", "default", 8)
                shared("wool", "ivy", 9)
                task("matte", "Test matte").put("due", timed(today.minusDays(2), "10:15")).put("alert", 10)
                task("gloss", "Test gloss").put("due", timed(today.minusDays(1), "16:45")).put("alert", 60)
                task("glue", "Order glue")
            }
            TaskCase.GOAL -> task("cover", "Trim the cover")
            TaskCase.TEAM -> {
                // A former lead's conversation survives the period without a lead.
                goals["guide"] = obj("id" to "guide", "rev" to 6, "title" to "Bind a field guide",
                    "status" to "active", "helpers" to JSONArray(), "adds" to "ask", "chat" to chat,
                    "milestones" to JSONArray())
                task("keep", "Pack the sample case")
                transcript.put(obj("row_id" to 1, "role" to "assistant", "content" to "The binding samples are ready."))
            }
            else -> Unit
        }
    }

    private class Exchange(val verb: String, val path: String, var before: String?, val status: Int,
                           val answer: (JSONObject) -> JSONObject)
    private val pending = ArrayDeque<Exchange>()
    private var awaitingList = false
    private var awaitingIdeas = false
    private var reads = 0
    private var sent = 0
    private var downloads = 0
    @Volatile private var failure: String? = null

    fun checkRequests() { failure?.let { throw AssertionError(it) } }

    @Synchronized fun progress() =
        "reads=$reads, waiting for list=$awaitingList, ideas=$awaitingIdeas, pending=${pending.firstOrNull()?.verb}"

    @Synchronized fun settled(): Boolean {
        checkRequests()
        return pending.isEmpty() && !awaitingList && !awaitingIdeas
    }

    @Synchronized fun verify() {
        check(settled()) { "Unfinished $scenario exchange: ${pending.firstOrNull()?.verb}, list=$awaitingList, ideas=$awaitingIdeas" }
    }

    @Synchronized fun finish(submissions: Int) {
        verify()
        check(reads > 0)
        check(sent == submissions && sent == if (scenario == TaskCase.THREAD || scenario == TaskCase.TEAM) 1 else 0)
        check(downloads == if (scenario == TaskCase.THREAD) 1 else 0)
    }

    // Arm each mutation immediately before the corresponding UI action. Unreviewed requests,
    // retries, missing preflight reads and duplicate submissions fail the test on the UI side.
    @Synchronized private fun expect(verb: String, path: String, before: String? = null, status: Int = 200,
                                     answer: (JSONObject) -> JSONObject) {
        checkRequests()
        check(!awaitingList && !awaitingIdeas)
        pending.addLast(Exchange(verb, path, before, status, answer))
    }

    private fun exact(actual: Any, expected: Any) {
        when (expected) {
            is JSONObject -> {
                require(actual is JSONObject && actual.length() == expected.length())
                for (key in expected.keys()) exact(actual.get(key), expected.get(key))
            }
            is JSONArray -> {
                require(actual is JSONArray && actual.length() == expected.length())
                for (i in 0 until expected.length()) exact(actual.get(i), expected.get(i))
            }
            is Number -> require(actual is Number && actual.toDouble() == expected.toDouble())
            else -> require(actual == expected)
        }
    }

    private fun JSONObject.merge(other: JSONObject) = apply {
        for (key in other.keys()) put(key, other.get(key))
    }

    private fun read(path: String): JSONObject {
        pending.firstOrNull()?.let { if (it.before == path) it.before = null }
        return when (path) {
            STATUS -> obj("tasks" to true, "task_ideas" to true, "task_fields" to true, "task_files" to true,
                "task_goals" to true, "goal_bots" to true)
            TASKS -> {
                reads++
                awaitingList = false
                obj("rev" to revision, "tasks" to JSONArray(tasks.values.toList()), "sections" to sections,
                    "lists" to true, "fields" to true, "files" to true, "settings" to settings, "goal_bots" to true,
                    "goals" to JSONArray(goals.values.toList()), "offers" to JSONArray(listOfNotNull(offer)),
                    "ideas" to ideas.values.count { it.text("state") == "new" })
            }
            "$TASKS/settings" -> settings
            "$TASKS/ideas" -> {
                awaitingIdeas = false
                obj("on" to true, "bot" to "ivy", "ideas" to JSONArray(ideas.values.filter { it.text("state") == "new" }))
            }
            else -> error("Unexpected planner read")
        }
    }

    private fun take(verb: String, path: String): Exchange = pending.removeFirst().also {
        require(it.verb == verb && it.path == path && it.before == null)
    }

    private fun reject(e: Exception) {
        val lines = e.stackTrace.filter { it.fileName == "LoopbackTasks.kt" }.map { it.lineNumber }
        failure = failure ?: "Unexpected $scenario request at $lines"
    }

    @Synchronized fun http(request: RecordedRequest, path: String): MockResponse? {
        if (path != TASKS && !path.startsWith("$TASKS/") && path != GOALS && !path.startsWith("$GOALS/") &&
            path != STATUS && path != DOWNLOAD && path != STAT) return null
        return try {
            val url = checkNotNull(request.requestUrl)
            val verb = checkNotNull(request.method)
            if (path == DOWNLOAD || path == STAT) {
                take(verb, path)
                require(request.bodySize == 0L && url.queryParameter("path") == FILE && url.queryParameter("profile") == "ivy" &&
                    url.queryParameter("session_id") == session)
                val text = "Interleave sheets with tissue."
                if (path == STAT) return MockResponse().setHeader("Content-Type", "application/json").setBody(
                    obj("path" to FILE, "size" to text.toByteArray().size, "profile" to "ivy", "session_id" to session).toString())
                downloads++
                return MockResponse().setHeader("Content-Type", "text/markdown").setBody(text)
            }
            require(url.encodedQuery == "profile=default")
            val response = MockResponse().setHeader("Content-Type", "application/json")
            if (verb == "GET") {
                require(request.bodySize == 0L)
                response.setBody(read(path).toString())
            } else {
                val op = take(verb, path)
                val body = JSONObject(request.body.clone().readUtf8().ifBlank { "{}" })
                val reply = op.answer(body)
                if (op.status == 200) revision++
                awaitingList = pending.isEmpty()
                awaitingIdeas = path.startsWith("$TASKS/ideas/")
                response.setResponseCode(op.status).setBody(reply.toString())
            }
        } catch (e: Exception) {
            reject(e)
            MockResponse().setResponseCode(422)
        }
    }

    fun createTask(id: String, title: String, extra: JSONObject = obj()) {
        expect("POST", TASKS) { input ->
            val fields = obj("title" to title, "notes" to "", "who" to "me", "priority" to 0, "tags" to JSONArray(),
                "steps" to JSONArray(), "source" to obj("kind" to "app"), "prep" to false)
            for (key in listOf("bot", "section", "due", "starts", "repeat", "alert", "goal", "milestone")) {
                fields.put(key, JSONObject.NULL)
            }
            fields.merge(extra)
            if (id == "copy") {
                val old = tasks.getValue("folio").rows("steps")
                val ids = input.rows("steps").map { it.getString("id") }
                require(ids.size == old.size && ids.distinct().size == old.size &&
                    ids.all { it.isNotBlank() && old.none { row -> row.text("id") == it } })
                fields.put("steps", JSONArray(old.mapIndexed { index, row -> step(ids[index], row.text("title")) }))
            }
            exact(input, fields)
            check(id !in tasks)
            task(id, title).merge(input).put("rev", 1)
        }
    }

    fun assignStep() = patch("proof", 1, obj("who" to "together", "bot" to "ivy")) { input ->
        val id = input.rows("steps").single().getString("id")
        require(id.isNotBlank())
        step(id, "Check the fold", who = "bot")
    }

    fun completeStep() = patch("proof", 2, obj()) {
        val id = tasks.getValue("proof").rows("steps").single().getString("id")
        step(id, "Check the fold", done = true, who = "bot")
    }

    fun patch(id: String, rev: Int, fields: JSONObject, stale: Boolean = false,
              expectedStep: ((JSONObject) -> JSONObject)? = null) {
        expect("PATCH", "$TASKS/$id", status = if (stale) 409 else 200) { input ->
            val row = tasks.getValue(id)
            val expected = fields.copyObject().put("rev", rev)
            if (expectedStep != null) expected.put("steps", JSONArray().put(expectedStep(input)))
            exact(input, expected)
            if (stale) {
                check(row.getInt("rev") > rev)
                return@expect obj("detail" to obj("task" to row))
            }
            check(row.getInt("rev") == rev)
            row.merge(input).put("rev", rev + 1)
            if (fields.has("status")) {
                val done = fields.text("status") == "done"
                val stamp = Instant.now().toString()
                row.put("done_at", if (done) stamp else JSONObject.NULL)
                val log = row.optJSONArray("log") ?: JSONArray()
                row.put("log", log.put(obj("at" to stamp, "by" to "you", "text" to if (done) "Completed" else "Reopened")))
                if (done && row.text("repeat") == "weekly") {
                    // As on desktop, the add-on advances the same item, including its start.
                    val due = OffsetDateTime.parse(row.getString("due"))
                    val start = LocalDate.parse(row.getString("starts"))
                    row.put("due", timed(due.toLocalDate().plusWeeks(1), due.toLocalTime().toString()))
                        .put("starts", start.plusWeeks(1).toString()).put("status", "open").put("done_at", JSONObject.NULL)
                }
            }
            obj("task" to row)
        }
    }

    fun expectTimedTask() = createTask("weekly", "Press the covers",
        obj("starts" to today.toString(), "due" to timed(today.plusDays(1), "15:20"), "repeat" to "weekly",
            "alert" to 30, "priority" to 1, "tags" to JSONArray().put("print")))

    fun reschedule(id: String, rev: Int, day: LocalDate, time: String) = patch(id, rev, obj("due" to timed(day, time)))

    fun parsed(title: String) = createTask("parsed", title,
        obj("due" to timed(today.plusDays(1), "15:20"), "repeat" to "weekly"))

    @Synchronized fun reviseBookElsewhere() {
        verify()
        tasks.getValue("folio").put("rev", 5).put("title", "Bind six books").put("notes", "Use blue thread.")
            .put("steps", JSONArray().put(step("edge", "Round corners")).put(step("cut", "Trim pages", true))
                .put(step("bind", "Stitch pages")))
        revision++
    }

    fun editBook(stale: Boolean) {
        val rows = JSONArray()
        if (!stale) rows.put(step("edge", "Round corners"))
        rows.put(step("cut", "Trim pages", !stale)).put(step("bind", "Sew the spine"))
        patch("folio", if (stale) 4 else 5, obj("title" to "Bind four books", "steps" to rows), stale)
    }

    fun deleteCopy() {
        expect("DELETE", "$TASKS/copy", before = TASKS) { body ->
            exact(body, obj())
            check(tasks.remove("copy")?.getInt("rev") == 1)
            obj("ok" to true)
        }
    }

    fun renameList() {
        expect("PUT", "$TASKS/sections", before = TASKS) { body ->
            val changed = sections.objects().map { it.copyObject().apply { remove("checked_at") } }
            changed.first().put("name", "Exhibit").put("color", "teal")
            exact(body, obj("sections" to JSONArray(changed)))
            sections = body.getJSONArray("sections")
            obj("rev" to revision + 1, "sections" to sections)
        }
    }

    @Synchronized fun askFirst() {
        // The quiet-hours change on another client must survive a settings read/modify/write.
        settings.put("quiet_end", "08:30")
        revision++
        expect("PUT", "$TASKS/settings", before = "$TASKS/settings") { body ->
            exact(body, settings.copyObject().put("capture", "ask").put("prep_every_hours", 4).put("quiet_start", "21:15"))
            settings.merge(body)
        }
    }

    private fun labelSteps(includeFont: Boolean) = JSONArray().apply {
        if (includeFont) put(step("font", "Select type", who = "bot"))
        put(step("layout", "Review layout"))
        put(step("ink", "Select ink", true))
    }

    fun reorderSteps() = patch("labels", 4, obj("steps" to labelSteps(true)))

    fun promoteStep() {
        expect("POST", TASKS, before = TASKS) { body ->
            check(body.text("title") == "Select type" && body.text("who") == "bot" && body.text("bot") == "ivy")
            check(!body.getBoolean("prep") && body.getJSONObject("source").text("kind") == "app")
            exact(body.getJSONArray("tags"), JSONArray().put("print"))
            check(body.optJSONArray("steps")?.length() ?: 0 == 0)
            obj("task" to task("type", "Select type", null).merge(body).put("rev", 1))
        }
        patch("labels", 5, obj("steps" to labelSteps(false)))
    }

    fun allowPreparation(enable: Boolean) {
        expect("PATCH", "$TASKS/rail", before = TASKS) { body ->
            val row = tasks.getValue("rail")
            val revision = row.getInt("rev")
            exact(body, obj("rev" to revision, "prep" to enable))
            check(row.getBoolean("prep") != enable)
            obj("task" to row.merge(body).put("rev", revision + 1))
        }
        expect("POST", "$TASKS/prep-job/ivy") { body ->
            exact(body, obj())
            obj("ok" to true)
        }
    }

    fun idea(id: String, action: String, start: Boolean = false) {
        expect("POST", "$TASKS/ideas/$id/$action", before = if (start) "$TASKS/ideas" else null) { body ->
            val idea = ideas.getValue(id)
            check(idea.text("state") == if (action == "restore") "dismissed" else "new")
            exact(body, if (action == "add") obj("start" to start) else obj())
            val reply = obj("idea" to idea)
            when (action) {
                "dismiss" -> idea.put("state", "dismissed")
                "restore" -> idea.put("state", "new")
                "add" -> {
                    if (start) {
                        require(id == "press" && tasks.keys == setOf("rail"))
                        reply.put("start", "started: fictional preparation")
                    } else {
                        require(id == "rail" && tasks.isEmpty())
                        ideas["press"] = obj("id" to "press", "title" to "Prepare the press", "why" to "The sheet is ready.",
                            "state" to "new", "who" to "together", "bot" to "ivy")
                    }
                    val made = task(id, idea.getString("title"), null).put("rev", 1).put("prep", start)
                        .put("who", idea.getString("who")).put("bot", idea.getString("bot")).put("notes", idea.getString("why"))
                        .put("source", obj("kind" to "idea", "idea" to id, "profile" to "ivy"))
                    idea.put("state", "added").put("task_id", id)
                    reply.put("task", made).put("already", false)
                }
                else -> error("Unexpected suggestion decision")
            }
            reply
        }
    }

    fun createGoal() {
        expect("POST", GOALS) { body ->
            val milestones = listOf("Proof the paper", "Bind the copies").map {
                obj("title" to it, "due" to JSONObject.NULL, "done" to false)
            }
            exact(body, obj("title" to "Print a pocket atlas", "why" to "Give every visitor a map.",
                "due" to JSONObject.NULL, "milestones" to JSONArray(milestones),
                "measure" to obj("unit" to "copies", "start" to 0, "target" to 20, "now" to 0)))
            val goal = body.copyObject().put("id", "atlas").put("rev", 1).put("status", "active")
            goal.rows("milestones").forEachIndexed { i, row -> row.put("id", "stone-$i") }
            goals["atlas"] = goal
            goal
        }
    }

    fun updateMeasure() {
        expect("PATCH", "$GOALS/atlas") { body ->
            exact(body, obj("rev" to 1, "measure_now" to 5))
            val goal = goals.getValue("atlas")
            check(goal.getInt("rev") == 1)
            goal.getJSONObject("measure").put("now", body.get("measure_now"))
            goal.put("rev", 2)
        }
    }

    fun assignTeam() {
        expect("PATCH", "$GOALS/guide") { body ->
            exact(body, obj("rev" to 6, "lead" to "ivy", "helpers" to JSONArray().put("default"),
                "review" to obj("day" to 3, "time" to "16:45")))
            val goal = goals.getValue("guide")
            check(goal.getInt("rev") == 6)
            goal.merge(body).put("rev", 7)
        }
    }

    private fun proposePlan() {
        val goal = goals.getValue("guide")
        check(goal.text("lead") == "ivy" && goal.namesOf("helpers") == listOf("default") && offer == null)
        val stage = "Prepare the binding"
        offer = obj("id" to "binding", "kind" to "plan", "state" to "new", "goal" to "guide",
            "title" to "Binding plan", "bot" to "ivy", "session_id" to session,
            "milestones" to JSONArray().put(obj("title" to stage)),
            "tasks" to JSONArray().put(obj("title" to "Cut the cloth", "who" to "me", "milestone" to stage))
                .put(obj("title" to "Compare threads", "who" to "bot", "bot" to "ivy", "milestone" to stage)))
        revision++
    }

    @Synchronized fun revisePlanElsewhere() {
        verify()
        val proposal = checkNotNull(offer)
        check(proposal.text("state") == "new")
        proposal.put("summary", "Include a spare length of thread.")
        revision++
        awaitingList = true
    }

    fun plan(accept: Boolean) {
        expect("POST", "$TASKS/offers/binding", before = TASKS) { body ->
            val proposal = checkNotNull(offer)
            val goal = goals.getValue("guide")
            val action = if (accept) "accept" else "undo"
            exact(body, obj("action" to action, "list" to true, "plan" to true, "in_goal" to true))
            if (accept) {
                check(proposal.text("state") == "new" && goal.getInt("rev") == 7)
                val stone = proposal.rows("milestones").single().copyObject().put("id", "prep").put("done", false)
                goal.put("milestones", JSONArray().put(stone)).put("rev", 8)
                val ids = proposal.rows("tasks").mapIndexed { i, row ->
                    val id = "binding-$i"
                    task(id, row.getString("title"), null).merge(row).put("rev", 1)
                        .put("goal", "guide").put("milestone", "prep")
                    id
                }
                proposal.put("state", "accepted").put("added", JSONArray(ids)).put("made_milestones", JSONArray().put("prep"))
            } else {
                check(proposal.text("state") == "accepted" && goal.getInt("rev") == 8)
                for (id in proposal.namesOf("added")) check(tasks.remove(id)?.getInt("rev") == 1)
                goal.put("milestones", JSONArray()).put("rev", 9)
                proposal.put("state", "undone").put("added", JSONArray())
            }
            obj("rev" to revision + 1, "offer" to proposal, "sections" to sections, "goals" to JSONArray().put(goal))
        }
    }

    @Synchronized fun expectChatReview() {
        verify()
        awaitingList = true
    }

    fun openFile() {
        expect("GET", STAT, before = TASKS) { obj() }
        expect("GET", DOWNLOAD) { obj() }
    }

    fun submit(message: String) {
        expect("RPC", "prompt.submit", before = TASKS) { input ->
            require(sent == 0)
            require(input.getString("text") == message)
            require(input.text("profile") == "ivy")
            require(input.text("session_id") == runtime)
            require(input.text("submission_id").isNotBlank())
            val answer = if (scenario == TaskCase.TEAM) {
                proposePlan()
                "The binding plan is ready to review."
            } else "I will use linen for the prints."
            transcript.put(obj("row_id" to 2, "role" to "user", "content" to message, "submission_id" to input.text("submission_id")))
            transcript.put(obj("row_id" to 3, "role" to "assistant", "content" to answer))
            sent++
            obj("status" to "started", "admission_id" to "task-2", "execution_generation" to 2,
                "user_row_id" to 2, "ref" to obj("session_id" to runtime, "profile_id" to "ivy"))
        }
    }

    /** Only the item's existing hidden chat uses this responder. Maple keeps the original fixture. */
    @Synchronized fun rpc(socket: WebSocket, rpc: JSONObject): Boolean {
        if (scenario != TaskCase.THREAD && scenario != TaskCase.TEAM) return false
        val method = rpc.text("method")
        val input = rpc.child("params")
        val sid = input.text("session_id")
        if (method != "prompt.submit" && sid != session && sid != runtime) return false
        fun respond(result: JSONObject) {
            check(socket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to result).toString()))
        }
        try {
            val result = when (method) {
                "session.resume", "session.activate" -> {
                    require(sid == session && input.text("profile") == "ivy")
                    obj("session_id" to runtime, "stored_session_id" to session, "profile" to "ivy",
                        "execution_generation" to 2, "revision" to 5 + sent, "subscription_id" to "item-sub",
                        "messages" to transcript, "prompts" to JSONArray())
                }
                "session.transcript" -> obj("session_id" to runtime, "profile" to "ivy",
                    "execution_generation" to 2, "rows" to transcript)
                "session.usage" -> obj("session_id" to runtime, "usage" to obj("total" to 21))
                "prompt.submit" -> take("RPC", method).answer(input)
                else -> return false
            }
            respond(result)
            if (method == "prompt.submit") {
                val reply = transcript.getJSONObject(2).getString("content")
                fun event(type: String, seq: Int, text: String) {
                    check(socket.send(obj("method" to "event", "params" to obj("type" to type, "seq" to seq,
                        "session_id" to runtime, "payload" to obj("text" to text))).toString()))
                }
                event("message.delta", 1, reply.take(6))
                event("message.complete", 2, reply)
            }
        } catch (e: Exception) {
            reject(e)
            respond(obj("status" to "rejected"))
        }
        return true
    }
}
