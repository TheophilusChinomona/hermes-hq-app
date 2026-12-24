package com.hqbot.android.communications

import com.hqbot.android.HqApi
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** A local transport double, with separate stored and runtime session ids. */
private class StudioGateway : HqApi {
    override val accountId = studio.accountId
    override var profile = studio.profile
    override val profiles = listOf("ivy", "wren")
    override val demo = false
    val calls = mutableListOf<String>()
    val submitted = mutableListOf<JSONObject>()
    var source = array(tool("draft_message", draft()))
    var page = record("session_id" to studio.runtimeSessionId, "stored_session_id" to studio.sessionId, "rows" to source, "reset" to true)
    var duringRead: suspend () -> Unit = {}
    var response: suspend (String) -> JSONObject = { receipt(it) }

    fun receipt(id: String) = record(
        "ref" to record("profile_id" to studio.profile, "session_id" to studio.runtimeSessionId),
        "admission_id" to "fictional-admission", "sequence" to 7, "input_id" to id,
        "execution_generation" to studio.generation, "authority_epoch" to 18, "status" to "started",
    )

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        calls.add(method)
        return when (method) {
            "session.transcript" -> {
                assertEquals(studio.runtimeSessionId, params.getString("session_id"))
                assertEquals("latest", params.getString("order"))
                assertEquals(90, params.getInt("limit"))
                duringRead()
                page
            }
            "prompt.submit" -> {
                assertEquals(studio.runtimeSessionId, params.getString("session_id"))
                assertEquals(3, params.length())
                submitted.add(params)
                response(params.getString("input_id"))
            }
            else -> throw AssertionError("Unexpected method")
        }
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        throw AssertionError("No HTTP requests")
    override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("No downloads")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("No uploads")
}

private class Owner {
    val api = StudioGateway()
    val memory = CommunicationMemory()
    var gate = CommunicationConnection(api, studio, epoch = 1, active = true, authenticated = true,
        canonical = true, writable = true, idle = true, pendingDecision = false,
        capabilities = CommunicationCapabilities(true, true, true), authorityEpoch = 18L)
    var time = 1_000L
    val outcomes = mutableListOf<CommunicationOutcome>()
    fun open(rows: JSONArray = api.source) = CommunicationSession(studio, memory, { gate },
        onOutcome = { outcomes.add(it) }, now = { time }).apply { setTranscript(CommunicationFeed(studio).history(rows)) }
    val session = open()
}

private fun CommunicationSession.row() = state.value.cards.single()
private fun CommunicationSession.ticket(words: String = "Edited copy"): CommunicationReview {
    val item = row()
    val choice = item.choices.first()
    assertTrue(select(item.card, choice))
    edit(item.card, choice, words)
    return requireNotNull(review(item.card))
}

class CommunicationSessionTest {
    @Test fun nothingSendsOnSelectEditReviewCancelOrReopen() = runBlocking {
        val owner = Owner()
        val session = owner.session
        val first = session.ticket()
        session.cancel(first)
        session.confirm(first)
        assertTrue(owner.api.calls.isEmpty())
        val again = owner.open()
        assertEquals("Edited copy", again.row().entry)
        val canceled = requireNotNull(again.review(again.row().card))
        again.deactivate()
        again.activate()
        again.confirm(canceled)
        assertTrue(owner.api.calls.isEmpty())
        val ready = requireNotNull(again.review(again.row().card))
        again.confirm(ready)
        again.confirm(ready)
        assertEquals(listOf("session.transcript", "prompt.submit"), owner.api.calls)
        assertEquals(CommunicationStatus.ACCEPTED, owner.open().row().status)
        assertEquals(1, owner.outcomes.size)
        assertFalse(owner.outcomes.single().label.contains("Edited copy"))
        assertEquals("Edited copy", owner.open().row().receipt?.reviewedBody)
        assertTrue(owner.open().row().choices.isEmpty())
    }

    @Test fun noConfirmationCanOutliveTheOwnerItsGatesOrItsGeneration() = runBlocking {
        val changes: List<(CommunicationConnection) -> CommunicationConnection> = listOf(
            { it.copy(epoch = 2) }, { it.copy(active = false) }, { it.copy(api = StudioGateway()) },
            { it.copy(scope = studio.copy(accountId = "other")) }, { it.copy(scope = studio.copy(profile = "wren")) },
            { it.copy(scope = studio.copy(sessionId = "elsewhere")) }, { it.copy(scope = studio.copy(generation = 5)) },
            { it.copy(scope = studio.copy(runtimeSessionId = "other-live")) }, { it.copy(authenticated = false) },
            { it.copy(canonical = false) }, { it.copy(writable = false) }, { it.copy(idle = false) },
            { it.copy(pendingDecision = true) }, { it.copy(authorityEpoch = 19L) },
            { it.copy(capabilities = CommunicationCapabilities()) },
        )
        for (change in changes) {
            val owner = Owner()
            val ticket = owner.session.ticket()
            owner.api.duringRead = { owner.gate = change(owner.gate) }
            owner.session.confirm(ticket)
            assertEquals(listOf("session.transcript"), owner.api.calls)
            assertTrue(owner.outcomes.isEmpty())
            assertNull(owner.session.state.value.review)
        }
        val owner = Owner()
        val ticket = owner.session.ticket()
        owner.api.profile = "wren"
        owner.session.confirm(ticket)
        assertTrue(owner.api.calls.isEmpty())
        assertTrue(owner.session.state.value.cards.isEmpty())
    }

    @Test fun freshPageRejectsChangedHeadersReadOnlyQueuesSettledCardsAndDuplicateSources() = runBlocking {
        val changed = tool("draft_message", draft().put("bcc", "extra@example.com"))
        val source = tool("draft_message", draft())
        val pages = listOf(
            record("session_id" to "other", "rows" to array(source)),
            record("session_id" to studio.runtimeSessionId, "rows" to array(changed)),
            record("session_id" to studio.runtimeSessionId, "rows" to array(source), "read_only" to true),
            record("session_id" to studio.runtimeSessionId, "rows" to array(source), "running" to true),
            record("session_id" to studio.runtimeSessionId, "rows" to array(source), "available" to false),
            record("session_id" to studio.runtimeSessionId, "rows" to array(source), "pending" to array("other")),
            record("session_id" to studio.runtimeSessionId, "rows" to array(source), "stored_session_id" to "wrong-chat"),
            record("session_id" to studio.runtimeSessionId, "rows" to array(source, source)),
            record("session_id" to studio.runtimeSessionId, "rows" to array(source, tool("draft_message", draft("New"), "later"))),
            record("session_id" to studio.runtimeSessionId, "rows" to array(source, record("role" to "user",
                "text" to "[Hermes HQ draft d-65609f1b: skip]\nDon't send this draft."))),
            record("session_id" to studio.runtimeSessionId, "rows" to array()),
        )
        for (page in pages) {
            val owner = Owner()
            owner.api.page = page
            owner.session.confirm(owner.session.ticket())
            assertTrue(owner.api.submitted.isEmpty())
            assertTrue(owner.session.row().choices.isEmpty())
        }
    }

    @Test fun anotherViewOrExpiryDuringReadInvalidatesTheReviewedValue() = runBlocking {
        val owner = Owner()
        val ticket = owner.session.ticket()
        val sibling = owner.open()
        owner.api.duringRead = {
            val row = sibling.row()
            sibling.edit(row.card, requireNotNull(row.selection), "Different copy")
        }
        owner.session.confirm(ticket)
        assertTrue(owner.api.submitted.isEmpty())
        val rows = array(tool("draft_message", draft().put("expires_at", 2)))
        owner.api.page.put("rows", rows)
        val expiring = owner.open(rows)
        owner.api.duringRead = { owner.time = 2_000L }
        expiring.confirm(expiring.ticket())
        assertEquals(CommunicationStatus.EXPIRED, expiring.row().status)
        assertTrue(owner.api.submitted.isEmpty())
    }

    @Test fun consumingOneTicketExcludesDoubleTapsAndParallelViews() = runBlocking {
        val owner = Owner()
        val one = owner.session
        val two = owner.open()
        val ticket = one.ticket()
        val second = two.ticket()
        val hold = CompletableDeferred<Unit>()
        val reached = CompletableDeferred<Unit>()
        owner.api.response = { reached.complete(Unit); hold.await(); owner.api.receipt(it) }
        val pending = async(start = CoroutineStart.UNDISPATCHED) { one.confirm(ticket) }
        withTimeout(5_000) { reached.await() }
        assertTrue(one.state.value.busy)
        one.confirm(ticket)
        two.confirm(second)
        assertEquals(1, owner.api.submitted.size)
        hold.complete(Unit)
        pending.await()
        two.recheck()
        assertEquals(CommunicationStatus.ACCEPTED, two.row().status)
        assertEquals(1, owner.outcomes.size)
    }

    @Test fun transportLossAndCancellationAfterTheWriteStayLockedUntilObserved() = runBlocking {
        for (cancel in listOf(true, false)) {
            val owner = Owner()
            val hold = CompletableDeferred<Unit>()
            val reached = CompletableDeferred<Unit>()
            owner.api.response = { reached.complete(Unit); if (cancel) hold.await(); error("Fictional interruption") }
            val ticket = owner.session.ticket()
            val pending = async(start = CoroutineStart.UNDISPATCHED) { owner.session.confirm(ticket) }
            withTimeout(5_000) { reached.await() }
            if (cancel) pending.cancelAndJoin() else pending.await()
            val reopened = owner.open()
            assertEquals(CommunicationStatus.UNCONFIRMED, reopened.row().status)
            assertTrue(reopened.row().choices.isEmpty())
            assertFalse(reopened.row().notice.orEmpty().contains("Fictional interruption"))
            assertEquals(1, owner.api.submitted.size)
            val user = record("role" to "user", "text" to owner.api.submitted.single().getString("text"))
            val transcript = CommunicationFeed(studio).history(owner.api.source.put(user))
            reopened.setTranscript(transcript)
            assertEquals(CommunicationStatus.ACCEPTED, reopened.row().status)
            assertEquals(1, owner.api.submitted.size)
        }
    }

    @Test fun onlyProvenRefusalAllowsAnExplicitRetryAndTheSameWordsKeepTheSameInputId() = runBlocking {
        val owner = Owner()
        owner.api.response = { owner.api.receipt(it).put("status", "terminal").put("outcome", "rejected") }
        val ticket = owner.session.ticket()
        owner.session.confirm(ticket)
        owner.session.confirm(ticket)
        assertEquals(CommunicationStatus.REFUSED, owner.session.row().status)
        assertEquals(CommunicationStatus.REFUSED, owner.open().row().status)
        assertEquals(1, owner.api.submitted.size)
        owner.api.response = { owner.api.receipt(it).put("status", "queued") }
        val retry = requireNotNull(owner.session.review(owner.session.row().card))
        owner.session.confirm(retry)
        assertEquals(CommunicationStatus.QUEUED, owner.session.row().status)
        assertEquals(2, owner.api.submitted.size)
        assertEquals(1, owner.api.submitted.map { it.getString("input_id") }.distinct().size)
        assertTrue(owner.open().row().choices.isEmpty())
    }

    @Test fun missingOrMismatchedAdmissionEvidenceNeverPermitsResending() {
        val owner = Owner()
        val id = "card-fictional"
        val cases = listOf(
            record("ok" to true), record("voice_stopped" to true),
            owner.api.receipt(id).put("status", "unknown"),
            owner.api.receipt(id).put("status", "terminal").put("outcome", "failed"),
            owner.api.receipt(id).put("authority_epoch", 19),
            owner.api.receipt(id).put("execution_generation", 3),
            owner.api.receipt(id).put("input_id", "different"),
            owner.api.receipt(id).put("ref", record("session_id" to "studio", "profile_id" to "ivy")),
            owner.api.receipt(id).put("ref", record("session_id" to "studio-live", "profile_id" to "another")),
        )
        for (reply in cases) assertEquals(CommunicationStatus.UNCONFIRMED, owner.gate.admission(reply, id))
    }

    @Test fun recoveryAndSignOutBothRevokeOpenReviews() = runBlocking {
        val owner = Owner()
        val review = owner.session.ticket()
        owner.memory.markUnconfirmed(studio, review.card.key)
        owner.session.confirm(review)
        assertEquals(CommunicationStatus.UNCONFIRMED, owner.open().row().status)
        val another = Owner()
        val pending = another.session.ticket()
        another.memory.clear()
        another.session.confirm(pending)
        assertTrue(another.session.state.value.cards.isEmpty())
        assertTrue(owner.api.calls.isEmpty())
        assertTrue(another.api.calls.isEmpty())
    }
}
