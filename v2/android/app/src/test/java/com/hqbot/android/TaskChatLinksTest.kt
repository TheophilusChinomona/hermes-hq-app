package com.hqbot.android

import com.hqbot.android.work.PlanSnapshot
import com.hqbot.android.work.WorkDemo
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.WorkClient
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate

class TaskChatLinksTest {
    private val bots = listOf(Bot("ivy", "Ivy", primaryChat = "main"), Bot("otto", "Otto"))
    private val profiles = bots.map { it.key }

    private fun row(id: String, sid: String, owner: String = "ivy") =
        obj("id" to id, "title" to "Tour $id", "rev" to 1, "who" to "bot", "bot" to owner,
            "chat" to obj("profile" to owner, "session_id" to sid))
    private fun index(vararg rows: JSONObject) = PlanSnapshot(obj("tasks" to JSONArray(rows.toList())))
        .taskDirectory("maple", 3, profiles, JSONObject())

    @Test fun keysIncludeTheOwnerAndOnlyTaskLinksQualify() {
        val source = row("source", "raw").apply {
            remove("chat")
            put("source", obj("profile" to "ivy", "session_id" to "raw"))
        }
        val data = index(row("one", "tour"), row("same", "tour"), row("other", "tour", "otto"),
            row("foreign", "elsewhere", "rain"), row("bad", "../id"), source)
        assertEquals(setOf(threadKey("ivy", "tour"), threadKey("otto", "tour")), data.keys)
        assertEquals("one", data.linked.first().planChat?.item)
        assertTrue(data.linked.all { it.hidden && !it.fresh && it.planChat?.account == "maple" })
    }

    @Test fun linkedMetadataCannotRedirectToAnotherOwnerOrPrimary() {
        val data = index(row("a", "alpha"), row("b", "beta").put("bot", "otto"),
            row("c", "main"), row("d", "retired"), row("e", "managed"), row("f", "other", "otto"))
        assertEquals(5, data.linked.size)
        val states = listOf(ThreadRef("ivy", "retired", "Visit", archived = true),
            ThreadRef("ivy", "managed", "Visit", protected = true))
        val visible = data.visible(bots, listOf("otto"), states, emptySet())
        assertEquals(listOf("alpha"), visible.map { it.sid })
        assertTrue(data.copy(enabled = false).visible(bots, emptySet(), states, emptySet()).isEmpty())
        assertTrue(data.visible(bots, listOf("otto"), states, setOf(visible.single().key)).isEmpty())
    }

    @Test fun localFallbackOnlyForGatewaysWithNoKnownBinding() {
        val blank = row("first", "old").apply { remove("chat") }
        val local = obj("task.first" to obj("profile" to "ivy", "session_id" to "local"))
        fun read() = PlanSnapshot(obj("tasks" to JSONArray().put(blank))).taskDirectory("maple", 1, profiles, local)
        assertEquals("local", read().linked.single().sid)
        blank.put("chat", JSONObject.NULL)
        assertTrue(read().linked.isEmpty())
    }

    @Test fun everyUnreadSurvivesTheThreeRowLimitAndManualRowsAreKept() {
        val data = index(*(1..6).map { row(it.toString(), "t$it") }.toTypedArray())
        val sessions = (1..6).map { ThreadRef("ivy", "t$it", "Session", updated = it * 100L, unread = it <= 4) }
        val visible = data.visible(bots, emptySet(), sessions, emptySet())
        val original = ChatsUnderRows(listOf(ThreadRef("ivy", "shortcut", "Early plans")), 2)
        val result = original.withTasks("ivy", visible)
        assertEquals(listOf("shortcut", "t4", "t3", "t2", "t1"), result.shown.map { it.sid })
        assertEquals(4, result.more)
        assertEquals(4, original.withTasks("ivy", data.linked).shown.size)
        assertEquals(original, original.withTasks("otto", visible))
    }

    @Test fun sampleEditsBelongToOneWindowOnly() = runBlocking {
        val a = Account.demo.copy(key = "demo-" + id())
        val b = Account.demo.copy(key = "demo-" + id())
        val demo = WorkDemo.forAccount(a.key, "default")
        demo.request(com.hqbot.android.work.TASKS, "POST", obj("title" to "Check curtains", "due" to LocalDate.now().toString()))
        suspend fun count(who: Account) =
            PlanRepository(WorkClient(WorkDemo.forAccount(who.key, "ivy"))).fetch().moreCount(LocalDate.now())
        assertEquals("3 due today", count(a))
        assertEquals("2 due today", count(b))
        WorkDemo.discard(a.key)
        WorkDemo.discard(b.key)
    }

    @Test fun sampleDataNeverTouchesThePersistentStore() {
        val store = DemoStore(object : LocalStore {
            override fun read(key: String): JSONObject = error("persistent")
            override fun write(key: String, data: JSONObject) = error("persistent")
            override fun remove(key: String) = error("persistent")
            override fun removeHistory(account: String, legacy: Collection<String>) = error("persistent")
            override fun removeAccount(account: String) = error("persistent")
        })
        val one = "demo-" + id()
        val two = "demo-" + id()
        for (owner in listOf(one, two, "demo")) {
            store.write("$owner/draft/x", obj("name" to owner))
            store.writeBinary("$owner/upload", byteArrayOf(3))
        }
        store.removeAccount(one)
        assertNull(store.read("$one/draft/x"))
        assertEquals(two, store.read("$two/draft/x")?.text("name"))
        assertArrayEquals(byteArrayOf(3), store.readBinary("$two/upload"))
        assertTrue(Account.sample("demo"))
        assertFalse(Account.sample("demo-shared"))
    }
}
