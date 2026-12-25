package com.hqbot.android.quota

import org.json.JSONObject

internal data class ProviderKey(
    val slug: String,
    val name: String?,
    val authenticated: Boolean?,
    val route: String?,
    val login: String?,
    val plan: String?,
) {
    // Some picker responses omit the route or display name. A login hint must match on both sides.
    fun accepts(other: ProviderKey): Boolean = slug == other.slug &&
        login == other.login && (route == null || other.route == null || route == other.route) &&
        (name == null || other.name == null || name == other.name) &&
        (plan == null || other.plan == null || plan == other.plan)
}

internal data class LastKnown(
    val windows: List<Gauge>,
    val asOf: Long,
    val expiresAt: Long,
    val throttled: Boolean,
    val retryAt: Long?,
)

internal data class Login(
    val id: String,
    val label: String,
    val state: String,
    val windows: List<Gauge>,
    val resetsAt: Long?,
)

internal data class Usage(
    val windows: List<Gauge>,
    val logins: List<Login>,
    val pooled: Boolean,
    val demand: Boolean,
    val unavailable: Boolean,
    val showUnavailable: Boolean,
    val lastKnown: LastKnown?,
    val shares: List<ModelShare>,
    val style: MeterStyle,
    val summary: String?,
)

/** `usage_note` from the HQ add-on on the gateway (hermes-hq-push 0.9.111): why a row has no number. */
internal enum class Reason(val wire: String, val text: String) {
    AfterReply("after_reply", "Shows after the next reply"),
    Rejected("rejected", "Key or sign-in rejected"),
    Throttled("throttled", "Provider is limiting usage checks"),
    Unreachable("unreachable", "Couldn’t reach this provider"),
    Failed("failed", "Couldn’t read limits"),
    Unsupported("unsupported", "Doesn’t report limits"),
}

internal data class Plan(val name: String?, val paused: Boolean, val gauges: List<Gauge>)
internal data class Cooldown(val account: Boolean, val resetsAt: Long?, val modelResets: List<Long?>)

internal data class Provider(
    val key: ProviderKey,
    val id: String,
    val title: String,
    val aliases: List<String>,
    val custom: Boolean,
    val configured: Boolean,
    val isCurrent: Boolean,
    val usage: Usage?,
    val plan: Plan?,
    val limit: Cooldown?,
    val reason: Reason? = null,
    val seen: Map<String, LastKnown> = emptyMap(),
) {
    val slug get() = key.slug
    val signedIn get() = key.authenticated != false
    val builtInSingle get() = signedIn && !custom && usage?.pooled != true
    val onDemand get() = builtInSingle && usage?.demand == true
    // The add-on already said why there is no reading. Asking again in a moment won't change it.
    val pending get() = signedIn && !custom && configured && reason == null && plan == null && limit?.account != true &&
        usage?.demand != true && usage?.unavailable != true && usage?.lastKnown == null &&
        (usage == null || usage.logins.any { it.state == "unknown" && it.windows.isEmpty() })

    fun matches(route: String) = route.isNotBlank() &&
        (slug == route || title.equals(route, true) || route in aliases)
}

internal data class QuotaCatalog(
    val providers: List<Provider>,
    val selected: String,
    val truncated: Boolean = false,
) {
    val cold get() = providers.any { it.pending }
    private val bySlug = providers.groupBy { it.slug }

    fun unique(slug: String): Provider? = if (truncated) null else bySlug[slug]?.singleOrNull()

    fun active(preferred: String): Provider? {
        fun resolve(route: String) = providers.firstOrNull { it.signedIn && it.slug == route }
            ?: providers.firstOrNull { it.signedIn && it.matches(route) }
        return resolve(preferred.trim().lowercase()) ?: resolve(selected)
            ?: providers.firstOrNull { it.signedIn && it.isCurrent }
    }

    // A cold readback can reorder the same providers while the single picker read is in flight.
    val demandKeys get() = providers.filter { it.onDemand && unique(it.slug) != null }
        .map { it.key }.sortedBy { it.slug }

    fun nousKey(): ProviderKey? {
        if (truncated) return null
        val slug = when {
            "nous" in bySlug -> "nous"
            "nous-portal" in bySlug -> "nous-portal"
            selected == "nous" || selected == "nous-portal" ->
                return ProviderKey(selected, null, null, null, null, null)
            else -> return null
        }
        val row = unique(slug) ?: return null
        return row.key.takeIf {
            row.builtInSingle && !row.onDemand && row.plan?.paused != true && row.plan?.gauges.isNullOrEmpty()
        }
    }

    fun routerKey(preferred: String, session: String): ProviderKey? {
        if (!validSession(session)) return null
        val row = unique("openrouter") ?: return null
        val route = preferred.trim().lowercase().ifEmpty { selected }
        return row.key.takeIf {
            row.builtInSingle && !row.onDemand && row.matches(route) && providers.count { it.matches(route) } == 1
        }
    }

    /** A partial cold read can borrow this Bot's last windows, only until the final readback. */
    fun provisional(previous: QuotaCatalog?): QuotaCatalog {
        if (previous == null || !cold) return this
        return copy(providers = providers.map { row ->
            if (!row.pending || unique(row.slug) == null) return@map row
            val old = previous.unique(row.slug) ?: return@map row
            if (old.key != row.key || old.custom || old.onDemand ||
                (old.usage?.pooled == true) != (row.usage?.pooled == true)) return@map row
            val usage = row.usage
            if (usage?.pooled == true) {
                val byId = old.usage?.logins.orEmpty().groupBy { it.id }
                val logins = usage.logins.map { login ->
                    val prior = byId[login.id]?.singleOrNull()
                    if (login.state == "unknown" && login.windows.isEmpty() && prior != null &&
                        prior.state in listOf("ready", "limited") && prior.windows.isNotEmpty()
                    ) prior.copy(label = login.label) else login
                }
                row.copy(usage = usage.copy(logins = logins))
            } else if (!old.usage?.windows.isNullOrEmpty() || !old.plan?.gauges.isNullOrEmpty()) {
                row.copy(plan = old.plan, usage = old.usage)
            } else row
        })
    }
}

private fun JSONObject.meterStyle(): MeterStyle {
    val precision = if (number("precision") == 1.0 ||
        (isNull("precision") && opt("display_mode") == "persistent")) 1 else 0
    val warn = number("warn_used_percent") ?: 75.0
    val danger = number("danger_used_percent") ?: 90.0
    return if (warn in 0.0..danger && danger <= 100) MeterStyle(precision, warn, danger) else MeterStyle(precision)
}

internal fun JSONObject.windows(claw: Boolean = false): List<Gauge> =
    rows("windows", 32).mapIndexedNotNull { index, item ->
        val used = item.number(if (claw) "usedPercent" else "used_percent")
            ?: if (claw) item.number("used_percent") else null
        used ?: return@mapIndexedNotNull null
        val dateKey = when {
            !claw -> "resets_at"
            !item.isNull("resetAt") -> "resetAt"
            !item.isNull("resets_at") -> "resets_at"
            else -> "resetsAt"
        }
        val reset = parseTime(item.opt(dateKey), claw)
        if (reset == null && !item.isNull(dateKey)) return@mapIndexedNotNull null
        val label = safeLabel(item.string("label")) ?: if (claw) "Window ${index + 1}" else "Allowance"
        Gauge(label, (100.0 - used.coerceIn(0.0, 100.0)) / 100, reset, item.opt("scope") == "model")
    }

private fun JSONObject.plan(): Plan {
    val paused = !isNull("paused_reason") && (opt("paused_reason") as? String)?.isBlank() != true
    val gauges = rows("gauges", 32).mapNotNull { gauge ->
        val left = gauge.number("left_fraction") ?: return@mapNotNull null
        val at = parseMillis(gauge.opt("resets_at_ms"))
        if (at == null && !gauge.isNull("resets_at_ms")) return@mapNotNull null
        val label = gauge.string("label")
        val title = when (label) {
            "day" -> "Today"
            "week" -> "This Week"
            "month" -> "This Month"
            "top_tier" -> "Large Models"
            else -> safeLabel(gauge.string("title")) ?: safeLabel(label)?.replaceFirstChar(Char::uppercase) ?: "Allowance"
        }
        Gauge(title, left.coerceIn(0.0, 1.0), at, label == "top_tier" || gauge.opt("scope") == "top_tier")
    }
    return Plan(safeLabel(string("plan")), paused, gauges)
}

private fun JSONObject.lastKnown(): LastKnown? {
    val asOf = parseTime(opt("as_of")) ?: return null
    val expiry = parseTime(opt("expires_at"))?.takeIf { it > asOf } ?: return null
    return LastKnown(windows(), asOf, expiry, opt("reason") == "throttled", parseTime(opt("retry_at")))
}

private fun JSONObject.usage(): Usage {
    val pooled = !isNull("accounts") && optJSONArray("accounts")?.length() != 0
    val accounts = rows("accounts")
    val ids = accounts.map { it.string("id") }
    val counts = ids.groupingBy { it }.eachCount()
    val logins = accounts.mapIndexedNotNull { index, login ->
        val id = ids[index] ?: return@mapIndexedNotNull null
        if (counts[id] != 1) return@mapIndexedNotNull null
        val label = safeLabel(login.string("label"))?.takeUnless { it.equals(id, true) } ?: "Account ${index + 1}"
        val state = when (login.opt("state")) {
            "ready" -> "ready"
            "limited" -> "limited"
            "unavailable" -> "unavailable"
            else -> "unknown"
        }
        val windows = if (state == "ready" || state == "limited") login.windows() else emptyList()
        Login(identity(id), label, state, windows, parseTime(login.opt("resets_at")))
    }
    val shares = if (pooled) emptyList() else rows("model_shares").mapNotNull { share ->
        val name = safeLabel(share.string("model_id"), model = true) ?: return@mapNotNull null
        val percent = share.number("percent")?.takeIf { it > 0 && it <= 100 } ?: return@mapNotNull null
        ModelShare(name, percent)
    }
    return Usage(
        if (pooled) emptyList() else windows(), logins, pooled,
        !pooled && (opt("on_demand") == true || opt("fetch_mode") == "on_demand"),
        opt("unavailable") == true, opt("show_unavailable") != false,
        if (pooled) null else optJSONObject("last_known")?.lastKnown(), shares, meterStyle(),
        safeLabel(string("summary_label")),
    )
}

private fun JSONObject.limit(): Cooldown? {
    val at = parseTime(opt("resets_at"))
    return when (opt("scope")) {
        "account" -> Cooldown(true, at, emptyList())
        "models" -> {
            val models = optJSONObject("models") ?: return null
            val dates = models.keys().asSequence().take(256).map { key -> parseTime(models.opt(key)) }.toList()
            Cooldown(false, at, dates)
        }
        else -> null
    }
}

private fun JSONObject.signature(vararg fields: String, nested: JSONObject? = null): String? {
    val parts = fields.map { field ->
        (opt(field) as? String)?.takeIf { it.isNotBlank() }
            ?: (nested?.opt(field) as? String)?.takeIf { it.isNotBlank() }
    }
    return if (parts.all { it == null }) null else identity(*parts.toTypedArray())
}

private fun JSONObject.provider(): Provider? {
    val slug = string("slug")?.lowercase() ?: return null
    val name = string("name")?.takeUnless { title ->
        listOf("account_id", "login_id", "credential_id", "key_env", "api_url").any { field ->
            title == string(field) || title == optJSONObject("usage")?.string(field)
        }
    }
    val custom = !isNull("is_user_defined") && opt("is_user_defined") != false
    val auth = if (isNull("authenticated")) null else opt("authenticated") == true
    val rawUsage = optJSONObject("usage")
    val demand = opt("fetch_mode") == "on_demand" || opt("on_demand") == true
    val usage = rawUsage?.usage() ?: if (demand) JSONObject().usage() else null
    val rawPlan = optJSONObject("plan_usage")
    val route = signature("source", "auth_type", "api_url", "key_env")
    val login = signature("account_id", "credential_id", "login_id", nested = rawUsage)
    val key = ProviderKey(slug, signature("name"), auth, route, login, rawPlan?.signature("plan"))
    val aliases = optJSONArray("aliases")?.let { array ->
        (0 until minOf(array.length(), 64)).mapNotNull { (array.opt(it) as? String)
            ?.takeIf { it.length in 1..128 }?.trim()?.lowercase() }
    }.orEmpty()
    val id = identity(slug, key.name, route, login, key.plan, custom.toString())
    // One of several logins has no place for a dated reading in Hermes's own row. The add-on sends it beside the row.
    val dated = optJSONObject("usage_seen")
    val seen = dated?.keys()?.asSequence()?.take(64)?.mapNotNull { login ->
        dated.optJSONObject(login)?.lastKnown()?.let { identity(login) to it }
    }?.toMap().orEmpty()
    return Provider(
        key, id, providerTitle(slug, name, custom), aliases, custom,
        (optJSONArray("models")?.length() ?: 0) > 0, opt("is_current") == true,
        if (demand && usage?.pooled == false) usage.copy(demand = true) else usage,
        rawPlan?.plan(), optJSONObject("limit")?.limit(),
        Reason.entries.firstOrNull { it.wire == opt("usage_note") }, seen,
    )
}

internal const val MAX_PROVIDERS = 128

internal fun parseCatalog(json: JSONObject): QuotaCatalog? {
    val count = json.optJSONArray("providers")?.length() ?: return null
    val rows = json.rows("providers", MAX_PROVIDERS).mapNotNull { it.provider() }
    val ids = rows.groupingBy { it.id }.eachCount()
    val distinct = rows.mapIndexed { i, row ->
        if (ids[row.id] == 1) row else row.copy(id = "${row.id}.$i")
    }
    return QuotaCatalog(distinct, json.string("provider")?.lowercase().orEmpty(), count > MAX_PROVIDERS)
}
