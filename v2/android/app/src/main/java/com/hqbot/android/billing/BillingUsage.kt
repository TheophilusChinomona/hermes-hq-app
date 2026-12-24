package com.hqbot.android.billing

import org.json.JSONObject

internal data class Allowance(
    val title: String,
    val left: Double,
    val resetsAt: Long? = null,
    val modelOnly: Boolean = false,
) {
    fun live(now: Long): Boolean = resetsAt == null || resetsAt > now

    /** The iOS pace hint uses only recognizable windows. Never project from a model share. */
    fun pace(now: Long): String? {
        if (!live(now)) return null
        if (left == 0.0) return "Used up"
        val remaining = (resetsAt ?: return null) - now
        val name = title.lowercase()
        val length = when {
            name in listOf("session", "current session", "5 hours", "5-hour", "5h") -> 5 * 3_600_000L
            name in listOf("day", "today", "daily") -> DAY_MS
            name in listOf("week", "weekly", "this week", "current week") -> 7 * DAY_MS
            name in listOf("month", "monthly", "this month") -> 30 * DAY_MS
            else -> return null
        }
        val elapsed = length - remaining
        if (elapsed < maxOf(length / 10, 600_000L) || left >= 0.98) return null
        val toEmpty = (left * elapsed / (1 - left)).toLong()
        return if (toEmpty < remaining * 0.8) "At this pace, ${timeLeft(toEmpty)} left"
        else "On pace to last until reset"
    }
}

internal data class PlanWindows(
    val name: String?,
    val paused: Boolean,
    val creditsPay: Boolean?,
    val gauges: List<Allowance>,
)

internal fun JSONObject.planWindows(): PlanWindows? {
    val plan = optJSONObject("plan_usage") ?: return null
    val paused = (plan.opt("paused_reason") as? String)?.isNotBlank() == true
    val windows = if (paused) emptyList() else plan.rows("gauges", 32).mapNotNull { item ->
        val reset = millis(item.opt("resets_at_ms"))
        if (!item.isNull("resets_at_ms") && reset == null) return@mapNotNull null
        val id = item.text("label")
        val title = when (id) {
            "day" -> "Today"
            "week" -> "This week"
            "month" -> "This month"
            "top_tier" -> "Large models"
            else -> item.label("title") ?: safeLabel(id) ?: return@mapNotNull null
        }
        val fraction = item.finite("left_fraction") ?: return@mapNotNull null
        Allowance(title, fraction.coerceIn(0.0, 1.0), reset,
            modelOnly = id == "top_tier" || item.text("scope") == "top_tier")
    }
    val name = plan.label("plan")
    return if (name == null && !paused && windows.isEmpty()) null
    else PlanWindows(name, paused, plan.flag("credits_pay"), windows)
}

internal data class LimitNotice(val message: String, val resetsAt: Long? = null)
internal data class UsageShare(val model: String, val percent: Double)
internal data class ProviderLimits(
    val name: String,
    val current: Boolean,
    val account: String? = null,
    val plan: String? = null,
    val windows: List<Allowance> = emptyList(),
    val notices: List<LimitNotice> = emptyList(),
    val shares: List<UsageShare> = emptyList(),
    val precision: Int = 0,
    val warnAt: Double = 0.25,
    val lowAt: Double = 0.10,
    val builtInNous: Boolean = false,
    val creditsPay: Boolean? = null,
    val onDemand: Boolean = false,
    val paused: Boolean = false,
) {
    // A model cap can exhaust one family without exhausting the login.
    val primary: Allowance?
        get() = windows.filterNot { it.modelOnly }.ifEmpty { windows }.minByOrNull { it.left }

    fun live(now: Long): ProviderLimits {
        val visible = windows.filter { it.live(now) }
        val notes = notices.filter { it.resetsAt == null || it.resetsAt > now }
        return copy(windows = visible, notices = notes, shares = shares.takeIf {
            visible.any { it.left < 1.0 } && visible.size == windows.size
        }.orEmpty())
    }

    val quiet: Boolean get() = windows.isEmpty() && notices.isEmpty() && account == null && plan == null
}

internal data class ProviderCatalog(
    val entries: List<ProviderLimits>,
    val nousUnavailable: Boolean,
    val truncated: Boolean,
)

private fun JSONObject.windows(summary: String? = null): List<Allowance> =
    rows("windows", 32).mapIndexedNotNull { index, item ->
        val reset = instant(item.opt("resets_at"))
        if (reset == null && !item.isNull("resets_at")) return@mapIndexedNotNull null
        val used = item.finite("used_percent") ?: return@mapIndexedNotNull null
        val title = (if (index == 0) summary else null) ?: item.label("label") ?: "Allowance"
        Allowance(title, (100 - used.coerceIn(0.0, 100.0)) / 100.0, reset, item.text("scope") == "model")
    }

private fun JSONObject.limitNotes(): List<LimitNotice> {
    val limit = optJSONObject("limit") ?: return emptyList()
    return when (limit.text("scope")) {
        "account" -> {
            val reset = instant(limit.opt("resets_at"))
            if (reset == null && !limit.isNull("resets_at")) emptyList()
            else listOf(LimitNotice("Rate limited", reset))
        }
        "models" -> {
            val models = limit.optJSONObject("models") ?: return emptyList()
            models.keys().asSequence().take(32).mapNotNull { key ->
                val name = safeLabel(key, model = true) ?: return@mapNotNull null
                val reset = instant(models.opt(key))
                if (reset == null && !models.isNull(key)) null else LimitNotice("$name rate limited", reset)
            }.toList()
        }
        else -> emptyList()
    }
}

private fun JSONObject.shares(): List<UsageShare> = rows("model_shares", 32).mapNotNull { item ->
    val model = item.modelName("model_id") ?: return@mapNotNull null
    val percent = item.finite("percent")?.takeIf { it > 0 && it <= 100 } ?: return@mapNotNull null
    UsageShare(model, percent)
}

private fun JSONObject.matchesAlias(slug: String?): Boolean {
    val aliases = optJSONArray("aliases") ?: return false
    return slug != null && (0 until minOf(aliases.length(), 32)).any { aliases.opt(it) == slug }
}

private fun JSONObject.login(index: Int, base: ProviderLimits): ProviderLimits {
    val state = text("state")
    val windows = if (state == "limited" || state == "ready") windows() else emptyList()
    val reset = instant(opt("resets_at"))
    val note = when {
        state == "unavailable" -> LimitNotice("Signed out")
        state == "limited" && (reset != null || isNull("resets_at")) -> LimitNotice("Rate limited", reset)
        windows.isEmpty() -> LimitNotice("Not reported yet")
        else -> null
    }
    return base.copy(
        account = label("label")?.takeUnless { it == text("id") } ?: "Account ${index + 1}",
        windows = windows,
        notices = listOfNotNull(note),
    )
}

private const val MAX_PROVIDERS = 96
private const val MAX_LOGINS = 32
private const val MAX_ENTRIES = 160

private fun JSONObject.singleBuiltIn(): Boolean = flag("authenticated") != false &&
    flag("is_user_defined") != true && (optJSONObject("usage")?.optJSONArray("accounts")?.length() ?: 0) == 0

private fun JSONObject.onDemand(): Boolean = singleBuiltIn() && optJSONObject("usage")?.flag("on_demand") == true

internal fun hasOnDemand(json: JSONObject): Boolean =
    json.rows("providers", MAX_PROVIDERS).any { it.text("slug") != null && it.onDemand() }

/** A login's gauges, limit and shares never migrate to a sibling, including on multi-login providers. */
internal fun parseCatalog(json: JSONObject, explicit: BillingRead<JSONObject>? = null): ProviderCatalog? {
    val array = json.optJSONArray("providers") ?: return null
    var truncated = array.length() > MAX_PROVIDERS
    val catalog = json.rows("providers", MAX_PROVIDERS)
    val available = catalog.filter { it.flag("authenticated") != false && it.text("slug") != null }
    val slug = json.text("provider")
    val active = available.firstOrNull { it.text("slug") == slug }
        ?: available.firstOrNull { it.matchesAlias(slug) }
        ?: available.firstOrNull { it.flag("is_current") == true }
    val extra = explicit?.value?.rows("providers", MAX_PROVIDERS).orEmpty()
    val entries = mutableListOf<ProviderLimits>()
    for (row in available.sortedByDescending { it === active }) {
        if (entries.size >= MAX_ENTRIES) {
            truncated = true
            break
        }
        val provider = row.text("slug")
        val ours = provider == "nous" && row.flag("is_user_defined") != true
        val name = row.label("name") ?: safeLabel(provider)?.takeIf { row.flag("is_user_defined") != true }
            ?: "Provider ${entries.size + 1}"
        val policy = row.optJSONObject("usage")
        val demand = row.onDemand()
        // An explicit read can be a partial catalog. Take only one matching login's new
        // windows and shares. Missing or changed identities must not revive old numbers.
        val requested = demand && explicit != null
        val usage = if (requested) {
            extra.singleOrNull { it.text("slug") == provider && it.singleBuiltIn() }?.optJSONObject("usage")
        } else policy
        val warning = usage?.finite("warn_used_percent") ?: policy?.finite("warn_used_percent") ?: 75.0
        val danger = usage?.finite("danger_used_percent") ?: policy?.finite("danger_used_percent") ?: 90.0
        val valid = warning in 0.0..danger && danger <= 100
        val precision = usage?.finite("precision") ?: policy?.finite("precision")
        val mode = usage?.text("display_mode") ?: policy?.text("display_mode")
        val base = ProviderLimits(
            name = name, current = row === active, builtInNous = ours,
            precision = if (precision == 1.0 || precision == null && mode == "persistent") 1 else 0,
            warnAt = if (valid) (100 - warning) / 100 else 0.25,
            lowAt = if (valid) (100 - danger) / 100 else 0.10,
        )
        val notes = row.limitNotes()
        val accounts = policy?.optJSONArray("accounts")
        val plan = row.planWindows()
        when {
            accounts != null && accounts.length() > 0 -> {
                // An account-wide notice for the provider has no individual owner.
                if (notes.isNotEmpty()) entries.add(base.copy(notices = notes))
                val count = minOf(accounts.length(), MAX_LOGINS, MAX_ENTRIES - entries.size)
                if (accounts.length() > count) truncated = true
                for (i in 0 until count) {
                    accounts.optJSONObject(i)?.let { entries.add(it.login(i, base)) }
                }
            }
            plan != null && (plan.paused || plan.gauges.isNotEmpty()) -> {
                entries.add(base.withPlan(plan, notes))
            }
            usage?.flag("unavailable") == true || (requested && usage == null) -> {
                val show = usage?.flag("show_unavailable") ?: policy?.flag("show_unavailable")
                val notice = if (show != false) LimitNotice("Usage unavailable") else null
                entries.add(base.copy(notices = notes + listOfNotNull(notice), onDemand = demand))
            }
            else -> {
                val summary = usage?.label("summary_label") ?: policy?.label("summary_label")
                val windows = usage?.windows(summary).orEmpty()
                val missing = if (demand && windows.isEmpty()) LimitNotice("Refresh to check usage") else null
                if (windows.isNotEmpty() || notes.isNotEmpty() || missing != null || plan?.name != null ||
                    row === active || row.flag("authenticated") == true || (row.optJSONArray("models")?.length() ?: 0) > 0
                ) {
                    entries.add(base.copy(
                        plan = plan?.name, windows = windows, notices = notes + listOfNotNull(missing),
                        shares = if (windows.any { it.left < 1 }) usage?.shares().orEmpty() else emptyList(),
                        onDemand = demand,
                    ))
                }
            }
        }
    }
    return ProviderCatalog(
        entries, catalog.any { it.text("slug") == "nous" &&
            (it.flag("authenticated") == false || it.flag("is_user_defined") == true) }, truncated,
    )
}

private fun ProviderLimits.withPlan(plan: PlanWindows, notes: List<LimitNotice>): ProviderLimits = copy(
    plan = plan.name, windows = plan.gauges, creditsPay = plan.creditsPay, paused = plan.paused,
    notices = if (plan.paused) notes + LimitNotice("Included usage paused") else notes,
)

/** Prefer the profile's catalog. Fill an empty Nous row only if it cannot belong to a pool or custom route. */
internal fun visibleLimits(
    catalog: ProviderCatalog?, plan: PlanWindows?, now: Long, onDemandExpired: Boolean = false,
): List<ProviderLimits> {
    val groups = catalog?.entries.orEmpty().map { group ->
        if (group.onDemand && onDemandExpired) group.copy(windows = emptyList(), shares = emptyList(),
            notices = listOf(LimitNotice("Refresh to check usage")))
        else group.live(now)
    }.toMutableList()
    if (plan != null && catalog?.nousUnavailable != true && (plan.paused || plan.gauges.any { it.live(now) })) {
        val nous = groups.filter { it.builtInNous }
        val row = nous.singleOrNull()
        if (nous.isEmpty()) {
            groups.add(ProviderLimits("Nous", current = false, builtInNous = true).withPlan(plan, emptyList()).live(now))
        } else if (row != null && row.account == null && (row.plan == null || row.plan == plan.name) &&
            !row.paused && (row.windows.isEmpty() || plan.paused)
        ) {
            groups[groups.indexOf(row)] = row.withPlan(plan, row.notices).copy(shares = emptyList()).live(now)
        }
    }
    return groups
}

internal fun unreportedBalances(
    groups: List<ProviderLimits>, account: BillingAccount?, now: Long,
): List<ProviderLimits> {
    val nousCovered = account != null && (account.state != NousState.Connected || account.reportsBalance(now))
    return groups.filter { it.quiet && !(it.builtInNous && nousCovered) }
}
