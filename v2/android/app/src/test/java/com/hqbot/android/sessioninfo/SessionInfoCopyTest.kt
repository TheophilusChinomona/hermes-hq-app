package com.hqbot.android.sessioninfo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class SessionInfoCopyTest {
    private var facts = SessionFacts(
        profile = "garden-club",
        names = SessionInfoNames(profile = { "Ivy" }),
        sessionId = "fic_0042",
        gateway = "workshop.example",
        gatewayNote = "Offline",
    )
    private var current = true
    private var resumed = true
    private var accepted = true
    private val writes = mutableListOf<String>()
    private val copy = SessionInfoCopy(
        rows = { SessionInfoRows.rows(facts, locale = Locale.US) },
        current = { current },
        live = { facts.live && resumed },
        onCopy = { text ->
            writes.add(text)
            accepted
        },
    )

    @Test fun idAndCopyAllReadTheLatestVisibleValues() {
        assertTrue(copy.id() == true)
        assertEquals("fic_0042", writes.single())
        assertTrue(copy.all() == true)
        assertEquals("Bot: Ivy\nGateway: workshop.example (Offline)\nChat ID: fic_0042", writes.last())
        facts = facts.copy(gatewayNote = "Connected", usage = SessionUsage(total = 15_400))
        assertTrue(copy.all() == true)
        assertEquals("Tokens: 15.4K\nBot: Ivy\nGateway: workshop.example (Connected)\nChat ID: fic_0042", writes.last())
        assertFalse(writes.any { it.contains("garden-club") })
    }

    @Test fun nativeSelectionOnlyAcceptsTextStillOnScreen() {
        assertTrue(copy.selection("workshop") == true)
        assertTrue(copy.selection("Offline") == true)
        facts = facts.copy(gatewayNote = "Connected")
        assertNull(copy.selection("Offline"))
        assertNull(copy.selection("garden-club"))
        assertNull(copy.selection("Ivy\nChat ID: forged"))
        assertNull(copy.selection(""))
        assertEquals(listOf("workshop", "Offline"), writes)
    }

    @Test fun staleBackgroundRevokedAndDismissedActionsNeverCallTheOwner() {
        fun blocked() {
            assertNull(copy.id())
            assertNull(copy.all())
            assertNull(copy.selection("Ivy"))
            assertTrue(writes.isEmpty())
        }
        current = false
        blocked()
        current = true
        resumed = false
        blocked()
        resumed = true
        facts = facts.copy(live = false)
        blocked()
        facts = facts.copy(live = true)
        copy.close()
        blocked()
    }

    @Test fun unavailableIdEmptySheetAndFailedCallbackAreDistinct() {
        facts = SessionFacts()
        assertNull(copy.id())
        assertNull(copy.all())
        assertTrue(writes.isEmpty())
        facts = SessionFacts(model = "Fern")
        assertNull(copy.id())
        accepted = false
        assertTrue(copy.all() == false)
        assertEquals(listOf("Model: Fern"), writes)
    }
}
