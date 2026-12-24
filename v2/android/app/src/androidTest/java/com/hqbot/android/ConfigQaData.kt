package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

// GET /api/config is a bare record. Only PUT has a "config" envelope.
// Keep siblings in each edited branch so a whole-record write is observable.
internal fun configQaRecord(ivy: Boolean) = obj(
    "display" to obj("personality" to if (ivy) "teacher" else "helpful", "show_reasoning" to false, "theme" to "system"),
    "timezone" to "UTC",
    "agent" to obj("clarify_timeout" to if (ivy) 45 else 90, "image_input_mode" to "auto",
        "max_turns" to 60, "api_max_retries" to 3, "tool_use_enforcement" to false,
        "service_tier" to if (ivy) "fast" else "normal"),
    "memory" to obj("memory_enabled" to false, "user_profile_enabled" to true,
        "memory_char_limit" to 3200, "user_char_limit" to 1400, "provider" to "studio-managed"),
    "context" to obj("engine" to "default"),
    "compression" to obj("enabled" to false, "threshold" to 0.8, "target_ratio" to 0.5,
        "protect_last_n" to 4, "codex_gpt55_autoraise" to true),
    "auxiliary" to obj("compression" to obj("timeout" to 60, "model" to "Studio summary")),
    "desktop" to obj("repo_scan_enabled" to false, "repo_scan_roots" to JSONArray(listOf("/studio")),
        "repo_scan_exclude_paths" to JSONArray()),
    "code_execution" to obj("mode" to "project"),
    "file_read_max_chars" to 50000,
    "terminal" to obj("cwd" to "/studio", "persistent_shell" to true,
        "env_passthrough" to JSONArray(listOf("EXHIBIT_COLOR")),
        "backend" to "local", "timeout" to 120, "docker_image" to "studio-base:1",
        "singularity_image" to "withheld-sample", "modal_image" to "unlisted-sample"),
    "sessions" to obj("auto_archive" to false, "auto_archive_days" to 30, "keep_titles" to true),
    "approvals" to obj("mode" to "smart", "timeout" to 180, "mcp_reload_confirm" to false),
    "command_allowlist" to JSONArray(listOf("sample rule")),
    "security" to obj("redact_secrets" to false, "allow_private_urls" to true),
    "checkpoints" to obj("enabled" to false, "max_snapshots" to 25),
    "tool_output" to obj("max_bytes" to 131072, "max_lines" to 2000, "max_line_length" to 8000),
)

internal fun configQaSchema(): JSONObject {
    fun field(label: String, kind: String, vararg options: String) = obj("type" to kind, "label" to label).apply {
        if (options.isNotEmpty()) put("options", JSONArray(options.toList()))
    }
    fun whole(label: String, min: Int = 1, max: Int = 1000000) =
        field(label, "integer").put("min", min).put("max", max)
    fun ratio(label: String) = field(label, "number").put("min", 0.1).put("max", 1)
    return obj("fields" to obj(
        "display.personality" to field("Personality", "select", "helpful", "concise", "teacher"),
        "timezone" to field("Zone", "string").put("required", true),
        "display.show_reasoning" to field("Show reasoning", "boolean"),
        "agent.clarify_timeout" to whole("Question timeout", 0, 3600),
        "agent.image_input_mode" to field("Image attachments", "enum", "auto", "native", "text"),
        "memory.memory_enabled" to field("Save memories", "boolean"),
        "memory.user_profile_enabled" to field("Save profile", "boolean"),
        "memory.memory_char_limit" to whole("Memory budget"),
        "memory.user_char_limit" to whole("Profile budget"),
        "memory.provider" to field("Provider", "string").put("managed", true),
        "context.engine" to field("Engine", "enum", "default", "compressor"),
        "compression.enabled" to field("Compress", "boolean"),
        "compression.threshold" to ratio("Threshold"),
        "compression.target_ratio" to ratio("Compression target"),
        "compression.protect_last_n" to whole("Protected recent messages", 1, 100),
        "compression.codex_gpt55_autoraise" to field("Raise threshold automatically", "boolean"),
        "auxiliary.compression.timeout" to whole("Compression timeout"),
        "desktop.repo_scan_enabled" to field("Discover repositories", "boolean"),
        "desktop.repo_scan_roots" to field("Discovery roots", "list"),
        "desktop.repo_scan_exclude_paths" to field("Excluded folders", "list"),
        "terminal.cwd" to field("Working directory", "string"),
        "terminal.persistent_shell" to field("Persistent shell", "boolean"),
        "terminal.env_passthrough" to field("Variables passed to commands", "list"),
        "code_execution.mode" to field("Scope", "select", "project", "strict"),
        "file_read_max_chars" to whole("File read limit"),
        "approvals.mode" to field("Approvals", "enum", "smart", "manual"),
        "approvals.timeout" to whole("Wait", 0, 3600),
        "approvals.mcp_reload_confirm" to field("Confirm reload", "boolean"),
        "command_allowlist" to field("Allowed commands", "list"),
        "security.redact_secrets" to field("Redaction", "boolean"),
        "security.allow_private_urls" to field("Private URLs", "boolean"),
        "checkpoints.enabled" to field("Checkpoints", "boolean"),
        "agent.max_turns" to whole("Turn limit", 1, 1000),
        "agent.api_max_retries" to whole("Retry limit", 0, 8),
        "agent.tool_use_enforcement" to field("Require tools", "string"),
        "agent.service_tier" to field("Service tier", "select", "normal", "fast"),
        "tool_output.max_bytes" to whole("Output bytes"),
        "tool_output.max_lines" to whole("Output lines"),
        "tool_output.max_line_length" to whole("Line length"),
        "checkpoints.max_snapshots" to whole("Snapshot limit"),
        "terminal.backend" to field("Backend", "select", "local", "docker"),
        "terminal.timeout" to whole("Timeout", 1, 3600),
        "terminal.docker_image" to field("Docker image", "string"),
        "terminal.singularity_image" to field("Restricted image", "string").put("sensitive", true),
        "terminal.modal_image" to field("Hidden image", "string").put("hidden", true),
    ))
}

// Test expectations are independent of HermesSettings, SettingField and settingsPatch.
internal data class ConfigQaEdit(val key: String, val label: String, val before: Any, val after: Any,
                                 val menu: Boolean = false) {
    fun display(value: Any) = if (value is List<*>) value.joinToString("\n") else value.toString()
    private fun summary(value: Any) = display(value).replace('\n', ' ').ifEmpty { "Empty" }
    val review get() = "$label\n${summary(before)} → ${summary(after)}"
}

internal fun configQaPatch(edits: List<ConfigQaEdit>): JSONObject {
    val result = JSONObject()
    for (edit in edits) {
        val path = edit.key.split('.')
        var parent = result
        for (name in path.dropLast(1)) {
            if (!parent.has(name)) parent.put(name, JSONObject())
            parent = parent.getJSONObject(name)
        }
        check(!parent.has(path.last()))
        parent.put(path.last(), if (edit.after is List<*>) JSONArray(edit.after) else edit.after)
    }
    return result
}

// JSONObject.equals compares identity. Check names, types, ordered arrays and every leaf,
// without logging any supplied field values or raw request data on failure.
internal fun configQaExact(actual: Any?, expected: Any, path: String = "request") {
    when (expected) {
        is JSONObject -> {
            require(actual is JSONObject && actual.length() == expected.length()) { "Unexpected fields at $path" }
            for (key in expected.keys()) configQaExact(actual.opt(key), expected.get(key), "$path.$key")
        }
        is JSONArray -> {
            require(actual is JSONArray && actual.length() == expected.length()) { "Wrong list at $path" }
            for (i in 0 until expected.length()) configQaExact(actual.get(i), expected.get(i), "$path[$i]")
        }
        else -> require(actual == expected) { "Wrong value or type at $path" }
    }
}

internal fun configQaMerge(record: JSONObject, patch: JSONObject) {
    for (key in patch.keys()) {
        val value = patch.get(key)
        if (value is JSONObject) configQaMerge(record.getJSONObject(key), value) else record.put(key, value)
    }
}
