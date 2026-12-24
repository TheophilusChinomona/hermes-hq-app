package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TurnRevisionTest {
    private val ref = ThreadRef("ivy", "chat", "Color")
    private val history = listOf(
        Bubble("7", "user", "First?", rowId = 7),
        Bubble("8", "assistant", "First.", rowId = 8),
        Bubble("10", "user", "Last?", rowId = 10),
        Bubble("11", "tool", "Fetched.", rowId = 11),
        Bubble("12", "assistant", "Last.", rowId = 12))
    private val chat = ChatSnapshot(ref, "rt", history, generation = 2, revision = 4)
    private fun plan(index: Int = 4, kind: RevisionKind = RevisionKind.REGENERATE,
                     via: RevisionProtocol = RevisionProtocol.CANONICAL) = TurnPlan.from(chat, history[index], kind, via)!!

    @Test fun onlyLatestAnswerCanBeRegeneratedAndOnlyUserCanBeRewound() {
        val edit = plan(0, RevisionKind.EDIT)
        assertEquals(4, edit.removed)
        assertEquals("Next?", edit.words(" Next? "))
        assertThrows(GatewayError::class.java) { edit.words("First?") }
        assertThrows(GatewayError::class.java) { edit.words(" ") }
        assertTrue(edit.cut().rows.isEmpty())
        val last = plan()
        assertEquals(2, last.start)
        assertEquals(2, last.removed)
        assertEquals("Last?", last.words("untrusted"))
        assertEquals(history.take(2), last.cut().rows)
        for (index in 0..3) assertNull(TurnPlan.from(chat, history[index], RevisionKind.REGENERATE, RevisionProtocol.CANONICAL))
        for (index in listOf(1, 3, 4)) assertNull(TurnPlan.from(chat, history[index], RevisionKind.REWIND, RevisionProtocol.CANONICAL))
        assertNull(TurnPlan.from(chat, history[2], RevisionKind.REWIND, RevisionProtocol.MOBILE))
        assertNull(TurnPlan.from(chat, history[2], RevisionKind.RERUN, RevisionProtocol.CANONICAL))
    }

    @Test fun doesNotResubmitAttachmentProjectionsCommandsOrUnsavedRows() {
        val row = history[2]
        for (blocked in listOf(row.copy(protectedTurn = true), row.copy(partial = true), row.copy(text = "/approve"),
                row.copy(quote = "A quote"), row.copy(failed = true), row.copy(rowId = null), row.copy(rowId = -1),
                row.copy(media = listOf(ChatMedia("map.png", "image/png", sampleFile = "example"))))) {
            val changed = chat.copy(rows = history.take(2) + blocked + history.drop(3))
            assertNull(TurnPlan.from(changed, blocked, RevisionKind.EDIT, RevisionProtocol.CANONICAL))
            assertNull(TurnPlan.from(changed, history.last(), RevisionKind.REGENERATE, RevisionProtocol.MOBILE))
        }
        for (field in listOf("protected_turn", "content_truncated", "truncated", "summarized", "voice_turn", "partial"))
            assertTrue(Bubble.parse(row.json().put(field, true), 1)!!.protectedTurn)
        assertTrue(Bubble.parse(row.json().put("attachment_refs", JSONArray().put("one")), 1)!!.protectedTurn)
    }

    @Test fun ignoreBusyHiddenManagedArchivedOrAmbiguousRows() {
        for (blocked in listOf(chat.copy(running = true), chat.copy(held = true), chat.copy(revision = -1),
                chat.copy(thread = ref.copy(archived = true)), chat.copy(thread = ref.copy(hidden = true)),
                chat.copy(thread = ref.copy(protected = true)), chat.copy(thread = ref.copy(sid = "")),
                chat.copy(rows = history + history[2]), chat.copy(questions = listOf(
                    requireNotNull(Question.parse(obj("prompt_id" to "q", "question" to "Help?"), "rt", "clarify")))))) {
            assertNull(TurnPlan.from(blocked, history[2], RevisionKind.EDIT, RevisionProtocol.CANONICAL))
        }
    }

    @Test fun mobileProtocolConfirmsTheExactBoundaryAndRebindsSurvivingRows() {
        val work = plan(via = RevisionProtocol.MOBILE)
        val params = work.truncateParams(chat, Draft("Last?"))
        assertEquals(10L, params.getLong("truncate_before_row_id"))
        assertTrue(params.getBoolean("confirm_truncate"))
        assertTrue(params.getBoolean("confirm_empty_truncate"))
        assertFalse(params.has("confirm_deep_truncate"))
        assertEquals("[7,8,10,11,12]", params.getJSONArray("rebind_survivor_row_ids").toString())
        val (head, receipt) = work.afterTruncation(obj("status" to "streaming", "user_row_id" to 23,
            "survivor_row_id_map" to obj("7" to 21, "8" to JSONObject.NULL)))
        assertEquals(21L, head.rows.first().rowId)
        assertNull(head.rows.last().rowId)
        assertEquals(23L, receipt.userRowId)
        assertThrows(GatewayError::class.java) { work.afterTruncation(obj("status" to "queued")) }
    }

    @Test fun staleMobileResponsesDoNotGrantConsentToOtherTurns() {
        val work = plan(via = RevisionProtocol.MOBILE)
        for (fresh in listOf(chat.copy(runtime = "other"), chat.copy(generation = 3), chat.copy(revision = 7),
                chat.copy(held = true), chat.copy(rows = history.take(4)), chat.copy(rows = history.drop(3)),
                chat.copy(rows = history + Bubble("20", "user", "New", rowId = 20)))) {
            assertThrows(GatewayError::class.java) { work.truncateParams(fresh, Draft("Last?")) }
        }
        assertThrows(GatewayError::class.java) { work.truncateParams(chat, Draft("Wrong")) }
    }

    @Test fun canonicalRewindAndSendAreOrderedAndFencedAgainstAConcurrentTurn() = runTest {
        for (scenario in listOf("stable", "stale", "changedHead", "differentRuntime", "wrongTail", "lost", "left", "failedPost", "rewind")) {
            var scene = chat
            val calls = mutableListOf<String>()
            val work = if (scenario == "rewind") plan(2, RevisionKind.REWIND) else plan()
            val client = object : MobileGateway by DemoGateway("ivy", SampleWorkspace(), this, {}) {
                override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                    calls += method
                    if (method == "session.resume") return obj("session_id" to "rt", "stored_session_id" to "chat",
                        "profile" to "ivy", "revision" to if (scenario == "stale") 5 else 4, "execution_generation" to 2)
                    assertEquals("session.mutate", method)
                    assertEquals(10L, params.getJSONObject("payload").getLong("target_message_id"))
                    assertEquals(4, params.getInt("expected_revision"))
                    assertEquals(2, params.getInt("expected_generation"))
                    assertEquals("rewind", params.text("operation"))
                    if (scenario == "lost") throw GatewayError("Lost receipt")
                    return obj("session_id" to "rt", "revision" to 5, "execution_generation" to 3, "operation" to "rewind")
                }
                override suspend fun open(thread: ThreadRef, draft: Draft): ChatSnapshot {
                    calls += "open"
                    return chat.copy(revision = if (scenario == "changedHead") 6 else 5, generation = 3,
                        runtime = if (scenario == "differentRuntime") "other" else "rt",
                        rows = if (scenario == "wrongTail") history.take(1) else history.take(2))
                }
                override suspend fun post(chat: ChatSnapshot, draft: Draft, files: List<FileContent>, model: ModelChoice): Receipt {
                    calls += "submit"
                    assertEquals(5L, chat.revision)
                    assertEquals(3L, chat.generation)
                    assertEquals("Last?", draft.text)
                    if (scenario == "failedPost") throw GatewayError()
                    return Receipt("started")
                }
            }
            val outcome = runCatching { work.execute(client, if (work.replaces) Draft("Last?") else null,
                { scene == it && !(scenario == "left" && "open" in calls) }, {}, { scene = it }, { fail() }) }
            assertEquals(scenario, scenario in setOf("stable", "rewind"), outcome.isSuccess)
            assertEquals(scenario, if (scenario == "stale") 0 else 1, calls.count { it == "session.mutate" })
            assertEquals(scenario, if (scenario in setOf("stable", "failedPost")) 1 else 0, calls.count { it == "submit" })
        }
    }

    @Test fun excerptPreservesSelectionDirectionAndContentWithoutSplittingSurrogatePairs() {
        val s = "abc 🌳 xy"
        assertEquals("🌳", selectedExcerpt(s, androidx.compose.ui.text.TextRange(6, 4), 6))
        assertNull(selectedExcerpt(s, androidx.compose.ui.text.TextRange(4, 5), 6))
        assertNull(selectedExcerpt(s, androidx.compose.ui.text.TextRange(1, 8), 5))
        assertNull(selectedExcerpt(s, androidx.compose.ui.text.TextRange(2), 6))
        assertNull(selectedExcerpt(s, androidx.compose.ui.text.TextRange(3, 4), 6))
    }
}
