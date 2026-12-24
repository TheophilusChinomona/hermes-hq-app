package com.hqbot.android

import com.hqbot.android.library.Dashboards
import com.hqbot.android.library.textBlocks
import org.jsoup.Jsoup
import org.jsoup.nodes.Element
import org.jsoup.safety.Cleaner
import org.jsoup.safety.Safelist
import java.security.MessageDigest

internal val ChatMedia.isPage get() = mime.substringBefore(';').equals("text/html", true) ||
    name.substringAfterLast('.').lowercase() in setOf("html", "htm")

internal data class PagePassage(val number: Int, val kind: String, val words: String) {
    fun question(name: String, ask: String): String = buildString {
        append("About ").append(name.replace(Regex("""[\p{Cc}\p{Cf}]"""), "").take(180))
        append(", ").append(kind.lowercase()).append(" #").append(number).append(":\n")
        words.lineSequence().forEach { append("> ").appendLine(it) }
        appendLine()
        append(ask.trim().ifEmpty { "Can you explain this part?" })
    }
}

internal class GeneratedPage(
    val identity: String,
    val layout: String,
    val passages: List<PagePassage>,
    val source: List<String>,
    val shortened: Boolean,
) {
    companion object {
        private const val LIMIT = 900_000
        private const val MAX_PASSAGES = 2000
        private val image = Regex("""data:image/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+""")
        private val unsafeCSS = Regex("""(?i)@import|url\s*\(|</|@font-face""")
        private val spaces = Regex("""\s+""")
        private val controls = Regex("""[\p{Cf}\p{Cc}&&[^\r\n\t]]""")
        private val policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; " +
            "form-action 'none'; base-uri 'none'; frame-src 'none'; connect-src 'none'"
        private val tags = Safelist.none()
            .addTags("article", "section", "header", "footer", "main", "aside", "nav", "div", "span", "p",
                "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "hr", "pre", "code", "figure", "figcaption",
                "b", "i", "em", "u", "s", "sub", "sup", "small", "del", "ins", "kbd", "strong", "time", "br",
                "mark", "details", "summary", "ol", "ul", "li", "dl", "dt", "dd", "table", "thead", "tbody",
                "tfoot", "tr", "td", "th", "caption", "colgroup", "col", "img", "progress", "meter")
            .addAttributes(":all", "class", "style", "dir", "lang", "id")
            .addAttributes("td", "rowspan", "colspan").addAttributes("th", "rowspan", "colspan")
            .addAttributes("img", "alt", "src", "width", "height").addAttributes("details", "open")
            .addAttributes("progress", "value", "max").addAttributes("meter", "value", "min", "max")
        private val kindByTag = mapOf(
            "h1" to "Heading", "h2" to "Heading", "h3" to "Heading", "h4" to "Heading",
            "h5" to "Heading", "h6" to "Heading", "li" to "List item", "code" to "Code",
            "td" to "Cell", "th" to "Column", "img" to "Image", "figcaption" to "Caption",
            "blockquote" to "Quote", "pre" to "Code", "summary" to "Summary", "dt" to "Term",
        )

        /** The WebView only gets a rebuilt, offline document. Never give it a gateway URL or a base origin. */
        fun read(data: ByteArray): GeneratedPage {
            val digest = MessageDigest.getInstance("SHA-256").digest(data)
            val id = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(digest)
            val raw = String(data, 0, data.size.coerceAtMost(LIMIT), Charsets.UTF_8)
            val source = textBlocks(raw, 1600)
            val fallback = GeneratedPage(id, "", emptyList(), source, data.size > LIMIT)
            try {
                val page = Jsoup.parse(Dashboards.staticPage(raw))
                if (page.allElements.size > 15_000) return fallback
                val styles = page.select("style").asSequence().map { it.data() }.filterNot { unsafeCSS.containsMatchIn(it) }
                    .take(80).joinToString("\n").take(150_000)
                page.select("script, style, noscript, template, iframe, object, svg, canvas, video, audio, textarea, select").remove()
                val clean = Cleaner(tags).clean(page)
                clean.outputSettings().prettyPrint(false)
                val elements = clean.body().allElements
                val passages = mutableListOf<PagePassage>()
                var clipped = data.size > LIMIT
                // Group inline spans into the nearest semantic block. Keep cells and list items separate.
                for (element in elements) {
                    if (element.hasAttr("style") && unsafeCSS.containsMatchIn(element.attr("style"))) element.removeAttr("style")
                    if (element.tagName() == "img" && !image.matches(element.attr("src"))) element.removeAttr("src")
                }
                val sections = mutableListOf<Pair<Element, StringBuilder>>()
                clean.body().forEachNode { node ->
                    if (node is Element && node.tagName() == "img") {
                        sections.add(node to StringBuilder(node.attr("alt")))
                    } else if (node is org.jsoup.nodes.TextNode || node is Element && node.tagName() == "br") {
                        var owner = node.parent() as? Element ?: return@forEachNode
                        while (!owner.isBlock && owner.tagName() !in kindByTag) owner = owner.parent() ?: break
                        if (owner.tagName() == "code" && owner.parent()?.tagName() == "pre") owner = owner.parent() ?: owner
                        val part = if (node is org.jsoup.nodes.TextNode) node.wholeText else "\n"
                        if (sections.lastOrNull()?.first !== owner) sections.add(owner to StringBuilder())
                        sections.last().second.append(part)
                    }
                }
                for ((element, words) in sections) {
                    val name = element.tagName()
                    val kind = kindByTag[name]
                    val text = words.toString().replace(controls, "").trim()
                    if (text.isBlank()) continue
                    if (passages.size >= MAX_PASSAGES) { clipped = true; break }
                    for (part in textBlocks(if (name == "pre") text else text.replace(spaces, " "), 1200)) {
                        if (passages.size >= MAX_PASSAGES) { clipped = true; break }
                        passages.add(PagePassage(passages.size + 1, kind ?: "Passage", part.trim()))
                    }
                }
                val body = clean.body().outerHtml()
                val preview = """<!doctype html><html><head><meta charset="utf-8">
                    <meta http-equiv="Content-Security-Policy" content="$policy">
                    <meta name="viewport" content="width=device-width, initial-scale=1">
                    <style>body{font:17px/1.5 sans-serif;padding:8px;overflow-wrap:anywhere}
                    img{max-width:100%;height:auto}pre{white-space:pre-wrap}table{border-collapse:collapse}
                    th,td{padding:6px;text-align:left;border:1px solid #ccc}</style>
                    <style>$styles</style></head>$body</html>"""
                return GeneratedPage(id, preview, passages, source, clipped)
            } catch (_: Exception) { return fallback }
        }
    }
}
