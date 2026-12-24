package com.hqbot.android.clawchannels

import org.json.JSONObject

internal data class ChannelFact(val label: String, val value: String)

internal data class ChannelSettings(
    val channel: List<ChannelFact>,
    val overrides: List<ChannelFact>,
    val available: List<String>,
    val valid: Boolean?,
    val schemaUnavailable: Boolean,
)

internal data class ChannelSchema(
    val known: Set<String> = emptySet(),
    val hidden: Set<String> = emptySet(),
    val hiddenOverrides: Set<String> = emptySet(),
    val unavailable: Boolean = false,
)

private fun switch(raw: Any?): String? = when (raw) {
    true -> "On"
    false -> "Off"
    else -> null
}

private fun limit(raw: Any?): String? = (raw as? Number)?.toDouble()
    ?.takeIf { it in 0.0..1_000_000.0 && it % 1.0 == 0.0 }?.toInt()?.toString()

private class Setting(val key: String, val label: String, val format: (Any?) -> String?)

// Use local words even for schema descriptions and choices. Never enumerate config keys,
// recipients, allowlists, account names, destinations or examples from plugin data.
private val settings = listOf(
    Setting("enabled", "Enabled", ::switch),
    Setting("mode", "Connection mode", ::connectionMode),
    Setting("dmPolicy", "Direct messages", ::messagePolicy),
    Setting("groupPolicy", "Groups") { if (it == "pairing") null else messagePolicy(it) },
    Setting("requireMention", "Require a mention", ::switch),
    Setting("linkPreview", "Link previews", ::switch),
    Setting("streaming", "Streaming") {
        when (it) {
            "off" -> "Off"
            "partial" -> "Partial"
            "block" -> "By block"
            "progress" -> "Progress"
            else -> switch(it)
        }
    },
    Setting("replyToMode", "Reply to messages") {
        when (it) {
            "off" -> "Off"
            "first" -> "First message"
            "all" -> "All messages"
            else -> null
        }
    },
    Setting("historyLimit", "History limit", ::limit),
    Setting("dmHistoryLimit", "Direct message history limit", ::limit),
    Setting("textChunkLimit", "Message length limit", ::limit),
    Setting("mediaMaxMb", "Media limit") { limit(it)?.let { n -> "$n MB" } },
)

private fun JSONObject.hiddenSetting() = !visible() || optJSONObject("hint")?.visible() == false ||
    optJSONObject("schema")?.visible() == false

internal fun ChannelOwner.schema(reply: JSONObject, channel: String): ChannelSchema {
    verifyReply(reply)
    validReply(channelKey(channel) == channel && reply.agrees("path", "channels.$channel") &&
        !reply.hiddenSetting() && reply.optJSONObject("schema")?.hiddenSetting() != true)
    val known = mutableSetOf<String>()
    val hidden = mutableSetOf<String>()
    val hiddenOverrides = mutableSetOf<String>()
    val properties = reply.optJSONObject("schema")?.optJSONObject("properties")
    val children = reply.optJSONArray("children")
    validReply((children?.length() ?: 0) <= 512)
    fun inspect(key: String, item: JSONObject) {
        if (item.hiddenSetting()) hidden.add(key) else known.add(key)
        if (key == "accounts") {
            val rules = (item.optJSONObject("schema") ?: item).optJSONObject("additionalProperties") ?: return
            if (rules.hiddenSetting()) hidden.add(key)
            val fields = rules.optJSONObject("properties") ?: return
            for (field in settings) {
                if (fields.optJSONObject(field.key)?.hiddenSetting() == true) hiddenOverrides.add(field.key)
            }
        }
    }
    for (key in settings.map { it.key } + "accounts") {
        properties?.optJSONObject(key)?.let { inspect(key, it) }
    }
    if (children != null) {
        for (i in 0 until children.length()) {
            val item = children.optJSONObject(i) ?: continue
            val key = item.opt("key") as? String ?: continue
            if (key == "accounts" || settings.any { it.key == key }) inspect(key, item)
        }
    }
    return ChannelSchema(known - hidden, hidden, hiddenOverrides)
}

private fun JSONObject.section(key: String): JSONObject? {
    if (isNull(key)) return null
    return publicObject(key) ?: throw BadChannelReply()
}

private fun JSONObject?.listed(hidden: Set<String>): List<ChannelFact> {
    if (this == null) return emptyList()
    return settings.mapNotNull { field ->
        if (field.key in hidden) return@mapNotNull null
        field.format(opt(field.key))?.let { ChannelFact(field.label, it) }
    }
}

internal fun ChannelOwner.configuration(
    reply: JSONObject,
    channel: String,
    accountId: String?,
    schema: ChannelSchema = ChannelSchema(),
): ChannelSettings {
    verifyReply(reply)
    validReply(channelKey(channel) == channel && (accountId == null || channelKey(accountId) == accountId))
    // Match OpenClawConfigPatcher. A present but concealed layer must never fall through.
    val layer = listOf("sourceConfig", "resolved", "config").firstOrNull { !reply.isNull(it) }
    validReply(layer != null || reply.opt("exists") == false)
    val source = layer?.let { reply.section(it) }
    val selected = source?.section("channels")?.section(channel)
    if (selected != null) {
        verifyOwner(selected, envelope = false)
        validReply(selected.agrees("channel", channel) && selected.agrees("channelId", channel))
    }
    val account = if (accountId != null && "accounts" !in schema.hidden) {
        selected?.section("accounts")?.section(accountId)
    } else null
    if (account != null) {
        verifyOwner(account, envelope = false)
        val key = accountId ?: throw BadChannelReply()
        validReply(account.agrees("accountId", key) && account.agrees("id", key) &&
            account.agrees("channel", channel) && account.agrees("channelId", channel))
    }
    val facts = selected.listed(schema.hidden)
    val available = settings.filter { field ->
        field.key in schema.known && field.key !in schema.hidden && facts.none { it.label == field.label }
    }.map { it.label }
    val overrides = account.listed(schema.hidden + schema.hiddenOverrides)
    return ChannelSettings(facts, overrides, available, reply.opt("valid") as? Boolean, schema.unavailable)
}
