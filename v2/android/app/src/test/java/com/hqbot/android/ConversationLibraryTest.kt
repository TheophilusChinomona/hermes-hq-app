package com.hqbot.android

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ConversationLibraryTest {
    @Test fun bookmarkIndexKeepsAReadablePreviewAndTheFullTextStillMatchesSearch() = runBlocking {
        val whole = "   Summer notes  \n\nThe sign is around the corner."
        val saved = note.copy(text = whole)
        val index = conversationLibrary(chat, listOf(saved), obj(chat + "/" + note.key to whole), true)
        assertEquals("Summer notes…", whole.bookmarkPreview())
        assertEquals(whole, index.search("corner").bookmarks.single().text)
        assertEquals("Hello", " Hello ".bookmarkPreview())
        assertEquals("x".repeat(87) + "…", ("x".repeat(87) + "🪴").bookmarkPreview())
    }

    private val chat = threadKey("ivy", "folio")
    private val note = Bubble("reply", "assistant", "Here are the [paint swatches](https://gallery.example/spring).")
    private val stored = obj(chat + "/" + note.key to note.text)
    private val url = "https://gallery.example/spring"

    @Test fun indexesSettledPublicRepliesInOrderAndDoesNotDuplicateLinks() = runBlocking {
        val other = Bubble("second", "user", "Compare with https://gallery.example/summer and " + url)
        val index = conversationLibrary(chat, listOf(note, other), stored, true)
        assertEquals(listOf(note), index.bookmarks)
        assertEquals(listOf(url, "https://gallery.example/summer"), index.links.map { it.destination })
        assertEquals("paint swatches", index.links.first().title)
        assertSame(note, index.links.first().row)
        assertEquals(1, index.search("  SwatCHes  ").links.size)
        assertEquals(2, index.search("gallery.example").links.size)
        assertEquals(0, index.search("catalog").bookmarks.size)
    }

    @Test fun skipsIncompleteTechnicalAndProtectedRows() = runBlocking {
        val rows = listOf(note.copy(partial = true), note.copy(failed = true), note.copy(protectedTurn = true),
            note.copy(decisionOnly = true), note.copy(commentary = true), note.copy(missingResult = true),
            note.copy(role = "reasoning"), note.copy(role = "system"), note.copy(role = "tool"))
        val index = conversationLibrary(chat, rows, stored, true)
        assertTrue(index.bookmarks.isEmpty())
        assertTrue(index.links.isEmpty())
    }

    @Test fun onlyTheSavedCopyInThisExactChatIsBookmarked() = runBlocking {
        val revised = note.copy(text = "replacement")
        assertTrue(savedInThread(chat, note, stored))
        assertFalse(savedInThread(chat, revised, stored))
        assertFalse(savedInThread(threadKey("maple", "folio"), note, stored))
        assertFalse(savedInThread(threadKey("ivy", "other"), note, stored))
        assertFalse(savedInThread(chat, note, JSONObject()))
        assertTrue(conversationLibrary(chat, listOf(revised), stored, true).bookmarks.isEmpty())
    }

    @Test fun codeInsecureAddressesAndUserInfoDoNotCreateDestinations() = runBlocking {
        val unsafe = note.copy(text = "http://gallery.example/a\n\nhttps://name@site.example/b\n\n" +
            "`https://gallery.example/code`\n\n```\nhttps://gallery.example/fence\n```")
        assertTrue(conversationLibrary(chat, listOf(unsafe), stored, true).links.isEmpty())
        val off = conversationLibrary(chat, listOf(note), stored, false)
        assertTrue(off.links.isEmpty())
        assertEquals(listOf(note), off.bookmarks)
    }

    @Test fun keepsQueryInReviewOnly() = runBlocking {
        val words = "https://gallery.example/spring?notes=sage#paint"
        val index = conversationLibrary(chat, listOf(note.copy(text = words)), stored, true)
        val link = index.links.single()
        assertEquals(words, link.destination)
        assertFalse(link.title.contains("sage"))
        assertFalse(link.toString().contains("sage"))
        assertTrue(index.search("sage").links.isEmpty())
    }

    @Test fun keepsInspectedFilesWithoutIndexingTheToolText() = runBlocking {
        val file = ChatMedia("Studio.txt", "text/plain", path = "notes/Studio.txt")
        val result = note.copy(role = "tool", media = listOf(file))
        val index = conversationLibrary(chat, listOf(result, result), stored, true)
        assertTrue(index.links.isEmpty())
        assertEquals(listOf(file), index.search("STUDIO").attachments)
        assertTrue(index.search("tiles").attachments.isEmpty())
    }
}
