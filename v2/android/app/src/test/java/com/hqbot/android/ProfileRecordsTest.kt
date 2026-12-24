package com.hqbot.android

import com.hqbot.android.profiles.DemoProfileChange
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ProfileRecordsTest {
    private class Disk : LocalStore {
        val files = mutableMapOf<String, String>()
        var failWrite = ""
        override fun read(key: String) = files[key]?.let(::JSONObject)
        override fun write(key: String, data: JSONObject) {
            check(key != failWrite)
            files[key] = data.toString()
        }
        override fun remove(key: String) { files.remove(key) }
        override fun removeAccount(account: String) = error("not expected")
        override fun removeHistory(account: String, legacy: Collection<String>) = error("not expected")
    }

    @Test fun freshAndStoredChatKeysDistinguishHandlesWithCommonPrefixes() {
        val a = ThreadRef("ivy", "", "Draft", cwd = "work/one")
        val b = ThreadRef("ivy2", "session", "Saved")
        assertEquals("ivy", a.key.threadOwner())
        assertEquals("ivy2", b.key.threadOwner())
        assertNull("speech".threadOwner())
        assertNull("999:ivy".threadOwner())
        assertNull("new/-1:ivy".threadOwner())
    }

    @Test fun indexProtectsUnopenedDraftsAndKeepsAccountsSeparate() {
        val disk = Disk()
        val key = ThreadRef("ivy", "", "Draft", projectId = "maps", cwd = "work/one").key
        val next = threadKey("otto", "two")
        val data = Draft("Keep my work").json()
        disk.saveChatRecord("a/draft/$key", data)
        disk.saveChatRecord("a/draft/$key", Draft("Second edit").json())
        disk.saveChatRecord("b/draft/$next", data)
        assertEquals(setOf(key), disk.draftsInUse("a"))
        assertEquals(setOf(next), disk.draftsInUse("b"))
        assertFalse(disk.read("a/draft-index").toString().contains("Second edit"))
        disk.saveChatRecord("a/draft/$key", null)
        assertEquals(emptySet<String>(), disk.draftsInUse("a"))
        assertEquals(setOf(next), disk.draftsInUse("b"))
    }

    @Test fun aFailedWriteCannotHideAnOlderDraftOrPermanentlyProtectAnEmptyOne() {
        val disk = Disk()
        val key = threadKey("ivy", "chat")
        val other = threadKey("herald", "chat")
        disk.saveChatRecord("a/draft/$key", Draft("Do not lose this").json())
        for (bad in listOf(key, other)) {
            disk.failWrite = "a/draft/$bad"
            assertThrows(IllegalStateException::class.java) {
                disk.saveChatRecord("a/draft/$bad", Draft("New edit").json())
            }
        }
        assertEquals(setOf(key), disk.draftsInUse("a"))
        assertEquals("Do not lose this", disk.read("a/draft/$key")?.text("text"))
    }

    @Test fun retiringABotEvictsItsHistoryOutsideTheLastRosterWithoutTouchingAnotherBot() {
        val disk = Disk()
        val keys = listOf("ivy", "ivy2").map { threadKey(it, "chat") }
        keys.forEach { key ->
            disk.saveChatRecord("a/history/$key", obj("body" to "example"))
            disk.saveChatRecord("b/history/$key", obj("body" to "sample"))
        }
        disk.write("a/history/3:ivyolder", obj("body" to "older"))
        disk.retireHistory("a", "ivy", listOf("3:ivyolder"))
        assertNull(disk.read("a/history/" + keys.first()))
        assertNull(disk.read("a/history/3:ivyolder"))
        assertEquals("example", disk.read("a/history/" + keys.last())?.text("body"))
        assertEquals("sample", disk.read("b/history/" + keys.first())?.text("body"))
    }

    @Test fun verifiedRenamePreservesPinsAndThreadsButDoesNotClaimAnUnrelatedFavorite() {
        val ref = ThreadRef("ivy", "", "", cwd = "folder")
        val next = ref.copy(profile = "ashley")
        val pinned = listOf("default", "ivy", "ivy2")
        val data = obj("botPins" to JSONArray(pinned),
            "faces" to obj("ivy" to obj("color" to "teal")),
            "botThreads" to JSONArray(listOf(obj("profile" to "ivy"), obj("profile" to "ivy2"))),
            "saved" to obj("3:ivysession/row" to "One", "4:ivy2session/row" to "Two", "single" to "Three"),
            "chatModels" to obj(ref.key to obj("model" to "a")))
        val renamed = data.rebindProfile("ivy", "ashley")
        assertEquals(pinned, data.namesOf("botPins"))
        assertEquals(listOf("default", "ashley", "ivy2"), renamed.namesOf("botPins"))
        assertFalse(renamed.child("faces").has("ivy"))
        assertEquals("teal", renamed.child("faces").child("ashley").text("color"))
        assertEquals("One", renamed.child("saved").text("6:ashleysession/row"))
        assertEquals("a", renamed.child("chatModels").child(next.key).text("model"))
        val removed = renamed.rebindProfile("ashley", null)
        assertEquals(listOf("default", "ivy2"), removed.namesOf("botPins"))
        assertEquals("Two", removed.child("saved").text("4:ivy2session/row"))
        assertEquals("Three", removed.child("saved").text("single"))
        assertEquals(2, removed.child("saved").length())
        assertEquals("ivy2", removed.rows("botThreads").single().text("profile"))
    }

    @Test fun demoChatFollowsValidatedRenameAndIsGoneWhenOriginalIsDeleted() {
        val workspace = SampleWorkspace()
        val before = workspace.chats.values.filter { it.thread.profile == "ivy" }
        assertTrue(before.isNotEmpty())
        val rename = DemoProfileChange("ivy", "oak", "Oak", "Editor", "Sample", "HQ")
        workspace.changeProfile(rename)
        assertTrue(workspace.bots.none { it.key == "ivy" })
        assertEquals(before.size, workspace.chats.values.count { it.thread.profile == "oak" })
        assertTrue(before.none { workspace.chats.contains(it.thread.key) })
        workspace.changeProfile(rename.copy(previousHandle = "oak", handle = null))
        assertTrue(workspace.bots.none { it.key == "oak" })
        assertTrue(workspace.chats.values.none { it.thread.profile == "oak" })
        assertTrue(workspace.chats.values.any { it.thread.profile == "default" })
    }

    @Test fun searchAndAvailabilityMatchTheParentSetting() {
        val pages = Directory.shown(Engine.HERMES, obj())
        val hit = searchControls("manage profiles", pages, Engine.HERMES).single()
        assertEquals("profiles", hit.page)
        assertEquals("manageProfiles", hit.key)
        assertEquals(listOf("more","settings","profiles"), Directory.path(Directory["profiles"]!!))
        assertTrue(searchControls("manage profiles", Directory.shown(Engine.OPENCLAW, obj()), Engine.OPENCLAW).isEmpty())
    }
}
