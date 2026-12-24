package com.hqbot.android.cloud

import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.util.Locale
import java.util.TimeZone
import org.json.JSONArray
import org.json.JSONObject

internal fun JSONArray.members(max: Int = 500): List<Any> {
    checkCloud(length() <= max)
    return (0 until length()).mapNotNull { opt(it) }
}

internal fun JSONObject.first(vararg names: String): Any? =
    names.firstNotNullOfOrNull { name -> opt(name)?.takeUnless { it === JSONObject.NULL } }

internal fun JSONObject.flag(vararg names: String): Boolean? = first(*names) as? Boolean

private val sensitiveText = Regex(
    """(?i)(?:\bbearer\s|(?:password|access[ _-]?token|refresh[ _-]?token|secret|api[ _-]?key)\s*[:=]|""" +
        """\b(?:sk-|gh[pousr]_|xox[baprs]-|eyJ)[a-zA-Z0-9._-]{8,}|://|[?&](?:code|token)=)""",
)

internal fun safeCloudText(value: Any?, limit: Int = 128): String? =
    (value as? String)?.takeIf { text ->
        text.length in 1..limit && text.isNotBlank() && !sensitiveText.containsMatchIn(text) &&
            text.none { it.isISOControl() || it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' ||
                it == '\u200e' || it == '\u200f' || it == '\u2028' || it == '\u2029' }
    }?.trim()

internal fun JSONObject.label(vararg names: String): String? = names.firstNotNullOfOrNull { safeCloudText(opt(it)) }
internal fun JSONObject.identifier(vararg names: String): String? =
    names.firstNotNullOfOrNull { printable(opt(it), 256) }

internal fun positiveInt(item: Any?): Int? {
    val number = (item as? Number)?.toDouble() ?: return null
    return number.toInt().takeIf { it in 1..10_000_000 && it.toDouble() == number }
}

private val dollarPattern = Regex("""^-?(?:[0-9]{1,13}|[0-9]{1,3}(?:,[0-9]{3}){1,4})(?:\.[0-9]{1,8})?$""")
internal fun usd(value: Any?): BigDecimal? {
    val raw = when (value) {
        is Number -> value.toString()
        is String -> value.trim().removePrefix("$")
        else -> return null
    }
    if (!dollarPattern.matches(raw)) return null
    return raw.replace(",", "").toBigDecimalOrNull()
        ?.takeIf { it.abs() <= BigDecimal("1000000000000") }?.stripTrailingZeros()
}

internal fun BigDecimal.dollars(): String {
    val digits = stripTrailingZeros().scale().coerceAtLeast(2)
    return "$" + setScale(digits).toPlainString()
}

internal data class Spend(val monthly: BigDecimal? = null, val daily: BigDecimal? = null, val spent: BigDecimal? = null) {
    val line: String? get() = listOfNotNull(
        spent?.let { "${it.dollars()} so far" },
        daily?.let { "${it.dollars()} per day" },
        monthly?.let { "${it.dollars()} per month" },
    ).joinToString(" · ").ifEmpty { null }
}

/** A projection for an existing agent only. Never turn credit, units or elapsed time into a price. */
internal fun spendOf(value: Any?): Spend {
    val monthly = linkedSetOf<BigDecimal>()
    val daily = linkedSetOf<BigDecimal>()
    val spent = linkedSetOf<BigDecimal>()
    fun visit(node: JSONObject, depth: Int, parent: String) {
        if (depth > 4 || node.length() > 64) return
        for (key in node.keys()) {
            val item = node.opt(key)
            val path = parent + key.lowercase().filter { it in 'a'..'z' }
            if (listOf("balance", "credit", "rate", "cents", "unit", "hour", "second", "count", "time",
                    "elapsed", "agent", "disk", "memory", "cpu", "usage", "eur", "gbp").any { it in path }) continue
            if (item is JSONObject) {
                visit(item, depth + 1, path)
                continue
            }
            val amount = usd(item)?.takeIf { it.signum() >= 0 } ?: continue
            val normalized = path.removeSuffix("usd").removeSuffix("dollars")
            when {
                normalized.endsWith("month") || normalized.endsWith("monthly") ||
                    normalized.endsWith("monthlycost") || normalized.endsWith("monthlyestimate") -> monthly.add(amount)
                normalized.endsWith("day") || normalized.endsWith("daily") || normalized.endsWith("dailycost") -> daily.add(amount)
                listOf("todate", "sofar", "spent", "accrued", "incurred").any { normalized.endsWith(it) } -> spent.add(amount)
            }
        }
    }
    if (value is JSONObject) visit(value, 0, "")
    return Spend(monthly.singleOrNull(), daily.singleOrNull(), spent.singleOrNull())
}

internal data class ReferenceSize(val memory: Int, val cpus: Int, val disk: Int, val running: BigDecimal, val stopped: BigDecimal) {
    val daily get() = running.dollars()
    val month get() = (running * BigDecimal(30)).dollars()
}

// CloudPrices.swift at the pinned iOS revision. These are historical examples, never a quote or an eligibility check.
internal const val PRICE_DATE = "November 4, 2026"
internal val referenceMinimumCredit = BigDecimal("2.00")
internal fun referenceSize(key: String?): ReferenceSize? = when (key?.lowercase()) {
    "standard" -> ReferenceSize(2, 2, 25, BigDecimal("0.60"), BigDecimal("0.13"))
    "pro" -> ReferenceSize(4, 4, 25, BigDecimal("1.08"), BigDecimal("0.13"))
    "max" -> ReferenceSize(8, 4, 100, BigDecimal("2.50"), BigDecimal("0.50"))
    else -> null
}

internal fun regionName(code: String) = when (code.lowercase()) {
    "iad" -> "Virginia, US"
    "sjc" -> "California, US"
    "ord" -> "Chicago, US"
    "dfw" -> "Dallas, US"
    "lhr" -> "London"
    "ams" -> "Amsterdam"
    "fra" -> "Frankfurt"
    "cdg" -> "Paris"
    "nrt" -> "Tokyo"
    "sin" -> "Singapore"
    "syd" -> "Sydney"
    "gru" -> "São Paulo"
    "yyz" -> "Toronto"
    else -> code.uppercase(Locale.ROOT)
}

// Match the pinned phone's CloudRegions choices. This uses the local time zone
// only, sends no location and can never add a region the create tool didn't offer.
private val southAmericanZones = listOf(
    "Sao_Paulo", "Argentina", "Buenos_Aires", "Montevideo", "Santiago", "Lima",
    "Bogota", "Caracas", "La_Paz", "Asuncion", "Guayaquil", "Fortaleza", "Recife",
    "Bahia", "Belem", "Manaus", "Cuiaba", "Campo_Grande",
)
internal fun nearbyRegion(choices: List<String>, zone: TimeZone = TimeZone.getDefault()): String? {
    val id = zone.id
    val hours = zone.rawOffset / 3_600_000.0
    val preference = when {
        southAmericanZones.any { id.startsWith("America/$it") } -> listOf("gru", "iad")
        id.startsWith("America/") || id.startsWith("US/") || id.startsWith("Canada/") || id == "Pacific/Honolulu" ->
            if (hours <= -7) listOf("sjc", "iad") else listOf("iad", "sjc")
        id.startsWith("Australia/") || id.startsWith("Pacific/") -> listOf("syd", "nrt")
        id.startsWith("Asia/") || id.startsWith("Indian/") ->
            if (hours >= 5) listOf("nrt", "sin", "syd", "lhr") else listOf("lhr", "fra", "ams")
        id.startsWith("Europe/") || id.startsWith("Africa/") || id.startsWith("Atlantic/") ->
            listOf("lhr", "ams", "fra", "cdg", "iad")
        else -> listOf("iad")
    }
    return preference.firstOrNull { it in choices }
}

internal fun titleWord(key: String) = key.replace('_', ' ').replaceFirstChar { it.uppercaseChar() }

internal enum class MachineState(val title: String) {
    Running("Running"), Sleeping("Sleeping"), Stopped("Stopped"), Starting("Starting"),
    Building("Provisioning"), Changing("Changing"), Failed("Failed"), Deleted("Deleted"),
    Unknown("Status unavailable"),
}

internal enum class Health(val title: String) {
    Up("Healthy"), Down("Offline"), Degraded("Degraded"), Unknown("Not reported")
}

internal fun machineState(status: String?, sleeping: Boolean): MachineState = when (status?.lowercase()) {
    "failed", "error", "errored" -> MachineState.Failed
    "destroyed", "deleted" -> MachineState.Deleted
    "starting", "booting", "waking", "launching", "initializing" -> MachineState.Starting
    "creating", "provisioning", "deploying", "pending", "building", "installing", "queued" -> MachineState.Building
    "resizing", "updating", "stopping", "restarting", "destroying", "deleting", "migrating" -> MachineState.Changing
    "running", "started", "active", "healthy", "awake", "ready", "connected" ->
        if (sleeping) MachineState.Sleeping else MachineState.Running
    "paused", "suspended", "stopped", "sleeping", "asleep", "idle" ->
        if (sleeping) MachineState.Sleeping else MachineState.Stopped
    else -> MachineState.Unknown
}

internal fun healthOf(word: String?) = when (word?.lowercase()) {
    "healthy", "ok", "active", "up", "ready" -> Health.Up
    "unhealthy", "down", "error", "failed", "unreachable", "offline" -> Health.Down
    "warning", "degraded", "slow", "starting" -> Health.Degraded
    else -> Health.Unknown
}

internal data class Team(val enabled: Boolean, val platforms: List<String> = emptyList())

internal fun teamOf(root: Any?): Team? {
    if (root !is JSONObject) return null
    val nested = listOf("teamGateway", "team_gateway", "data", "status").mapNotNull { root.optJSONObject(it) }
    for (row in nested + root) {
        val enabled = row.flag("enabled", "isEnabled", "is_enabled", "relay", "relayEnabled", "relay_enabled", "on") ?: continue
        val apps = listOf("platforms", "linkedPlatforms", "linked_platforms", "links", "linked", "accounts", "identities")
            .flatMap { key -> row.optJSONArray(key)?.members(100).orEmpty() }
            .mapNotNull { item -> safeCloudText((item as? JSONObject)?.opt("platform") ?: item, 32) }
            .filter { it.matches(Regex("[a-zA-Z][a-zA-Z0-9 _-]{0,31}")) }
            .map { titleWord(it.lowercase()) }.distinct().sorted().take(24)
        return Team(enabled, apps)
    }
    return null
}

internal data class Agent(
    val id: String,
    val name: String,
    val state: MachineState,
    val health: Health = Health.Unknown,
    val address: String? = null,
    val size: String? = null,
    val memory: Int? = null,
    val cpu: Int? = null,
    val disk: Int? = null,
    val diskOffers: List<Int> = emptyList(),
    val region: String? = null,
    val model: String? = null,
    val version: String? = null,
    val updateAvailable: Boolean? = null,
    val canUpdate: Boolean? = null,
    val canResize: Boolean? = null,
    val canGrow: Boolean? = null,
    val envNames: List<String> = emptyList(),
    val team: Team? = null,
    val deletion: String? = null,
    val organization: String? = null,
    val scope: AccountScope = AccountScope(),
    val spend: Spend = Spend(),
    val named: Boolean = true,
) {
    val sleeping get() = state == MachineState.Sleeping
    val ready get() = address != null && (sleeping ||
        state == MachineState.Running && health in setOf(Health.Up, Health.Unknown))
    val pending get() = state in setOf(MachineState.Starting, MachineState.Building, MachineState.Changing)
    val statusLine get() = listOfNotNull(
        state.title, size?.let(::titleWord), region?.let(::regionName),
    ).joinToString(" · ")
    val resources get() = listOfNotNull(
        cpu?.let { "$it CPUs" }, memory?.let { "$it MB memory" }, disk?.let { "$it GB storage" },
    ).joinToString(" · ").ifEmpty { "Resources not reported" }
    val progress get() = when {
        pending -> when (state) {
            MachineState.Building -> "Nous is preparing the machine and installing Hermes."
            MachineState.Starting -> "Hermes is starting. Check again when the dashboard is ready."
            else -> "Nous is applying a change. Wait for it to finish before making another."
        }
        state == MachineState.Failed -> "The agent failed to start. Check its status in Nous Portal before trying again."
        state == MachineState.Deleted -> "Nous has deleted this agent."
        state == MachineState.Stopped -> "Start the agent to connect. Storage can still cost money while stopped."
        sleeping -> "Signing in wakes this agent and can resume compute charges."
        state == MachineState.Unknown -> "Refresh to verify the agent’s status."
        address == null -> "Waiting for a verified dashboard address."
        !ready -> "The dashboard isn’t ready. Refresh to check again."
        else -> null
    }
    override fun toString() = "Agent(${state.name})"
}

internal data class AccountScope(val account: String? = null, val org: String? = null) {
    fun agrees(other: AccountScope): Boolean =
        (account == null || other.account == null || account == other.account) &&
            (org == null || other.org == null || org == other.org)
    override fun toString() = "AccountScope"
}

internal fun JSONObject.scope() = AccountScope(
    identifier("account_id", "accountId"),
    identifier("org_id", "orgId", "organization_id", "organizationId") ?: optJSONObject("organization")?.identifier("id"),
)

internal val variableName = Regex("[A-Za-z_][A-Za-z0-9_]{0,127}")

internal fun deletionDate(value: Any?): String? {
    val date = safeCloudText(value, 48) ?: return null
    return runCatching { OffsetDateTime.parse(date).toString() }.getOrNull()
        ?: runCatching { LocalDate.parse(date).toString() }.getOrNull()
        ?: runCatching { Instant.parse(date).toString() }.getOrNull()
        ?: "Scheduled"
}
