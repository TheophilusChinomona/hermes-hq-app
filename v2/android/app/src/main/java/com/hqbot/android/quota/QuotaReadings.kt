package com.hqbot.android.quota

import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.roundToInt

internal const val MINUTE = 60_000L
internal const val SUPPLEMENT_LIFETIME = 15 * MINUTE

internal enum class Level { Normal, Warning, Low }

internal data class MeterStyle(
    val precision: Int = 0,
    val warnUsed: Double = 75.0,
    val dangerUsed: Double = 90.0,
) {
    fun level(left: Double): Level {
        val used = (1.0 - left) * 100
        return when {
            used >= dangerUsed - 0.0001 -> Level.Low
            used >= warnUsed - 0.0001 -> Level.Warning
            else -> Level.Normal
        }
    }
}

/** A fraction *remaining*, regardless of whether the source reported used_percent or left_fraction. */
internal data class Gauge(
    val title: String,
    val left: Double,
    val resetsAt: Long? = null,
    val modelOnly: Boolean = false,
    val style: MeterStyle = MeterStyle(),
    val expiresAt: Long? = null,
) {
    val label get() = if (modelOnly) "$title · Model limit" else title
    val level get() = style.level(left)
    val remaining get() = percentage(left, style.precision)
    val used get() = percentage(1.0 - left, style.precision) + " used"

    fun live(now: Long) = (resetsAt == null || resetsAt > now) && (expiresAt == null || expiresAt > now)
}

internal data class ModelShare(val model: String, val percent: Double) {
    fun formatted(locale: Locale = Locale.getDefault()): String =
        NumberFormat.getPercentInstance(locale).apply { maximumFractionDigits = 2 }.format(percent / 100)
}

internal data class QuotaBlock(
    val id: String,
    val brand: String,
    val name: String,
    val current: Boolean,
    val gauges: List<Gauge>,
    val notes: List<String> = emptyList(),
    val shares: List<ModelShare> = emptyList(),
) {
    // Only fall back to model caps if there is no account allowance at all.
    private val plan get() = gauges.filterNot { it.modelOnly }.ifEmpty { gauges }
    val lowest get() = plan.minOfOrNull { it.left } ?: Double.POSITIVE_INFINITY

    /** Pick the two tightest in plan order, then paint the last one on the outside. */
    fun rings(): List<Gauge> {
        val candidates = plan
        if (candidates.size <= 2) return candidates.reversed()
        return candidates.indices.sortedBy { candidates[it].left }.take(2).sortedDescending().map(candidates::get)
    }

    fun summary(now: Long? = null, use24Hour: Boolean? = null): String = buildList {
        add(name)
        gauges.forEach { gauge ->
            val reset = if (now != null && gauge.resetsAt != null) {
                " · Resets " + quotaClock(gauge.resetsAt, now, use24Hour = use24Hour)
            } else ""
            add("${gauge.label} ${gauge.remaining} left$reset")
        }
        addAll(notes)
    }.joinToString(", ")
}

internal data class QuotaMark(val block: QuotaBlock?, val overflow: Int = 0)

internal fun toolbarMarks(blocks: List<QuotaBlock>, slots: Int): List<QuotaMark> {
    val count = minOf(blocks.size, slots.coerceIn(1, 3))
    return List(count) { index ->
        if (count > 1 && index == count - 1 && blocks.size > count) QuotaMark(null, blocks.size - index)
        else QuotaMark(blocks[index])
    }
}

internal fun orderedBlocks(blocks: List<QuotaBlock>, lowestFirst: Boolean): List<QuotaBlock> =
    if (lowestFirst) blocks.sortedBy { it.lowest } else blocks.sortedByDescending { it.current }

internal data class NextReset(val name: String, val at: Long)

internal fun nextReset(blocks: List<QuotaBlock>, now: Long): NextReset? =
    blocks.asSequence().flatMap { block ->
        block.gauges.asSequence().mapNotNull { gauge ->
            val at = gauge.resetsAt ?: return@mapNotNull null
            if (gauge.live(now)) NextReset("${block.name} · ${gauge.label}", at) else null
        }
    }.minByOrNull { it.at }

// Keep exact-time disclosures with the same named window through a catalog reorder.
internal fun windowKeys(gauges: List<Gauge>): List<String> {
    val counts = mutableMapOf<String, Int>()
    return gauges.map { gauge ->
        val index = counts[gauge.label] ?: 0
        counts[gauge.label] = index + 1
        "${gauge.label}#$index"
    }
}

internal fun percentage(fraction: Double, precision: Int): String {
    val pct = if (fraction.isFinite()) fraction.coerceIn(0.0, 1.0) * 100 else 0.0
    if (precision != 1) return "${pct.roundToInt()}%"
    val tenths = (pct * 10).roundToInt()
    return when {
        pct > 0 && tenths == 0 -> "<0.1%"
        pct < 100 && tenths == 1000 -> ">99.9%"
        else -> "${tenths / 10}.${tenths % 10}%"
    }
}

internal fun untilReset(at: Long, now: Long): String {
    if (at <= now) return "soon"
    val total = (at - now + MINUTE - 1) / MINUTE
    val days = total / 1440
    val hours = total % 1440 / 60
    val mins = total % 60
    return when {
        days > 0 -> "in ${days}d" + if (hours > 0) " ${hours}h" else ""
        hours > 0 -> "in ${hours}h" + if (mins > 0) " ${mins}m" else ""
        else -> "in ${mins}m"
    }
}

internal fun quotaClock(
    at: Long,
    now: Long,
    exact: Boolean = false,
    locale: Locale = Locale.getDefault(),
    zone: ZoneId = ZoneId.systemDefault(),
    use24Hour: Boolean? = null,
): String {
    val date = Instant.ofEpochMilli(at).atZone(zone)
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val time = when (use24Hour) {
        true -> DateTimeFormatter.ofPattern("HH:mm", locale)
        false -> DateTimeFormatter.ofPattern("h:mm a", locale)
        null -> DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
    }
    return when {
        exact -> DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale).format(date) +
            ", " + time.format(date)
        date.toLocalDate() == today -> time.format(date)
        kotlin.math.abs(at - now) < 7 * 1440 * MINUTE ->
            DateTimeFormatter.ofPattern("EEE", locale).format(date) + " " + time.format(date)
        else -> DateTimeFormatter.ofPattern("MMM d", locale).format(date)
    }.replace('\u202f', ' ')
}

internal fun freshness(at: Long?, now: Long, use24Hour: Boolean? = null): String? {
    if (at == null) return null
    val minutes = (now - at) / MINUTE
    return when {
        minutes < 1 -> "Updated just now"
        minutes < 60 -> "Updated $minutes min ago"
        else -> "Updated " + quotaClock(at, now, use24Hour = use24Hour)
    }
}
