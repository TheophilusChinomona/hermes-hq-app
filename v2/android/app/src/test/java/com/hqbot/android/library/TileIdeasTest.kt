package com.hqbot.android.library

import org.junit.Assert.*
import org.junit.Test

class TileIdeasTest {
    @Test fun emptySignalsKeepTheNativeOrderAndNoBadges() {
        val ranked = rankTileIdeas("", "", "")
        assertEquals(18, ranked.size)
        assertEquals(tileIdeas, ranked.map { it.idea })
        assertEquals(18, ranked.map { it.idea.words }.toSet().size)
        assertFalse(ranked.any { it.fit })
        assertEquals("Revenue this week, with a chart by day", ranked.first().idea.words)
    }

    @Test fun displayNameAndRoleContributeWithCanonicalTieBreaks() {
        val ranked = rankTileIdeas("temp", "INBOX", "Handles calendar and Gmail").filter { it.fit }
        assertEquals(listOf(IdeaIcon.Calendar, IdeaIcon.Mail, IdeaIcon.Plane, IdeaIcon.Users, IdeaIcon.Hourglass), ranked.map { it.idea.icon })
        assertEquals(IdeaIcon.CalendarCheck, rankTileIdeas("hermes", "", "").first().idea.icon)
        assertEquals(tileIdeas.filter { it.icon !in ranked.map { row -> row.idea.icon } },
            rankTileIdeas("temp", "INBOX", "Handles calendar and Gmail").filterNot { it.fit }.map { it.idea })
    }

    @Test fun emailIdeaRequestsTheStructuredFormat() {
        val email = tileIdeas.single { it.format != null }
        assertEquals("email", email.format)
        assertEquals(IdeaIcon.Mail, email.icon)
        val request = tileRequest(email.words, requireNotNull(email.format), TileSize.Small)
        assertTrue(request.contains("Use one selectable email list."))
        assertTrue(request.contains(email.words))
    }

    @Test fun chartsUseTheSharedFeaturePalette() {
        assertEquals("indigo", tileColors["chart"])
        assertEquals(defaultTileColor, tileColors["progress"])
        assertEquals("orange", tileColors["list"])
        assertEquals(tileColors["trend"], tileColors["metric"])
    }
}
