package com.hqbot.android

import com.hqbot.android.sharein.Recipient
import com.hqbot.android.sharein.ShareSelection
import org.junit.Assert.*
import org.junit.Test

class IncomingShareTest {
    private val a = Bot("a", "Studio", primaryChat = "desk")
    private val b = Bot("b", "Studio")
    private val desk = ThreadRef("a", "desk", "Studio project", hidden = true, project = "Colors")
    private val sample = ThreadRef("b", "desk", "Review")
    private val bots = listOf(a, b)

    @Test fun duplicateTitlesAndMatchingChatIdsRetainTheirProfileAndDraft() {
        val targets = shareTargets(bots, listOf(desk, sample), emptySet()) { it == sample.key }
        assertEquals(3, targets.size)
        assertEquals(desk, targets.first().thread)
        assertEquals("", targets.first().recipient.chat)
        assertTrue(targets[1].thread.fresh)
        assertEquals(Recipient("b", "Studio", "desk", "Review", true), targets.last().recipient)
    }

    @Test fun visibleBotChatAppearsOnceUnderBothNamesAndHiddenTitlesStayPrivate() {
        fun directory(chat: ThreadRef) = com.hqbot.android.sharein.Destinations(
            shareTargets(listOf(a), listOf(chat), emptySet()) { false }.map { it.recipient })
        val rows = directory(desk.copy(hidden = false))
        val result = rows.search("Studio project").single()
        assertEquals(rows.search("Bot Chat").single(), result)
        assertEquals("", result.recipient.chat)
        assertTrue(directory(desk).search("project").isEmpty())
    }

    @Test fun noAnonymousFallbackForHiddenAmbiguousBusyOrProtectedDestinations() {
        fun targets(bot: Bot, ref: ThreadRef) = shareTargets(listOf(bot), listOf(ref), emptySet()) { false }
        assertTrue(targets(a.copy(hidden = true), desk.copy(hidden = false)).isEmpty())
        assertTrue(targets(a, desk.copy(protected = true)).isEmpty())
        assertTrue(targets(a, desk.copy(archived = true)).isEmpty())
        assertTrue(shareTargets(listOf(a), listOf(desk, desk.copy(title = "New")), emptySet()) { false }.isEmpty())
        assertTrue(shareTargets(listOf(a, a), listOf(desk), emptySet()) { false }.isEmpty())
        assertTrue(shareTargets(listOf(a), listOf(desk), setOf(desk.key)) { false }.isEmpty())
    }

    @Test fun onlyOriginalOrderedFileSelectionsAreValid() {
        val incoming = ShareDraft("", listOf("red", "blue", "green").map { AttachmentSource(it, "image/png") { error("Unexpected read") } })
        fun select(vararg items: Int) = incoming.selected(ShareSelection(Recipient("b", "Studio"), "", items.toList()))
        assertEquals(listOf("red", "green"), select(0, 2).map { it.name })
        assertThrows(IllegalArgumentException::class.java) { select(1, 0) }
        assertThrows(IllegalArgumentException::class.java) { select(0, 0) }
        assertThrows(IllegalArgumentException::class.java) { select(0, 3) }
        assertThrows(IllegalArgumentException::class.java) { select() }
    }

    @Test fun appendingTextOrAWebAddressPreservesQuoteFilesAndOriginalInput() {
        val url = "https://gallery.example/tour"
        val item = Picked("a", "one.png", "image/png", 40)
        val draft = Draft("Brushes", listOf(item), quote = "Bring", links = listOf(url))
        assertEquals(draft, draft.appendingShare(url, emptyList()))
        val more = item.copy(id = "b")
        assertEquals(draft.copy(text = "Brushes\n\nTwo colors", files = listOf(item, more)),
            draft.appendingShare("Two colors", listOf(more)))
        assertEquals(draft.copy(links = listOf(url, url + "/map")), draft.appendingShare(url + "/map", emptyList()))
    }

    @Test fun neverReplaceAnUnresolvedMessageOrTruncateASelection() {
        val item = Picked("a", "one.png", "image/png", 40)
        assertThrows(IllegalStateException::class.java) { Draft(uncertain = true).appendingShare("Edit", emptyList()) }
        assertThrows(IllegalStateException::class.java) {
            Draft(files = List(CHAT_FILE_COUNT) { item }).appendingShare("Edit", listOf(item))
        }
        assertThrows(GatewayError::class.java) {
            Draft("a".repeat(com.hqbot.android.sharein.MAX_TEXT)).appendingShare("Edit", emptyList())
        }
    }
}
