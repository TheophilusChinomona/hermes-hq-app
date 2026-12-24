package com.hqbot.android.pluginpages

import org.jsoup.Jsoup
import org.jsoup.nodes.Element
import org.jsoup.nodes.Node
import org.jsoup.nodes.TextNode

private val controlText = Regex("""[\p{Cc}\p{Cf}\u2028\u2029]""")
private val reference = Regex(
    """(?i)(?:[a-z][a-z0-9+.-]{0,31}://|//|(?:data|file|content|javascript|intent|mailto):|www\.)[^\s<>]*"""
)
private val privateText = Regex(
    """(?i)(?:\b(?:bearer|basic)\s+\S+|\b(?:password|passwd|secret|credential|authorization|cookie|(?:access[_-]?)?token|api[_-]?key)\s*["']?\s*[:=]|[^\s/:@]{1,100}:[^\s/@]{1,512}@[^\s/]+)"""
)

internal fun visibleText(value: String?, limit: Int): String {
    if (value.isNullOrBlank()) return ""
    // Compose receives inert text only. Keep URLs, common credential assignments and bidi overrides
    // out of rows, spoken labels, search terms and document paragraphs.
    val clean = value.take(limit + 256).replace(controlText, " ").trim()
    val text = reference.replace(clean, "[link hidden]")
    if (privateText.containsMatchIn(text)) return "[private text hidden]"
    if (text.length <= limit) return text
    return text.take(limit).dropLastWhile(Char::isHighSurrogate).trimEnd() + "…"
}

internal enum class BlockKind { TITLE, TEXT, BULLET, CODE, QUOTE }
internal data class DocumentBlock(val kind: BlockKind, val text: String)

private val errorEnvelope = Regex("""(?i)^\s*\{\s*"(?:detail|error|ok)"\s*:""")
private val htmlStart = Regex("""(?i)^\s*<(?:!doctype\s+html|html|head|body|script|form)\b""")

internal fun readDocument(file: ByteArray, extension: String): PageRead.Document {
    val text = decodeText(file, 256 * 1024)
    if (text.any { it.isISOControl() && it !in "\r\n\t" }) invalid()
    if (errorEnvelope.containsMatchIn(text)) invalid()
    if (extension != "html" && extension != "htm" && htmlStart.containsMatchIn(text)) invalid()
    val blocks = mutableListOf<DocumentBlock>()
    fun emit(kind: BlockKind, raw: String) {
        if (raw.isBlank()) return
        if (blocks.size >= 1_000) throw PageProblem(PluginPageIssue.TOO_LARGE)
        val words = visibleText(raw, 4_096)
        if (words.isNotEmpty()) blocks += DocumentBlock(kind, words)
    }
    when (extension) {
        "html", "htm" -> htmlBlocks(text, ::emit)
        "txt" -> text.lineSequence().forEach { emit(BlockKind.TEXT, it) }
        "md", "markdown" -> markdownBlocks(text, ::emit)
        else -> throw PageProblem(PluginPageIssue.UNSUPPORTED)
    }
    if (blocks.isEmpty()) throw PageProblem(PluginPageIssue.UNSUPPORTED)
    return PageRead.Document(blocks)
}

private val headings = setOf("h1", "h2", "h3", "h4", "h5", "h6")
private val paragraphs = setOf("p", "div", "article", "main", "section", "aside", "header", "footer",
    "dl", "dt", "dd", "ul", "ol", "table", "thead", "tbody", "tfoot", "tr", "caption", "figcaption", "figure")
private val inlineTags = setOf("span", "a", "b", "i", "strong", "em", "small", "s", "del", "ins",
    "mark", "u", "abbr", "time", "sup", "sub", "cite", "q", "kbd", "code", "td", "th")
private val hiddenStyle = Regex("""(?i)(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))""")

/** Parse an in-memory string only. Read text nodes in document order, never URLs or resource attributes. */
private fun htmlBlocks(source: String, emit: (BlockKind, String) -> Unit) {
    val body = Jsoup.parse(source).body()
    if (body.selectFirst("input[type=password]") != null) throw PageProblem(PluginPageIssue.UNAVAILABLE)
    val buffer = StringBuilder()
    val spaces = Regex("""\s+""")
    fun flush(kind: BlockKind) {
        val text = buffer.toString()
        buffer.clear()
        if (kind == BlockKind.CODE) text.lineSequence().forEach { emit(kind, it) }
        else emit(kind, text.replace(spaces, " "))
    }
    fun visit(node: Node, parentKind: BlockKind, depth: Int) {
        if (depth > 64) throw PageProblem(PluginPageIssue.TOO_LARGE)
        if (node is TextNode) {
            buffer.append(node.wholeText)
            return
        }
        if (node !is Element || node.hasAttr("hidden") || node.attr("aria-hidden").equals("true", true) ||
            hiddenStyle.containsMatchIn(node.attr("style"))) return
        val name = node.normalName()
        val kind = when (name) {
            in headings -> BlockKind.TITLE
            "li" -> BlockKind.BULLET
            "blockquote" -> BlockKind.QUOTE
            "pre" -> BlockKind.CODE
            "br", "hr" -> { flush(parentKind); return }
            in inlineTags, in paragraphs -> parentKind
            else -> return // Skip the entire subtree of scripts, forms, embeds, SVG and unknown tags.
        }
        val boundary = name !in inlineTags
        if (boundary) flush(parentKind)
        node.childNodes().forEach { visit(it, kind, depth + 1) }
        if (boundary) flush(kind)
        if (name == "td" || name == "th") buffer.append("   ")
    }
    body.childNodes().forEach { visit(it, BlockKind.TEXT, 1) }
    flush(BlockKind.TEXT)
}

private val markdownLink = Regex("""!?\[([^\]\r\n]{0,300})\]\([^)\r\n]*\)""")
private val markdownHeading = Regex("""^#{1,6}\s+""")
private val markdownBullet = Regex("""^[-+*]\s+""")

private fun markdownBlocks(source: String, emit: (BlockKind, String) -> Unit) {
    var code = false
    for (line in source.lineSequence()) {
        val text = line.trim()
        when {
            text.startsWith("~~~") || text.startsWith("```") -> code = !code
            code -> emit(BlockKind.CODE, line)
            else -> {
                val words = markdownLink.replace(text) { it.groupValues[1] }
                when {
                    markdownHeading.containsMatchIn(words) -> emit(BlockKind.TITLE, words.replaceFirst(markdownHeading, ""))
                    markdownBullet.containsMatchIn(words) -> emit(BlockKind.BULLET, words.replaceFirst(markdownBullet, ""))
                    words.startsWith("> ") -> emit(BlockKind.QUOTE, words.drop(2))
                    else -> emit(BlockKind.TEXT, words)
                }
            }
        }
    }
}
