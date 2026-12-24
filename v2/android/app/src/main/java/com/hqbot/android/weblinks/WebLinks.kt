package com.hqbot.android.weblinks

import org.jsoup.parser.Parser

/**
 * Device-only. Use [fromDeviceValue] just for this setting on this device. Never import a
 * gateway, backup, desktop Boolean or remote configuration as approval to contact websites.
 */
enum class WebLinkPreferences(val deviceValue: String) {
    InlineOnly("inline"),
    LocalCards("local"),
    ReviewedTitles("public-titles-reviewed-v1");

    companion object {
        fun fromDeviceValue(value: String?): WebLinkPreferences =
            entries.firstOrNull { it.deviceValue == value } ?: LocalCards
    }
}

enum class WebLinkSource { CompletedReply, StreamingReply, UserMessage }

/** The native transcript keeps authored words inline. A standalone authored card is also local. */
enum class WebLinkLabels { Inline, CardWhenAlone }

enum class WebLinkPresentation { Inline, AddressCard, LabelCard, ApprovalCard }

sealed interface WebLinkBlock {
    /** Offsets in [links] are relative to this [markdown] run. */
    class Text(val markdown: String, val links: List<WebLink>) : WebLinkBlock
    class Card(val link: WebLink) : WebLinkBlock
}

class WebLinkCaption internal constructor(val title: String, val subtitle: String?) {
    val spoken: String get() = if (subtitle == null) "Link, $title" else "Link, $title, $subtitle"
}

/** UTF-16 offsets include Markdown syntax. The original destination is used only on explicit activation. */
class WebLink internal constructor(
    val start: Int,
    val endExclusive: Int,
    val label: String?,
    val presentation: WebLinkPresentation,
    internal val target: WebDestination,
) {
    val url: String get() = target.original
    val host: String get() = target.host
    val fallback: String get() = target.fallback
    val isCard: Boolean get() = presentation != WebLinkPresentation.Inline

    val inlineText: String get() = label?.takeIf { it.isNotBlank() } ?: when {
        target.approval -> fallback
        target.privatePath || target.url.query != null || target.url.fragment != null ->
            if (target.url.isHttps) fallback else "http://$fallback"
        else -> url
    }

    fun caption(pageTitle: String? = null): WebLinkCaption {
        val title = when (presentation) {
            WebLinkPresentation.LabelCard -> label?.takeIf { it.isNotBlank() } ?: fallback
            WebLinkPresentation.AddressCard -> pageTitle?.takeUnless { it.isBlank() } ?: fallback
            else -> inlineText
        }
        // A fallback already names the host. Never let an authored or remote prefix hide the real host.
        val onlyAddress = (title == fallback && label.isNullOrBlank() && !target.approval) || title.equals(host, true)
        return WebLinkCaption(title, if (onlyAddress) null else host)
    }
}

/**
 * Conservative link pass over public message Markdown. Keep the source for copy, search and
 * export. Render card ranges in place of those paragraphs, with the existing Markdown renderer
 * handling the surrounding runs. No parsing work here needs a client, account or Android context.
 */
object WebLinks {
    private const val maxMessage = 200_000
    private const val maxLinks = 128
    private const val maxLabel = 512
    private const val tick = '\u0060'
    private const val stops = "<>\"'*\u0060。，、；：！？（）「」『』【】《》〈〉"
    private val protectedBlock = Regex(
        """^<(script|style|pre|textarea|code|template|iframe|noscript)(?:\s|>|$)""",
        RegexOption.IGNORE_CASE,
    )
    private val definition = Regex("""^\[[^\]\r\n]{1,512}]:\s*""")
    private val hiddenMarks = Regex("""[\p{Cc}\p{Cf}]""")
    private val escapedMarkup = Regex("""\\([\\\[\]()])""")

    fun parse(
        text: String,
        source: WebLinkSource,
        preferences: WebLinkPreferences = WebLinkPreferences.LocalCards,
        labels: WebLinkLabels = WebLinkLabels.Inline,
    ): List<WebLink> {
        if (text.length > maxMessage || !text.contains("http", true)) return emptyList()
        val links = ArrayList<WebLink>()
        val cards = source == WebLinkSource.CompletedReply && preferences != WebLinkPreferences.InlineOnly
        var fence: Char? = null
        var fenceLength = 0
        var htmlEnd: String? = null
        var codeTicks = 0
        var blankBefore = true
        var offset = 0
        while (offset < text.length && links.size < maxLinks) {
            val end = text.indexOfAny(charArrayOf('\n', '\r'), offset).let { if (it == -1) text.length else it }
            val line = text.substring(offset, end)
            val next = when {
                end == text.length -> end
                text[end] == '\r' && text.getOrNull(end + 1) == '\n' -> end + 2
                else -> end + 1
            }
            val trimmed = line.trimStart()
            val first = trimmed.firstOrNull()
            val run = if (first == tick || first == '~') trimmed.takeWhile { it == first }.length else 0
            val tag = if (first == '<') protectedBlock.find(trimmed)?.groupValues?.get(1) else null
            when {
                fence != null -> if (first == fence && run >= fenceLength && trimmed.drop(run).isBlank()) {
                    fence = null
                }
                htmlEnd != null -> if (line.contains(htmlEnd, true)) htmlEnd = null
                run >= 3 -> {
                    fence = first
                    fenceLength = run
                    codeTicks = 0
                }
                first == null -> codeTicks = 0
                trimmed.startsWith("<!--") || tag != null -> {
                    val close = if (tag == null) "-->" else "</$tag>"
                    if (!trimmed.contains(close, true)) htmlEnd = close
                }
                line.startsWith("    ") || line.startsWith('\t') || definition.containsMatchIn(trimmed) -> Unit
                else -> {
                    var after = next
                    while (after < text.length && (text[after] == ' ' || text[after] == '\t')) after++
                    val alone = cards && blankBefore && (after == text.length || text[after] in "\r\n")
                    codeTicks = scan(line, offset, codeTicks, alone, labels, links)
                }
            }
            blankBefore = first == null
            offset = next
        }
        return links
    }

    /** Convenient when a Markdown renderer already knows which top-level paragraph it is drawing. */
    fun card(
        paragraph: String,
        source: WebLinkSource,
        preferences: WebLinkPreferences = WebLinkPreferences.LocalCards,
        labels: WebLinkLabels = WebLinkLabels.Inline,
    ): WebLink? = parse(paragraph, source, preferences, labels).singleOrNull()?.takeIf {
        it.isCard && paragraph.substring(0, it.start).isBlank() && paragraph.substring(it.endExclusive).isBlank()
    }

    /** Split around whole card paragraphs only. Other Markdown (including inline links) stays together. */
    fun blocks(
        text: String,
        source: WebLinkSource,
        preferences: WebLinkPreferences = WebLinkPreferences.LocalCards,
        labels: WebLinkLabels = WebLinkLabels.Inline,
    ): List<WebLinkBlock> {
        val links = parse(text, source, preferences, labels)
        if (links.none { it.isCard }) return listOf(WebLinkBlock.Text(text, links))
        val result = ArrayList<WebLinkBlock>()
        val inline = ArrayList<WebLink>()
        var start = 0
        fun flush(until: Int) {
            var end = until
            if (end < text.length) while (end > start && text[end - 1].isWhitespace()) end--
            if (end > start) result += WebLinkBlock.Text(text.substring(start, end), inline.toList())
            inline.clear()
        }
        for (link in links) {
            if (!link.isCard) {
                inline += WebLink(link.start - start, link.endExclusive - start, link.label, link.presentation, link.target)
                continue
            }
            flush(link.start)
            result += WebLinkBlock.Card(link)
            start = link.endExclusive
            // Drop the paragraph separator, preserving indentation in the next actual line.
            var index = start
            while (index < text.length && text[index].isWhitespace()) {
                if (text[index] == '\n' || text[index] == '\r') start = index + 1
                index++
            }
            if (index == text.length) start = index
        }
        flush(text.length)
        return result
    }

    private class Match(val end: Int, val address: String, val label: String? = null)

    private fun scan(
        line: String,
        offset: Int,
        previousTicks: Int,
        alone: Boolean,
        labels: WebLinkLabels,
        links: MutableList<WebLink>,
    ): Int {
        var ticks = previousTicks
        var start = 0
        val left = if (alone) line.indexOfFirst { !it.isWhitespace() } else -1
        val right = if (alone) line.indexOfLast { !it.isWhitespace() } + 1 else -1
        val labelEnds = labelEnds(line)
        while (start < line.length && links.size < maxLinks) {
            val c = line[start]
            if (c == tick) {
                var end = start + 1
                while (end < line.length && line[end] == tick) end++
                if (ticks == 0) ticks = end - start else if (ticks == end - start) ticks = 0
                start = end
                continue
            }
            if (ticks != 0) {
                start++
                continue
            }
            val match = when {
                c == '\\' -> {
                    start += 2
                    continue
                }
                c == '[' -> labelEnds[start]?.let { markdown(line, start, it) }
                c == '<' -> {
                    val end = line.indexOf('>', start + 1)
                    if (end < 0) break
                    Match(end + 1, line.substring(start + 1, end))
                }
                (c == 'h' || c == 'H') && (start == 0 || !line[start - 1].isLetterOrDigit()) &&
                    (line.startsWith("https://", start, true) || line.startsWith("http://", start, true)) ->
                    bare(line, start)
                else -> null
            }
            if (match == null) {
                start++
                continue
            }
            val image = c == '[' && start > 0 && line[start - 1] == '!'
            val target = if (image) null else WebLinkPolicy.destination(match.address)
            if (target != null) {
                val standalone = start == left && match.end == right && target.url.isHttps &&
                    WebLinkPolicy.cardHost(target)
                val presentation = when {
                    !standalone -> WebLinkPresentation.Inline
                    match.label != null -> if (labels == WebLinkLabels.CardWhenAlone)
                        WebLinkPresentation.LabelCard else WebLinkPresentation.Inline
                    target.approval -> WebLinkPresentation.ApprovalCard
                    else -> WebLinkPresentation.AddressCard
                }
                links += WebLink(offset + start, offset + match.end, match.label, presentation, target)
            }
            start = match.end
        }
        return ticks
    }

    private fun bare(line: String, start: Int): Match {
        var end = start
        var round = 0
        var square = 0
        while (end < line.length) {
            val c = line[end]
            if (c.isWhitespace() || c in stops) break
            when (c) {
                '(' -> round++
                '[' -> square++
                ')' -> if (round == 0) break else round--
                ']' -> if (square == 0) break else square--
            }
            end++
        }
        while (end > start && line[end - 1] in ".,;:!?") end--
        return Match(end, line.substring(start, end))
    }

    /** Match brackets once. A run of unclosed '[' must not rescan the remainder of the line. */
    private fun labelEnds(line: String): Map<Int, Int> {
        if ("](" !in line) return emptyMap()
        val openings = ArrayDeque<Int>()
        val ends = HashMap<Int, Int>()
        var i = 0
        while (i < line.length) {
            when (line[i]) {
                '\\' -> i++
                '[' -> {
                    if (openings.size == maxLabel) openings.removeFirst()
                    openings.addLast(i)
                }
                ']' -> if (openings.isNotEmpty()) {
                    val open = openings.removeLast()
                    if (i - open - 1 <= maxLabel && line.getOrNull(i + 1) == '(') ends[open] = i
                }
            }
            i++
        }
        return ends
    }

    /** Consume images and non-web destinations as a unit too, so their contents cannot become bare links. */
    private fun markdown(line: String, start: Int, labelEnd: Int): Match? {
        val rawLabel = line.substring(start + 1, labelEnd)
        var i = labelEnd + 2
        while (i < line.length && line[i].isWhitespace()) i++
        val angle = line.getOrNull(i) == '<'
        if (angle) i++
        val addressStart = i
        var depth = 0
        while (i < line.length && i - addressStart <= WebLinkPolicy.maxAddress) {
            val c = line[i]
            if (c == '\\') {
                i += 2
                continue
            }
            if (angle && c == '>') break
            if (!angle) {
                if (c.isWhitespace() || (c == ')' && depth == 0)) break
                if (c == '(') depth++ else if (c == ')') depth--
            }
            i++
        }
        if (i >= line.length || depth != 0 || (angle && line[i] != '>')) return null
        val rawUrl = line.substring(addressStart, i)
        if (angle) i++
        val space = i
        while (i < line.length && line[i].isWhitespace()) i++
        if (i > space && i < line.length && line[i] in "\"'(") {
            val close = if (line[i] == '(') ')' else line[i]
            i++
            while (i < line.length && line[i] != close) {
                if (i - space > maxLabel) return null
                if (line[i] == '\\') i++
                i++
            }
            i++
            while (i < line.length && line[i].isWhitespace()) i++
        }
        if (line.getOrNull(i) != ')') return null
        val label = hiddenMarks.replace(unescape(rawLabel), "").trim()
        return Match(i + 1, unescape(rawUrl), label)
    }

    private fun unescape(raw: String): String =
        Parser.unescapeEntities(escapedMarkup.replace(raw) { it.groupValues[1] }, false)
}
