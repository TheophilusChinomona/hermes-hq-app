package com.hqbot.android.clawcron

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.DateTimeException
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import org.json.JSONObject

internal val cronZones: List<String> by lazy { (ZoneId.getAvailableZoneIds() + "UTC").sorted() }

internal fun instantLabel(ms: Long, zone: ZoneId = ZoneId.systemDefault()): String {
    val formatter = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .withLocale(Locale.getDefault()).withZone(zone)
    val instant = Instant.ofEpochMilli(ms)
    return "${formatter.format(instant)} · ${zone.id} (${zone.rules.getOffset(instant)})"
}

internal fun durationLabel(ms: Long): String = when {
    ms < 1000 -> "$ms ms"
    ms < 60_000 -> "${BigDecimal.valueOf(ms, 3).stripTrailingZeros().toPlainString()} s"
    else -> "${ms / 60_000} min ${ms / 1000 % 60} s"
}

internal fun digits(value: String, min: Long, max: Long, error: String): Long {
    val n = value.takeIf { it.length in 1..16 && it.all { c -> c in '0'..'9' } }?.toLongOrNull()
    return n?.takeIf { it in min..max } ?: throw CronProblem(error)
}

private val intervalPattern = Regex(
    """every\s+([0-9]{1,16}(?:\.[0-9]{1,12})?)\s*(d(?:ays?)?|h(?:ours?)?|m(?:inutes?)?|s(?:econds?)?)""",
    RegexOption.IGNORE_CASE,
)
private val oncePattern = Regex("""[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,9})?)?(?:Z|[+-][0-9]{2}:[0-9]{2})""")
private val units = linkedMapOf("d" to 86_400_000L, "h" to 3_600_000L, "m" to 60_000L, "s" to 1000L)
private fun intervalWords(ms: Long): String {
    units.forEach { (suffix, size) -> if (ms % size == 0L) return "every ${ms / size}$suffix" }
    return "every ${BigDecimal.valueOf(ms, 3).stripTrailingZeros().toPlainString()}s"
}

private const val INVALID_EXPRESSION = "Enter a five or six field cron expression with valid times, days and months."
private val monthNames = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ")
private val weekdayNames = "SUN MON TUE WED THU FRI SAT".split(" ")

// OpenClaw accepts lists, ranges, steps, names, optional seconds and nth weekdays.
// Keep anything outside this grammar readable on the gateway without rewriting it here.
private fun checkExpression(line: String) {
    val fields = line.split(" ")
    verifyCron(fields.size in 5..6, INVALID_EXPRESSION)
    val domains = listOf(0..59, 0..59, 0..23, 1..31, 1..12, 0..7).takeLast(fields.size)
    for ((index, token) in fields.withIndex()) {
        val field = index + 6 - fields.size
        val range = domains[index]
        fun value(s: String): Int {
            val name = when (field) {
                4 -> monthNames.indexOf(s.uppercase(Locale.ROOT)).takeIf { it >= 0 }?.plus(1)
                5 -> weekdayNames.indexOf(s.uppercase(Locale.ROOT)).takeIf { it >= 0 }
                else -> null
            }
            return name ?: digits(s, range.first.toLong(), range.last.toLong(), INVALID_EXPRESSION).toInt()
        }
        if (token == "?" && (field == 3 || field == 5)) continue
        if (token == "L" && field == 3) continue
        for (item in token.split(',')) {
            val step = item.split('/')
            verifyCron(step.size <= 2, INVALID_EXPRESSION)
            if (step.size == 2) digits(step[1], 1, (range.last - range.first + 1).toLong(), INVALID_EXPRESSION)
            if (step[0] == "*") continue
            val nth = step[0].split('#')
            if (nth.size > 1) {
                verifyCron(field == 5 && step.size == 1 && nth.size == 2, INVALID_EXPRESSION)
                value(nth[0])
                digits(nth[1], 1, 5, INVALID_EXPRESSION)
                continue
            }
            val ends = step[0].split('-')
            verifyCron(ends.size in 1..2, INVALID_EXPRESSION)
            val start = value(ends.first())
            if (ends.size == 2) verifyCron(value(ends.last()) >= start, INVALID_EXPRESSION)
        }
    }
}

internal data class Timing(
    val expression: String = "0 9 * * *",
    val zone: String = "",
    val stagger: String = "",
    val anchor: String = "",
) {
    fun parse(): Rule {
        verifyCron(expression.length <= 512 && !expression.contains('\n') && !expression.contains('\r'), INVALID_EXPRESSION)
        val line = expression.trim().replace(Regex("""[ \t]+"""), " ")
        val interval = intervalPattern.matchEntire(line)
        if (interval != null) {
            verifyCron(zone.isBlank() && stagger.isBlank(), "Time zone and stagger apply only to cron expressions.")
            val unit = interval.groupValues[2].first().lowercaseChar().toString()
            val ms = BigDecimal(interval.groupValues[1]).multiply(BigDecimal.valueOf(units.getValue(unit)))
                .setScale(0, RoundingMode.HALF_UP)
            verifyCron(ms >= BigDecimal.valueOf(1000) && ms <= BigDecimal.valueOf(MAX_WIRE_INTEGER),
                "Choose an interval of at least one second within the supported range.")
            val anchorMs = anchor.trim().takeIf { it.isNotEmpty() }?.let {
                digits(it, 0, MAX_INSTANT_MS, "Enter an interval anchor in Unix milliseconds.")
            }
            return Rule.Interval(ms.toLong(), anchorMs)
        }
        if (line.startsWith("every", ignoreCase = true)) {
            throw CronProblem("Enter an interval such as every 15m or every 1.5 hours.")
        }
        if (line.length >= 10 && line.getOrNull(4) == '-' && line.getOrNull(7) == '-') {
            verifyCron(zone.isBlank() && stagger.isBlank() && anchor.isBlank(), "Remove recurring options from a one-time job.")
            val error = "Include a valid date, time and offset, such as 2032-06-04T09:00:00Z."
            verifyCron(oncePattern.matches(line), error)
            val instant = try {
                OffsetDateTime.parse(line).toInstant()
            } catch (_: DateTimeException) {
                throw CronProblem(error)
            }
            return Rule.Once(line, instant.toEpochMilli())
        }
        verifyCron(anchor.isBlank(), "An interval anchor applies only to intervals.")
        checkExpression(line)
        val tz = zone.trim()
        verifyCron(tz.isEmpty() || cronZones.binarySearch(tz) >= 0, "Choose a valid IANA time zone or use the gateway clock.")
        val ms = stagger.trim().takeIf { it.isNotEmpty() }?.let {
            digits(it, 0, 86_400_000L, "Enter a stagger between 0 and 86400000 milliseconds.")
        }
        return Rule.Cron(line, tz, ms)
    }
}

internal sealed interface Rule {
    val timing: Timing
    val summary: String
    fun wire(): JSONObject

    data class Cron(val expr: String, val zone: String, val staggerMs: Long?) : Rule {
        override val timing get() = Timing(expr, zone, staggerMs?.toString().orEmpty())
        override val summary get() = "${Preset.read(expr)?.summary ?: expr} · ${zone.ifEmpty { "Gateway time" }}"
        override fun wire() = JSONObject().put("kind", "cron").put("expr", expr).apply {
            if (zone.isNotEmpty()) put("tz", zone)
            if (staggerMs != null) put("staggerMs", staggerMs)
        }
    }

    data class Interval(val everyMs: Long, val anchorMs: Long?) : Rule {
        override val timing get() = Timing(intervalWords(everyMs), anchor = anchorMs?.toString().orEmpty())
        override val summary get() = timing.expression.replaceFirstChar { it.uppercase() }
        override fun wire() = JSONObject().put("kind", "every").put("everyMs", everyMs).apply {
            if (anchorMs != null) put("anchorMs", anchorMs)
        }
    }

    data class Once(val at: String, val ms: Long) : Rule {
        override val timing get() = Timing(at)
        override val summary get() = "Once · ${instantLabel(ms)}"
        override fun wire() = JSONObject().put("kind", "at").put("at", at)
    }
}

/** Unknown schedule options are never silently lost on edit or copy. */
internal fun storedRule(raw: JSONObject?): Rule? {
    if (raw == null) return null
    fun optionalNumber(key: String): String {
        if (!raw.hasValue(key)) return ""
        return raw.number(key)?.toString() ?: throw CronProblem(INVALID_REPLY)
    }
    return try {
        when (raw.raw("kind")) {
            "cron" -> {
                if (!raw.containsOnly("kind", "expr", "tz", "staggerMs") ||
                    raw.hasValue("tz") && raw.raw("tz") == null) return null
                val expr = raw.raw("expr") ?: return null
                Timing(expr, raw.raw("tz").orEmpty(), optionalNumber("staggerMs")).parse() as? Rule.Cron
            }
            "every" -> {
                if (!raw.containsOnly("kind", "everyMs", "anchorMs")) return null
                val ms = raw.number("everyMs")?.takeIf { it >= 1000L } ?: return null
                Timing(intervalWords(ms), anchor = optionalNumber("anchorMs")).parse() as? Rule.Interval
            }
            "at" -> {
                if (!raw.containsOnly("kind", "at")) return null
                Timing(raw.raw("at") ?: return null).parse() as? Rule.Once
            }
            else -> null
        }
    } catch (_: CronProblem) {
        null
    }
}
