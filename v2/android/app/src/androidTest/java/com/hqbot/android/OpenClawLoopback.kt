package com.hqbot.android

import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/** A private, TLS-only protocol fixture. No gateway address, install ID or key is shared between tests. */
internal class OpenClawLoopback {
    val calls = CopyOnWriteArrayList<String>()
    val identities = CopyOnWriteArrayList<String>()
    val enrollments = AtomicInteger()
    val searches = CopyOnWriteArrayList<String>()
    val sent = CopyOnWriteArrayList<String>()
    val errors = CopyOnWriteArrayList<String>()
    val live = LiveLoopback(errors)
    private val channels = com.hqbot.android.clawchannels.ChannelSample()
    val checkedChannels = CopyOnWriteArrayList<String>()
    @Volatile var wake = "Hello studio"
    @Volatile var themeId = "tide"
    @Volatile var themeMode = "dark"
    @Volatile private var changesSocket: WebSocket? = null
    private fun activeTheme() = obj("id" to themeId, "mode" to themeMode, "scope" to "profile")
    fun changeTheme(id: String, mode: String) {
        themeId = id
        themeMode = mode
        check(changesSocket?.send(obj("type" to "event", "event" to "users.prefs.changed", "payload" to obj()).toString()) == true)
    }
    private val studioBoard = JSONObject("""{
        "boards":[{"id":"team","name":"Studio","kind":"cards"}],
        "statuses":["todo","ready","review","done"],
        "cards":[{"id":"review","boardId":"team","title":"Review light samples","agentId":"juniper",
        "status":"review","priority":"normal","updatedAt":31,"sessionKey":"agent:juniper:main","events":[
        {"kind":"created"},{"kind":"moved","toStatus":"review"}],
        "metadata":{"comments":[{"author":"Ivy","body":"Try the matte sample."}],
        "attempts":[{"status":"done"}],"workerLogs":[{"message":"Private worker output"}]}}]}""")
    val changes = AtomicInteger()
    val imports = AtomicInteger()
    val unpaired = AtomicInteger()
    val answers = CopyOnWriteArrayList<String>()
    @Volatile var answeredElsewhere = false
    private fun question() = JSONObject("""{
        "id":"studio-finish","agentId":"juniper","sessionKey":"agent:juniper:main",
        "revision":1,"status":"pending","questions":[
        {"questionId":"finish","question":"Which sample finish?","header":"Studio samples",
        "options":[{"label":"Matt brass","value":"matte"},{"label":"Bronze","value":"bronze"}]}]
    }""").put("status", if (answeredElsewhere || answers.isNotEmpty()) "resolved" else "pending")
    val targetDevice = "b202".repeat(16)
    private val own = "c0de".repeat(16)
    private val mini = "d404".repeat(16)
    val caretakerMessages = CopyOnWriteArrayList<String>()
    val caretakerSessions = CopyOnWriteArrayList<String>()
    val installed = AtomicInteger()
    val fileChanges = AtomicInteger()
    @Volatile var identityFile = "Speak in short sentences."
    private val catalog = com.hqbot.android.clawcatalog.CatalogSamples()
    @Volatile var admin = true
    @Volatile var revoked = false
    @Volatile var limit = 7
    @Volatile var mcpEnabled = true
    val scheduler = LoopbackJobs()
    private val main = "agent:juniper:main"
    private val methods = listOf("agents.list", "sessions.list", "chat.history", "chat.send", "models.list",
        "config.get", "config.patch", "webSearch.status", "webSearch.test", "themes.list", "themes.set",
        "question.list", "question.get", "question.resolve",
        "openclaw.chat", "openclaw.chat.history",
        "plugins.list", "plugins.inspect", "skills.status", "skills.search", "skills.detail", "skills.install",
        "system.info", "portal.list", "channels.status", "voicewake.get", "voicewake.set",
        "workboard.cards.create", "workboard.cards.update", "workboard.cards.move", "workboard.cards.archive",
        "workboard.cards.list", "transcripts.list", "transcripts.get", "board.get",
        "device.pair.list", "node.list", "node.pair.list", "device.pair.remove", "node.describe",
        "agents.files.list", "agents.files.get", "agents.files.set", "agents.workspace.list",
        "migrations.memory.plan", "migrations.memory.apply", "agents.workspace.get") + live.methods + scheduler.methods
    private val revision get() = "studio-" + changes.get()

    fun upgrade() = MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
        private val nonce = id()
        private var connected = false
        override fun onOpen(webSocket: WebSocket, response: Response) {
            event(webSocket, "connect.challenge", obj("nonce" to nonce, "ts" to System.currentTimeMillis()))
        }
        private fun event(socket: WebSocket, type: String, payload: JSONObject) {
            socket.send(obj("type" to "event", "event" to type, "payload" to payload).toString())
        }
        override fun onMessage(webSocket: WebSocket, text: String) {
            val request = JSONObject(text)
            val method = request.text("method")
            val params = request.child("params")
            calls.add(method)
            fun respond(payload: JSONObject, ok: Boolean = true) {
                val response = obj("type" to "res", "id" to request.text("id"), "ok" to ok)
                webSocket.send(response.put(if (ok) "payload" else "error", payload).toString())
            }
            if (method == "connect") {
                val device = params.child("device")
                val auth = params.child("auth")
                identities.add(device.text("id"))
                if (device.text("nonce") != nonce || device.text("signature").isEmpty() || device.text("id").isEmpty())
                    errors.add("Missing proof")
                if (auth.opt("token") == "fictional-studio") {
                    enrollments.incrementAndGet()
                    revoked = false
                } else if (auth.opt("deviceToken") != "fictional-grant" || revoked) {
                    respond(obj("code" to "UNAUTHORIZED"), false)
                    return
                }
                connected = true
                val grants = if (admin) listOf("operator.admin") else listOf("operator.read", "operator.write")
                respond(obj("type" to "hello-ok", "protocol" to 4, "auth" to obj("role" to "operator",
                    "deviceToken" to "fictional-grant", "scopes" to JSONArray(grants)),
                    "features" to obj("methods" to JSONArray(methods), "events" to JSONArray().put("chat")),
                    "policy" to obj("tickIntervalMs" to 60_000)))
                return
            }
            if (!connected || method !in methods) {
                errors.add("Unexpected " + method)
                respond(obj("code" to "FORBIDDEN"), false)
                return
            }
            when (method) {
                "themes.list" -> {
                    changesSocket = webSocket
                    if (params.length() != 0) errors.add("Unexpected theme request fields")
                    respond(obj("current" to activeTheme(), "themes" to JSONArray(listOf("claw", "tide", "rose", "dash")
                        .map { obj("id" to it, "source" to "builtin") })))
                }
                "themes.set" -> {
                    if (params.length() != 2 || params.text("id") !in setOf("claw", "tide", "rose", "dash") ||
                        params.text("mode") !in setOf("light", "dark", "system")) errors.add("Unexpected theme selection")
                    themeId = params.text("id")
                    themeMode = params.text("mode")
                    respond(obj("current" to activeTheme()))
                }
                in scheduler.methods -> respond(scheduler.handle(method, params))
                in live.methods -> {
                    respond(live.answer(method, params))
                    if (method == "terminal.attach") event(webSocket, "terminal.data", live.sample())
                }
                "agents.list" -> respond(obj("defaultId" to "juniper", "mainKey" to main, "agents" to JSONArray()
                    .put(obj("id" to "juniper", "name" to "Juniper", "identity" to obj("name" to "Juniper")))))
                "sessions.list" -> respond(obj("sessions" to JSONArray()
                    .put(obj("key" to main, "agentId" to "juniper", "sessionId" to "room-one",
                        "hasBoard" to true, "derivedTitle" to "Studio dashboard"))))
                "models.list" -> respond(obj("models" to JSONArray().put(
                    obj("id" to "studio/draft", "name" to "Draft", "provider" to "studio"))))
                "chat.history" -> {
                    if (params.text("sessionKey") != main) errors.add("Wrong history")
                    val messages = JSONArray().put(obj("role" to "user", "content" to "Review the studio brief", "id" to "saved"))
                    for ((i, message) in sent.withIndex()) {
                        messages.put(obj("role" to "user", "content" to message, "id" to "question-" + i))
                        messages.put(obj("role" to "assistant", "content" to "Ready for the gallery", "id" to "item-" + i))
                    }
                    respond(obj("sessionKey" to main, "sessionId" to "room-one", "messages" to messages,
                        "sessionInfo" to obj("agentId" to "juniper", "modelProvider" to "studio", "model" to "draft",
                            "lifecycleRevision" to "version-one")))
                }
                "chat.send" -> {
                    if (params.text("agentId") != "juniper" || params.text("sessionKey") != main ||
                        params.text("sessionId") != "room-one" || params.opt("deliver") != false ||
                        params.text("idempotencyKey").isBlank()) errors.add("Wrong submission")
                    sent.add(params.text("message"))
                    val turn = "studio-turn-" + sent.size
                    respond(obj("status" to "started", "runId" to turn))
                    fun frame(type: String, n: Int) = obj("sessionKey" to main, "runId" to turn, "state" to type, "seq" to n)
                    event(webSocket, "chat", frame("delta", 1).put("deltaText", "Ready for "))
                    event(webSocket, "chat", frame("delta", 2).put("deltaText", "the gallery"))
                    event(webSocket, "chat", frame("final", 3))
                }
                "openclaw.chat" -> {
                    val session = params.text("sessionId")
                    if (!session.startsWith("hq-custodian-")) errors.add("Wrong caretaker session")
                    caretakerSessions += session
                    if (params.has("message")) caretakerMessages += params.text("message")
                    val payload = if (caretakerMessages.isEmpty()) JSONObject("""{
                        "question":{"id":"gallery","header":"Studio","question":"Which guide should we read?",
                            "allowFreeText":false,"options":[{"label":"Lighting guide","reply":"lighting"},{"label":"Paint guide"}]}
                    }""") else obj("reply" to "The guide is ready.")
                    respond(payload.put("sessionTitle", "Gallery help").put("sessionId", session))
                }
                "openclaw.chat.history" -> respond(obj("turns" to JSONArray()
                    .put(obj("role" to "assistant", "text" to "Try the lighting guide."))
                    .put(obj("role" to "user", "text" to "Covered private example", "masked" to true))))
                "skills.status" -> {
                    if (params.text("agentId") != "juniper") errors.add("Wrong skill agent")
                    val inventory = catalog.read(method, params).put("agentId", "juniper")
                    if (installed.get() == 1) inventory.getJSONArray("skills").put(JSONObject("""{
                        "name":"Sound map","skillKey":"sound-map","source":"openclaw-workspace",
                        "version":"1.3.0","eligible":true,"disabled":false,
                        "clawhub":{"slug":"sound-map","installRef":"@juno/sound-map",
                            "installedVersion":"1.3.0","ownerHandle":"juno","status":"linked"}
                    }"""))
                    respond(inventory)
                }
                "skills.install" -> {
                    if (params.text("agentId") != "juniper" || params.text("source") != "clawhub" ||
                        params.text("slug") != "@juno/sound-map" || params.text("version") != "1.3.0" ||
                        installed.incrementAndGet() != 1) errors.add("Invalid skill installation")
                    respond(obj("ok" to true))
                }
                "plugins.list", "plugins.inspect", "skills.search", "skills.detail" -> respond(catalog.read(method, params))
                "question.list" -> respond(obj("questions" to JSONArray().put(question())))
                "question.get" -> {
                    if (params.text("id") != "studio-finish") errors.add("Wrong question")
                    respond(obj("question" to question()))
                }
                "question.resolve" -> {
                    if (params.text("id") != "studio-finish" || question().text("status") != "pending") {
                        errors.add("Unexpected answer")
                    }
                    answers.add(params.optJSONObject("answers")?.optJSONObject("answers")
                        ?.optJSONArray("finish")?.optString(0).orEmpty())
                    respond(obj("id" to "studio-finish", "resolved" to true))
                }
                "system.info" -> respond(obj("machineName" to "Studio station", "cpuCount" to 8,
                    "memoryTotalBytes" to 8000000000L, "memoryFreeBytes" to 2000000000L, "osLabel" to "Studio OS"))
                "portal.list" -> respond(obj("portals" to JSONArray()
                    .put(obj("id" to "board", "title" to "Gallery portal", "agentId" to "juniper",
                        "port" to 4000, "state" to "running", "description" to "Local sample dashboard",
                        "url" to "https://studio.example/fixture?code=fictional-private"))
                    .put(obj("title" to "Another agent portal", "agentId" to "fern", "port" to 4040))))
                "channels.status" -> {
                    if (params.opt("probe") == true) {
                        if (params.optInt("timeoutMs") != 30_000 || params.length() != 3) errors.add("Unscoped channel check")
                        checkedChannels.add(params.text("channel"))
                    } else if (params.opt("probe") != false || params.length() != 1) errors.add("Unexpected status check")
                    val status = channels.status()
                    checkedChannels.forEach { channel ->
                        status.getJSONObject("channels").optJSONObject(channel)?.put("probe", obj("ok" to true))
                            ?.put("lastProbeAt", System.currentTimeMillis())
                    }
                    respond(status)
                }
                "voicewake.get" -> respond(obj("triggers" to JSONArray().put(wake)))
                "voicewake.set" -> {
                    if (params.length() != 1 || params.optJSONArray("triggers")?.length() != 1) errors.add("Unexpected wake change")
                    wake = params.optJSONArray("triggers")?.optString(0).orEmpty()
                    respond(obj("ok" to true, "triggers" to JSONArray().put(wake)))
                }
                "workboard.cards.list" -> respond(studioBoard)
                "workboard.cards.create" -> {
                    if (params.text("boardId") != "team" || params.has("execute")) errors.add("Unexpected card creation")
                    studioBoard.getJSONArray("cards").put(params.put("id", "added").put("updatedAt", 32))
                    respond(obj("id" to "added", "ok" to true))
                }
                "workboard.cards.update", "workboard.cards.move", "workboard.cards.archive" -> {
                    val card = studioBoard.getJSONArray("cards").getJSONObject(0)
                    if (params.text("id") != "review" || params.optLong("expectedUpdatedAt") != card.getLong("updatedAt")) {
                        errors.add("Unexpected card change")
                        respond(obj("ok" to false, "code" to "workboard_conflict"))
                        return
                    }
                    when (method) {
                        "workboard.cards.update" -> {
                            val patch = params.child("patch")
                            for (field in listOf("title", "notes", "agentId", "priority", "labels"))
                                card.put(field, patch.opt(field))
                        }
                        "workboard.cards.move" -> card.put("status", params.text("status"))
                        else -> if (params.opt("archived") == true) card.child("metadata").put("archivedAt", 100)
                            else card.child("metadata").remove("archivedAt")
                    }
                    card.put("updatedAt", card.getLong("updatedAt") + 1)
                    respond(obj("id" to "review", "ok" to true))
                }
                "board.get" -> {
                    if (params.text("sessionKey") != main || params.text("agentId") != "juniper") errors.add("Wrong dashboard")
                    respond(JSONObject("""{"sessionKey":"agent:juniper:main","agentId":"juniper",
                        "widgets":[{"name":"checklist","pluginKind":"session:report",
                        "props":{"blocks":[{"type":"text","text":"All samples are ready for review."}]}}]}"""))
                }
                "transcripts.list" -> {
                    if (params.text("agentId") != "juniper") errors.add("Wrong meeting list")
                    respond(JSONObject("""{"sessions":[{"selector":"demo","title":"Lighting meeting","hasSummary":true}]}"""))
                }
                "transcripts.get" -> {
                    if (params.text("selector") != "demo") errors.add("Wrong transcript")
                    respond(JSONObject("""{"agentId":"juniper","selector":"demo","summary":{"markdown":"Meet near the gallery."},
                        "utterances":[{"sequence":1,"speakerLabel":"Ivy","text":"The lighting is ready."}]}"""))
                }
                "device.pair.list" -> {
                    fun deviceRow(id: String, name: String) = obj("deviceId" to id, "displayName" to name,
                        "platform" to "android", "connected" to true, "approvedAtMs" to 1_780_000_000_000L,
                        "clientId" to "hermes-hq", "clientMode" to "ui", "role" to "operator",
                        "scopes" to JSONArray().put("operator.read"))
                    val paired = JSONArray().put(deviceRow(identities.lastOrNull() ?: own, "Current phone"))
                    if (unpaired.get() == 0) paired.put(deviceRow(targetDevice, "Gallery tablet"))
                    respond(obj("paired" to paired, "pending" to JSONArray()))
                }
                "device.pair.remove" -> {
                    if (params.length() != 1 || params.text("deviceId") != targetDevice || !admin ||
                        unpaired.incrementAndGet() != 1) errors.add("Wrong device removal")
                    respond(obj("deviceId" to targetDevice, "removed" to true))
                }
                "node.pair.list" -> respond(obj("paired" to JSONArray(), "pending" to JSONArray()))
                "node.list", "node.describe" -> {
                    val node = obj("nodeId" to mini, "displayName" to "Studio desktop", "platform" to "linux",
                        "paired" to true, "connected" to true, "coreVersion" to "2.0.3", "approvedAtMs" to 1_780_000_000_000L)
                    if (method == "node.list") respond(obj("nodes" to JSONArray().put(node)))
                    else {
                        if (params.text("nodeId") != mini) errors.add("Wrong diagnostics")
                        respond(node.put("modelIdentifier", "Studio model 4").put("deviceFamily", "Desktop")
                            .put("environment", "private diagnostic data"))
                    }
                }
                "migrations.memory.plan" -> {
                    if (params.text("agentId") != "juniper" || !admin) errors.add("Wrong memory plan")
                    respond(JSONObject("""{"agentId":"juniper","workspace":"/studio/juniper","providers":[
                        {"providerId":"paint","label":"Paint","found":true,"source":"/export/paint",
                        "target":"/studio/juniper/memory","planFingerprint":"only-brush","items":[
                        {"id":"a","status":"planned","target":"/studio/juniper/memory/brush.md",
                        "details":{"collectionId":"art","collectionLabel":"Art","relativePath":"brush.md"}},
                        {"id":"b","status":"conflict","target":"memory/ink.md","details":{"relativePath":"ink.md"}}]}]}"""))
                }
                "migrations.memory.apply" -> {
                    if (!admin || params.text("agentId") != "juniper" || params.text("providerId") != "paint" ||
                        params.optBoolean("overwrite") || params.text("planFingerprint") != "only-brush" ||
                        params.namesOf("itemIds") != listOf("a") || params.text("idempotencyKey").isBlank() ||
                        imports.incrementAndGet() != 1) errors.add("Wrong memory selection")
                    respond(obj("agentId" to "juniper", "providerId" to "paint", "summary" to obj("migrated" to 1),
                        "items" to JSONArray()))
                }
                "agents.files.list" -> {
                    if (params.text("agentId") != "juniper") errors.add("Wrong file list agent")
                    respond(obj("agentId" to "juniper", "files" to JSONArray().put(obj("name" to "SOUL.md"))))
                }
                "agents.files.get" -> {
                    if (params.text("agentId") != "juniper" || params.text("name") != "SOUL.md") errors.add("Wrong file")
                    respond(obj("agentId" to "juniper", "file" to obj("name" to "SOUL.md",
                        "hash" to digest(identityFile), "content" to identityFile)))
                }
                "agents.files.set" -> {
                    if (params.text("agentId") != "juniper" || params.text("name") != "SOUL.md" ||
                        params.text("expectedHash") != digest(identityFile) || params.has("expectedMissing")) errors.add("Stale file change")
                    fileChanges.incrementAndGet()
                    identityFile = params.getString("content")
                    respond(obj("ok" to true))
                }
                "agents.workspace.list" -> {
                    if (params.text("agentId") != "juniper") errors.add("Wrong workspace agent")
                    val folder = params.text("path")
                    val entry = if (folder.isEmpty()) obj("name" to "notes", "path" to "notes", "kind" to "directory")
                        else obj("name" to "lamp.md", "path" to "notes/lamp.md", "kind" to "file")
                    respond(obj("agentId" to "juniper", "path" to folder, "entries" to JSONArray().put(entry)))
                }
                "agents.workspace.get" -> if (params.text("path") == "notes/lamp.md") {
                    if (params.text("agentId") != "juniper") errors.add("Wrong workspace file agent")
                    respond(obj("agentId" to "juniper", "file" to obj("path" to "notes/lamp.md", "content" to "Use the bronze lamp.")))
                } else {
                    if (params.text("agentId") != "juniper" || params.text("path") != "memory/brush.md" ||
                        imports.get() != 1) errors.add("Wrong memory verification")
                    respond(obj("agentId" to "juniper", "path" to "memory/brush.md", "content" to "A private sample note"))
                }
                "webSearch.status" -> {
                    if (params.text("agentId") != "juniper") errors.add("Wrong route")
                    respond(obj("agentId" to "juniper", "provider" to "atlas", "enabled" to true,
                        "testProvider" to obj("id" to "atlas"), "providers" to JSONArray()
                            .put(obj("id" to "atlas", "label" to "Atlas", "installed" to true, "available" to true))))
                }
                "webSearch.test" -> {
                    if (params.text("agentId") != "juniper" || params.text("providerId") != "atlas")
                        errors.add("Wrong provider")
                    searches.add(params.text("query"))
                    respond(obj("agentId" to "juniper", "provider" to "atlas", "ok" to true,
                        "results" to JSONArray().put(obj("title" to "Do not display test payload"))))
                }
                "config.get" -> {
                    val calendar = obj("url" to "https://calendar.example.test/workshop", "transport" to "sse", "enabled" to mcpEnabled)
                    val mcp = obj("apps" to obj("enabled" to true), "servers" to obj("calendar" to calendar))
                    val tools = obj("web" to obj("search" to obj("provider" to "atlas", "maxResults" to limit)))
                    respond(obj("hash" to revision, "sourceConfig" to obj("tools" to tools, "mcp" to mcp)))
                }
                "config.patch" -> {
                    val patch = runCatching { JSONObject(params.text("raw")) }.getOrNull()
                    if (patch != null && patch.has("mcp")) {
                        val mcp = patch.child("mcp")
                        val servers = mcp.child("servers")
                        val entry = servers.child("calendar")
                        if (!admin || !mcpEnabled || params.text("baseHash") != revision ||
                            patch.length() != 1 || mcp.length() != 1 || servers.length() != 1 ||
                            entry.length() != 1 || entry.opt("enabled") != false) {
                            errors.add("Unexpected MCP change")
                            respond(obj("code" to "FORBIDDEN"), false)
                        } else {
                            mcpEnabled = false
                            changes.incrementAndGet()
                            respond(obj("ok" to true, "hash" to revision))
                        }
                        return
                    }
                    val search = patch?.child("tools")?.child("web")?.child("search")
                    if (!admin || params.text("baseHash") != revision ||
                        search?.length() != 1 || search.opt("maxResults") != 5) {
                        errors.add("Unexpected fields")
                        respond(obj("code" to "FORBIDDEN"), false)
                        return
                    }
                    limit = 5
                    changes.incrementAndGet()
                    respond(obj("ok" to true))
                }
            }
        }
    })
}
