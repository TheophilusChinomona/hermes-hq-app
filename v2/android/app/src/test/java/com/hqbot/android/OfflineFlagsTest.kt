package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class OfflineFlagsTest {
    private val chat = ThreadRef("ivy", "shared", "Exhibition schedule", updated = 1_800_000_000_000,
        unread = true, readThrough = 1_799_999_900_000)
    private val flag = requireNotNull(OfflineFlag.make(chat, SessionFlag.UNREAD, false))

    private class Fake(private val gateway: DemoGateway, var currentChat: ThreadRef) : HqApi by gateway {
        override val demo = false
        override var readOnly = false
        var legacy = false
        var refuse = false
        var consumed = false
        var omitFlag = false
        val writes = mutableListOf<JSONObject>()
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
            assertEquals("ivy", profile)
            if (method == "PATCH") {
                assertTrue(consumed)
                writes += requireNotNull(body)
                if (refuse) throw statusError(409)
                return obj("ok" to true)
            }
            assertEquals("GET", method)
            if (path.endsWith("mutation-snapshot")) {
                if (legacy) throw statusError(404)
                return obj("exists" to true, "runtime_revision" to 123, "runtime_generation" to 4)
            }
            assertEquals("/api/sessions/shared", path)
            return currentChat.json().apply { if (omitFlag) remove("unread") }
        }
    }

    @Test fun projectionStoresOnlyTheMarkerAndKeepsMatchingIdsOnOtherBotsSeparate() {
        val other = requireNotNull(OfflineFlag.make(chat.copy(profile = "default"), SessionFlag.UNREAD, true))
        val pin = requireNotNull(OfflineFlag.make(chat, SessionFlag.PIN, true))
        val document = obj(flag.key to flag.json(), other.key to other.json(), pin.key to pin.json())
        assertFalse(document.toString().contains(chat.title))
        assertEquals(setOf(flag, other, pin), OfflineFlag.read(document).toSet())
        val prefs = obj(OFFLINE_FLAGS to document)
        val after = prefs.withoutFlag(chat, SessionFlag.UNREAD)
        assertEquals(setOf(other, pin), OfflineFlag.read(after.child(OFFLINE_FLAGS)).toSet())
        assertEquals(3, prefs.child(OFFLINE_FLAGS).length())
        assertTrue(OfflineFlag.read(obj(pin.key to other.json())).isEmpty())
    }

    @Test fun staleReadNeverCoversNewerActivityOrAnotherDevicesWatermark() {
        assertEquals(FlagPlan.APPLY, flag.plan(chat))
        assertEquals(FlagPlan.WAIT, flag.plan(chat.copy(profile = "default")))
        assertEquals(FlagPlan.MATCHED, flag.plan(chat.copy(unread = false)))
        assertEquals(FlagPlan.SUPERSEDED, flag.plan(chat.copy(updated = chat.updated + 1)))
        assertEquals(FlagPlan.SUPERSEDED, flag.plan(chat.copy(readThrough = 0)))
        assertEquals(FlagPlan.SUPERSEDED, flag.plan(chat.copy(archived = true)))
        assertTrue(chat.copy(updated = chat.updated + 1).withReadState(obj(chat.key to chat.readStamp())).unread)
        assertEquals(chat.readThrough, ThreadRef.parse(chat.json())?.readThrough)
    }

    @Test fun privateOrUnidentifiedRowsNeverQueue() {
        for (row in listOf(chat.copy(hidden = true), chat.copy(sid = ""), chat.copy(archived = true),
            chat.copy(protected = true), chat.copy(updated = 0))) {
            assertNull(OfflineFlag.make(row, SessionFlag.UNREAD, true))
            assertNull(OfflineFlag.make(row, SessionFlag.PIN, true))
        }
    }

    @Test fun consumesBeforeOneConditionalPatchAndDoesNotReplayLostAcknowledgements() = runTest {
        val api = Fake(DemoGateway("default", SampleWorkspace(), this) {}, chat)
        suspend fun deliver() = api.deliverOfflineFlag(flag, chat, { true }) {
            val first = !api.consumed
            api.consumed = true
            first
        }
        api.refuse = true
        assertTrue(runCatching { deliver() }.isFailure)
        assertEquals(FlagPlan.WAIT, deliver())
        val body = api.writes.single()
        assertEquals(123, body.getInt("expected_revision"))
        assertEquals(4, body.getInt("expected_generation"))
        assertEquals("ivy", body.text("profile"))
        assertEquals(false, body.getBoolean("unread"))
        assertFalse(body.has("pinned"))
    }

    @Test fun rereadChecksOwnershipActivityAndCapabilitiesBeforeConsumption() = runTest {
        val api = Fake(DemoGateway("default", SampleWorkspace(), this) {}, chat)
        suspend fun deliver() = api.deliverOfflineFlag(flag, chat, { true }) { error("Must not consume") }
        api.readOnly = true
        assertEquals(FlagPlan.WAIT, deliver())
        api.readOnly = false
        api.legacy = true
        assertEquals(FlagPlan.WAIT, deliver())
        api.legacy = false
        api.currentChat = chat.copy(profile = "default")
        assertEquals(FlagPlan.WAIT, deliver())
        api.currentChat = chat.copy(updated = chat.updated + 60000)
        assertEquals(FlagPlan.SUPERSEDED, deliver())
        api.currentChat = chat
        api.omitFlag = true
        assertEquals(FlagPlan.WAIT, deliver())
        assertTrue(api.writes.isEmpty())
    }

    @Test fun switchingDuringConsumptionPreventsTransmission() = runTest {
        val api = Fake(DemoGateway("default", SampleWorkspace(), this) {}, chat)
        val pin = requireNotNull(OfflineFlag.make(chat, SessionFlag.PIN, true))
        var connected = true
        assertEquals(FlagPlan.WAIT, api.deliverOfflineFlag(pin, chat, { connected }) {
            connected = false
            true
        })
        assertTrue(api.writes.isEmpty())
    }
}
