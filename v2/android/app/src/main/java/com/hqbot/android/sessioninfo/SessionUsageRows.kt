package com.hqbot.android.sessioninfo

import java.math.BigDecimal
import java.math.RoundingMode
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Currency
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.math.roundToLong

internal fun Double?.validCost(): Double? = this?.takeIf { it.isFinite() && it >= 0.0 }

// Keep malformed timestamps, including milliseconds supplied as seconds, out of the countdown.
internal fun SessionUsage.cacheDeadlineMillis(): Long? =
    cacheWarmUntil?.takeIf { it.isFinite() && it >= 0.0 && it < 253_402_300_800.0 }
        ?.let { (it * 1000).roundToLong() }

/** One formatting pass. No mutable number formatter is shared between callers. */
internal class UsageFormat(private val locale: Locale) {
    private val decimal by lazy(LazyThreadSafetyMode.NONE) {
        NumberFormat.getNumberInstance(locale).apply {
            isGroupingUsed = false
            maximumFractionDigits = 1
        }
    }

    fun count(value: Long): String {
        if (value < 1_000L) return decimal.format(value)
        var unit = 1_000L
        for (suffix in "KMBT") {
            // Carry at 999.95 of each unit. Compare before rounding so even Long.MAX_VALUE is safe.
            if (value < unit * 1_000 - unit / 20) {
                val tenths = (value + unit / 20) / (unit / 10)
                return decimal.format(tenths / 10.0) + suffix
            }
            unit *= 1_000
        }
        return "999T+"
    }

    fun cost(value: Double): String {
        if (!value.isFinite() || value < 0) return ""
        val places = if (value < 0.01) 4 else 2
        return NumberFormat.getCurrencyInstance(locale).apply {
            currency = Currency.getInstance("USD")
            minimumFractionDigits = places
            maximumFractionDigits = places
            isGroupingUsed = false
        }.format(BigDecimal.valueOf(value).setScale(places, RoundingMode.HALF_UP))
    }

    private fun rounded(value: Double, places: Int) =
        decimal.format(BigDecimal.valueOf(value).setScale(places, RoundingMode.HALF_UP))

    private fun percent(shown: Int): String = NumberFormat.getPercentInstance(locale).format(shown / 100.0)

    fun rows(
        usage: SessionUsage?,
        storedCost: Double?,
        storedCostIsActual: Boolean,
        price: String?,
        nowMillis: Long,
        zone: ZoneId,
    ): List<SessionInfoRow> = buildList {
        if (usage != null) {
            context(usage)?.let { add(it) }
            tokens(usage)?.let { add(it) }
            cache(usage)?.let { add(it) }
            usage.cacheDeadlineMillis()?.let { add(promptCache(it, nowMillis, zone)) }
            speed(usage)?.let { add(it) }
        }

        // A reported zero supersedes the stored estimate, even though it has no Cost row.
        val live = usage?.costUsd.validCost()
        val amount = live ?: storedCost.validCost()
        if (amount != null && amount > 0) {
            val parts = buildList {
                if (live == null && !storedCostIsActual) add("Estimated")
                when (price) {
                    null, "No price listed" -> Unit
                    "Included" -> add("Included in your plan")
                    "Free" -> add("Free model")
                    // The model picker already includes the unit and can append plan limits.
                    else -> add(if ("per 1M" !in price && listOf(" in", " out", " cached").any { price.endsWith(it) })
                        "$price per 1M" else price)
                }
            }
            add(SessionInfoRow("Cost", cost(amount), parts.note()))
        }
    }

    private fun context(usage: SessionUsage): SessionInfoRow? {
        val capacity = usage.contextMax?.takeIf { it > 0 } ?: return null
        val used = usage.contextUsed?.takeIf { it >= 0 }?.coerceAtMost(capacity)
        val fraction = usage.contextPercent?.takeIf { it.isFinite() }
            ?: used?.let { it.toDouble() / capacity * 100 } ?: return null
        val shown = fraction.coerceIn(0.0, 100.0).roundToInt()
        val value = (if (usage.contextEstimated == true) "~" else "") + percent(shown)
        val parts = buildList {
            if (used != null) {
                add("${count(used)} of ${count(capacity)}")
                add("${count(capacity - used)} left")
            }
            usage.compressions?.takeIf { it > 0 }?.let { add("compressed ${decimal.format(it)}×") }
        }
        return SessionInfoRow("Context", value, parts.note(), bar = shown / 100.0)
    }

    private fun tokens(usage: SessionUsage): SessionInfoRow? {
        val total = usage.total?.takeIf { it > 0 } ?: return null
        val sent = usage.prompt?.takeIf { it > 0 } ?: usage.input?.takeIf { it >= 0 }
        val received = usage.output?.takeIf { it >= 0 }
        val parts = buildList {
            if ((sent ?: 0L) > 0 || (received ?: 0L) > 0) {
                sent?.let { add("${count(it)} in") }
                received?.let { add("${count(it)} out") }
            }
            usage.reasoning?.takeIf { it > 0 }?.let { add("${count(it)} reasoning") }
        }
        return SessionInfoRow("Tokens", count(total), parts.note())
    }

    private fun cache(usage: SessionUsage): SessionInfoRow? {
        val prompt = usage.prompt?.takeIf { it > 0 } ?: return null
        val hit = usage.cacheHitPercent?.takeIf { it.isFinite() && it >= 0 }?.coerceAtMost(100.0)
            ?: return null
        val shown = hit.roundToInt()
        val cached = (prompt.toDouble() * hit / 100).roundToLong()
        val fresh = usage.input?.takeIf { it > 0 }?.let { " · ${count(it)} new" }.orEmpty()
        return SessionInfoRow(
            "Cache", percent(shown), "~${count(cached)} from cache$fresh", bar = shown / 100.0,
        )
    }

    private fun promptCache(deadline: Long, nowMillis: Long, zone: ZoneId): SessionInfoRow {
        if (deadline <= nowMillis) {
            return SessionInfoRow("Prompt Cache", "Cold", "Next message re-processes the prompt")
        }
        val minutes = (deadline - nowMillis) / 60_000
        val remaining = when {
            minutes == 0L -> "<1m"
            minutes < 60 -> "${decimal.format(minutes)}m"
            minutes % 60 == 0L -> "${decimal.format(minutes / 60)}h"
            else -> "${decimal.format(minutes / 60)}h ${decimal.format(minutes % 60)}m"
        }
        val clock = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).withZone(zone)
            .format(Instant.ofEpochMilli(deadline)).replace('\u202f', ' ')
        return SessionInfoRow("Prompt Cache", "Live · $remaining", "Warm until $clock")
    }

    private fun speed(usage: SessionUsage): SessionInfoRow? {
        val calls = usage.calls?.takeIf { it > 0 }
        val latency = usage.secondsPerCall?.takeIf { it.isFinite() && it > 0 }
            ?.let { "${rounded(it, 1)} s a call" }
        val rate = usage.tokensPerSecond?.takeIf { it.isFinite() && it > 0 }
            ?: return calls?.let { SessionInfoRow("Calls", decimal.format(it), latency) }
        val callLabel = calls?.let { if (it == 1) "1 call" else "${decimal.format(it)} calls" }
        val value = rounded(rate, if (rate < 10) 1 else 0) + " tokens/s"
        return SessionInfoRow("Speed", value, listOfNotNull(latency, callLabel).note())
    }

    private fun List<String>.note(): String? = takeIf { it.isNotEmpty() }?.joinToString(" · ")
}
