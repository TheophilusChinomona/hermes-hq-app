package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MessageReactionsTest {
    private val ref = ThreadRef("otto", "studio", "Sample")
    private val before = Bubble("10", "assistant", "Sketch", rowId = 10)
    private val chat = ChatSnapshot(ref, "live", listOf(before))
    private fun like(author: String, at: Double? = null, emoji: String = "👍") =
        obj("author" to author, "emoji" to emoji, "at" to at)

    @Test fun olderMetadataAndNewestPerAuthorAndOrderArePreserved() {
        val rows = JSONArray().put(like(" AGENT ", 20.0)).put(like("user", 10.0)).put(like("agent", 5.0, "❓"))
            .put(like("guest", 50.0, "💡")).put(like("guest", 50.0, "❤️"))
        val metadata = obj("reactions" to rows)
        val reactions = reactionList(obj("display_metadata" to metadata.toString()))
        assertEquals(reactions, reactionList(obj("display_metadata" to metadata)))
        assertEquals(listOf("agent", "user", "guest"), reactions.map { it.author })
        assertEquals(listOf(ReactionBadge("👍", 2, true), ReactionBadge("❤️", 1, false)), reactions.badges())
        assertTrue(reactionList(obj("reactions" to JSONArray(), "display_metadata" to metadata)).isEmpty())
    }

    @Test fun repeatedTapOrReplacementChangesOnlyMyEntry() {
        val list = listOf(Reaction("👍", "agent"), Reaction("❤️", "user"), Reaction("👍", "guest"))
        assertEquals(list.filterNot { it.mine }, list.applying("❤️"))
        assertEquals(list.applying(null), list.applying("❤️"))
        assertEquals(listOf(ReactionBadge("👍", 3, true)), list.applying("👍").badges())
        assertEquals(1, list.applying("❓").count { it.mine })
    }

    @Test fun limitsAndInvalidValuesCannotTakeOverAChip() {
        val malformed = JSONArray().put("👍").put(like("agent", emoji = "\n"))
            .put(like("agent", emoji = "x".repeat(70))).put(like("agent", emoji = "x\ny"))
        repeat(72) { malformed.put(like("guest-$it")) }
        val result = reactionList(obj("reactions" to malformed))
        assertEquals(64, result.size)
        assertEquals("guest-0", result.first().author)
        assertFalse(result.any(Reaction::mine))
        assertTrue(reactionList(obj("display_metadata" to "{invalid")).isEmpty())
    }

    @Test fun storedRowUsesItsIdAndRetractionSerializesAsNull() {
        val row = before.copy(reactions = listOf(Reaction("❤️", "user")))
        val current = chat.copy(rows = listOf(row))
        val request = current.reactionRequest(row, "❤️")
        assertTrue(request.has("emoji") && request.isNull("emoji"))
        assertEquals("user", request.getString("author"))
        assertEquals("live", request.getString("session_id"))
        assertEquals(10, request.getInt("row_id"))
        assertFalse(request.has("newest_role"))
        assertEquals("❓", current.reactionRequest(row, "❓").getString("emoji"))
        assertThrows(IllegalArgumentException::class.java) { current.reactionRequest(row, "text") }
    }

    @Test fun newestRoleOnlyTargetsIdleUnambiguousRows() {
        val old = before.copy(rowId = null)
        val last = old.copy(key = "later")
        val current = chat.copy(rows = listOf(old, last))
        assertFalse(current.canReact(old))
        assertFalse(current.copy(running = true).canReact(last))
        assertFalse(current.copy(rows = listOf(old, last, last)).canReact(last))
        assertFalse(current.copy(runtime = "").canReact(last))
        val req = current.reactionRequest(last, "👍")
        assertEquals("assistant", req.text("newest_role"))
        assertFalse(req.has("row_id"))
        val updated = current.withReactions(last, obj("row_id" to 13, "reactions" to JSONArray().put(like("user"))))
        assertEquals(13L, updated.rows.last().reactionTarget)
        assertNull(updated.rows.last().rowId)
    }

    @Test fun failedAndStreamingAndToolRowsCannotBeTargeted() {
        for (bad in listOf(before.copy(failed = true), before.copy(partial = true),
            before.copy(role = "system"), before.copy(role = "reasoning"), before.copy(role = "tool"))) {
            assertFalse(chat.copy(rows = listOf(bad)).canReact(bad))
        }
        assertFalse(chat.copy(thread = ref.copy(archived = true)).canReact(before))
    }

    @Test fun replyIsCheckedAgainstSessionProfileAndRow() {
        val good = obj("reactions" to JSONArray().put(like("agent")), "row_id" to 10)
        for (result in listOf(JSONObject(), good.copyObject().put("ok", false),
            good.copyObject().put("profile", "other"), good.copyObject().put("session_id", "other"),
            good.copyObject().put("row_id", 11), good.copyObject().put("row_id", 10.5))) {
            assertThrows(GatewayError::class.java) { chat.withReactions(before, result) }
        }
        assertTrue(before.reactions.isEmpty())
    }

    @Test fun allAuthorsRoundTripThroughHistoryAndCache() {
        val list = JSONArray().put(like("agent")).put(like("user")).put(like("visitor", emoji = "💡"))
        val current = chat.withReactions(before, obj("row_id" to 10, "reactions" to list))
        val restored = checkNotNull(cachedSnapshot(current.cache()))
        assertEquals(listOf(ReactionBadge("👍", 2, true), ReactionBadge("💡", 1, false)), restored.rows.single().reactions.badges())
        val streamed = chat.consume(GatewayEvent("message.complete", "live",
            obj("run_id" to "new", "text" to "Another answer", "reactions" to list)))
        assertEquals(current.rows.single().reactions, streamed.rows.last().reactions)
    }
}
