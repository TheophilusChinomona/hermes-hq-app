package com.hqbot.android.clawtheme

import org.json.JSONObject

internal const val THEME_LIST = "themes.list"
internal const val THEME_SET = "themes.set"

val themeReadScopes: Map<String, String> = mapOf(THEME_LIST to "operator.read")
val themeWriteScopes: Map<String, String> = mapOf(THEME_SET to "operator.write")

// The pinned OpenClaw SkinCatalog supplies names only. The host owns every palette.
internal enum class ClawSkin(val id: String, val title: String) {
    Claw("claw", "Claw"),
    Knot("knot", "Knot"),
    Dash("dash", "Dash"),
    Absolutely("absolutely", "Absolutely"),
    Tide("tide", "Tide"),
    Beacon("beacon", "Beacon"),
    Phosphor("phosphor", "Phosphor"),
    Crt("crt", "CRT"),
    Manuscript("manuscript", "Manuscript"),
    Rose("rose", "Rosé"),
    Miami("miami", "Miami");

    val localId = "oc-$id"

    companion object {
        fun gateway(value: Any?): ClawSkin? {
            val key = value as? String ?: return null
            if (key.length !in 1..16 || key.any { it !in 'A'..'Z' && it !in 'a'..'z' && it != '-' }) return null
            val bare = key.lowercase().removePrefix("oc-")
            return entries.firstOrNull { it.id == bare }
        }
    }
}

internal enum class ClawMode(val id: String, val title: String) {
    System("system", "System"), Light("light", "Light"), Dark("dark", "Dark");

    companion object {
        fun parse(value: Any?) = entries.firstOrNull { value == it.id }
    }
}

internal data class ThemeChoice(val skin: ClawSkin, val mode: ClawMode) {
    val label get() = "${skin.title} · ${mode.title}"
}

internal data class ThemeLocal(
    val skin: String,
    val mode: String,
    val available: Set<String>,
    val follow: Boolean,
) {
    fun selected(): ThemeChoice? {
        val selected = ClawSkin.entries.firstOrNull { it.localId == skin && skin in available } ?: return null
        return ThemeChoice(selected, ClawMode.parse(mode) ?: return null)
    }
}

internal data class ThemeOwner(
    val account: String,
    val profile: String,
    val profiles: List<String>,
    val readOnly: Boolean,
    val demo: Boolean,
    val canList: Boolean,
    val canSet: Boolean,
) {
    val readable get() = demo || (account.isNotBlank() && profile.isNotBlank() &&
        (profiles.isEmpty() || profile in profiles) && canList)
    val writable get() = readable && !readOnly && (demo || (canSet && profile in profiles &&
        profiles.count { it.equals(profile, ignoreCase = true) } == 1))

    fun checkReply(reply: JSONObject) {
        for (field in listOf("accountId", "gatewayAccountId")) {
            check(!reply.has(field) || reply.opt(field) == account)
        }
        for (field in listOf("profile", "profileId", "agentId")) {
            check(!reply.has(field) || reply.opt(field) == profile)
        }
        check(reply.isNull("error") && reply.isNull("errorCode") && reply.isNull("errorMessage"))
        check((reply.opt("status") as? String)?.lowercase() !in setOf("error", "failed", "denied", "rejected"))
        for (flag in listOf("ok", "success", "applied")) check(!reply.has(flag) || reply.opt(flag) == true)
        for (flag in listOf("failed", "denied", "stale", "deliveryUncertain")) {
            check(!reply.has(flag) || reply.opt(flag) == false)
        }
    }

    override fun toString() = "ThemeOwner"
}

internal enum class ThemeScope(val wire: String?) {
    Profile("profile"), User("user"), Gateway("gateway"), Unknown(null);

    val personal get() = this == Profile || this == User
}

private fun JSONObject.builtIn() = !has("source") || opt("source") == "builtin"

internal data class ThemeCatalog(
    val scope: ThemeScope,
    val shared: Set<ClawSkin>,
    val skin: ClawSkin?,
    val mode: ClawMode?,
) {
    // A missing mode on a pull leaves the phone's appearance alone, as in the iOS picker.
    fun pull(local: ThemeLocal): ThemeChoice? {
        val matched = skin?.takeIf { it.localId in local.available } ?: return null
        return ThemeChoice(matched, mode ?: ClawMode.parse(local.mode) ?: return null)
    }

    val current: ThemeChoice? get() = if (skin != null && mode != null) ThemeChoice(skin, mode) else null

    fun target(local: ThemeLocal): ThemeChoice? =
        local.selected()?.takeIf { scope.personal && current != null && it.skin in shared && it != current }

    companion object {
        fun read(reply: JSONObject, owner: ThemeOwner, available: Set<String>): ThemeCatalog {
            owner.checkReply(reply)
            val current = checkNotNull(reply.optJSONObject("current"))
            owner.checkReply(current)
            val rows = checkNotNull(reply.optJSONArray("themes"))
            val seen = mutableSetOf<ClawSkin>()
            val shared = mutableSetOf<ClawSkin>()
            for (index in 0 until rows.length()) {
                val row = rows.optJSONObject(index) ?: continue
                val skin = ClawSkin.gateway(row.opt("id")) ?: continue
                // iOS infers builtin for bare IDs without a source. Never let a duplicate, including
                // an alias or a conflicting plugin row, turn an ambiguous ID into a match.
                if (!seen.add(skin) || !row.builtIn()) shared.remove(skin)
                else if (skin.localId in available) shared.add(skin)
            }
            val scope = ThemeScope.entries.firstOrNull { it.wire == current.opt("scope") } ?: ThemeScope.Unknown
            val mode = ClawMode.parse(current.opt("mode"))
            val skin = ClawSkin.gateway(current.opt("id"))?.takeIf {
                it in shared && current.builtIn() && (!current.has("mode") || mode != null)
            }
            return ThemeCatalog(scope, shared, skin, mode)
        }
    }
}

// The active preference lives in current. Mutation metadata in theme can refer to a different item.
internal fun ThemeOwner.acknowledges(reply: JSONObject, choice: ThemeChoice, scope: ThemeScope): Boolean {
    checkReply(reply)
    val current = reply.optJSONObject("current") ?: return false
    checkReply(current)
    return current.builtIn() && ClawSkin.gateway(current.opt("id")) == choice.skin &&
        ClawMode.parse(current.opt("mode")) == choice.mode &&
        (!current.has("scope") || current.opt("scope") == scope.wire)
}
