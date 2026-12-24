package com.hqbot.android.library

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TileEmailTest {
    private fun item(id: String = "mail/id-42=", subject: String = "Studio visit") =
        json("label" to "Sample Sender", "value" to subject, "id" to id)
    private fun card() = json("title" to "Inbox", "kind" to "list", "selection" to "email",
        "mailbox" to "art+sample@example.test", "items" to jsonArray(listOf(item(), item("two", ""))))
    private fun read(source: JSONObject) = Dashboards.parse(source.toString())
    private fun invalid(source: JSONObject) {
        assertThrows(IllegalArgumentException::class.java) { read(source) }
    }

    @Test fun emailIsAlwaysAnExplicitListWithItsExactMailbox() {
        val mail = read(card()).cards.single()
        assertEquals("art+sample@example.test", mail.mailbox)
        assertEquals("(No subject)", mail.items.last().value)
        assertEquals("mail/id-42=", mail.items.first().messageId)
        val empty = read(card().put("items", JSONArray())).cards.single()
        assertEquals("No emails", empty.summary)
        for (kind in listOf("status", "text", "chart")) invalid(card().put("kind", kind))
        invalid(card().put("selection", "files"))
        invalid(card().put("selection", JSONObject.NULL))
        invalid(card().put("items", jsonArray(listOf(item(), item()))))
        invalid(card().put("items", jsonArray(List(25) { item("msg-$it") })))
        invalid(card().put("items", jsonArray(listOf(item().put("value", 3)))))
        invalid(card().put("items", jsonArray(listOf(item(subject = "a".repeat(301))))))
    }

    @Test fun opaqueIdentifiersAreNeverTrimmedOrInferred() {
        for (ref in listOf(" leading", "space ", "x\ny", "", "a b", "@FILE:/tmp", "@url:abc", "®", "A".repeat(513))) {
            invalid(card().put("mailbox", ref))
            invalid(card().put("items", jsonArray(listOf(item(ref)))))
        }
        invalid(card().put("items", jsonArray(listOf(item().apply { remove("id") }))))
        val passive = read(card().put("items", jsonArray(listOf(item()))).apply { remove("selection") }).cards.single()
        assertEquals("", passive.mailbox)
        assertTrue(passive.items.all { it.messageId.isEmpty() })
    }

    @Test fun neverCopiesRowTextAndPreservesTheProviderOrderForIndividualMessages() {
        val doc = read(card().put("items", jsonArray(listOf(item("A", "untrusted text"), item("B"), item("C")))))
        val next = TileEmail().toggle(0, "C").toggle(0, "A").copy(action = MailAction.Trash)
        assertEquals("""Move the selected emails to Trash. Never permanently delete them.
Mailbox: art+sample@example.test
Message IDs: ["A","C"]
Act only on these exact messages in this mailbox, never entire threads. If any ID, mailbox or destination is unclear, stop and ask me first.""", next.draft(doc))
        assertEquals(next, next.toggle(1, "B"))
        assertNull(next.draft(read(card())))
        assertEquals(TileEmail(), next.toggle(0, "A").toggle(0, "C"))
    }

    @Test fun filingRequiresOneReviewedExistingLabel() {
        val doc = read(card())
        val next = TileEmail().toggle(0, "two").copy(action = MailAction.File)
        for (name in listOf("", " ", "\u2028", "sample\nnotes", "a".repeat(121), "Studio @image:test", "x\u200fy")) {
            assertNull(next.copy(folder = name).draft(doc))
        }
        assertTrue(next.copy(folder = "  May/\"Studio\"  ").draft(doc)!!.startsWith(
            "File the selected emails in the existing folder or label \"May/\\\"Studio\\\"\"."))
        assertNull(next.copy(action = null).draft(doc))
    }

    @Test fun creationAndRefreshOnlyRequestReadingMail() {
        val prompt = tileRequest("Review the studio inbox", "email", TileSize.entries.first())
        assertTrue(prompt.contains("Use one selectable email list."))
        assertTrue(prompt.contains("never modify mail"))
        assertTrue(prompt.contains("never a thread ID"))
    }
}
