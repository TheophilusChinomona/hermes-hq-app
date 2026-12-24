package com.hqbot.android.botsections

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class BotSectionsTest {
    private val work = UserSection("sec-work", "Work")
    private val lab = UserSection("sec-lab", "Lab")
    private val empty = UserSection("sec-empty", "Empty")

    private fun bot(key: String, id: String = "", name: String = "", pinned: Boolean = false) =
        SectionBot(key, key.uppercase(), id, name, pinned)

    @Test fun preservesUserOrderEmptyRowsAndIncomingMemberOrder() {
        val bots = listOf(
            bot("wren", work.id, "Workshop"),
            bot("otto", "", "Lab"),
            bot("ivy", work.id, "Workshop", pinned = true),
            bot("juno", lab.id, "Lab"),
            bot("herald", empty.id),
            bot("quill", "unknown"),
            bot("orbit", PINNED_SECTION, "Pinned", pinned = true),
            bot("star", "unassigned", "Unassigned"),
            bot("dust"),
        )
        val doc = SectionBook("demo-a", records = listOf(empty, work, UserSection("inbox", "Inbox"))).json()
        val before = doc.toString()
        assertEquals(
            listOf(
                SectionRow(empty.id, "Empty", listOf("herald")),
                SectionRow(work.id, "Workshop", listOf("wren", "ivy")),
                SectionRow("inbox", "Inbox", emptyList()),
                SectionRow(lab.id, "Lab", listOf("otto", "juno")),
                SectionRow("", "Unassigned", listOf("quill", "orbit", "star", "dust")),
            ),
            botSections(bots, doc),
        )
        assertEquals(before, doc.toString())
        assertEquals(listOf(SectionRow("", "Unassigned", emptyList())), botSections(emptyList(), JSONObject()))
    }

    @Test fun adoptedSectionsPersistLocallyAndSplitRenamesKeepTheLocalLabel() {
        val bots = listOf(bot("ivy", work.id, work.name), bot("wren", work.id, work.name))
        val adopted = adoptBotSections(bots, JSONObject(), "demo-a")
        assertSame(adopted, adoptBotSections(bots, adopted, "demo-a"))
        assertEquals(SectionRow(work.id, "Work", emptyList()), botSections(emptyList(), adopted).first())
        val split = listOf(bots.first().copy(sectionName = "Studio"), bots.last().copy(sectionName = "Desk"))
        assertEquals("Work", botSections(split, adopted).first().name)
        val renamed = adoptBotSections(bots.map { it.copy(sectionName = "Studio") }, adopted, "demo-a")
        assertEquals("Studio", botSections(emptyList(), renamed).first().name)
        assertNull(SectionBook.read(renamed).scoped("demo-b", false))
        assertNull(SectionBook.read(renamed).scoped("demo-a", true))
        assertSame(renamed, adoptBotSections(bots, renamed, "demo-b"))
        assertEquals(1, botSections(emptyList(), JSONObject()).size)
    }

    @Test fun nameOnlyRecordsAreStableAndDistinctExplicitIdsRemainSeparate() {
        val legacy = listOf(bot("ivy", name = " Studio "), bot("wren", name = "studio"))
        val first = botSections(legacy, JSONObject()).first()
        assertTrue(first.id.isNotBlank())
        assertEquals(listOf("ivy", "wren"), first.members)
        assertEquals(first.id, botSections(legacy.reversed(), JSONObject()).first().id)
        val adopted = adoptBotSections(legacy, JSONObject(), "demo-a")
        val upgraded = botSections(legacy + bot("otto", "sec-studio", "Studio"), adopted)
        assertEquals(listOf("sec-studio", ""), upgraded.map { it.id })
        assertEquals(listOf("ivy", "wren", "otto"), upgraded.first().members)
        val real = listOf(bot("wren", "a", "Studio"), bot("ivy", "b", "Studio"))
        val rows = botSections(real + bot("otto", name = "Studio"), JSONObject())
        assertEquals(listOf("a", "b", ""), rows.map { it.id })
        assertEquals(listOf("otto"), rows.last().members)
        assertEquals(listOf("wren"), rows.first().members)
    }

    @Test fun tombstoneBlocksBothStaleFormatsAndUndoRestoresPosition() {
        val book = SectionBook("demo-a", records = listOf(lab, work, empty))
        val bots = listOf(bot("ivy", work.id, "Work"), bot("otto", name = "work"))
        val deleted = book.remove(work)
        assertEquals(listOf("ivy", "otto"), botSections(bots, deleted.json()).last().members)
        assertEquals(listOf(lab.id, empty.id, ""), botSections(bots, deleted.json()).map { it.id })
        val recovered = SectionBook.read(deleted.json()).restore(work, 1)
        assertEquals(book, recovered)
        assertEquals(listOf("ivy", "otto"), recovered.layout(bots).rows[1].members)
        val newWork = bot("juno", "sec-new", "Work")
        assertEquals("sec-new", botSections(listOf(newWork), deleted.json())[2].id)
        val stillStale = adoptBotSections(bots, deleted.json(), "demo-a")
        assertTrue(work.id in SectionBook.read(stillStale).tombstones)
        val settled = adoptBotSections(listOf(bot("ivy"), bot("otto")), stillStale, "demo-a")
        assertTrue(SectionBook.read(settled).tombstones.isEmpty())
        assertTrue(deleted.acceptsRefresh(SectionBook.read(settled)))
        assertFalse(deleted.acceptsRefresh(SectionBook.read(settled).reorder(lab.id, 1)))
        assertFalse(deleted.acceptsRefresh(deleted.copy(accountId = "demo-b")))
        assertEquals(work.id, botSections(listOf(bot("ivy", work.id, "Work")), settled)[2].id)
    }

    @Test fun newIdsNamesAndMovesFollowSectionRules() {
        val book = SectionBook("demo-a", records = listOf(lab, work, empty))
        val item = book.newRecord("  Archive  ")
        assertEquals("Archive", item.name)
        assertTrue(item.id.matches(Regex("sec-[0-9a-z]+-[0-9a-z]{5}")))
        for (bad in listOf("", "  ", "Work ", " group CHATs", "Unassigned", "Pinned", "hidden", "a\nb", "x".repeat(41))) {
            assertNotNull(bad, nameProblem(bad, book.records))
        }
        assertNull(nameProblem("WORK", book.records, work.id))
        assertNull(nameProblem("x".repeat(40), book.records))
        assertNull(nameProblem("🌙".repeat(40), book.records))
        assertNotNull(nameProblem("Cafe\u0301", listOf(UserSection("c", "Café"))))
        assertSame(book, book.reorder(lab.id, -1))
        assertSame(book, book.reorder(empty.id, 1))
        assertSame(book, book.reorder("missing", 1))
        assertEquals(listOf(work, lab, empty), book.reorder(work.id, -1).records)
        assertEquals(listOf(lab, empty, work), book.reorder(work.id, 1).records)
    }

    @Test fun interactiveDemoUsesOnlyItsReplacementDocument() = runBlocking<Unit> {
        val fixture = listOf(bot("ivy", work.id, "Work", pinned = true), bot("wren", work.id, "Work"))
        val gateway = SectionGateway(true, { true }) { _, _ -> error("Demo must stay offline") }
        var book = SectionBook("demo-a", demo = true, records = listOf(work))
        suspend fun apply(edit: SectionEdit): SectionOutcome {
            val plan = gateway.review(book, fixture, edit)
            assertTrue(plan.writes.all { it.payload == null })
            return gateway.commit(plan).also { book = SectionBook.read(it.book.json()) }
        }
        apply(SectionEdit.FileBot("", empty, create = true))
        assertTrue(book.layout(fixture).rows[1].members.isEmpty())
        apply(SectionEdit.FileBot("ivy", lab, create = true))
        assertEquals(lab, book.layout(fixture).home("ivy"))
        apply(SectionEdit.FileBot("ivy", null))
        assertEquals(listOf("ivy"), botSections(fixture, book.json()).last().members)
        apply(SectionEdit.FileBot("ivy", work))
        apply(SectionEdit.Rename(work, "Studio"))
        assertEquals("Studio", botSections(fixture, book.json()).first().name)
        val deletion = apply(SectionEdit.Delete(book.records.first(), 0))
        assertEquals(listOf("ivy", "wren"), book.layout(fixture).rows.last().members)
        apply(requireNotNull(deletion.undo))
        assertEquals(SectionRow(work.id, "Studio", listOf("ivy", "wren")), botSections(fixture, book.json()).first())
        val emptyDeletion = apply(SectionEdit.Delete(empty, 1))
        apply(requireNotNull(emptyDeletion.undo))
        assertEquals(listOf("Studio", "Empty", "Lab"), book.records.map { it.name })
        assertTrue(fixture.first().pinned)
        assertEquals("Work", botSections(fixture, JSONObject()).first().name)
        assertFalse(book.copy(demo = false).json().has("assignments"))
    }
}
