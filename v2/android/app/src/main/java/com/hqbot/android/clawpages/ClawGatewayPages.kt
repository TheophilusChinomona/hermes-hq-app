package com.hqbot.android.clawpages

import org.json.JSONObject

/**
 * Both MCP and Labs use the same precedence as OpenClawConfigPatcher. The raw config
 * is ephemeral. Only the explicit status labels below may survive the read.
 */
internal suspend fun ClawReader.mcp(): ClawPage {
    val response = optional("config.get")
    val mcp = response?.effectiveConfig()?.obj("mcp")
    val appsEnabled = mcp?.obj("apps")?.bool("enabled")
    val servers = mcp?.obj("servers")
    val names = servers?.keys()?.asSequence()?.take(200)?.sorted()?.toList().orEmpty()
    val serverRows = names.mapNotNull { key ->
        val raw = servers?.obj(key) ?: return@mapNotNull null
        val name = display(key) ?: return@mapNotNull null
        val transport = when (raw.id("transport")) {
            "streamable-http" -> "Streaming HTTP"
            "sse" -> "Server-sent events"
            "stdio" -> "Standard input and output"
            "http" -> "HTTP"
            null -> if (raw.has("url")) "Server-sent events" else "Standard input and output"
            else -> "Other"
        }
        val state = (raw.bool("enabled") ?: true).words("Enabled", "Disabled")
        val details = page(rows("Server", row("Status", state), row("Transport", transport),
            row("Parallel tool calls", raw.bool("supportsParallelToolCalls").words("Supported", "Unavailable")),
            row("Tool filter", if (raw.has("toolFilter") && !raw.isNull("toolFilter")) "Configured" else null),
            row("TLS verification", raw.bool("sslVerify").words())))
        ClawRow(name, transport, badge = state, next = details.link(name), tag = state)
    }
    val discover = can("mcp.app.discover") && (appsEnabled == true || response == null)
    val apps = if (discover) ClawNext("MCP Apps", ClawLink("MCP Apps") { mcpApps() }) else null
    return ClawPage(
        blocks = listOfNotNull(
            if (response != null) stats(
                stat("Servers", serverRows.size), stat("Enabled", serverRows.count { it.badge == "Enabled" }),
                stat("Disabled", serverRows.count { it.badge == "Disabled" }),
            ) else null,
            group("Configured servers", serverRows)
                ?: if (response != null) ClawNote("No MCP servers are configured.") else null,
            rows("App launcher", row("MCP Apps", appsEnabled.words())), apps,
        ),
        search = if (serverRows.isEmpty()) null else "Search servers", filterName = "Status",
        empty = "No server information is available.",
    )
}

private suspend fun ClawReader.mcpApps(): ClawPage {
    val roster = optional("agents.list")
    val mainKey = roster?.id("mainKey") ?: "main"
    val key = if (mainKey.startsWith("agent:")) {
        if (!mainKey.startsWith("agent:$profile:")) throw AccessUnavailable()
        mainKey
    } else "agent:$profile:$mainKey"
    val data = read("mcp.app.discover", JSONObject().put("sessionKey", key))
    validPage(data.id("sessionKey")?.let { it == key } != false)
    validPage(data.array("servers") != null || data.array("apps") != null)
    val grouped = data.objects("servers").mapNotNull { server ->
        val name = server.text("serverName") ?: return@mapNotNull null
        val entries = server.objects("entrypoints", 100).mapNotNull entry@{ item ->
            val title = item.text("title") ?: return@entry null
            val entry = item.obj("entrypoint")
            ClawRow(title, entry?.text("type")?.human() ?: "Global")
        }
        group(name, entries)
    }
    val flat = data.objects("apps").groupBy { it.text("serverName") ?: "Apps" }.mapNotNull { (server, list) ->
        group(server, list.mapNotNull entry@{ app ->
            val title = app.text("title", "name") ?: return@entry null
            ClawRow(title, app.text("description"), badge = app.bool("enabled").words("Enabled", "Disabled"))
        })
    }
    return ClawPage(grouped.ifEmpty { flat }, search = "Search apps", empty = "No apps are available for this Bot.")
}

internal data class LabFeature(
    val title: String, val description: String, val enabled: Boolean,
    val overridden: Boolean, val detail: String? = null,
)

internal fun labFeatures(config: JSONObject): List<LabFeature> {
    val tools = config.obj("tools")
    val code = tools?.opt("codeMode")
    val codeObject = code as? JSONObject
    val codeSwitch = when (code) {
        null, true, "auto" -> true
        is JSONObject -> code.bool("enabled") == true || code.opt("enabled") == "auto"
        else -> false
    }
    val search = tools?.opt("toolSearch")
    val searchSwitch = when (search) {
        null, true -> true
        is JSONObject -> when (val value = search.opt("enabled")) {
            is Boolean -> value
            is String -> false
            else -> search.keys().asSequence().any { it != "enabled" }
        }
        else -> false
    }
    val decision = config.obj("agents")?.obj("defaults")?.obj("experimental")
    val plugin = config.obj("gateway")?.obj("controlUi")?.obj("experimental")
    val host = config.obj("desktop")?.opt("host")
    val hostObject = host as? JSONObject
    val worker = config.obj("cloudWorkers")
    val executor = if (codeObject?.id("executor") == "quickjs") "QuickJS" else "Node.js"
    return listOf(
        LabFeature("Decision Assistance", "Bots can ask structured follow-up questions.",
            decision?.bool("decisionAssistance") == true, decision?.has("decisionAssistance") == true),
        LabFeature("Code Mode", "Supported models can combine several tool calls in a script.",
            codeSwitch, if (codeObject == null) code != null else codeObject.has("enabled"),
            if (codeSwitch) "Executor · $executor" else null),
        LabFeature("Tool Search", "Bots can find tools as they need them.",
            searchSwitch, search != null),
        LabFeature("Custom Plugin UI", "Plugins can provide custom views and dashboard widgets.",
            plugin?.bool("customPlugins") == true, plugin?.has("customPlugins") == true),
        LabFeature("Host Desktop Control", "OpenClaw can access the gateway host’s desktop.",
            host == true || hostObject?.bool("enabled") == true,
            if (hostObject == null) host != null else hostObject.has("enabled")),
        LabFeature("Cloud Worker Desktop", "Managed workers can have interactive desktops.",
            worker?.bool("desktop") == true, worker?.has("desktop") == true),
    )
}

internal suspend fun ClawReader.labs(): ClawPage {
    val configured = read("config.get").effectiveConfig()
    val rows = labFeatures(configured).map { lab ->
        ClawRow(lab.title, lab.description, listText(if (lab.overridden) "Configured" else "Default", lab.detail),
            badge = lab.enabled.words())
    }
    return page(ClawGroup("Experimental features", rows, "These gateway features can change between releases."))
}

internal fun ClawReader.about(): ClawPage = tabs(
    if (can("status") || can("system.info")) ClawLink("About") {
        val status = optional("status")
        val host = optional("system.info")
        page(rows("OpenClaw",
            row("Runtime version", status?.text("runtimeVersion")),
            row("Operating system", host?.text("osLabel", "platform")), row("Architecture", host?.text("arch")),
            row("Node.js", host?.text("nodeVersion")), row("Uptime", duration(host?.long("uptimeMs")))),
            empty = "No gateway version was reported.")
    } else null,
    if (can("update.status") || can("update.runs.list")) ClawLink("Updates") { updates() } else null,
)

private suspend fun ClawReader.updates(): ClawPage {
    val state = optional("update.status")
    val available = state?.obj("updateAvailable")
    val schedule = state?.obj("schedule")
    val campaign = schedule?.obj("campaign")
    val result = optional("update.runs.list", JSONObject().put("limit", 15))
    val runs = result?.objects("runs", 15).orEmpty().ifEmpty { listOfNotNull(state?.obj("lastRun")) }
    val entries = runs.mapNotNull { run ->
        val id = run.id("runId", "id") ?: return@mapNotNull null
        val target = run.obj("target")?.text("version") ?: run.text("targetVersion") ?: "Gateway update"
        val stateLabel = run.text("status", "phase")?.human()
        val detail = if (can("update.runs.get")) ClawLink(target) {
            val fetched = read("update.runs.get", JSONObject().put("runId", id))
            val item = fetched.obj("run") ?: throw IncompletePage()
            validPage(item.id("runId", "id") == id)
            updateRun(item)
        } else updateRun(run).link(target)
        ClawRow(target, run.whenAt("startedAtMs", "createdAtMs"), badge = stateLabel, next = detail)
    }
    val message = when {
        available != null -> "Update available"
        state?.has("updateAvailable") == true && (state.isNull("updateAvailable") || state.bool("updateAvailable") == false) ->
            "No update available"
        else -> null
    }
    return page(
        rows("Gateway updates", row("Status", message), row("Current", available?.text("currentVersion")),
            row("Latest", available?.text("latestVersion")),
            row("Channel", state?.text("effectiveChannel") ?: schedule?.text("channel")),
            row("Automatic updates", schedule?.bool("autoEnabled").words()),
            row("Installation", schedule?.obj("install")?.text("kind")?.human()),
            row("Scheduled update", campaign?.text("state")?.human()), row("Apply at", campaign?.whenAt("applyAtMs"))),
        group("Update history", entries) ?: if (result?.array("runs") != null) ClawNote("No update runs yet.") else null,
        empty = "No update information is available.",
    )
}

private fun updateRun(run: JSONObject): ClawPage {
    val checks = run.obj("verification")
    val steps = run.objects("steps", 80).mapNotNull { step ->
        val title = step.text("step")?.human() ?: return@mapNotNull null
        ClawRow(title, step.whenAt("startedAtMs"), badge = step.text("status")?.human())
    }
    return page(
        rows("Update", row("Status", run.text("status", "phase")?.human()),
            row("Previous", run.obj("before")?.text("version")), row("Target", run.obj("target")?.text("version")),
            row("Started", run.whenAt("startedAtMs", "createdAtMs")), row("Finished", run.whenAt("finishedAtMs", "updatedAtMs"))),
        group("Steps", steps),
        rows("Verification", row("Running version", checks?.text("runningVersion")),
            row("Gateway", checks?.bool("serviceRunning").words("Running", "Stopped")),
            row("Channels", checks?.bool("channelsReady").words("Ready", "Unavailable")),
            row("Plugin errors", checks?.array("pluginErrors")?.length())),
        empty = "No further details were returned for this update.",
    )
}
