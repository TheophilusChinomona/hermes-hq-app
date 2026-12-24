package com.hqbot.android.clawmcp

import org.json.JSONObject

/** Requirements for methods already available to the host. No scope negotiation here. */
internal enum class McpRead(val method: String) {
    Config("config.get"),
    Agents("agents.list"),
    Sessions("sessions.list"),
    Discover("mcp.app.discover"),
    Settings("mcp.app.settings"),
    Mentions("mcp.app.mention"),
}

internal const val MCP_PATCH = "config.patch"

internal val mcpReadScopes: Map<String, String> = buildMap {
    for (read in McpRead.entries) put(read.method, "operator.read")
}
internal val mcpWriteScopes: Map<String, String> = mapOf(MCP_PATCH to "operator.admin")

internal data class McpOwner(
    val account: String,
    val profile: String,
    val profiles: List<String>,
    val readOnly: Boolean,
    val demo: Boolean,
    val grants: Set<String>,
) {
    private val selected = profile in profiles && profiles.count { it.equals(profile, ignoreCase = true) } == 1
    val available = (demo || account.isNotBlank()) && mcpId(profile) != null &&
        (demo || profiles.isEmpty() || selected) && (reads(McpRead.Config) || reads(McpRead.Discover))
    val writable = available && (demo || selected && !readOnly && reads(McpRead.Config) && MCP_PATCH in grants)
    fun reads(read: McpRead) = demo || read.method in grants

    fun matches(
        accountId: String, active: String, roster: List<String>, locked: Boolean, sample: Boolean,
        can: (String) -> Boolean,
    ) = available && account == accountId && profile == active && profiles == roster && readOnly == locked &&
        demo == sample && (demo || grants.all(can))

    override fun toString() = "McpOwner"
}

internal class McpLink(
    val owner: McpOwner,
    val current: () -> Boolean,
    val read: suspend (McpRead, JSONObject) -> JSONObject,
    val submit: suspend (ReviewedMcp) -> JSONObject,
)

internal enum class McpTransport(val label: String) {
    Stream("Streamable HTTP"),
    Events("Server-sent events"),
    Http("HTTP"),
    Stdio("Standard input and output"),
    Other("Other transport");

    val wireName: String? get() = when (this) {
        Stream -> "streamable-http"
        Events -> "sse"
        else -> null
    }
}

internal data class McpServer(
    val name: String,
    val enabledOverride: Boolean?,
    val transport: McpTransport,
    val explicitTransport: Boolean,
    val https: Boolean?,
    private val destination: McpDestination?,
    val tlsVerify: Boolean?,
    val filtered: Boolean,
    val parallel: Boolean?,
    val locked: Boolean,
) {
    val verifiedTarget get() = destination != null
    val enabled get() = enabledOverride != false
    val status get() = if (enabled) "Enabled" else "Disabled"
    val tags get() = listOfNotNull(
        if (filtered) "Tool filter" else null,
        if (parallel == true) "Parallel calls" else null,
        if (tlsVerify == false) "TLS verification off" else null,
    )
    val summary get() = (listOf(status, transport.label) + tags).joinToString(" · ")
    fun matches(query: String): Boolean = listOfNotNull(
        name, summary, transport.wireName, if (transport == McpTransport.Stdio) "stdio" else null,
        if (https == true) "HTTPS" else null,
    ).any { it.contains(query.trim(), ignoreCase = true) }
}

/** Only facts needed for this view survive config.get. The hash never becomes a screen label. */
internal data class McpConfig(
    val source: String,
    val hash: String?,
    val servers: List<McpServer>,
    val appsEnabled: Boolean?,
    val omitted: Int,
    val locked: Boolean,
) {
    val complete get() = !locked && omitted == 0 && hash != null
    fun server(name: String) = servers.singleOrNull { it.name == name }
    override fun toString() = "McpConfig"
}

internal sealed interface McpTarget {
    data class Server(val name: String) : McpTarget
    data object Apps : McpTarget
}

internal enum class McpEdit {
    ServerState, Transport, AppsState
}

/**
 * An intent references one existing, verified setting. Values and paths are derived from the
 * displayed snapshot. No free-form edit, endpoint, access material or tool input crosses review.
 */
internal class McpChange private constructor(
    val before: McpConfig,
    val target: McpTarget,
    val edit: McpEdit,
    val server: McpServer?,
) {
    val title get() = server?.name ?: "MCP Apps"
    val oldValue get() = when (edit) {
        McpEdit.ServerState -> requireNotNull(server).status
        McpEdit.Transport -> requireNotNull(server).transport.label
        McpEdit.AppsState -> if (before.appsEnabled == true) "Enabled" else "Disabled"
    }
    val newValue get() = when (edit) {
        McpEdit.Transport -> nextTransport.label
        McpEdit.ServerState -> if (requireNotNull(server).enabled) "Disabled" else "Enabled"
        McpEdit.AppsState -> if (before.appsEnabled == true) "Disabled" else "Enabled"
    }
    val action get() = when (edit) {
        McpEdit.ServerState -> if (requireNotNull(server).enabled) "Disable server" else "Enable server"
        McpEdit.Transport -> "Switch to ${nextTransport.label}"
        McpEdit.AppsState -> if (before.appsEnabled == true) "Disable MCP Apps" else "Enable MCP Apps"
    }
    private val nextTransport get() = if (server?.transport == McpTransport.Stream)
        McpTransport.Events else McpTransport.Stream

    fun expected(revision: String): McpConfig {
        if (edit == McpEdit.AppsState) {
            return before.copy(hash = revision, appsEnabled = !requireNotNull(before.appsEnabled))
        }
        val original = requireNotNull(server)
        val changed = if (edit == McpEdit.Transport) original.copy(transport = nextTransport)
            else original.copy(enabledOverride = if (original.enabled) false else null)
        return before.copy(hash = revision, servers = before.servers.map { if (it == original) changed else it })
    }

    fun matches(after: McpConfig, echoedHash: String?): Boolean {
        val revision = after.hash ?: return false
        return revision != before.hash && (echoedHash == null || revision == echoedHash) && after == expected(revision)
    }

    // OpenClaw merge-patch semantics. Removing a server override restores enabled-by-default.
    fun patch(): JSONObject {
        val mcp = JSONObject()
        when (edit) {
            McpEdit.AppsState -> mcp.put("apps", JSONObject().put("enabled", !requireNotNull(before.appsEnabled)))
            McpEdit.ServerState, McpEdit.Transport -> {
                val row = requireNotNull(server)
                val field = if (edit == McpEdit.Transport) {
                    JSONObject().put("transport", requireNotNull(nextTransport.wireName))
                } else {
                    JSONObject().put("enabled", if (row.enabled) false else JSONObject.NULL)
                }
                mcp.put("servers", JSONObject().put(row.name, field))
            }
        }
        return JSONObject().put("mcp", mcp)
    }

    companion object {
        fun offer(owner: McpOwner, config: McpConfig, target: McpTarget, edit: McpEdit): McpChange? {
            if (!owner.writable || !config.complete) return null
            val server = when (target) {
                McpTarget.Apps -> {
                    // Opting a live gateway into rendering remote content changes its trust boundary.
                    if (edit != McpEdit.AppsState || config.appsEnabled == null ||
                        !config.appsEnabled && !owner.demo) return null
                    null
                }
                is McpTarget.Server -> {
                    val existing = config.server(target.name) ?: return null
                    if (existing.locked || !existing.verifiedTarget || existing.tlsVerify == false ||
                        existing.transport.wireName == null || mcpId(existing.name) == null) return null
                    when (edit) {
                        McpEdit.Transport -> if (!existing.explicitTransport) return null
                        McpEdit.AppsState -> return null
                        McpEdit.ServerState -> Unit
                    }
                    existing
                }
            }
            return McpChange(config, target, edit, server)
        }
    }
}
