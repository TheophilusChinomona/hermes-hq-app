package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import org.json.JSONObject

internal const val HOOKS = "/api/webhooks"
internal val deliveryChoices = linkedMapOf("log" to "Gateway log", "telegram" to "Telegram", "discord" to "Discord",
    "slack" to "Slack", "email" to "Email", "signal" to "Signal", "sms" to "SMS", "whatsapp" to "WhatsApp",
    "matrix" to "Matrix", "mattermost" to "Mattermost", "bluebubbles" to "BlueBubbles", "qqbot" to "QQ Bot")
internal val signatureChoices = linkedMapOf("generic" to "Generic", "github" to "GitHub", "gitlab" to "GitLab", "linear" to "Linear")
internal fun webhookName(name: String) = Regex("[a-z0-9][a-z0-9_-]{0,99}").matches(name)
internal fun validDestination(target: String, destination: String): Boolean {
    if (target !in deliveryChoices || destination.length > 160) return false
    return when (target) {
        "log" -> destination.isEmpty()
        "email" -> Regex("[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]+[.][a-zA-Z]{2,63}").matches(destination)
        else -> Regex("[-+A-Za-z0-9_@.!:#]{1,160}").matches(destination)
    }
}
private fun safeField(s: String, limit: Int) = s.length <= limit && !s.contains('\u0000') && !s.contains("\${") && masked(s) == s
private fun receiverUrl(url: String): String {
    val parsed = httpsLink(url) ?: return ""
    if (parsed.rawFragment != null || parsed.rawQuery != null || publicText(url) != url) return ""
    return url
}

internal data class Hook(
    val name: String, val url: String, val description: String, val signed: Boolean, val signature: String,
    val enabled: Boolean, val deliver: String, val destination: String, val direct: Boolean, val events: List<String>,
    val skills: List<String>, val prompt: String, val editable: Boolean,
) {
    val summary get() = details(events.joinToString().ifEmpty { "All events" }, deliveryChoices[deliver] ?: human(deliver))
}
internal data class HookList(val enabled: Boolean, val url: String, val editable: Boolean, val rows: List<Hook>, val revision: String)
internal fun hookList(data: JSONObject): HookList {
    insist(data.opt("enabled") is Boolean)
    val rows = data.rows("subscriptions", true)
    val items = rows.mapNotNull { row ->
        val name = row.id("name").takeIf(::webhookName) ?: return@mapNotNull null
        val destination = row.text("deliver_chat_id", 160).ifEmpty { row.nested("deliver_extra").text("chat_id", 160) }
        Hook(name, receiverUrl(row.raw("url")), row.text("description", 300), row.flag("secret_set"), row.text("signature", 32),
            row.flag("enabled", true), row.text("deliver", 80).ifEmpty { "log" }, destination, row.flag("deliver_only"),
            row.labels("events").take(200), row.labels("skills").take(20), row.text("prompt", 16000),
            data.editable() && row.editable() && rows.count { it.id("name") == name } == 1)
    }.distinctBy { it.name }
    return HookList(data.flag("enabled"), receiverUrl(data.raw("base_url")), data.editable() &&
        items.size == data.optJSONArray("subscriptions")?.length(), items, data.id("revision").ifEmpty { data.id("signature") })
}

internal data class HookForm(
    val name: String = "", val description: String = "", val signature: String = "generic", val events: String = "",
    val prompt: String = "", val skills: String = "", val deliver: String = "log", val destination: String = "",
    val direct: Boolean = false,
) {
    val id get() = name.trim().lowercase().replace(Regex("\\s+"), "-")
    val target get() = destination.trim()
    val eventNames get() = splitList(events)
    val skillNames get() = splitList(skills)
    fun validation(list: HookList): String? = when {
        !list.enabled || !list.editable -> "The webhook receiver is unavailable."
        !webhookName(id) -> "Start with a letter or number. Use up to 100 letters, numbers, hyphens or underscores."
        list.rows.any { it.name == id } -> "Choose a unique route name."
        signature !in signatureChoices -> "Choose a supported signature."
        !safeField(description, 300) || !safeField(prompt, 16000) -> "Keep passwords and keys out of the route details."
        eventNames.size >= 200 || eventNames.any { !safeField(it, 160) } -> "Use up to 199 events, each at most 160 characters."
        skillNames.size > 20 || skillNames.any { !Regex("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}").matches(it) || !safeField(it, 100) } ->
            "Use up to 20 skill names. Each must start with a letter or number."
        !validDestination(deliver, target) || !safeField(target, 160) -> "Provide a valid fixed destination."
        direct && (prompt.isBlank() || deliver == "log" || skillNames.isNotEmpty()) -> "Direct delivery needs a message and a destination with no skills."
        else -> null
    }
    fun payload(list: HookList, secret: String?): JSONObject {
        insist(validation(list) == null && (secret == null || secret.isNotBlank() && secret.length <= 4096 && secret.none { it < ' ' }),
            "Review the route details and signing secret.")
        return obj("name" to id, "description" to description.trim(), "events" to eventNames, "skills" to skillNames,
            "prompt" to prompt, "deliver" to deliver, "deliver_only" to direct, "deliver_chat_id" to target.ifEmpty { null },
            "signature" to signature, "secret" to secret?.trim())
    }
}
internal suspend fun ServiceGateway.hooks() = hookList(request(HOOKS))
internal suspend fun ServiceGateway.updateHook(before: HookList, row: Hook, enabled: Boolean?) {
    insist(before.editable && row.editable && before.rows.singleOrNull { it.name == row.name } == row &&
        (enabled != true || before.enabled && row.signed) && before == hooks(), CHANGED)
    val path = "$HOOKS/${segment(row.name)}"
    if (enabled == null) request(path, "DELETE").accepted(true)
    else request("$path/enabled", "PUT", obj("enabled" to enabled)).accepted(true)
    val after = hooks().rows.singleOrNull { it.name == row.name }
    insist(if (enabled == null) after == null else after?.enabled == enabled, UNCONFIRMED)
}

@Composable
internal fun Webhooks(ui: ServiceUi) {
    val data = readService(ui) { hooks() }
    val list = data.value
    val options = listOf("All", "On", "Off", "Unsigned")
    val tab = ui.page.choice("section", options)
    val rows = list?.rows.orEmpty().filter {
        matches(ui.page.query, it.name, it.description, it.summary, it.destination) &&
            when (tab) { "On" -> it.enabled; "Off" -> !it.enabled; "Unsigned" -> !it.signed; else -> true }
    }
    ServiceList(ui, "Search webhook routes", controls = { Filters(ui, options) }) {
        feedback(data, "Checking the receiver…")
        if (list != null) {
            section("Receiver") {
                ServiceRow(if (list.enabled) "Receiving events" else "Receiver off", list.url, Icons.Outlined.Hub)
                when {
                    !list.editable -> Hint("Review these routes on the gateway. Some settings are managed or unavailable.")
                    !list.enabled -> Action("Enable receiver", !data.loading && data.error.isEmpty()) {
                        val live = list.rows.filter { it.enabled }
                        val risk = if (live.any { !it.signed }) " This includes unsigned routes." else ""
                        ui.confirm("Enable webhook receiver?", "Start accepting events for @${ui.bot}. This may restart the gateway and activate ${live.size} existing routes.$risk", "Enable") {
                            insist(ui.gateway.hooks() == list, CHANGED)
                            val result = ui.gateway.request("$HOOKS/enable", "POST", obj()).accepted()
                            insist(ui.gateway.hooks().enabled || result.flag("needs_restart") || result.flag("restart_started"), UNCONFIRMED)
                            ui.done(details("Receiver setup saved.", restartNote(result)))
                        }
                    }
                    ui.demo -> Hint("Manage the sample routes below. Creating a live route requires a signing secret.")
                    else -> ServiceRow("New webhook", "New routes start listening immediately.", Icons.Outlined.Add,
                        enabled = !data.loading && data.error.isEmpty()) { ui.open("New webhook") { NewHook(it, list) } }
                }
            }
            entries("Routes · ${rows.size}", rows) { hook ->
                ServiceRow(hook.name, hook.summary, if (hook.signed) Icons.Outlined.Lock else Icons.Outlined.LockOpen,
                    details(if (hook.enabled) "On" else "Off", if (hook.signed) "Signed" else "Unsigned"), danger = !hook.signed) {
                    ui.open(hook.name) { HookDetail(it, hook.name) }
                }
            }
            if (rows.isEmpty()) item { Hint(if (list.rows.isEmpty()) "No webhook routes yet." else "No routes match these filters.") }
        }
    }
}

@Composable
private fun HookDetail(ui: ServiceUi, name: String) {
    val data = readService(ui, name) { hooks() }
    val list = data.value
    val row = list?.rows?.singleOrNull { it.name == name }
    ServiceList(ui) {
        feedback(data)
        if (list != null && row == null) item { Hint("This webhook is no longer listed.") }
        if (list != null && row != null) {
            val editable = row.editable && list.editable && data.error.isEmpty() && !data.loading
            section("Webhook") {
                ServiceRow(row.name, row.description, Icons.Outlined.Hub,
                    if (row.signed) details("Signed", signatureChoices[row.signature]) else "Unsigned")
                if (row.url.isNotEmpty()) androidx.compose.foundation.text.selection.SelectionContainer {
                    ServiceRow("Endpoint", row.url)
                }
                SwitchRow("Enabled", row.enabled, "Accept events when the receiver is running.",
                    editable && (row.enabled || list.enabled && row.signed)) { on ->
                    val verb = if (on) "Enable" else "Disable"
                    val effect = if (on) "Events can trigger this route immediately." else "Stop accepting events on this route."
                    ui.confirm("$verb ${row.name}?", "@${ui.bot} · ${row.summary}\n\n$effect", verb, !on) {
                        ui.gateway.updateHook(list, row, on)
                        ui.done(if (on) "Webhook enabled." else "Webhook disabled.")
                    }
                }
                if (!row.signed) Hint("Unsigned routes can’t be enabled here. Use a new signed route.", true)
                if (!list.enabled) Hint("The gateway receiver is off.")
            }
            section("Delivery") {
                ServiceRow("Events", row.events.joinToString().ifEmpty { "All events" })
                ServiceRow(if (row.direct) "Direct delivery" else "Bot response", details(deliveryChoices[row.deliver] ?: human(row.deliver), row.destination))
                if (row.skills.isNotEmpty()) ServiceRow("Skills", row.skills.joinToString())
                if (row.prompt.isNotEmpty()) ServiceRow(if (row.direct) "Message" else "Prompt", row.prompt)
            }
            if (editable) section("Manage") {
                ServiceRow("Delete webhook", "Stops delivery and deletes the route.", Icons.Outlined.DeleteOutline, danger = true) {
                    ui.confirm("Delete ${row.name}?", "Delete this route and its signing secret from @${ui.bot}. Senders will stop working.", "Delete", true) {
                        ui.gateway.updateHook(list, row, null)
                        ui.done("Webhook deleted.", back = true)
                    }
                }
            }
        }
    }
}

@Composable
private fun NewHook(ui: ServiceUi, list: HookList) {
    var form by remember { mutableStateOf(HookForm()) }
    val owner = ui.page
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    var generated by remember { mutableStateOf(true) }
    var receipt by remember { mutableStateOf<WebhookReceipt?>(null) }
    var epoch by remember { mutableLongStateOf(0L) }
    DisposableEffect(owner, lifecycle) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_PAUSE) epoch++
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); epoch++; receipt?.close() }
    }
    receipt?.let { issued ->
        CreatedHookDialog(issued, ui) { message ->
            receipt = null
            if (ui.page === owner) ui.done(message, back = true)
        }
    }
    val value = form
    val reason = value.validation(list)
    ProtectEdits(ui, value != HookForm() && receipt == null) { form = HookForm() }
    ServiceList(ui, refresh = false) {
        section("Route") {
            Field("Name", value.name, hint = value.id.takeIf { it != value.name }.orEmpty(), limit = 100) { form = form.copy(name = it) }
            Field("Description (optional)", value.description, limit = 300) { form = form.copy(description = it) }
            MenuRow("Signature", value.signature, signatureChoices.keys.toList(), { signatureChoices.getValue(it) }) { form = form.copy(signature = it) }
            Field("Events", value.events, lines = 2, hint = "Separate with commas. Leave blank for all events.") { form = form.copy(events = it) }
        }
        section("Delivery") {
            MenuRow("Send to", value.deliver, deliveryChoices.keys.toList(), { deliveryChoices.getValue(it) }) {
                form = form.copy(deliver = it, destination = "", direct = it != "log" && form.direct)
            }
            if (value.deliver != "log") {
                Field(if (value.deliver == "email") "Email address" else "Destination ID", value.destination, limit = 160) {
                    form = form.copy(destination = it)
                }
                SwitchRow("Direct delivery", value.direct, "Send the message without asking the Bot to run skills.",
                    enabled = value.skillNames.isEmpty()) { form = form.copy(direct = it) }
            }
            if (!value.direct) Field("Skills (optional)", value.skills, hint = "Separate names with commas.") { form = form.copy(skills = it) }
            Field(if (value.direct) "Message" else "Prompt (optional)", value.prompt, lines = 4, limit = 16000) { form = form.copy(prompt = it) }
        }
        section("Activate") {
            if (reason != null) Hint(reason, error = value.name.isNotEmpty())
            SwitchRow("Generate signing secret", generated, if (generated)
                "The gateway issues a new secret. Copy it once after creation." else
                "Enter the signing secret used by the sender during review.") { generated = it }
            Action("Review webhook", enabled = reason == null && receipt == null && ui.gateway.writable) {
                val scope = epoch
                val summary = details(value.eventNames.joinToString().ifEmpty { "All events" }, deliveryChoices[value.deliver], value.target)
                val title = "Activate " + value.id + "?"
                val detail = "@" + ui.bot + " · " + summary + "\n\nIncoming events can trigger this route immediately."
                suspend fun create(supplied: String?) {
                    val result = ui.gateway.createHook(list, value, supplied, {
                        owner === ui.page && epoch == scope && lifecycle.currentState == androidx.lifecycle.Lifecycle.State.RESUMED
                    }, android.os.SystemClock::elapsedRealtime)
                    when {
                        result != null -> receipt = result
                        supplied == null -> ui.done("Route created. The gateway didn’t return a signing secret. Review it before connecting a sender.", back = true)
                        else -> ui.done("Webhook created and enabled.", back = true)
                    }
                }
                if (generated) ui.confirm(title, detail + " The gateway will generate a signing secret.",
                    "Create and enable") { create(null) }
                else ui.secrets(title, detail + " The signing secret will be saved on the gateway.",
                    listOf(SecretField("secret", "Signing secret")), "Create and enable") { create(it.getValue("secret")) }
            }
        }
    }
}
