package com.hqbot.android

import org.json.JSONObject

internal const val READ_ONLY = "readOnly"
internal const val READ_ONLY_MESSAGE = "This gateway is read-only on this device. Open Gateways to allow changes."

internal fun readOnlyError(): Nothing = throw GatewayError(READ_ONLY_MESSAGE, 403)

/** New writes stay blocked even when a view was opened before the account changed.
 * Only the explicitly reviewed, observational Hermes calls are available. Account
 * authentication and WS ticket renewal are separate from the public request API. */
internal object GatewayReads {
    private val queries = setOf(
        "ping", "gateway.ping", "runtime.describe", "profiles.list", "profiles.describe", "profiles.get_asset",
        "session.list", "session.resume", "session.transcript", "session.info", "session.usage", "session.stats",
        "session.account_usage", "session.context_breakdown", "session.control.read", "session.export",
        "session.foreign.list", "session.foreign.preview", "session.reactions.list", "prompt.receipt",
        "model.options", "usage.bars", "usage.status", "usage.cost", "billing.state", "subscription.state",
        "commands.catalog", "complete.slash", "config.get", "config.schema", "setup.status",
        "projects.list", "projects.tree", "projects.project_sessions",
        "groups.list", "groups.log", "groups.state", "groups.capabilities", "groups.messages", "groups.receipt",
        "inbox.list", "inbox.read", "display.status", "display.thumbnail", "display.observe",
        "subagent.list", "subagent.tail", "spawn_tree.list", "spawn_tree.load", "bot_delivery.list",
        "delegation.status", "process.list", "learning.detail", "learning.frames", "insights.get",
        "rollback.list", "rollback.diff", "vault.list", "vault.sources", "plugins.list",
        "connectors.accounts", "connectors.catalog", "connectors.list", "connectors.tools",
        "connectors.operation.status", "connectors.policy.get", "mcp.servers.list", "mcp.servers.status", "mcp.catalog",
        "cron.list", "cron.get", "cron.status", "cron.runs", "skills.status"
    )

    fun permits(method: String, params: JSONObject): Boolean = when (method) {
        "session.resume" -> params.opt("session_id") is String && params.text("session_id").isNotEmpty() &&
            params.keys().asSequence().all { it == "session_id" || it == "profile" }
        "cron.manage" -> params.opt("action") == "list"
        "skills.manage" -> params.opt("action") in setOf("browse", "search", "inspect")
        "plugins.manage" -> params.opt("action") in setOf("summary", "updates")
        else -> method in queries
    }

    // A terminal would bypass the JSON write gate. Browser and computer
    // viewing are available with the input controls disabled.
    private val needsWrite = setOf("terminal", "import-sessions", "call")

    fun available(route: String, readOnly: Boolean) = !readOnly || route !in needsWrite
}
