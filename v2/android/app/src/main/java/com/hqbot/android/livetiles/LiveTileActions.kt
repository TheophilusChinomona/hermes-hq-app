package com.hqbot.android.livetiles

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.jsoup.Jsoup
import org.jsoup.nodes.Document

internal sealed interface TileIntent {
    data object Refresh : TileIntent
    data class Draft(val text: String) : TileIntent {
        override fun toString() = "Draft"
    }
}

internal data class TileControl(val label: String, val intent: TileIntent)

// Recognize a *single literal* in the desktop tileIntent grammar. Nothing is evaluated.
private val literalCall = Regex(
    """(?i)\s*(?:return\s+)?(?:window\.)?hermes\.(send|refresh)\(\s*(?:(["'])(.*?)\2)?\s*\)\s*;?\s*"""
)
private val forbidden = Regex(
    """(?i)^(?:/|\[(?:hermes\s+hq\b|system(?:\s+note)?\s*[:\]]|runtime\s+note\s*:|tool(?:\s+result)?\s*:|developer\s*:|assistant\s*:))"""
)
private val attachment = Regex("""(?i)(?:^|[\s\p{Z}])@(?:file|image|folder|url):""")
private val invisible = Regex("""[\p{Cf}\p{Cs}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\ufffd]""")

internal fun tileIntent(attribute: String?, handler: String?): TileIntent? {
    val raw = if (attribute != null) attribute else {
        if (handler == null || handler.length > 2048) return null
        val call = literalCall.matchEntire(handler) ?: return null
        val (method, quote, value) = call.destructured
        if (method.equals("refresh", true)) return if (quote.isEmpty()) TileIntent.Refresh else null
        if (quote.isEmpty() || quote in value || '\\' in value) return null
        value
    }
    if (raw.length > 2048 || invisible.containsMatchIn(raw)) return null
    val words = raw.trim()
    if (words.isEmpty() || words.codePointCount(0, words.length) > 500 || sensitive(words)) return null
    for (line in words.split('\n')) {
        if (forbidden.containsMatchIn(line.trimStart()) || attachment.containsMatchIn(line)) return null
    }
    return TileIntent.Draft(words)
}

private val hiddenStyle = Regex("""(?i)(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))""")

/** jsoup parses a local string only. No URL resolution, network, browser or script bridge. */
internal fun parseTileDocument(html: String): Document {
    verify(html.length < PAGE_LIMIT && html.count { it == '<' } <= 20_000)
    return Jsoup.parse(html)
}

internal fun Document.staticBody(): org.jsoup.nodes.Element {
    select("script,style,iframe,frame,object,embed,link,meta,base,template,form,input,select,textarea," +
        "video,audio,source,svg,math,canvas,noscript,[hidden],[inert],[aria-hidden=true]").remove()
    for (node in select("[style]")) if (hiddenStyle.containsMatchIn(node.attr("style"))) node.remove()
    return body()
}

internal fun tileControls(html: String): List<TileControl> {
    val document = parseTileDocument(html)
    // The host renders marked dashboards as native cards. Ignore fallback controls.
    if (document.select("script").any { it.id().equals("hq-tile", ignoreCase = true) }) return emptyList()
    val page = document.staticBody()
    page.select("[disabled],[aria-disabled=true]").remove()
    val controls = mutableListOf<TileControl>()
    for (element in page.select("button,a,[role=button],[data-hermes-send]")) {
        val attribute = if (element.hasAttr("data-hermes-send")) element.attr("data-hermes-send") else null
        val intent = tileIntent(attribute, element.attr("onclick")) ?: continue
        val label = element.attr("aria-label").ifBlank { element.text() }
        controls += TileControl(displayWords(label, 60, "Tile action"), intent)
        if (controls.size == 20) break
    }
    return controls.toList()
}

/**
 * Build on the reader's IO dispatcher, before stripping attributes. Keep the result
 * beside that exact static reading. Never pass a dashboard, historical copy or chat
 * attachment through the approved branch. No page HTML survives in this object.
 */
internal class LiveTilePage private constructor(
    val pin: LiveTilePin,
    val sha256: String,
    val controls: List<TileControl>
) {
    companion object {
        fun from(access: LiveTileAccess, original: ByteArray): LiveTilePage? {
            val pin = (access as? LiveTileAccess.Approved)?.pin ?: return null
            if (!pin.html || !pin.valid()) return null
            return try {
                val html = original.completeText(PAGE_LIMIT)
                val controls = tileControls(html)
                if (controls.isEmpty()) null else LiveTilePage(pin, digest(html), controls)
            } catch (_: IllegalArgumentException) {
                null
            } catch (_: TileProblem) {
                null
            }
        }
    }
}

/**
 * The host must verify its route, original session and any unsent draft before
 * claiming the words. A claim is synchronous, single-use and expires on return
 * from onDraft. Never persist this object or submit it as a chat turn.
 */
internal class ReviewedTileRequest internal constructor(
    val owner: LiveTilePin,
    val fileSha256: String,
    val controlIndex: Int,
    private val text: String,
    private val stillActive: () -> Boolean
) {
    private val open = AtomicBoolean(true)
    internal var claimed = false
        private set

    /** Pass the actual destination identifiers from the host's composer. */
    fun takeDraft(current: LiveTileAccess, accountId: String, profile: String, sessionId: String): String? {
        if (!open.compareAndSet(true, false)) return null
        if (current !is LiveTileAccess.Approved || current.pin != owner || current.readOnly ||
            current.botBusy || owner.sessionId.isEmpty() || accountId != owner.accountId ||
            profile != owner.profile || sessionId != owner.sessionId || !stillActive()) return null
        claimed = true
        return text
    }

    internal fun expire() { open.set(false) }
}

internal class TileActionReview(
    private val session: LiveTileSession,
    val page: LiveTilePage,
    val index: Int
) {
    val control = page.controls[index]
    private val pending = AtomicBoolean(true)
    private val visibility = session.visibility

    fun cancel() { pending.set(false) }

    /** Pass the live reading, not the captured page, in currentPage. Run from the UI scope. */
    suspend fun confirm(
        currentPage: () -> LiveTilePage?,
        onRefresh: (LiveTilePin) -> Unit,
        onDraft: (ReviewedTileRequest) -> Boolean
    ) {
        verify(pending.compareAndSet(true, false), STALE)
        val draft = control.intent as? TileIntent.Draft
        fun checkReading() {
            val access = session.access()
            verify(visibility == session.visibility && access.pin == page.pin && currentPage() === page, STALE)
            if (draft != null) {
                verify(!access.readOnly, READ_ONLY)
                verify(!access.botBusy, BUSY)
                verify(page.pin.sessionId.isNotEmpty(), "This tile has no source chat.")
            }
        }
        session.exclusive {
            checkReading()
            withContext(Dispatchers.IO) {
                session.checkBoard(write = draft != null)
                val live = session.files().original()
                verify(digest(live.text) == page.sha256 && tileControls(live.text).getOrNull(index) == control,
                    "The file changed. Refresh the preview and review the control again.")
                session.checkBoard(write = draft != null)
            }
            session.checkActive(write = draft != null)
            checkReading()
            if (draft == null) {
                onRefresh(page.pin)
            } else {
                val request = ReviewedTileRequest(page.pin, page.sha256, index, draft.text) {
                    try { checkReading(); true } catch (_: TileProblem) { false }
                }
                try {
                    verify(onDraft(request) && request.claimed,
                        "The original chat couldn’t accept this draft. Check the Bot and your unsent work.")
                } finally {
                    request.expire()
                }
            }
        }
    }
}
