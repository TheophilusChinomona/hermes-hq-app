package com.hqbot.android

import org.json.JSONObject

internal enum class Standby(val label: String) {
    CONNECTING("Connecting…"), READY("Connected"), CACHED("Offline"), SIGN_IN("Sign in again"),
    CLOUD("Open Hermes Cloud to check this agent"), PAUSED("Paused")
}

internal fun eligibleGateways(accounts: List<Account>) = accounts
    .filter { it.engine == Engine.HERMES }.distinctBy(Account::key)

internal fun showTogether(enabled: Boolean, active: Account?, accounts: List<Account>): Boolean {
    if (!enabled || active?.engine != Engine.HERMES) return false
    val eligible = eligibleGateways(accounts)
    return eligible.size >= 2 && active in eligible
}

internal data class GatewayFocus(val account: String, val profile: String = "", val room: String = "",
                                val info: Boolean = false)

internal fun Bot.withAppearance(prefs: JSONObject, motion: String = ""): Bot {
    val look = prefs.child("faces").child(key)
    return copy(name = look.text("name").ifBlank { name },
        color = look.text("color").ifBlank { color }, form = look.text("form").ifBlank { form },
        section = if (look.has("section")) look.text("section") else section,
        photo = if (look.has("photo")) look.text("photo") else photo,
        accentDot = look.opt("accentDot") as? Boolean ?: accentDot, activity = motion,
        seed = look.optInt("seed", seed).takeIf { it > 0 } ?: seed,
        faceStyle = look.optJSONObject("design")?.let(FaceStyle::read)
            ?: if (look.has("form") && look.has("color")) FaceStyle() else faceStyle)
}

internal data class SecondaryBot(val bot: Bot, val recent: ThreadRef?, val pinned: Boolean, val unread: Boolean)

internal data class GatewaySection(
    val account: Account, val state: Standby = Standby.CONNECTING, val rows: List<SecondaryBot> = emptyList(),
    val unread: Int = 0, val rooms: List<GatewayRoom> = emptyList()
) {
    fun matches(query: String) = query.isBlank() || account.name.contains(query, true) || account.base.contains(query, true)
    fun filtered(query: String): List<SecondaryBot> = if (matches(query)) rows else rows.filter {
        it.bot.key.contains(query, true) || it.bot.name.contains(query, true) ||
            it.bot.description.contains(query, true) || it.recent?.preview?.contains(query, true) == true
    }
}

internal data class GatewayRoom(val key: String, val title: String)

internal fun gatewaySection(
    account: Account, state: Standby, roster: List<Bot>, threads: List<ThreadRef>, prefs: JSONObject,
    rooms: List<GatewayRoom> = emptyList()
): GatewaySection {
    val excluded = hiddenBots(roster, prefs)
    val pins = botPins(roster, prefs)
    val lastRead = prefs.child("read")
    val visible = roster.filterNot { it.key in excluded }.distinctBy(Bot::key).map { it.withAppearance(prefs) }
    val allowed = visible.mapTo(mutableSetOf(), Bot::key)
    val grouped = threads.filter { it.profile in allowed && !it.archived }.distinctBy { it.key }
        .map { it.withReadState(lastRead) }.groupBy { it.profile }
    val recent = grouped.mapValues { (_, rows) -> rows.maxByOrNull { it.updated } }
    val ordered = orderedBots(visible, prefs, recent).sortedBy { bot ->
        pins.indexOf(bot.key).takeIf { it >= 0 } ?: Int.MAX_VALUE
    }
    var unread = 0
    val items = ordered.map { bot ->
        val count = grouped[bot.key].orEmpty().count { it.unread }
        unread += count
        SecondaryBot(bot, recent[bot.key], bot.key in pins, count > 0)
    }
    return GatewaySection(account, state, items, unread, rooms)
}
