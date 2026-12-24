package com.hqbot.android.profilebackup

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal

// SettingsFile.swift writes a bare, nested record. Keep that shape, but never copy a
// gateway branch. Only these leaves from ConfigCatalog / ConfigCopy and the desktop
// backup fixtures have a portable representation. No free text, routes or commands.
internal enum class Section(val title: String) {
    Chat("Chat behavior"),
    Context("Memory and context"),
    Limits("File and output limits"),
    Access("Tool access"),
}

internal enum class Setting(
    val path: String,
    val label: String,
    val section: Section,
    private val kind: Kind,
    val sensitive: Boolean = section == Section.Access,
) {
    Theme("display.theme", "Hermes display theme", Section.Chat, Kind.Theme),
    Personality("display.personality", "Built-in personality", Section.Chat, Kind.Personality),
    Reasoning("display.show_reasoning", "Show reasoning", Section.Chat, Kind.Switch),
    Reopen("display.resume_last_session", "Reopen last chat on launch", Section.Chat, Kind.Switch),
    Images("agent.image_input_mode", "Image attachments", Section.Chat, Kind.ImageMode),
    Effort("agent.reasoning_effort", "Reasoning effort", Section.Chat, Kind.Effort),
    Question("agent.clarify_timeout", "Question timeout in seconds", Section.Chat, Kind.Timeout),
    Steps("agent.max_turns", "Maximum agent steps", Section.Chat, Kind.Steps),

    Window("model_context_length", "Context window in tokens", Section.Context, Kind.Window),
    Compress("compression.enabled", "Automatic compression", Section.Context, Kind.Switch),
    Threshold("compression.threshold", "Compression threshold", Section.Context, Kind.Fraction),
    Target("compression.target_ratio", "Compression target", Section.Context, Kind.Fraction),
    Recent("compression.protect_last_n", "Recent messages kept intact", Section.Context, Kind.Count),
    Memories("memory.memory_enabled", "Save memories", Section.Context, Kind.Switch, true),
    UserProfile("memory.user_profile_enabled", "Remember user preferences", Section.Context, Kind.Switch, true),
    MemoryLimit("memory.memory_char_limit", "Memory budget in characters", Section.Context, Kind.Limit, true),
    UserLimit("memory.user_char_limit", "User profile budget in characters", Section.Context, Kind.Limit, true),

    ReadLimit("file_read_max_chars", "File read limit in characters", Section.Limits, Kind.Limit),
    OutputSize("tool_output.max_bytes", "Terminal output limit in bytes", Section.Limits, Kind.Limit),
    Lines("tool_output.max_lines", "File page limit in lines", Section.Limits, Kind.Limit),
    LineSize("tool_output.max_line_length", "Line length limit", Section.Limits, Kind.Limit),

    Tools("toolsets", "Enabled tool groups", Section.Access, Kind.Groups),
    CliTools("platform_toolsets.cli", "Command-line tool groups", Section.Access, Kind.Groups),
    GuiTools("platform_toolsets.gui", "Graphical app tool groups", Section.Access, Kind.Groups),
    Enforcement("agent.tool_use_enforcement", "Require tools", Section.Access, Kind.Enforcement),
    ApprovalMode("approvals.mode", "Hermes command approval mode", Section.Access, Kind.Approval),
    ApprovalTime("approvals.timeout", "Approval timeout in seconds", Section.Access, Kind.Timeout),
    Reload("approvals.mcp_reload_confirm", "Ask before reloading connectors", Section.Access, Kind.Switch),
    Checkpoints("checkpoints.enabled", "File checkpoints", Section.Access, Kind.Switch);

    // These bounds define the portable subset. A value outside it is never rounded,
    // clipped or substituted for another value.
    private enum class Kind {
        Theme, Personality, Switch, ImageMode, Effort, Timeout, Steps, Window, Fraction,
        Count, Limit, Groups, Enforcement, Approval,
    }

    val isList get() = kind == Kind.Groups

    fun decode(raw: Any?): PortableValue? {
        fun choice(allowed: Set<String>) =
            if (raw is String && raw in allowed) PortableValue.Choice(raw) else null

        fun whole(range: IntRange): PortableValue? {
            val n = decimal(raw) ?: return null
            if (n < BigDecimal.valueOf(range.first.toLong()) || n > BigDecimal.valueOf(range.last.toLong())) return null
            if (n.stripTrailingZeros().scale() > 0) return null
            return PortableValue.Whole(n.toInt())
        }

        return when (kind) {
            Kind.Switch -> (raw as? Boolean)?.let { PortableValue.Flag(it) }
            Kind.Theme -> choice(setOf("system", "light", "dark"))
            Kind.Personality -> choice(personalities)
            Kind.ImageMode -> choice(setOf("auto", "native", "text"))
            Kind.Effort -> choice(setOf("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"))
            Kind.Approval -> choice(setOf("manual", "smart", "off"))
            Kind.Enforcement -> if (raw is Boolean) PortableValue.Flag(raw) else choice(setOf("auto"))
            Kind.Steps -> whole(1..1_000)
            Kind.Timeout -> whole(0..86_400)
            Kind.Count -> whole(0..100_000)
            Kind.Limit -> whole(1..100_000_000)
            Kind.Window -> if (decimal(raw)?.signum() == 0) PortableValue.Whole(0) else whole(64_000..100_000_000)
            Kind.Fraction -> {
                val n = decimal(raw) ?: return null
                if (n <= BigDecimal.ZERO || n > BigDecimal.ONE || n.stripTrailingZeros().scale() > 6) return null
                PortableValue.Fraction(n.toDouble())
            }
            Kind.Groups -> {
                val array = raw as? JSONArray ?: return null
                if (array.length() > toolNames.size) return null
                val ids = linkedSetOf<String>()
                for (i in 0 until array.length()) {
                    val name = array.opt(i) as? String ?: return null
                    // A partially filtered list could silently revoke access. Keep it whole or skip it.
                    if (name !in toolNames || !ids.add(name)) return null
                }
                PortableValue.Groups(ids.toList())
            }
        }
    }

    fun customValue(raw: Any?): Boolean = when {
        kind == Kind.Personality && raw is String -> true
        kind == Kind.Groups && raw is JSONArray && raw.length() in 1..256 -> {
            val ids = (0 until raw.length()).map { raw.opt(it) }
            ids.all { it is String && it.isNotBlank() } && ids.distinct().size == ids.size
        }
        else -> false
    }

    fun describe(value: PortableValue): String = when (value) {
        is PortableValue.Groups -> value.names.joinToString(", ").ifEmpty { "None (empty list)" }
        is PortableValue.Flag -> if (value.on) "On" else "Off"
        is PortableValue.Choice -> value.name.ifEmpty { "None (empty value)" }
        is PortableValue.Fraction -> value.number.toString()
        is PortableValue.Whole -> when {
            this == Window && value.number == 0 -> "Automatic (0)"
            this == Question && value.number == 0 -> "Wait indefinitely (0)"
            else -> value.number.toString()
        }
    }
}

private fun decimal(raw: Any?): BigDecimal? =
    (raw as? Number)?.toString()?.takeIf { it.length <= 96 }?.toBigDecimalOrNull()
        ?.takeIf { it.scale() in -320..320 && it.toDouble().isFinite() }

private val personalities = setOf(
    "", "helpful", "concise", "technical", "creative", "teacher", "kawaii", "catgirl",
    "pirate", "shakespeare", "surfer", "noir", "uwu", "philosopher", "hype",
)

// The named groups in the pinned settings, capabilities and Electron backup fixtures.
// A gateway-defined name can be a private identifier. It never enters a file or review.
private val toolNames = setOf(
    "hermes-cli", "web", "memory", "terminal", "files", "work", "design", "image_gen",
    "vision", "browser", "computer_use", "discord", "moa",
)

internal sealed interface PortableValue {
    data class Flag(val on: Boolean) : PortableValue
    data class Whole(val number: Int) : PortableValue
    data class Fraction(val number: Double) : PortableValue
    data class Choice(val name: String) : PortableValue
    data class Groups(val names: List<String>) : PortableValue

    fun json(): Any = when (this) {
        is Flag -> on
        is Whole -> number
        is Fraction -> number
        is Choice -> name
        is Groups -> JSONArray().also { array -> names.forEach { array.put(it) } }
    }
}

internal data class PortableSettings(
    val values: Map<Setting, PortableValue>,
    val skipped: Int,
    val unavailable: Set<Setting>,
)

private val byPath = Setting.entries.associateBy { it.path }
private val branches = byPath.keys.filter { '.' in it }.mapTo(mutableSetOf()) { it.substringBefore('.') }

private fun omitted(value: Any?): Boolean {
    val text = (value as? String)?.trim() ?: return false
    return text.contains("«left out of this export»") || text.startsWith("«redacted", ignoreCase = true) ||
        (text.length >= 3 && text.all { it == '*' || it == '•' }) ||
        text.lowercase() in setOf("[hidden]", "[redacted]", "[secret]", "<redacted>") ||
        (text.startsWith("$" + "{") && text.endsWith("}"))
}

internal fun projectSettings(record: JSONObject, fromFile: Boolean = false): PortableSettings {
    val values = linkedMapOf<Setting, PortableValue>()
    val kept = linkedSetOf<Setting>()
    var skipped = 0

    fun leaf(path: String, raw: Any?) {
        val field = byPath[path]
        if (field == null) {
            skipped++
            return
        }
        val value = field.decode(raw)
        if (value != null) {
            values[field] = value
        } else {
            if (fromFile && !omitted(raw) && !field.customValue(raw)) fail(Problem.InvalidFile)
            kept.add(field)
            skipped++
        }
    }

    val keys = record.keys()
    while (keys.hasNext()) {
        val key = keys.next()
        val raw = record.opt(key)
        if (key !in branches) {
            // Never interpret a literal dotted name as a nested field.
            if ('.' in key) {
                if (fromFile && key in byPath) fail(Problem.InvalidFile)
                skipped++
            } else leaf(key, raw)
            continue
        }
        if (raw !is JSONObject) {
            if (fromFile && !omitted(raw)) fail(Problem.InvalidFile)
            skipped++
            kept.addAll(Setting.entries.filter { it.path.startsWith("$key.") })
            continue
        }
        val names = raw.keys()
        while (names.hasNext()) {
            val name = names.next()
            leaf("$key.$name", raw.opt(name))
        }
    }
    if (fromFile && values.isEmpty()) fail(Problem.NoPortableFields)
    return PortableSettings(values.toMap(), skipped, kept.toSet())
}

/** Both JSON exports and PUT patches start from an empty object. No unselected sibling
 * or identifier can be copied even when the source came from an older client. */
internal fun settingsObject(values: Map<Setting, PortableValue>): JSONObject {
    if (values.isEmpty()) fail(Problem.EmptySelection)
    val result = JSONObject()
    for ((field, value) in values) {
        val raw = value.json()
        if (field.decode(raw) != value) fail(Problem.InvalidFile)
        val path = field.path
        if ('.' in path) {
            val branch = path.substringBefore('.')
            val parent = result.optJSONObject(branch) ?: JSONObject().also { result.put(branch, it) }
            parent.put(path.substringAfter('.'), raw)
        } else result.put(path, raw)
    }
    return result
}
