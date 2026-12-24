package com.hqbot.android.compare

import java.math.BigDecimal
import java.math.RoundingMode
import java.net.URI
import java.security.MessageDigest
import java.time.Instant
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

private const val MAX_BYTES = 256_000
private const val MAX_ROWS = 12
private const val DAY = 86_400_000L

/**
 * Parse one assistant tool call after the host has associated failures with calls.
 * Use the original timestamp in Unix milliseconds. A missing timestamp makes an
 * order view-only. State is running, done or failed. Pass the host's resolved
 * state when a stored call has a separate completion event.
 *
 * Accepts ToolCall.name/argsText, history tool_calls[].function.arguments and
 * live name/args. Never reads tool results, message text or a URL as a route.
 * Call off the UI thread while decoding history. Keep only the returned value.
 */
fun parseComparisonCard(
    role: String,
    messageId: String,
    call: JSONObject,
    shownAtMillis: Long? = null,
    state: String? = null,
    photos: ComparisonImages? = null,
): ComparisonCard? {
    if (role != "assistant" || messageId.isBlank() || messageId.length > 512) return null
    val callId = call.firstString("id", "tool_call_id", "tool_id") ?: return null
    if (callId.length > 512 || callId.any(Char::isISOControl)) return null
    if (listOf("id", "tool_call_id", "tool_id").any {
            !call.isNull(it) && (call.opt(it) as? String)?.trim() != callId
        }) return null
    val reported = call.opt("state")
    if (reported != null && reported != "running" && reported != "done") return null
    val resolved = state ?: reported ?: "done"
    if (resolved != "running" && resolved != "done") return null
    if (call.opt("is_error") == true || call.opt("failed") == true ||
        call.opt("toolFailed") == true || call.opt("stopped") == true ||
        !call.isNull("outputRisk") || !call.isNull("output_risk")
    ) return null

    val function = call.optJSONObject("function")
    val names = listOfNotNull(
        call.firstString("name"), call.firstString("tool_name"), function?.firstString("name"),
    ).distinct()
    var name = when (names.size) {
        0 -> call.optJSONObject("input")?.firstString("name") ?: return null
        1 -> names.first()
        else -> return null
    }
    if (name != "tool_call" && ComparisonRoutes.forTool(name) == null) return null
    val sources = listOf(
        call.opt("argsText"), function?.opt("arguments"), call.opt("arguments"),
        call.opt("args"), call.opt("input"), call.opt("args_text"),
    ).filter { it != null && it !== JSONObject.NULL && it != "" && !(it is JSONObject && it.length() == 0) }
    // A second argument source could describe a different checkout.
    var args = objectValue(sources.singleOrNull()) ?: return null

    // ToolNow.unwrap accepts exactly one entry. A mixed batch is never a card.
    if (name == "tool_call") {
        val calls = if (args.isNull("calls")) args else jsonValue(args.opt("calls"))
        val entry = when (calls) {
            is JSONArray -> if (calls.length() == 1) calls.optJSONObject(0) else null
            is JSONObject -> calls
            else -> null
        } ?: return null
        name = entry.firstString("name") ?: return null
        args = objectValue(entry.opt("arguments")) ?: return null
    }

    val route = ComparisonRoutes.forTool(name) ?: return null
    val content = when (route) {
        ComparisonRoutes.SHOPPING -> args.products(photos)
        ComparisonRoutes.FLIGHTS -> args.flights()
        ComparisonRoutes.HOTELS -> args.hotels(photos)
        ComparisonRoutes.ORDERS -> args.order()
        else -> null
    } ?: return null
    val timestamp = shownAtMillis?.takeIf { it in 1..(Long.MAX_VALUE - DAY) }
    val explicit = listOf(args, call).flatMap { source ->
        listOf("expires_at", "deadline_at").mapNotNull { field ->
            source.first(field)?.let { parseDeadline(it) ?: 0L }
        }
    }
    val deadline = (explicit + listOfNotNull(if (route == ComparisonRoutes.ORDERS) timestamp?.plus(DAY) else null)).minOrNull()
    return ComparisonCard(
        key = digest("${messageId.length}:$messageId$callId"),
        route = route,
        content = content.copy(directFollowUps = args.unchangedFollowUps(content.followUps)),
        running = resolved == "running" || reported == "running" || call.optBoolean("pending") ||
            call.optBoolean("running") || call.firstString("status")?.lowercase(Locale.ROOT) in
            setOf("running", "pending", "queued", "started", "streaming"),
        shownAtMillis = timestamp,
        expiresAtMillis = deadline,
    )
}

/** A convenient bridge for the already normalized iOS ToolCall shape. */
fun parseComparisonCard(
    role: String,
    messageId: String,
    callId: String,
    name: String,
    argsText: String,
    state: String,
    shownAtMillis: Long? = null,
): ComparisonCard? = parseComparisonCard(
    role, messageId,
    JSONObject().put("id", callId).put("name", name).put("argsText", argsText).put("state", state),
    shownAtMillis,
)

private fun parseDeadline(value: Any): Long? {
    val text = when (value) {
        is String -> value.trim()
        is Number -> value.toString()
        else -> return null
    }
    if (text.length !in 1..48) return null
    val numeric = text.toDoubleOrNull()
    if (numeric != null) {
        if (!numeric.isFinite() || numeric <= 0 || numeric > 9e15) return null
        return (if (numeric < 1e11) numeric * 1_000 else numeric).toLong()
    }
    return runCatching { Instant.parse(text).toEpochMilli() }.getOrNull()
}

private fun objectValue(value: Any?): JSONObject? = (jsonValue(value) as? JSONObject)?.takeIf {
    it.length() in 1..256
}

// Decoded transport objects bypass JSONTokener. Bound them before traversing or
// fingerprinting a checkout, including fields the display intentionally omits.
private fun boundedPayload(value: Any?): Boolean {
    var remaining = MAX_BYTES
    fun consume(raw: String): Boolean {
        if (raw.length > remaining) return false
        remaining -= raw.toByteArray(Charsets.UTF_8).size
        return remaining >= 0
    }
    fun visit(node: Any?, depth: Int): Boolean {
        if (depth > 16 || --remaining < 0) return false
        return when (node) {
            is JSONObject -> node.length() <= 256 && node.keys().asSequence().all {
                consume(it) && visit(node.opt(it), depth + 1)
            }
            is JSONArray -> node.length() <= remaining && (0 until node.length()).all { visit(node.opt(it), depth + 1) }
            is String -> consume(node)
            is Number, is Boolean -> consume(node.toString())
            else -> node == null || node === JSONObject.NULL
        }
    }
    return visit(value, 0)
}

private fun jsonValue(value: Any?): Any? {
    if (value !is String) return value?.takeIf(::boundedPayload)
    if (value.length !in 2..MAX_BYTES || value.toByteArray().size > MAX_BYTES) return null
    // Android's JSONTokener recurses. Reject deep, truncated and concatenated
    // payloads before parsing. Do not print parser exceptions or input fragments.
    var quoted = false
    var escape = false
    var depth = 0
    for (c in value) {
        if (escape) {
            escape = false
        } else if (quoted && c == '\\') {
            escape = true
        } else if (c == '"') {
            quoted = !quoted
        } else if (!quoted) {
            when (c) {
                '{', '[' -> if (++depth > 16) return null
                '}', ']' -> if (--depth < 0) return null
                '\u0000', '\'', '/', '#' -> return null
            }
        }
    }
    if (quoted || depth != 0 || '\u0000' in value) return null
    return try {
        val reader = JSONTokener(value)
        reader.nextValue().takeIf { reader.nextClean() == '\u0000' && boundedPayload(it) }
    } catch (_: Exception) {
        null
    }
}

private fun digest(text: String): String =
    hexDigest(MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8)))

// A verified order is bound to every original term, including a change that would
// otherwise redact to the same text. JSON object key order is insignificant.
private fun JSONObject.orderFingerprint(): String {
    val hash = MessageDigest.getInstance("SHA-256")
    fun field(type: String, text: String) {
        hash.update("$type${text.length}:".toByteArray(Charsets.UTF_8))
        hash.update(text.toByteArray(Charsets.UTF_8))
    }
    fun record(value: Any?) {
        when (value) {
            is JSONObject -> {
                field("object", value.length().toString())
                for (key in value.keys().asSequence().sorted()) {
                    field("key", key)
                    record(value.opt(key))
                }
            }
            is JSONArray -> {
                field("array", value.length().toString())
                for (index in 0 until value.length()) record(value.opt(index))
            }
            is String -> field("string", value)
            is Number -> field("number", value.toString())
            is Boolean -> field("boolean", value.toString())
            else -> field("null", "")
        }
    }
    record(this)
    return hexDigest(hash.digest())
}

private fun hexDigest(bytes: ByteArray): String {
    val hex = "0123456789abcdef"
    return buildString(64) {
        for (byte in bytes) {
            val n = byte.toInt() and 255
            append(hex[n ushr 4])
            append(hex[n and 15])
        }
    }
}

private fun cardId(prefix: String, vararg fields: String): String =
    prefix + "-" + digest(fields.joinToString("\n") { it.trim() }).take(8)

// A public reference can identify an option. A narrower check below decides whether
// its exact spelling is also eligible for a reviewed message.
private val forbiddenSuffixes = listOf(
    ".local", ".localhost", ".internal", ".lan", ".home.arpa", ".ts.net", ".onion",
)
private val dnsLabel = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
private val numericLabel = Regex("(?:0x[0-9a-f]*|[0-9]+)")

private fun publicLink(value: Any?): String? {
    val text = (value as? String)?.trim() ?: return null
    if (text.length !in 1..2048 || text.any { it.isWhitespace() || it.isISOControl() || it == '\\' }) return null
    val uri = try { URI(text) } catch (_: Exception) { return null }
    if (!uri.scheme.equals("https", true) || uri.rawUserInfo != null || uri.port !in listOf(-1, 443)) return null
    val host = uri.host?.lowercase(Locale.ROOT)?.trimEnd('.') ?: return null
    if (host.length > 253 || '.' !in host || forbiddenSuffixes.any(host::endsWith)) return null
    val labels = host.split('.')
    if (labels.any { !dnsLabel.matches(it) }) return null
    if (numericLabel.matches(labels.last())) {
        if (labels.size != 4) return null
        val octets = labels.map { label ->
            if (label.length > 1 && label.startsWith("0")) return null
            label.toIntOrNull()?.takeIf { it in 0..255 } ?: return null
        }
        val (a, b, c) = octets
        if (a == 0 || a == 10 || a == 127 || a >= 224 ||
            (a == 100 && b in 64..127) || (a == 169 && b == 254) ||
            (a == 172 && b in 16..31) || (a == 192 && b == 168) ||
            (a == 192 && b == 0 && (c == 0 || c == 2)) ||
            (a == 198 && b in 18..19) || (a == 198 && b == 51 && c == 100) ||
            (a == 203 && b == 0 && c == 113)
        ) return null
    }
    return text
}

/** To match an existing trusted in-memory image. Never resolve a card URL. */
fun comparisonPhotoKey(url: String): String? = publicLink(url)?.let(::digest)

private fun JSONObject.photos(limit: Int, sources: ComparisonImages?): List<String> {
    val keys = linkedSetOf<String>()
    fun append(image: Any?) {
        val address = publicLink(image) ?: return
        val key = digest(address)
        if (keys.add(key)) sources?.add(key, address)
    }
    append(opt("image"))
    val images = optJSONArray("images") ?: return keys.toList()
    for (index in 0 until minOf(images.length(), 64)) {
        if (keys.size >= limit) break
        append(images.opt(index))
    }
    return keys.toList()
}

private fun JSONObject.firstString(vararg keys: String): String? =
    keys.firstNotNullOfOrNull { (opt(it) as? String)?.trim()?.takeIf(String::isNotEmpty) }

private fun JSONObject.first(vararg keys: String): Any? =
    keys.firstNotNullOfOrNull { opt(it)?.takeUnless { value -> value === JSONObject.NULL } }

private val hidden = Regex("""[\p{Cf}\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]""")
private val spaces = Regex("""[\s\p{Z}]+""")
private val privateWords = Regex(
    """(?i)(?:https?[:/]|(?:data|file|content|intent|javascript|tel|mailto):|[a-z]+://|www\.|@|[<>{}\[\]]|[•*]{2,}|\b(?:bearer|authorization|password|passcode|secret|token|api[ _-]?key|private[ _-]?key|cvv|cvc|iban|routing number|account number|card number|pay[_ -]?with|ship[_ -]?to|approve[_ -]?url|visa|mastercard|amex|ending in|verification code)\b|(?:\d[ .()\-]*){10,}|\b(?=[a-z0-9_+\-/=]{32,}\b)(?=[a-z0-9_+\-/=]*\d)[a-z0-9_+\-/=]{32,})""",
)

/** Plain display text only. Omit a suspicious field as a whole before truncating. */
internal fun comparisonText(value: String, limit: Int): String {
    if (value.length > 4096 || hidden.containsMatchIn(value)) return ""
    val line = spaces.replace(value.trim(), " ")
    if (privateWords.containsMatchIn(line)) return ""
    if (line.codePointCount(0, line.length) <= limit) return line
    return line.substring(0, line.offsetByCodePoints(0, limit - 1)).trimEnd() + "…"
}

private fun words(value: Any?, numeric: Boolean): String {
    return when {
        value is String && value.length <= 4096 -> value.trim()
        numeric && value is Number && kotlin.math.abs(value.toDouble()) < 1e15 ->
            value.toDouble().let { if (it == it.toLong().toDouble()) it.toLong().toString() else it.toString() }
        else -> ""
    }
}

private fun JSONObject.text(limit: Int, vararg keys: String, numeric: Boolean = false): String =
    comparisonText(words(first(*keys), numeric), limit)

private fun JSONObject.travel(limit: Int, vararg keys: String): String = text(limit, *keys, numeric = true)

private fun JSONObject.strings(count: Int, size: Int, vararg keys: String, numeric: Boolean = false): List<String> {
    val list = when (val raw = first(*keys)) {
        is String -> sequenceOf(raw)
        is JSONArray -> (0 until minOf(raw.length(), 64)).asSequence().map { raw.opt(it) }
        else -> return emptyList()
    }
    return list.map { comparisonText(words(it, numeric), size) }
        .filter(String::isNotEmpty).take(count).toList()
}

/** A compacted, reformatted, translated or truncated label is never a message. */
private fun JSONObject.unchangedFollowUps(shown: List<String>): Set<String> {
    if (shown.isEmpty()) return emptySet()
    val key = listOf("follow_ups", "followUps").filterNot { isNull(it) }.singleOrNull() ?: return emptySet()
    val exact = when (val raw = opt(key)) {
        is String -> listOf(raw)
        is JSONArray -> (0 until minOf(raw.length(), 64)).mapNotNull { raw.opt(it) as? String }
        else -> emptyList()
    }
    return shown.filterTo(mutableSetOf()) { it in exact }
}

private fun JSONObject.objects(name: String): Sequence<JSONObject> {
    val array = optJSONArray(name) ?: return emptySequence()
    return (0 until minOf(array.length(), 128)).asSequence().mapNotNull { array.optJSONObject(it) }
}

private fun JSONObject.facts(key: String, label: String, count: Int): List<Fact> =
    objects(key).mapNotNull {
        val title = it.text(40, label)
        val value = it.text(80, "value")
        if (title.isBlank() || value.isBlank()) null else Fact(title, value)
    }.take(count).toList()

private val amountPattern = Regex("""[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?(?:[eE][+-]?\d{1,2})?""")
private val upperAmount = BigDecimal("1000000000000")
private val upperFare = BigDecimal("10000000")
private val codePattern = Regex("[A-Z]{3}")

private fun amount(value: Any?): BigDecimal? {
    val raw = when (value) {
        is Number -> value.toString()
        is String -> value.trim()
        else -> return null
    }
    if (raw.length !in 1..48 || !amountPattern.matches(raw)) return null
    return raw.replace(",", "").toBigDecimalOrNull()?.takeIf { it.abs() < upperAmount && it.scale() in -12..12 }
}

private fun JSONObject.number(vararg keys: String): Double? = amount(first(*keys))?.toDouble()
private fun JSONObject.nonNegative(key: String): BigDecimal? = amount(opt(key))?.takeIf { it.signum() >= 0 }
private fun JSONObject.fare(vararg keys: String): BigDecimal? =
    amount(first(*keys))?.takeIf { it.signum() > 0 && it < upperFare }

private fun JSONObject.whole(key: String, range: IntRange): Int? {
    val value = amount(opt(key))?.setScale(0, RoundingMode.HALF_UP) ?: return null
    if (value < range.first.toBigDecimal() || value > range.last.toBigDecimal()) return null
    return value.toInt()
}

private fun JSONObject.currency(): String =
    firstString("currency")?.uppercase(Locale.ROOT)?.takeIf { codePattern.matches(it) } ?: "USD"

private fun JSONObject.quote(price: BigDecimal?, total: BigDecimal? = null): Quote =
    Quote(currency(), price, nonNegative("was")?.takeIf { price != null && it > price }, total)

private fun JSONObject.stock(): Stock = when (firstString("stock")?.lowercase(Locale.ROOT)) {
    null, "in" -> Stock.IN
    "out", "out of stock", "sold out", "unavailable" -> Stock.OUT
    "preorder" -> Stock.PREORDER
    "backorder" -> Stock.BACKORDER
    else -> Stock.UNKNOWN
}

// Identical repeats may be collapsed. Two different quotes for a single
// protocol ID would make a later decision or switch ambiguous.
private fun Sequence<Choice>.unambiguousChoices(): List<Choice> =
    groupBy { it.id }.values.mapNotNull { rows ->
        rows.first().takeIf { first -> rows.all { it == first } }
    }.take(MAX_ROWS)

// Do not silently drop or truncate a selected option on the way to checkout.
private fun JSONObject.completeOptions(options: List<Fact>): Boolean {
    if (isNull("options")) return true
    val raw = optJSONArray("options") ?: return false
    return raw.length() == options.size && options.indices.all { index ->
        val option = raw.optJSONObject(index) ?: return@all false
        val fact = options[index]
        option.firstString("name") == fact.label && option.firstString("value") == fact.text &&
            messageField(fact.label) && messageField(fact.text)
    }
}

private fun JSONObject.validCurrency(): Boolean = isNull("currency") ||
    firstString("currency")?.uppercase(Locale.ROOT)?.let { code ->
        code == currency() && runCatching { java.util.Currency.getInstance(code).defaultFractionDigits >= 0 }.getOrDefault(false)
    } == true

private fun JSONObject.exactTravel(value: String, vararg keys: String): Boolean {
    val raw = first(*keys) ?: return value.isEmpty()
    return words(raw, true) == value && messageField(value)
}

private fun JSONObject.products(index: ComparisonImages?): ComparisonContent? {
    val items = objects("products").mapNotNull { product ->
        val title = product.firstString("title") ?: return@mapNotNull null
        val store = product.firstString("store") ?: return@mapNotNull null
        val url = publicLink(product.opt("url")) ?: return@mapNotNull null
        val label = comparisonText(title, 160)
        val seller = comparisonText(store, 60)
        if (label.isEmpty() || seller.isEmpty()) return@mapNotNull null
        val quote = product.quote(product.nonNegative("price"))
        val options = product.facts("options", "name", 4)
        val direct = label == title && seller == store && messageField(title) && messageField(store) &&
            product.completeOptions(options) && product.validCurrency() &&
            (product.isNull("stock") || product.firstString("stock") != null) &&
            (product.isNull("price") || quote.amount != null)
        val offers = product.objects("offers").mapNotNull offer@{ other ->
            val name = other.text(60, "store")
            if (name.isEmpty() || publicLink(other.opt("url")) == null) return@offer null
            val price = other.nonNegative("price")
            Offer(
                name, other.quote(price).copy(currency = quote.currency), other.stock(),
                other.text(80, "delivery"),
            )
        }.take(5).toList()
        Choice(
            cardId("p", title, store, url), label, quote,
            Kind.Product(
                seller, product.text(60, "brand"), product.stock(), product.text(80, "delivery"),
                options, product.facts("specs", "label", 8), offers,
            ),
            badge = product.text(24, "badge"),
            rating = product.number("rating")?.coerceIn(0.0, 5.0),
            reviews = product.number("reviews")?.takeIf { it >= 0 }?.toLong(),
            photos = product.photos(9, index),
            why = product.strings(3, 120, "why"),
            caution = product.strings(2, 120, "caution"),
            listing = if (direct) ListingReference.read(url) else null,
        )
    }.unambiguousChoices()
    if (items.isEmpty()) return null
    return ComparisonContent(
        items = items, note = text(200, "note"),
        followUps = strings(3, 60, "follow_ups", "followUps"),
    )
}

private fun JSONObject.airport(vararg keys: String): String =
    words(first(*keys), true).uppercase(Locale.ROOT)

private fun JSONObject.segment(): Segment? {
    val origin = comparisonText(airport("origin", "from"), 8)
    val destination = comparisonText(airport("destination", "to"), 8)
    if (origin.isBlank() || destination.isBlank()) return null
    return Segment(
        origin, destination,
        joined(travel(60, "airline"), travel(24, "flight_number", "flightNumber")),
        travel(40, "depart_time", "departTime", "depart"),
        travel(40, "arrive_time", "arriveTime", "arrive"),
        travel(30, "duration"), travel(60, "layover"),
    )
}

private fun JSONObject.flights(): ComparisonContent? {
    val trip = travel(120, "trip")
    val completeTrip = exactTravel(trip, "trip")
    val items = objects("flights").mapNotNull { row ->
        val airline = words(row.opt("airline"), true)
        val origin = row.airport("origin", "from")
        val destination = row.airport("destination", "to")
        val carrier = comparisonText(airline, 60)
        val from = comparisonText(origin, 8)
        val to = comparisonText(destination, 8)
        if (carrier.isEmpty() || from.isEmpty() || to.isEmpty()) return@mapNotNull null
        val fare = row.fare("price") ?: return@mapNotNull null
        val url = publicLink(row.opt("url")) ?: return@mapNotNull null
        val departure = row.travel(40, "depart_time", "departTime", "depart")
        val arrival = row.travel(40, "arrive_time", "arriveTime", "arrive")
        val direct = completeTrip && carrier == airline && from == origin && to == destination &&
            listOf(carrier, from, to).all(::messageField) && row.validCurrency() &&
            row.exactTravel(departure, "depart_time", "departTime", "depart") &&
            row.exactTravel(arrival, "arrive_time", "arriveTime", "arrive")
        val segments = row.objects("segments").mapNotNull { it.segment() }.take(10).toList()
        val stops = row.whole("stops", 0..9) ?: (segments.size - 1).takeIf { it > 0 }
        val terms = listOf(
            Fact("Carry-on", row.travel(80, "carry_on", "carryOn")),
            Fact("Checked bag", row.travel(80, "checked_bag", "checkedBag")),
            Fact("Changes", row.travel(120, "change_rule", "changeRule")),
            Fact("Refunds", row.travel(120, "refund_rule", "refundRule")),
        ).filter { it.text.isNotEmpty() }
        Choice(
            cardId("f", airline, origin, destination, departure, url),
            "$from → $to", row.quote(fare),
            Kind.Flight(
                carrier, row.travel(24, "flight_number", "flightNumber"), from, to,
                departure, arrival,
                row.travel(30, "duration"), stops, row.travel(60, "stop_summary", "stopSummary"),
                row.travel(40, "cabin"), row.travel(40, "fare_tier", "fareTier"), terms, segments.take(6),
            ),
            badge = row.travel(28, "badge"),
            why = row.strings(3, 120, "why", numeric = true),
            caution = row.strings(2, 120, "caution", numeric = true),
            listing = if (direct) ListingReference.read(url) else null,
        )
    }.unambiguousChoices()
    if (items.isEmpty()) return null
    return ComparisonContent(
        items, note = travel(200, "note"),
        trip = trip,
        relaxed = strings(4, 60, "relaxed_filters", "relaxedFilters", numeric = true),
        followUps = strings(3, 60, "follow_ups", "followUps", numeric = true),
    )
}

private fun JSONObject.hotels(index: ComparisonImages?): ComparisonContent? {
    val checkIn = travel(40, "check_in", "checkIn")
    val checkOut = travel(40, "check_out", "checkOut")
    val guests = travel(40, "guests")
    val completeTrip = exactTravel(checkIn, "check_in", "checkIn") && exactTravel(checkOut, "check_out", "checkOut") &&
        exactTravel(guests, "guests")
    val items = objects("hotels").mapNotNull { row ->
        val name = words(row.first("name", "title"), true)
        val title = comparisonText(name, 140)
        if (title.isEmpty()) return@mapNotNull null
        val url = publicLink(row.opt("url")) ?: return@mapNotNull null
        val address = words(row.opt("address"), true)
        val latitude = row.number("latitude", "lat")?.takeIf { it in -90.0..90.0 }
        val longitude = row.number("longitude", "lng", "lon")?.takeIf { it in -180.0..180.0 }
        val position = if (latitude != null && longitude != null && (latitude != 0.0 || longitude != 0.0)) {
            Point(latitude, longitude)
        } else null
        val nightly = row.fare("price_per_night", "pricePerNight", "price")
        val total = row.fare("total_price", "totalPrice", "total")
        val direct = completeTrip && title == name && messageField(name) && row.validCurrency() &&
            (row.first("price_per_night", "pricePerNight", "price") == null || nightly != null) &&
            (row.first("total_price", "totalPrice", "total") == null || total != null)
        Choice(
            cardId("h", name, address, url), title, row.quote(nightly, total),
            Kind.Hotel(
                row.travel(80, "neighborhood", "area"), comparisonText(address, 200), position,
                row.whole("stars", 1..5), row.travel(60, "distance"), row.travel(100, "cancellation"),
                row.travel(60, "breakfast"), row.strings(10, 40, "amenities", numeric = true),
            ),
            badge = row.travel(28, "badge"),
            rating = row.number("rating")?.takeIf { it > 0.0 && it <= 10.0 }?.let { if (it > 5) it / 2 else it },
            reviews = row.number("reviews")?.takeIf { it >= 0 && it < 1e9 }?.toLong(),
            photos = row.photos(12, index),
            why = row.strings(3, 120, "why", numeric = true),
            caution = row.strings(2, 120, "caution", numeric = true),
            listing = if (direct) ListingReference.read(url) else null,
        )
    }.unambiguousChoices()
    if (items.isEmpty()) return null
    return ComparisonContent(
        items, note = travel(200, "note"), location = travel(80, "location"),
        checkIn = checkIn, checkOut = checkOut, guests = guests,
        followUps = strings(3, 60, "follow_ups", "followUps", numeric = true),
    )
}

private fun JSONObject.order(): ComparisonContent? {
    // Keep shipping, wallet and order notes out of this model. An unrecognized
    // approval link must never turn a provider handoff into direct authorization.
    val store = firstString("store") ?: return null
    val seller = comparisonText(store, 60).takeIf { it.isNotEmpty() } ?: return null
    val total = amount(opt("total"))?.takeIf { it.signum() > 0 && it.stripTrailingZeros().scale() <= 2 }
        ?.setScale(2) ?: return null
    val currency = currency()
    if (!isNull("currency") && firstString("currency")?.uppercase(Locale.ROOT) != currency) return null
    val items = optJSONArray("items") ?: return null
    if (items.length() !in 1..20) return null
    val identity = mutableListOf(store, total.toPlainString(), currency)
    val digits = runCatching { java.util.Currency.getInstance(currency).defaultFractionDigits }.getOrNull()
    fun exactMoney(value: BigDecimal?) = value != null && digits != null && digits in 0..4 &&
        value.stripTrailingZeros().scale() <= digits
    fun sameUnit(row: JSONObject) = row.isNull("currency") ||
        row.firstString("currency")?.uppercase(Locale.ROOT) == currency
    var complete = seller == store && messageField(store) && exactMoney(total)
    val lines = (0 until items.length()).map { index ->
        val item = items.optJSONObject(index) ?: return null
        val title = item.firstString("title") ?: return null
        val label = comparisonText(title, 160).takeIf { it.isNotEmpty() } ?: return null
        val quantity = if (item.isNull("qty")) 1 else amount(item.opt("qty"))?.takeIf {
            it.stripTrailingZeros().scale() <= 0 && it >= BigDecimal.ONE && it <= 999.toBigDecimal()
        }?.toInt() ?: return null
        val lineAmount = if (item.isNull("price")) null else {
            item.nonNegative("price") ?: return null
        }
        identity += "$quantity x $title"
        val productId = if (item.isNull("url")) null else {
            publicLink(item.opt("url"))?.let { cardId("p", title, store, it) }.orEmpty()
        }
        val options = item.facts("options", "name", 4)
        val detail = item.text(120, "detail")
        complete = complete && label == title && messageField(label) && item.completeOptions(options) &&
            sameUnit(item) && exactMoney(lineAmount) &&
            (item.isNull("detail") || (item.opt("detail") as? String)?.trim() == detail)
        OrderLine(label, detail, quantity, lineAmount, options, productId)
    }
    val extras = optJSONArray("charges")
    if ((!isNull("charges") && extras == null) || (extras?.length() ?: 0) > 6) return null
    val charges = (0 until (extras?.length() ?: 0)).map { index ->
        val charge = extras?.optJSONObject(index) ?: return null
        val label = charge.text(40, "label").takeIf { it.isNotBlank() } ?: return null
        val value = amount(charge.opt("amount")) ?: return null
        complete = complete && label == charge.firstString("label") && sameUnit(charge) && exactMoney(value)
        Charge(label, value)
    }
    // An item's price is the line amount. It must not be multiplied by quantity again.
    val known = lines.mapNotNull { it.amount }.fold(BigDecimal.ZERO, BigDecimal::add) +
        charges.map { it.amount }.fold(BigDecimal.ZERO, BigDecimal::add)
    val inconsistent = lines.all { it.amount != null } && known.compareTo(total) != 0
    val closed = listOf("expired", "cancelled", "canceled", "paid", "completed", "replaced", "failed", "superseded")
        .any { !isNull(it) && opt(it) != false } || listOf("status", "state").any {
            !isNull(it) && firstString(it)?.lowercase(Locale.ROOT) !in setOf("pending", "waiting", "open")
        }
    val approval = ApprovalPage.read(this)
    val verified = complete && !isNull("currency") && validCurrency() && !inconsistent && !closed &&
        lines.all { it.amount != null && !it.title.endsWith('…') } && !seller.endsWith('…') &&
        (approval != null || !has("approve_url") && !has("approveUrl"))
    val summary = OrderSummary(lines, charges, text(60, "arrives"), closed, inconsistent, approval, verified,
        if (verified) orderFingerprint() else null)
    return ComparisonContent(
        listOf(Choice(cardId("o", *identity.toTypedArray()), seller, Quote(currency, total), Kind.Order(summary))),
    )
}
