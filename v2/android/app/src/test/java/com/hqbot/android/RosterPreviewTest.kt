package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class RosterPreviewTest {
    private val main = ThreadRef("ivy", "room", "Bot Chat", "Bring the samples", 1_800_000_000_000L, hidden = true)
    private val bot = requireNotNull(Bot.parse(obj("name" to "ivy", "canonical_session" to main.json())))
    private val project = main.copy(sid = "project", hidden = false, title = "Floor plan",
        preview = "At the entrance", updated = main.updated + 4000)

    @Test fun openingTheBotAndItsPreviewUseTheSameChatWhenTheProjectIsMoreRecent() {
        val rows = listOf(main, project)
        assertEquals(primaryThread(bot, rows), rosterChat(bot, rows))
        assertEquals(main.preview, rosterChat(bot, listOf(project))?.preview)
        assertEquals(main.updated, rosterChat(bot, emptyList())?.updated)
        assertFalse(bot.json().toString().contains(main.preview))
    }

    @Test fun aLaterMessageReplacesTheRosterSnapshotAndDeletionDoesNotExposeAnOldPreview() {
        val newer = main.copy(preview = "New reply", updated = main.updated + 1)
        assertEquals(newer, rosterChat(bot, listOf(newer)))
        assertNull(rosterChat(bot, listOf(main, project), setOf(main.key)))
        assertNull(rosterChat(bot, listOf(main.copy(archived = true), project)))
    }

    @Test fun explicitRestrictionsStillApplyToAHiddenCanonicalRow() {
        for (flag in listOf("task_owned", "read_only", "archived")) {
            val data = main.json().put(flag, true)
            val restricted = requireNotNull(Bot.parse(obj("name" to "ivy", "canonical_session" to data)))
            assertTrue(restricted.primaryPreview.isEmpty())
            assertEquals(0L, restricted.primaryUpdated)
        }
        assertTrue(managedChat(main.json()))
    }

    @Test fun conflictingProfileCannotSupplyTheMainIdOrPreview() {
        val data = main.json().put("profile_name", "other")
        val other = requireNotNull(Bot.parse(obj("name" to "ivy", "canonical_session" to data)))
        assertTrue(other.primaryChat.isEmpty())
        assertTrue(other.primaryPreview.isEmpty())
    }
}
