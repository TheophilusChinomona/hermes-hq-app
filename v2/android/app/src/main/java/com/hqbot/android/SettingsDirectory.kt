package com.hqbot.android

/** Headings group existing destinations only. Account and capability filtering runs first. */
internal fun settingsSections(pages: List<Place>, engine: Engine): Map<String, List<Place>> {
    val remaining = pages.filter { it.setting }.associateBy { it.id }.toMutableMap()
    val sections = linkedMapOf<String, List<Place>>()
    fun group(title: String, vararg ids: String) {
        val rows = ids.mapNotNull(remaining::remove)
        if (rows.isNotEmpty()) sections[title] = rows
    }
    group("", "gateway", "edit-tabs")
    group("App preferences", "appearance", "chat", "notifications", "sounds", "device-access")
    group("Bots & Channels", "profiles", "import-sessions", "messaging")
    group("Connections", "connectors", "composio", "webhooks", "sync")
    if (engine == Engine.OPENCLAW) {
        group("Agent Settings", "models", "openclaw:voice", "openclaw:search", "openclaw:approvals")
        group("Profile & Data", "openclaw:profile", "openclaw:secrets", "openclaw:memory-import")
        group("Gateway", "openclaw:config", "openclaw:devices", "openclaw:channels", "openclaw:status",
            "openclaw:debug", "openclaw:mcp", "openclaw:skill-workshop", "openclaw:labs")
    } else {
        group("Models & Providers", "models", "providers", "billing")
        group("Hermes Agent", "config", "instructions", "voice", "proactivity-beta")
    }
    group("Tools & Workspace", "capabilities", "workspace", "browser-settings", SESSION_SETTINGS, "voice")
    group("Vault & Payments", "vault", "payments")
    // A newly advertised destination remains reachable even before it has a preferred position.
    val ending = listOf("backup-reset", "openclaw:about", "about")
    for ((heading, rest) in remaining.values.filterNot { it.id in ending }.groupBy { it.section }) {
        sections[heading] = sections[heading].orEmpty() + rest
    }
    group("Backup & About", *ending.toTypedArray())
    return sections
}
