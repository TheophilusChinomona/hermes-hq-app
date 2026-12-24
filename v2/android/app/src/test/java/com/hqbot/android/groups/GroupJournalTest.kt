package com.hqbot.android.groups

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class GroupJournalTest {
    @Test fun aHostedPhotoIsDeviceLocalAndSurvivesAGroupRename() {
        val photo = "data:image/jpeg;base64,QUJD"
        val room = GroupRoom("default", "studio", "Studio", emptyList(), 8)
        val original = RoomBook(draft = Draft("Work in progress"))
        val saved = RoomBook.read(JSONObject(original.withHostedPhoto(photo).stored().toString()))
        assertEquals(photo, saved.forDisplay(room.copy(name = "Studio 2")).picture)
        assertNull(room.picture)
        assertEquals(original, saved.withHostedPhoto(null))
        val shared = room.copy(hosted = false, picture = "data:image/jpeg;base64,REVGRw==")
        assertSame(shared, saved.forDisplay(shared))
        val older = saved.stored().apply { remove("hostedPhoto") }
        assertEquals(original, RoomBook.read(older))
        assertNull(RoomBook.read(saved.stored().put("hostedPhoto", "https://example.invalid/photo")).hostedPhoto)
        assertTrue(runCatching { saved.withHostedPhoto(photo.repeat(MAX_PICTURE)) }.isFailure)
    }

    @Test fun aDraftAndReceiptSurviveReopeningOnlyTheRightLocalRoom() = runBlocking<Unit> {
        val db = MemoryGroups()
        val first = GroupJournal(db, digest("one", "room"))
        first.open()
        val draft = Draft("Local work", "parent", "thread")
        val post = Delivery("room", "identity", "event", draft.text, draft.thread, draft.reply, 3)
        first.update { it.copy(draft = draft, section = "Pinned notes", pinned = 45, unread = true) }
        first.markPending(post)
        assertEquals(first.value, GroupJournal(db, digest("one", "room")).open())
        assertEquals(RoomBook(), GroupJournal(db, digest("two", "room")).open())
        assertEquals(RoomBook(), GroupJournal(db, digest("one", "other")).open())
        refused { first.markPending(post.copy(id = "duplicate")) }
        val next = draft.copy(text = "Work after the send")
        first.update { it.copy(draft = next) }
        first.accepted(post)
        assertNull(first.value.outbox)
        assertEquals(next, first.value.draft)
        assertTrue(first.value.unread)
        assertEquals(45L, first.value.pinned)
    }

    @Test fun journalRoundTripCarriesTurnMarkersWithoutApprovalPayloads() {
        val session = MemberSession("ivy", "binding", "stored", "thread", "Group: studio · thread", "a", 3)
        val turn = MemberTurn("turn", "identity", "ivy", "binding", "thread", "stored", 3,
            sha("reviewed group prompt"), "a", 18, stopped = true)
        val plan = RoundPlan("identity", "thread", "a", listOf("ivy", "ink"), 1, 3, 0)
        val local = RoomBook(draft = Draft("Draft", "a", "thread"), outbox = Delivery("room", "identity", "id",
            "Check this", "thread", "a", 1), pinned = 4, hidden = false, unread = true, section = "Studio",
            lastRead = 5, holds = setOf("ivy"), holdThread = "thread", sessions = mapOf(sessionKey("thread", "ivy") to session),
            waiting = turn, plan = plan, activity = listOf(GroupActivity(1, "Working", "ivy", "thread")),
            createId = "new", createIntent = "reviewed")
        val stored = local.stored().toString()
        assertFalse(stored.contains("reviewed group prompt"))
        assertFalse(stored.contains("approval"))
        assertFalse(stored.contains("request_id"))
        assertFalse(stored.contains("command"))
        assertEquals(local, RoomBook.read(JSONObject(stored)))
    }

    @Test fun diskFailureStopsAHostedSendBeforeDispatch() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = GroupJournal(object : GroupStorage {
            override suspend fun read(id: String): RoomBook? = null
            override suspend fun write(id: String, value: RoomBook) { refuse(STORAGE_ERROR) }
        }, "room")
        journal.open()
        val view = f.open("launch")
        val reviewed = prepareDelivery(view, Draft("@ivy Compare"))
        refused(STORAGE_ERROR) { f.hosted.send(view, reviewed) { journal.markPending(reviewed) } }
        assertNull(journal.value.outbox)
        f.expectNoWrites()
    }

    @Test fun aReadOnlyChangeDuringReceiptStorageAbortsBeforeDispatch() = runBlocking<Unit> {
        val f = GroupFixture()
        val view = f.open("launch")
        val reviewed = prepareDelivery(view, Draft("@ivy Compare"))
        refused(READ_ONLY) {
            f.hosted.send(view, reviewed) {
                f.after = { method, _, answer ->
                    if (method == "groups.capabilities") answer.put("read_only", true)
                    answer
                }
            }
        }
        f.expectNoWrites()
    }

    @Test fun guardedActionDetectsConnectionReplacementAndPreventsReentrancy() = runBlocking<Unit> {
        var connection = Any()
        var sent = 0
        val api = GroupGateway(listOf("default"), GroupsPolicy(), GroupRpc { _, _ ->
            sent++
            connection = Any()
            json()
        }, connection = { connection })
        refused(SCOPE_CHANGED) {
            api.changing {
                refused { api.changing { fail("Second action entered") } }
                api.call("groups.state", profile = "default")
                api.call("groups.stop", profile = "default")
            }
        }
        assertEquals(1, sent)
        api.close()
        refused(SCOPE_CHANGED) { api.call("profiles.list") }
        assertEquals(1, sent)
    }

    @Test fun mutesAreLocalAndUseTheStableRoomIdentity() = runBlocking<Unit> {
        val f = GroupFixture()
        val room = f.room("studio")
        assertEquals(room.muteKey(), room.copy(name = "Renamed").muteKey())
        assertNotEquals(room.muteKey(), room.copy(hosted = true).muteKey())
        assertNotEquals(room.muteKey(), room.copy(owner = "ivy").muteKey())
        val legacy = room.copy(id = "")
        val renamed = legacy.copy(id = legacy.localId, name = "New title")
        assertEquals(legacy.muteKey(), renamed.muteKey())
        val mute = RoomBook(mutedUntil = MUTE_ALWAYS)
        assertEquals(mute, RoomBook.read(mute.stored()))
        assertEquals("Always", muteLabel(mute.mutedUntil))
        assertEquals("Off", muteLabel(2L, 3L))
        f.expectNoWrites()
    }

    @Test fun strictScopesAndRequestErrorsCannotRevealPrivateText() = runBlocking<Unit> {
        val f = GroupFixture()
        refused(SCOPE_CHANGED) { f.gateway.call("groups.log", profile = "unknown") }
        refused(SCOPE_CHANGED) { f.gateway.call("groups.send", json("profile" to "ivy"), "research") }
        refused { RoomBook.read(json("version" to 77)) }
        val message = IllegalStateException("private transcript, request and command").groupWords()
        assertFalse(message.contains("private"))
        assertTrue(f.calls.isEmpty())
    }
}
