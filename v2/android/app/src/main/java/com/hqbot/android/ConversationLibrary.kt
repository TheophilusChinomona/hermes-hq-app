package com.hqbot.android

import com.hqbot.android.weblinks.WebLinkSource
import com.hqbot.android.weblinks.WebLinks
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

/** Only already loaded, settled chat messages are eligible. Never fetch a title, follow
 * a URL or load an older page as a side effect of opening Library or filtering it. */
internal fun Bubble.inLibrary() = role in setOf("user", "assistant") && !partial && !commentary && !failed &&
    !decisionOnly && !protectedTurn && !missingResult && toolOutput == null

/** A bookmark opens the exact text. Keep just its first nonempty line in the index. */
internal fun String.bookmarkPreview(): String {
    val content = trim()
    val first = content.lineSequence().first().trimEnd()
    val prefix = first.take(88).dropLastWhile { it.isHighSurrogate() }.trimEnd()
    return if (prefix.length < content.length) prefix + "…" else content
}

internal data class ConversationLink(val row: Bubble, val destination: String, val title: String, val host: String) {
    override fun toString() = "ConversationLink($host)"
    fun matches(term: String) = title.contains(term, true) || host.contains(term, true)
}

internal data class ConversationLibrary(
    val bookmarks: List<Bubble>, val links: List<ConversationLink>, val attachments: List<ChatMedia>,
) {
    fun search(query: String): ConversationLibrary {
        val term = query.trim()
        if (term.isBlank()) return this
        return ConversationLibrary(
            bookmarks.filter { it.libraryText().contains(term, true) },
            links.filter { it.matches(term) },
            attachments.filter { it.name.contains(term, true) || it.path.contains(term, true) },
        )
    }
}

internal fun Bubble.libraryText() = memoPresentation()?.copyText ?: text

internal fun savedInThread(thread: String, row: Bubble, saved: JSONObject): Boolean {
    if (!row.inLibrary()) return false
    val text = row.libraryText()
    // A regenerated answer can occupy the old row. Never let it borrow the
    // original message's saved flag or remove that earlier saved copy.
    return text.isNotBlank() && saved.opt(thread + "/" + row.key) == text
}

internal suspend fun conversationLibrary(
    thread: String, rows: List<Bubble>, saved: JSONObject, allowLinks: Boolean,
): ConversationLibrary {
    val links = linkedMapOf<String, ConversationLink>()
    val bookmarks = mutableListOf<Bubble>()
    val media = linkedSetOf<ChatMedia>()
    for (row in rows) {
        currentCoroutineContext().ensureActive()
        // A tool result can have an inspected file even when the step is hidden
        // from the transcript. Do not treat its technical text as a public reply.
        if (!row.partial && !row.protectedTurn && !row.decisionOnly) media += row.media
        if (!row.inLibrary()) continue
        if (savedInThread(thread, row, saved)) bookmarks += row
        if (!allowLinks || !row.text.contains("https://", ignoreCase = true)) continue
        val source = if (row.role == "user") WebLinkSource.UserMessage else WebLinkSource.CompletedReply
        for (link in WebLinks.parse(row.text, source)) {
            if (!link.url.startsWith("https://", ignoreCase = true)) continue
            val target = webLocation(link.url) ?: continue
            val visible = link.inlineText.ifBlank { link.host }
            links.putIfAbsent(target, ConversationLink(row, target, visible.take(250), link.host))
        }
    }
    return ConversationLibrary(bookmarks, links.values.toList(), media.toList().asReversed())
}
