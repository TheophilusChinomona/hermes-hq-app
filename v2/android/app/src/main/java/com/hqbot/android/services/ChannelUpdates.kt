package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.staticCompositionLocalOf
import org.json.JSONObject

internal enum class ChannelFollowUp { NONE, FIELDS, RESTART, VERIFY }
internal data class ChannelChange(val followUp: ChannelFollowUp, val message: String)

/** A recent live result takes priority over the legacy multiplexer hint. Ignore
 * adapter error strings since they can quote platform configuration values. */
internal fun channelChange(profile: String, receipt: JSONObject, channel: Channel): ChannelChange {
    val live = receipt.optJSONObject("live")
    val applied = if (live == null) receipt.opt("hot_served") else live.opt("applied")
    val state = live?.raw("state")?.trim()?.lowercase()
    return when {
        state == "not_configured" || (!channel.ready && channel.enabled) ->
            ChannelChange(ChannelFollowUp.FIELDS, "Saved. Add the required settings to finish setup.")
        receipt.flag("restart_started") -> ChannelChange(ChannelFollowUp.NONE, "Saved. The gateway is restarting.")
        applied == true -> ChannelChange(ChannelFollowUp.NONE, "Updated " + channel.title + " on @" + profile + ".")
        receipt.opt("needs_restart") == false -> ChannelChange(ChannelFollowUp.NONE, "Channel settings saved.")
        applied == false || receipt.flag("needs_restart") || channel.status == "Restart needed" ->
            ChannelChange(ChannelFollowUp.RESTART, "Saved. Restart the gateway to apply this change.")
        else -> ChannelChange(ChannelFollowUp.VERIFY, "Saved. Check the connection to see if the change is active.")
    }
}

internal fun JSONObject.telegramName(): String? {
    if (isNull("bot_username")) return null
    val name = raw("bot_username").trim().removePrefix("@")
    insist(name.matches(Regex("[a-zA-Z0-9_]{1,64}")), UNCONFIRMED)
    return name.lowercase()
}

internal fun verifyTelegram(ready: TelegramOwner, reply: JSONObject, channel: Channel?) {
    insist(reply.flag("ok") && (reply.isNull("platform") || reply.id("platform") == "telegram"), UNCONFIRMED)
    insist(channel != null && channel.id == "telegram" && channel.enabled && channel.configured &&
        !channel.shared && channel.ready, UNCONFIRMED)
    val reviewed = ready.bot.removePrefix("@").lowercase()
    // Older platform lists omit usernames. The apply receipt includes the linked name.
    val observed = listOfNotNull(reply.telegramName(), channel?.botUsername)
    insist(observed.isNotEmpty() && observed.all { it == reviewed }, UNCONFIRMED)
}

internal typealias ChannelMaintenance = @Composable (ServiceUi) -> Unit
internal val LocalChannelMaintenance = staticCompositionLocalOf<ChannelMaintenance?> { null }

/** Only for the open Bot. Never carry a restart prompt to another Bot. */
internal class ChannelChanges {
    private val notices = mutableStateMapOf<String, ChannelFollowUp>()
    fun record(id: String, result: ChannelChange) {
        if (result.followUp == ChannelFollowUp.NONE) notices.remove(id)
        else notices[id] = result.followUp
    }
    fun needsFields(id: String) = notices[id] == ChannelFollowUp.FIELDS
    fun needsRestart(id: String?) = if (id == null) ChannelFollowUp.RESTART in notices.values
        else notices[id] == ChannelFollowUp.RESTART
    fun restarted() {
        notices.filterValues { it == ChannelFollowUp.RESTART }.keys.forEach { notices.remove(it) }
    }
}

internal fun ServiceUi.channelSaved(id: String, change: ChannelChange, back: Boolean = false) {
    channels.record(id, change)
    done(change.message, back = back)
}

@Composable
internal fun ChannelRestart(ui: ServiceUi, id: String? = null) {
    val maintenance = LocalChannelMaintenance.current ?: return
    if (!ui.gateway.writable || !ui.channels.needsRestart(id)) return
    ServiceRow("Gateway maintenance", "Review a restart for @" + ui.bot + " to apply the saved changes.",
        Icons.Outlined.RestartAlt, enabled = !ui.busy) {
        ui.open("Gateway maintenance") { maintenance(it) }
    }
}
