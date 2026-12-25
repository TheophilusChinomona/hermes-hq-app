package com.hqbot.android.quota

import org.json.JSONObject

internal data class Supplement<T>(val owner: ProviderKey, val value: T, val expiresAt: Long)

internal data class Supplements(
    val picker: Map<ProviderKey, Supplement<Usage?>> = emptyMap(),
    val bars: Supplement<QuotaBlock>? = null,
    val router: Supplement<List<String>>? = null,
) {
    fun matching(catalog: QuotaCatalog, provider: String, session: String, now: Long): Supplements {
        val requested = catalog.demandKeys.toSet()
        return Supplements(
            picker.filterValues { it.owner in requested && it.expiresAt > now },
            bars?.takeIf { it.owner == catalog.nousKey() && it.expiresAt > now },
            router?.takeIf { it.owner == catalog.routerKey(provider, session) && it.expiresAt > now },
        )
    }
}

/** Keep only the requested usage values from a picker response, which can be an entire catalog. */
internal fun pickerReadings(
    requested: Collection<ProviderKey>,
    reply: QuotaCatalog?,
    now: Long,
): Map<ProviderKey, Supplement<Usage?>> = requested.associateWith { key ->
    val row = reply?.unique(key.slug)?.takeIf { it.builtInSingle && key.accepts(it.key) }
    Supplement(key, row?.usage, now + SUPPLEMENT_LIFETIME)
}

private fun Usage.merge(picker: Supplement<Usage?>?): Usage {
    if (picker == null) return this
    val result = picker.value
    val last = result?.lastKnown ?: lastKnown
    return copy(
        windows = result?.windows.orEmpty(),
        shares = result?.shares.orEmpty(),
        lastKnown = last,
        unavailable = result?.unavailable ?: (last == null),
        summary = result?.summary ?: summary,
    )
}

internal fun nousBars(json: JSONObject, owner: ProviderKey, now: Long): Supplement<QuotaBlock>? {
    if (json.opt("available") != true || (!json.isNull("ok") && json.opt("ok") != true)) return null
    val renews = parseTime(json.opt("renews_at"))
    val expired = if (renews != null) renews <= now else !json.isNull("renews_at")
    val plan = if (expired) null else json.optJSONObject("plan_bar")
    val remaining = if (expired) null else (
        plan?.amount("remaining_display") ?: json.amount("subscription_remaining_display")
    )
    val topUp = json.optJSONObject("topup_bar")?.amount("remaining_display") ?: json.amount("topup_remaining_display")
    val total = if (expired) null else json.amount("total_spendable_display")
    val fill = plan?.number("fill_fraction")
    val gauges = if (fill == null) emptyList() else listOf(
        Gauge(safeLabel(json.string("plan_name")) ?: "Plan allowance", fill.coerceIn(0.0, 1.0), renews),
    )
    val notes = buildList {
        if (fill == null && remaining != null) add("$remaining plan credits left")
        // A top-up has no cap. Its fill_fraction is not a budget.
        if (topUp != null) add("$topUp top-up credits left")
        if (total != null && remaining == null && topUp == null) add("$total available")
    }
    if (gauges.isEmpty() && notes.isEmpty()) return null
    val expiry = minOf(renews?.takeIf { it > now } ?: Long.MAX_VALUE, now + SUPPLEMENT_LIFETIME)
    val block = QuotaBlock("nous.bars", "nous", "Nous", false, gauges, notes)
    return Supplement(owner, block, expiry)
}

private const val MONEY = """-?\$(?:[0-9]{1,15}|[0-9]{1,3}(?:,[0-9]{3}){1,4})\.[0-9]{2}"""
private val balance = Regex("""Credits balance: (?:$MONEY|unlimited)""", RegexOption.IGNORE_CASE)
private val spend = Regex(
    """API key usage: $MONEY total(?: • $MONEY (?:today|this week|this month)){0,3}""",
)

/** Never render lines from /usage. Only the two exact numeric forms on a unique OpenRouter route. */
internal fun routerNotes(json: JSONObject): List<String> {
    if (json.opt("nous_route") != false) return emptyList()
    val array = json.optJSONArray("lines") ?: return emptyList()
    if (array.length() !in 1..128) return emptyList()
    val lines = (0 until array.length()).mapNotNull { array.opt(it) as? String }
    val provider = lines.singleOrNull { it.trimStart().startsWith("provider:", ignoreCase = true) }
    if (!provider.equals("Provider: openrouter", ignoreCase = true)) return emptyList()
    val short = lines.filter { it.length <= 256 }
    return buildList {
        short.firstOrNull { balance.matches(it) }?.let { add(it.removePrefix("Credits balance: ") + " credits left") }
        short.firstOrNull { spend.matches(it) }?.let {
            add(it.removePrefix("API key usage: ").replace(" total", " spent on this key"))
        }
    }
}

internal data class ClawStatus(val blocks: List<QuotaBlock>, val updatedAt: Long, val refreshing: Boolean)

internal fun parseClaw(json: JSONObject, provider: String, now: Long): ClawStatus? {
    val refreshing = json.opt("refreshing") == true
    if (json.optJSONArray("providers") == null && !refreshing) return null
    val route = provider.trim().lowercase()
    val brand = providerBrand(route)
    val blocks = json.rows("providers", MAX_PROVIDERS).mapIndexedNotNull { index, row ->
        val gauges = row.windows(claw = true).filter { it.live(now) }
        val slug = row.string("provider")?.lowercase().orEmpty()
        val display = row.string("displayName") ?: row.string("display_name")
        val hasError = row.string("error") != null
        if (gauges.isEmpty() && !(hasError && (slug.isNotEmpty() || display != null))) return@mapIndexedNotNull null
        val title = providerTitle(slug, display)
        val plan = safeLabel(row.string("plan"))
        val name = listOfNotNull(title, plan).joinToString(" · ")
        val current = route.isNotEmpty() && (route == slug || brand != "custom" && brand == providerBrand(slug))
        val notes = if (!hasError) emptyList() else listOf("Some usage couldn’t be refreshed")
        QuotaBlock(identity(slug, name, index.toString()), providerBrand(slug), name, current, gauges, notes)
    }
    val updated = parseTime(json.opt("updatedAt"), openClaw = true)?.coerceAtMost(now) ?: now
    return ClawStatus(orderedBlocks(blocks, false), updated, refreshing)
}

internal data class QuotaSnapshot(
    val catalog: QuotaCatalog? = null,
    val extras: Supplements = Supplements(),
    val claw: ClawStatus? = null,
    val updatedAt: Long? = null,
    val checkedAt: Long? = null,
    val issue: String? = null,
    val demoStep: Int = 0,
) {
    fun project(provider: String, now: Long): QuotaFrame {
        val output = Projection(now)
        if (claw != null) {
            claw.blocks.forEach { block ->
                val gauges = output.live(block.gauges)
                if (gauges.isNotEmpty() || (block.gauges.isEmpty() && block.notes.isNotEmpty())) {
                    output.add(block.copy(gauges = gauges))
                }
            }
        } else if (catalog != null) {
            val active = catalog.active(provider)
            for (row in catalog.providers) {
                if (row.signedIn) output.provider(row, row === active, extras, updatedAt)
            }
            val bars = extras.bars
            if (bars != null && bars.owner == catalog.nousKey() && output.future(bars.expiresAt) && !output.hasNous) {
                val current = if (active == null) {
                    catalog.selected == "nous" || catalog.selected == "nous-portal"
                } else {
                    active.slug == "nous" || active.slug == "nous-portal"
                }
                output.add(bars.value.copy(current = current))
            }
        }
        return output.frame(catalog?.truncated == true)
    }
}

internal data class QuotaFrame(val blocks: List<QuotaBlock>, val deadline: Long?, val truncated: Boolean)

/** Produce one coherent view and the next instant at which any visible reading or note could expire. */
private class Projection(private val now: Long) {
    private var deadline: Long? = null
    private val blocks = mutableListOf<QuotaBlock>()
    private var truncated = false
    var hasNous = false
        private set

    fun frame(clipped: Boolean) = QuotaFrame(orderedBlocks(blocks, false), deadline, truncated || clipped)

    fun future(at: Long?): Boolean {
        if (at == null) return true
        if (at <= now) return false
        deadline = minOf(deadline ?: Long.MAX_VALUE, at)
        return true
    }

    fun live(windows: List<Gauge>): List<Gauge> = windows.filter { gauge ->
        gauge.live(now) && future(gauge.resetsAt) && future(gauge.expiresAt)
    }

    fun add(block: QuotaBlock) {
        if (blocks.size >= 256) truncated = true else blocks.add(block)
    }

    private fun cooldown(limit: Cooldown?): List<String> {
        if (limit == null || !future(limit.resetsAt)) return emptyList()
        val whenBack = limit.resetsAt?.let { " · back " + untilReset(it, now) }.orEmpty()
        if (limit.account) return listOf("Rate limited$whenBack")
        val count = limit.modelResets.count { future(it) }
        return when (count) {
            0 -> emptyList()
            1 -> listOf("1 model rate limited$whenBack")
            else -> listOf("$count models rate limited$whenBack")
        }
    }

    private fun dated(last: LastKnown): List<Gauge> = if (last.expiresAt <= now) emptyList() else {
        last.windows.filter { it.live(now) }.map {
            it.copy(expiresAt = minOf(last.expiresAt, it.resetsAt ?: Long.MAX_VALUE))
        }
    }

    private fun staleNote(last: LastKnown, why: Reason? = null, retries: Boolean = true): String {
        val minutes = ((now - last.asOf) / MINUTE).coerceAtLeast(0)
        val age = when {
            minutes < 1 -> "just now"
            minutes < 60 -> "${minutes}m ago"
            else -> "${minutes / 60}h ago"
        }
        if (!retries) return "Last read $age"
        val reason = if (why == Reason.AfterReply) "updates with the next reply" else if (last.throttled) "refresh throttled" else "refresh failed"
        val retry = last.retryAt?.takeIf { it > now }?.let { " · retry " + untilReset(it, now) }.orEmpty()
        return "Last read $age · $reason$retry"
    }

    fun provider(row: Provider, current: Boolean, extras: Supplements, readAt: Long?) {
        val router = extras.router?.takeIf { it.owner == row.key && row.builtInSingle && future(it.expiresAt) }
        val notes = cooldown(row.limit) + router?.value.orEmpty()
        val brand = providerBrand(row.slug)
        fun append(
            gauges: List<Gauge>, details: List<String>, account: String? = null,
            id: String = row.id, shares: List<ModelShare> = emptyList(),
        ) {
            if (gauges.isEmpty() && details.isEmpty()) return
            val name = listOfNotNull(row.title, account).joinToString(" · ")
            if (row.slug == "nous" || row.slug == "nous-portal") hasNous = true
            add(QuotaBlock(id, brand, name, current, gauges, details, shares))
        }

        val plan = row.plan
        val base = row.usage
        if (plan != null) {
            val details = if (plan.paused) notes + "Included usage paused" else notes
            append(live(plan.gauges), details, plan.name)
            return
        }
        // A provider that never reports limits is named only while the chat uses it.
        val why = row.reason?.takeIf { !row.custom && (current || it != Reason.Unsupported) }?.text
        if (base == null) {
            append(emptyList(), notes.ifEmpty { listOfNotNull(why) })
            return
        }
        if (base.pooled) {
            // The legacy provider-wide windows and model shares cannot describe a pool.
            base.logins.forEachIndexed { index, login ->
                val details = if (index == 0) notes else emptyList()
                val limited = login.state == "limited" && future(login.resetsAt)
                val note = if (limited && login.windows.isEmpty()) {
                    "Used up" + login.resetsAt?.let { " · resets " + untilReset(it, now) }.orEmpty()
                } else null
                val last = row.seen[login.id]?.takeIf { login.state == "unknown" && login.windows.isEmpty() }
                val old = last?.let { live(dated(it)) }.orEmpty()
                val age = if (last != null && old.isNotEmpty()) staleNote(last, retries = false) else null
                append(live(login.windows) + old, details + listOfNotNull(note, age), login.label, "${row.id}.${login.id}")
            }
            return
        }

        val picker = extras.picker[row.key]?.takeIf { row.onDemand && future(it.expiresAt) }
        val usage = base.merge(picker)
        val validUntil = if (row.onDemand) picker?.expiresAt ?: readAt?.plus(SUPPLEMENT_LIFETIME) else null
        val windows = if (!usage.unavailable && (validUntil == null || validUntil > now)) live(usage.windows) else emptyList()
        val last = usage.lastKnown
        val stale = if (windows.isEmpty() && last != null) dated(last) else emptyList()
        if (windows.isEmpty() && stale.isEmpty() && usage.unavailable) {
            append(emptyList(), if (usage.showUnavailable) notes + "Usage temporarily unavailable" else notes)
            return
        }
        val visible = if (windows.isNotEmpty()) {
            future(validUntil)
            windows
        } else live(stale)
        val gauges = visible.mapIndexed { i, gauge ->
            val title = if (i == 0) usage.summary ?: gauge.title else gauge.title
            gauge.copy(title = title, style = usage.style)
        }
        val details = when {
            stale.isNotEmpty() && last != null -> notes + staleNote(last, row.reason)
            gauges.isEmpty() && row.onDemand && usage.showUnavailable -> notes + "Refresh to check usage"
            gauges.isEmpty() && !row.onDemand && notes.isEmpty() -> listOfNotNull(why)
            else -> notes
        }
        val shares = if (stale.isEmpty() && gauges.any { it.left < 1.0 }) usage.shares else emptyList()
        append(gauges, details, shares = shares)
    }
}
