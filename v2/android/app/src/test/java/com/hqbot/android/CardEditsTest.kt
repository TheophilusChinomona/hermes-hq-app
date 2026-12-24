package com.hqbot.android

import com.hqbot.android.communications.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CardEditsTest {
    private val edit = "A revised note for the studio.\nCollect it on Tuesday."
    private fun message(
        scope: CommunicationScope = studio,
        source: String = "note",
        data: JSONObject = draft(),
    ) = parseCommunication(scope, "reply", source, "draft_message", data)

    @Test fun aReopenedChatRecoversOnlyTheChangedBody() {
        val card = message()
        val book = CardEdits.decode(null)
        assertTrue(book.change(card, edit))
        val record = book.json().toString()
        for (word in listOf("#demo", "Slack", "fictional-studio", "The fictional draft", "approve", "send"))
            assertFalse(record.contains(word))
        val reopened = message(studio.copy(runtimeSessionId = "another-runtime", generation = 8))
        val restored = CardEdits.decode(JSONObject(record)).read(reopened)
        assertEquals(edit, restored)
        val memory = CommunicationMemory()
        memory.restoreEdit(reopened, restored!!)
        assertEquals(edit, memory.saved(reopened)!!.entries["send"])
        assertNull(memory.saved(reopened)!!.selected)
        assertNull(memory.receipt(reopened))
    }

    @Test fun senderRecipientTextSourceAndChatMustAllMatch() {
        val book = CardEdits.decode(null)
        assertTrue(book.change(message(), edit))
        for (other in listOf(message(studio.copy(accountId = "second")), message(studio.copy(profile = "wren")),
            message(studio.copy(sessionId = "gallery")), message(source = "other"),
            message(data = draft("A new body")), message(data = draft().put("to", "#other")),
            message(data = draft().put("from", "Ivy")))) assertNull(book.read(other))
    }

    @Test fun privateRepliesAndIneligibleCardsNeverBecomeDraftRecords() {
        val book = CardEdits.decode(null)
        assertFalse(book.change(card("ask_to_act", question()), edit))
        assertFalse(book.change(message(studio.copy(demo = true)), edit))
        assertFalse(book.change(message(), "a".repeat(20_001)))
        assertFalse(book.change(message(), message().content.body))
        assertNull(book.json())
    }

    @Test fun newestHundredSurviveIncludingAnUpdatedOlderDraft() {
        val book = CardEdits.decode(null)
        val cards = (1..101).map { message(source = "letter-$it") }
        for (i in 0..99) assertTrue(book.change(cards[i], "Sample $i"))
        assertTrue(book.change(cards.first(), edit))
        assertTrue(book.change(cards.last(), "Another note"))
        val restored = CardEdits.decode(book.json())
        assertEquals(edit, restored.read(cards.first()))
        assertNull(restored.read(cards[1]))
        assertEquals("Another note", restored.read(cards.last()))
        assertEquals(100, restored.json()!!.getJSONArray("edits").length())
    }

    @Test fun onlyMatchingResetsAndReceiptsRetireTheSavedEdit() {
        val book = CardEdits.decode(null)
        val card = message()
        book.change(card, edit)
        assertFalse(book.change(message(data = draft("New edition")), null))
        val memory = CommunicationMemory { c, body -> book.change(c, body) }
        memory.restoreEdit(card, book.read(card)!!)
        val generation = memory.generation()
        memory.observe(card, CommunicationReceipt("", "", CommunicationStatus.ACCEPTED, "Accepted"), generation)
        assertNull(memory.saved(card))
        assertNull(book.json())
        book.change(card, edit)
        assertTrue(book.change(card, card.content.body))
        assertNull(book.json())
    }

    @Test fun clearingAChatOrBotKeepsOtherConversations() {
        val a = message()
        val b = message(studio.copy(sessionId = "second"))
        val c = message(studio.copy(profile = "sage"))
        val book = CardEdits.decode(null)
        for (item in listOf(a, b, c)) book.change(item, edit)
        assertTrue(book.removeChat(threadKey("ivy", "studio")))
        assertNull(book.read(a))
        assertEquals(edit, book.read(b))
        assertTrue(book.removeProfile("ivy"))
        assertNull(book.read(b))
        assertEquals(edit, book.read(c))
    }

    @Test fun malformedDataAndLateReadsCannotReplaceCurrentWork() {
        val card = message()
        val malformed = obj("edits" to array(obj("id" to card.address, "words" to true), obj("words" to edit)))
        assertNull(CardEdits.decode(malformed).json())
        val memory = CommunicationMemory()
        memory.update(card, memory.generation()) { it.copy(selected = "send", entries = mapOf("send" to "Current note")) }
        memory.restoreEdit(card, edit)
        assertEquals("Current note", memory.saved(card)!!.entries["send"])
    }
}
