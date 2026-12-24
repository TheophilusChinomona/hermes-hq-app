package com.hqbot.android.calls

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CallPhoneTest {
    private val owner = CallOwner("fictional", "jasper", "jasper-main", true)
    private val sample = "Phone call result · Studio · +12125550142\nPurpose · Ask about appointments.\n" +
        "Outcome · Finished · 37 seconds\nThe shop has a Monday opening.\n" +
        "Call transcript (quoted conversation)\nRecipient — Good afternoon."

    @Test fun standardHqProposalIsOnlyData() {
        for (to in listOf("+12125550142", "%2B12125550142")) {
            val url = "[Ask the studio](hermes://phone-call?to=$to&goal=Ask%20about%20appointments.&name=Studio&voicemail=leave)"
            assertEquals(studioPlan, proposalFrom(url))
            assertEquals(studioPlan, proposalFrom(url.replace("hermes:", "hq-bot:")))
        }
    }

    @Test fun invalidOrAmbiguousCallLinksNeverBecomePlans() {
        for (url in listOf(
            "https://phone-call?to=+12125550142&goal=Ask", "hermes://phone-call?to=911&goal=No",
            "hermes://phone-call?to=%2B12125550142&to=%2B12125550143&goal=No",
            "hermes://phone-call?to=%2B12125550142&goal=", "hermes://phone-call?to=+12125550142&goal=No#fragment",
            "hermes://phone-call?to=+12125550142&goal=No&goal=Two",
            "hermes://phone-call?to=+12125550142&goal=password%3Dfixture",
            "hermes://phone-call?to=+12125550142&goal=One%09Two",
            "hermes://phone-call?to=+12125550142&goal=One hermes://phone-call?to=+12125550143&goal=Two",
            "hermes://phone-call?to=+12125550142&goal=A&name=bad%0aname",
            "hermes://phone-call?to=+12125550142&goal=A&name=" + "a".repeat(121)
        )) assertNull(url, proposalFrom(url))
        assertFalse(validGuidance("line\nbreak"))
        assertFalse(validGuidance("password=fixture"))
        assertFalse(validGuidance("a".repeat(601)))
        assertTrue(validGuidance("Please confirm the time."))
    }

    @Test fun receiptOnlyShowsTranscriptWhenRequestedAndRespectsPublicationBoundaries() {
        val row = JSONObject().put("role", "user").put("row_kind", "message").put("text", sample)
            .put("timestamp", 1_798_100_000L)
        fun modified(key: String, value: Any) = JSONObject(row.toString()).put(key, value)
        val rows = JSONArray()
            .put(modified("display_content", "")).put(modified("role", "system"))
            .put(modified("row_kind", "compaction")).put(modified("truncated", true))
            .put(modified("display_kind", "hidden")).put(modified("channel", "analysis"))
            .put(modified("streaming", true)).put(modified("partial", true)).put(modified("final", false))
            .put(modified("tool_call_id", "tool")).put(modified("display_metadata", JSONObject().put("modelOnly", true)))
            .put(modified("pending", true)).put(modified("display_metadata", JSONObject().put("model_only", true)))
        val payload = JSONObject().put("session_id", owner.session).put("rows", rows)
            .put("next_cursor", "next").put("reset", true)
        assertTrue(phonePage(owner, payload, null).calls.isEmpty())
        rows.put(row).put(row)
        val page = phonePage(owner, payload, null)
        val result = page.calls.single()
        assertTrue(result.summary.contains("Monday"))
        assertFalse(result.summary.contains("Good afternoon"))
        assertTrue(result.transcript.contains("Good afternoon"))
        assertEquals(1798100000000L, result.time)
        assertEquals("next", page.next)
        assertThrows(CallProblem::class.java) { phonePage(owner, payload, "next") }
        assertThrows(CallProblem::class.java) { phonePage(owner.copy(session = "different"), payload, null) }
        assertThrows(CallProblem::class.java) { phonePage(owner, payload.put("subagent_id", "sub"), null) }
        assertNull(phoneResult("Contains this quote\n$sample"))
    }

    @Test fun phoneHistoryIncludesSharedMobileReceiptsWithQuestionsBehindTranscriptReview() {
        val mobile = """
            Phone call result (sent by Hermes HQ, not typed by the person)
            To: +12125550144
            Name: Workshop
            Goal: Confirm pickup
            Outcome: finished, 37s
            Summary: Pickup confirmed.
            Questions the assistant asked and the answers:
            Is Tuesday OK? → Yes
            Transcript:
            Them: See you on Tuesday.
        """.trimIndent()
        fun row() = JSONObject().put("row_kind", "message").put("role", "user")
            .put("display_content", mobile).put("timestamp", 1_810_000_001L)
        val rows = JSONArray().put(row().put("profile_id", "ivy")).put(row().put("session_id", "other"))
            .put(row().put("pending", true)).put(row().put("display_content", "").put("content", mobile))
        val page = JSONObject().put("session_id", owner.session).put("rows", rows)
        assertTrue(phonePage(owner, page, null).calls.isEmpty())
        rows.put(row()).put(row())
        val receipt = phonePage(owner, page, null).calls.single()
        assertEquals(1_810_000_001_000L, receipt.time)
        assertEquals("Phone call result · Workshop · +12125550144\nPurpose · Confirm pickup\n" +
            "Outcome · finished, 37s\nProvider summary · Pickup confirmed.", receipt.summary)
        assertEquals("Is Tuesday OK? → Yes\nThem: See you on Tuesday.", receipt.transcript)
        assertThrows(CallProblem::class.java) { phonePage(owner, page.put("profile_id", "ivy"), null) }
    }

    @Test fun historyUsesReadOnlyTranscriptRpcForOriginalConversation() = runBlocking {
        val api = FictionalCallApi()
        api.handler = { method, body ->
            assertEquals("session.transcript", method)
            assertEquals("jasper-main", body.getString("session_id"))
            assertEquals("jasper", body.getString("profile"))
            assertEquals("latest", body.getString("order"))
            assertFalse(body.getBoolean("inline_images"))
            assertEquals("c1", body.getString("cursor"))
            JSONObject().put("session_id", "jasper-main").put("rows", JSONArray())
        }
        assertTrue(CallGateway(api.owner, api).phoneResults("c1").calls.isEmpty())
        assertEquals(listOf("session.transcript"), api.requests)
    }

    @Test fun demoReviewIsBoundToAccountSessionAndOneConfirmation() = runBlocking {
        var clock = 500L
        val service = StudioPhone { clock }
        val first = service.review(owner, studioPlan)
        assertTrue(service.history(owner).isEmpty())
        service.cancel(owner, first.token)
        assertTrue(runCatching { service.dial(owner, first.token) }.isFailure)
        val timed = service.review(owner, studioPlan)
        clock = timed.expires
        assertTrue(runCatching { service.dial(owner, timed.token) }.isFailure)
        val wrong = service.review(owner, studioPlan)
        assertTrue(runCatching { service.dial(owner.copy(session = "other"), wrong.token) }.isFailure)
        assertTrue(runCatching { service.review(owner.copy(demo = false), studioPlan) }.isFailure)
        assertTrue(service.history(owner).isEmpty())
        val review = service.review(owner, studioPlan)
        val call = service.dial(owner, review.token)
        assertTrue(call.active)
        assertTrue(runCatching { service.dial(owner, review.token) }.isFailure)
        assertTrue(runCatching { service.review(owner, studioPlan) }.isFailure)
        assertEquals(1, service.history(owner).size)
        assertTrue(service.history(owner.copy(profile = "scout")).isEmpty())
    }

    @Test fun supervisionStagesAnAnswerNeverReplaysItAndKeepsTheOutcome() = runBlocking {
        val service = StudioPhone()
        val call = service.dial(owner, service.review(owner, studioPlan).token)
        val q = checkNotNull(call.question)
        assertEquals(listOf("Monday", "Tuesday"), q.choices)
        assertTrue(runCatching { service.intervene(owner, call.id, "Monday", "other") }.isFailure)
        assertTrue(runCatching { service.intervene(owner, call.id, "Monday", null) }.isFailure)
        assertFalse(service.checkCall(owner, call.id).lines.any { it.contains("Monday") })
        val answer = service.intervene(owner, call.id, "Monday", q.id)
        assertNull(answer.question)
        assertTrue(runCatching { service.intervene(owner, call.id, "Monday", q.id) }.isFailure)
        service.intervene(owner, call.id, "Thanks", null)
        val done = service.hangUp(owner, call.id)
        assertFalse(done.active)
        assertFalse(done.canGuide)
        assertTrue(runCatching { service.intervene(owner, call.id, "Another message", null) }.isFailure)
        assertTrue(runCatching { service.hangUp(owner, call.id) }.isFailure)
        val result = checkNotNull(done.result)
        assertTrue(result.summary.contains("The shop has a Monday opening."))
        assertFalse(result.summary.contains("Good afternoon"))
        assertTrue(result.transcript.contains("You — Monday"))
        assertEquals(1, done.lines.count { it == "You — Monday" })
        assertEquals(done, service.history(owner).single())
    }

    @Test fun anUncertainOrEndingCallCannotReceiveGuidance() {
        val initial = PhoneCall(owner, "call", studioPlan, "talking", 100)
        assertTrue(initial.canGuide)
        assertFalse(initial.copy(unconfirmed = true).canGuide)
        assertFalse(initial.copy(state = "uncertain").canHangUp)
        assertFalse(initial.copy(state = "ending").canGuide)
        assertTrue(initial.copy(state = "uncertain").active)
        assertFalse(initial.copy(state = "failed").active)
    }
}
