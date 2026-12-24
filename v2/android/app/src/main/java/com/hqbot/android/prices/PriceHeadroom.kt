package com.hqbot.android.prices

import java.time.DateTimeException
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import org.json.JSONObject

internal const val USAGE_FRESH_MS = 15 * 60_000L

internal data class PriceWindow(
    val title: String,
    val left: Double, // percentage remaining, for both wire representations
    val resetsAt: Long?,
    val modelOnly: Boolean,
) {
    fun live(now: Long) = resetsAt == null || resetsAt > now
    val remaining: String get() {
        val text = String.format(Locale.US, "%.1f", left).removeSuffix(".0")
        // A tiny balance must not round to exhaustion or a partially used one to full.
        return when {
            left > 0 && text == "0" -> "<0.1% left"
            left < 100 && text == "100" -> ">99.9% left"
            else -> "$text% left"
        }
    }
}

internal data class PriceLimit(val resetsAt: Long?) {
    fun active(now: Long) = resetsAt == null || resetsAt > now
}

internal data class PriceLogin(
    val name: String,
    val windows: List<PriceWindow>,
    val limit: PriceLimit?,
    val signedOut: Boolean,
)

internal enum class Demand { None, Ask, Read, Missing }

internal data class Headroom(
    val name: String?,
    val windows: List<PriceWindow>,
    val logins: List<PriceLogin>,
    val paused: Boolean,
    val creditsPay: Boolean,
    val unavailable: Boolean,
    val limit: PriceLimit?,
    val demand: Demand,
    val demandExpires: Long? = null,
    val summaryLabel: String? = null,
    val partial: Boolean = false,
) {
    fun visible(now: Long): List<PriceWindow> = if (paused || unavailable ||
        (demandExpires != null && demandExpires <= now)) emptyList() else windows.filter { it.live(now) }

    // A cap on one model family and a pool of separate logins never describe the whole plan.
    fun primary(now: Long): PriceWindow? = if (logins.isNotEmpty() || limit?.active(now) == true || partial)
        null else visible(now).filterNot { it.modelOnly }.minByOrNull { it.left }

    fun shortSummary(now: Long): String? {
        val tightest = primary(now)
        return when {
            paused -> "Plan paused"
            limit?.active(now) == true -> "Provider rate limited"
            logins.isNotEmpty() -> if (logins.size == 1) "1 login" else "${logins.size} separate logins"
            demand == Demand.Ask -> "Usage on request"
            demandExpires != null && demandExpires <= now -> "Check usage again"
            unavailable || demand == Demand.Missing -> "Usage unavailable"
            tightest != null -> "${tightest.title} · ${tightest.remaining}"
            partial -> "Some limits unavailable"
            visible(now).isNotEmpty() -> "Model limits only"
            windows.isNotEmpty() -> "Reset passed"
            else -> null
        }
    }

    fun deadlines(): List<Long> = buildList {
        windows.mapNotNullTo(this) { it.resetsAt }
        logins.forEach { login ->
            login.windows.mapNotNullTo(this) { it.resetsAt }
            login.limit?.resetsAt?.let { add(it) }
        }
        limit?.resetsAt?.let { add(it) }
        demandExpires?.let { add(it) }
    }
}

internal fun priceTime(millis: Long, date: Boolean = true): String {
    val format = if (date) DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        else DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)
    val local = Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault())
    val shown = format.withLocale(Locale.getDefault()).format(local)
    return if (date) "$shown ${DateTimeFormatter.ofPattern("z").format(local)}" else shown
}

internal fun resetIn(resetsAt: Long, now: Long): String {
    val minutes = (resetsAt - now + 59_999) / 60_000
    return when {
        minutes <= 0 -> "Reset passed"
        minutes < 60 -> "Resets in ${minutes}m"
        minutes < 1440 -> "Resets in ${minutes / 60}h ${minutes % 60}m"
        else -> "Resets in ${minutes / 1440}d ${minutes % 1440 / 60}h"
    }
}

private fun resetMillis(raw: Any?): Long? {
    val n = raw as? Number ?: return null
    val millis = n.toLong()
    return millis.takeIf { it in 1L..253_402_300_799_999L && n.toDouble() == it.toDouble() }
}

private fun resetIso(raw: Any?): Long? {
    val text = (raw as? String)?.takeIf { it.length in 16..48 } ?: return null
    return try {
        val instant = OffsetDateTime.parse(text).toInstant()
        if (instant.epochSecond in 1L..253_402_300_799L) instant.toEpochMilli() else null
    } catch (_: DateTimeException) {
        null
    }
}

// An explicit restriction still applies if its release time is missing or unreadable.
private fun JSONObject.cooldown(key: String = "resets_at") = PriceLimit(resetIso(opt(key)))

internal fun readModelLimit(row: JSONObject, id: String): PriceLimit? {
    val limit = row.optJSONObject("limit") ?: return null
    if (limit.opt("scope") != "models") return null
    val models = limit.optJSONObject("models") ?: return null
    return if (models.has(id)) models.cooldown(id) else null
}

private const val maxWindows = 32
private const val maxLogins = 16

private fun JSONObject.gauges(): List<PriceWindow> = optJSONArray("gauges").objects(maxWindows).mapNotNull { item ->
    val reset = resetMillis(item.opt("resets_at_ms"))
    if (reset == null && !item.isNull("resets_at_ms")) return@mapNotNull null
    val fraction = (item.opt("left_fraction") as? Number)?.toDouble() ?: return@mapNotNull null
    if (fraction !in 0.0..1.0) return@mapNotNull null
    val scope = item.opt("scope")
    if (!item.isNull("scope") && scope != "all" && scope != "top_tier") return@mapNotNull null
    val label = item.opt("label") as? String ?: return@mapNotNull null
    val title = when (label) {
        "day" -> "Today"
        "week" -> "This week"
        "month" -> "This month"
        "top_tier" -> "Large models"
        else -> priceLabel(item.opt("title")) ?: priceLabel(label) ?: "Allowance"
    }
    PriceWindow(title, if (fraction == 0.0) 0.0 else 100.0 * fraction, reset,
        label == "top_tier" || scope == "top_tier")
}

private fun JSONObject.windows(summary: String? = null, maximum: Int = maxWindows): List<PriceWindow> =
    optJSONArray("windows").objects(maximum).mapIndexedNotNull { index, item ->
        val reset = resetIso(item.opt("resets_at"))
        if (reset == null && !item.isNull("resets_at")) return@mapIndexedNotNull null
        val used = (item.opt("used_percent") as? Number)?.toDouble() ?: return@mapIndexedNotNull null
        if (used !in 0.0..100.0) return@mapIndexedNotNull null
        val scope = item.opt("scope")
        if (!item.isNull("scope") && scope != "account" && scope != "model") return@mapIndexedNotNull null
        val title = summary?.takeIf { index == 0 } ?: priceLabel(item.opt("label")) ?: "Allowance"
        PriceWindow(title, 100.0 - used, reset, scope == "model")
    }

private fun JSONObject.login(index: Int, maximum: Int): PriceLogin {
    val state = opt("state")
    // Login IDs, warnings, pause reasons and endpoint text must never be rendered or searchable.
    return PriceLogin(
        name = priceLabel(opt("label")) ?: "Login ${index + 1}",
        windows = if (state == "ready" || state == "limited") windows(maximum = maximum) else emptyList(),
        limit = if (state == "limited") cooldown() else null,
        signedOut = state == "unavailable",
    )
}

internal fun readHeadroom(row: JSONObject): Headroom {
    val plan = row.optJSONObject("plan_usage")
    val paused = plan != null && !plan.isNull("paused_reason") &&
        (plan.opt("paused_reason") as? String)?.isBlank() != true
    val limit = row.optJSONObject("limit")?.takeIf { it.opt("scope") == "account" }?.cooldown()
    val usage = row.optJSONObject("usage")
    val accounts = usage?.optJSONArray("accounts")
    val gauges = plan?.optJSONArray("gauges")
    val pooled = (accounts?.length() ?: 0) > 0
    val invalidPool = usage != null && !usage.isNull("accounts") && accounts == null
    val invalidPlan = (!row.isNull("plan_usage") && plan == null) ||
        (plan != null && !plan.isNull("gauges") && gauges == null)
    val hasPlan = (gauges?.length() ?: 0) > 0
    val unavailable = invalidPool || invalidPlan || (!hasPlan && usage != null &&
        !usage.isNull("unavailable") && usage.opt("unavailable") != false)
    val ask = row.builtIn() && !pooled && !invalidPool && !invalidPlan && !paused && !hasPlan &&
        usage?.opt("on_demand") == true
    val summary = priceLabel(usage?.opt("summary_label"))
    // A pool is rendered together. Bound its total size, while keeping each login separate.
    var remaining = maxWindows
    var omitted = false
    val logins = if (paused || unavailable) emptyList() else
        accounts.objects(maxLogins).mapIndexed { index, account ->
            val login = account.login(index, remaining)
            remaining -= login.windows.size
            if ((account.opt("state") == "ready" || account.opt("state") == "limited") &&
                login.windows.size < (account.optJSONArray("windows")?.length() ?: 0)) omitted = true
            login
        }
    val windows = when {
        paused || unavailable || pooled || ask -> emptyList()
        hasPlan -> plan?.gauges().orEmpty()
        else -> usage?.windows(summary).orEmpty()
    }
    val partial = when {
        paused || unavailable || ask -> false
        pooled -> omitted || logins.size != accounts?.length()
        hasPlan -> windows.size != gauges?.length()
        else -> windows.size < (usage?.optJSONArray("windows")?.length() ?: 0)
    }
    return Headroom(priceLabel(plan?.opt("plan")), windows, logins, paused,
        plan?.opt("credits_pay") == true, unavailable, limit, if (ask) Demand.Ask else Demand.None,
        summaryLabel = summary, partial = partial)
}

/** picker_usage can return usage-only rows. It cannot replace model IDs, prices or other providers. */
internal fun PriceCatalog.withDemand(json: JSONObject, now: Long): PriceCatalog {
    val replies = json.optJSONArray("providers").objects(128).groupBy { priceSlug(it.opt("slug")) }
    val updated = providers.mapNotNull { row ->
        val plan = row.plan
        if (plan.demand == Demand.None) return@mapNotNull row
        val matches = replies[row.slug].orEmpty()
        // A fresh sign-out invalidates the entire provider, even if its previous catalog was usable.
        if (matches.any { !it.configured() }) return@mapNotNull null
        val extra = matches.singleOrNull()?.takeIf { it.builtIn() }
        val usage = extra?.optJSONObject("usage")?.takeIf { u ->
            (u.isNull("accounts") || u.optJSONArray("accounts")?.length() == 0) &&
                (u.isNull("unavailable") || u.opt("unavailable") == false)
        }
        val windows = usage?.windows(plan.summaryLabel).orEmpty()
        val found = windows.any { it.live(now) }
        row.copy(plan = plan.copy(
            windows = windows,
            unavailable = !found,
            demand = if (found) Demand.Read else Demand.Missing,
            demandExpires = if (found) now + USAGE_FRESH_MS else null,
            partial = windows.size < (usage?.optJSONArray("windows")?.length() ?: 0),
        ))
    }
    return copy(providers = updated, partial = partial || updated.size != providers.size)
}
