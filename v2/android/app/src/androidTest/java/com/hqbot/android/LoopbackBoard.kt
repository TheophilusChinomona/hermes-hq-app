package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject

internal enum class BoardCase { BOARDS, QUEUE, BLOCKED, RECOVER, LINKS, EVIDENCE, ESTIMATE }

/** A fresh fictional Kanban plugin on GatewayDeviceTest's authenticated loopback server.
 * Only the test can release the next reviewed request. Ordinary reads can arrive in parallel. */
internal class LoopbackBoard(val scenario: BoardCase) {
    val documents = if (scenario == BoardCase.EVIDENCE) BoardDocuments() else null

    private class Call(val verb: String, val path: String, val body: JSONObject? = null,
                       val inspect: String? = null, val file: BoardDocuments.Sample? = null)

    private val proof = "tasks/proof"
    private val edition = "tasks/edition"
    private val script = when (scenario) {
        BoardCase.BOARDS -> listOf(
            Call("POST", "boards", obj("name" to "Ink room", "slug" to "ink-room"), "boards"),
            Call("PATCH", "boards/ink-room", obj("name" to "Ink proofs"), "boards"),
            Call("DELETE", "boards/ink-room", inspect = "boards")
        )
        BoardCase.QUEUE -> listOf(
            Call("POST", "tasks", obj("title" to "Print the sample", "body" to "Line up both edges.",
                "priority" to 4, "assignee" to "ivy", "skills" to JSONArray(listOf("proofing", "folding")),
                "triage" to false, "goal_mode" to true)), Call("POST", "dispatch", obj())
        )
        BoardCase.BLOCKED -> listOf(
            Call("POST", "tasks", obj("title" to "Check the fold", "assignee" to "ivy",
                "priority" to 3, "triage" to true, "goal_mode" to false)),
            Call("PATCH", edition, obj("status" to "blocked")), // The second half of create fails.
            Call("PATCH", edition, obj("status" to "blocked"), edition), // Explicit recovery.
            Call("PATCH", edition, obj("title" to "Check the folded edge"), edition)
        )
        BoardCase.RECOVER -> {
            val comment = Call("POST", "$proof/comments", obj("author" to "desktop", "body" to "Use the blue sample."), proof)
            listOf(comment, comment, Call("POST", "$proof/reclaim", obj(), proof),
                Call("POST", "$proof/reclaim", obj(), proof),
                Call("POST", "$proof/reassign", obj("profile" to "default", "reclaim_first" to true), proof),
                Call("PATCH", proof, obj("status" to "done"), proof),
                Call("PATCH", proof, obj("status" to "archived"), proof),
                Call("DELETE", "tasks/offcut", inspect = "tasks/offcut"))
        }
        BoardCase.LINKS -> List(2) { Call("GET", "tasks/plate/log") }
        BoardCase.EVIDENCE -> with(checkNotNull(documents)) {
            listOf(Call("POST", "$proof/attachments", inspect = proof, file = swatch),
                Call("POST", "$proof/attachments", inspect = proof, file = guide),
                Call("GET", "attachments/guide", inspect = proof),
                Call("GET", "attachments/swatch", inspect = proof),
                Call("DELETE", "attachments/swatch", inspect = proof))
        }
        BoardCase.ESTIMATE -> listOf(
            Call("POST", "$proof/estimate", obj(), proof),
            Call("POST", "$proof/estimate", obj(), proof),
            Call("POST", "tasks/plate/estimate", obj(), "tasks/plate")
        )
    }

    private fun task(id: String, title: String, status: String, owner: String) = obj(
        "id" to id, "title" to title, "status" to status, "assignee" to owner,
        "priority" to 0, "comment_count" to 0, "rev" to 1
    )

    // The same ID on two boards makes a missing or stale board selection observable.
    private val paper = task("proof", "Check paper weight", "blocked", "default")
    private val cards = linkedMapOf<String, JSONObject>()
    private val notes = JSONArray()
    private val files = linkedMapOf<String, BoardDocuments.Sample>()
    private var boardName: String? = if (scenario == BoardCase.BOARDS) null else "Ink room"
    private var selected = "default"
    private var completed = false
    private var next = 0
    private var remaining = 0
    private var inspected = false
    private var refreshedLog = false
    @Volatile private var failure: String? = null

    init {
        if (scenario !in setOf(BoardCase.QUEUE, BoardCase.BLOCKED)) {
            val status = if (scenario == BoardCase.RECOVER) "running" else "blocked"
            cards["proof"] = task("proof", "Check the ink proof", status, "ivy")
        }
        if (scenario in setOf(BoardCase.LINKS, BoardCase.ESTIMATE)) {
            cards.getValue("proof").put("block_kind", "dependency")
            cards["plate"] = task("plate", "Prepare the plate", "running", "default")
        }
        if (scenario == BoardCase.RECOVER) cards["offcut"] = task("offcut", "Discard the offcut", "done", "default")
    }

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun verify() {
        checkRequests()
        check(remaining == 0) { "Missing $scenario request at step $next" }
    }

    @Synchronized fun arm(count: Int = 1) {
        verify()
        check(count > 0 && next + count <= script.size)
        remaining = count
    }

    @Synchronized fun select(slug: String) {
        verify()
        check(slug != selected && (slug == "default" || slug == "ink-room" && boardName != null))
        selected = slug
    }

    @Synchronized fun completePlateElsewhere() {
        verify()
        check(scenario == BoardCase.LINKS && next == 1 && !completed)
        completed = true
        cards.getValue("plate").put("status", "done").put("result", "Plate aligned.").put("rev", 2)
        cards.getValue("proof").put("status", "ready").put("rev", 2).remove("block_kind")
    }

    @Synchronized fun changePriorityElsewhere() {
        verify()
        check(scenario == BoardCase.BLOCKED && next == 3)
        val saved = cards.getValue("edition")
        check(saved.getInt("priority") == 3)
        saved.put("priority", 5).put("rev", saved.getInt("rev") + 1)
    }

    @Synchronized fun finish() {
        verify()
        check(next == script.size) { "Incomplete $scenario workflow at step $next" }
        check(paper.text("status") == "blocked")
        when (scenario) {
            BoardCase.BOARDS -> check(boardName == null && selected == "default")
            BoardCase.QUEUE -> check(cards.getValue("edition").text("status") == "ready")
            BoardCase.BLOCKED -> check(cards.getValue("edition").text("status") == "blocked" &&
                cards.getValue("edition").getInt("priority") == 5)
            BoardCase.RECOVER -> check(notes.length() == 1 && cards.keys == setOf("proof") &&
                cards.getValue("proof").text("status") == "archived")
            BoardCase.LINKS -> check(completed && refreshedLog)
            BoardCase.EVIDENCE -> check(files.keys == setOf("guide"))
            BoardCase.ESTIMATE -> check(cards.getValue("proof").text("status") == "blocked")
        }
    }

    private fun active() = cards.values.filter { it.text("status") != "archived" }

    private fun catalog(): JSONObject {
        val boards = JSONArray().put(obj("slug" to "default", "name" to "Paper bench", "is_current" to true, "total" to 1))
        boardName?.let { boards.put(obj("slug" to "ink-room", "name" to it, "is_current" to false, "total" to active().size)) }
        return obj("current" to "default", "boards" to boards)
    }

    private fun board(): JSONObject {
        val tasks = if (selected == "default") listOf(paper) else active()
        val lanes = listOf("triage", "todo", "scheduled", "ready", "running", "blocked", "review", "done")
        return obj("columns" to JSONArray(lanes.map { lane ->
            obj("name" to lane, "tasks" to JSONArray(tasks.filter { it.text("status") == lane }))
        }))
    }

    private fun BoardDocuments.Sample.metadata() = obj("id" to id, "task_id" to "proof",
        "filename" to name, "size" to bytes.size, "content_type" to type)

    private fun detail(id: String): JSONObject {
        check(selected == "ink-room")
        val task = cards.getValue(id)
        val events = JSONArray().put(obj("kind" to "created", "payload" to obj("author" to "default")))
        val runs = JSONArray()
        val linked = JSONArray()
        val links = obj("parents" to JSONArray(), "children" to JSONArray())
        if (cards.containsKey("plate")) {
            val parent = id == "plate"
            val other = if (parent) "proof" else "plate"
            links.getJSONArray(if (parent) "children" else "parents").put(other)
            linked.put(cards.getValue(other))
            if (parent) {
                runs.put(obj("profile" to "default", "outcome" to if (completed) "completed" else "running",
                    "summary" to if (completed) "Registration checked." else "Aligning the plate."))
                if (completed) events.put(obj("kind" to "completed", "payload" to obj("note" to "Released the proof.")))
            }
        }
        return obj("task" to task, "links" to links, "link_tasks" to linked, "events" to events, "runs" to runs,
            "comments" to if (id == "proof") notes else JSONArray(),
            "attachments" to if (id == "proof") JSONArray(files.values.map { it.metadata() }) else JSONArray())
    }

    private fun json(body: JSONObject) = MockResponse().setHeader("Content-Type", "application/json").setBody(body.toString())

    @Synchronized fun http(request: RecordedRequest, route: String): MockResponse {
        try {
            val path = route.removePrefix("/api/plugins/kanban/")
            val url = checkNotNull(request.requestUrl)
            val global = path in setOf("boards", "profiles", "orchestration") || path.startsWith("boards/")
            val log = path.endsWith("/log")
            require(url.queryParameter("profile") == "default")
            require(url.querySize == (if (global) 1 else if (log) 3 else 2))
            if (!global) require(url.queryParameter("board") == selected)
            if (log) require(url.queryParameter("tail") == "16384")
            if (request.method == "GET") {
                require(request.bodySize == 0L)
                // Only a user-opened log can subscribe to subsequent readings.
                if (scenario == BoardCase.LINKS && path == "tasks/plate/log" && next == 1 && remaining == 0) {
                    check(selected == "ink-room")
                    if (completed) refreshedLog = true
                    return respond(Call("GET", path))
                }
                if (remaining > 0 && script[next].inspect == path) inspected = true
                when (path) {
                    "boards" -> return json(catalog())
                    "board" -> return json(board())
                    "profiles" -> return json(obj("profiles" to JSONArray(listOf(obj("name" to "default"), obj("name" to "ivy")))))
                    "orchestration" -> return json(obj("resolved_default_assignee" to "default"))
                    else -> if (path.startsWith("tasks/") && !log) return json(detail(path.removePrefix("tasks/")))
                }
            }
            require(remaining > 0)
            require(selected == if (path == "boards") "default" else "ink-room")
            val expected = script[next]
            require(request.method == expected.verb && path == expected.path)
            require(expected.inspect == null || inspected)
            // Validate against the scenario, then build future reads from the submitted data.
            val fields = expected.body?.let { wanted ->
                JSONObject(request.body.clone().readUtf8()).also { exact(it, wanted) }
            }
            val upload = expected.file?.let { readUpload(request, it) }
            if (fields == null && upload == null) require(request.bodySize == 0L || request.body.clone().readUtf8() == "{}")
            inspected = false
            remaining--
            next++
            return respond(Call(expected.verb, path, fields, file = upload))
        } catch (e: Exception) {
            // Keep the request, headers, payload and server error out of test output.
            val line = e.stackTrace.firstOrNull { it.fileName == "LoopbackBoard.kt" }?.lineNumber
            failure = failure ?: "Unexpected $scenario request at step $next (LoopbackBoard.kt line $line)"
            return MockResponse().setResponseCode(400)
        }
    }

    private fun exact(actual: Any, expected: Any) {
        when (expected) {
            is JSONObject -> {
                require(actual is JSONObject && actual.length() == expected.length())
                for (key in expected.keys()) exact(actual.get(key), expected.get(key))
            }
            is JSONArray -> {
                require(actual is JSONArray && actual.length() == expected.length())
                for (index in 0 until expected.length()) exact(actual.get(index), expected.get(index))
            }
            else -> require(actual == expected)
        }
    }

    private fun readUpload(request: RecordedRequest, file: BoardDocuments.Sample): BoardDocuments.Sample {
        val type = checkNotNull(request.getHeader("Content-Type"))
        require(type.startsWith("multipart/form-data;"))
        val boundary = type.substringAfter("boundary=", "").trim('"')
        require(boundary.isNotEmpty())
        val raw = request.body.clone().readByteArray().toString(Charsets.ISO_8859_1)
        val headers = raw.substringBefore("\r\n\r\n").split("\r\n")
        require(headers.first() == "--$boundary")
        require(headers.single { it.startsWith("Content-Disposition:", ignoreCase = true) }.substringAfter(": ") ==
            "form-data; name=\"file\"; filename=\"${file.name}\"")
        val end = "\r\n--$boundary--\r\n"
        require(raw.endsWith(end))
        val bytes = raw.substringAfter("\r\n\r\n", "").removeSuffix(end).toByteArray(Charsets.ISO_8859_1)
        require(bytes.contentEquals(file.bytes))
        return BoardDocuments.Sample(file.id, file.name, file.type, bytes)
    }

    private fun respond(call: Call): MockResponse {
        val body = call.body
        when (call.path) {
            "dispatch" -> {
                check(cards["edition"]?.text("status") == "ready")
                return json(obj("ok" to true))
            }
            "boards" -> {
                check(boardName == null && call.verb == "POST" && selected == "default")
                boardName = checkNotNull(body).getString("name")
                selected = body.getString("slug")
                return json(obj("board" to body))
            }
            "boards/ink-room" -> {
                if (call.verb == "PATCH") {
                    boardName = checkNotNull(body).getString("name")
                    return json(obj("board" to obj("slug" to "ink-room", "name" to boardName)))
                }
                boardName = null
                selected = "default"
                return json(obj("result" to obj("slug" to "ink-room", "action" to "archived"), "current" to "default"))
            }
            "tasks" -> {
                val made = checkNotNull(body).copyObject()
                val stage = if (made.getBoolean("triage")) "triage" else "ready"
                made.remove("triage")
                made.put("id", "edition").put("status", stage).put("comment_count", 0).put("rev", 1)
                check(cards.put("edition", made) == null)
                return json(obj("task" to made))
            }
            "tasks/offcut" -> {
                check(cards.remove("offcut") != null)
                return json(obj("deleted" to true, "task_id" to "offcut"))
            }
            "tasks/plate/log" -> return json(obj("task_id" to "plate", "exists" to true,
                "content" to if (completed) "Crop marks aligned.\nPlate released." else "Checking crop marks."))
            "$proof/attachments" -> {
                val file = checkNotNull(call.file)
                check(files.put(file.id, file) == null)
                return json(obj("attachment" to file.metadata()))
            }
            "attachments/swatch", "attachments/guide" -> {
                val file = files.getValue(call.path.substringAfter('/'))
                if (call.verb == "GET") return MockResponse().setHeader("Content-Type", file.type)
                    .setBody(Buffer().write(file.bytes))
                files.remove(file.id)
                return json(obj("ok" to true))
            }
            "$proof/estimate", "tasks/plate/estimate" -> return json(when (next) {
                1 -> obj("ok" to true, "task_id" to "plate", "est_tokens" to 9900, "complexity" to "Wrong card")
                2 -> obj("ok" to true, "task_id" to "proof", "est_tokens" to 2400, "complexity" to "Medium")
                else -> obj("ok" to true, "task_id" to "plate", "est_tokens" to 600, "complexity" to "Small")
            })
        }
        val id = call.path.split('/')[1]
        val task = cards.getValue(id)
        when (call.path) {
            "$proof/comments" -> {
                if (next == 1) return json(obj("ok" to false, "reason" to "The comment was declined. Try again."))
                notes.put(checkNotNull(body).copyObject().put("id", 1))
                task.put("comment_count", notes.length())
            }
            "$proof/reclaim" -> {
                require(task.text("status") == "running" && notes.length() == 1)
                if (next == 3) return json(obj("ok" to false, "reason" to "Restart was declined."))
                task.put("status", "ready")
            }
            "$proof/reassign" -> task.put("assignee", checkNotNull(body).getString("profile"))
            proof, edition -> {
                if (scenario == BoardCase.BLOCKED && next == 2) return MockResponse().setResponseCode(409)
                val patch = checkNotNull(body)
                for (key in patch.keys()) task.put(key, patch.get(key))
            }
            else -> error("Unexpected card change")
        }
        task.put("rev", task.getInt("rev") + 1)
        return if (call.verb == "PATCH") json(obj("task" to task)) else json(obj("ok" to true, "task_id" to id))
    }
}
