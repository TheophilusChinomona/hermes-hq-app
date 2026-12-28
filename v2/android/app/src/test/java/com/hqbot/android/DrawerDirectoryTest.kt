package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class DrawerDirectoryTest {
    private val ivy = Bot("ivy", "Ivy", primaryChat = "same")
    private val otto = Bot("default", "Otto", primaryChat = "same")
    private val ivyChat = ThreadRef("ivy", "same", "Finish samples", hidden = true, activity = "working")
    private val ottoChat = ThreadRef("default", "same", "Finish samples", unread = true)
    private val floor = ThreadRef("ivy", "plan", "Floor plan", project = "A", projectId = "x")
    private val imposter = ThreadRef("default", "plan", "Bot Chat", project = "A", projectId = "x")
    private val drafts = mapOf(floor.key to Draft("Measure the door"))
    private val rows = listOf(imposter, ivyChat, ottoChat, floor, floor, imposter.copy(sid = "retired", archived = true),
        imposter.copy(sid = "internal", hidden = true))

    private fun find(filter: String = "All", query: String = "", bots: List<Bot> = listOf(ivy, otto), deleting: Set<String> = emptySet()) =
        drawerDirectory(bots, rows, filter, query, setOf(floor.key), emptyMap(), drafts, deleting)

    @Test fun sameSessionIdAndMatchingProjectIdsStayWithTheirOwnBot() {
        val all = find()
        assertEquals(listOf(ivyChat, ottoChat), all.primary.map { it.conversation })
        assertEquals(listOf(floor, imposter), all.conversations)
        assertNotEquals(floor.drawerProject(), imposter.drawerProject())
        assertNotEquals(floor.drawerProject(), floor.copy(projectId = "", cwd = "x").drawerProject())
        assertEquals(listOf(floor), find(bots = listOf(ivy)).conversations)
    }

    @Test fun namedChatCannotRedirectAPrimaryShortcut() {
        assertEquals(ottoChat, primaryThread(otto, rows))
        val missing = primaryThread(otto, rows - ottoChat)
        assertEquals(ottoChat.key, missing.key)
        assertTrue(missing.hidden)
        val fresh = primaryThread(otto.copy(primaryChat = ""), rows)
        assertTrue(fresh.fresh && fresh.hidden)
    }

    @Test fun legacyHiddenBotChatMustBeUniqueAndUnscoped() {
        val legacy = ThreadRef("default", "record", "Bot Chat", hidden = true)
        val account = otto.copy(primaryChat = "")
        assertEquals(legacy, primaryThread(account, rows + legacy))
        assertTrue(primaryThread(account, rows + legacy + legacy.copy(sid = "duplicate")).fresh)
        for (bad in listOf(legacy.copy(archived = true), legacy.copy(protected = true),
            legacy.copy(cwd = "/studio"), legacy.copy(projectId = "test"), legacy.copy(hidden = false)))
            assertTrue(primaryThread(account, rows + bad).fresh)
    }

    @Test fun activeAndUnreadFiltersIncludeOnlyTheMatchingPrimary() {
        assertEquals(listOf(ivy), find("Working").primary.map { it.bot })
        assertEquals(1, find("Working").count)
        assertEquals(listOf(otto), find("Unread").primary.map { it.bot })
        assertEquals(1, find("Unread").count)
        assertEquals(listOf(floor), find("Pinned").conversations)
    }

    @Test fun taskChatsStayOutOfThePlainListButNotFiltersOrSearch() {
        assertFalse(drawerListsTasks("All", ""))
        assertFalse(drawerListsTasks("All", "  "))
        assertTrue(drawerListsTasks("All", "lamps"))
        for (filter in listOf("Unread", "Working", "Needs You")) assertTrue(drawerListsTasks(filter, ""))
    }

    @Test fun searchMatchesOwnerAndDraftAndNeverIncludesDeletedRows() {
        assertEquals(2, find(query = "  Ivy ").count)
        assertEquals(listOf(floor), find(query = "measure").conversations)
        assertEquals(0, find("Drafts", deleting = setOf(floor.key)).count)
        assertEquals(2, find(deleting = setOf(ivyChat.key, imposter.key)).count)
        assertEquals(0, find(query = "floor", bots = listOf(otto)).count)
    }

    @Test fun activityHasSevenDayInclusiveBoundaryAndAcceptsUndatedOlderBots() {
        val now = 1_800_000_000_000L
        val edge = now - 604_800_000L
        assertTrue(RosterActivity.RECENT.matches(false, edge, now))
        assertFalse(RosterActivity.RECENT.matches(true, edge - 1, now))
        assertTrue(RosterActivity.OLDER.matches(false, null, now))
        assertTrue(RosterActivity.ACTIVE.matches(true, null, now))
        assertFalse(RosterActivity.ACTIVE.matches(false, now, now))
    }

    @Test fun aVisibleTrayCannotSupplyTheDistanceForANewSwipe() {
        for (width in listOf(268f, 320f, 412f, 720f)) {
            assertEquals(1, rosterSwipeEnd(-4f, width, 234f, open = true))
            assertEquals(1, rosterSwipeEnd(9f, width, 234f, open = true))
            assertEquals(0, rosterSwipeEnd(-96f, width, 234f, open = true))
            assertEquals(2, rosterSwipeEnd(90f, width, 234f, open = true))
            assertEquals(2, rosterSwipeEnd(width * .77f, width, 234f))
        }
    }

    @Test fun partialDragsRevealFullDragsOpenAndSmallMovesCancel() {
        assertEquals(0, rosterSwipeEnd(24f, 392f, 204f))
        assertEquals(1, rosterSwipeEnd(150f, 392f, 204f))
        assertEquals(2, rosterSwipeEnd(309f, 392f, 204f))
        assertEquals(1, rosterSwipeEnd(150f, 305f, 204f))
        assertEquals(0, rosterSwipeEnd(-500f, 392f, 204f))
    }
}
