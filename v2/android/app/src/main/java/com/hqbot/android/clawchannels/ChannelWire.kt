package com.hqbot.android.clawchannels

import org.json.JSONArray
import org.json.JSONObject

private const val MAX_CHANNELS = 256
private const val MAX_ACCOUNTS = 2_000

private val names = mapOf(
    "telegram" to "Telegram", "discord" to "Discord", "slack" to "Slack", "whatsapp" to "WhatsApp",
    "googlechat" to "Google Chat", "signal" to "Signal", "imessage" to "iMessage", "nostr" to "Nostr",
)

private fun health(value: Any?) = when ((value as? String)?.takeIf { it.length <= 24 }?.lowercase()) {
    "ok", "healthy" -> "Healthy"
    "connected" -> "Connected"
    "running" -> "Running"
    "starting" -> "Starting"
    "pending" -> "Pending"
    "paused" -> "Paused"
    "disabled" -> "Disabled"
    "offline", "disconnected" -> "Disconnected"
    "unhealthy" -> "Unhealthy"
    "unavailable" -> "Unavailable"
    "error", "failed" -> "Error"
    "degraded" -> "Degraded"
    "warn", "warning" -> "Warning"
    "blocked" -> "Blocked"
    else -> null
}

private fun JSONObject.instant(key: String): Long? {
    val n = (opt(key) as? Number)?.toDouble() ?: return null
    if (!n.isFinite() || n % 1.0 != 0.0 || n < 1 || n > 253_402_300_799_999L) return null
    return if (n < 100_000_000_000L) n.toLong() * 1000 else n.toLong()
}

private fun JSONObject.facts() = ConnectionFacts(
    enabled = opt("enabled") as? Boolean,
    configured = opt("configured") as? Boolean,
    linked = opt("linked") as? Boolean,
    running = opt("running") as? Boolean,
    connected = opt("connected") as? Boolean,
    health = health(opt("healthState")),
    errorReported = !isNull("lastError") && opt("lastError") != "" && opt("lastError") != false,
    probePassed = publicObject("probe")?.opt("ok") as? Boolean,
    mode = connectionMode(opt("mode")),
    dmPolicy = messagePolicy(opt("dmPolicy")),
    lastInbound = instant("lastInboundAt"),
    lastOutbound = instant("lastOutboundAt"),
    lastConnected = instant("lastConnectedAt"),
    lastProbe = instant("lastProbeAt"),
)

private fun ConnectionFacts.problems(): Set<ChannelIssue> = buildSet {
    if (probePassed == false) add(ChannelIssue.Check)
    if (health == "Disconnected") add(ChannelIssue.Offline)
    if (health == "Blocked") add(ChannelIssue.Access)
    if (needsAttention && isEmpty()) add(ChannelIssue.Service)
}

private fun issueKind(raw: Any?) = when (raw) {
    "config", "configuration", "setup", "not-configured" -> ChannelIssue.Setup
    "auth", "permission", "permissions", "forbidden" -> ChannelIssue.Access
    "connection", "offline", "disconnected", "network" -> ChannelIssue.Offline
    "timeout", "timed-out" -> ChannelIssue.Timeout
    "probe" -> ChannelIssue.Check
    else -> ChannelIssue.Service
}

private fun JSONObject.rows(key: String, limit: Int): JSONArray {
    if (isNull(key)) return JSONArray()
    val rows = optJSONArray(key) ?: throw BadChannelReply()
    validReply(rows.length() <= limit)
    return rows
}

private fun JSONObject.directory(key: String): JSONObject {
    if (isNull(key)) return JSONObject()
    val values = publicObject(key) ?: throw BadChannelReply()
    validReply(values.length() <= MAX_CHANNELS)
    return values
}

private fun JSONObject.belongsTo(id: String) = agrees("channel", id) && agrees("channelId", id)

private data class Problem(val channel: String?, val account: String?, val issue: ChannelIssue)

/** Project an authenticated channels.status response without retaining the wire document. */
internal fun ChannelOwner.status(payload: JSONObject): ChannelSnapshot {
    verifyReply(payload)
    validReply(listOf("channelOrder", "channels", "channelAccounts", "channelMeta").any { !payload.isNull(it) })
    val order = payload.rows("channelOrder", MAX_CHANNELS)
    val summaries = payload.directory("channels")
    val accounts = payload.directory("channelAccounts")
    val labels = payload.directory("channelLabels")
    val defaults = payload.directory("channelDefaultAccountId")
    val metadata = payload.rows("channelMeta", MAX_CHANNELS)
    val ids = linkedSetOf<String>()
    val other = sortedSetOf<String>()
    val metaNames = mutableMapOf<String, String>()
    val hidden = mutableSetOf<String>()
    var partial = payload.opt("partial") == true || payload.opt("truncated") == true ||
        payload.opt("complete") == false || payload.opt("hasMore") == true
    fun addId(raw: Any?, ordered: Boolean = false): String? {
        val id = channelKey(raw)
        if (id == null) partial = true else if (ordered) ids.add(id) else other.add(id)
        return id
    }
    for (i in 0 until order.length()) addId(order.opt(i), ordered = true)
    for (map in listOf(summaries, accounts)) for (raw in map.keys()) addId(raw)
    for (i in 0 until metadata.length()) {
        val meta = metadata.optJSONObject(i)
        val id = addId(meta?.opt("id")) ?: continue
        if (meta == null || !meta.visible() || !meta.belongsTo(id)) {
            hidden.add(id)
            continue
        }
        verifyOwner(meta, envelope = false)
        publicLabel(meta.opt("label"))?.let { metaNames[id] = it }
    }
    ids.addAll(other)
    validReply(ids.size <= MAX_CHANNELS)
    // Two spellings resolving to the same normalized provider cannot authorize a check.
    ids.groupBy { it.lowercase() }.values.filter { it.size > 1 }.forEach { hidden.addAll(it) }

    val issues = payload.rows("statusIssues", MAX_ACCOUNTS)
    val problems = buildList {
        for (i in 0 until issues.length()) {
            val row = issues.optJSONObject(i)?.takeIf { it.visible() } ?: continue
            verifyOwner(row, envelope = false)
            if (!row.isNull("accountId") && channelKey(row.opt("accountId")) == null) continue
            add(Problem(channelKey(row.opt("channel")), channelKey(row.opt("accountId")), issueKind(row.opt("kind"))))
        }
    }
    var total = 0
    val channels = ids.mapNotNull { id ->
        val summary = summaries.publicObject(id)
        if (id in hidden || (!summaries.isNull(id) && summary == null) || summary?.belongsTo(id) == false) {
            partial = true
            return@mapNotNull null
        }
        if (summary != null) verifyOwner(summary, envelope = false)
        val local = problems.filter { it.channel == id }
        val rows = accounts.optJSONArray(id)
        var incomplete = rows == null && !accounts.isNull(id)
        val count = rows?.length() ?: 0
        validReply(count <= MAX_ACCOUNTS - total)
        total += count
        val found = linkedMapOf<String, ChannelAccount>()
        val duplicates = mutableSetOf<String>()
        for (i in 0 until count) {
            val row = rows?.optJSONObject(i)
            val aid = if (row == null || !row.visible()) null else
                channelKey(if (row.isNull("accountId")) row.opt("id") else row.opt("accountId"))
            if (row == null || aid == null || !row.agrees("id", aid) || !row.belongsTo(id)) {
                incomplete = true
                continue
            }
            verifyOwner(row, envelope = false)
            if (aid in found) {
                incomplete = true
                duplicates.add(aid)
                continue
            }
            val facts = row.facts()
            found[aid] = ChannelAccount(
                id, aid, publicLabel(row.opt("name")) ?: publicLabel(row.opt("label")) ?: aid, facts,
                local.filter { it.account == aid }.map { it.issue }.toSet() + facts.problems(),
            )
        }
        duplicates.forEach { found.remove(it) }
        val entries = found.values.toList()
        val facts = (summary?.facts() ?: ConnectionFacts()).withAccounts(entries)
        val defaultId = channelKey(defaults.opt(id))?.takeIf { it in found }
        val issuesForChannel = local.filter { it.account == null || it.account !in found }.map { it.issue }.toSet()
        ChannelRow(
            id, publicLabel(labels.opt(id)) ?: metaNames[id] ?: names[id] ?: id,
            facts, entries, defaultId, issuesForChannel + facts.problems(), incomplete,
        )
    }
    val loose = problems.filter { it.channel == null || it.channel !in ids }.map { it.issue }.toSet()
    return ChannelSnapshot(channels, partial, payload.rows("warnings", MAX_ACCOUNTS).length(), loose)
}
