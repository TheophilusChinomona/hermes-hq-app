package com.hqbot.android.clawmcp

import java.net.URI
import java.security.MessageDigest
import java.text.Normalizer
import org.json.JSONArray
import org.json.JSONObject

internal class McpAccessChanged : Exception()
internal class InvalidMcpReply : Exception()

internal fun validMcp(value: Boolean) {
    if (!value) throw InvalidMcpReply()
}

private val identifier = Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
private val labelChars = Regex("""[\p{L}\p{N}][\p{L}\p{N}\p{M} ._()+&'’-]{0,95}""")
private val blockedText = Regex(
    """(?i)redacted|withheld|masked|__openclaw|pass(?:word|wd|phrase)|credential|secret|authorization|""" +
        """bearer|cookie|token|(?:api|access|client|private|signing)[ _-]?key|-----BEGIN|www\.|""" +
        """(?:^|[^a-z0-9])(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|eyJ|AKIA|AIza|glpat-)[a-z0-9_.-]{4,}|""" +
        """[A-Za-z0-9_+-]{32,}|[0-9]{12,}""",
)
private val reserved = setOf("constructor", "__proto__", "prototype", "null", "undefined")
private val hashShape = Regex("[A-Za-z0-9._:+/=-]{1,256}")

internal fun mcpId(raw: Any?): String? {
    val id = raw as? String ?: return null
    if (id.length !in 1..128 || !identifier.matches(id) || blockedText.containsMatchIn(id)) return null
    return id.takeUnless { it.split('.').any { part -> part.isEmpty() || part.lowercase() in reserved } }
}

internal fun mcpLabel(raw: Any?): String? {
    val label = raw as? String ?: return null
    if (label.length !in 1..96 || label != label.trim() || !labelChars.matches(label)) return null
    val normalized = Normalizer.normalize(label, Normalizer.Form.NFKC)
    return label.takeIf { labelChars.matches(normalized) && !blockedText.containsMatchIn(normalized) }
}

internal fun JSONObject.mcpHash(): String? = (opt("hash") as? String)?.takeIf {
    hashShape.matches(it) && it.lowercase() !in reserved && !it.equals("unknown", ignoreCase = true) &&
        listOf("redacted", "withheld", "masked", "__openclaw").none { marker -> it.contains(marker, ignoreCase = true) }
}

private val hiddenFlags = listOf(
    "private", "isPrivate", "sensitive", "isSensitive", "hidden", "isHidden", "redacted", "isRedacted",
    "protected", "isProtected", "withheld", "isWithheld", "masked", "isMasked", "confidential",
    "isConfidential", "internal", "isInternal", "isSecret", "doNotShare",
)
private val hiddenKinds = setOf("private", "protected", "sensitive", "secret", "internal", "hidden",
    "withheld", "confidential", "restricted", "redacted", "masked")

internal fun JSONObject.mcpVisible(): Boolean =
    hiddenFlags.none { !isNull(it) && opt(it) != false } &&
        listOf("public", "visible", "canView").none { !isNull(it) && opt(it) != true } &&
        listOf("visibility", "classification", "sensitivity").none {
            (opt(it) as? String)?.trim()?.lowercase() in hiddenKinds
        }

internal fun JSONObject.mcpScopeMatches(owner: McpOwner): Boolean =
    listOf("accountId", "gatewayAccountId").all { !has(it) || opt(it) == owner.account } &&
        listOf("profile", "profileId", "agentId", "requestedAgentId", "effectiveAgentId").all {
            !has(it) || opt(it) == owner.profile
        }

internal fun JSONObject.checkMcpReply(owner: McpOwner, chat: String? = null, server: String? = null) {
    if (!mcpScopeMatches(owner) || has("sessionKey") && opt("sessionKey") != chat ||
        has("serverName") && opt("serverName") != server) throw McpAccessChanged()
    validMcp(mcpVisible())
    validMcp(listOf("ok", "success", "valid", "applied", "accepted").all { !has(it) || opt(it) == true })
    validMcp(listOf("stale", "partial", "truncated", "pending", "denied", "blocked", "requiresApproval",
        "approvalRequired").all { isNull(it) || opt(it) == false })
    validMcp(isNull("error") && (isNull("errors") || optJSONArray("errors")?.length() == 0))
    validMcp(isNull("status") || (opt("status") as? String)?.lowercase() in
        setOf("ok", "ready", "success", "applied", "saved", "updated"))
}

internal fun JSONObject.mcpBoolean(key: String): Boolean? =
    if (isNull(key)) null else opt(key) as? Boolean ?: throw InvalidMcpReply()

internal fun JSONObject.mcpObject(key: String): JSONObject? =
    if (isNull(key)) null else optJSONObject(key)?.takeIf { it.mcpVisible() } ?: throw InvalidMcpReply()

internal fun JSONObject.mcpRows(key: String, limit: Int): JSONArray {
    if (!has(key)) return JSONArray()
    val rows = optJSONArray(key) ?: throw InvalidMcpReply()
    validMcp(rows.length() <= limit)
    return rows
}

// A destination never leaves this projection. In particular, do not present its host, path,
// query, or any part of a local process definition. An ambiguous target stays inspectable only.
private fun safeHttpsTarget(value: String): Boolean {
    if (value.length !in 9..2048 || !value.startsWith("https://", ignoreCase = true) ||
        value.any { it in "@?#\\%" || it.isWhitespace() || it.isISOControl() } ||
        blockedText.containsMatchIn(value)) return false
    return try {
        val uri = URI(value)
        !uri.host.isNullOrBlank() && (uri.port == -1 || uri.port in 1..65535) &&
            uri.rawAuthority?.endsWith(':') == false
    } catch (_: java.net.URISyntaxException) {
        false
    }
}

/** Compare a previously verified destination across reads without retaining or printing its URL. */
internal class McpDestination private constructor(private val fingerprint: ByteArray) {
    override fun equals(other: Any?) = other is McpDestination && fingerprint.contentEquals(other.fingerprint)
    override fun hashCode() = fingerprint.contentHashCode()
    override fun toString() = "McpDestination"

    companion object {
        fun verified(address: String): McpDestination? {
            if (!safeHttpsTarget(address)) return null
            return McpDestination(MessageDigest.getInstance("SHA-256").digest(address.toByteArray()))
        }
    }
}

private fun JSONObject.writeRestricted() =
    listOf("readOnly", "locked", "requiresApproval", "approvalRequired").any { !isNull(it) && opt(it) != false } ||
        listOf("canWrite", "writable").any { !isNull(it) && opt(it) != true }

private fun JSONObject.serverProjection(name: String): McpServer {
    val local = !isNull("command")
    val remote = !isNull("url")
    val address = opt("url") as? String
    val https = when {
        local -> null
        address?.startsWith("https://", ignoreCase = true) == true -> true
        address?.startsWith("http://", ignoreCase = true) == true -> false
        else -> null
    }
    val transport = when (opt("transport")) {
        null, JSONObject.NULL -> when {
            remote && !local -> McpTransport.Events
            local && !remote -> McpTransport.Stdio
            else -> McpTransport.Other
        }
        "streamable-http" -> McpTransport.Stream
        "sse" -> McpTransport.Events
        "http" -> McpTransport.Http
        "stdio" -> McpTransport.Stdio
        else -> McpTransport.Other
    }
    val verified = if (https == true && address != null && isNull("args")) McpDestination.verified(address) else null
    return McpServer(
        name, mcpBoolean("enabled"), transport, !isNull("transport"), https, verified,
        mcpBoolean("sslVerify"), !isNull("toolFilter") && opt("toolFilter") != false && opt("toolFilter") != "",
        mcpBoolean("supportsParallelToolCalls"), writeRestricted(),
    )
}

/** Same non-null precedence as OpenClawConfigPatcher. Never fall through a malformed source. */
internal fun JSONObject.mcpConfig(owner: McpOwner): McpConfig {
    checkMcpReply(owner)
    validMcp(!has("exists") || opt("exists") == true)
    val source = listOf("sourceConfig", "resolved", "config").firstOrNull { !isNull(it) } ?: throw InvalidMcpReply()
    val root = mcpObject(source) ?: throw InvalidMcpReply()
    val mcp = root.mcpObject("mcp")
    val appSettings = mcp?.mcpObject("apps")
    val apps = appSettings?.mcpBoolean("enabled")
    val locked = listOfNotNull(this, root, mcp, appSettings).any { it.writeRestricted() }
    // This is an identifier map, so visibility flags apply to the records inside it.
    val map = if (mcp == null || mcp.isNull("servers")) null
        else mcp.optJSONObject("servers") ?: throw InvalidMcpReply()
    val seen = hashSetOf<String>()
    val duplicate = hashSetOf<String>()
    val rows = buildList {
        if (map == null) return@buildList
        for (key in map.keys().asSequence().take(200)) {
            val name = mcpId(key) ?: continue
            if (!seen.add(name.lowercase())) {
                duplicate.add(name.lowercase())
                continue
            }
            val row = map.optJSONObject(key) ?: continue
            if (!row.mcpVisible() || !row.mcpScopeMatches(owner) || !row.isNull("error") ||
                row.opt("ok") == false || row.has("serverName") && row.opt("serverName") != name) continue
            try {
                add(row.serverProjection(name))
            } catch (_: InvalidMcpReply) {
                // Keep other safe rows useful without allowing edits based on a partial reading.
            }
        }
    }.filterNot { it.name.lowercase() in duplicate }.sortedBy { it.name }
    return McpConfig(source, mcpHash(), rows, apps, (map?.length() ?: 0) - rows.size, locked)
}
