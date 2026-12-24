package com.hqbot.android.clawinfo

import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

internal enum class MemorySource(val label: String, val wire: String?) {
    All("All sources", null), Memory("Memory", "memory"), Sessions("Sessions", "sessions"),
}
internal enum class WikiCorpus(val label: String, val wire: String) {
    Wiki("Wiki", "wiki"), Memory("Memory", "memory"), All("All sources", "all"),
}
internal enum class ActivityPeriod(val label: String, val minutes: Int?, val buckets: Int) {
    Day("24 hours", 1440, 25), Week("7 days", 10080, 8), Month("30 days", 43200, 31), All("All time", null, 12),
}
internal enum class ReportPeriod(val label: String, val wire: String, val days: Int?) {
    Today("Today", "today", null), Week("7 days", "7d", 7), Month("30 days", "30d", 30),
    Quarter("90 days", "90d", 90), Year("1 year", "1y", 365), All("All time", "all", null),
    Custom("Custom dates", "custom", null),
}
internal enum class AuditKind(val label: String, val wire: String?) {
    All("All events", null), Agent("Agent runs", "agent_run"), Tool("Tool actions", "tool_action"),
    Message("Messages", "message"),
}
internal enum class AuditStatus(val label: String, val wire: String?) {
    All("All outcomes", null), Started("Started", "started"), Succeeded("Succeeded", "succeeded"),
    Failed("Failed", "failed"), Cancelled("Cancelled", "cancelled"), Timeout("Timed out", "timed_out"),
    Blocked("Blocked", "blocked"),
}

/** Remote selections are distinct from the local text filter. Nothing here is persisted. */
internal data class InfoOptions(
    val search: String = "",
    val source: MemorySource = MemorySource.All,
    val minimum: String = "",
    val versionTwo: Boolean = false,
    val corpus: WikiCorpus = WikiCorpus.Wiki,
    val localIndex: Boolean = false,
    val period: ActivityPeriod = ActivityPeriod.Week,
    val background: Boolean = false,
    val involvingMe: Boolean = false,
    val report: ReportPeriod = ReportPeriod.Month,
    val utc: Boolean = false,
    val start: LocalDate? = null,
    val end: LocalDate? = null,
    val auditKind: AuditKind = AuditKind.All,
    val auditStatus: AuditStatus = AuditStatus.All,
    val cursor: String? = null,
    val summarizeLogs: Boolean = false,
)

/** Navigation targets hold only typed lookups. No server names, URLs or parameters become actions. */
internal sealed class InfoRequest {
    class Root(val tab: InfoTab, val options: InfoOptions = InfoOptions()) : InfoRequest()
    class Local(val page: InfoPage) : InfoRequest()
    class Source(
        val path: String?,
        val reference: MemoryReference?,
        val first: Int?,
        val last: Int?,
    ) : InfoRequest()
    class Wiki(val lookup: String, val from: Int = 1) : InfoRequest()
    class Run(
        val run: String,
        val decisionCursor: String? = null,
        val executionCursor: String? = null,
    ) : InfoRequest()
    class Files(
        val session: String,
        val images: Boolean = false,
        val cursor: String? = null,
    ) : InfoRequest()
}

internal class MemoryReference(
    val provider: String,
    val id: String,
    val revision: String?,
    val fragment: String?,
)

internal data class InfoStat(val label: String, val value: String)
internal data class InfoPoint(val label: String, val value: Long)
internal data class InfoSeries(val title: String, val points: List<InfoPoint>)

internal enum class InfoSort(val label: String) {
    Recent("Recent"), Tokens("Tokens"), Cost("Cost"), Messages("Messages"), Errors("Errors"),
}

internal data class InfoRow(
    val title: String,
    val detail: String? = null,
    val value: String? = null,
    val category: String? = null,
    val target: InfoRequest? = null,
    val fraction: Float? = null,
    val emphasized: Boolean = false,
    val ranks: Map<InfoSort, Double> = emptyMap(),
    val expires: Long? = null,
)

internal data class InfoGroup(val title: String, val rows: List<InfoRow>)

internal data class InfoPage(
    val groups: List<InfoGroup> = emptyList(),
    val stats: List<InfoStat> = emptyList(),
    val notices: List<String> = emptyList(),
    val series: InfoSeries? = null,
    val empty: String = "No information was reported.",
    val filterLabel: String? = null,
    val excerpt: MemoryExcerpt? = null,
    val versionTwo: Boolean = false,
) {
    val categories: List<String> by lazy {
        groups.flatMap { it.rows }.mapNotNull { it.category }.distinct()
    }

    val sorts: List<InfoSort> by lazy {
        InfoSort.entries.filter { key -> groups.any { group -> group.rows.any { key in it.ranks } } }
    }

    fun filtered(
        query: String,
        category: String?,
        sort: InfoSort? = null,
        now: Long = System.currentTimeMillis(),
    ): List<InfoGroup> {
        val terms = query.trim().split(Regex("\\s+")).filter(String::isNotBlank).take(12)
        return groups.mapNotNull { group ->
            val visible = group.rows.filter { row ->
                (row.expires == null || row.expires > now) &&
                    (category == null || row.category == category) && terms.all { term ->
                    sequenceOf(group.title, row.title, row.detail, row.value, row.category)
                        .any { it?.contains(term, ignoreCase = true) == true }
                }
            }
            if (visible.isEmpty()) null else group.copy(rows = if (sort == null) visible
                else visible.sortedByDescending { it.ranks[sort] })
        }
    }
}

internal fun group(title: String, vararg rows: InfoRow?): InfoGroup? =
    rows.filterNotNull().takeIf { it.isNotEmpty() }?.let { InfoGroup(title, it) }

internal fun fact(name: String, value: String?): InfoRow? = value?.let { InfoRow(name, value = it) }
internal fun stat(name: String, value: Long?): InfoStat? = value?.let { InfoStat(name, number(it)) }
internal fun stat(name: String, value: String?): InfoStat? = value?.let { InfoStat(name, it) }
internal fun localPage(vararg groups: InfoGroup?): InfoRequest.Local = InfoRequest.Local(
    InfoPage(groups = groups.filterNotNull()),
)

internal fun joined(vararg fields: String?): String? =
    fields.filterNotNull().filter(String::isNotBlank).joinToString(" · ").ifBlank { null }

internal fun Boolean?.words(yes: String = "On", no: String = "Off"): String? = when (this) {
    true -> yes
    false -> no
    null -> null
}

internal fun countLabel(value: Long?, noun: String, plural: String = noun + "s"): String? =
    value?.let { number(it) + " " + if (it == 1L) noun else plural }

internal fun fields(vararg pairs: Pair<String, Any?>): JSONObject = JSONObject().also { result ->
    pairs.forEach { (key, value) -> if (value != null) result.put(key, value) }
}

internal fun JSONObject.rawText(vararg keys: String): String? =
    keys.firstNotNullOfOrNull { opt(it) as? String }

internal fun JSONObject.flag(key: String): Boolean? = opt(key) as? Boolean

internal fun JSONObject.record(key: String): JSONObject? =
    optJSONObject(key)?.takeUnless { it.isPrivateInfo() }

internal fun JSONObject.array(vararg keys: String): JSONArray? =
    keys.firstNotNullOfOrNull { optJSONArray(it) }

internal fun JSONObject.requireArray(vararg keys: String): JSONArray =
    array(*keys) ?: throw InfoFailure(InfoProblem.Shape)

internal fun JSONArray.objects(max: Int = 500): List<JSONObject> =
    (0 until minOf(length(), max)).mapNotNull { optJSONObject(it)?.takeUnless(JSONObject::isPrivateInfo) }

internal fun JSONObject.rows(vararg keys: String, max: Int = 500): List<JSONObject> =
    array(*keys)?.objects(max).orEmpty()

internal fun JSONObject.amount(vararg keys: String): Double? = keys.firstNotNullOfOrNull { key ->
    (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() && it in 0.0..9_007_199_254_740_991.0 }
}

internal fun JSONObject.count(vararg keys: String): Long? =
    amount(*keys)?.takeIf { it % 1.0 == 0.0 }?.toLong()

internal fun JSONObject.lineNumber(key: String): Int? =
    count(key)?.takeIf { it in 1..10_000_000L }?.toInt()

internal fun sumKnown(values: Iterable<Long?>): Long? {
    var sum: Long? = null
    for (n in values) {
        if (n == null) continue
        if (n < 0 || Long.MAX_VALUE - n < (sum ?: 0L)) return null
        sum = (sum ?: 0L) + n
    }
    return sum
}

internal fun number(value: Long): String = NumberFormat.getIntegerInstance().format(value)

internal fun decimal(value: Double, digits: Int = 2): String = NumberFormat.getNumberInstance().apply {
    maximumFractionDigits = digits
}.format(value)

internal fun dollars(value: Double?): String? = value?.takeIf { it.isFinite() && it >= 0.0 }?.let {
    if (it > 0.0 && it < 0.0001) "<$0.0001"
    else NumberFormat.getCurrencyInstance(Locale.US).apply { maximumFractionDigits = 4 }.format(it)
}

internal fun byteSize(bytes: Long?): String? {
    if (bytes == null || bytes < 0) return null
    val units = listOf("B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB")
    var size = bytes.toDouble()
    var i = 0
    while (size >= 1024 && i < units.lastIndex) {
        size /= 1024
        i++
    }
    return decimal(size, 1) + " " + units[i]
}

internal fun duration(ms: Long?): String? = when {
    ms == null || ms < 0 -> null
    ms < 1000 -> "$ms ms"
    ms < 60_000 -> decimal(ms / 1000.0, 1) + " s"
    ms < 3_600_000 -> "${ms / 60_000} min ${ms / 1000 % 60} s"
    ms < 86_400_000 -> "${ms / 3_600_000} hr ${ms / 60_000 % 60} min"
    else -> "${ms / 86_400_000} d ${ms / 3_600_000 % 24} hr"
}

internal fun epochMillis(raw: Any?): Long? {
    val value = when (raw) {
        is Number -> raw.toDouble().takeIf { it.isFinite() && it > 0.0 }?.let {
            (if (it < 100_000_000_000.0) it * 1000.0 else it).toLong()
        }
        is String -> raw.takeIf { it.length <= 40 }?.let {
            runCatching { Instant.parse(it).toEpochMilli() }.getOrNull()
        }
        else -> null
    }
    return value?.takeIf { it in 1L..253_402_300_799_999L }
}

internal fun JSONObject.stamp(vararg keys: String): Long? =
    keys.firstNotNullOfOrNull { key -> epochMillis(opt(key)) }

internal fun timestamp(ms: Long?, zone: ZoneId = ZoneId.systemDefault()): String? = ms?.let {
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .format(Instant.ofEpochMilli(it).atZone(zone))
}

internal fun dateLabel(date: LocalDate): String = date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))

internal fun day(value: String?): LocalDate? = value?.takeIf { it.length == 10 }?.let {
    runCatching { LocalDate.parse(it) }.getOrNull()
}

internal fun JSONObject.date(vararg keys: String): String? = keys.firstNotNullOfOrNull { key ->
    timestamp(stamp(key)) ?: day(rawText(key))?.let(::dateLabel)
}

internal fun JSONObject.known(key: String, vararg choices: Pair<String, String>): String? {
    val value = rawText(key)?.lowercase(Locale.ROOT) ?: return null
    return choices.firstOrNull { it.first == value }?.second
}
