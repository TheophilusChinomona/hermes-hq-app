package com.hqbot.android.services

import org.json.JSONArray
import org.json.JSONObject

internal const val VARIABLE_NAMES = "terminal.env_passthrough"
internal const val TOOL_ENFORCEMENT = "agent.tool_use_enforcement"
private val variableName = Regex("[A-Za-z_][A-Za-z0-9_]{0,127}")

// This setting accepts a list of names. Never interpret key/value assignments,
// wildcards, shell expressions or values received in a malformed schema.
internal fun publicVariableNames(values: JSONArray): Boolean {
    if (values.length() > 128) return false
    val seen = mutableSetOf<String>()
    return (0 until values.length()).all {
        val name = values.opt(it) as? String ?: return@all false
        variableName.matches(name) && !sensitiveName(name) && seen.add(name)
    }
}

/** Only user-facing Hermes keys. Desktop shell preferences, env values and free-form
 * provider records never enter the form. The gateway's schema supplies the choices. */
internal val configSections: Map<String, List<String>> = linkedMapOf(
    "Model" to listOf("model_context_length", "agent.reasoning_effort", "agent.service_tier"),
    "Chat" to listOf("display.personality", "timezone", "display.show_reasoning", "agent.clarify_timeout", "agent.image_input_mode"),
    "Workspace" to listOf("terminal.cwd", "desktop.repo_scan_enabled", "desktop.repo_scan_roots", "desktop.repo_scan_exclude_paths",
        "code_execution.mode", "terminal.persistent_shell", VARIABLE_NAMES, "file_read_max_chars"),
    "Safety" to listOf("approvals.mode", "approvals.timeout", "approvals.mcp_reload_confirm", "command_allowlist",
        "security.redact_secrets", "security.allow_private_urls", "checkpoints.enabled"),
    "Browser" to listOf("browser.use_real_profile", "browser.allow_private_urls", "browser.auto_local_for_private_urls"),
    "Memory" to listOf("memory.memory_enabled", "memory.user_profile_enabled", "memory.memory_char_limit", "memory.user_char_limit",
        "memory.provider", "context.engine", "compression.enabled", "compression.threshold", "compression.codex_gpt55_autoraise",
        "compression.target_ratio", "compression.protect_last_n", "auxiliary.compression.timeout"),
    "Voice" to listOf("stt.enabled", "stt.provider", "stt.local.model", "stt.local.language", "stt.openai.model", "stt.groq.model",
        "stt.mistral.model", "stt.elevenlabs.model_id", "stt.elevenlabs.language_code", "stt.elevenlabs.tag_audio_events",
        "stt.elevenlabs.diarize", "stt.streaming", "stt.echo_transcripts", "voice.max_recording_seconds", "tts.provider",
        "tts.edge.voice", "tts.openai.model", "tts.openai.voice", "tts.elevenlabs.voice_id", "tts.elevenlabs.model_id",
        "tts.xai.voice_id", "tts.xai.language", "tts.xai.speed", "tts.xai.auto_speech_tags", "tts.xai.optimize_streaming_latency",
        "tts.xai.sample_rate", "tts.xai.bit_rate", "tts.minimax.model", "tts.minimax.voice_id", "tts.mistral.model",
        "tts.mistral.voice_id", "tts.gemini.model", "tts.gemini.voice", "tts.neutts.model", "tts.neutts.device",
        "tts.kittentts.model", "tts.kittentts.voice", "tts.piper.voice", "tts.deepinfra.model", "tts.deepinfra.voice", "voice.auto_tts"),
    "Limits" to listOf("agent.max_turns", "agent.api_max_retries", "agent.tool_use_enforcement", "tool_output.max_bytes",
        "tool_output.max_lines", "tool_output.max_line_length", "checkpoints.max_snapshots"),
    "Terminal" to listOf("terminal.backend", "terminal.timeout", "terminal.docker_image", "terminal.singularity_image",
        "terminal.modal_image", "terminal.daytona_image"),
    "Subagents" to listOf("delegation.model", "delegation.provider", "delegation.max_iterations", "delegation.max_concurrent_children",
        "delegation.child_timeout_seconds", "delegation.reasoning_effort"),
)
private val friendlyKeys = mapOf(
    "model_context_length" to "Context window", "agent.reasoning_effort" to "Reasoning effort", "timezone" to "Time zone",
    "terminal.cwd" to "Default project folder", "approvals.mode" to "Approval mode", "approvals.timeout" to "Approval timeout",
    "approvals.mcp_reload_confirm" to "Confirm connector reloads", "command_allowlist" to "Allowed commands",
    "security.redact_secrets" to "Redact secrets", "security.allow_private_urls" to "Allow private URLs",
    "browser.allow_private_urls" to "Allow private URLs in the browser", "browser.use_real_profile" to "Use a real browser profile",
    "checkpoints.enabled" to "Save checkpoints", "compression.enabled" to "Compress long conversations",
    "compression.threshold" to "Compression threshold", "memory.provider" to "Memory provider",
    "context.engine" to "Context engine", "terminal.backend" to "Terminal backend", "terminal.timeout" to "Terminal timeout",
    "code_execution.mode" to "Code execution mode", "stt.enabled" to "Speech to text", "stt.provider" to "Transcription provider",
    "tts.provider" to "Speech provider", "voice.auto_tts" to "Speak replies automatically",
)
internal fun configPath(path: String): List<String>? = path.split('.').takeIf { parts ->
    parts.size in 1..8 && (path == VARIABLE_NAMES || !sensitiveName(path)) && parts.all {
        Regex("[a-zA-Z0-9_][a-zA-Z0-9_-]{0,119}").matches(it) && it !in setOf("__proto__", "prototype", "constructor")
    }
}
internal fun configValue(record: JSONObject, path: String): Any? {
    var value: Any? = record
    for (part in configPath(path) ?: return null) value = (value as? JSONObject)?.opt(part) ?: return null
    return value
}
internal fun contextSize(input: String): Int? {
    val value = input.lowercase().filterNot { it.isWhitespace() || it == ',' || it == '_' }.removeSuffix("tokens")
    if (value == "0") return 0
    val factor = when (value.lastOrNull()) { 'k' -> 1_000; 'm' -> 1_000_000; else -> 1 }
    val number = (if (factor == 1) value else value.dropLast(1)).toDoubleOrNull() ?: return null
    val tokens = number * factor
    return tokens.takeIf { it.isFinite() && it >= 64_000 && it <= 100_000_000 }?.let { kotlin.math.round(it).toInt() }
}
internal data class ConfigEntry(
    val group: String, val field: SettingField, val default: String?, val stored: String?, val present: Boolean,
) {
    fun parse(input: String): Any? {
        if (!field.editable) return null
        return if (field.key == "model_context_length") contextSize(input) else field.parse(input)
    }
    fun matches(value: Any?, expected: Any): Boolean {
        if (value is Number && expected is Number) return value.toDouble() == expected.toDouble()
        if (value is JSONArray && expected is JSONArray) return fieldString(value) == fieldString(expected)
        return value == expected
    }
}
internal data class ConfigIssue(val title: String, val detail: String, val error: Boolean)
internal data class SettingsBook(
    val entries: List<ConfigEntry>, val issues: List<ConfigIssue>, val schemaAvailable: Boolean,
) {
    fun item(key: String) = entries.singleOrNull { it.field.key == key }
}

internal fun settingsBook(config: JSONObject, schema: JSONObject?, defaults: JSONObject?, problems: JSONObject?): SettingsBook {
    val fields = schema?.optJSONObject("fields") ?: schema ?: obj()
    val records = configSections.flatMap { (group, keys) ->
        keys.mapNotNull { key ->
            if (configPath(key) == null) return@mapNotNull null
            val actual = configValue(config, key)
            val meta = fields.optJSONObject(key)
            if (actual == null && meta == null || meta?.flag("secret") == true || meta?.flag("sensitive") == true ||
                meta?.flag("is_password") == true || meta?.flag("hidden") == true) return@mapNotNull null
            val default = defaults?.let { configValue(it, key) } ?: meta?.opt("default")
            val effective = if (actual == null || actual == JSONObject.NULL) default else actual
            if (key == VARIABLE_NAMES && (meta?.text("type") != "list" || effective !is JSONArray ||
                    !publicVariableNames(effective))) return@mapNotNull null
            val value = fieldString(effective) ?: return@mapNotNull null
            if (value.contains("\${") || value == "[private]" || value.matches(Regex("[*•]{4,}"))) return@mapNotNull null
            val kind = meta?.text("type").orEmpty().ifEmpty {
                when (effective) {
                    is Boolean -> "boolean"
                    is Number -> "number"
                    is JSONArray -> "list"
                    is String -> "string"
                    else -> return@mapNotNull null
                }
            }
            if (kind !in listOf("number", "integer", "boolean", "select", "enum", "string", "text", "list")) return@mapNotNull null
            val choices = meta?.optJSONArray("options")?.let { array ->
                (0 until array.length()).mapNotNull { index -> fieldString(array.opt(index))?.takeIf { it.length <= 512 } }.distinct()
            }.orEmpty()
            val options = if (meta?.flag("clearable") == true) (listOf("") + choices).distinct() else choices
            val label = friendlyKeys[key] ?: meta?.text("label", 140)?.takeIf { it.isNotEmpty() } ?:
                if (group == "Voice") human(key.replace('.', ' ')) else human(key.substringAfterLast('.'))
            val description = if (key == VARIABLE_NAMES) "Names of non-sensitive variables commands can read. Enter names only."
            else if (key == "model_context_length") "Tokens for new chats. Use 0 for automatic or at least 64,000."
                else meta?.text("description").orEmpty()
            val editable = config.editable() && fields.editable() && schema?.editable() != false && meta?.editable() != false &&
                (kind !in listOf("select", "enum") || options.isNotEmpty())
            val field = SettingField(key, label, kind, value, description, options, meta?.flag("required") == true,
                whole = kind == "integer" || key == "model_context_length" || meta?.flag("integer") == true,
                min = (meta?.opt("min") as? Number)?.toDouble(), max = (meta?.opt("max") as? Number)?.toDouble(), editable = editable)
            val fallback = if (default == null || key == VARIABLE_NAMES && (default !is JSONArray ||
                !publicVariableNames(default))) null else fieldString(default)
            ConfigEntry(group, field, fallback, fieldString(actual), actual != null)
        }
    }
    val issues = problems?.rows("issues").orEmpty().mapNotNull {
        val title = it.text("message").ifEmpty { return@mapNotNull null }
        ConfigIssue(title, it.text("hint"), it.text("severity").equals("error", true))
    }
    return SettingsBook(records, issues, schema != null)
}

internal fun settingsPatch(book: SettingsBook, changes: Map<String, String>): JSONObject {
    insist(changes.isNotEmpty(), "There are no changes to save.")
    val patch = obj()
    for ((key, text) in changes) {
        val parts = configPath(key) ?: problem(CHANGED)
        val item = book.item(key) ?: problem(CHANGED)
        insist(key in configSections[item.group].orEmpty(), CHANGED)
        val parsed = item.parse(text) ?: problem("Check ${item.field.label} before saving.")
        var current = patch
        parts.dropLast(1).forEach { part ->
            insist(!current.has(part) || current.opt(part) is JSONObject)
            val nested = current.optJSONObject(part) ?: obj().also { current.put(part, it) }
            current = nested
        }
        current.put(parts.last(), parsed)
    }
    return patch
}
/** Older gateways omit the owner. An explicit conflicting identity must never
 * supply another Bot's value for the editor, preflight or readback. */
private fun JSONObject.forConfigOwner(profile: String, message: String = CHANGED): JSONObject = apply {
    accepted()
    insist(listOf("profile", "profile_id", "profile_name").all { isNull(it) || opt(it) == profile }, message)
}

internal suspend fun ServiceGateway.settings(): SettingsBook {
    val config = request(CONFIG).forConfigOwner(profile)
    val schema = optionalRead { request("$CONFIG/schema") }
    val defaults = optionalRead { request("$CONFIG/defaults") }
    val issues = optionalRead { request("$CONFIG/issues") }
    return settingsBook(config, schema, defaults, issues)
}
internal suspend fun ServiceGateway.saveSettings(book: SettingsBook, changes: Map<String, String>) {
    insist(writable, "This connection is read-only.")
    val patch = settingsPatch(book, changes)
    val fresh = settings()
    for (key in changes.keys) insist(fresh.item(key) == book.item(key), CHANGED)
    insist(writable, "This connection is read-only.")
    request(CONFIG, "PUT", obj("config" to patch)).forConfigOwner(profile, UNCONFIRMED)
    val after = request(CONFIG).forConfigOwner(profile, UNCONFIRMED)
    changes.forEach { (path, text) ->
        val entry = book.item(path) ?: problem(CHANGED)
        val parsed = entry.parse(text) ?: problem(CHANGED)
        insist(entry.matches(configValue(after, path), parsed), "One or more settings couldn’t be verified. Refresh before saving again.")
    }
}
