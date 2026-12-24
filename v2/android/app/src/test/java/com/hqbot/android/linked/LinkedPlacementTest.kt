package com.hqbot.android.linked

import com.hqbot.android.Account
import com.hqbot.android.Bot
import com.hqbot.android.Engine
import com.hqbot.android.GatewaySection
import com.hqbot.android.SecondaryBot
import com.hqbot.android.Standby
import com.hqbot.android.ThreadRef
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal class LinkedPlacementTest {
    private val owner = Account("home", "Home", "https://home.example", Engine.HERMES)
    private val a = Account("brook", "Studio", "https://brook.example", Engine.HERMES)
    private val b = Account("marsh", "Studio", "https://marsh.example", Engine.OPENCLAW)
    private val sections = listOf("Garden", "Notes")
    private val links = LinkedChoices.read(JSONObject()).setLinked(owner, a, "main", true)
        .setLinked(owner, a, "fern", true).setAll(owner, b, true)

    private fun bot(key: String, time: Long) = SecondaryBot(
        Bot(key, key), ThreadRef(key, "id", "chat", updated = time), pinned = false, unread = false)

    private val sources = listOf(
        GatewaySection(a, Standby.READY, listOf(bot("main", 1), bot("fern", 4), bot("spare", 8))),
        GatewaySection(b, Standby.READY, listOf(bot("main", 6), bot("pine", 6))),
    )

    private fun LinkedChoices.listed(query: String = "") = rows(owner, sources, query, sections)
    private fun LinkedChoices.item(account: Account, profile: String) =
        listed().single { it.account == account && it.row.bot.key == profile }
    private fun LinkedChoices.reload() = LinkedChoices.read(JSONObject(json().toString()))
    private fun List<LinkedRow>.names() = map { it.account.key + "/" + it.row.bot.key }

    @Test fun stableSourceOrderAndLocalPositionsUseScopedIdentities() {
        val first = links.listed()
        assertEquals(listOf("brook/fern", "brook/main", "marsh/main", "marsh/pine"), first.names())
        assertEquals(4, first.map { it.key }.distinct().size)
        assertEquals(2, first.map { it.sourceTitle }.distinct().size)
        val reordered = links.rows(owner, sources.reversed(), "")
        assertEquals(first.associate { it.key to it.sourceTitle }, reordered.associate { it.key to it.sourceTitle })
        assertTrue(first.all { it.rank == Int.MAX_VALUE && it.section.isEmpty() })
        assertFalse(first.first().canMove(-1))
        assertFalse(first.last().canMove(1))
        assertSame(links, links.move(first.first(), -1))
        assertSame(links, links.move(first.last(), 1))
        assertSame(links, links.move(first.first(), 2))
        val moved = links.move(links.item(b, "main"), -1).reload()
        assertEquals(listOf("brook/fern", "marsh/main", "brook/main", "marsh/pine"), moved.listed().names())
        assertEquals(listOf(0, 1, 2, 3), moved.listed().map { it.rank })
        val changed = moved.unlink(moved.item(b, "main")).reload()
        assertTrue(changed.includes(owner, a, "main"))
        assertFalse(changed.includes(owner, b, "main"))
        assertTrue(changed.includes(owner, b, "future"))
        assertTrue(changed.item(a, "main").key == links.item(a, "main").key)
    }

    @Test fun pinningFilingAndRemovingFromASectionReindexBothAffectedBlocks() {
        var saved = links.place(links.item(b, "pine"), section = "Notes")
        saved = saved.place(saved.item(a, "main"), section = "Garden")
        saved = saved.place(saved.item(b, "main"), section = "Garden")
        saved = saved.place(saved.item(a, "fern"), pinned = true).reload()
        assertEquals(listOf("brook/fern", "marsh/main", "brook/main", "marsh/pine"), saved.listed().names())
        assertEquals(listOf("", "Garden", "Garden", "Notes"), saved.listed().map { it.section })
        assertEquals(listOf(0, 0, 1, 0), saved.listed().map { it.rank })
        assertTrue(saved.listed().first().row.pinned && saved.listed().first().row.bot.pinned)
        assertFalse(saved.item(b, "main").canMove(-1))
        assertTrue(saved.item(b, "main").canMove(1))
        saved = saved.place(saved.item(b, "main"), pinned = true)
        assertEquals(0, saved.item(a, "main").rank)
        assertEquals(listOf("marsh/main", "brook/fern"), saved.listed().take(2).names())
        saved = saved.move(saved.item(b, "main"), 1)
        assertEquals(listOf("brook/fern", "marsh/main"), saved.listed().take(2).names())
        saved = saved.place(saved.item(b, "main"))
        saved = saved.place(saved.item(a, "main")).reload()
        assertFalse(saved.item(b, "main").row.pinned)
        assertEquals("", saved.item(a, "main").section)
        assertEquals(listOf("brook/fern", "marsh/pine", "brook/main", "marsh/main"), saved.listed().names())
        assertEquals(1, saved.item(b, "main").rank)
        assertTrue(sources.flatMap { it.rows }.all { !it.pinned && it.bot.section.isBlank() })
    }

    @Test fun sectionsFollowTheOwnerCatalogAndADeletedSectionFallsBackWithoutChangingStorage() {
        val saved = links.place(links.item(a, "main"), section = "Notes")
        val both = saved.place(saved.item(b, "pine"), section = "Garden")
        assertEquals(listOf("Garden", "Notes", "", ""), both.listed().map { it.section })
        assertEquals(listOf("Notes", "Garden", "", ""), both.rows(owner, sources, "",
            listOf("Notes", "Garden", "Notes", "")).map { it.section })
        val fallback = both.rows(owner, sources, "", emptyList())
        assertTrue(fallback.all { it.section.isEmpty() })
        val orphan = fallback.single { it.account == a && it.row.bot.key == "main" }
        assertEquals("Notes", orphan.assignedSection)
        assertEquals("", both.place(orphan).item(a, "main").section)
        assertEquals("Notes", both.reload().item(a, "main").section)
        val item = both.item(a, "main")
        assertSame(both, both.place(item, section = "Gone"))
        assertSame(both, both.place(item, section = "Pinned"))
        assertSame(both, both.place(item, section = "hermes-hq-pinned"))
        assertSame(both, both.place(item, pinned = true, section = "Notes"))
        val clamped = both.place(item, section = "Garden", index = Int.MAX_VALUE)
        assertEquals(1, clamped.item(a, "main").rank)
        val first = clamped.place(clamped.item(a, "main"), section = "Garden", index = -9)
        assertEquals(0, first.item(a, "main").rank)
    }

    @Test fun movementCountsOrdinaryDestinationBotsWithoutImportingTheirHandles() {
        fun LinkedChoices.mixed() = rows(owner, sources, "", sections,
            localRows = mapOf("" to 2, "Garden" to 1), localPins = 2)

        val initial = links.mixed()
        assertEquals(listOf(2, 3, 4, 5), initial.map { it.position })
        assertTrue(initial.first().canMove(-1))
        var saved = links.move(initial.first(), -1)
        assertEquals(listOf(1, 3, 4, 5), saved.mixed().map { it.position })
        saved = saved.place(saved.mixed().first(), pinned = true)
        assertEquals(0, saved.mixed().first().position)
        assertTrue(saved.mixed().first().canMove(1))
        saved = saved.move(saved.mixed().first(), 1).reload()
        assertEquals(1, saved.mixed().first().rank)
        saved = saved.place(saved.mixed().first(), section = "Garden", index = 9)
        assertEquals(1, saved.mixed().first().rank)
        assertEquals(1, saved.mixed().first().position)
        assertFalse(saved.mixed().first().canMove(1))
        assertEquals(listOf(2, 3, 4), saved.mixed().drop(1).map { it.rank })
    }

    @Test fun filteredResultsDoNotReorderSiblingsOrAllowMovesInTheNarrowedList() {
        val saved = links.place(links.item(b, "main"), pinned = true)
        val found = saved.listed("studio main")
        assertEquals(listOf("brook/main", "marsh/main"), found.names())
        assertTrue(found.all { !it.canMove(1) && !it.canMove(-1) })
        assertSame(saved, saved.move(found.first(), -1))
        assertTrue(saved.rows(owner, sources, "", sections, filtered = true).none { it.canMove(1) })
        val filed = saved.place(found.first(), section = "Notes").reload()
        assertEquals(listOf("marsh/main", "brook/main", "brook/fern", "marsh/pine"), filed.listed().names())
        assertEquals(0, filed.item(a, "fern").rank)
        assertEquals(1, filed.item(b, "pine").rank)
        assertEquals(listOf("marsh/main", "marsh/pine"), filed.listed("openclaw").names())
    }

    @Test fun malformedAndUnselectedSlotsCannotPinOrCreateALink() {
        val initial = links.place(links.item(a, "main"), pinned = true)
        val wire = initial.json()
        val slots = wire.getJSONObject("sources").getJSONObject(linkedId(a.key)).getJSONObject("placements")
        slots.put("spare", JSONObject().put("pinned", true).put("index", 0))
        slots.put("main", JSONObject().put("pinned", true).put("index", -1))
        slots.put("fern", JSONObject().put("pinned", true).put("section", "Notes").put("index", 1))
        val saved = LinkedChoices.read(wire)
        assertFalse(saved.includes(owner, a, "spare"))
        assertTrue(saved.listed().none { it.row.pinned })
        assertFalse(saved.json().getJSONObject("sources").getJSONObject(linkedId(a.key)).has("placements"))
    }
}
