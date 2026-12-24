package com.hqbot.android.compare

import com.hqbot.android.HqApi
import java.util.Locale
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal enum class Filter(val label: String) {
    AVAILABLE("In stock"),
    STOCK_ALERT("Out of stock"),
    NONSTOP("Nonstop"),
    CONNECTION("With stops"),
    FLEXIBLE("Free cancellation"),
    HIGH_RATING("Rated 4.5+"),
    REDUCED("Price drop"),
}

internal enum class Sort(val label: String) {
    ORIGINAL("Original order"), PRICE("Lowest price"), NIGHT("Lowest nightly rate"),
    TOTAL("Lowest total"), RATING("Highest rated"), STOPS("Fewest stops"),
}

internal fun ComparisonContent.filters(): List<Filter> = when (items.first().kind) {
    is Kind.Product -> listOf(Filter.AVAILABLE, Filter.STOCK_ALERT, Filter.HIGH_RATING, Filter.REDUCED)
    is Kind.Flight -> listOf(Filter.NONSTOP, Filter.CONNECTION, Filter.REDUCED)
    is Kind.Hotel -> listOf(Filter.FLEXIBLE, Filter.HIGH_RATING, Filter.REDUCED)
    is Kind.Order -> emptyList()
}.filter { filter -> items.any { it.matches(filter) } }

internal fun ComparisonContent.sorts(): List<Sort> = buildList {
    add(Sort.ORIGINAL)
    // Never rank unlike currencies or silently compare a total to a nightly rate.
    if (items.map { it.quote.currency }.distinct().size == 1) {
        if (items.count { it.quote.amount != null } >= 2) {
            add(if (items.first().kind is Kind.Hotel) Sort.NIGHT else Sort.PRICE)
        }
        if (items.count { it.quote.total != null } >= 2) add(Sort.TOTAL)
    }
    if (items.count { it.rating != null } >= 2) add(Sort.RATING)
    if (items.count { (it.kind as? Kind.Flight)?.stops != null } >= 2) add(Sort.STOPS)
}

internal fun Choice.matches(filter: Filter): Boolean = when (filter) {
    Filter.AVAILABLE -> (kind as? Kind.Product)?.stock == Stock.IN
    Filter.STOCK_ALERT -> (kind as? Kind.Product)?.stock == Stock.OUT
    Filter.NONSTOP -> (kind as? Kind.Flight)?.stops == 0
    Filter.CONNECTION -> ((kind as? Kind.Flight)?.stops ?: 0) > 0
    Filter.FLEXIBLE -> (kind as? Kind.Hotel)?.freeCancellation == true
    Filter.HIGH_RATING -> (rating ?: 0.0) >= 4.5
    Filter.REDUCED -> quote.was != null
}

internal fun Set<Filter>.toggle(filter: Filter): Set<Filter> {
    if (filter in this) return this - filter
    val others = when (filter) {
        Filter.NONSTOP -> this - Filter.CONNECTION
        Filter.CONNECTION -> this - Filter.NONSTOP
        Filter.AVAILABLE -> this - Filter.STOCK_ALERT
        Filter.STOCK_ALERT -> this - Filter.AVAILABLE
        else -> this
    }
    return others + filter
}

internal fun Choice.facts(): List<Fact> = buildList {
    fun field(label: String, text: String?) {
        if (!text.isNullOrBlank()) add(Fact(label, text))
    }
    when (val type = kind) {
        is Kind.Product -> {
            field("Store", type.store)
            field("Brand", type.brand)
            field("Availability", type.stock.label)
            field("Delivery", type.delivery)
            type.options.forEach { field(it.label, it.text) }
            type.specs.forEach { field(it.label, it.text) }
        }
        is Kind.Flight -> {
            field("Airline", type.carrier)
            field("Times", range(type.departure, type.arrival))
            field("Duration", type.duration)
            field("Stops", type.stopsLabel)
            field("Cabin", type.cabin)
            field("Fare", type.fareTier)
            addAll(type.terms)
        }
        is Kind.Hotel -> {
            field("Area", type.area)
            field("Address", type.address)
            field("Distance", type.distance)
            field("Class", type.stars?.let { "$it-star" })
            field("Cancellation", type.cancellation)
            field("Breakfast", type.breakfast)
            field("Amenities", type.amenities.joinToString(", "))
        }
        is Kind.Order -> field("Arrival", type.summary.arrives)
    }
}

private fun Choice.searchText(): String = buildString {
    append(joined(title, description, priceLabel, badge, ratingLabel, quote.currency))
    for (fact in facts()) append(" ${fact.label} ${fact.text}")
    for (note in why + caution) append(" $note")
    when (val type = kind) {
        is Kind.Flight -> type.segments.forEach { segment ->
            append(" ${segment.route} ${segment.carrier} ${segment.layover}")
        }
        is Kind.Product -> type.offers.forEach { offer -> append(" ${offer.store} ${offer.delivery}") }
        else -> Unit
    }
}.lowercase(Locale.ROOT)

internal fun ComparisonContent.results(query: String, filters: Set<Filter>, sort: Sort): List<Choice> {
    val terms = query.lowercase(Locale.ROOT).trim().split(Regex("\\s+")).filter(String::isNotEmpty)
    val matches = items.filter { item ->
        filters.all(item::matches) && (terms.isEmpty() || item.searchText().let { text ->
            terms.all { it in text }
        })
    }
    if (sort !in sorts()) return matches
    return when (sort) {
        Sort.PRICE, Sort.NIGHT -> matches.sortedWith(compareBy<Choice> { it.quote.amount == null }.thenBy { it.quote.amount })
        Sort.TOTAL -> matches.sortedWith(compareBy<Choice> { it.quote.total == null }.thenBy { it.quote.total })
        Sort.RATING -> matches.sortedByDescending { it.rating }
        Sort.STOPS -> matches.sortedBy { (it.kind as? Kind.Flight)?.stops ?: Int.MAX_VALUE }
        Sort.ORIGINAL -> matches
    }
}

internal enum class Support(val words: String) {
    READY("Card support is enabled"),
    UNCONFIRMED("The add-on supports cards. Registration is unconfirmed"),
    OFF("Card support is off"),
    UNKNOWN("Card support was not reported"),
}

internal data class CardSupport(val shopping: Support, val travel: Support)

internal fun parseCardSupport(data: JSONObject): CardSupport {
    fun flag(name: String): Support = when (data.opt(name)) {
        true -> if (data.opt("${name}Shown") == true) Support.READY else Support.UNCONFIRMED
        false -> Support.OFF
        else -> Support.UNKNOWN
    }
    return CardSupport(flag("shoppingCards"), flag("travelCards"))
}

/** PushRegistrar.probe's current read only. No handshake or legacy fallback. */
internal suspend fun checkCardSupport(api: HqApi): CardSupport? {
    if (api.demo || api.accountId.isBlank()) return null
    val owner = api.accountId
    val profile = api.profile
    return try {
        val status = api.request("/api/plugins/hermes-hq-push/status", method = "GET", profile = profile)
        if (api.demo || owner != api.accountId || profile != api.profile) null else parseCardSupport(status)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }
}
