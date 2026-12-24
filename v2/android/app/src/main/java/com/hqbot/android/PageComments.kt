package com.hqbot.android

import org.jsoup.Jsoup
import org.jsoup.nodes.Element
import org.jsoup.nodes.Node
import org.jsoup.nodes.TextNode
import java.util.IdentityHashMap

internal data class PagePart(val kind: String, val words: String, val location: String) {
    fun request(file: String, note: String) = buildString {
        append("On ").append(file.pageLabel()).append(", about the ").append(kind.lowercase())
        if (words.isNotBlank()) append(" “").append(words).append("”")
        append(":\n").append(note.trim())
        if (location.isNotEmpty()) append("\n(In the page’s markup: ").append(location).append(")")
        append("\nChange the page’s file in place.")
    }
}

private fun String.pageLabel() = replace(Regex("""[\p{Cc}\p{Cf}]"""), "").trim().take(180).ifBlank { "the page" }

internal fun ChatMedia.pageQuestion(question: String): String = buildString {
    append("On ").append(name.pageLabel()).append(":\n").append(question.trim())
    // Never put remote URLs, inline data or download parameters in a prompt.
    if (path.startsWith('/') && !path.startsWith("//") && path.length <= 512 && path != name &&
        !path.contains(Regex("""[\p{Cc}\p{Cf}?#\\]""")) && ".." !in path.split('/')) {
        append("\n(File path: ").append(path).append(")")
    }
    append("\nIf this asks to change the page, update the file in place.")
}

/** Add local link targets to the inert preview only while Comment is selected. The WebView has
 * no script or bridge. All markup, text and link identities are resolved on this side. */
internal class PageComments private constructor(
    val html: String,
    private val parts: Map<String, PagePart>
) {
    fun choose(url: String, gesture: Boolean, mainFrame: Boolean): PagePart? =
        if (gesture && mainFrame) parts[url] else null

    companion object {
        private val kinds = mapOf(
            "p" to "Paragraph", "h1" to "Heading", "h2" to "Heading", "h3" to "Heading",
            "h4" to "Heading", "h5" to "Heading", "h6" to "Heading", "img" to "Picture",
            "td" to "Cell", "th" to "Column", "li" to "List item", "figcaption" to "Caption",
            "summary" to "Summary", "pre" to "Code", "code" to "Code", "blockquote" to "Quote",
            "dt" to "Term", "dd" to "Definition", "caption" to "Caption"
        )
        private val whitespace = Regex("""[\s\p{Cc}\p{Cf}]+""")
        private const val LIMIT = 4096

        private fun parent(node: Node): Element? {
            if (node is Element && node.tagName() == "img") return node
            var owner = node.parent() as? Element ?: return null
            while (!owner.isBlock && owner.tagName() !in kinds) owner = owner.parent() ?: break
            return owner
        }

        fun prepare(page: GeneratedPage): PageComments? {
            if (page.layout.isEmpty()) return null
            val doc = Jsoup.parse(page.layout)
            doc.outputSettings().prettyPrint(false)
            val body = doc.body()
            if (body.selectFirst("[href],script,iframe,form,object,embed") != null) return null
            val nodes = ArrayList<Node>()
            body.forEachNode { node ->
                if (nodes.size < LIMIT && (node is TextNode && !node.isBlank ||
                    node is Element && node.tagName() == "img" && (node.hasAttr("src") || node.hasAttr("alt"))))
                    nodes += node
            }
            if (nodes.isEmpty()) return null
            // Compute each path before inserting links so the selectors describe the page, not our annotations.
            val index = IdentityHashMap<Element, Int>()
            for (element in body.allElements) {
                element.children().forEachIndexed { i, child -> index[child] = i + 1 }
            }
            fun path(owner: Element): String {
                val pieces = mutableListOf<String>()
                var at: Element? = owner
                while (at != null && at !== body && pieces.size < 8) {
                    val position = index[at] ?: break
                    pieces.add(at.tagName() + ":nth-child(" + position + ")")
                    at = at.parent()
                }
                return pieces.asReversed().joinToString(" > ")
            }

            val grouped = IdentityHashMap<Element, StringBuilder>()
            val targets = nodes.mapNotNull { node ->
                val owner = parent(node) ?: return@mapNotNull null
                val text = grouped.getOrPut(owner) { StringBuilder() }
                if (text.length < 320) {
                    if (text.isNotEmpty()) text.append(' ')
                    text.append((if (node is TextNode) node.wholeText else node.attr("alt")).take(320))
                }
                node to owner
            }
            val links = IdentityHashMap<Element, String>()
            val parts = mutableMapOf<String, PagePart>()
            for ((node, owner) in targets) {
                val url = links.getOrPut(owner) {
                    val key = "hq-comment://pick/" + (parts.size + 1)
                    val words = grouped.getValue(owner).toString().replace(whitespace, " ").trim()
                    val cut = words.take(240).dropLastWhile(Char::isHighSurrogate)
                    parts[key] = PagePart(kinds[owner.tagName()] ?: "Text", cut, path(owner))
                    key
                }
                val link = Element("a").attr("href", url).attr("class", "hq-comment-target")
                node.before(link)
                link.appendChild(node)
            }
            if (parts.isEmpty()) return null
            doc.head().appendElement("style").appendText(
                "a.hq-comment-target{color:inherit!important;text-decoration:underline dotted #3086dd!important;" +
                    "text-underline-offset:3px}a.hq-comment-target:focus,a.hq-comment-target:active{" +
                    "outline:2px solid #3086dd!important;outline-offset:2px;background:#3086dd26!important}"
            )
            return PageComments(doc.outerHtml(), parts)
        }
    }
}
