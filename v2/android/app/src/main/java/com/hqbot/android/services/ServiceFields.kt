package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject

/** The UI never retains /api/env rows or redacted values. */
internal data class EnvironmentKey(
    val key: String, val set: Boolean, val editable: Boolean, val category: String, val provider: String,
    val label: String, val detail: String, val channel: Boolean, val primary: Boolean,
    val password: Boolean = true, val shared: Boolean = false, val version: String = "",
) {
    override fun toString() = "EnvironmentKey"
    val number get() = category == "setting" && !password && !sensitiveName(key) && numericSetting.containsMatchIn(key)
    val mayShow get() = set && editable && !channel && !shared && key != "COMPOSIO_API_KEY" &&
        envName(key) && !hostVariable.containsMatchIn(key)
    fun validValue(value: String): Boolean {
        if (value.isBlank() || value.length > 16_384 || value.any { it.isISOControl() }) return false
        if (!number) return true
        if (key.endsWith("_PORT")) return (value.toIntOrNull() ?: 0) in 1..65_535
        return value.length <= 32 && value.toDoubleOrNull()?.isFinite() == true && decimal.matches(value)
    }
}
private val decimal = Regex("-?[0-9]+(?:[.][0-9]+)?")
private val numericSetting = Regex("_(PORT|TIMEOUT|DELAY|LIMIT|SECONDS|MS|INTERVAL|RETRIES|COUNT|SIZE|MAX)$")
private val hostVariable = Regex("^(?:PERL|RUBY|JAVA_|_JAVA_|JDK_|HERMES_(?:HOME|PROFILE|ENV|CONFIG|YOLO|ACCEPT|REDACT|INTERACTIVE|EXEC|GATEWAY|CRON|SESSION|SINGLE_QUERY|OPTIONAL_MCPS)|(?:BROWSER|EDITOR|VISUAL|PAGER|MANPAGER|SSH_ASKPASS|SUDO_ASKPASS|CLASSPATH|GOFLAGS|RUSTFLAGS|PROMPT_COMMAND|VIMINIT|EXINIT)$)")

internal fun environment(data: JSONObject): List<EnvironmentKey> = data.namesList().filter(::envName).sorted().mapNotNull { key ->
    val entry = data.optJSONObject(key) ?: return@mapNotNull null
    if (entry.opt("is_set") !is Boolean) return@mapNotNull null
    EnvironmentKey(key, entry.flag("is_set"), entry.editable() && data.editable() && !entry.flag("channel_managed") &&
        !hostVariable.containsMatchIn(key),
        entry.text("category"), entry.id("provider"), entry.text("provider_label"), entry.text("description"),
        entry.flag("channel_managed"), entry.flag("provider_primary"), entry.opt("is_password") != false,
        data.flag("shared") || entry.flag("shared") || entry.flag("inherited"), entry.versionTag())
}

internal suspend fun ServiceGateway.environmentKeys(target: String = profile): List<EnvironmentKey> =
    environment(request("/api/env", target = target))

internal fun ServiceUi.openKey(name: String) {
    if (envName(name)) open(name) { EnvironmentDetail(it, name) }
}

@Composable
internal fun EnvironmentKeys(ui: ServiceUi, initial: String = "All", vaultTabs: Boolean = false) {
    val data = readService(ui) { environmentKeys() }
    val options = listOf("All", "Configured", "Providers", "Tools", "Other")
    val layer = ui.page
    val tabKey = if (vaultTabs) "environment" else "section"
    LaunchedEffect(layer) { if (tabKey !in layer.choices) layer.choices[tabKey] = initial }
    val filter = layer.choice(tabKey, options)
    val rows = data.value.orEmpty().filter { entry ->
        !entry.channel && matches(layer.query, entry.key, entry.label, entry.category, entry.detail) &&
            when (filter) {
                "Configured" -> entry.set
                "Providers" -> entry.category == "provider"
                "Tools" -> entry.category == "tool"
                "Other" -> entry.category !in listOf("tool", "provider")
                else -> true
            }
    }
    ServiceList(ui, "Search key names", controls = { if (vaultTabs) VaultTabs(ui); Filters(ui, options, tabKey) }) {
        feedback(data)
        item { Hint("Values stay hidden until you verify your device. Manage channel keys in Messaging.") }
        entries("Environment · ${rows.size}", rows) { entry ->
            ServiceRow(entry.key, details(entry.label, entry.detail), Icons.Outlined.Key,
                if (entry.set) "Configured" else "Not set") { ui.openKey(entry.key) }
        }
        if (rows.isEmpty() && data.value != null) item { Hint("No keys match these filters.") }
    }
}

@Composable
private fun EnvironmentDetail(ui: ServiceUi, name: String) {
    val data = readService(ui, name) {
        environmentKeys().singleOrNull { it.key == name } ?: problem("Hermes doesn’t list this key for @$profile.")
    }
    val show = rememberEnvironmentReview(ui, data.value, data.error.isEmpty() && !data.loading)
    ServiceList(ui) {
        feedback(data)
        val entry = data.value
        if (entry != null) section("For @${ui.bot}") {
            ServiceRow(entry.key, entry.detail, Icons.Outlined.Key, if (entry.set) "Configured" else "Not set")
            when {
                entry.channel -> Hint("Open Messaging to change this value.")
                !entry.editable -> Hint("The host manages this value.")
                name == "COMPOSIO_API_KEY" -> Hint("Use Composio to review project access before changing this key.")
                else -> {
                    if (!ui.demo && name != "COMPOSIO_API_KEY") {
                        if (entry.mayShow && ui.gateway.writable) ServiceRow("Show value", "Verify your device to view it for 20 seconds.",
                            Icons.Outlined.Visibility, enabled = !data.loading && data.error.isEmpty(), onClick = show)
                        val verb = if (entry.set) "Replace" else "Set"
                        ServiceRow("$verb value", "Send a new value to Hermes.", enabled = data.error.isEmpty()) {
                            ui.secrets("$verb $name?", "Save this value on the gateway for @${ui.bot}.",
                                listOf(SecretField(name, "New value", setting = entry)), "Save to Hermes") { values ->
                                insist(entry.validValue(values.getValue(name)), "Check the new value.")
                                insist(ui.gateway.environmentKeys().singleOrNull { it.key == name } == entry, CHANGED)
                                val payload = obj("key" to name, "value" to values.getValue(name))
                                if (entry.primary && entry.category == "provider") payload.put("provider_setup", true)
                                try {
                                    ui.gateway.request("/api/env", "PUT", payload).accepted()
                                } finally {
                                    payload.remove("value")
                                }
                                insist(ui.gateway.environmentKeys().singleOrNull { it.key == name }?.set == true, UNCONFIRMED)
                                ui.done("Saved $name on the gateway.")
                            }
                        }
                    } else if (ui.demo) Hint("The demo shows key status without accepting credentials.")
                }
            }
            if (entry.editable && entry.set && !ui.demo) ServiceRow("Remove value", icon = Icons.Outlined.DeleteOutline,
                danger = true, enabled = data.error.isEmpty()) {
                ui.confirm("Remove $name?", "Services using this key for @${ui.bot} may stop working. You’ll need a new value to restore them.", "Remove", true) {
                    if (name == "COMPOSIO_API_KEY") insist(ui.gateway.servers().none { it.name == "composio" },
                        "Revoke this Bot’s access in Composio first.")
                    insist(ui.gateway.environmentKeys().singleOrNull { it.key == name } == entry, CHANGED)
                    ui.gateway.request("/api/env", "DELETE", obj("key" to name)).accepted()
                    insist(ui.gateway.environmentKeys().none { it.key == name && it.set }, UNCONFIRMED)
                    ui.done("Removed the value.", back = true)
                }
            }
        }
    }
}

internal data class SettingField(
    val key: String, val label: String, val kind: String, val value: String, val description: String = "",
    val options: List<String> = emptyList(), val required: Boolean = false, val whole: Boolean = false,
    val min: Double? = null, val max: Double? = null, val editable: Boolean = true,
) {
    fun parse(text: String): Any? {
        if (!editable || (required && text.isBlank()) || text.contains('\u0000') || text.length > 64000 ||
            masked(text) != text || text.contains("\${")) return null
        if (key == VARIABLE_NAMES) {
            if (kind != "list") return null
            return JSONArray(text.lines().map { it.trim() }.filter(String::isNotEmpty)).takeIf(::publicVariableNames)
        }
        if (key == "agent.reasoning_effort" && options.isNotEmpty() && text !in options) return null
        if (key == TOOL_ENFORCEMENT && kind in setOf("string", "text", "select", "enum")) {
            if (options.isNotEmpty() && text !in options) return null
            return if (text == "auto") text else text.toBooleanStrictOrNull()
        }
        return when (kind) {
            "boolean" -> text.toBooleanStrictOrNull()
            "integer", "number" -> {
                val num = text.trim().toDoubleOrNull()?.takeIf { it.isFinite() } ?: return null
                if ((min != null && num < min) || (max != null && num > max)) return null
                if (whole || kind == "integer") text.trim().toLongOrNull() else num
            }
            "select", "enum" -> text.takeIf { it in options }
            "list" -> JSONArray(text.lines().map { it.trim() }.filter(String::isNotEmpty))
            "string", "text" -> text
            else -> null
        }
    }
}

internal fun fieldString(v: Any?): String? = when (v) {
    null, JSONObject.NULL -> ""
    is String -> v.takeIf { it.length <= 64000 && masked(it) == it && !it.contains('\u0000') }
    is Boolean, is Number -> v.toString()
    is JSONArray -> {
        val entries = (0 until v.length()).map { v.opt(it) }
        if (entries.all { it is String && !it.contains('\n') && masked(it) == it }) entries.joinToString("\n") else null
    }
    else -> null
}

@Composable
internal fun EditField(field: SettingField, draft: String, change: (String) -> Unit) {
    if (!field.editable) {
        ServiceRow(field.label, draft.ifEmpty { "Not set" }, status = field.description)
        return
    }
    if (field.key == "model_context_length") {
        Field(field.label, draft, hint = field.description, limit = 32, change = change)
        return
    }
    when (field.kind) {
        "boolean" -> SwitchRow(field.label, draft == "true", field.description, field.editable) { change(it.toString()) }
        "enum", "select" -> {
            MenuRow(field.label, draft, field.options, { it.ifEmpty { "Automatic" } }, change)
            if (field.description.isNotEmpty()) Hint(field.description)
        }
        else -> {
            Field(field.label, draft, if (field.kind == "list" || field.kind == "text") 4 else 1,
                enabled = field.editable, number = field.kind in listOf("integer", "number"),
                hint = details(field.description, if (field.kind == "list") "One value per line" else null),
                limit = 64000, change = change)
            if (field.parse(draft) == null && field.editable) {
                val numeric = field.kind in listOf("number", "integer")
                Hint(if (numeric) details(if (field.whole) "Enter a whole number" else "Enter a number",
                    field.min?.let { "Minimum $it" }, field.max?.let { "Maximum $it" })
                    else "Check the value. Keep private keys and passwords out of this field.", true)
            }
        }
    }
}
