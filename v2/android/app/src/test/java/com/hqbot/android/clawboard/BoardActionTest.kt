package com.hqbot.android.clawboard

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BoardActionTest {
    private class Gateway {
        private val demo = WorkboardDemo()
        var owner = demo.owner.copy(demo = false)
        var active = true
        var time = 20L
        val inventory = demo.read(CARD_LIST, JSONObject())
        val card = inventory.getJSONArray("cards").getJSONObject(0)
        val sessions = demo.read(CHAT_LIST, JSONObject().put("agentId", "otto"))
        val reads = mutableListOf<String>()
        val writes = mutableListOf<Pair<String, JSONObject>>()
        var changed = 0
        var last: ReviewedBoardAction? = null
        var beforeRead: suspend (String) -> Unit = {}
        var beforeConsume: suspend () -> Unit = {}
        var respond: suspend (JSONObject) -> JSONObject = { JSONObject().put("ok", true) }
        var consume = true

        fun editor(cardId: String? = "sample-proof", boardId: String? = "default"): ReviewedBoardAction.Session {
            val opening = owner
            val link = BoardLink(opening, { active && owner == opening }, read = { method, params ->
                reads.add(method)
                beforeRead(method)
                when (method) {
                    CARD_LIST -> {
                        assertEquals(0, params.length())
                        JSONObject(inventory.toString())
                    }
                    CHAT_LIST -> {
                        assertEquals(setOf("agentId", "limit", "rowMode", "includeDerivedTitles"),
                            params.keys().asSequence().toSet())
                        assertEquals("compact", params.getString("rowMode"))
                        assertEquals(30, params.getInt("limit"))
                        assertEquals("otto", params.getString("agentId"))
                        assertTrue(params.getBoolean("includeDerivedTitles"))
                        JSONObject(sessions.toString())
                    }
                    else -> error("Unexpected read")
                }
            }, submit = { action ->
                last = action
                beforeConsume()
                if (consume) {
                    val body = action.consume()
                    writes.add(action.method to JSONObject(body.toString()))
                    respond(body)
                } else JSONObject().put("ok", true)
            }, onChanged = { changed++ })
            return ReviewedBoardAction.Session(link, cardId, boardId) { time }.also { it.resume() }
        }
    }

    private fun ReviewedBoardAction.Session.draft() = checkNotNull(state.value.form).draft
    private fun ReviewedBoardAction.Session.pending() = checkNotNull(state.value.review)
    private suspend fun ReviewedBoardAction.Session.move(): BoardReview {
        open(BoardOperation.Move)
        edit(draft().copy(status = "done"))
        review()
        return pending()
    }

    private fun rejectsReuse(action: ReviewedBoardAction) {
        try {
            action.consume()
            fail("Reused action")
        } catch (_: IllegalStateException) {
            // Already consumed, revoked or no longer current.
        }
    }

    @Test fun createWithLinkedChatUsesOnlyTheVisibleFieldsAndConfirmsTheNewId() = runBlocking<Unit> {
        val gateway = Gateway()
        val editor = gateway.editor(null, null)
        assertTrue(gateway.reads.isEmpty())
        editor.open(BoardOperation.Create)
        editor.edit(editor.draft().pick(BoardTemplate.Docs).copy(
            boardId = "studio", title = "  Print guide ", notes = " Page proof ", priority = "high",
            agent = "otto", labels = "paper,  proof", chatKey = "agent:otto:paper",
        ))
        editor.review()
        val review = editor.pending()
        assertTrue(gateway.writes.isEmpty())
        assertEquals("Paper samples", review.change.chat?.title)
        assertTrue(review.change.effect.contains("automatically"))
        gateway.respond = { body ->
            gateway.inventory.getJSONArray("cards").put(body.put("id", "new-card").put("updatedAt", 15))
            JSONObject().put("ok", true).put("card", JSONObject().put("id", "new-card"))
        }
        editor.confirm(review)
        editor.confirm(review)
        assertEquals(listOf(CARD_LIST, CHAT_LIST, CARD_LIST, CHAT_LIST, CARD_LIST), gateway.reads)
        val (method, params) = gateway.writes.single()
        assertEquals("workboard.cards.create", method)
        assertEquals(setOf("title", "boardId", "agentId", "notes", "status", "priority", "labels", "sessionKey", "templateId"),
            params.keys().asSequence().toSet())
        assertEquals("Print guide", params.getString("title"))
        assertEquals("Page proof", params.getString("notes"))
        assertEquals("studio", params.getString("boardId"))
        assertEquals("todo", params.getString("status"))
        assertEquals("high", params.getString("priority"))
        assertEquals("otto", params.getString("agentId"))
        assertEquals("docs", params.getString("templateId"))
        assertEquals("agent:otto:paper", params.getString("sessionKey"))
        assertEquals("""["paper","proof"]""", params.getJSONArray("labels").toString())
        assertEquals("Card created.", editor.state.value.notice)
        assertEquals(1, gateway.changed)
        rejectsReuse(checkNotNull(gateway.last))
    }

    @Test fun sparseCreateNeedsNoChatGrantAndNeverGuessesABoard() = runBlocking<Unit> {
        val gateway = Gateway()
        gateway.owner = gateway.owner.copy(grants = setOf(CARD_LIST, BoardOperation.Create.method))
        val editor = gateway.editor(null, "studio")
        editor.open(BoardOperation.Create)
        assertEquals("studio", editor.draft().boardId)
        editor.edit(editor.draft().copy(title = "Paper samples"))
        editor.review()
        gateway.respond = { body ->
            gateway.inventory.getJSONArray("cards").put(body.put("id", "new-card"))
            JSONObject().put("ok", true)
        }
        editor.confirm(editor.pending())
        assertEquals(setOf("title", "boardId", "status", "priority"), gateway.writes.single().second.keys().asSequence().toSet())
        assertEquals(listOf(CARD_LIST, CARD_LIST, CARD_LIST), gateway.reads)
        val missing = gateway.editor(null, "unknown")
        missing.open(BoardOperation.Create)
        assertNull(missing.state.value.form)
        assertTrue(missing.state.value.needsRefresh)
    }

    @Test fun editClearsAssignmentExplicitlyAndPreservesTheVersionAndMultilineNotes() = runBlocking<Unit> {
        val gateway = Gateway()
        val editor = gateway.editor()
        editor.open(BoardOperation.Edit)
        editor.review()
        assertNull(editor.state.value.review)
        editor.edit(editor.draft().copy(notes = "One\nTwo\n", labels = "", agent = ""))
        editor.review()
        assertTrue(editor.pending().change.effect.contains("removes the assignment"))
        gateway.respond = { body ->
            val patch = body.getJSONObject("patch")
            patch.keys().asSequence().forEach { gateway.card.put(it, patch.get(it)) }
            gateway.card.put("updatedAt", 12)
            JSONObject().put("applied", true)
        }
        editor.confirm(editor.pending())
        val (method, params) = gateway.writes.single()
        assertEquals("workboard.cards.update", method)
        assertEquals(setOf("id", "expectedUpdatedAt", "patch"), params.keys().asSequence().toSet())
        assertEquals(10L, params.getLong("expectedUpdatedAt"))
        assertEquals("sample-proof", params.getString("id"))
        val patch = params.getJSONObject("patch")
        assertEquals(setOf("title", "notes", "priority", "agentId", "labels"), patch.keys().asSequence().toSet())
        assertTrue(patch.has("agentId") && patch.isNull("agentId"))
        assertEquals("One\nTwo\n", patch.getString("notes"))
        assertEquals(0, patch.getJSONArray("labels").length())
        assertEquals("Card saved.", editor.state.value.notice)
    }

    @Test(timeout = 10_000L) fun moveIsAStatusChangeOnlyAndDuplicateTapsNeverReplayTheWrite() = runBlocking<Unit> {
        val gateway = Gateway()
        val editor = gateway.editor()
        val review = editor.move()
        val started = CompletableDeferred<Unit>()
        val resume = CompletableDeferred<Unit>()
        gateway.beforeRead = { started.complete(Unit); resume.await() }
        gateway.respond = { body ->
            gateway.card.put("status", body.getString("status")).put("updatedAt", 12)
            JSONObject().put("ok", true)
        }
        val first = launch { editor.confirm(review) }
        started.await()
        editor.confirm(review)
        assertTrue(gateway.writes.isEmpty())
        resume.complete(Unit)
        first.join()
        val (method, params) = gateway.writes.single()
        assertEquals("workboard.cards.move", method)
        assertEquals(setOf("id", "status", "expectedUpdatedAt"), params.keys().asSequence().toSet())
        assertEquals("done", params.getString("status"))
        assertEquals("sample-proof", params.getString("id"))
        assertEquals(10L, params.getLong("expectedUpdatedAt"))
        assertEquals("Card moved.", editor.state.value.notice)
        assertEquals(1, gateway.changed)
    }

    @Test fun archiveAndRestoreUseTheSameVersionedMethodAndOppositeBooleans() = runBlocking<Unit> {
        val gateway = Gateway()
        val editor = gateway.editor()
        gateway.respond = { body ->
            val meta = gateway.card.getJSONObject("metadata")
            if (body.getBoolean("archived")) meta.put("archivedAt", 12) else meta.remove("archivedAt")
            gateway.card.put("updatedAt", body.getLong("expectedUpdatedAt") + 1)
            JSONObject().put("ok", true)
        }
        editor.open(BoardOperation.Archive)
        assertEquals("Archive card", editor.pending().change.verb)
        assertTrue(gateway.writes.isEmpty())
        editor.confirm(editor.pending())
        assertEquals("Card archived.", editor.state.value.notice)
        editor.open(BoardOperation.Archive)
        assertEquals("Restore card", editor.pending().change.verb)
        editor.confirm(editor.pending())
        assertEquals("Card restored.", editor.state.value.notice)
        assertEquals(listOf(true, false), gateway.writes.map { it.second.getBoolean("archived") })
        assertEquals(listOf(10L, 11L), gateway.writes.map { it.second.getLong("expectedUpdatedAt") })
        gateway.writes.forEach { (method, body) ->
            assertEquals("workboard.cards.archive", method)
            assertEquals(setOf("id", "expectedUpdatedAt", "archived"), body.keys().asSequence().toSet())
        }
    }

    @Test fun conflictKeepsTheDraftAndRebasesOnlyExplicitChangesAfterLoadingLatest() = runBlocking<Unit> {
        val gateway = Gateway()
        val editor = gateway.editor()
        editor.open(BoardOperation.Edit)
        editor.edit(editor.draft().copy(title = "Revised proof"))
        editor.review()
        val old = editor.pending()
        gateway.card.put("notes", "Fresh gateway notes").put("updatedAt", 18)
        editor.confirm(old)
        assertTrue(gateway.writes.isEmpty())
        assertTrue(editor.state.value.needsRefresh)
        assertEquals("Revised proof", editor.draft().title)
        editor.refresh()
        assertEquals("Fresh gateway notes", editor.draft().notes)
        assertEquals("Revised proof", editor.draft().title)
        editor.confirm(old)
        assertTrue(gateway.writes.isEmpty())
        editor.review()
        assertEquals(18L, editor.pending().change.before?.updatedAt)
        editor.back()
        editor.back()
        assertTrue(editor.state.value.discarding)
        editor.discard()
        assertNull(editor.state.value.form)
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun changedBoardCardStatusOrSessionNeverReachesTransport() = runBlocking<Unit> {
        val changes = listOf<(Gateway) -> Unit>(
            { it.card.getJSONObject("metadata").getJSONObject("automation").put("boardId", "studio") },
            { it.card.getJSONObject("metadata").put("archivedAt", 25) },
            { it.card.put("agentId", "ivy") },
            { it.card.put("updatedAt", 40) },
            { it.card.put("execution", JSONObject().put("status", "running")) },
            { it.inventory.getJSONArray("boards").getJSONObject(0).put("name", "Renamed") },
            { it.inventory.put("statuses", JSONArray().put("review")) },
            { it.inventory.put("cards", JSONArray()) },
        )
        for (change in changes) {
            val gateway = Gateway()
            val editor = gateway.editor()
            val review = editor.move()
            change(gateway)
            editor.confirm(review)
            assertTrue(editor.state.value.needsRefresh)
            assertNull(gateway.last)
        }
        val gateway = Gateway()
        val editor = gateway.editor(null)
        editor.open(BoardOperation.Create)
        editor.edit(editor.draft().copy(title = "Linked card", chatKey = "agent:otto:paper"))
        editor.review()
        gateway.sessions.getJSONArray("sessions").getJSONObject(0).put("sessionId", "replacement")
        editor.confirm(editor.pending())
        assertNull(gateway.last)
    }

    @Test fun revokedExpiredStoppedAndUnconsumedActionsCannotBeUsedLater() = runBlocking<Unit> {
        val gateway = Gateway()
        val editor = gateway.editor()
        val first = editor.move()
        editor.pause()
        editor.resume()
        editor.confirm(first)
        assertNull(gateway.last)
        editor.refresh()
        editor.review()
        val timed = editor.pending()
        gateway.time += ReviewedBoardAction.Session.REVIEW_MS
        editor.confirm(timed)
        assertNull(gateway.last)
        editor.refresh()
        editor.review()
        gateway.consume = false
        editor.confirm(editor.pending())
        rejectsReuse(checkNotNull(gateway.last))
        assertTrue(gateway.writes.isEmpty())
        assertEquals(0, gateway.changed)
        editor.refresh()
        editor.review()
        gateway.consume = true
        gateway.beforeConsume = { gateway.active = false }
        editor.confirm(editor.pending())
        gateway.active = true
        rejectsReuse(checkNotNull(gateway.last))
        assertTrue(gateway.writes.isEmpty())
        assertEquals(0, gateway.changed)
    }

    @Test fun noAutomaticRetryOrSuccessForMissingAmbiguousOrConflictingReceipts() = runBlocking<Unit> {
        for (result in listOf("lost", "unconfirmed", "wrong-id", "denied", "nothing", "no-readback")) {
            val gateway = Gateway()
            val editor = gateway.editor()
            val review = editor.move()
            gateway.respond = {
                if (result != "unconfirmed") gateway.card.put("status", "done")
                when (result) {
                    "lost" -> error("Fictional transport detail")
                    "wrong-id" -> JSONObject().put("ok", true).put("id", "other")
                    "denied" -> JSONObject().put("ok", false)
                    "nothing" -> JSONObject()
                    "no-readback" -> { gateway.beforeRead = { error("Fictional read failure") }; JSONObject().put("ok", true) }
                    else -> JSONObject().put("ok", true)
                }
            }
            editor.confirm(review)
            assertTrue(editor.state.value.uncertain)
            assertFalse(editor.state.value.notice.orEmpty().contains("Fictional"))
            editor.review()
            editor.confirm(review)
            editor.refresh()
            assertEquals(1, gateway.writes.size)
            assertEquals(3, gateway.reads.size)
            assertEquals(1, gateway.changed)
        }
    }

    @Test fun rejectsMismatchedContextUnsafeDraftsAndUnadvertisedChoices() = runBlocking<Unit> {
        val gateway = Gateway()
        val writable = gateway.owner
        for (owner in listOf(
            writable.copy(readOnly = true), writable.copy(profiles = setOf("ivy")),
            writable.copy(grants = setOf(CARD_LIST)), writable.copy(grants = boardWriteScopes.keys),
        )) {
            gateway.owner = owner
            gateway.editor().open(BoardOperation.Edit)
        }
        gateway.owner = writable
        gateway.editor("").open(BoardOperation.Create)
        gateway.editor(null).open(BoardOperation.Edit)
        gateway.editor().open(BoardOperation.Create)
        assertTrue(gateway.reads.isEmpty())
        val editor = gateway.editor(null)
        editor.open(BoardOperation.Create)
        val draft = editor.draft().copy(title = "Test card")
        listOf(
            draft.copy(boardId = "past"), draft.copy(title = "  "), draft.copy(status = "invented"),
            draft.copy(agent = "unlisted"), draft.copy(priority = "critical"), draft.copy(chatKey = "agent:otto:other"),
            draft.copy(agent = "ivy", chatKey = "agent:otto:paper"), draft.copy(notes = "[redacted]"),
        ).forEach {
            editor.edit(it)
            editor.review()
            assertNull(editor.state.value.review)
        }
        editor.edit(draft)
        editor.review()
        val valid = editor.pending()
        gateway.beforeRead = { gateway.owner = gateway.owner.copy(profile = "ivy") }
        editor.confirm(valid)
        assertNull(gateway.last)
        assertNull(editor.state.value.form)
    }

    @Test(timeout = 10_000L) fun aPausedSendInvalidatesOnlyItsOwnDialogAndRefreshesOnReturn() = runBlocking<Unit> {
        val gateway = Gateway()
        val editor = gateway.editor()
        val move = editor.move()
        val consumed = CompletableDeferred<Unit>()
        val delayed = CompletableDeferred<JSONObject>()
        gateway.respond = { consumed.complete(Unit); delayed.await() }
        val saving = launch { editor.confirm(move) }
        consumed.await()
        editor.pause()
        saving.join()
        assertTrue(editor.state.value.uncertain)
        assertEquals(0, gateway.changed)
        editor.resume()
        assertEquals(1, gateway.changed)
        editor.back()
        editor.open(BoardOperation.Edit)
        editor.pause()
        editor.resume()
        assertFalse(editor.state.value.uncertain)
        assertTrue(editor.state.value.needsRefresh)
        assertEquals(1, gateway.writes.size)
        assertEquals(1, gateway.changed)
    }

    @Test fun structuredServerConflictKeepsTheDraftWithNoForcedOverwrite() = runBlocking<Unit> {
        val gateway = Gateway()
        val editor = gateway.editor()
        editor.open(BoardOperation.Edit)
        editor.edit(editor.draft().copy(title = "My paper proof"))
        editor.review()
        gateway.respond = {
            gateway.card.put("updatedAt", 14).put("title", "Their paper proof")
            JSONObject("""{"ok":false,"error":{"data":{"type":"workboard_card_conflict"}}}""")
        }
        editor.confirm(editor.pending())
        assertEquals(1, gateway.writes.size)
        assertTrue(editor.state.value.needsRefresh)
        assertFalse(editor.state.value.uncertain)
        editor.refresh()
        assertEquals("My paper proof", editor.draft().title)
        editor.review()
        assertEquals("Their paper proof", editor.pending().change.before?.title)
        assertEquals(1, gateway.writes.size)
    }

    @Test fun duplicateCreationsAreBlockedOrReportedAsUnconfirmed() = runBlocking<Unit> {
        for (before in listOf(true, false)) {
            val gateway = Gateway()
            val editor = gateway.editor(null)
            editor.open(BoardOperation.Create)
            editor.edit(editor.draft().copy(title = "Select blue"))
            editor.review()
            val cards = gateway.inventory.getJSONArray("cards")
            if (before) cards.put(JSONObject().put("id", "earlier").put("title", "Select blue"))
            gateway.respond = { body ->
                cards.put(JSONObject(body.toString()).put("id", "one"))
                cards.put(JSONObject(body.toString()).put("id", "two"))
                JSONObject().put("ok", true)
            }
            editor.confirm(editor.pending())
            if (before) {
                assertNull(gateway.last)
                assertTrue(editor.state.value.needsRefresh)
            } else {
                assertEquals(1, gateway.writes.size)
                assertTrue(editor.state.value.uncertain)
            }
        }
    }

    @Test fun standaloneDemoRoundTripsAllActionsWithoutAHost() = runBlocking<Unit> {
        var count = 0
        val demo = WorkboardDemo { count++ }
        val create = ReviewedBoardAction.Session(demo.link, null, null).also { it.resume() }
        create.open(BoardOperation.Create)
        create.edit(create.draft().copy(title = "Poster", agent = "ivy"))
        create.review()
        create.confirm(create.pending())
        val id = demo.samples().single { it.title == "Poster" }.id
        val editor = ReviewedBoardAction.Session(demo.link, id, "default").also { it.resume() }
        editor.open(BoardOperation.Edit)
        editor.edit(editor.draft().copy(notes = "Matte paper"))
        editor.review()
        editor.confirm(editor.pending())
        editor.confirm(editor.move())
        editor.open(BoardOperation.Archive)
        editor.confirm(editor.pending())
        assertTrue(demo.samples().single { it.id == id }.archived)
        editor.open(BoardOperation.Archive)
        editor.confirm(editor.pending())
        val last = demo.samples().single { it.id == id }
        assertFalse(last.archived)
        assertEquals("Matte paper", last.notes)
        assertEquals("done", last.status)
        assertEquals(5, count)
    }
}
