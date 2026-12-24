package com.hqbot.android.library

import com.hqbot.android.livetiles.LiveTileAccess
import com.hqbot.android.livetiles.LiveTileSession
import com.hqbot.android.livetiles.TileActionReview
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class LibraryLiveTileTest {
    private val fixture = LibraryFixture(demo = true)
    private val client = LibraryClient(fixture)
    private suspend fun pin() = client.board().pins.single { it.value.endsWith("/Brief.html") }
    private fun access(pin: TilePin) =
        LiveTileAccess.Approved(pin.liveIdentity(client.account), pin.name, "Demo", false)

    @Test fun controlsRequireApprovedRawFileAndNeverAppearOnNativeCards() = runBlocking {
        val pin = pin()
        assertNull(client.readTile(pin).actions)
        assertNull(client.readTile(pin, LiveTileAccess.Attachment).actions)
        val reading = client.readTile(pin, access(pin))
        assertNotNull(reading.page)
        assertEquals(listOf("Plan Friday", "Read again"), reading.actions!!.controls.map { it.label })
        val dashboard = client.board().pins.first { it.isHtml }
        assertNull(client.readTile(dashboard, access(dashboard)).actions)
        assertTrue(fixture.calls.isEmpty())
    }

    @Test fun originalChatClaimsTextOnceEvenAcrossBots() = runBlocking {
        val pin = pin()
        val access = access(pin)
        val session = requireNotNull(LiveTileSession.open(client.api, access) { access })
        val page = requireNotNull(client.readTile(pin, access).actions)
        var appended = ""
        val review = TileActionReview(session, page, 0)
        review.confirm({ page }, { fail() }) { request ->
            appended = request.takeDraft(access, client.account, "default", "weekly").orEmpty()
            assertNull(request.takeDraft(access, client.account, "default", "weekly"))
            true
        }
        assertEquals("Prepare a checklist for the Friday client review.", appended)
        assertTrue(runCatching { review.confirm({ page }, {}, { false }) }.isFailure)
        assertTrue(runCatching {
            TileActionReview(session, page, 0).confirm({ page }, {}) { request ->
                request.takeDraft(access, client.account, client.profile, "weekly") != null
            }
        }.isFailure)
        assertTrue(fixture.calls.isEmpty())
        session.close()
    }

    @Test fun saveRestoreAndRefreshInvalidateOldActionAndKeepRecoveryCopy() = runBlocking {
        val pin = pin()
        val access = access(pin)
        val session = requireNotNull(LiveTileSession.open(client.api, access) { access })
        val original = requireNotNull(client.readTile(pin, access).actions)
        val first = session.versions.load()
        assertTrue(first.changed)
        val saved = session.versions.confirm(session.versions.review(first))
        assertEquals(2, saved.current)
        val old = session.versions.preview(saved, 1)
        val restored = session.versions.confirm(session.versions.review(saved, old))
        assertEquals(1, restored.current)
        assertNull(client.readTile(pin, access).actions)
        var invoked = false
        assertTrue(runCatching {
            TileActionReview(session, original, 0).confirm({ original }, {}, { invoked = true; false })
        }.isFailure)
        assertFalse(invoked)
        val recovery = session.versions.preview(restored, 2)
        assertEquals(2, session.versions.confirm(session.versions.review(restored, recovery)).current)
        assertEquals(original.sha256, client.readTile(pin, access).actions?.sha256)
        assertTrue(fixture.calls.isEmpty())
        session.close()
    }

    @Test fun approvalDoesNotFollowReplacedOrReassignedPins() = runBlocking {
        val pin = pin()
        assertNotEquals(pin.source, pin.copy(id = "other").source)
        assertNotEquals(pin.source, pin.copy(pinnedAt = pin.pinnedAt + 1).source)
        assertNotEquals(pin.source, pin.copy(version = pin.version + 1).source)
        assertNotEquals(pin.source, pin.copy(session = "two").source)
        assertNotEquals(pin.source, pin.copy(profile = "ivy").source)
        assertEquals(pin.source, pin.copy(title = "New name").source)
    }
}
