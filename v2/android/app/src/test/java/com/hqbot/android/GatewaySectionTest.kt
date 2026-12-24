package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class GatewaySectionTest {
    private val first = Account("a", "Studio", "https://studio.invalid", Engine.HERMES)
    private val second = Account("b", "Studio", "https://studio.invalid", Engine.HERMES)
    private val claw = Account("c", "Studio", "https://oc.invalid", Engine.OPENCLAW)
    private val bot = Bot("default", "Maple")
    private val extra = Bot("second", "Poppy")
    private val room = ThreadRef("default", "weekly", "Working notes", "Brass details", updated = 4000, unread = true)

    @Test fun onlyDistinctSavedHermesAccountsOnTheActiveSideAreEligible() {
        val saved = listOf(first, second, first, claw, Account.demo)
        assertEquals(listOf(first, second), eligibleGateways(saved))
        assertTrue(showTogether(true, second, saved))
        assertFalse(showTogether(false, first, saved))
        assertFalse(showTogether(true, first, listOf(first, first, claw)))
        assertFalse(showTogether(true, first, listOf(second, claw)))
        assertFalse(showTogether(true, first.copy(base = "https://elsewhere.invalid"), saved))
        assertFalse(showTogether(true, null, saved))
        assertFalse(showTogether(true, claw, saved))
    }
    @Test fun sameThreadOnStandbyUsesItsOwnLocalReadMarkerForBadgeAndPreview() {
        fun view(account: Account, marker: Long) = gatewaySection(account, Standby.READY, listOf(bot),
            listOf(room.copy(unread = false)), obj("read" to obj(room.key to marker)))
        val flagged = view(first, -1L)
        assertEquals(1, flagged.unread)
        assertTrue(flagged.rows.single().unread)
        assertTrue(flagged.rows.single().recent!!.unread)
        val read = view(second, room.updated)
        assertEquals(0, read.unread)
        assertFalse(read.rows.single().recent!!.unread)
    }

    @Test fun hiddenAndForeignRowsDoNotAppearInSearchOrUnreadCounts() {
        val section = gatewaySection(first, Standby.READY, listOf(bot, extra),
            listOf(room, room, room.copy(profile = "second"), room.copy(profile = "foreign"),
                room.copy(archived = true, sid = "archive", preview = "old", updated = 9999)),
            obj("hiddenBots" to JSONArray(listOf("second"))))
        assertEquals(1, section.unread)
        assertEquals(1, section.rows.size)
        assertTrue(section.filtered("Poppy").isEmpty())
        assertTrue(section.filtered("old").isEmpty())
        assertEquals(room, section.filtered("brass").single().recent)
        assertEquals("Maple", section.filtered("STUDIO").single().bot.name)
    }
    @Test fun appearancePinsAndLastReadArePerGatewayEvenWithIdenticalHandleAndSessionIds() {
        val prefs = obj("read" to obj(room.key to 4000), "botPins" to JSONArray(listOf("second")),
            "faces" to obj(bot.key to obj("name" to "Otto")))
        val a = gatewaySection(first, Standby.CACHED, listOf(bot, extra), listOf(room), prefs)
        val b = gatewaySection(second, Standby.READY, listOf(bot, extra), listOf(room), JSONObject())
        assertEquals(listOf("Poppy", "Otto"), a.rows.map { it.bot.name })
        assertEquals(0, a.unread)
        assertEquals("Maple", b.rows.first().bot.name)
        assertEquals(1, b.unread)
        assertNotEquals(a.account.key, b.account.key)
    }
    @Test fun togetherSearchStaysInHermesSettings() {
        val pages = Directory.shown(Engine.HERMES, JSONObject())
        assertEquals("allGateways", searchControls("All Gateways Together", pages, Engine.HERMES).single().key)
        assertTrue(searchControls("All Gateways Together", pages, Engine.OPENCLAW).isEmpty())
        assertTrue(searchControls("All Gateways Together", pages, Engine.DEMO).isEmpty())
    }
}
