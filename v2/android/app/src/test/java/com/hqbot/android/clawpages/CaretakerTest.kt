package com.hqbot.android.clawpages

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CaretakerTest {
    private val ref = CaretakerRef("hq-custodian-aaaa1111", 1000)
    private fun ask() = JSONObject("""{"reply":"Welcome to the studio.","sessionTitle":"Gallery planning",
        "question":{"id":"colour","question":"Choose the wall finish","allowFreeText":false,
         "options":[{"label":"Cream","reply":"ivory","recommended":true},{"label":"Soft grey"}]}}""")
    private fun setup() = JSONObject("""{"step":{"id":"lamp","title":"Lighting","message":"Choose a bulb",
        "type":"select","options":[{"label":"Warm","value":2700},{"label":"Cool","value":4000}]}}""")

    @Test fun selectionIsCheckedAgainstARejoinedSessionAndSentOnce() = runBlocking<Unit> {
        val prompt = caretakerReply(ask(), ref).prompt
        val review = CaretakerReview(ref, prompt, CaretakerAction.Choose(prompt.options.first()))
        assertEquals("ivory", review.wireText)
        val calls = mutableListOf<JSONObject>()
        suspend fun act() = ReviewedCaretaker.run(review, { true }) {
            calls.add(it.consume())
            assertThrows(IllegalStateException::class.java) { it.consume() }
            if (calls.size == 1) ask() else JSONObject("""{"reply":"Cream selected"}""")
        }
        assertEquals("Cream selected", act().reply.text)
        assertTrue(runCatching { act() }.isFailure)
        assertEquals(2, calls.size)
        assertTrue(calls.all { it.getString("sessionId") == ref.id })
        assertEquals(1, calls.first().length())
        assertEquals("ivory", calls.last().getString("message"))
        assertEquals(2, calls.last().length())
    }

    @Test fun sameQuestionIDWithChangedOptionInvalidatesReview() = runBlocking<Unit> {
        val prompt = caretakerReply(ask(), ref).prompt
        val review = CaretakerReview(ref, prompt, CaretakerAction.Choose(prompt.options.first()))
        var count = 0
        val result = ReviewedCaretaker.run(review, { true }) {
            count++
            assertFalse(it.consume().has("message"))
            ask().apply { getJSONObject("question").getJSONArray("options").getJSONObject(0).put("reply", "blue") }
        }
        assertTrue(result.changed)
        assertEquals(1, count)
    }

    @Test fun setupAnswersPreserveTypeAndNeverBecomeChatText() = runBlocking<Unit> {
        val prompt = caretakerReply(setup(), ref).prompt
        assertEquals(CaretakerKind.Setup, prompt.kind)
        val data = CaretakerReview(ref, prompt, CaretakerAction.Choose(prompt.options.last())).fields()
        assertFalse(data.has("message"))
        assertEquals(4000, data.getJSONObject("wizardAnswer").get("value"))
        assertEquals("lamp", data.getJSONObject("wizardAnswer").getString("stepId"))
        val cancel = CaretakerReview(ref, prompt, CaretakerAction.Cancel).fields()
        assertEquals("lamp", cancel.getJSONObject("wizardCancel").getString("stepId"))
        assertFalse(cancel.has("wizardAnswer"))
    }

    @Test fun skipMatchesTheExactQuestionAndIsAbsentForExit() {
        fun prompt(key: String, value: Any) = caretakerReply(ask().apply { getJSONObject("question").put(key, value) }, ref).prompt
        assertEquals("Skip for now", prompt("isOther", true).skip)
        assertEquals("cancel", prompt("isOther", false).skip)
        assertNull(prompt("skipAction", "exit").skip)
        assertThrows(IllegalArgumentException::class.java) {
            CaretakerReview(ref, prompt("skipAction", "exit"), CaretakerAction.Skip)
        }
    }

    @Test fun restrictedPromptsHideEntireReplyAndNameAndDoNotAcceptText() {
        val cases = listOf(
            ask().put("sensitive", true), ask().put("masked", true), ask().put("sensitive", "yes"),
            setup().apply { getJSONObject("step").put("sensitive", true) },
            ask().apply { getJSONObject("question").put("question", "Please enter a password") },
            ask().apply { getJSONObject("question").getJSONArray("options").getJSONObject(1).put("reply", "https://example.org") },
        )
        for (raw in cases) {
            val reply = caretakerReply(raw, ref)
            assertEquals(CaretakerKind.Private, reply.prompt.kind)
            assertNull(reply.text)
            assertNull(reply.name)
            assertThrows(IllegalArgumentException::class.java) {
                CaretakerReview(ref, reply.prompt, CaretakerAction.Write("Something"))
            }
        }
    }

    @Test fun wrongOwnerOrAnAmbiguousReplyCannotReceiveAnAnswer() {
        assertThrows(IllegalStateException::class.java) { caretakerReply(ask().put("sessionId","hq-custodian-bbbbbbbb"), ref) }
        assertThrows(IllegalStateException::class.java) { caretakerReply(ask().put("ok", false), ref) }
        assertEquals(CaretakerKind.Unsupported, caretakerReply(ask().put("step", setup().getJSONObject("step")), ref).prompt.kind)
        val duplicate = ask().apply { getJSONObject("question").getJSONArray("options").put(JSONObject("""{"label":"Cream"}""")) }
        assertEquals(CaretakerKind.Unsupported, caretakerReply(duplicate, ref).prompt.kind)
    }

    @Test fun unconfirmedMessageIsNotAutomaticallyRepeated() = runBlocking<Unit> {
        val prompt = caretakerReply(JSONObject(), ref).prompt
        val review = CaretakerReview(ref, prompt, CaretakerAction.Write("Help with gallery lighting"))
        var sends = 0
        suspend fun attempt() = ReviewedCaretaker.run(review, { true }) {
            if (it.consume().has("message")) { sends++; error("connection lost") }
            JSONObject()
        }
        assertTrue(runCatching { attempt() }.isFailure)
        assertTrue(runCatching { attempt() }.isFailure)
        assertEquals(1, sends)
    }

    @Test fun rejoiningDoesNotPermitASendAfterConnectionReplacement() = runBlocking<Unit> {
        val prompt = caretakerReply(ask(), ref).prompt
        var current = true
        val review = CaretakerReview(ref, prompt, CaretakerAction.Skip)
        assertTrue(runCatching {
            ReviewedCaretaker.run(review, { current }) {
                assertEquals(1, it.consume().length())
                current = false
                ask()
            }
        }.isFailure)
        assertFalse(current)
    }

    @Test fun sessionIndexKeepsOnlyRecentUniqueReferences() {
        val recent = (0..15).map { CaretakerRef.new() }
        val doc = CaretakerRef.record(listOf(ref, ref) + recent)
        val list = CaretakerRef.restore(doc)
        assertEquals(8, list.size)
        assertEquals(ref, list.first())
        assertEquals(3, doc.getJSONArray("sessions").getJSONObject(0).length())
        assertEquals(emptyList<CaretakerRef>(), CaretakerRef.restore(JSONObject().put("sessions",
            JSONArray().put(JSONObject("""{"id":"not-a-session","started":123}""")))))
    }
}
