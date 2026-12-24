package com.hqbot.android.prices

import java.math.BigDecimal
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

// Only model.options display fields enter the UI. Never stringify an unknown value, use a
// provider URL as a name, or shorten an unsafe identifier and then offer it to the picker.
private val slugPattern = Regex("""(?:custom:)?[A-Za-z0-9][A-Za-z0-9_-]{0,79}""")
private val modelPattern = Regex(
    """[A-Za-z0-9][A-Za-z0-9_+.-]*(?:/[A-Za-z0-9][A-Za-z0-9_+.-]*){0,3}(?::[A-Za-z0-9_+.-]+)?(?:\[[A-Za-z0-9.]+\])?"""
)
private val labelPattern = Regex("""[\p{L}\p{N}][\p{L}\p{M}\p{N} ._&()+,’'-]{0,79}""")
private val sensitive = Regex(
    """(?i)(?:[a-z0-9]{32,}|[a-f0-9]{20,}|(?:\d[ .-]?){12}|[a-z0-9]\.[a-z]{2,}\b|""" +
        """(?:^|[^0-9])(?:\d{1,3}\.){3}\d{1,3}(?:$|[^0-9])|""" +
        """(?:^|[^a-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|pk_(?:test|live)|akia|aiza|eyJ|""" +
        """(?:acct|org|cred|auth|sess|user|login|client|acc|key|tok)_|""" +
        """(?:api[ _-]?key|bearer|secret|password|passcode|authorization|cookie|credential|token|https?|www|localhost)(?:$|[^a-z0-9])))"""
)

private fun String.safeText() = ".." !in this && !sensitive.containsMatchIn(this)
internal fun priceLabel(value: Any?): String? = (value as? String)?.takeIf { it.length in 1..80 }
    ?.trim()?.takeIf { labelPattern.matches(it) && it.safeText() }
internal fun priceSlug(value: Any?): String? = (value as? String)
    ?.takeIf { it.length <= 87 && slugPattern.matches(it) && it.safeText() }
private fun modelId(value: Any?): String? = (value as? String)
    ?.takeIf { it.length in 1..160 && modelPattern.matches(it) && it.safeText() }

internal fun JSONArray?.objects(maximum: Int): List<JSONObject> {
    val array = this ?: return emptyList()
    return (0 until minOf(array.length(), maximum)).mapNotNull { array.optJSONObject(it) }
}

internal fun JSONObject.configured(): Boolean = isNull("authenticated") || opt("authenticated") == true
internal fun JSONObject.builtIn(): Boolean = (isNull("is_user_defined") || opt("is_user_defined") == false) &&
    !(opt("slug") as? String).orEmpty().startsWith("custom", ignoreCase = true)

internal data class PriceKey(val model: String, val provider: String)

internal enum class PriceKind { Metered, Free, Included, Pending, Unknown, Conflict }

internal data class TokenPrice(
    val kind: PriceKind,
    val input: String? = null,
    val output: String? = null,
    val cache: String? = null,
    val multiplier: String? = null,
) {
    val label: String get() = when (kind) {
        PriceKind.Free -> "Free"
        PriceKind.Included -> "Included in plan"
        PriceKind.Pending -> "Price pending"
        PriceKind.Unknown -> "Price unavailable"
        PriceKind.Conflict -> "Conflicting prices"
        PriceKind.Metered -> "Per million tokens"
    }

    val summary: String get() = if (kind == PriceKind.Metered) {
        listOfNotNull(input?.let { "$it in" } ?: "Input unavailable",
            output?.let { "$it out" } ?: "Output unavailable", cache?.let { "$it cached" }).joinToString(" · ")
    } else label
}

internal data class PricedModel(
    val key: PriceKey,
    val price: TokenPrice,
    val context: Long?,
    val unavailable: Boolean,
    val limit: PriceLimit?,
) {
    // Keep the original identifier in details and in the callback, even for name twins.
    val title = key.model.substringAfterLast('/').replace('-', ' ').replace('_', ' ')
        .replaceFirstChar { it.titlecase(Locale.ROOT) }
}

internal data class PriceProvider(
    val slug: String,
    val name: String,
    val aliases: Set<String>,
    val plan: Headroom,
    val models: List<PricedModel>,
) {
    // A friendly provider title alone can be ambiguous, especially with custom providers.
    val identity = if (name.equals(slug, ignoreCase = true)) name else "$name ($slug)"
    val searchTerms = (listOf(slug, name, plan.name.orEmpty()) + aliases).joinToString(" ").lowercase()
}

internal data class PriceEntry(val provider: PriceProvider, val model: PricedModel) {
    val key get() = model.key

    fun blockReason(now: Long): String? = when {
        model.unavailable -> "Model unavailable"
        model.limit?.active(now) == true -> "Model rate limited"
        provider.plan.limit?.active(now) == true -> "Provider rate limited"
        else -> null
    }
}

internal data class PriceCatalog(
    val providers: List<PriceProvider>,
    val partial: Boolean,
    val checkedAt: Long,
) {
    fun entry(key: PriceKey): PriceEntry? {
        val row = providers.firstOrNull { it.slug == key.provider } ?: return null
        val model = row.models.firstOrNull { it.key == key } ?: return null
        return PriceEntry(row, model)
    }

    private fun providerFor(provider: String): PriceProvider? {
        if (provider.isBlank()) return null
        return providers.firstOrNull { it.slug.equals(provider, ignoreCase = true) }
            ?: providers.singleOrNull { p -> p.aliases.any { it.equals(provider, ignoreCase = true) } }
    }

    fun current(model: String, provider: String): PriceKey? =
        providerFor(provider)?.models?.firstOrNull { it.key.model == model }?.key

    fun search(query: String, filter: String?, current: PriceKey?, provider: String = ""): List<PriceProvider> {
        val words = query.take(160).lowercase().split(Regex("""\s+""")).filter(String::isNotEmpty)
        val first = current?.provider ?: providerFor(provider)?.slug
        return providers.asSequence().filter { filter == null || it.slug == filter }.mapNotNull { row ->
            val remaining = words.filterNot { it in row.searchTerms }
            val matches = if (remaining.isEmpty()) row.models else row.models.filter { model ->
                val text = "${model.key.model} ${model.title}".lowercase()
                remaining.all { it in text }
            }
            if (matches.isEmpty()) null else row.copy(models = if (current?.provider == row.slug)
                matches.sortedByDescending { it.key == current } else matches)
        }.sortedByDescending { it.slug == first }.toList()
    }
}

private const val maxProviders = 128
private const val maxModels = 4096
private val dollars = Regex("""\$?[0-9]{1,9}(?:\.[0-9]{1,12})?""")

// The wire contract uses decimal USD strings per million tokens, the word "free", or "".
// Preserve sub-cent values exactly. Never derive a price from a nearby model or a suffix.
private fun dollarRate(raw: Any?): String? {
    val text = (raw as? String)?.takeIf { it.length <= 32 }?.trim() ?: return null
    if (text == "free") return "Free"
    if (!dollars.matches(text)) return null
    val amount = BigDecimal(text.removePrefix("$")).stripTrailingZeros()
    return "$" + amount.setScale(maxOf(2, amount.scale())).toPlainString()
}

private fun JSONObject.ids(field: String): Set<String> {
    val array = optJSONArray(field) ?: return emptySet()
    return (0 until minOf(array.length(), maxModels)).mapNotNullTo(linkedSetOf()) { modelId(array.opt(it)) }
}

// These named subscription routes are in HermesKit/Chat/ModelPrices.swift. OAuth suffixes,
// vendor prefixes, plan names, model shares and free-tier account flags are not price evidence.
private val subscriptionRoutes = setOf("openai-codex", "copilot", "copilot-acp", "claude-code", "claude-subscription")

private class Pricing(private val row: JSONObject, private val plan: Headroom) {
    private val details = row.optJSONObject("plan_usage")
    private val windowPlan = details?.opt("kind") == "usage_window"
    private val included = details?.ids("subscription_model_ids").orEmpty()
    private val freeModels = if (windowPlan) row.ids("usage_free_models") else emptySet()
    private val defaultSubscription = row.builtIn() && (row.opt("slug") as? String).orEmpty() in subscriptionRoutes &&
        (details == null || details.isNull("subscription_model_ids"))
    private val basis = priceLabel(row.opt("usage_basis_name")) ?: modelId(row.opt("usage_basis"))

    fun price(id: String): TokenPrice {
        val quote = row.optJSONObject("pricing")?.optJSONObject(id)
        val input = dollarRate(quote?.opt("input"))
        val output = dollarRate(quote?.opt("output"))
        val cache = dollarRate(quote?.opt("cache"))
        val activePlan = !plan.paused && row.opt("free_tier_pending") != true
        val free = quote?.opt("free") == true || activePlan && id in freeModels
        val hasRates = input != null || output != null || cache != null
        val contradictory = free && listOf("input", "output", "cache").any { field ->
            val value = quote?.opt(field)
            value != null && value != JSONObject.NULL && value != "" &&
                dollarRate(value) !in setOf("Free", "$0.00")
        }
        val membership = activePlan &&
            (id in included || defaultSubscription && row.opt("pricing_pending") != true && quote == null)
        val kind = when {
            contradictory -> PriceKind.Conflict
            free -> PriceKind.Free
            membership -> PriceKind.Included
            hasRates -> PriceKind.Metered
            row.opt("pricing_pending") == true -> PriceKind.Pending
            else -> PriceKind.Unknown
        }
        val factor = (row.optJSONObject("usage_multipliers")?.opt(id) as? Number)?.toDouble()
        val usage = if (windowPlan && id !in included && !free && activePlan &&
            factor != null && factor > 0.0 && factor <= 100_000.0) {
            val value = if (factor < 0.1) "<0.1" else BigDecimal.valueOf(factor)
                .setScale(1, java.math.RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()
            "${value}× plan usage" + (basis?.let { " vs. $it" } ?: "")
        } else null
        return TokenPrice(kind, input, output, cache, usage)
    }
}

internal fun parsePrices(json: JSONObject, now: Long): PriceCatalog? {
    if (!json.isNull("error") || !json.isNull("ok") && json.opt("ok") != true) return null
    val all = json.optJSONArray("providers") ?: return null
    val rows = all.objects(maxProviders)
    val counts = rows.mapNotNull { priceSlug(it.opt("slug"))?.lowercase() }.groupingBy { it }.eachCount()
    var partial = rows.size < all.length()
    var budget = maxModels
    val providers = rows.mapNotNull { row ->
        if (row.opt("authenticated") == false) return@mapNotNull null
        val slug = priceSlug(row.opt("slug"))
        if (!row.configured() || slug == null || counts[slug.lowercase()] != 1) {
            partial = true
            return@mapNotNull null
        }
        val source = row.optJSONArray("models")
        if (source == null) {
            if (!row.isNull("models")) partial = true
            return@mapNotNull null
        }
        if (source.length() > budget) partial = true
        val ids = linkedSetOf<String>()
        repeat(minOf(budget, source.length())) { i ->
            val id = modelId(source.opt(i))
            if (id == null) partial = true else ids.add(id)
            budget--
        }
        if (ids.isEmpty()) return@mapNotNull null
        val plan = readHeadroom(row)
        val pricing = Pricing(row, plan)
        val blocked = row.optJSONArray("unavailable_models")
        val malformed = !row.isNull("unavailable_models") && (blocked == null || blocked.length() > maxModels ||
            (0 until blocked.length()).any { modelId(blocked.opt(it)) == null })
        if (malformed) partial = true
        val unavailable = if (malformed) emptySet() else row.ids("unavailable_models")
        val aliases = row.optJSONArray("aliases")
        val names = if (aliases == null) emptySet() else (0 until minOf(32, aliases.length()))
            .mapNotNullTo(linkedSetOf()) { priceSlug(aliases.opt(it)) }
        val models = ids.map { id ->
            val context = row.optJSONObject("capabilities")?.optJSONObject(id)?.opt("context_window") as? Number
            val length = context?.let { value ->
                value.toLong().takeIf { it in 1L..1_000_000_000L && it.toDouble() == value.toDouble() }
            }
            PricedModel(PriceKey(id, slug), pricing.price(id), length, malformed || id in unavailable,
                readModelLimit(row, id))
        }
        PriceProvider(slug, priceLabel(row.opt("name")) ?: slug, names, plan, models)
    }
    return PriceCatalog(providers, partial, now)
}

/** For an already fetched, same-profile model.options result. No I/O, persistence or default selection. */
fun modelPriceSummary(options: JSONObject, model: String, provider: String): String? {
    val now = System.currentTimeMillis()
    return parsePrices(options, now)?.summary(model, provider, now)
}

internal fun PriceCatalog.summary(model: String, provider: String, now: Long): String? {
    val entry = entry(current(model, provider) ?: return null) ?: return null
    val price = entry.model.price
    val quote = if (price.kind == PriceKind.Metered) {
        val sides = listOfNotNull(price.input?.let { "$it in" }, price.output?.let { "$it out" })
        (if (sides.isEmpty()) "${price.cache} cached" else sides.joinToString(" · ")) + " per 1M tokens"
    } else price.summary
    return listOfNotNull(quote, entry.blockReason(now) ?: entry.provider.plan.shortSummary(now)).joinToString(" · ")
}
