package com.hqbot.android.library

import org.junit.Assert.*
import org.junit.Test

class WorkspaceArtifactTest {
    private val photo = LibraryFile("ivy", "/prints/proof.png", "late", "Golden hour", 120, 4200L)
    private val early = photo.copy(session = "early", chat = "The original", time = 2000L)
    private val other = photo.copy(profile = "default", chat = "Maple's copy")
    private val pin = Artifact(photo.copy(title = "Sunset", bytes = -1L))

    @Test fun duplicatePinsDoNotIncrementCountsOrDiscardSourceChats() {
        val index = groupArtifacts(listOf(Artifact(early), Artifact(photo, 2), Artifact(other)))
        val shown = mergePinnedArtifacts(listOf(pin, Artifact(early), pin), index)
        assertEquals(2, shown.size)
        assertEquals("Sunset", shown.first().file.name)
        assertEquals(120L, shown.first().file.bytes)
        assertEquals(3, shown.first().count)
        assertEquals(listOf(photo, early), shown.first().mentions)
        assertTrue(shown.first().matches("original"))
        assertFalse(shown.first().matches("Maple"))
        assertEquals(Artifact(other), shown.last())
    }

    @Test fun browsingPartialHistoryKeepsThePinnedSourceAndExcludesOtherBots() {
        val result = mergePinnedArtifacts(listOf(pin), listOf(Artifact(early, 3, listOf(early, other)))).single()
        assertEquals(listOf("early", "late"), result.mentions.map { it.session })
        assertTrue(result.mentions.all { it.profile == "ivy" })
        assertEquals(3, result.count)
    }

    @Test fun legacyHiddenIdsAndSharedPathsAreScopedToOneBot() {
        for (keys in listOf(setOf(photo.id), setOf(early.hiddenKey))) {
            assertTrue(photo.isHidden(keys))
            assertTrue(early.isHidden(keys))
            assertFalse(other.isHidden(keys))
            assertFalse(photo.copy(path = "/prints/second.png").isHidden(keys))
        }
    }
}
