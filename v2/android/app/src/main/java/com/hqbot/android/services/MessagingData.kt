package com.hqbot.android.services

import org.json.JSONObject

internal const val CHANNELS = "/api/messaging/platforms"
internal const val TELEGRAM = "/api/messaging/telegram/onboarding"
internal const val PAIRING = "/api/pairing"
internal fun platformName(id: String) = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,79}").matches(id)

internal data class ChannelField(
    val key: String, val label: String, val description: String, val present: Boolean, val password: Boolean,
    val required: Boolean, val advanced: Boolean, val editable: Boolean,
)
internal data class Channel(
    val id: String, val title: String, val detail: String, val configured: Boolean, val enabled: Boolean,
    val shared: Boolean, val editable: Boolean, val status: String, val rank: Int, val docs: String,
    val fields: List<ChannelField>,
    val botUsername: String? = null,
) {
    val ready get() = fields.none { it.required && !it.present }
}
internal data class ChannelOffer(
    val name: String, val title: String, val summary: String, val badge: String, val disclosure: String,
    val blocked: Boolean, val reason: String,
)
internal data class Channels(val signature: String, val rows: List<Channel>, val offers: List<ChannelOffer>)

internal fun channelsFrom(data: JSONObject): Channels {
    val platforms = data.rows("platforms", true)
    val rows = platforms.mapNotNull { row ->
        val id = row.id("id").takeIf(::platformName) ?: return@mapNotNull null
        val listed = row.rows("env_vars")
        val fields = listed.mapNotNull field@{ info ->
            val key = info.id("key").takeIf(::envName) ?: return@field null
            ChannelField(key, info.text("prompt", 180).ifEmpty { key }, info.text("description").ifEmpty { info.text("help") },
                info.flag("is_set"), info.flag("is_password", true) || sensitiveName(key),
                info.flag("required"), info.flag("advanced"), info.editable())
        }.distinctBy { it.key }
        val enabled = row.flag("enabled")
        val configured = row.flag("configured")
        val state = row.text("state").lowercase()
        val (status, rank) = when {
            !configured -> "Needs setup" to 1
            !enabled -> "Off" to 3
            row.raw("error_message").isNotBlank() -> "Connection error" to 0
            state == "startup_failed" -> "Startup failed" to 0
            !row.flag("gateway_running") -> "Not running" to 1
            state == "connected" -> "Connected" to 2
            state == "fatal" -> "Error" to 0
            state == "pending_restart" && !row.isNull("updated_at") -> "Restart needed" to 1
            state in listOf("status_unknown", "", "pending_restart") -> "Status unknown" to 1
            else -> human(state) to 1
        }
        val shared = row.flag("relay_exclusive")
        val editable = data.editable() && row.editable() && !shared && row.optJSONArray("env_vars") != null &&
            fields.size == row.optJSONArray("env_vars")?.length() && platforms.count { it.id("id") == id } == 1
        Channel(id, row.text("name").ifEmpty { human(id) }, row.text("description"), configured, enabled, shared, editable,
            status, rank, row.raw("docs_url").takeIf { httpsLink(it) != null }.orEmpty(), fields,
            if (id == "telegram") row.telegramName() else null)
    }.distinctBy { it.id }.sortedWith(compareBy<Channel> { it.rank }.thenBy { it.title })
    val offers = data.rows("available").mapNotNull { row ->
        val id = row.id("name").takeIf(::platformName) ?: return@mapNotNull null
        ChannelOffer(id, row.text("title").ifEmpty { human(id) }, row.text("summary"), row.text("badge"),
            row.text("disclosure"), !data.editable() || !row.editable() || row.flag("blocked") ||
                row.raw("blocked").isNotBlank() || rows.any { it.id == id }, row.text("blocked_reason"))
    }.distinctBy { it.name }
    return Channels(data.id("signature"), rows, offers)
}
private fun ServiceGateway.ownedReply(data: JSONObject): JSONObject {
    for (key in listOf("profile", "profile_id")) {
        insist(data.isNull(key) || data.id(key) == profile, UNCONFIRMED)
    }
    return data.accepted()
}

internal suspend fun ServiceGateway.channels() = channelsFrom(ownedReply(request(CHANNELS)))
internal suspend fun ServiceGateway.checkChannel(before: Channels, channel: Channel) {
    val fresh = channels()
    insist(channel.editable && before.signature == fresh.signature && fresh.rows.singleOrNull { it.id == channel.id } == channel, CHANGED)
}

internal suspend fun ServiceGateway.editChannel(
    before: Channels, channel: Channel, enabled: Boolean? = null, changes: Map<String, String> = emptyMap(),
    clear: List<String> = emptyList(),
): ChannelChange {
    insist(writable, CHANGED)
    val allowed = channel.fields.filter { it.editable }.map { it.key }
    insist((enabled != null || changes.isNotEmpty() || clear.isNotEmpty()) &&
        changes.keys.all { it in allowed && it !in clear } && changes.values.all { it.isNotBlank() && it.length <= 16384 &&
            !it.contains(Regex("[\\x00\\r\\n]")) } && clear.all { it in allowed } &&
        (enabled != true || channel.fields.all { !it.required || (it.present && it.key !in clear) || it.key in changes }),
        "Review the required channel fields first.")
    checkChannel(before, channel)
    insist(writable, CHANGED)
    val env = obj().apply { changes.forEach { (key, value) -> put(key, value) } }
    val reply = request("$CHANNELS/${segment(channel.id)}", "PUT",
        obj("profile" to profile, "enabled" to enabled, "env" to env, "clear_env" to clear)).accepted(true)
    ownedReply(reply)
    insist(reply.isNull("platform") || reply.id("platform") == channel.id, UNCONFIRMED)
    val after = channels().rows.singleOrNull { it.id == channel.id } ?: problem(UNCONFIRMED)
    insist(after.editable && (enabled == null || after.enabled == enabled) &&
        changes.keys.all { key -> after.fields.singleOrNull { it.key == key }?.present == true } &&
        clear.all { key -> after.fields.singleOrNull { it.key == key }?.present == false }, UNCONFIRMED)
    return channelChange(profile, reply, after)
}

internal data class PairingEntry(
    val platform: String, val user: String, val name: String, val pending: Boolean, val requestId: String,
    val approvedAt: String, val ageMinutes: Int?, val editable: Boolean,
) {
    fun sameRequest(other: PairingEntry) = copy(ageMinutes = null) == other.copy(ageMinutes = null)
    val title get() = name.ifEmpty { user }
}
internal fun pairingFrom(data: JSONObject): List<PairingEntry> = listOf(true, false).flatMap { pending ->
    val raw = data.rows(if (pending) "pending" else "approved", true)
    raw.mapNotNull { row ->
        val platform = row.id("platform").takeIf(::platformName) ?: return@mapNotNull null
        val user = row.id("user_id").takeIf { it.length <= 180 && it.isNotBlank() && publicText(it) == it && !it.contains("\${") }
            ?: return@mapNotNull null
        val ref = if (pending) row.id("request_id") else ""
        PairingEntry(platform, user, row.text("user_name", 180), pending, ref, row.id("approved_at"), row.count("age_minutes"),
            data.editable() && row.editable() && (!pending || ref.isNotEmpty() &&
                raw.count { it.id("platform").equals(platform, true) && it.id("request_id") == ref } == 1) &&
                raw.count { it.id("platform").equals(platform, true) && it.id("user_id") == user } == 1)
    }
}
internal suspend fun ServiceGateway.pairing(complete: Boolean = false): List<PairingEntry> {
    val data = ownedReply(request(PAIRING))
    val rows = pairingFrom(data)
    if (complete) {
        insist(rows.size == data.getJSONArray("pending").length() + data.getJSONArray("approved").length() &&
            !data.flag("truncated") && !data.flag("has_more") && !data.flag("partial"), UNCONFIRMED)
    }
    return rows
}

internal suspend fun ServiceGateway.changePairing(item: PairingEntry) {
    fun PairingEntry.matchesUser() = platform.equals(item.platform, true) && user == item.user
    insist(writable && item.editable, CHANGED)
    val reviewed = pairing(complete = true)
    insist(writable && reviewed.count { it.sameRequest(item) } == 1 &&
        (!item.pending || reviewed.none { !it.pending && it.matchesUser() }), CHANGED)
    val path = if (item.pending) "approve" else "revoke"
    val key = if (item.pending) "request_id" to item.requestId else "user_id" to item.user
    val result = ownedReply(request("$PAIRING/$path", "POST",
        obj("profile" to profile, "platform" to item.platform, key))).accepted(true)
    if (!result.isNull("user")) insist(result.nested("user").id("user_id") == item.user, UNCONFIRMED)
    val after = pairing(complete = true)
    insist(after.count { !it.pending && it.matchesUser() } == (if (item.pending) 1 else 0) &&
        (!item.pending || after.none {
            it.pending && it.platform.equals(item.platform, true) && (it.matchesUser() || it.requestId == item.requestId)
        }), UNCONFIRMED)
}

internal fun allowedTelegramUsers(input: String): List<String>? = input.split(Regex("[, \\n]+")).filter { it.isNotEmpty() }
    .distinct().takeIf { ids -> ids.isNotEmpty() && ids.all { Regex("[0-9]{1,20}").matches(it) } }
internal fun telegramURL(data: JSONObject): String? =
    safeTelegramLink(data.raw("deep_link").ifBlank { data.raw("qr_payload") })
internal fun restartNote(data: JSONObject) = when {
    data.flag("restart_started") -> "The gateway is restarting."
    data.flag("needs_restart") || data.raw("restart_error").isNotEmpty() -> "Restart the gateway to finish setup."
    else -> ""
}
