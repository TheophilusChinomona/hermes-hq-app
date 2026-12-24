package com.hqbot.android

import com.hqbot.android.teammates.*
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ChatActivitySourceTest {
    private val owner = TeammateScope("gateway", "default", "room", "runtime", 2, "connection", true)
    private fun row(n: Long) = obj("row_id" to n, "role" to "tool", "text" to "Proof $n", "name" to "read_file")
    private val first = obj("session_id" to "runtime", "profile" to "default", "stored_session_id" to "room",
        "last_sequence" to 3, "execution_generation" to 2,
        "display_messages" to JSONArray().put(row(7)).put(row(8)))
    private val source = ChatActivitySource.read(first, 2)

    @Test fun onlyPublicDisplayRowsSurviveAndHiddenContentSeparatesGroups() {
        val raw = row(1).put("text", "unprojected")
        val page = first.copyObject().put("messages", JSONArray().put(raw))
            .put("display_messages", JSONArray().put(row(2)).put(row(3).put("model_only", true))
                .put(row(4).put("display_metadata", obj("private" to true))).put(row(5)))
        val view = ChatActivitySource.read(page, 2).window(owner, emptySet()).value
        assertFalse(view.toString().contains("unprojected"))
        assertEquals(listOf(2L, 0L, 0L, 5L), view.rows("display_messages").map { it.optLong("row_id") })
        assertTrue(ChatActivitySource.read(page.put("hidden", true), 2).display.isEmpty())
    }

    @Test fun earlierPagesKeepProgressAndRejectDifferentOwners() {
        val page = obj("profile" to "ivy", "display_messages" to JSONArray().put(row(6)))
        assertSame(source, source.withPage(page, true))
        page.put("profile", "default").put("stored_session_id", "other")
        assertSame(source, source.withPage(page, true))
        page.remove("stored_session_id")
        val update = GatewayEvent("todo.updated", "runtime", obj("revision" to 4, "admission_id" to "job"), 8)
        val merged = source.event(update, 2, 100).withPage(page, true)
        val window = merged.window(owner, emptySet(), extending = true)
        assertEquals(8, window.value.getLong("last_sequence"))
        assertEquals("job", window.todoRun)
        assertEquals(listOf(6, 7, 8), merged.display.map { it.getInt("row_id") })
        assertEquals(source.stream, merged.stream)
        assertNotEquals(source.stream, ChatActivitySource.read(first, 2).stream)
    }

    @Test fun eventLogIsBoundedScopedAndEphemeral() {
        var chat = ChatSnapshot(ThreadRef("default", "room", "Gallery"), "runtime", generation = 2,
            activity = source, subscription = "active")
        repeat(111) {
            chat = chat.consume(GatewayEvent("todo.updated", "runtime", obj("revision" to it), it + 1L))
        }
        val activity = chat.activity!!
        assertEquals(96, activity.frames.size)
        assertEquals(111L, activity.frames.last().serial)
        assertFalse(chat.cache().has("activity"))
        val hidden = obj("private" to true, "todos" to JSONArray())
        assertSame(activity, activity.event(GatewayEvent("todo.updated", "runtime", hidden), 2, 2))
        val reset = activity.event(GatewayEvent("message.start", "runtime", obj()), 3, 5)
        assertEquals(1, reset.frames.size)
        assertTrue(reset.display.isEmpty())
        assertNotEquals(activity.stream, reset.stream)
    }

    @Test fun projectionsNeverHideActionableDuplicatedOrInterleavedMessages() {
        val rows = (7..8).map { Bubble("row-$it", "tool", "Step $it", rowId = it.toLong()) }
        val parts = (7..8).map { SavedUpdate("row:$it", UpdateKind.Tool, "Title", "Body", null, null) }
        fun projection(items: List<Bubble>, protect: Set<String> = emptySet(), replace: Boolean = true) =
            ActivityRows.build(items, TeammateState(updates = listOf(SavedGroup("row:7", "Progress", parts, replace))), protect)
        assertEquals(listOf(rows.first()), projection(rows).rows)
        assertEquals(rows, projection(rows, setOf("row-8")).rows)
        assertEquals(rows, projection(rows, replace = false).rows)
        for (barrier in listOf(rows.last().copy(protectedTurn = true), rows.last().copy(reaction = "heart"),
            rows.last().copy(outputClipped = true), rows.last().copy(partial = true))) {
            assertEquals(2, projection(listOf(rows.first(), barrier)).rows.size)
        }
        assertEquals(3, projection(rows + rows.first()).rows.size)
        val extra = listOf(rows.first(), Bubble("new", "user", "Keep me"), rows.last())
        assertEquals(extra, projection(extra).rows)
    }

    @Test fun dismissedItemsAreBoundToTheirLocalOwnerAndNeverContainChatText() {
        val record = TeammateLocal(owner.localOwner(), emptyList(), DismissedPlan("job", 4)).record()
        assertEquals(4L, record.localActivity(owner).progress?.revision)
        assertFalse(record.has("title"))
        val grants = teamMethods(obj("methods" to JSONArray(listOf("subagent.list"))))
        assertEquals(listOf("subagent.list"), grants.map { it.wire })
    }
}
