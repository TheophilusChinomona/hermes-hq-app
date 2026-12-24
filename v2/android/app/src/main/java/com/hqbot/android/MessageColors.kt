package com.hqbot.android

import org.json.JSONObject

internal const val BOT_MESSAGE_COLORS = "botMessageColors"
internal const val MESSAGE_COLOR_WIRE = "hqn.theme.messageColour"
private const val BOT_WIRE = "hqn.botMessageColour.{account}."
private val profileNameForColor = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
private val reservedColorKey = Regex("token|secret|passw|api[_-]?key|bearer|cookie|credential|session[_-]?key|private[_-]?key", RegexOption.IGNORE_CASE)
private val customBubble = Regex("#[A-Fa-f0-9]{6}")

// Same wire names and light/dark seeds as MessageColour.Preset. The last swatch
// takes its neutral shade from the current page, including custom skins.
internal val messageColors = linkedMapOf(
    "blue" to (0x126FD4 to 0x116DD2), "indigo" to (0x5856D6 to 0x625BBF),
    "purple" to (0x9A45D6 to 0x8A49B8), "pink" to (0xCE3F71 to 0xAF3A62),
    "red" to (0xD9342B to 0xB5392D), "orange" to (0xBF5509 to 0xA54B0A),
    "green" to (0x1D883C to 0x257538), "teal" to (0x0D8282 to 0x1E7272),
    "graphite" to (0 to 0)
)
private val faceAccents = mapOf(
    "ink" to 0x0A0A0A, "mint" to 0x078267, "teal" to 0x057E93, "sky" to 0x2770D9,
    "lilac" to 0x795CDF, "pink" to 0xCC3582, "coral" to 0xCD422C, "peach" to 0xC15003,
    "butter" to 0xC15003, "lime" to 0x03843C, "red" to 0xDE2627, "grass" to 0x03843C,
    "forest" to 0x23784E, "cobalt" to 0x2E5BFF, "denim" to 0x3A5BA8, "grape" to 0x7C3AED,
    "plum" to 0x8A3F96, "magenta" to 0xD91585, "rose" to 0xCC3582, "wine" to 0xB03055,
    "caramel" to 0x8A5638, "cocoa" to 0x8A5638, "slate" to 0x6B7688,
)

internal fun messageChoice(value: Any?, global: Boolean): String? {
    if (value !is String) return null
    if (value in messageColors || value == (if (global) "botFace" else "face")) return value
    return value.takeIf(customBubble::matches)
}

private fun profileColorKey(profile: String) = profileNameForColor.matches(profile) &&
    profile !in setOf("constructor", "prototype", "__proto__") && !reservedColorKey.containsMatchIn(profile)

internal fun botForMessageKey(key: String): String? =
    if (key.startsWith(BOT_WIRE)) key.removePrefix(BOT_WIRE).takeIf(::profileColorKey) else null

internal fun projectMessageColors(prefs: JSONObject, into: JSONObject) {
    val general = prefs.opt("bubble").let { if (it == "violet") "#6751D9" else it }
    messageChoice(general, true)?.let { into.put(MESSAGE_COLOR_WIRE, it) }
    val overrides = prefs.child(BOT_MESSAGE_COLORS)
    for (key in overrides.keys()) {
        if (!profileColorKey(key)) continue
        messageChoice(overrides.opt(key), false)?.let { into.put(BOT_WIRE + key, it) }
    }
}

internal fun readMessageColors(data: JSONObject, into: JSONObject) {
    for (key in data.keys()) {
        val global = key == MESSAGE_COLOR_WIRE
        if (!global && botForMessageKey(key) == null) continue
        val wrapped = data.child(key).child("v")
        if (wrapped.length() == 1) messageChoice(wrapped.opt("s"), global)?.let { into.put(key, it) }
    }
}

internal fun adoptMessageColors(data: JSONObject, prefs: JSONObject) {
    prefs.put("bubble", messageChoice(data.opt(MESSAGE_COLOR_WIRE), true))
    val next = JSONObject()
    val old = prefs.child(BOT_MESSAGE_COLORS)
    for (key in old.keys()) {
        if (!profileColorKey(key)) messageChoice(old.opt(key), false)?.let { next.put(key, it) }
    }
    for (key in data.keys()) {
        val profile = botForMessageKey(key) ?: continue
        messageChoice(data.opt(key), false)?.let { next.put(profile, it) }
    }
    prefs.put(BOT_MESSAGE_COLORS, next.takeIf { it.length() > 0 })
}

internal data class BubblePaint(val fill: Int, val text: Int)

internal fun bubblePaint(choice: String, tone: String, palette: SkinColors, high: Boolean): BubblePaint? {
    val dark = palette.isDark
    val face = choice == "face" || choice == "botFace"
    val seed = faceAccents[tone]
    if (choice == "graphite" || face && seed == null) {
        val graphite = palette.page.blendSkin(palette.text, if (dark) .22 else .17)
        return BubblePaint(graphite, palette.text.readableOn(graphite, if (high) 7.0 else 4.5))
    }
    val picked = when {
        face -> requireNotNull(seed)
        choice == "violet" -> 0x6751D9
        customBubble.matches(choice) -> choice.substring(1).toInt(16)
        else -> messageColors[choice]?.let { if (dark) it.second else it.first } ?: return null
    }
    val ratio = if (high) 7.0 else if (face) 4.5 else 4.7
    val start = when {
        !dark -> picked
        face && tone != "ink" -> picked
        picked == 0x0A0A0A || picked == 0 -> palette.page.blendSkin(palette.text, .21)
        choice.startsWith('#') -> picked.blendSkin(0, .25)
        else -> picked
    }
    val fill = if (start.skinContrast(0xffffff) >= ratio) start else start.readableOn(0xffffff, ratio)
    return BubblePaint(fill, 0xffffff)
}

/** A conversation's explicit override wins, then this Bot, then all chats. */
internal fun JSONObject.messageColor(profile: String, conversation: String, inherited: String): String {
    val own = child(THREAD_BACKGROUNDS).child(conversation).text("bubble")
    if (own in accents) return own
    if (!optBoolean(DESKTOP_LOOK)) {
        messageChoice(child(BOT_MESSAGE_COLORS).opt(profile), false)?.let { return it }
    }
    return inherited.ifBlank { text("bubble") }
}
