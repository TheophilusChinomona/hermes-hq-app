package com.hqbot.android.billing

import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DateFormat
import java.text.NumberFormat
import java.time.OffsetDateTime
import java.time.format.DateTimeParseException
import java.util.Currency
import java.util.Date
import java.util.Locale
import org.json.JSONObject

// Read only typed display fields. JSONObject.optString would also serialize nested objects.
internal fun JSONObject.text(key: String): String? = (opt(key) as? String)?.takeIf { it.length <= 256 }
    ?.trim()?.takeIf { it.isNotEmpty() }

internal fun JSONObject.flag(key: String): Boolean? = opt(key) as? Boolean
internal fun JSONObject.finite(key: String): Double? = (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() }

internal fun JSONObject.rows(key: String, maximum: Int): List<JSONObject> {
    val array = optJSONArray(key) ?: return emptyList()
    return (0 until minOf(array.length(), maximum)).mapNotNull { array.optJSONObject(it) }
}

private val words = Regex("""[\p{L}\p{N}][\p{L}\p{M}\p{N} ._&()+,’'\-]{0,79}""")
private val modelWords = Regex("""[A-Za-z0-9][A-Za-z0-9._+-]{0,48}(?:/[A-Za-z0-9][A-Za-z0-9._+-]{0,48})?(?::[a-z0-9-]{1,14})?""")
private val privateText = Regex(
    """(?i)(?:[a-z0-9_-]{28,}|[a-f0-9]{16,}|(?:\d[ .-]?){7}|[a-z0-9][.][a-z]{2,}(?:\b|/)|""" +
        """(?:^|[^a-z0-9])(?:sk[-_]|pk_(?:test|live)|gh[pousr]_|github_pat_|xox[baprs]-|akia|aiza|eyJ|""" +
        """(?:pm|pi|cus|acct|org|sub|ch|in|tok|key|sess|auth|user|cred|client|agent|login|acc)_|""" +
        """(?:auth(?:orization)?|bearer|basic auth|api[ _-]?key|cookie|token|secret|password|private|passcode|credential|""" +
        """access[ _-]?key|otp|cvc|cvv|card|visa|mastercard|amex|stripe|https?|www)(?:$|[^a-z0-9])))"""
)

/** Drop an unsafe label as a whole. Never shorten a credential into a plausible display name. */
internal fun safeLabel(value: String?, model: Boolean = false): String? {
    val label = value ?: return null
    if (label.length !in 1..80 || label.count { it.isDigit() } >= 12 || privateText.containsMatchIn(label)) return null
    if (!words.matches(label) && !(model && modelWords.matches(label))) return null
    return label.takeIf { it.any(Char::isLetter) && ".." !in it }
}

internal fun JSONObject.label(key: String): String? = safeLabel(text(key))
internal fun JSONObject.modelName(key: String): String? = safeLabel(text(key), model = true)

private val decimal = Regex("""-?(?:[0-9]{1,10}|[0-9]{1,3}(?:,[0-9]{3}){1,2})(?:\.[0-9]{1,8})?""")

// Hermes serializes money as decimal USD strings. No arbitrary display text, rounding via Double,
// currency conversion, URLs, card suffixes, or assumptions that absent balances mean zero.
internal fun usdValue(value: String?, plain: Boolean = false): BigDecimal? {
    if (value == null || value.length > 32) return null
    val normalized = value.trim().replace('−', '-')
    val numeric = when {
        normalized.startsWith("-$") -> "-" + normalized.drop(2).trimStart()
        normalized.startsWith("$") -> normalized.drop(1).trimStart()
        plain -> normalized
        else -> return null
    }
    if (!decimal.matches(numeric)) return null
    return numeric.replace(",", "").toBigDecimalOrNull()
}

internal fun JSONObject.usd(display: String, fallback: String? = null): BigDecimal? =
    usdValue(text(display)) ?: fallback?.let { usdValue(text(it), plain = true) }

internal fun BigDecimal.money(locale: Locale = Locale.getDefault()): String =
    NumberFormat.getCurrencyInstance(locale).apply {
        currency = Currency.getInstance("USD")
        minimumFractionDigits = 2
        maximumFractionDigits = 2
        roundingMode = RoundingMode.HALF_UP
    }.format(this)

internal fun JSONObject.creditCount(key: String): BigDecimal? {
    val count = text(key) ?: return null
    return count.takeIf { decimal.matches(it) && !it.startsWith("-") }
        ?.replace(",", "")?.toBigDecimalOrNull()
}

internal fun BigDecimal.countText(locale: Locale = Locale.getDefault()): String =
    NumberFormat.getNumberInstance(locale).apply { maximumFractionDigits = 8 }.format(this)

internal fun percentLeft(fraction: Double, precision: Int = 0, locale: Locale = Locale.getDefault()): String {
    val formatter = NumberFormat.getPercentInstance(locale).apply {
        maximumFractionDigits = precision
        minimumFractionDigits = precision
        roundingMode = RoundingMode.HALF_UP
    }
    val remaining = fraction.coerceIn(0.0, 1.0)
    val step = if (precision == 1) 0.001 else 0.01
    return when {
        remaining > 0 && remaining < step -> "<" + formatter.format(step)
        remaining < 1 && remaining > 1 - step -> ">" + formatter.format(1 - step)
        else -> formatter.format(remaining)
    }
}

internal const val DAY_MS = 86_400_000L
private const val LAST_MS = 253_402_300_799_999L

internal fun millis(value: Any?): Long? {
    val numeric = (value as? Number)?.toDouble() ?: return null
    return numeric.toLong().takeIf { it in 1..LAST_MS && it.toDouble() == numeric }
}

internal fun instant(value: Any?): Long? {
    val date = value as? String ?: return null
    if (date.length !in 16..40) return null
    return try {
        OffsetDateTime.parse(date).toInstant().toEpochMilli().takeIf { it in 1..LAST_MS }
    } catch (_: DateTimeParseException) {
        null
    } catch (_: ArithmeticException) {
        null
    }
}

private val dateWords = Regex(
    """(?i)(?:today|tomorrow|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|""" +
        """aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)""" +
        """(?: +[0-9]{1,2})?(?:,? +[0-9]{4})?|[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}/[0-9]{1,2}/[0-9]{4})"""
)

internal fun JSONObject.dateLabel(key: String): String? = text(key)?.takeIf { dateWords.matches(it) }

internal fun localTime(at: Long, locale: Locale = Locale.getDefault()): String =
    DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale).format(Date(at))
        .replace('\u202f', ' ')

internal fun timeLeft(duration: Long): String {
    if (duration < 60_000L) return "under a minute"
    val minutes = (duration + 59_999L) / 60_000L
    val hours = minutes / 60
    val days = hours / 24
    return when {
        days > 0 -> if (hours % 24 == 0L) "${days}d" else "${days}d ${hours % 24}h"
        hours > 0 -> if (minutes % 60 == 0L) "${hours}h" else "${hours}h ${minutes % 60}m"
        else -> "${minutes}m"
    }
}
