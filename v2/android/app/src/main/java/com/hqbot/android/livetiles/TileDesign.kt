package com.hqbot.android.livetiles

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import kotlin.math.abs

private val tag = Regex("""(?i)<script\b""")
private val dataType = Regex("""(?i)type\s*=\s*["']?application/json["']?""")
private val endTag = Regex("""(?i)</script\s*>""")
private val blanks = Regex("""[\t-\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+""")

/** Keep all markup except JSON data blocks. Bound scanning even on an unterminated script. */
internal fun markupDesign(html: String): String {
    val stripped = buildString {
        var start = 0
        var cursor = 0
        while (cursor < html.length) {
            val open = tag.find(html, cursor) ?: break
            val end = html.indexOf('>', open.range.last + 1)
            if (end < 0) break
            cursor = end + 1
            if (!dataType.containsMatchIn(html.substring(open.range.last + 1, end))) continue
            val close = endTag.find(html, cursor) ?: break
            append(html, start, open.range.first)
            append("""<script type="application/json"></script>""")
            cursor = close.range.last + 1
            start = cursor
        }
        append(html, start, html.length)
    }
    return digest(blanks.replace(stripped, " ").trim(' ')).take(20)
}

internal data class TileDesign(val markup: String, val native: String?) {
    val preferred get() = native ?: markup
    fun matches(saved: String?) = saved != null && (saved == markup || saved == native)
}

private const val OPEN = """<script type="application/json" id="hq-tile">"""
private const val HEAD = """<!doctype html><meta charset="utf-8"><title>"""
private fun escape(value: String) = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

private fun Any?.words(limit: Int = 120): String {
    val text = this as? String ?: throw TileProblem(INVALID)
    verify(text.isNotBlank() && text.length <= limit)
    return text.trim()
}

private fun Any?.number() = numeric().also { verify(abs(it) <= 1e15) }
private fun Any?.scalar() = if (this is String) words() else jsNumber(number())
private fun Any?.array(max: Int, min: Int = 1): List<*> =
    (this as? List<*>)?.takeIf { it.size in min..max } ?: throw TileProblem(INVALID)

private fun JsonFields.toneInto(out: MutableMap<String, Any?>) {
    if ("tone" in this) {
        val tone = this["tone"].words()
        verify(tone in listOf("good", "bad", "neutral"))
        out["tone"] = tone
    }
}

private class NativeCard(input: JsonFields) {
    val title = input["title"].words(80)
    val caption = if ("caption" in input) input["caption"].words(240) else null
    val kind = input["kind"].words()
    val wire = linkedMapOf<String, Any?>("title" to title)
    val summary: String
    val structure get() = listOf(kind, title, wire["shape"] ?: false, wire["style"] ?: false)

    init {
        if (caption != null) wire["caption"] = caption
        wire["kind"] = kind
        fun points() = input["points"].array(120, 2).map { it.number() }
        summary = when (kind) {
            "metric", "trend" -> {
                val value = input["value"].scalar()
                val change = if ("change" in input) input["change"].scalar() else null
                wire["value"] = value
                if (change != null) wire["change"] = change
                input.toneInto(wire)
                if (kind == "trend" || "points" in input) wire["points"] = points()
                listOfNotNull(value, change).joinToString(" ")
            }
            "progress" -> {
                val value = input["value"].number()
                val max = input["max"].number()
                val shape = if ("shape" in input) input["shape"].words() else "bar"
                verify(value >= 0 && max > 0 && shape in listOf("bar", "ring"))
                wire["value"] = value
                wire["max"] = max
                wire["shape"] = shape
                jsNumber(value) + " / " + jsNumber(max)
            }
            "chart" -> {
                val values = points()
                val labels = if ("labels" in input)
                    input["labels"].array(values.size, values.size).map { it.words(40) } else null
                val style = if ("style" in input) input["style"].words() else "bar"
                verify(style in listOf("line", "bar"))
                wire["points"] = values
                if (labels != null) wire["labels"] = labels
                wire["style"] = style
                values.mapIndexed { i, n -> listOfNotNull(labels?.get(i), jsNumber(n)).joinToString(" ") }.joinToString(", ")
            }
            "metrics", "status", "list" -> {
                val items = input["items"].array(if (kind == "metrics") 6 else 24).map {
                    val row = it.fields()
                    val item = linkedMapOf<String, Any?>("label" to row["label"].words(), "value" to row["value"].scalar())
                    row.toneInto(item)
                    item
                }
                wire["items"] = items
                items.joinToString(", ") { it["label"].toString() + " " + it["value"] }
            }
            "text" -> input["text"].words(3000).also { wire["text"] = it }
            else -> throw TileProblem(INVALID)
        }
    }
}

private fun nativeCards(fields: JsonFields): List<NativeCard> {
    verify("live" !in fields)
    return if ("cards" in fields) fields["cards"].array(12).map { NativeCard(it.fields()) }
    else listOf(NativeCard(fields))
}

// Only a byte-for-byte reproduction of dashboardFile(parseDashboard(...)) can
// use the desktop structure hash. A custom page with the same JSON stays markup.
private fun generatedDesign(html: String): String? {
    if (!html.startsWith(HEAD)) return null
    val start = html.indexOf(OPEN)
    if (start < 0) return null
    val end = html.indexOf("</script>", start + OPEN.length)
    if (end < 0 || end - start - OPEN.length > 64_000) return null
    val root = fileJson(html.substring(start + OPEN.length, end))
    val cards = nativeCards(root)
    val wire = linkedMapOf<String, Any?>("cards" to cards.map { it.wire })
    if ("source" in root) wire["source"] = root["source"].words(160)
    if ("asOf" in root) {
        val stamp = root["asOf"].words(48)
        verify(runCatching { OffsetDateTime.parse(stamp) }.isSuccess ||
            runCatching { LocalDateTime.parse(stamp) }.isSuccess || runCatching { LocalDate.parse(stamp) }.isSuccess)
        wire["asOf"] = stamp
    }
    val seconds = if ("seconds" in root) root["seconds"].number() else 30.0
    verify(seconds == 0.0 || seconds in 30.0..86400.0 && seconds.toInt().toDouble() == seconds)
    wire["seconds"] = seconds.toInt()
    val expected = buildString {
        append(HEAD).append(escape(cards.first().title)).append("</title>").append(OPEN)
        append(versionJson(wire).replace("<", "\\u003c")).append("</script>")
        for (card in cards) append("<h2>").append(escape(card.title)).append("</h2><p>").append(escape(card.summary)).append("</p>")
    }
    if (expected != html) return null
    return digest(versionJson(cards.map { it.structure })).take(20)
}

internal fun tileDesign(html: String): TileDesign = TileDesign(
    markupDesign(html), try { generatedDesign(html) } catch (_: TileProblem) { null }
)

/** Only text crosses into the preview. Historical buttons never become controls. */
internal class StaticTilePreview(val blocks: List<String>, val truncated: Boolean) {
    val summary get() = blocks.firstOrNull().orEmpty()
}

private fun visible(text: String) = if (sensitive(text)) "[Private text hidden]" else
    text.replace(Regex("""[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f]"""), "")

internal fun staticVersionPreview(html: String): StaticTilePreview {
    val doc = parseTileDocument(html)
    val data = doc.select("script").asSequence()
        .filter { it.attr("type").trim().equals("application/json", ignoreCase = true) }.toList()
    val marked = data.firstOrNull { it.id().equals("hq-tile", ignoreCase = true) }
    val raw = (marked ?: data.singleOrNull())?.data()
    val fields = if (raw == null || raw.length > 64_000) null else try { fileJson(raw) } catch (_: TileProblem) { null }
    if (fields != null && marked != null) {
        val cards = try { nativeCards(fields) } catch (_: TileProblem) { emptyList() }
        if (cards.isNotEmpty()) {
            return StaticTilePreview(cards.map {
                visible(listOfNotNull(it.title, it.summary, it.caption).joinToString("\n"))
            }, false)
        }
    }
    val body = doc.staticBody()
    if (fields != null && marked == null) {
        var budget = 120_000
        for (span in body.select("span[data-hq-field]")) {
            val value = fields[span.attr("data-hq-field")].scalarText().orEmpty().take(1024)
            budget -= value.length
            if (budget < 0) break
            span.text(value)
        }
    }
    body.select("h1,h2,h3,h4,h5,h6,p,li,tr,div,section,blockquote,pre,article,button").forEach { it.appendText("\n") }
    body.select("td,th").forEach { it.appendText(" ") }
    val text = body.wholeText().trim()
    val blocks = text.take(120_000).lineSequence().map { visible(it.trim()) }.filter { it.isNotEmpty() }
        .flatMap { it.chunked(1600).asSequence() }.take(301).toList()
    return StaticTilePreview(blocks.take(300), text.length > 120_000 || blocks.size > 300)
}
