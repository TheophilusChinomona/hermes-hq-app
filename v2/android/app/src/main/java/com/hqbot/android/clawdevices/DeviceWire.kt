package com.hqbot.android.clawdevices

import java.util.Locale
import kotlin.math.roundToInt
import org.json.JSONObject

// Public device IDs in the authenticated OpenClaw handshake are lowercase SHA-256 hex.
// Short legacy IDs can identify read-only rows but can never establish a session or a write target.
private val deviceIdPattern = Regex("[0-9a-f]{64}")
private val shortId = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
private val uuid = Regex("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
private val labelPattern = Regex("""[\p{L}\p{N}\p{M} ._()+,’'-]+""")
private val privateText = Regex(
    """(?i)(?:password|passphrase|passwd|secret|credential|authorization|bearer|cookie|token|""" +
        """(?:access|private|signing|api|client)[ _-]?key|(?:setup|pairing|login|verification)[ _-]?code|""" +
        """-----BEGIN|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|eyJ|AKIA|AIza|glpat-|gsk_)[a-z0-9_.-]{4,}|""" +
        """[a-z0-9_-]{32,}|\d{1,3}(?:\.\d{1,3}){3}|\w\.[a-z]{2,}\b|__openclaw_)""",
)

internal fun authenticatedId(id: String): Boolean = id.matches(deviceIdPattern)

internal fun deviceLabel(text: String?): String? {
    if (text == null || text.length > 96 || text.isBlank() || !labelPattern.matches(text) ||
        privateText.containsMatchIn(text) || text.trim().equals("This device", ignoreCase = true)
    ) return null
    return text.trim()
}

internal fun publicDeviceId(raw: Any?): String? {
    val value = raw as? String ?: return null
    if (authenticatedId(value) || uuid.matches(value)) return value
    return value.takeIf { shortId.matches(it) && !privateText.containsMatchIn(it) }
}

internal open class InvalidDeviceReply : Exception()
internal class DeviceOwnerMismatch : InvalidDeviceReply()
private fun valid(ok: Boolean) { if (!ok) throw InvalidDeviceReply() }

private val hiddenFlags = listOf(
    "private", "isPrivate", "protected", "sensitive", "isSensitive", "redacted", "isRedacted",
    "withheld", "isWithheld", "hidden", "isHidden", "confidential", "isConfidential",
    "internal", "isInternal", "masked", "isMasked", "isProtected", "doNotShare", "isSecret",
)
private val hiddenKinds = setOf("private", "sensitive", "hidden", "redacted", "withheld", "confidential", "restricted")

private fun JSONObject.visible(): Boolean =
    hiddenFlags.none { !isNull(it) && opt(it) != false } &&
        listOf("public", "visible", "canView").none { !isNull(it) && opt(it) != true } &&
        listOf("visibility", "sensitivity", "classification", "type", "kind").none {
            (opt(it) as? String)?.trim()?.lowercase(Locale.ROOT) in hiddenKinds
        }

private fun JSONObject.child(key: String): JSONObject? = optJSONObject(key)?.takeIf { it.visible() }

private fun JSONObject.flag(key: String): Boolean? =
    if (isNull(key)) null else opt(key) as? Boolean ?: throw InvalidDeviceReply()

private fun number(value: Any?): Double? = (value as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0.0 }

private fun JSONObject.numberAt(vararg keys: String): Double? = keys.firstNotNullOfOrNull { number(opt(it)) }

private fun JSONObject.integer(key: String): Long? {
    if (isNull(key)) return null
    val value = number(opt(key)) ?: throw InvalidDeviceReply()
    valid(value <= 9_007_199_254_740_991.0 && value % 1.0 == 0.0)
    return value.toLong()
}

private fun JSONObject.time(key: String): Long? = integer(key)?.takeIf { it in 1..253_402_300_799_999L }

private fun JSONObject.rows(key: String, optional: Boolean = false): List<JSONObject> {
    if (optional && !has(key)) return emptyList()
    val rows = optJSONArray(key) ?: throw InvalidDeviceReply()
    valid(rows.length() <= 2000)
    return List(rows.length()) { rows.optJSONObject(it) ?: throw InvalidDeviceReply() }
}

private fun JSONObject.label(key: String) = deviceLabel(opt(key) as? String)

private val platforms = mapOf(
    "macos" to "macOS", "ios" to "iOS", "ipados" to "iPadOS", "watchos" to "watchOS",
    "visionos" to "visionOS", "tvos" to "tvOS", "linux" to "Linux", "windows" to "Windows",
    "win32" to "Windows", "android" to "Android",
)

private fun JSONObject.identity(): DeviceIdentity {
    val platform = (label("platform") ?: label("osLabel"))?.let {
        val first = it.substringBefore(' ')
        (platforms[first.lowercase(Locale.ROOT)] ?: first) + it.substring(first.length)
    }
    return DeviceIdentity(
        alias = label("operatorLabel"),
        displayName = label("displayName"),
        client = label("clientId"),
        mode = label("clientMode"),
        platform = platform,
        family = label("deviceFamily"),
        model = label("modelIdentifier"),
        version = label("version") ?: label("coreVersion"),
    )
}

private val knownScopes = setOf(
    "operator.read", "operator.write", "operator.pairing", "operator.approvals", "operator.admin",
    "operator.sessions.read", "operator.sessions.write", "operator.questions", "operator.talk",
    "operator.talk.secrets",
)
private val knownRoles = setOf("operator", "node")
private const val OTHER_ACCESS = "Other access hidden"

private fun JSONObject.access(key: String, allowed: Set<String>): List<String> {
    if (isNull(key)) return emptyList()
    val values = optJSONArray(key) ?: throw InvalidDeviceReply()
    valid(values.length() <= 128)
    return List(values.length()) { (values.opt(it) as? String)?.takeIf { it in allowed } ?: OTHER_ACCESS }.distinct()
}

private fun JSONObject.roles(): List<String> {
    val roles = access("roles", knownRoles)
    if (isNull("role")) return roles
    val single = (opt("role") as? String)?.takeIf { it in knownRoles } ?: OTHER_ACCESS
    return (roles + single).distinct()
}

private val knownCapabilities = mapOf(
    "browser" to "Browser", "canvas" to "Canvas", "screen" to "Screen", "computer" to "Computer",
    "desktop" to "Desktop", "file" to "Files", "system" to "System", "mcp" to "MCP",
    "local-inference" to "Local inference", "camera" to "Camera", "talk" to "Talk",
    "location" to "Location", "notifications" to "Notifications", "contacts" to "Contacts",
    "calendar" to "Calendar", "reminders" to "Reminders", "device" to "Device", "photos" to "Photos",
    "sms" to "SMS", "health" to "Health", "motion" to "Motion",
)
private val runtimes = setOf(
    "claude-sessions", "codex-cli-sessions", "codex-app-server-threads", "opencode-sessions", "pi-sessions",
)

private fun JSONObject.capabilities(): List<String> {
    val caps = optJSONArray("caps") ?: return emptyList()
    val values = (0 until minOf(caps.length(), 128)).mapNotNull {
        (caps.opt(it) as? String)?.takeIf { name -> name.length <= 48 }?.lowercase(Locale.ROOT)
    }.distinct()
    val count = values.count { it in runtimes }
    return buildList {
        if (count > 0) add(if (count == 1) "1 runtime" else "$count runtimes")
        addAll(values.mapNotNull(knownCapabilities::get))
    }
}

private fun percentUsed(total: Double?, available: Double?): Int? {
    if (total == null || total <= 0 || available == null || available !in 0.0..total) return null
    return ((1.0 - available / total) * 100).roundToInt()
}

private fun JSONObject.stats(system: Boolean = false): DeviceStats? {
    val host = if (system) this else child("hostStats")
    val slots = child("workerSlots")?.let { row ->
        val capacity = row.integer("capacity") ?: row.integer("total") ?: return@let null
        val used = row.integer("used") ?: row.integer("active") ?: row.integer("available")?.let { capacity - it }
        if (capacity > 0 && used != null && used in 0..capacity) "$used of $capacity in use" else null
    }
    val disk = host?.optJSONArray("disks")?.optJSONObject(0)?.takeIf { it.visible() }
    val load = host?.let { number((it.optJSONArray("loadAverage") ?: it.optJSONArray("loadAvg"))?.opt(0)) }
    val stats = DeviceStats(
        cores = host?.integer("cpuCount")?.takeIf { it in 1..65_536L }?.toInt(),
        load = load?.takeIf { it <= 1_000_000.0 },
        cpuPercent = host?.numberAt("cpuPercent", "cpu")?.takeIf { it <= 100 }?.roundToInt(),
        memoryPercent = percentUsed(host?.numberAt("memoryTotalBytes", "memTotal"), host?.numberAt("memoryFreeBytes", "memFree")),
        diskPercent = percentUsed(
            host?.numberAt("diskTotalBytes") ?: disk?.numberAt("totalBytes"),
            host?.numberAt("diskAvailableBytes") ?: disk?.numberAt("availableBytes", "freeBytes"),
        ),
        slots = slots,
        uptimeMs = host?.integer("uptimeMs"),
        sampledAt = host?.time("updatedAtMs"),
    )
    return stats.takeUnless { it == DeviceStats() }
}

/** Decode by field. No raw diagnostics, addresses, gateway text or arbitrary nested objects reach the UI. */
internal class DeviceWire(private val owner: DeviceOwner) {
    private fun checkOwner(row: JSONObject) {
        valid(row.visible())
        if (!row.isNull("accountId") && row.opt("accountId") != owner.account) throw DeviceOwnerMismatch()
        for (field in listOf("agentId", "profileId", "profile", "effectiveAgentId", "requestedAgentId")) {
            if (!row.isNull(field) && row.opt(field) != owner.profile) throw DeviceOwnerMismatch()
        }
        for (field in listOf("authenticatedDeviceId", "selfDeviceId", "currentDeviceId")) {
            if (row.has(field) && row.opt(field) != owner.self) throw DeviceOwnerMismatch()
        }
    }

    fun checkReply(reply: JSONObject) {
        checkOwner(reply)
        valid(reply.isNull("error") && reply.isNull("errorCode") && reply.isNull("errorMessage"))
        for (field in listOf("ok", "success", "applied", "complete")) valid(!reply.has(field) || reply.opt(field) == true)
        for (field in listOf("stale", "partial", "truncated", "hasMore", "hasNextPage", "failed", "denied", "deliveryUncertain")) {
            valid(!reply.has(field) || reply.opt(field) == false)
        }
        valid(reply.isNull("nextCursor") && reply.isNull("nextPage") && reply.isNull("nextOffset"))
        for (field in listOf("status", "state")) {
            if (reply.has(field)) valid((reply.opt(field) as? String)?.lowercase(Locale.ROOT) in
                setOf("ok", "success", "ready", "removed", "unpaired", "completed", "connected", "offline"))
        }
    }

    private fun record(raw: JSONObject, node: Boolean): PairRecord {
        checkOwner(raw)
        val key = if (node) "nodeId" else "deviceId"
        val id = publicDeviceId(if (raw.has(key)) raw.opt(key) else raw.opt("id")) ?: throw InvalidDeviceReply()
        for (field in listOf("deviceId", "nodeId", "id")) valid(!raw.has(field) || raw.opt(field) == id)
        val self = listOf("isSelf", "isThisDevice", "isCurrent", "isCurrentDevice", "self")
            .mapNotNull { raw.flag(it) }.distinct()
        valid(self.size <= 1)
        val identity = raw.identity()
        val roles = raw.roles()
        val scopes = raw.access("scopes", knownScopes)
        val via = when (raw.opt("approvedVia")) {
            "token" -> "Sign-in"
            else -> raw.label("approvedVia")
        }
        val visibleNames = listOf("operatorLabel", "displayName", "clientId", "clientMode", "platform",
            "deviceFamily", "modelIdentifier", "version", "coreVersion")
            .all { raw.isNull(it) || raw.opt(it) == "" || raw.label(it) != null }
        return PairRecord(
            id = id, explicitId = raw.has(key), identity = identity, roles = roles, scopes = scopes,
            connected = raw.flag("connected"), paired = raw.flag("paired"), self = self.singleOrNull(),
            approvedVia = via, approvedAt = raw.time("approvedAtMs"),
            createdAt = raw.time("createdAtMs"), seenAt = raw.time("lastSeenAtMs"),
            connectedAt = raw.time("connectedAtMs"), capabilities = if (node) raw.capabilities() else emptyList(),
            stats = if (node) raw.stats() else null,
            complete = visibleNames && (raw.isNull("approvedVia") || via != null) &&
                OTHER_ACCESS !in roles && OTHER_ACCESS !in scopes,
        )
    }

    private fun records(rows: List<JSONObject>, node: Boolean): List<PairRecord> {
        val records = rows.map { record(it, node) }
        valid(records.distinctBy { it.id.lowercase(Locale.ROOT) }.size == rows.size)
        return records
    }

    fun pairings(reply: JSONObject, node: Boolean): PairList {
        checkReply(reply)
        val paired = if (node && !reply.has("paired")) null else records(reply.rows("paired"), node)
        if (paired != null) {
            valid(paired.none { it.paired == false })
            for (field in listOf("pairedCount", "totalPaired", "totalCount", "total")) {
                valid(reply.integer(field)?.let { it == paired.size.toLong() } != false)
            }
        }
        val pending = reply.rows("pending", optional = true).map { row ->
            checkOwner(row)
            val id = publicDeviceId(if (row.has("requestId")) row.opt("requestId") else row.opt("id"))
                ?: throw InvalidDeviceReply()
            val identityField = if (node) "nodeId" else "deviceId"
            val claimedId = publicDeviceId(row.opt(identityField))
            valid(row.isNull(identityField) || claimedId != null)
            if (!row.isNull("deviceId") && !row.isNull("nodeId")) valid(row.opt("deviceId") == row.opt("nodeId"))
            PairRequest(
                requestId = id, node = node,
                deviceId = claimedId,
                identity = row.identity(), roles = if (node) (row.roles() + "node").distinct() else row.roles(),
                scopes = row.access("scopes", knownScopes), repair = row.flag("isRepair") == true,
                requestedAt = row.time("ts") ?: row.time("createdAtMs"),
                capabilities = if (node) row.capabilities() else emptyList(),
            )
        }
        valid(pending.distinctBy { it.requestId }.size == pending.size)
        return PairList(paired, pending)
    }

    fun nodes(reply: JSONObject): List<PairRecord> {
        checkReply(reply)
        return records(reply.rows("nodes"), node = true)
    }

    fun presence(reply: JSONObject): List<LiveDevice> {
        checkReply(reply)
        return reply.rows(if (reply.has("items")) "items" else "presence").mapNotNull { row ->
            if (!row.visible() || (row.opt("reason") as? String).equals("disconnect", ignoreCase = true)) return@mapNotNull null
            checkOwner(row)
            val identity = row.identity()
            LiveDevice(
                publicDeviceId(row.opt("deviceId")), publicDeviceId(row.opt("instanceId")),
                (row.opt("mode") as? String).equals("gateway", ignoreCase = true),
                DeviceIdentity(platform = identity.platform, family = identity.family, model = identity.model,
                    version = identity.version),
                row.time("ts"), row.integer("lastInputSeconds"),
            )
        }
    }

    fun report(reply: JSONObject, nodeId: String? = null): NodeReport {
        checkReply(reply)
        val row = if (nodeId != null && reply.has("node")) reply.child("node") ?: throw InvalidDeviceReply() else reply
        checkOwner(row)
        if (nodeId != null) {
            valid(row.opt("nodeId") == nodeId)
            for (item in listOf(row, reply)) for (key in listOf("id", "deviceId", "nodeId")) {
                valid(!item.has(key) || item.opt(key) == nodeId)
            }
        }
        val identity = row.identity()
        // Do not retain hostnames or labels from the separate diagnostic endpoint.
        return NodeReport(
            DeviceIdentity(platform = identity.platform, family = identity.family, model = identity.model, version = identity.version),
            if (nodeId == null) emptyList() else row.capabilities(),
            row.stats(system = nodeId == null),
        )
    }

    fun acknowledged(reply: JSONObject, kind: Unpair, target: String): Boolean {
        checkReply(reply)
        // Accept the native ID echo or an explicit success bit. An envelope, pending job or an
        // unrelated result can never stand in for an acknowledgment of this particular operation.
        val accepted = setOf(
            "ok", "success", "removed", "unpaired", "applied", "paired", "id", kind.field,
            "accountId", "agentId", "profile", "profileId", "authenticatedDeviceId", "selfDeviceId",
            "currentDeviceId", "status", "state", "complete", "error", "errorCode", "errorMessage",
        )
        valid(reply.keys().asSequence().all { it in accepted })
        for (field in listOf("status", "state")) {
            if (reply.has(field)) valid((reply.opt(field) as? String)?.lowercase(Locale.ROOT) in
                setOf("ok", "success", "removed", "unpaired", "completed"))
        }
        for (field in listOf("id", kind.field)) valid(!reply.has(field) || reply.opt(field) == target)
        valid(!reply.has("removed") || reply.opt("removed") == true)
        valid(!reply.has("unpaired") || reply.opt("unpaired") == true)
        valid(!reply.has("paired") || reply.opt("paired") == false)
        return reply.opt(kind.field) == target || reply.opt("removed") == true || reply.opt("unpaired") == true ||
            reply.opt("ok") == true || reply.opt("success") == true
    }
}
