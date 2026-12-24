package com.hqbot.android.compare

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.text.DateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.*

@Composable
internal fun ChoiceDetails(
    card: ComparisonCard,
    item: Choice,
    session: ComparisonSession,
    onDraft: (String) -> Boolean,
    localPhotos: Map<String, ImageBitmap>,
) {
    if (item.kind is Kind.Order) {
        OrderDetails(card, item, session, onDraft, localPhotos)
        return
    }
    if (session.demo) Secondary("Fictional example · No live prices")
    val art = artworkFor(item, session.demo, localPhotos)
    if (art.isNotEmpty()) Gallery(item, art) else if (!session.demo) ComparisonPhotoGallery(item)
    Heading(item.title, large = true)
    Secondary(card.content.context)
    if (item.badge.isNotEmpty()) Text(item.badge, color = MaterialTheme.colorScheme.primary)
    Price(item)
    if (item.kind is Kind.Product && item.quote.amount != null) {
        card.shownAtMillis?.let { time ->
            Secondary("Price shown on " + DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(time)))
        }
    }
    if (item.rating != null) Secondary("Rating · ${item.ratingLabel}")
    when (val kind = item.kind) {
        is Kind.Product -> ProductDetails(kind)
        is Kind.Flight -> FlightDetails(kind)
        is Kind.Hotel -> HotelDetails(card.content, item, kind)
        is Kind.Order -> Unit
    }
    if (item.why.isNotEmpty()) {
        Group("Why it fits") { item.why.forEach { Text("•  $it") } }
    }
    if (item.caution.isNotEmpty()) {
        Group("Things to note") { item.caution.forEach { Text("•  $it") } }
    }
    CardActions(session, card, item, onDraft)
}

@Composable
internal fun FactRow(label: String, value: String) {
    if (value.isBlank()) return
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
        Secondary(label)
        Text(value)
    }
}

@Composable
private fun ProductDetails(product: Kind.Product) {
    Group(product.store) {
        Text(product.stock.label, style = MaterialTheme.typography.titleSmall)
        Secondary(product.delivery)
        FactRow("Brand", product.brand)
        for (option in product.options) FactRow(option.label, option.text)
    }
    if (product.offers.isNotEmpty()) {
        Group("Other sellers") {
            product.offers.forEachIndexed { index, offer ->
                if (index > 0) HorizontalDivider()
                Text(offer.store, style = MaterialTheme.typography.titleSmall)
                val price = offer.quote.label(false)
                Text(joined(price, offer.stock.label))
                offer.quote.was?.let { Secondary("Previously ${offer.quote.price(it)}") }
                Secondary(offer.delivery)
            }
        }
    }
    if (product.specs.isNotEmpty()) {
        Group("Specifications") { product.specs.forEach { FactRow(it.label, it.text) } }
    }
}

@Composable
private fun FlightDetails(flight: Kind.Flight) {
    Group(flight.carrier) {
        val times = range(flight.departure, flight.arrival)
        if (times.isNotEmpty()) Text(times, style = MaterialTheme.typography.titleLarge)
        Text(joined(flight.duration, flight.stopsLabel.ifEmpty { "Stops not specified" }))
        Secondary(joined(flight.cabin, flight.fareTier))
    }
    if (flight.segments.isNotEmpty()) {
        Group("Itinerary") {
            flight.segments.forEachIndexed { index, leg ->
                if (index != 0) HorizontalDivider()
                Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("${index + 1}. ${leg.route}", style = MaterialTheme.typography.titleSmall)
                    Secondary(joined(leg.carrier, range(leg.departure, leg.arrival), leg.duration))
                    if (leg.layover.isNotBlank()) {
                        Text(leg.layover, color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.testTag("flights.connection.$index"))
                    }
                }
            }
        }
    }
    if (flight.terms.isNotEmpty()) {
        Group("Bags, changes & refunds") { flight.terms.forEach { FactRow(it.label, it.text) } }
    }
}

@Composable
private fun HotelDetails(content: ComparisonContent, item: Choice, hotel: Kind.Hotel) {
    Group("Stay") {
        hotel.stars?.let { FactRow("Hotel class", "$it-star") }
        FactRow("Cancellation", hotel.cancellation)
        FactRow("Breakfast", hotel.breakfast)
        FactRow("Amenities", hotel.amenities.joinToString(", "))
        if (item.quote.total == null) Secondary("A stay total was not supplied. Check taxes and fees before deciding.")
    }
    if (hotel.area.isNotBlank() || hotel.address.isNotBlank() || hotel.distance.isNotBlank() || hotel.coordinates != null) {
        Group("Location") {
            Secondary(hotel.area)
            if (hotel.address.isNotBlank()) Text(hotel.address)
            Secondary(hotel.distance)
            hotel.coordinates?.let { center ->
                Secondary(String.format(Locale.getDefault(), "%.5f°, %.5f°", center.latitude, center.longitude))
                val nearby = remember(content, item) { nearbyHotels(content, item, center) }
                if (nearby.isNotEmpty()) RelativeLocations(nearby)
            }
        }
    }
}

internal data class NearbyHotel(val title: String, val km: Double, val bearing: Double) {
    val direction: String get() {
        val directions = listOf("north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest")
        return directions[((bearing / (PI / 4)).roundToInt() + 8) % 8]
    }
}

/** Great-circle distance and initial bearing, relative only to the selected hotel. */
internal fun nearbyHotels(content: ComparisonContent, selected: Choice, center: Point): List<NearbyHotel> {
    val lat = Math.toRadians(center.latitude)
    return content.items.mapNotNull { other ->
        if (other.id == selected.id) return@mapNotNull null
        val point = (other.kind as? Kind.Hotel)?.coordinates ?: return@mapNotNull null
        val lat2 = Math.toRadians(point.latitude)
        val delta = Math.toRadians(point.longitude - center.longitude)
        val a = sin((lat2 - lat) / 2).pow(2) + cos(lat) * cos(lat2) * sin(delta / 2).pow(2)
        val km = 12_742.0 * asin(sqrt(a.coerceIn(0.0, 1.0)))
        val bearing = atan2(sin(delta) * cos(lat2), cos(lat) * sin(lat2) - sin(lat) * cos(lat2) * cos(delta))
        NearbyHotel(other.title, km, bearing)
    }.sortedBy { it.km }
}

@Composable
private fun RelativeLocations(nearby: List<NearbyHotel>) {
    var zoom by remember(nearby) { mutableIntStateOf(0) }
    val radius = nearby.last().km.coerceAtLeast(0.1) / 2.0.pow(zoom)
    val ink = MaterialTheme.colorScheme.outlineVariant
    val marker = MaterialTheme.colorScheme.primary
    Secondary("Relative locations · North is up. This hotel is at the center.")
    BoxWithConstraints(
        Modifier.fillMaxWidth().height(216.dp).testTag("hotels.locations").clearAndSetSemantics {},
        contentAlignment = Alignment.Center,
    ) {
        val distance = minOf(maxWidth, maxHeight) * 0.39f
        Canvas(Modifier.fillMaxSize()) {
            val edge = distance.toPx()
            drawCircle(ink, edge, style = Stroke(1.dp.toPx()))
            drawCircle(ink, edge / 2, style = Stroke(1.dp.toPx()))
            drawLine(ink, center - Offset(edge, 0f), center + Offset(edge, 0f))
            drawLine(ink, center - Offset(0f, edge), center + Offset(0f, edge))
            drawCircle(marker, 6.dp.toPx())
        }
        nearby.forEachIndexed { i, hotel ->
            if (hotel.km <= radius) {
                val offset = distance * (hotel.km / radius).toFloat()
                Surface(
                    modifier = Modifier.offset(
                        x = offset * sin(hotel.bearing).toFloat(), y = offset * -cos(hotel.bearing).toFloat(),
                    ),
                    shape = CircleShape, color = MaterialTheme.colorScheme.tertiaryContainer,
                    contentColor = MaterialTheme.colorScheme.onTertiaryContainer,
                ) {
                    Box(Modifier.defaultMinSize(26.dp, 26.dp), contentAlignment = Alignment.Center) {
                        Text("${i + 1}", style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
        }
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(String.format(Locale.getDefault(), "%.2f km radius", radius), Modifier.weight(1f))
        IconButton(onClick = { zoom-- }, enabled = zoom > 0) { Icon(Icons.Outlined.Remove, "Zoom out") }
        IconButton(onClick = { zoom++ }, enabled = zoom < 3) { Icon(Icons.Outlined.Add, "Zoom in") }
    }
    nearby.forEachIndexed { index, other ->
        val position = if (other.km < 0.01) "Same location"
            else String.format(Locale.getDefault(), "%.2f km %s", other.km, other.direction)
        FactRow("${index + 1}. ${other.title}", position)
    }
}

@Composable
internal fun OrderDetails(
    card: ComparisonCard,
    item: Choice,
    session: ComparisonSession,
    onDraft: (String) -> Boolean,
    localPhotos: Map<String, ImageBitmap> = emptyMap(),
) {
    val summary = (item.kind as Kind.Order).summary
    val quote = item.quote
    Heading("Order at ${item.title}")
    summary.lines.forEachIndexed { index, line ->
        Column(
            Modifier.fillMaxWidth().testTag("orders.item.$index").semantics(mergeDescendants = true) {},
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("${line.quantity} × ${line.title}", style = MaterialTheme.typography.titleSmall)
            Secondary(line.detail)
            line.options.forEach { Secondary("${it.label} · ${it.text}") }
            line.amount?.let { Text("Line amount · ${quote.price(it)}") }
        }
        session.read().orderProduct(card, line)?.let { product ->
            var viewing by remember(card, index) { mutableStateOf(false) }
            TextButton(onClick = { viewing = true }, modifier = Modifier.testTag("orders.details.$index")) {
                Text("View ${line.title} details")
            }
            if (viewing) {
                ComparisonOverlay("Order item", close = { viewing = false }) {
                    PageColumn(card.route) {
                        val art = artworkFor(product, session.demo, localPhotos)
                        if (art.isNotEmpty()) Gallery(product, art)
                        Heading(line.title)
                        Text("Quantity · ${line.quantity}")
                        line.amount?.let { Text("Line amount · ${quote.price(it)}") }
                        Secondary(line.detail)
                        for (option in line.options) FactRow(option.label, option.text)
                        val listing = product.kind as Kind.Product
                        if (listing.specs.isNotEmpty()) {
                            Group("Original product details") {
                                for (spec in listing.specs) FactRow(spec.label, spec.text)
                            }
                        }
                        if (product.caution.isNotEmpty()) {
                            Group("Things to note") { product.caution.forEach { Text("•  $it") } }
                        }
                    }
                }
            }
        }
    }
    if (summary.charges.isNotEmpty()) {
        HorizontalDivider()
        for (charge in summary.charges) {
            Text(joined(charge.label, quote.price(charge.amount)))
        }
    }
    HorizontalDivider()
    Text("Total · ${item.priceLabel} (${quote.currency})", Modifier.testTag("orders.total"),
        style = MaterialTheme.typography.titleLarge)
    FactRow("Expected arrival", summary.arrives)
    if (session.demo) Secondary("Fictional order. Try a decision without contacting a service.")
    else if (LocalComparisonSender.current == null) Secondary("Review only. No payment or cancellation happens here.")
    else if (!summary.canAuthorize) Secondary("Payment is unavailable. Ask for a new verified order before paying.")
    else Secondary("Review a decision separately before sending it to your Bot.")
    CardActions(session, card, item, onDraft)
}
