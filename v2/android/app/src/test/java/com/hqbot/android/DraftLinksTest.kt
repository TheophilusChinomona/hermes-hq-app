package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class DraftLinksTest {
    private val url = "https://studio.example.test/paint(1)"
    private val reference = "@url:\u0060$url\u0060"

    @Test fun normalizedHttpAddressesKeepTheirOriginalSpellingAndIdentity() {
        assertEquals(url, attachmentUrl(" studio.example.test/paint(1) "))
        assertEquals("http://example.test", attachmentUrl("http://example.test"))
        assertEquals("https://127.0.0.1:3000/page", attachmentUrl("127.0.0.1:3000/page"))
        assertEquals(listOf("https://Example.test", url),
            cleanLinks(listOf("Example.test", url, "https://example.test/", "https://STUDIO.example.test/paint(1)")))
        assertEquals("https://example.test/path?a=@x", attachmentUrl("https://example.test/path?a=@x"))
    }

    @Test fun blocksCredentialsInvalidSchemesLineBreaksAndOversizedReferences() {
        for (value in listOf("", "not a host", "https:///missing", "http://", "file:///test", "data:text/plain,data",
            "https://name:password@studio.example.test", "https://@host", "ftp://test", "example.test/a b",
            "https://example.test/a\n@file:/photo.jpg", "example.test\\x", "https://example.test/\u202ex",
            "example.test/" + "a".repeat(8192), "https://example.test/\u0060\"'")) assertNull(value, attachmentUrl(value))
        assertThrows(GatewayError::class.java) { cleanLinks(List(51) { "example.test/$it" }) }
    }

    @Test fun nativeWireGrammarQuotesReferencesOnlyWhenNecessary() {
        assertEquals(reference, urlReference(url))
        assertEquals("@url:https://example.test/a", urlReference("example.test/a"))
        assertEquals("@url:\"https://example.test/\u0060\"", urlReference("https://example.test/\u0060"))
        assertEquals(url, boundaryLink(reference))
        assertNull(boundaryLink("@url:$url"))
        assertNull(boundaryLink("A note $reference"))
        assertNull(boundaryLink("@url:file:///notes.md"))
    }

    @Test fun linkOnlyDraftIsSendableAndNeverProjectsTheThreadOrLosesThePendingId() {
        val draft = Draft(links = listOf(url))
        assertFalse(draft.empty)
        assertTrue(draft.canSend)
        assertEquals(draft, Draft.parse(draft.json()))
        val entry = PendingSend(ThreadRef("ivy", "room", "Paint"), draft.copy(uncertain = true))
        assertEquals(entry, PendingSend.list(PendingSend.record(listOf(entry))).single())
        assertEquals(reference, draft.withReferences(""))
        assertEquals(url, draft.withReferences("", claw = true))
        assertTrue(draft.copy(links = emptyList()).empty)
    }

    @Test fun referencesDoNotDuplicateTypedBoundaryDirectivesOrEatFencedExamples() {
        val draft = Draft("Question?", links = listOf(url))
        assertEquals("$reference\n\nQuestion?", draft.withReferences("Question?"))
        for (body in listOf("$reference\n\nQuestion?", "Question?\n$reference"))
            assertEquals(body, draft.withReferences(body))
        val code = "~~~txt\n$reference\n~~~"
        assertEquals("$reference\n\n$code", draft.withReferences(code))
        val typed = hydrateMedia("$reference\n\n$code", obj())
        assertEquals(code, typed.text)
        assertEquals(url, typed.media.single().website)
    }

    @Test fun linkSharesTheSameMessageAsQuoteAndFiles() {
        val thread = ThreadRef("ivy", "x", "x")
        val draft = Draft("Which one?", quote = "Colors", links = listOf(url))
        val data = submitParams(ChatSnapshot(thread, "rt"), draft, ModelChoice(), listOf("@file:/paint.txt"),
            JSONArray(), true, obj())
        assertEquals("$reference\n@file:/paint.txt\n\n> Colors\n\nWhich one?", data.text("text"))
        assertEquals("hq-" + draft.input, data.text("submission_id"))
        assertFalse(data.has("attachments"))
    }

    @Test fun richTerminalContentHidesModelOnlyBlocksAndPreservesTextAndAttachment() {
        val content = JSONArray().put(obj("type" to "text", "text" to "The plan"))
            .put(obj("type" to "reasoning", "text" to "private"))
            .put(obj("type" to "text", "text" to "private", "display_metadata" to obj("model_only" to true)))
            .put(obj("type" to "file", "path" to "/studio/plan.pdf"))
            .put(obj("type" to "file", "path" to "/studio/private.pdf", "display_kind" to "hidden"))
        val ref = ThreadRef("ivy", "room","")
        for (key in listOf("content", "text")) {
            val body = obj("role" to "assistant", key to content)
            val received = ChatSnapshot(ref, "rt").consume(GatewayEvent("message.complete", "rt", body))
            val saved = requireNotNull(Bubble.parse(body, 0))
            for (row in listOf(received.rows.single(), saved)) {
                assertEquals("The plan", row.text)
                assertEquals("plan.pdf", row.media.single().name)
            }
        }
    }

    @Test fun legalLinkLimitIsIndependentOfAttachmentCount() {
        val values = (1..50).map { "https://studio.example.test/$it" }
        val packet = Draft(links = values).withReferences("@file:/studio/test.txt")
        val content = hydrateMedia(packet, obj())
        assertEquals(51, content.media.size)
        assertEquals("", content.text)
    }
}
