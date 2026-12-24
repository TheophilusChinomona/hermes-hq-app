package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*

private val channelTabs = listOf("Channels", "Needs attention", "Pairing", "Available")

internal fun openMessagingControl(ui: ServiceUi, key: String) {
    if (ui.nested || ui.busy) return
    when (key) {
        "telegramChannel" -> if (!ui.demo) ui.open("Telegram") { ChannelDetail(it, "telegram") }
        "channelPairing" -> ui.page.choices["section"] = "Pairing"
    }
}

@Composable
internal fun Messaging(ui: ServiceUi) {
    val layer = ui.page
    val tab = layer.choice("section", channelTabs)
    if (tab == "Pairing") {
        PairingList(ui)
        return
    }
    val data = readService(ui) { channels() }
    val catalog = data.value
    val rows = catalog?.rows.orEmpty().filter { channel ->
        (tab != "Needs attention" || channel.rank < 2) && matches(layer.query, channel.title, channel.id, channel.detail, channel.status)
    }
    val offers = catalog?.offers.orEmpty().filter { matches(layer.query, it.name, it.title, it.summary) }
    ServiceList(ui, "Search channels", controls = { Filters(ui, channelTabs) }) {
        feedback(data, "Checking channel status…")
        item { ChannelRestart(ui) }
        if (catalog != null) {
            if (tab == "Available") {
                entries("Install a channel", offers) { offer ->
                    ServiceRow(offer.title, offer.summary, Icons.Outlined.Extension,
                        if (offer.blocked) "Unavailable" else human(offer.badge)) {
                        ui.open(offer.title) { OfferDetail(it, catalog, offer) }
                    }
                }
                if (offers.isEmpty()) item { Hint("No additional channels are available for this search.") }
            } else {
                entries("For @${ui.bot} · ${rows.size}", rows) { channel ->
                    ServiceRow(channel.title, channel.detail, Icons.Outlined.ChatBubbleOutline,
                        details(channel.status, if (channel.shared) "Shared relay" else if (!channel.editable) "Managed" else ""),
                        danger = channel.rank == 0) {
                        ui.open(channel.title) { ChannelDetail(it, channel.id) }
                    }
                }
                if (rows.isEmpty()) item { Hint(if (tab == "Needs attention") "No channels need attention here." else "No matching channels.") }
                if (tab == "Channels" && layer.query.isEmpty()) section("Manage") {
                    ServiceRow("Pairing requests", "Review who can message @${ui.bot}.", Icons.Outlined.PeopleOutline) {
                        layer.choices["section"] = "Pairing"
                    }
                    if (offers.isNotEmpty()) ServiceRow("More channels", "Browse available integrations.", Icons.Outlined.Add) {
                        layer.choices["section"] = "Available"
                    }
                }
            }
        }
    }
}

@Composable
private fun OfferDetail(ui: ServiceUi, before: Channels, offer: ChannelOffer) {
    ServiceList(ui, refresh = false) {
        section("Messaging plugin") {
            ServiceRow(offer.title, offer.summary, Icons.Outlined.Extension, human(offer.badge))
            if (offer.disclosure.isNotEmpty()) Hint(offer.disclosure)
            if (offer.blocked) Hint(offer.reason.ifEmpty { "This gateway doesn’t allow this installation." })
            else Action("Install and enable") {
                ui.confirm("Install ${offer.title}?", "Run this plugin on @${ui.bot}’s gateway. It may receive messages and access channel data. ${offer.disclosure}", "Install and enable") {
                    val fresh = ui.gateway.channels()
                    insist(fresh.signature == before.signature && fresh.offers.singleOrNull { it.name == offer.name } == offer, CHANGED)
                    val result = ui.gateway.request("/api/messaging/catalog/${segment(offer.name)}/install", "POST", obj()).accepted(true)
                    val ids = result.strings("platforms") + offer.name
                    val after = ui.gateway.channels()
                    insist(after.rows.any { it.id in ids } || after.offers.none { it.name == offer.name }, UNCONFIRMED)
                    ui.done("Installed ${offer.title}. Open Channels to review setup.", back = true)
                }
            }
        }
    }
}

@Composable
private fun ChannelDetail(ui: ServiceUi, id: String) {
    val data = readService(ui, id) { channels() }
    val before = data.value
    val channel = before?.rows?.singleOrNull { it.id == id }
    val writable = ui.gateway.writable && data.error.isEmpty() && !data.loading && channel?.editable == true
    var advanced by remember { mutableStateOf(false) }
    ServiceList(ui) {
        feedback(data)
        if (before != null && channel == null) item { Hint("This channel is no longer listed. Return to Messaging.") }
        if (channel != null && before != null) {
            section("Status") {
                ServiceRow(channel.title, channel.detail, Icons.Outlined.ChatBubbleOutline, channel.status, danger = channel.rank == 0)
                SwitchRow("Enabled", channel.enabled, if (channel.enabled) "Accept messages on this channel." else "This channel is off.",
                    enabled = writable && (channel.ready || channel.enabled)) { on ->
                    val verb = if (on) "Enable" else "Disable"
                    val impact = if (on) "Allow this channel to deliver messages to @${ui.bot}." else "Stop receiving messages on this channel for @${ui.bot}."
                    ui.confirm("$verb ${channel.title}?", impact, verb, !on) {
                        ui.channelSaved(id, ui.gateway.editChannel(before, channel, enabled = on))
                    }
                }
                ChannelRestart(ui, id)
                when {
                    channel.shared -> Hint("This channel uses a shared relay. Manage it on the gateway.")
                    !channel.editable -> Hint("The gateway manages this channel.")
                    !channel.ready || ui.channels.needsFields(id) -> Hint("Set the required fields before enabling this channel.")
                }
                if (channel.docs.isNotEmpty() && !ui.demo) ServiceRow("Setup instructions", icon = Icons.Outlined.OpenInNew) { ui.website(channel.docs) }
                if (channel.configured && channel.editable) ServiceRow("Test connection", "Ask Hermes to contact the channel.", Icons.Outlined.NetworkCheck,
                    enabled = writable) {
                    ui.confirm("Test ${channel.title}?", "Use @${ui.bot}’s saved configuration to contact this platform.", "Test") {
                        ui.gateway.checkChannel(before, channel)
                        val result = ui.gateway.request("$CHANNELS/${segment(id)}/test", "POST", obj())
                        insist(result.flag("ok"), "The test failed. Review the channel configuration and gateway status.")
                        ui.done("The connection test passed.")
                    }
                }
                if (!ui.demo && id == "telegram" && channel.editable && !channel.configured && ui.gateway.writable) {
                    ServiceRow("Set up with Telegram", "Open Telegram, then choose who can message your Bot.", Icons.Outlined.PhoneAndroid, enabled = writable) {
                        ui.open("Set up Telegram") { TelegramSetup(it, before, channel) }
                    }
                }
                ServiceRow("Paired users", "Review pending requests and approved users.", Icons.Outlined.PeopleOutline) {
                    ui.open("${channel.title} pairing") { PairingList(it, id) }
                }
            }
            val visible = channel.fields.filter { advanced || !it.advanced || it.required }
            entries("Gateway settings", visible) { field ->
                val summary = details(field.description, if (field.required) "Required" else "Optional",
                    if (!field.editable) "Managed" else "")
                val action: (() -> Unit)? = if (!writable || !field.editable || ui.demo) null else ({
                    ui.open(field.label) { ChannelSetting(it, before, channel, field) }
                })
                ServiceRow(field.label, summary, if (field.password) Icons.Outlined.Key else Icons.Outlined.Tune,
                    if (field.present) "Configured" else "Not set", onClick = action)
            }
            if (channel.fields.any { it.advanced && !it.required }) item {
                Action(if (advanced) "Hide advanced options" else "Show advanced options") { advanced = !advanced }
            }
            if (ui.demo) item { Hint("You can test the sample connection and change access. This demo never accepts credentials.") }
        }
    }
}

@Composable
private fun ChannelSetting(ui: ServiceUi, before: Channels, channel: Channel, field: ChannelField) {
    ServiceList(ui, refresh = false) {
        section(channel.title) {
            ServiceRow(field.key, field.description, Icons.Outlined.Tune, if (field.present) "Configured" else "Not set")
            val verb = if (field.present) "Replace" else "Set"
            Action("$verb value") {
                ui.secrets("$verb ${field.label}?", "Save the new value for @${ui.bot}’s ${channel.title} channel on the gateway.",
                    listOf(SecretField(field.key, field.label)), "Save") { values ->
                    ui.channelSaved(channel.id, ui.gateway.editChannel(before, channel, changes = values), back = true)
                }
            }
            if (field.present) ServiceRow("Clear value", "This may interrupt delivery.", Icons.Outlined.DeleteOutline, danger = true) {
                ui.confirm("Clear ${field.label}?", "Remove this value from @${ui.bot}’s ${channel.title} settings. You’ll need to enter it again to restore it.", "Clear", true) {
                    ui.channelSaved(channel.id, ui.gateway.editChannel(before, channel, clear = listOf(field.key)), back = true)
                }
            }
        }
    }
}

@Composable
private fun PairingList(ui: ServiceUi, channel: String? = null) {
    val data = readService(ui, channel) { pairing() }
    val rows = data.value.orEmpty().filter {
        (channel == null || it.platform == channel) && matches(ui.page.query, it.name, it.user, it.platform)
    }
    ServiceList(ui, "Search people or channels", controls = { if (channel == null) Filters(ui, channelTabs) }) {
        feedback(data, "Checking access…")
        item { Hint("Only approve someone whose identity you’ve verified. Approved users can message @${ui.bot}.") }
        listOf(true, false).forEach { pending ->
            entries(if (pending) "Pending" else "Approved", rows.filter { it.pending == pending }) { person ->
                val age = if (pending) person.ageMinutes?.let { "$it min ago" } else null
                val verb = if (pending) "Approve" else "Revoke"
                ServiceRow(person.title, details(human(person.platform), person.user.takeIf { it != person.title }, age),
                    Icons.Outlined.PersonOutline, if (!person.editable) "Review on gateway" else verb,
                    enabled = ui.gateway.writable && person.editable && !data.loading && data.error.isEmpty()) {
                    val what = if (pending) "Allow this user to message @${ui.bot}." else "Stop this user from messaging @${ui.bot}."
                    ui.confirm("$verb ${person.title}?", "${human(person.platform)} · ${person.user}\n\n$what", verb, !pending) {
                        ui.gateway.changePairing(person)
                        ui.done(if (pending) "Access approved." else "Access revoked.")
                    }
                }
            }
        }
        if (data.value != null && rows.isEmpty()) item { Hint("No pairing requests or approvals match this view.") }
    }
}
