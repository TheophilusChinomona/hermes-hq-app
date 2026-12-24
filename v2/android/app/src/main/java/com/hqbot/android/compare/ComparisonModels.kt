package com.hqbot.android.compare

import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

/**
 * W56–W59 are assistant tool calls, not work tabs. Open their [ComparisonDestination]
 * from the conversation that produced it. S43 is a Hermes account setting. Map
 * the Apple settings alias "shopping" to PAYMENTS in the *settings* namespace only.
 */
object ComparisonRoutes {
    const val SHOPPING = "shopping"
    const val FLIGHTS = "flights"
    const val HOTELS = "hotels"
    const val ORDERS = "orders"
    const val PAYMENTS = "payments"

    fun forTool(name: String): String? = when (name) {
        "show_products" -> SHOPPING
        "show_flights" -> FLIGHTS
        "show_hotels" -> HOTELS
        "order_card" -> ORDERS
        else -> null
    }

    /** No arbitrary route, link, provider or action from the payload is a destination. */
    fun accepts(route: String): Boolean = route == PAYMENTS || route == SHOPPING ||
        route == FLIGHTS || route == HOTELS || route == ORDERS
}

/** Feed only events from one account, Bot and conversation, oldest first. */
sealed interface ComparisonEvent

/** A typed projection. Listing and approval references are opaque, in-memory values. */
class ComparisonCard internal constructor(
    /** Opaque key of the message and call, independent of the option IDs. */
    val key: String,
    val route: String,
    internal val content: ComparisonContent,
    internal val running: Boolean,
    internal val shownAtMillis: Long?,
    internal val expiresAtMillis: Long?,
) : ComparisonEvent {
    val optionIds: List<String> get() = content.items.map { it.id }

    /** Optional local artwork keys. See [comparisonPhotoKey]. Never fetch a key. */
    fun photoKeys(optionId: String): List<String> =
        content.items.firstOrNull { it.id == optionId }?.photos?.toList().orEmpty()

    override fun equals(other: Any?): Boolean = other is ComparisonCard && sameAs(other)
    override fun hashCode(): Int = key.hashCode()

    internal fun sameAs(other: ComparisonCard): Boolean =
        key == other.key && route == other.route && content == other.content &&
            running == other.running && shownAtMillis == other.shownAtMillis &&
            expiresAtMillis == other.expiresAtMillis
}

internal data class ComparisonContent(
    val items: List<Choice>,
    val note: String = "",
    val trip: String = "",
    val location: String = "",
    val checkIn: String = "",
    val checkOut: String = "",
    val guests: String = "",
    val relaxed: List<String> = emptyList(),
    val followUps: List<String> = emptyList(),
    val directFollowUps: Set<String> = emptySet(),
) {
    // An inferred route belongs in the heading and draft only. The protocol's Trip line
    // is reserved for a trip the Bot actually supplied.
    val header: String get() = trip.ifEmpty {
        if (items.firstOrNull()?.kind is Kind.Flight) items.map { it.title }.distinct().singleOrNull().orEmpty() else ""
    }
    val context: String get() = joined(header, location, range(checkIn, checkOut), guests)
}

internal data class Fact(val label: String, val text: String)

internal data class Quote(
    val currency: String,
    val amount: BigDecimal?,
    val was: BigDecimal? = null,
    val total: BigDecimal? = null,
) {
    fun price(value: BigDecimal, locale: Locale = Locale.getDefault()): String {
        val code = runCatching { Currency.getInstance(currency) }.getOrNull()
            ?: return "$currency " + value.toPlainString()
        val number = NumberFormat.getCurrencyInstance(locale)
        number.currency = code
        // Preserve the quoted precision even where the local currency has fewer digits.
        val digits = value.stripTrailingZeros().scale().coerceAtLeast(0)
        val places = if (digits == 0) 0 else maxOf(digits, code.defaultFractionDigits)
        number.maximumFractionDigits = places
        number.minimumFractionDigits = places
        return number.format(value)
    }

    fun label(hotel: Boolean): String = joined(
        amount?.let { price(it) + if (hotel) " nightly" else "" }.orEmpty(),
        total?.let { price(it) + " total" }.orEmpty(),
    )

    /** The draft always specifies a currency and never converts a nightly rate to a total. */
    fun exact(value: BigDecimal): String = "$currency " + value.toPlainString()
}

internal enum class Stock(val label: String) {
    IN("In stock"), OUT("Out of stock"), PREORDER("Pre-order"), BACKORDER("Back-ordered"),
    UNKNOWN("Availability unknown"),
}

internal data class Offer(
    val store: String,
    val quote: Quote,
    val stock: Stock,
    val delivery: String,
)

internal data class Segment(
    val origin: String,
    val destination: String,
    val carrier: String,
    val departure: String,
    val arrival: String,
    val duration: String,
    val layover: String,
) {
    val route: String get() = "$origin → $destination"
}

internal data class Point(val latitude: Double, val longitude: Double)

internal data class OrderLine(
    val title: String,
    val detail: String,
    val quantity: Int,
    val amount: BigDecimal?,
    val options: List<Fact>,
    // Absent means match by unambiguous title and store. An invalid link disables matching.
    val productId: String?,
)

internal data class Charge(val label: String, val amount: BigDecimal)

internal data class OrderSummary(
    val lines: List<OrderLine>,
    val charges: List<Charge>,
    val arrives: String,
    val unavailable: Boolean,
    val inconsistent: Boolean,
    val approval: ApprovalPage? = null,
    val canAuthorize: Boolean = false,
    // Bind omissions (e.g. a changed shipping destination) without retaining their values.
    val termsDigest: String? = null,
)

internal sealed interface Kind {
    data class Product(
        val store: String,
        val brand: String,
        val stock: Stock,
        val delivery: String,
        val options: List<Fact>,
        val specs: List<Fact>,
        val offers: List<Offer>,
    ) : Kind

    data class Flight(
        val airline: String,
        val number: String,
        val origin: String,
        val destination: String,
        val departure: String,
        val arrival: String,
        val duration: String,
        val stops: Int?,
        val stopSummary: String,
        val cabin: String,
        val fareTier: String,
        val terms: List<Fact>,
        val segments: List<Segment>,
    ) : Kind {
        val stopsLabel: String get() = stopSummary.ifBlank {
            when (stops) {
                null -> ""
                0 -> "Nonstop"
                1 -> "1 stop"
                else -> "$stops stops"
            }
        }
        val carrier: String get() = listOf(airline, number).filter(String::isNotEmpty).joinToString(" ")
    }

    data class Hotel(
        val area: String,
        val address: String,
        val coordinates: Point?,
        val stars: Int?,
        val distance: String,
        val cancellation: String,
        val breakfast: String,
        val amenities: List<String>,
    ) : Kind {
        val freeCancellation: Boolean get() = cancellation.startsWith("free cancel", ignoreCase = true)
    }

    data class Order(val summary: OrderSummary) : Kind
}

internal data class Choice(
    val id: String,
    val title: String,
    val quote: Quote,
    val kind: Kind,
    val badge: String = "",
    val rating: Double? = null,
    val reviews: Long? = null,
    val photos: List<String> = emptyList(),
    val why: List<String> = emptyList(),
    val caution: List<String> = emptyList(),
    val listing: ListingReference? = null,
) {
    val priceLabel: String get() = quote.label(kind is Kind.Hotel)
    val ratingLabel: String get() = rating?.let { stars ->
        val count = reviews?.takeIf { it > 0L }?.let {
            " · " + NumberFormat.getIntegerInstance().format(it) + if (it == 1L) " review" else " reviews"
        }.orEmpty()
        String.format(Locale.getDefault(), "%.1f/5", stars) + count
    }.orEmpty()
    val description: String get() = when (kind) {
        is Kind.Product -> joined(kind.store, kind.stock.label)
        is Kind.Flight -> joined(kind.carrier, range(kind.departure, kind.arrival), kind.duration, kind.stopsLabel)
        is Kind.Hotel -> joined(kind.area.ifEmpty { kind.distance }, if (kind.freeCancellation) "Free cancellation" else "")
        is Kind.Order -> kind.summary.lines.joinToString(" · ") { "${it.quantity} × ${it.title}" }
    }
}

internal fun joined(vararg values: String): String = values.filter { it.isNotBlank() }.joinToString(" · ")
internal fun range(from: String, to: String): String =
    listOf(from, to).filter { it.isNotBlank() }.joinToString(" – ")
