package com.hqbot.android.tilecreation

import com.hqbot.android.library.PINS_KEY
import com.hqbot.android.library.json
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TileRecoveryTest {
    @Test fun confirmedConflictRequiresFreshReviewButAmbiguousConflictRetainsSaveIntent() = runBlocking<Unit> {
        for (complete in listOf(true, false)) {
            val example = TileExample()
            val engine = example.engine()
            val reply = example.ready(engine)
            val review = engine.reviewFiles(reply, reply.paths)
            val conflict = json("expected" to 1)
            if (complete) conflict.put("actual", 2)
            // Simulate the gateway declining this edit before committing it.
            val declined = json("ok" to false, "applied" to json("ui_meta" to false,
                "ui_meta_conflicts" to json(PINS_KEY to conflict)))
            example.connection.shortCircuit = { method -> declined.takeIf { method == "profiles.configure" } }
            tileFailure { engine.finish(review) }
            assertEquals(1, example.count("profiles.configure"))
            assertEquals(2, example.room.board().pins.size)
            val restored = example.engine()
            val work = restored.inbox().requests.single()
            assertEquals(complete, work.saving.isEmpty())
            tileFailure { engine.finish(review) }
            if (complete) {
                val fresh = restored.check(work) as TileReply.Files
                val second = restored.reviewFiles(fresh, fresh.paths)
                assertEquals(1, example.count("profiles.configure"))
                example.connection.shortCircuit = { null }
                restored.finish(second)
                assertEquals(2, example.count("profiles.configure"))
            } else {
                assertEquals(SAVE_UNKNOWN, (restored.check(work) as TileReply.Status).message)
                assertEquals(1, example.count("profiles.configure"))
            }
            assertEquals(1, example.count("prompt.submit"))
        }
    }

    @Test fun evenTheSameOwnerNeedsNewReviewAfterConnectionReplacement() = runBlocking<Unit> {
        val example = TileExample()
        var other = example.other
        val engine = TileCreation(example.connection, example.room.store, { other })
        val review = engine.prepare(example.target("Ivy"), "Weekly prints")
        other = RecordingTileApi(example.room.api("Ivy"))
        assertEquals(SCOPE_CHANGED, tileFailure { engine.send(review) })
        assertFalse("prompt.submit" in other.calls)
        assertFalse("prompt.submit" in example.other.calls)
    }

    @Test fun noEchoWithoutAdmissionOrWrongReceiptCanReleaseFiles() = runBlocking<Unit> {
        val lost = TileExample()
        lost.room.next = SampleReply.Delay
        val engine = lost.engine()
        val work = lost.submitted(engine)
        lost.room.complete(work.session.stored)
        lost.connection.transform = { method, data ->
            if (method == "session.transcript") data.getJSONArray("rows").getJSONObject(0).remove("admission_id")
            data
        }
        assertEquals(UNCERTAIN, tileFailure { engine.check(work) })
        assertEquals(0, lost.connection.downloaded)
        assertEquals(1, lost.count("prompt.submit"))
        val confirmed = TileExample()
        val session = confirmed.engine()
        val ready = confirmed.ready(session)
        for (kind in 0..4) {
            confirmed.connection.transform = { method, data ->
                if (method == "prompt.receipt") {
                    when (kind) {
                        0 -> data.getJSONObject("ref").put("session_id", "wrong")
                        1 -> data.getJSONObject("ref").put("profile_id", "wrong")
                        2 -> data.put("admission_id", "different")
                        3 -> data.put("execution_generation", 2)
                        4 -> data.put("forwarded", true)
                    }
                }
                data
            }
            tileFailure { session.reviewFiles(ready, ready.paths) }
        }
        assertEquals(0, confirmed.connection.downloaded)
        assertEquals(0, confirmed.count("profiles.configure"))
    }

    @Test fun onlyTheFinalPublicReplyOnTheExactTurnQualifies() = runBlocking<Unit> {
        val example = TileExample()
        val engine = example.engine()
        val work = example.ready(engine).work
        for (kind in 0..17) {
            example.connection.transform = { method, data ->
                if (method == "session.transcript") {
                    val rows = data.getJSONArray("rows")
                    val ask = rows.getJSONObject(0)
                    val answer = rows.getJSONObject(1)
                    when (kind) {
                        0 -> ask.put("text", "Changed\n\nTile request ${work.id}")
                        1 -> answer.put("role", "tool")
                        2 -> answer.put("display_kind", "hidden")
                        3 -> answer.put("delivery", "job")
                        4 -> answer.put("row_kind", "compaction")
                        5 -> answer.put("admission_id", "different")
                        6 -> answer.put("display_metadata", json("model_only" to true))
                        7 -> answer.put("display_metadata", """{"commentary":true}""")
                        8 -> answer.put("truncated", true)
                        9 -> answer.put("protectedTurn", true)
                        10 -> answer.put("phase", "commentary")
                        11 -> answer.put("files", JSONArray().put(json("path" to "/Studio/Other.html")))
                        12 -> answer.put("row_id", 1)
                        13 -> rows.put(json("row_kind" to "message", "role" to "user", "text" to "Another turn"))
                        14 -> data.put("session_id", "different")
                        15 -> data.put("subagent_id", "child")
                        16 -> { ask.put("run_id", "first"); answer.put("run_id", "second") }
                        17 -> answer.put("display_content", JSONArray().put(json("type" to "text",
                            "text" to answer.getString("text"), "forwarded" to true)))
                    }
                }
                data
            }
            tileFailure { engine.check(work) }
        }
        assertEquals(0, example.connection.downloaded)
        assertEquals(0, example.count("profiles.configure"))
    }

    @Test fun latestFirstPaginationHonorsResetAndCursorBoundaries() = runBlocking<Unit> {
        val example = TileExample()
        val engine = example.engine()
        val reply = example.ready(engine)
        var first = true
        example.connection.query = { method, parameters ->
            if (method == "session.transcript") first = !parameters.has("cursor")
        }
        for (mode in 0..2) {
            example.connection.transform = { method, data ->
                if (method == "session.transcript") {
                    val rows = data.getJSONArray("rows")
                    data.put("rows", JSONArray().put(rows.getJSONObject(if (first) 1 else 0)))
                    data.put("reset", first || mode == 1)
                    if (first || mode == 2) data.put("next_cursor", "previous")
                }
                data
            }
            if (mode == 0) assertEquals(reply, engine.check(reply.work))
            else tileFailure { engine.check(reply.work) }
        }
    }

    @Test fun questionsFailuresAndActiveFilesLeaveTheChatRecoverable() = runBlocking<Unit> {
        for (scenario in listOf(SampleReply.Clarify, SampleReply.Failed, SampleReply.Unsafe)) {
            val example = TileExample()
            example.room.next = scenario
            val engine = example.engine()
            val work = example.submitted(engine)
            example.room.complete(work.session.stored)
            val state = engine.check(work)
            if (scenario == SampleReply.Unsafe) {
                val reply = state as TileReply.Files
                assertEquals(BAD_FILE, tileFailure { engine.reviewFiles(reply, reply.paths) })
            } else assertTrue(state is TileReply.Status && !state.waiting)
            assertEquals(work.session.stored, engine.openChat(work).sessionId)
            engine.dismiss(work)
            tileFailure { engine.openChat(work) }
            assertEquals(0, example.count("profiles.configure"))
            assertEquals(1, example.count("prompt.submit"))
        }
    }

    @Test fun reviewCannotSurviveAChangedReplyBoardOrExpiredRequest() = runBlocking<Unit> {
        for (kind in 0..3) {
            val example = TileExample()
            val engine = example.engine()
            val reply = example.ready(engine)
            val result = engine.reviewFiles(reply, reply.paths)
            example.connection.transform = { method, data ->
                if (kind == 0 && method == "session.transcript") data.getJSONArray("rows")
                    .getJSONObject(1).put("text", "A different answer.\nMEDIA:${reply.paths.single()}")
                if (kind == 1 && method == "profiles.list") data.getJSONArray("profiles")
                    .getJSONObject(0).getJSONObject("ui_meta_revisions").put(PINS_KEY, 9)
                data
            }
            if (kind == 2) example.time += REVIEW_LIFETIME
            if (kind == 3) { engine.suspendReviews(); engine.resumeReviews() }
            tileFailure { engine.finish(result) }
            assertEquals(0, example.count("profiles.configure"))
            example.time += REQUEST_LIFETIME
            assertTrue((engine.check(reply.work) as TileReply.Status).message.contains("expired"))
            tileFailure { engine.reviewFiles(reply, reply.paths) }
        }
    }

    @Test fun localRecordsContainNoCopyOfDescriptionsFilesPathsOrApprovals() = runBlocking<Unit> {
        val example = TileExample()
        val engine = example.engine()
        val board = example.room.board()
        val pin = board.pins.first()
        val words = "Show the four imaginary studio collections"
        val work = example.submitted(engine, TileTarget.existing(board, pin, TileOperation.Duplicate), words)
        val key = "hq.tilecreation.v1.${work.scope}"
        val raw = checkNotNull(example.room.store.read(key))
        assertFalse(raw.contains(words))
        assertFalse(raw.contains("Studio"))
        assertFalse(raw.contains(pin.value))
        assertFalse(raw.contains("approved"))
        assertFalse(raw.contains("MEDIA:"))
        assertNull(example.room.store.read("hq.tilecreation.v1." + creationScope(example.connection.accountId, "Ivy", false)))
        assertNotEquals(work.scope, creationScope(example.connection.accountId, work.target.bot, true))
        assertNotEquals(work.scope, creationScope("other-account", work.target.bot, false))
        val invalid = JSONObject(raw).put("scope", creationScope("other-account", work.target.bot, false)).toString()
        assertTrue(example.room.store.compareAndSet(key, raw, invalid))
        val recovered = example.engine().inbox()
        assertTrue(recovered.unavailable)
        assertTrue(recovered.requests.isEmpty())
        tileFailure { engine.prepare(example.target(), "Studio totals") }
        assertEquals(1, example.count("prompt.submit"))
    }

    @Test fun storageAndCompareAndSetFailuresCannotLeadToUntrackedSendsOrSaves() = runBlocking<Unit> {
        val example = TileExample()
        var fail = true
        val guarded = object : TileCreationStore by example.room.store {
            override suspend fun compareAndSet(key: String, expected: String?, replacement: String?): Boolean =
                !fail && example.room.store.compareAndSet(key, expected, replacement)
        }
        val engine = example.engine(guarded)
        tileFailure { example.submitted(engine) }
        assertEquals(0, example.count("prompt.submit"))
        fail = false
        val reply = example.ready(engine)
        val preview = engine.reviewFiles(reply, reply.paths)
        fail = true
        tileFailure { engine.finish(preview) }
        assertEquals(0, example.count("profiles.configure"))
        assertEquals(reply.work, engine.inbox().requests.single())
        fail = false
        engine.dismiss(reply.work)
        tileFailure { engine.dismiss(reply.work) }
        assertTrue(engine.inbox().requests.isEmpty())
    }
}
