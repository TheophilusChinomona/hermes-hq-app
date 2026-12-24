package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChatMediaTest {
    private val ref = ThreadRef("ivy", "stored id", "Sample")

    @Test fun gatewayPathsBindToTheOriginalConversation() {
        val message = hydrateMedia("@file:/studio/Hand drawn.pdf\n@image:/studio/board.jpg\n@folder:/studio/layouts\n\nPlease review.", obj())
        assertEquals("Please review.", message.text)
        assertEquals(listOf("application/pdf", "image/jpeg", "inode/directory"), message.media.map { it.mime })
        assertEquals("/api/fs/download?path=%2Fstudio%2FHand%20drawn.pdf&session_id=stored%20id", message.media.first().endpoint(ref))
        assertThrows(GatewayError::class.java) { message.media.last().endpoint(ref) }
        assertThrows(GatewayError::class.java) { message.media.first().endpoint(ref.copy(sid = "")) }
    }

    @Test fun duplicateReferencesDoNotProduceRepeatedTiles() {
        val file = "/studio/mockup.png"
        val row = obj("role" to "user", "content" to "MEDIA: $file\n[Image attached at: $file]\n$IMAGE_QUESTION",
            "attachments" to JSONArray().put(obj("name" to "Plan.png", "path" to file)))
        val parsed = Bubble.parse(row, 3)!!
        assertEquals("", parsed.text)
        assertEquals("Plan.png", parsed.media.single().name)
        assertEquals(parsed.media, Bubble.parse(parsed.json(), 3)!!.media)
    }

    @Test fun codeAndQuotedReferencesStayText() {
        val source = "~~~txt\n@file:/studio/report.pdf\n~~~\n    @image:/studio/a.jpg\n> MEDIA:/studio/file.pdf\nA @file:/studio/b.txt"
        assertEquals(MediaContent(source, emptyList()), hydrateMedia(source, obj()))
    }

    @Test fun unsafeOrAmbiguousNamesStayText() {
        for (token in listOf("content://test/sample", "/studio/../chat", "//server/name", "/home/.ssh/hidden", "http://example.test",
            "https://name@example.test", "data:text/html;base64,SGk=", "data:image/png;base64,**", "relative.jpg", "javascript:alert(1)")) {
            val raw = "@file:$token"
            assertEquals(raw, MediaContent(raw, emptyList()), hydrateMedia(raw, obj()))
        }
    }

    @Test fun remoteLinksRequireReviewAndNeverEnterTheFileClient() {
        val link = hydrateMedia("@url:https://studio.example.test/renders/a.jpg", obj()).media.single()
        assertEquals("studio.example.test", link.name)
        assertEquals("https://studio.example.test/renders/a.jpg", link.website)
        assertNull(link.cached())
        assertThrows(GatewayError::class.java) { link.endpoint(ref) }
        assertFalse(link.toString().contains("studio"))
    }

    @Test fun typedImagesAreDecodedOnlyForTheViewAndAreNotPersisted() {
        val content = JSONArray().put(obj("type" to "text", "text" to "Floor plan"))
            .put(obj("type" to "image", "source" to obj("type" to "base64", "media_type" to "image/png", "data" to "SGk=")))
            .put(obj("type" to "image_url", "image_url" to obj("url" to "data:image/png;base64,SGk=")))
        val parsed = Bubble.parse(obj("role" to "assistant", "content" to content), 1)!!
        assertEquals("Floor plan", parsed.text)
        assertArrayEquals("Hi".toByteArray(), parsed.media.single().decode())
        assertFalse(parsed.json().toString().contains("SGk="))
        assertNull(parsed.media.single().copy(inline = "A").decode())
    }

    @Test fun metadataCannotMaterializeHiddenMessagesOrActions() {
        val content = JSONArray().put(obj("type" to "image", "path" to "/studio/a.png"))
        val row = obj("role" to "assistant", "content" to content, "display_kind" to "hidden")
        assertNull(Bubble.parse(row, 1))
        val tool = Bubble("t", "tool", "@file:/studio/file.pdf")
        assertSame(tool, tool.withMedia(row))
        val hidden = Bubble("a", "assistant", "MEDIA:/studio/partial.pdf", partial = true)
        assertSame(hidden, hidden.withMedia(row))
    }

    @Test fun streamingFinalizesMediaOnlyAfterComplete() {
        val next = ChatSnapshot(ref, "active").consume(GatewayEvent("message.delta", "active",
            obj("text" to "MEDIA:/studio/finish.png")))
        assertTrue(next.rows.single().media.isEmpty())
        val done = next.consume(GatewayEvent("message.complete", "active", obj("text" to "MEDIA:/studio/finish.png")))
        assertEquals("finish.png", done.rows.single().media.single().name)
        assertEquals("", done.rows.single().text)
    }

    @Test fun boundedHydrationPreservesOverflowInTheMessage() {
        val text = (1..20).joinToString("\n") { "@file:/studio/$it.md" }
        val view = hydrateMedia(text, JSONObject())
        assertEquals(CHAT_FILE_COUNT, view.media.size)
        assertEquals(20 - CHAT_FILE_COUNT, view.text.lines().size)
        assertTrue(view.text.endsWith("20.md"))
    }

    @Test fun samplePreviewsAreIsolatedPerChatAndNotCached() {
        val sample = SampleWorkspace()
        val file = FileContent(Picked("photo", "floor.png", "image/png", 3), byteArrayOf(4, 5, 6))
        sample.rememberFile(ref.key, file)
        assertThrows(GatewayError::class.java) { sample.uploaded("other", "photo") }
        assertArrayEquals(file.data, sample.uploaded(ref.key, "photo"))
        assertNull(ChatMedia(file.pick.name, file.pick.mime, sampleFile = file.pick.id).cached())
    }
}
