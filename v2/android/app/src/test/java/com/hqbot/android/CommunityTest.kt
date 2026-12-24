package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class CommunityTest {
    @Test fun communityIsAFooterAndSearchResultOnly() {
        assertNull(Directory["discord-invite"])
        assertNull(Directory["discord"])
        assertNull(Directory["community"])
    }

    @Test fun searchFindsDiscordWithoutTakingOverOtherWords() {
        assertTrue(communityMatches("Discord"))
        assertTrue(communityMatches("HQ feedback"))
        assertTrue(communityMatches("join community"))
        assertFalse(communityMatches(" "))
        assertFalse(communityMatches("Discord bot settings"))
    }
}
