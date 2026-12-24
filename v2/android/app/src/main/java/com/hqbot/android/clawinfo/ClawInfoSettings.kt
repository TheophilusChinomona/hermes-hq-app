package com.hqbot.android.clawinfo

import org.json.JSONObject

/** Same precedence as OpenClawConfigPatcher. Never parse the raw JSON5 or fall through a hidden section. */
internal fun JSONObject.effectiveConfig(): JSONObject {
    for (key in listOf("sourceConfig", "resolved", "config")) {
        if (!isNull(key)) return record(key) ?: throw InfoFailure(InfoProblem.Withheld)
    }
    if (flag("exists") == false) return JSONObject()
    throw InfoFailure(InfoProblem.Shape)
}

private data class Setting(
    val path: String,
    val label: String,
    val format: (Any?) -> String?,
)

private data class Section(val key: String, val title: String, val category: String, val fields: List<Setting>)

private fun toggle(path: String, label: String) = Setting(path, label) { (it as? Boolean).words() }
private fun quantity(path: String, label: String, unit: String = "") = Setting(path, label) { value ->
    (value as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 && it <= 1_000_000_000 && it % 1.0 == 0.0 }
        ?.let { number(it.toLong()) + unit }
}
private fun choice(path: String, label: String, vararg options: String) = Setting(path, label) { value ->
    options.firstOrNull { it == value }?.replace('-', ' ')?.replaceFirstChar { it.uppercase() }
}
private fun sizeOf(path: String, label: String) = Setting(path, label) { value ->
    when (value) {
        is org.json.JSONArray -> value.length()
        is JSONObject -> value.takeUnless { it.isPrivateInfo() }?.length()
        else -> null
    }?.let { number(it.toLong()) }
}

private const val CORE = "Core"
private const val AGENTS = "Agent defaults"
private const val CHANNELS = "Communication"
private const val SECURITY = "Privacy & security"
private const val AUTOMATION = "Automation"
private const val SYSTEM = "Infrastructure"

// Never iterate arbitrary keys or present dynamic paths, values, descriptions, defaults,
// warnings, config hashes, file paths or examples supplied by a gateway or plugin.
private val sections = listOf(
    Section("update", "Updates", CORE, listOf(
        choice("channel", "Channel", "stable", "beta", "dev"), toggle("checkOnStart", "Check on start"),
        toggle("auto.enabled", "Automatic updates"),
    )),
    Section("logging", "Logging", CORE, listOf(
        choice("level", "Level", "silent", "fatal", "error", "warn", "info", "debug", "trace"),
        choice("consoleStyle", "Console style", "pretty", "compact", "json"),
        choice("redactSensitive", "Redaction", "off", "tools", "all"),
    )),
    Section("diagnostics", "Diagnostics", CORE, listOf(toggle("enabled", "Enabled"))),
    Section("agents", "Agents", AGENTS, listOf(
        sizeOf("list", "Configured agents"), quantity("defaults.maxConcurrent", "Concurrent tasks"),
        quantity("defaults.timeoutSeconds", "Timeout", " s"),
        quantity("defaults.contextTokens", "Context limit", " tokens"),
        choice("defaults.thinkingDefault", "Thinking", "off", "minimal", "low", "medium", "high", "xhigh", "adaptive"),
        choice("defaults.compaction.mode", "Compaction", "default", "safeguard"),
        toggle("defaults.memorySearch.enabled", "Memory search"),
    )),
    Section("models", "Models", AGENTS, listOf(
        choice("mode", "Catalog", "merge", "replace"), sizeOf("providers", "Providers"),
    )),
    Section("skills", "Skills", AGENTS, listOf(
        sizeOf("entries", "Configured skills"), toggle("load.watch", "Watch skill folders"),
    )),
    Section("tools", "Tools", AGENTS, listOf(
        choice("profile", "Tool set", "minimal", "coding", "messaging", "full"),
        toggle("web.search.enabled", "Web search"), toggle("web.fetch.enabled", "Web fetch"),
        toggle("fs.workspaceOnly", "Workspace files only"), toggle("display", "Show tools"),
    )),
    Section("memory", "Memory", AGENTS, listOf(
        choice("citations", "Citations", "auto", "on", "off"),
        choice("backend", "Backend", "builtin", "qmd"),
    )),
    Section("session", "Sessions", AGENTS, listOf(
        choice("scope", "Scope", "per-sender", "global"), choice("reset.mode", "Reset", "daily", "idle"),
        quantity("reset.idleMinutes", "Idle reset", " min"),
    )),
    Section("channels", "Channels", CHANNELS, listOf(
        choice("defaults.groupPolicy", "Group policy", "open", "disabled", "allowlist"),
        toggle("defaults.heartbeat.showOk", "Show successful heartbeats"),
    )),
    Section("messages", "Messages", CHANNELS, listOf(
        toggle("removeAckAfterReply", "Clear acknowledgment after reply"),
        choice("queue.mode", "Queue", "steer", "followup", "collect", "interrupt", "steer-backlog"),
        quantity("queue.cap", "Queue limit"),
    )),
    Section("talk", "Talk", CHANNELS, listOf(toggle("interruptOnSpeech", "Interrupt on speech"))),
    Section("tts", "Voice", CHANNELS, listOf(
        toggle("enabled", "Enabled"), choice("auto", "Automatic speech", "off", "always", "inbound", "tagged"),
    )),
    Section("transcripts", "Transcripts", CHANNELS, listOf(toggle("enabled", "Enabled"))),
    Section("security", "Security", SECURITY, listOf(toggle("enabled", "Enabled"))),
    Section("approvals", "Approvals", SECURITY, listOf(toggle("exec.enabled", "Command approvals"))),
    Section("commands", "Commands", AUTOMATION, listOf(
        toggle("text", "Text commands"), toggle("native", "Native commands"), toggle("restart", "Restart command"),
    )),
    Section("hooks", "Hooks", AUTOMATION, listOf(toggle("enabled", "Enabled"), sizeOf("mappings", "Mappings"))),
    Section("cron", "Automations", AUTOMATION, listOf(
        toggle("enabled", "Enabled"), quantity("maxConcurrentRuns", "Concurrent runs"),
    )),
    Section("plugins", "Plugins", AUTOMATION, listOf(toggle("enabled", "Enabled"), sizeOf("entries", "Entries"))),
    Section("gateway", "Gateway", SYSTEM, listOf(
        choice("mode", "Mode", "local", "remote"), toggle("controlUi.enabled", "Control interface"),
        toggle("tls.enabled", "TLS"), choice("reload.mode", "Reload", "off", "restart", "hot", "hybrid"),
    )),
    Section("browser", "Browser", SYSTEM, listOf(
        toggle("enabled", "Enabled"), toggle("headless", "Headless"), toggle("evaluateEnabled", "Evaluation"),
    )),
    Section("discovery", "Discovery", SYSTEM, listOf(choice("mdns.mode", "Discovery", "off", "minimal", "full"))),
    Section("acp", "ACP", SYSTEM, listOf(toggle("enabled", "Enabled"), quantity("maxConcurrentSessions", "Sessions"))),
    Section("mcp", "MCP", SYSTEM, listOf(toggle("apps.enabled", "Apps"), sizeOf("servers", "Configured servers"))),
    Section("ui", "Interface", "Appearance", listOf(choice("theme", "Appearance", "light", "dark", "system"))),
)

private class ConfigSummary(
    val stats: List<InfoStat>,
    val notes: List<String>,
    val entries: Map<String, List<InfoRow>>,
)

private fun JSONObject.isHiddenHint(): Boolean = isPrivateInfo() || flag("secret") == true ||
    flag("writeOnly") == true || rawText("format") in setOf("password", "secret")

private fun JSONObject.sectionRows(section: Section): List<InfoRow> =
    section.fields.mapNotNull { field ->
        var node = this
        val names = field.path.split('.')
        for (name in names.dropLast(1)) node = node.record(name) ?: return@mapNotNull null
        val value = node.opt(names.last())
        field.format(value)?.let { InfoRow(field.label, value = it) }
    }

private fun projectConfiguration(response: JSONObject): ConfigSummary {
    val revision = response.rawText("configRevisionHash")?.takeIf { it.isNotBlank() }
    val applied = response.rawText("appliedConfigHash")?.takeIf { it.isNotBlank() }
    val stats = listOfNotNull(
        stat("File", response.flag("exists").words("Present", "Missing")),
        stat("Validation", response.flag("valid").words("Valid", "Needs attention")),
        stat("Application", if (revision == null || applied == null) null
            else if (revision == applied) "Current" else "Pending"),
        stat("Issues", response.array("issues")?.length()?.toLong()),
        stat("Warnings", response.array("warnings")?.length()?.toLong()),
        stat("Legacy issues", response.array("legacyIssues")?.length()?.toLong()),
    )
    val notes = listOfNotNull(
        if (!response.isNull("writeError")) "The gateway reported a problem saving its configuration." else null,
        if (response.flag("valid") == false) "The gateway reported an invalid configuration." else null,
    )
    val config = if (listOf("sourceConfig", "resolved", "config").any { !response.isNull(it) })
        response.effectiveConfig() else null
    requireInfo(config != null || stats.isNotEmpty() || notes.isNotEmpty())
    val entries = sections.mapNotNull { section ->
        val sectionValue = config?.record(section.key) ?: return@mapNotNull null
        section.key to sectionValue.sectionRows(section)
    }.toMap()
    return ConfigSummary(stats, notes, entries)
}

private class SchemaSummary(val fields: Map<String, Set<String>>, val hidden: Set<String>)

private fun projectSchema(response: JSONObject): SchemaSummary {
    val schema = if (response.has("schema")) response.record("schema") else response
    val properties = schema?.record("properties") ?: throw InfoFailure(InfoProblem.Shape)
    val hints = response.record("uiHints")
    fun privateHint(path: String): Boolean = hints?.optJSONObject(path)?.isHiddenHint() == true
    val hidden = mutableSetOf<String>()
    val available = mutableMapOf<String, Set<String>>()
    for (section in sections) {
        val root = properties.optJSONObject(section.key)
        if (privateHint(section.key) || root?.isHiddenHint() == true) {
            hidden += section.key
            continue
        }
        val labels = mutableSetOf<String>()
        for (field in section.fields) {
            var path = section.key
            var node = root
            for (part in field.path.split('.')) {
                path += ".$part"
                node = node?.optJSONObject("properties")?.optJSONObject(part)
                if (privateHint(path) || node?.isHiddenHint() == true) {
                    hidden += section.key + "." + field.label
                    node = null
                    break
                }
            }
            if (node != null) labels += field.label
        }
        if (root != null) available[section.key] = labels
    }
    return SchemaSummary(available, hidden)
}

internal suspend fun InfoReader.configuration(): InfoPage {
    val config = optional(InfoRead.Config, project = ::projectConfiguration)
    val schema = optional(InfoRead.Schema, project = ::projectSchema)
    val entries = sections.mapNotNull { section ->
        if (schema?.hidden?.contains(section.key) == true) return@mapNotNull null
        val current = config?.entries?.get(section.key)
        val available = schema?.fields?.get(section.key)
        if (current == null && available == null) return@mapNotNull null
        val shown = current.orEmpty().filterNot { row ->
            schema?.hidden?.contains(section.key + "." + row.title) == true
        }
        val declared = available.orEmpty().filterNot { label -> shown.any { it.title == label } }
        val detail = listOfNotNull(
            shown.takeIf { it.isNotEmpty() }?.let { InfoGroup("Reported settings", it) },
            declared.takeIf { it.isNotEmpty() }?.let { list ->
                InfoGroup("Available settings", list.map { InfoRow(it, value = "Value not shown") })
            },
        )
        val summary = when {
            shown.isNotEmpty() -> countLabel(shown.size.toLong(), "setting")
            current != null -> "Configured"
            config == null -> "Schema only"
            else -> "No reported overrides"
        }
        InfoRow(section.title, value = summary, category = section.category,
            target = if (detail.isEmpty()) null else InfoRequest.Local(InfoPage(groups = detail)))
    }
    val groups = entries.groupBy { it.category.orEmpty() }.map { (title, rows) -> InfoGroup(title, rows) }
    return InfoPage(
        groups = groups, stats = config?.stats.orEmpty(),
        notices = listOf("Read-only gateway settings. Only recognized, non-sensitive fields are shown.") +
            config?.notes.orEmpty(),
        empty = "No displayable settings were reported.", filterLabel = "Filter sections",
    )
}

private val variableName = Regex("""[A-Z][A-Z0-9_]{0,62}""")
private val suspiciousName = Regex(
    """(?:[A-Z0-9]{19,}|\d{5,}|^(?:AKIA|ASIA|GH[PORSU]_|SK_|XOX|EYJ|AIza)|""" +
        """(?:PRIVATE|PASS|SECRET|TOKEN|CREDENTIAL|SIGNATURE|KEY|AUTH|COOKIE|BEARER|JWT|WEBHOOK|SIGNING|OTP|LOGIN))""",
)

/** The store may include plaintext environment values. Read just these metadata fields,
 * including the length (never the contents) of an allowed-host list. */
internal suspend fun InfoReader.storeMetadata(): InfoPage {
    val entries = read(InfoRead.Store).requireArray("entries")
    val rows = (0 until minOf(500, entries.length())).mapNotNull { index ->
        val item = entries.optJSONObject(index) ?: return@mapNotNull null
        val protected = when (item.opt("kind")) {
            "secret" -> true
            "env" -> false
            else -> return@mapNotNull null
        }
        val kind = if (protected) "Protected" else "Environment"
        val name = item.rawText("name")?.takeIf { variableName.matches(it) && !suspiciousName.containsMatchIn(it) &&
            !item.privateStoreMetadata() }
        val title = name ?: "$kind entry ${index + 1}"
        val hosts = if (protected) item.array("allowedHosts")?.length() else null
        val updated = item.date("updatedAtMs")
        val details = group("Entry metadata",
            InfoRow("Storage", value = if (protected) "Protected secret" else "Agent-readable environment"),
            fact("Created", item.date("createdAtMs")), fact("Updated", updated),
            fact("Host rules", hosts?.let { number(it.toLong()) }),
        )
        InfoRow(title, updated?.let { "Updated $it" }, kind, kind, localPage(details))
    }.sortedBy { it.title }
    return InfoPage(
        groups = if (rows.isEmpty()) emptyList() else listOf(InfoGroup("Stored entries", rows)),
        stats = listOf(
            InfoStat("Protected", number(rows.count { it.category == "Protected" }.toLong())),
            InfoStat("Environment", number(rows.count { it.category == "Environment" }.toLong())),
        ),
        notices = listOfNotNull(
            "Metadata only. Values, hostnames and sensitive names stay hidden.",
            if (rows.size < entries.length()) "Only the first available entries are shown." else null,
        ),
        empty = "No entries are available.", filterLabel = "Filter entry metadata",
    )
}
