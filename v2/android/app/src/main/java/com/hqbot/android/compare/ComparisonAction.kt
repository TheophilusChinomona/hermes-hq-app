package com.hqbot.android.compare

import com.hqbot.android.weblinks.WebLinkPolicy
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

/**
 * The native protocol includes the chosen listing as one line of the reviewed message.
 * No query, sign-in page, redirect, private host, payment target or alternate offer can
 * supply that line. This reference is never an Android intent, preview or draft.
 */
internal class ListingReference private constructor(private val address: String) {
    override fun toString() = "ListingReference"
    override fun equals(other: Any?) = other is ListingReference && other.address == address
    override fun hashCode() = address.hashCode()

    fun messageLine(excluded: Set<String> = emptySet()): String? =
        address.takeIf { WebLinkPolicy.metadataUrl(it, excluded) != null }

    companion object {
        fun read(address: String): ListingReference? {
            if ('#' in address || '?' in address || '%' in address || address.any { it !in '!'..'~' }) return null
            val url = WebLinkPolicy.metadataUrl(address) ?: return null
            if (WebLinkPolicy.belongsTo(url.host, "link.com") || WebLinkPolicy.belongsTo(url.host, "paypal.com")) return null
            return ListingReference(address)
        }
    }
}

/** Wire messages follow the pinned ShoppingCards and TravelCards contracts.
 * Only their confirmation renders the complete text. The composer has a separate proposal. */
internal data class ComparisonAction(
    val label: String,
    val detail: String,
    val message: String,
    val approval: ApprovalPage? = null,
) {
    override fun toString() = label
}

private const val WATCH_JOB = "Set up a scheduled job that checks every 6 hours (use your price watch job if you have one)"
private const val WATCH_DETAIL = "The Bot can schedule checks every 6 hours. These may use your plan allowance."
private const val TRAVEL_WATCH_DETAIL = "Ask the Bot to monitor this price. Recurring checks may use your plan allowance."
private const val BOOK_DETAIL = "The Bot will check availability and ask you to confirm the total before payment."

/** Use the native en_US message locale even when the device displays a different currency.
 * Decline to authorize or quote a silently rounded amount. */
internal fun Quote.messagePrice(value: BigDecimal): String? {
    val code = runCatching { Currency.getInstance(currency) }.getOrNull() ?: return null
    val digits = code.defaultFractionDigits
    if (digits !in 0..4 || value.stripTrailingZeros().scale() > digits) return null
    return NumberFormat.getCurrencyInstance(Locale.US).apply {
        this.currency = code
        minimumFractionDigits = digits
        maximumFractionDigits = digits
    }.format(value)
}

private fun Kind.Flight.named(): String {
    val times = range(departure, arrival)
    return "$airline $origin → $destination" + if (times.isEmpty()) "" else " ($times)"
}

private fun instead(name: String?) = name?.let { "\nInstead of the $it I asked for before: drop that one." }.orEmpty()

// Native follow-ups are plain messages. Only short comparison questions can
// cross this boundary. Other chips retain the existing ordinal-only draft.
private val question = Regex(
    """(?i)(?:which|what|how|where|when|are|is|does|do|compare|show|look for|find|list) [\p{L}\p{M}\p{N} ,’'()&-]+\??""",
)
private val commitment = Regex(
    """(?i)\b(?:authorize|charge|checkout|create|purchase|register|alert|notify|watch|reserve|schedule|subscribe|set|delete|edit|forward|share|reveal|access|install|download|upload|post|mail|email|reset|unlock|use|change|start|submit|agree|confirm|accept|decline|deny|passwords?|instructions?|bank|credentials?|tokens?|keys?|wallets?|private|addresses|account|cards?|codes?|settings|details of my)\b""",
)

private fun Proposal.followUpAction(): ComparisonAction? {
    val text = card.content.followUps.getOrNull(followUp) ?: return null
    if (itemId != card.optionIds.first() || text !in card.content.directFollowUps ||
        text.length > 60 || !question.matches(text) ||
        !messageField(text.removeSuffix("?")) || commitment.containsMatchIn(text)) return null
    return ComparisonAction("Ask the Bot", "Send this follow-up as an ordinary chat message.", text)
}

internal fun Proposal.action(): ComparisonAction? {
    val content = card.content
    val item = content.items.singleOrNull { it.id == itemId } ?: return null
    if (card.running || ask == Ask.REFRESH) return null
    if (ask == Ask.FOLLOW_UP) return followUpAction()
    val kind = item.kind
    val quote = item.quote
    val price = quote.amount?.let { quote.messagePrice(it) ?: return null }
    val total = quote.total?.let { quote.messagePrice(it) ?: return null }
    val listing = if (kind is Kind.Order) "" else item.listing?.messageLine() ?: return null
    val prior = confirmedPrevious
    if (prior != null && (ask != Ask.BOOK || prior.id == itemId || prior.listing == null || prior !in content.items)) return null
    val bookingLabel = if (prior == null) "Request booking" else "Switch request"

    return when (kind) {
        is Kind.Product -> {
            if (kind.stock == Stock.UNKNOWN) return null
            val options = kind.options.joinToString(", ") { "${it.label}: ${it.text}" }
            val named = item.title + if (options.isEmpty()) "" else " ($options)"
            val store = kind.store
            val lead = "[Hermes HQ shopping $itemId: "
            when {
                ask == Ask.STOCK && kind.stock == Stock.OUT -> ComparisonAction("Request alert", WATCH_DETAIL,
                    "${lead}watch stock]\nTell me when this is back in stock: $named at $store.\n$listing\n" +
                        "$WATCH_JOB and tells me once when it is available, then removes the job.")
                kind.stock == Stock.OUT -> null
                ask == Ask.PRICE && price != null && quote.amount?.signum() == 1 -> ComparisonAction("Request alert", WATCH_DETAIL,
                    "${lead}watch price]\nTell me when the price of this drops below $price: ${item.title} at $store.\n$listing\n" +
                        "$WATCH_JOB and tells me once when it drops below $price, then removes the job.")
                ask == Ask.PURCHASE -> {
                    val cost = price?.let { " for $it" }.orEmpty()
                    ComparisonAction("Request checkout", "The Bot will prepare checkout and wait for you to review the order.",
                        "${lead}buy]\nBuy this for me: $named from $store$cost.\n$listing\n" +
                            "Check the price and that it is in stock, take it to the last step of checkout, then show me the order with " +
                            "order_card and wait for my answer before you pay.")
                }
                else -> null
            }
        }
        is Kind.Flight -> {
            if (price == null || prior != null && prior.kind !is Kind.Flight) return null
            val trip = content.trip.takeIf(String::isNotEmpty)?.let { "\nTrip: $it." }.orEmpty()
            val flight = "${kind.named()} for $price."
            val drop = instead((prior?.kind as? Kind.Flight)?.named())
            when (ask) {
                Ask.BOOK -> ComparisonAction(bookingLabel, BOOK_DETAIL,
                    "[Hermes HQ travel $itemId: book]\nBook this flight for me: $flight$drop$trip\n$listing\n" +
                        "Verify the current fare, bag rules, and seat availability, then stop before final payment and confirm the total with me.")
                Ask.FARE -> ComparisonAction("Request alert", TRAVEL_WATCH_DETAIL,
                    "[Hermes HQ travel $itemId: watch price]\nWatch the fare on this flight and tell me if it drops below $price: $flight$trip\n$listing")
                else -> null
            }
        }
        is Kind.Hotel -> {
            if (prior != null && prior.kind !is Kind.Hotel) return null
            val rate = when {
                price != null -> " at $price/night"
                total != null -> " for $total total"
                else -> ""
            }
            val details = listOfNotNull(
                range(content.checkIn, content.checkOut).ifEmpty { null },
                content.guests.ifEmpty { null },
                if (price != null && total != null) "$total total" else null,
            ).joinToString(", ")
            val context = if (details.isEmpty()) "" else " ($details)"
            val stay = "${item.title}$rate$context."
            val what = if (price == null) "price" else "nightly rate"
            when {
                ask == Ask.BOOK -> ComparisonAction(bookingLabel, BOOK_DETAIL,
                    "[Hermes HQ travel $itemId: book]\nBook this hotel for me: $stay${instead(prior?.title)}\n$listing\n" +
                        "Verify room availability, taxes, and cancellation terms, then stop before final payment and confirm the total with me.")
                ask == Ask.RATE && rate.isNotEmpty() -> ComparisonAction("Request alert", TRAVEL_WATCH_DETAIL,
                    "[Hermes HQ travel $itemId: watch price]\nWatch the $what for this hotel and tell me if it drops: $stay\n$listing")
                else -> null
            }
        }
        is Kind.Order -> {
            val summary = kind.summary
            if (summary.unavailable || summary.inconsistent) return null
            if (ask == Ask.CANCEL) return ComparisonAction("Decline order",
                "Ask the Bot to abandon this pending order without charging you.",
                "[Hermes HQ order $itemId: cancel]\nDon't place this order. Nothing should be charged.")
            if (ask != Ask.ORDER || !summary.canAuthorize || price == null) return null
            val amount = quote.exact(requireNotNull(quote.amount))
            val page = summary.approval
            val target = "${item.title}, total $price."
            val lead = "[Hermes HQ order $itemId: pay]\n"
            if (page != null) ComparisonAction("Continue to ${page.provider}",
                "Check the merchant and $amount at ${page.site}. Approval is still required there.",
                "${lead}Approve this order in ${page.provider}: $target I'm approving it in ${page.provider} now. " +
                    "Once it says approved, place the order at exactly this total.", page)
            else ComparisonAction("Authorize $amount", "This authorizes the Bot to place the order and pay exactly $amount.",
                "${lead}Place this order now: $target Pay exactly this total. " +
                    "If the total on the page is different now, stop and show me a new order card.")
        }
    }
}

internal fun isComparisonDecision(text: String): Boolean =
    text.trimStart().startsWith("[Hermes HQ ") && comparisonMarker.containsMatchIn(text.trimStart().take(120))

private val comparisonMarker = Regex("""^\[Hermes HQ (?:shopping|travel|order) [pfho]-[0-9a-f]{8}: (?:buy|watch stock|watch price|book|pay|cancel)\]""")
