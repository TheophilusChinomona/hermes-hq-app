package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class LinkedWorkspaceTest {
    private val a = Account("studio", "Studio", "https://studio.example", Engine.HERMES)
    private val b = Account("garden", "Garden", "https://garden.example", Engine.OPENCLAW)
    private val c = a.copy(key = "different", name = "Other")
    private val route = LinkedWorkspace(a, b, "main")
    private val row = ThreadRef("main", "agent:main:week", "Weekly priorities")
    private class Memory : LocalStore {
        val values = mutableMapOf<String, JSONObject>()
        override fun read(key: String) = values[key]?.copyObject()
        override fun write(key: String, data: JSONObject) { values[key] = data.copyObject() }
        override fun remove(key: String) { values.remove(key) }
        override fun removeAccount(account: String) { values.keys.removeAll { it.startsWith("$account/") } }
        override fun removeHistory(account: String, legacy: Collection<String>) = error("No history removal")
    }

    @Test fun sourcesAndProfilesMustStillBeExactAndVisible() {
        val bot = Bot("main", "Maple")
        assertTrue(route.matches(a, listOf(a, b)))
        assertFalse(route.matches(b, listOf(a, b)))
        assertFalse(route.matches(a, listOf(a, b.copy(base = "https://another.example"))))
        assertFalse(route.matches(a, listOf(a, b, b.copy(readOnly = true))))
        assertEquals(bot, route.bot(listOf(bot), JSONObject()))
        assertNull(route.bot(listOf(bot.copy(hidden = true)), JSONObject()))
        assertNull(route.bot(listOf(bot, bot), JSONObject()))
        assertTrue(route.includes(row))
        assertFalse(route.includes(row.copy(profile = "default")))
        assertFalse(route.includes(row.copy(sid = "agent:other:week")))
        assertFalse(route.includes(row.copy(sid = "agent:main:")))
        assertFalse(route.includes(row.copy(sid = "week")))
        assertTrue(route.includes(row.copy(sid = "")))
        assertNull(route.bot(listOf(bot.copy(hidden = true)), obj("hiddenBots" to JSONArray())))
        assertThrows(IllegalArgumentException::class.java) { LinkedWorkspace(a, a, "main") }
        assertThrows(IllegalArgumentException::class.java) { LinkedWorkspace(a, Account.demo, "default") }
    }

    @Test fun accountSessionsAndDraftAttachmentsHaveSeparateOwners() = runTest {
        val disk = Memory()
        val first = LinkedStore(disk, route)
        val second = LinkedStore(disk, route.copy(destination = c))
        val path = "garden/draft/" + row.key
        disk.saveChatRecord(path, Draft("Regular draft").json())
        first.saveChatRecord(path, Draft("Studio draft").json())
        second.saveChatRecord(path, Draft("Separate draft").json())
        first.writeBinary("garden/attachment/key", byteArrayOf(1, 2, 3))
        assertEquals("Regular draft", disk.read(path)?.getString("text"))
        assertEquals("Studio draft", first.read(path)?.getString("text"))
        assertEquals("Separate draft", second.read(path)?.getString("text"))
        assertNull(second.readBinary("garden/attachment/key"))
        assertNull(disk.readBinary("garden/attachment/key"))
        assertEquals(setOf(row.key), first.draftsInUse("garden"))
        disk.saveChatRecord(path, null)
        assertEquals(setOf("main"), linkedProfilesInUse(disk, listOf(a, b), b.key))
        assertThrows(IllegalArgumentException::class.java) { first.write("directory", JSONObject()) }
        assertThrows(IllegalArgumentException::class.java) { first.read(a.key + "/prefs") }
        disk.forgetLinkedDrafts(a.key, listOf(b, c))
        assertNull(first.read(path))
        assertNull(first.readBinary("garden/attachment/key"))
        assertEquals("Separate draft", second.read(path)?.getString("text"))
        disk.forgetLinkedDrafts(b.key, listOf(c))
        assertNull(second.read(path))
    }

    @Test fun anAccountRenameKeepsTheLinkButAReusedHandleMustBeSelectedAgain() {
        val disk = Memory()
        val original = com.hqbot.android.linked.LinkedChoices.read(JSONObject()).setLinked(b, a, "maple", true)
        disk.write("garden/links", original.json())
        fun read() = com.hqbot.android.linked.LinkedChoices.read(disk.read("garden/links")!!)
        disk.rebindLinkedBot(a.copy(name = "Studio North"), listOf(a, b, c), "maple", "winter")
        assertTrue(read().includes(b, a, "winter"))
        assertFalse(read().includes(b, a, "maple"))
        disk.rebindLinkedBot(a, listOf(a, b, c), "winter", null)
        assertFalse(read().includes(b, a, "winter"))
        disk.write("garden/links", original.json())
        disk.forgetLinkedDrafts(a.key, listOf(b, c))
        assertFalse(read().includes(b, a, "maple"))
    }

    @Test fun cachedRosterExcludesHiddenBotsAndNeverReadsAConsultingAccountByName() {
        val disk = Memory()
        disk.write("garden/roster", obj("bots" to JSONArray(listOf(Bot("main", "Maple").json(),
            Bot("other", "Other", hidden = true).json())), "threads" to JSONArray(listOf(row.json()))))
        val roster = disk.linkedRoster(b)
        assertEquals(Standby.CACHED, roster.state)
        assertEquals("main", roster.rows.single().bot.key)
        assertEquals(row.sid, roster.rows.single().recent?.sid)
        assertTrue(disk.linkedRoster(c.copy(name = b.name)).rows.isEmpty())
    }
}
