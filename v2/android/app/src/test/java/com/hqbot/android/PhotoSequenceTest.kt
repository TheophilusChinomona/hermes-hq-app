package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class PhotoSequenceTest {
    private val image = ChatMedia("studio.png", "image/png", "/studio.png")
    private val other = image.copy(path = "/new/studio.png")
    private val note = ChatMedia("Studio.pdf", "application/pdf", "/Studio.pdf")
    private val third = ChatMedia("scene.webp", "image/webp", "/scene.webp")
    private fun row(key: String, vararg items: ChatMedia) = Bubble(key, "assistant", "", media = items.toList())

    @Test fun onlyTheTappedMessageContributesPhotosAndOriginalSlotsArePreserved() {
        val rows = listOf(row("a", other, image), row("b", image.copy(), note, other, third), row("c", third))
        val selected = messageAttachment("chat", rows, other, "b", 2)!!
        val gallery = selected.sequence(rows, emptyList())!!
        assertEquals(1, gallery.index)
        assertEquals(listOf(0, 2, 3), gallery.photos.map { it.slot })
        assertTrue(gallery.photos.all { it.message == "b" && it.chatKey == "chat" })
        assertEquals(image, gallery.neighbor(-1)?.item)
        assertEquals(third, gallery.neighbor(1)?.item)
        assertNull(gallery.neighbor(0))
        assertNull(gallery.neighbor(Int.MAX_VALUE))
        assertNull(gallery.neighbor(1)!!.sequence(rows, emptyList())!!.neighbor(1))
    }

    @Test fun anEditedOrRemovedRowCannotBorrowTheSameFileFromAnotherMessage() {
        val rows = listOf(row("a", image), row("b", image, other))
        val pointer = messageAttachment("one", rows, image, "b", 0)!!
        assertFalse(pointer.available(rows.take(1), emptyList()))
        assertFalse(pointer.available(rows.take(1) + row("b", other, image), emptyList()))
        assertNull(pointer.sequence(rows.take(1), emptyList()))
        assertNull(messageAttachment("one", rows, image.copy()))
        assertNull(messageAttachment("one", rows, image, "b", 1))
    }

    @Test fun identicalPhotosHaveSeparatePositionsEvenWithinOneBubble() {
        val rows = listOf(row("r", image, other, image))
        val pointer = messageAttachment("one", rows, image, "r", 2)!!
        assertEquals(2, pointer.sequence(rows, emptyList())!!.index)
        assertEquals(1, pointer.sequence(rows, emptyList())!!.neighbor(-1)?.slot)
    }

    @Test fun inspectorPrefersTheOriginalObjectAndSkipsFoldersPagesAndText() {
        val clicked = image.copy()
        val rows = listOf(row("a", image), row("b", clicked, image.copy(folder = true),
            image.copy(website = "https://studio.example"), note, image.copy(mime = "text/plain")))
        val pointer = messageAttachment("chat", rows, clicked)!!
        assertEquals("b", pointer.message)
        assertNull(pointer.sequence(rows, emptyList()))
        assertNull(messageAttachment("chat", rows, note)!!.sequence(rows, emptyList()))
    }

    @Test fun draftPagingIgnoresPostedPhotosAndCannotReopenRemovedCopies() {
        val picks = listOf(image, note, image, third).mapIndexed { i, item ->
            Picked("id-" + i, item.name, item.mime, 100)
        }
        val rows = listOf(row("a", image, third))
        val cursor = MediaPointer("chat", ChatMedia(image.name, image.mime), picks[2])
        val gallery = cursor.sequence(rows, picks)!!
        assertEquals(3, gallery.photos.size)
        assertEquals(1, gallery.index)
        assertEquals(picks[0], gallery.neighbor(-1)?.local)
        assertEquals(picks[3], gallery.neighbor(1)?.local)
        assertFalse(cursor.available(rows, picks - picks[2]))
        assertNull(cursor.sequence(rows, picks - picks[2]))
    }
}
