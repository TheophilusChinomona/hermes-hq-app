package com.hqbot.android.library

import com.hqbot.android.livetiles.LiveTileAccess
import com.hqbot.android.livetiles.LiveTilePage

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.util.Locale
import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject

internal data class TileEntry(val label: String, val value: String, val tone: String = "", val messageId: String = "")
internal data class TileCard(
    val kind: String, val title: String, val caption: String = "", val value: String = "", val change: String = "",
    val tone: String = "", val points: List<Double> = emptyList(), val labels: List<String> = emptyList(),
    val style: String = "", val maximum: Double = 1.0, val items: List<TileEntry> = emptyList(), val text: String = "",
    val mailbox: String = ""
) {
    val progress get() = ((value.toDoubleOrNull() ?: 0.0) / maximum).coerceIn(0.0, 1.0).toFloat()
    val summary get() = when (kind) {
        "text" -> text
        "progress" -> value + " of " + decimal(maximum)
        "chart" -> points.mapIndexed { i, point -> joinDetails(labels.getOrNull(i), decimal(point)) }.joinToString(", ")
        "list", "status", "metrics" -> if (mailbox.isNotEmpty() && items.isEmpty()) "No emails" else items.joinToString(", ") { it.label + " " + it.value }
        else -> joinDetails(value, change)
    }
}

internal data class TileDocument(
    val cards: List<TileCard>, val source: String = "", val asOf: String = "", val seconds: Int = 30
)

internal fun decimal(n: Double): String = if (n == 0.0) "0" else if (n.toLong().toDouble() == n) n.toLong().toString()
    else java.math.BigDecimal.valueOf(n).stripTrailingZeros().toPlainString()

private const val INVALID_TILE = "Invalid tile data. Check the values and format, then refresh."
private fun invalidTile(): Nothing = throw IllegalArgumentException(INVALID_TILE)

/** org.json accepts executable-looking non-JSON syntax on Android. Bound nesting and check JSON grammar first. */
private class JsonSyntax(private val input: String) {
    private var pos = 0
    private fun peek(): Char = input.getOrNull(pos) ?: '\u0000'
    private fun skip() { while (peek() in " \r\n\t") pos++ }
    private fun take(char: Char): Boolean {
        if (peek() != char) return false
        pos++
        return true
    }
    private fun requireChar(char: Char) { if (!take(char)) invalidTile() }
    private fun quoted() {
        requireChar('"')
        while (!take('"')) {
            if (peek() < ' ') invalidTile()
            if (take('\\')) {
                if (take('u')) repeat(4) {
                    if (peek() !in "0123456789abcdefABCDEF") invalidTile()
                    pos++
                } else {
                    if (peek() !in "\"\\/bfnrt") invalidTile()
                    pos++
                }
            } else pos++
        }
    }
    private fun digits() {
        val start = pos
        while (peek() in '0'..'9') pos++
        if (pos == start) invalidTile()
    }
    private fun number() {
        take('-')
        if (!take('0')) digits()
        if (take('.')) digits()
        if (take('e') || take('E')) {
            if (!take('-')) take('+')
            digits()
        }
    }
    private fun value(depth: Int) {
        if (depth > 32) invalidTile()
        skip()
        when (peek()) {
            '{', '[' -> {
                val obj = peek() == '{'
                val end = if (obj) '}' else ']'
                pos++
                skip()
                if (take(end)) return
                do {
                    if (obj) { skip(); quoted(); skip(); requireChar(':') }
                    value(depth + 1)
                    skip()
                } while (take(','))
                requireChar(end)
            }
            '"' -> quoted()
            't', 'f', 'n' -> {
                val literal = when (peek()) { 't' -> "true"; 'f' -> "false"; else -> "null" }
                if (!input.startsWith(literal, pos)) invalidTile()
                pos += literal.length
            }
            else -> number()
        }
    }
    fun check() {
        value(0)
        skip()
        if (pos != input.length) invalidTile()
    }
}

internal fun strictObject(raw: String, limit: Int = 64_000): JSONObject {
    if (raw.isBlank() || raw.length > limit) invalidTile()
    JsonSyntax(raw).check()
    return try { JSONObject(raw) } catch (_: Exception) { invalidTile() }
}

internal object Dashboards {
    private val scriptStart = Regex("""(?i)<script\b([^>]{0,2048})>""")
    private val scriptEnd = Regex("""(?i)</script\s*>""")
    private val jsonType = Regex("""(?i)(?:^|\s)type\s*=\s*(?:"application/json"|'application/json'|application/json)(?=\s|$)""")
    private val tileId = Regex("""(?i)(?:^|\s)id\s*=\s*(?:"hq-tile"|'hq-tile'|hq-tile)(?=\s|$)""")
    private val rich = Regex("""(?i)<(?!/?(?:script|title|meta|p|h[123])\b)[a-z]|\s(?:style|role|data-hq-field|data-hermes-send)\s*=""")
    private val fields = Regex("""(?i)<span\b[^>]{0,256}\bdata-hq-field\s*=\s*["']([^"']{1,120})["'][^>]{0,256}>\s*</span>""")
    private val interval = Regex("""(?i)<meta\s+name\s*=\s*["']hq-tile-refresh["']\s+content\s*=\s*["']([0-9]{1,5})["']""")

    private fun words(value: Any?, limit: Int = 120): String {
        if (value !is String || value.isBlank() || value.length > limit) invalidTile()
        return masked(value.trim())
    }
    private fun JSONObject.optional(key: String, limit: Int) = if (has(key)) words(opt(key), limit) else ""
    private fun number(value: Any?): Double {
        val n = (value as? Number)?.toDouble() ?: invalidTile()
        if (!n.isFinite() || abs(n) > 1e15) invalidTile()
        return n
    }
    private fun scalar(value: Any?) = if (value is Number) decimal(number(value)) else words(value)
    private fun tone(obj: JSONObject): String {
        if (!obj.has("tone")) return ""
        return obj.text("tone").takeIf { it in setOf("good", "bad", "neutral") } ?: invalidTile()
    }
    private fun values(raw: Any?, max: Int, min: Int = 1): List<Any> {
        val array = raw as? JSONArray ?: invalidTile()
        if (array.length() !in min..max) invalidTile()
        return List(array.length()) { array.get(it) }
    }
    private fun card(value: Any?): TileCard {
        val row = value as? JSONObject ?: invalidTile()
        val kind = row.text("kind")
        val base = TileCard(kind, words(row.opt("title"), 80), row.optional("caption", 240))
        if (row.has("selection")) {
            if (kind != "list" || row.opt("selection") != "email") invalidTile()
            val mailbox = mailReference(row.opt("mailbox")) ?: invalidTile()
            val entries = values(row.opt("items"), 24, 0).map {
                val item = it as? JSONObject ?: invalidTile()
                val id = mailReference(item.opt("id")) ?: invalidTile()
                val subject = item.opt("value")
                val display = if (item.isNull("value") || subject is String && subject.isBlank()) "(No subject)"
                    else words(subject, 300)
                TileEntry(words(item.opt("label")), display, messageId = id)
            }
            if (entries.distinctBy { it.messageId }.size != entries.size) invalidTile()
            return base.copy(mailbox = mailbox, items = entries)
        }
        fun points() = values(row.opt("points"), 120, 2).map(::number)
        return when (kind) {
            "metric", "trend" -> base.copy(value = scalar(row.opt("value")), tone = tone(row),
                change = if (row.has("change")) scalar(row.opt("change")) else "",
                points = if (kind == "trend" || row.has("points")) points() else emptyList())
            "progress" -> {
                val n = number(row.opt("value"))
                val max = number(row.opt("max"))
                if (n < 0 || max <= 0 || row.has("shape") && row.text("shape") !in listOf("bar", "ring")) invalidTile()
                base.copy(value = decimal(n), maximum = max, style = row.text("shape").ifEmpty { "bar" })
            }
            "chart" -> {
                val series = points()
                if (row.has("style") && row.text("style") !in listOf("line", "bar")) invalidTile()
                val labels = if (row.has("labels")) values(row.opt("labels"), series.size, series.size).map { words(it, 40) }
                    else emptyList()
                base.copy(points = series, labels = labels, style = row.text("style").ifEmpty { "bar" })
            }
            "list", "metrics", "status" -> base.copy(items = values(row.opt("items"), if (kind == "metrics") 6 else 24).map {
                val item = it as? JSONObject ?: invalidTile()
                TileEntry(words(item.opt("label")), scalar(item.opt("value")), tone(item))
            })
            "text" -> base.copy(text = words(row.opt("text"), 3000))
            else -> invalidTile()
        }
    }

    fun parse(raw: String): TileDocument {
        val row = strictObject(raw)
        if (row.has("live")) error("Choose Live data in Add Tile. A file can’t request live data.")
        val source = row.optional("source", 160)
        val stamp = row.optional("asOf", 48)
        if (stamp.isNotEmpty() && runCatching { OffsetDateTime.parse(stamp) }.isFailure &&
            runCatching { LocalDateTime.parse(stamp) }.isFailure && runCatching { LocalDate.parse(stamp) }.isFailure) invalidTile()
        val seconds = if (row.has("seconds")) number(row.opt("seconds")) else 30.0
        if (seconds != 0.0 && (seconds !in 30.0..86400.0 || seconds != seconds.toInt().toDouble())) invalidTile()
        val cards = if (row.has("cards")) values(row.opt("cards"), 12).map(::card) else listOf(card(row))
        return TileDocument(cards, source, stamp, seconds.toInt())
    }

    private data class DataBlock(val marked: Boolean, val body: String)

    private fun blocks(html: String): Sequence<DataBlock> = sequence {
        var from = 0
        while (from < html.length) {
            val tag = scriptStart.find(html, from) ?: break
            val start = tag.range.last + 1
            val stop = scriptEnd.find(html, start) ?: break
            val attributes = tag.groupValues[1]
            if (jsonType.containsMatchIn(attributes)) {
                yield(DataBlock(tileId.containsMatchIn(attributes), html.substring(start, stop.range.first)))
            }
            from = stop.range.last + 1
        }
    }

    /** Read JSON data blocks as values. HTML and script contents never run in a JS engine. */
    fun fromHtml(html: String, title: String): TileDocument? {
        require(html.length <= DOCUMENT_LIMIT) { "This page is too large to preview." }
        val block = blocks(html).firstOrNull { it.marked }
        if (block != null) return parse(block.body)
        if (rich.containsMatchIn(html)) return null
        val legacy = blocks(html).singleOrNull()?.body ?: return null
        val data = runCatching { strictObject(legacy) }.getOrNull() ?: return null
        if (data.length() !in 1..6) return null
        val items = data.keys().asSequence().toList().map { key ->
            val n = data.opt(key) as? Number ?: return null
            if (key.isBlank() || key.length > 80 || !n.toDouble().isFinite()) return null
            TileEntry(safeLabel(key), decimal(n.toDouble()))
        }
        val card = if (items.size == 1) TileCard("metric", items.first().label, value = items.first().value)
            else TileCard("metrics", title, items = items)
        return TileDocument(listOf(card))
    }

    fun staticPage(html: String): String {
        val block = blocks(html).singleOrNull()?.body ?: return html
        val data = runCatching { strictObject(block) }.getOrNull() ?: return html
        var budget = DOCUMENT_LIMIT
        return fields.replace(html) { match ->
            val replacement = escapeHtml(data.word(match.groupValues[1]).take(1024))
            budget -= replacement.length
            if (budget < 0) "" else "<span>" + replacement + "</span>"
        }
    }

    fun seconds(html: String): Int = interval.find(html)?.groupValues?.get(1)?.toIntOrNull()
        ?.takeIf { it == 0 || it in 30..86_400 } ?: 30

    fun usage(data: JSONObject): TileDocument {
        val totals = data.optJSONObject("totals")
        check(totals != null || data.optJSONArray("daily") != null) { "Usage data is unavailable." }
        val days = data.items("daily").takeLast(8)
        fun count(row: JSONObject?, key: String): Long? =
            (row?.opt(key) as? Number)?.toLong()?.takeIf { it in 0..1_000_000_000_000_000L }
        val input = count(totals, "total_input") ?: days.sumOf { count(it, "input_tokens") ?: 0 }
        val output = count(totals, "total_output") ?: days.sumOf { count(it, "output_tokens") ?: 0 }
        val sessions = count(totals, "total_sessions")
        val series = days.map { row ->
            (count(row, "total_tokens") ?: ((count(row, "input_tokens") ?: 0) + (count(row, "output_tokens") ?: 0))).toDouble()
        }.takeIf { it.size >= 2 }.orEmpty()
        val cards = listOf(
            TileCard("metric", "Tokens · 7 days", value = numberLabel(count(totals, "total_tokens") ?: (input + output)),
                caption = sessions?.let { numberLabel(it) + if (it == 1L) " chat" else " chats" }.orEmpty(),
                points = series, labels = days.map { it.text("date").takeLast(5) }.takeIf { labels -> labels.all { it.isNotEmpty() } }.orEmpty()),
            TileCard("metrics", "Token breakdown", items = listOf(TileEntry("Input", numberLabel(input)), TileEntry("Output", numberLabel(output))))
        )
        return TileDocument(cards, "Hermes usage")
    }

    fun jobs(data: JSONObject, owner: String, now: Long = System.currentTimeMillis()): TileDocument {
        val key = if (data.has("jobs")) "jobs" else "items"
        require(data.optJSONArray(key) != null) { "Scheduled jobs are unavailable." }
        val jobs = data.items(key).filter { it.jobOwnerMatches(owner) }
        val statuses = jobs.map { jobStatus(it, now) }
        val paused = statuses.count { it.startsWith("Paused") }
        val issues = statuses.count { it.startsWith("Failed") || it.startsWith("Late") }
        val first = TileCard("status", "Scheduled jobs", items = listOf(
            TileEntry("Total", jobs.size.toString()), TileEntry("Paused", paused.toString()),
            TileEntry("Need attention", issues.toString(), if (issues == 0) "good" else "bad")
        ))
        return TileDocument(listOf(first) + jobs.take(24).mapIndexed { i, job ->
            val name = job.text("name").ifBlank { job.word("id") }.ifBlank { "Scheduled job" }
            TileCard("text", safeLabel(name).take(120), text = statuses[i])
        }, "Hermes Jobs")
    }

    fun jobStatus(job: JSONObject, now: Long): String {
        val state = job.text("state").lowercase(Locale.ROOT)
        if (state == "completed") return "Completed"
        if (job.opt("enabled") == false || state == "paused") return "Paused"
        val schedule = job.optJSONObject("schedule")
        val frequency = job.text("schedule_display").ifBlank { schedule?.text("display").orEmpty() }
            .ifBlank { schedule?.text("expr").orEmpty() }.let(::safeLabel).take(100)
        val minutes = schedule?.optLong("minutes", -1)?.takeIf { it in 1..525600 }
        val grace = maxOf(900_000L, (minutes ?: 60) * 30_000L)
        val next = millis(job.opt("next_run_at"))
        val last = millis(job.opt("last_run_at"))
        val status = when {
            job.optBoolean("running") || state in setOf("running", "queued", "claimed") ||
                job.optJSONObject("latest_execution")?.text("status") in setOf("running", "claimed") -> "Running"
            job.text("last_status").lowercase() in listOf("failed", "error") ||
                job.optJSONObject("latest_execution")?.text("status") == "failed" -> "Failed"
            next > 0 && now - next > grace || last > 0 && minutes != null && now - last > minutes * 120_000 + grace -> "Late"
            last == 0L -> "Not updated yet"
            else -> "Updated"
        }
        return joinDetails(status, dateLabel(last), frequency)
    }
}

internal val tileFormats = linkedMapOf(
    "auto" to "Automatic", "metric" to "Metric", "trend" to "Trend", "progress" to "Progress",
    "metrics" to "Multiple metrics", "chart" to "Chart", "list" to "List", "email" to "Email triage", "status" to "Status",
    "report" to "Full report", "html" to "Custom HTML"
)

internal fun tileRequest(prompt: String, format: String, size: TileSize): String {
    require(prompt.isNotBlank() && format in tileFormats)
    val samples = linkedMapOf(
        "metric" to """"value":"42","change":"↑ 6%","tone":"good"""",
        "trend" to """"value":"42","points":[28,36,42],"change":"+6","tone":"good"""",
        "progress" to """"value":7,"max":10,"shape":"ring"""",
        "metrics" to """"items":[{"label":"Open","value":4},{"label":"Done","value":7}]""",
        "chart" to """"points":[2,5,3],"labels":["Mon","Tue","Wed"],"style":"bar"""",
        "list" to """"items":[{"label":"Review","value":"Today"}]""",
        "status" to """"items":[{"label":"Build","value":"Passing","tone":"good"}]""",
        "text" to """"text":"Brief summary""""
    )
    return buildString {
        append("Create a dashboard tile for ").append(prompt.trim()).append(". ")
        if (format == "html") append("Use self-contained responsive HTML with no scripts or external resources.")
        else {
            append("Use HQ native tiles. If available use tiles_create or tiles_update for an existing managed tile. ")
            append("""Otherwise write an HTML file containing <script type="application/json" id="hq-tile">{"seconds":30,"source":"Source name","cards":[...]}</script> and static HTML fallback. No executable scripts or remote resources. """)
            append(when (format) {
                "auto" -> "Choose the best card type. For a dashboard return separate files for up to 12 tiles."
                "report" -> "Compose one report with up to 12 cards including narrative."
                "email" -> "Use one selectable email list."
                else -> "Use one $format card."
            })
            append(" Card examples (use actual data, never invent values) ")
            samples.forEach { (kind, value) ->
                if (format in listOf("auto", "report") || format == kind) append("""{"kind":"$kind","title":"Title",$value} """)
            }
            if (format in listOf("auto", "report", "email")) {
                append("""{"kind":"list","selection":"email","title":"Inbox","mailbox":"me@example.com","items":[{"id":"msg-42","label":"Studio","value":"Design review"}]} """)
                append("Only for requested email lists, use kind \"list\", selection \"email\", mailbox (account address or ID), and 0–24 items with id (unique provider message ID, never a thread ID), label (sender, up to 120 characters) and value (subject, up to 300 characters). Use real IDs only. Creating or refreshing a tile must never modify mail. ")
            }
            append("Charts and trends require 2–120 numbers. Use at most 6 metrics or 24 list rows. ")
            append("Each card may have a caption. Use asOf for an ISO timestamp on the document.")
        }
        append("\nDesign for ").append(size.title).append(" (").append(size.shape).append("). ")
        append("Return each file as a MEDIA attachment for my review. Do not pin anything or schedule updates.")
    }
}

internal data class TileReading(
    val document: TileDocument? = null, val page: String? = null, val image: ByteArray? = null,
    val seconds: Int = document?.seconds ?: 0, val checked: Long = System.currentTimeMillis(),
    val actions: LiveTilePage? = null
)

/** Only synthetic hq-live IDs selected via the live picker may start a gateway query. */
internal suspend fun LibraryClient.readTile(
    pin: TilePin, access: LiveTileAccess = LiveTileAccess.Unavailable
): TileReading = when (pin.live) {
    "usage" -> TileReading(Dashboards.usage(read("/api/analytics/usage?days=7", pin.profile)))
    "jobs" -> TileReading(Dashboards.jobs(read("/api/cron/jobs", pin.profile), pin.profile))
    else -> {
        val file = pin.file ?: error("Choose an available file from this Bot.")
        when {
            pin.isDocument -> {
                val original = bytes(file, DOCUMENT_LIMIT)
                val raw = original.readUtf8()
                val doc = if (pin.isHtml) Dashboards.fromHtml(raw, pin.name) else Dashboards.parse(raw)
                if (doc != null) TileReading(doc)
                else {
                    val actions = LiveTilePage.from(access, original)
                    TileReading(page = OfflinePage.readable(masked(raw)), seconds = Dashboards.seconds(raw), actions = actions)
                }
            }
            pin.kind == "image" && pin.value.extension() in rasterTypes -> TileReading(image = bytes(file, 8 * 1024 * 1024))
            else -> error("Open this file to view it.")
        }
    }
}

internal fun commentDraft(pin: TilePin, cards: List<TileCard>, comments: Map<Int, String>): String {
    val notes = cards.mapIndexedNotNull { index, card ->
        val words = comments[index]?.trim().orEmpty()
        if (words.isBlank()) null else "On ${card.title} — $words"
    }
    return "About my tile ${pin.name} at ${pin.value}\n" + notes.joinToString("\n")
}
