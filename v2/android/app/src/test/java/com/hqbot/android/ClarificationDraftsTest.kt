package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClarificationDraftsTest {
    private val thread = ThreadRef("ivy", "room", "Studio")
    private fun request(first: String = "Samples?", locked: JSONObject = JSONObject()) = requireNotNull(
        Question.parse(obj("prompt_id" to "finish", "execution_generation" to 3, "answers" to locked,
            "questions" to JSONArray()
                .put(obj("qid" to "a", "question" to first, "multi_select" to true,
                    "choices" to JSONArray(listOf("", "Oak (Recommended)", "Ash", "Ash", " ", "x".repeat(8001)))))
                .put(obj("qid" to "b", "question" to "Where?"))), "rt", "clarify", "rid")
    )
    private fun chat(q: Question) = ChatSnapshot(thread, "rt", questions = listOf(q), generation = 3)
    private val mine = mapOf("a" to ClarificationEntry(listOf("Oak (Recommended)"), " Maple  "),
        "b" to ClarificationEntry(typed = "Desk"))

    @Test fun multiSelectRetainsExtraTextAndStripsOnlyRecommendedSuffix() {
        val q = request()
        val field = q.fields.first()
        assertEquals(listOf("Oak (Recommended)", "Ash"), field.options)
        val both = mine.getValue("a").select(field, "Ash")
        assertEquals(listOf("Oak", "Ash", "Maple"), JSONArray(both.answer(field)).strings())
        val next = both.select(field, "Oak (Recommended)")
        assertEquals(listOf("Ash", "Maple"), JSONArray(next.answer(field)).strings())
        assertEquals("Oak (Recommended) finish", "Oak (Recommended) finish".choiceText())
        val answer = sidecarAnswer(q, q.clarificationResponse(mine)).child("answers")
        assertEquals("Desk", answer.text("b"))
        assertEquals(listOf("Oak", "Maple"), JSONArray(answer.text("a")).strings())
    }

    @Test fun confirmedReplayKeepsPartialDraftAndServerLocksOverrideLocalEdits() {
        val cache = ClarificationDrafts()
        val q = request()
        cache.put(chat(q), q, mine)
        val replay = request()
        cache.reconcile(chat(replay))
        assertEquals(mine, cache.get(chat(replay), replay))
        val locked = request(locked = obj("a" to JSONArray(listOf("Ash"))))
        cache.reconcile(chat(locked))
        val edits = cache.get(chat(locked), locked)
        assertEquals(setOf("b"), edits.keys)
        assertEquals("[\"Ash\"]", JSONObject(locked.clarificationResponse(edits)).getString("a"))
        assertEquals("Desk", JSONObject(locked.clarificationResponse(edits)).getString("b"))
        cache.reconcile(chat(locked).copy(questions = emptyList()))
        assertTrue(cache.get(chat(q), q).isEmpty())
    }

    @Test fun neverCarryAcrossThreadsGenerationsRequestChangesOrExpiredQuestions() {
        val cache = ClarificationDrafts()
        val q = request()
        cache.put(chat(q), q, mine)
        assertTrue(cache.get(chat(q).copy(thread = thread.copy(profile = "ivy-two")), q).isEmpty())
        for (changed in listOf(request("Where to deliver?"), q.copy(rpcId = "another"), q.copy(session = "new"),
                q.copy(family = "different"), q.copy(generation = 4), q.copy(deadline = 1), q.copy(readOnly = true))) {
            assertTrue(cache.get(chat(changed), changed).isEmpty())
        }
        cache.reconcile(chat(request("New question?")))
        assertTrue(cache.get(chat(q), q).isEmpty())
    }

    @Test fun keepSecretsOutOfTheLiveDraftAndVoiceSurfaces() {
        val cache = ClarificationDrafts()
        for (q in listOf(request("What is the verification code?"), request().copy(kind = "sudo"),
                request().copy(kind = "secret"), request().copy(privateField = true))) {
            assertTrue(q.protectedInput)
            cache.put(chat(q), q, mine)
            assertTrue(cache.get(chat(q), q).isEmpty())
            assertNull(chat(q.copy(fields = emptyList())).voiceQuestion())
        }
        val q = request()
        cache.put(chat(q), q, mine + ("b" to ClarificationEntry(typed = "password=fictional-marker")))
        assertEquals(setOf("a"), cache.get(chat(q), q).keys)
        cache.clear()
        assertTrue(cache.get(chat(q), q).isEmpty())
    }

    @Test fun skippingAndCancellingNeverReplaysLocalStages() {
        val cache = ClarificationDrafts()
        val q = request()
        cache.put(chat(q), q, mine)
        assertEquals(0, sidecarAnswer(q, "").length())
        cache.remove(chat(q), q)
        assertTrue(cache.get(chat(q), q).isEmpty())
        cache.put(chat(q), q, mine)
        cache.forget(thread.key)
        assertTrue(cache.get(chat(q), q).isEmpty())
        assertEquals("", q.clarificationResponse(emptyMap()))
    }
}
