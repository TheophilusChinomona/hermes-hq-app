package com.hqbot.android.devpreview

import java.util.Base64
import java.util.Locale

/** WebView sees just inline content and document-local link numbers. It never gets a source. */
internal class PreviewDocument(
    val base64: String,
    private val links: Map<String, PreviewAddress>,
    val limited: Boolean,
    val hasContent: Boolean,
) {
    fun destination(
        action: String,
        mainFrame: Boolean,
        gesture: Boolean,
        redirect: Boolean,
        method: String,
    ): PreviewAddress? {
        if (!mainFrame || !gesture || redirect || method != "GET") return null
        return links[action]
    }
}

private const val MAX_DOCUMENT = 512 * 1024
private const val MAX_STYLE = 128 * 1024
private const val MAX_IMAGE = 384 * 1024
private const val MAX_PAGE = 1_400_000
private const val MAX_ASSETS = 16
private const val MAX_LINKS = 256

private const val START = """<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>img{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}
:focus-visible{outline:3px solid Highlight;outline-offset:3px}</style></head><body>"""

private const val END = """<style>*,*::before,*::after{animation:none!important;transition:none!important;
scroll-behavior:auto!important;-webkit-user-modify:read-only!important}</style></body></html>"""

private fun PreviewFile.type() = mime.substringBefore(';').trim().lowercase(Locale.ROOT)

private fun PreviewFile.text(limit: Int): String? {
    if (bytes.isEmpty() || bytes.size > limit) return null
    return try {
        bytes.decodeToString(throwOnInvalidSequence = true).takeUnless { '\u0000' in it }
    } catch (_: IllegalArgumentException) {
        null
    } catch (_: java.nio.charset.CharacterCodingException) {
        null
    }
}

private fun String.escaped() = replace("&", "&amp;").replace("<", "&lt;")
    .replace(">", "&gt;").replace("\"", "&quot;")

internal fun buildPreviewDocument(
    address: PreviewAddress,
    read: (PreviewAddress) -> PreviewFile?,
): PreviewDocument? {
    val file = read(address) ?: return null
    val text = file.text(MAX_DOCUMENT) ?: return null
    val page = StaticPage(address, read)
    when (file.type()) {
        "text/html" -> if (!page.appendHtml(text)) return null
        "text/plain" -> page.appendPlainText(text)
        else -> return null
    }
    return page.finish()
}

// Rebuild a small display-only subset. Never splice a server tag, raw attribute
// list, base URL, refresh, form field, frame, download or event handler into HTML.
private class StaticPage(
    private val address: PreviewAddress,
    private val read: (PreviewAddress) -> PreviewFile?,
) {
    private val output = StringBuilder(START)
    private val links = mutableMapOf<String, PreviewAddress>()
    private val assets = mutableMapOf<String, String?>()
    private var limited = false
    private var hasContent = false
    private var remaining = MAX_PAGE - MAX_DOCUMENT

    fun finish(): PreviewDocument? {
        if (output.length > MAX_PAGE) return null
        val bytes = output.append(END).toString().toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_PAGE) return null
        return PreviewDocument(Base64.getEncoder().encodeToString(bytes), links, limited, hasContent)
    }

    fun appendPlainText(text: String) {
        hasContent = text.isNotBlank()
        output.append("<pre>").append(text.escaped()).append("</pre>")
    }

    private fun appendText(html: String, start: Int, end: Int) {
        if (!hasContent) {
            hasContent = (start until end).any { !html[it].isWhitespace() && html[it] != '\uFEFF' }
        }
        // Text between delimiters cannot introduce markup. Retain character references.
        output.append(html, start, end)
    }

    fun appendHtml(html: String): Boolean {
        var position = 0
        var tags = 0
        while (position < html.length) {
            if (output.length > MAX_PAGE || tags > 8192) return false
            val left = html.indexOf('<', position)
            if (left == -1) {
                appendText(html, position, html.length)
                break
            }
            appendText(html, position, left)
            if (html.startsWith("<!--", left)) {
                val end = html.indexOf("-->", left + 4)
                if (end < 0) break
                position = end + 3
                continue
            }
            if (html.getOrNull(left + 1)?.let { it.isLetter() || it in "/!?" } != true) {
                output.append("&lt;")
                position = left + 1
                continue
            }
            val end = tagEnd(html, left + 1)
            if (end < 0) return false
            val raw = html.substring(left + 1, end)
            position = end + 1
            tags++
            val closing = raw.startsWith('/')
            val name = raw.removePrefix("/").takeWhile { it.isLetterOrDigit() || it == '-' }
                .lowercase(Locale.ROOT)
            when {
                closing -> if (name in elements) output.append("</").append(name).append('>')
                name in suppressed || name == "style" -> {
                    val stop = html.indexOf("</$name", position, ignoreCase = true)
                    if (stop == -1) return false
                    if (name == "style") appendStyle(html.substring(position, stop))
                    if (name != "style" && name != "title") limited = true
                    val last = tagEnd(html, stop + name.length + 2)
                    if (last < 0) return false
                    position = last + 1
                }
                name == "link" -> {
                    val attrs = attributes(raw, name.length)
                    if (attrs["rel"].equals("stylesheet", ignoreCase = true)) {
                        val style = asset(attrs["href"], style = true)
                        if (style != null) appendStyle(style) else limited = true
                    }
                }
                name in elements || name in voidElements -> appendElement(name, attributes(raw, name.length))
                name == "input" || name == "form" || name == "button" -> limited = true
            }
        }
        return true
    }

    private fun appendElement(name: String, attrs: Map<String, String>) {
        output.append('<').append(name)
        for ((key, value) in attrs) {
            when {
                key in plainAttributes -> attribute(key, value)
                key == "style" -> {
                    val css = safeCss(value)
                    if (css != null) attribute(key, css) else limited = true
                }
                key == "open" && name == "details" -> output.append(" open")
                key == "href" && name == "a" -> {
                    val target = address.resolve(value)
                    if (target != null && links.size < MAX_LINKS) {
                        val action = "hqpreview:page/" + links.size
                        links[action] = target
                        attribute("href", action)
                    } else limited = true
                }
                key == "src" && name == "img" -> {
                    val image = asset(value, style = false)
                    if (image == null) limited = true else {
                        hasContent = true
                        attribute("src", image)
                    }
                }
            }
        }
        output.append('>')
    }

    private fun attribute(name: String, value: String) {
        output.append(' ').append(name).append("=\"").append(value.escaped()).append('"')
    }

    private fun appendStyle(value: String) {
        val css = safeCss(value)
        if (css == null) limited = true else output.append("<style>").append(css).append("</style>")
    }

    // Only bounded, same-binding stylesheets and raster images can trigger
    // additional reads. Never fetch a link, script, arbitrary endpoint or CSS URL.
    private fun asset(reference: String?, style: Boolean): String? {
        val file = reference?.let(address::resolve) ?: return null
        val path = file.pathAndQuery
        val extension = path.substringBefore('?').substringAfterLast('.', "").lowercase(Locale.ROOT)
        val mime = if (style) {
            if (extension != "css") return null
            "text/css"
        } else {
            when (extension) {
                "png" -> "image/png"
                "jpg", "jpeg" -> "image/jpeg"
                "webp" -> "image/webp"
                else -> return null
            }
        }
        if (path in assets) return assets[path]
        if (assets.size >= MAX_ASSETS || remaining <= 0) return null
        val asset = try {
            read(file)
        } catch (_: Exception) {
            null
        }
        val content = when {
            asset == null || asset.type() != mime || asset.bytes.size !in 1..remaining -> null
            style -> asset.text(MAX_STYLE)
            asset.bytes.size > MAX_IMAGE || !asset.isRaster(mime) -> null
            else -> "data:$mime;base64," + Base64.getEncoder().encodeToString(asset.bytes)
        }
        if (content != null) remaining -= content.length
        assets[path] = content
        return content
    }
}

private val elements = setOf(
    "a", "abbr", "article", "aside", "b", "blockquote", "code", "dd", "del", "details", "div",
    "dl", "dt", "em", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6",
    "header", "i", "kbd", "li", "main", "mark", "nav", "ol", "p", "pre", "s", "section", "small",
    "span", "strong", "sub", "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead",
    "time", "tr", "u", "ul",
)
private val voidElements = setOf("br", "hr", "img", "wbr")
private val suppressed = setOf(
    "script", "title", "iframe", "object", "template", "svg", "math", "textarea", "select",
)
private val plainAttributes = setOf(
    "id", "class", "lang", "dir", "aria-label", "aria-current", "alt", "width", "height",
    "colspan", "rowspan", "scope",
)

// Allow layout, colors and responsive rules. Reject rather than interpret CSS
// escapes, external resources, editable regions or HTML end-tag delimiters.
private val unsafeCss = Regex(
    """[<\\]|@import|@font-face|url\s*\(|image(?:-set)?\s*\(|user-modify|expression\s*\(|javascript:""",
    RegexOption.IGNORE_CASE,
)

private fun safeCss(css: String): String? =
    css.takeIf { it.length <= MAX_STYLE && !unsafeCss.containsMatchIn(it) }

private fun tagEnd(text: String, start: Int): Int {
    var quote: Char? = null
    for (index in start until minOf(start + 8192, text.length)) {
        val ch = text[index]
        when {
            quote != null -> if (ch == quote) quote = null
            ch == '"' || ch == '\'' -> quote = ch
            ch == '>' -> return index
        }
    }
    return -1
}

private fun attributes(tag: String, start: Int): Map<String, String> {
    val result = mutableMapOf<String, String>()
    var cursor = start
    while (cursor < tag.length && result.size < 48) {
        while (cursor < tag.length && tag[cursor].isWhitespace()) cursor++
        val keyStart = cursor
        while (cursor < tag.length && (tag[cursor].isLetterOrDigit() || tag[cursor] in "-_:")) cursor++
        if (cursor == keyStart) break
        val key = tag.substring(keyStart, cursor).lowercase(Locale.ROOT)
        while (cursor < tag.length && tag[cursor].isWhitespace()) cursor++
        var value = ""
        if (tag.getOrNull(cursor) == '=') {
            cursor++
            while (cursor < tag.length && tag[cursor].isWhitespace()) cursor++
            val quote = tag.getOrNull(cursor)?.takeIf { it == '"' || it == '\'' }
            if (quote != null) cursor++
            val valueStart = cursor
            while (cursor < tag.length &&
                (if (quote == null) !tag[cursor].isWhitespace() else tag[cursor] != quote)) cursor++
            value = tag.substring(valueStart, cursor).replace("&amp;", "&")
            if (quote != null) cursor++
        }
        if (key !in result) result[key] = value
    }
    return result
}

private fun PreviewFile.isRaster(mime: String): Boolean {
    if (bytes.size < 12) return false
    return when (mime) {
        "image/png" -> bytes[0] == 0x89.toByte() && bytes.decodeToString(1, 8) == "PNG\r\n\u001a\n"
        "image/jpeg" -> bytes[0] == 0xff.toByte() && bytes[1] == 0xd8.toByte() && bytes[2] == 0xff.toByte()
        "image/webp" -> bytes.decodeToString(0, 4) == "RIFF" && bytes.decodeToString(8, 12) == "WEBP"
        else -> false
    }
}
