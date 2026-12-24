package com.hqbot.android.clawboard

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BoardWireTest {
    private fun inventory() = JSONObject(
        """{"boards":[{"id":"team","name":"Print shop","kind":"cards","archived":9},
            {"id":"past","archivedAt":42},{"id":"chats","kind":"sessions"},{"id":"default"}],
            "statuses":["todo",{"id":"proof_ready"},"review","todo"],
            "cards":[{"id":"proof","boardId":"unused","title":"Check paper","status":"todo",
                "labels":["sample","print"],"metadata":{"automation":{"boardId":"team"}}},
                {"id":"other","title":"Check ink","labels":["print"],"metadata":{"archivedAt":2}}]}""",
    )

    private fun reject(block: () -> Unit) {
        try {
            block()
            fail("Malformed or unsafe selection was accepted")
        } catch (_: BoardProblem) {
            // No server text is included in the exception.
        }
    }

    @Test fun transportContainsOnlyCardAuthoringAndTheTwoReads() {
        assertEquals(mapOf(
            "workboard.cards.list" to "operator.read",
            "sessions.list" to "operator.sessions.read",
        ), boardReadScopes)
        assertEquals(mapOf(
            "workboard.cards.create" to "operator.write",
            "workboard.cards.update" to "operator.write",
            "workboard.cards.move" to "operator.write",
            "workboard.cards.archive" to "operator.write",
        ), boardWriteScopes)
    }

    @Test fun authoritativeBoardPathsCountsAndStatusObjectsArePreserved() {
        val data = readBoard(inventory(), "proof")
        assertEquals(listOf("team", "default"), data.boards.map { it.id })
        assertEquals("team", data.card?.boardId)
        assertEquals(listOf("todo", "proof_ready", "review"), data.statuses)
        assertEquals(listOf("print", "sample"), data.suggestions)
        assertEquals("team", data.initial(BoardOperation.Edit, "team").boardId)
        assertEquals("team", readBoard(inventory(), null).initial(BoardOperation.Create, "__all__").boardId)
        val other = readBoard(inventory(), "other")
        assertEquals("default", other.card?.boardId)
        assertEquals(true, other.card?.archived)
        reject { other.initial(BoardOperation.Move, null) }
        reject { data.initial(BoardOperation.Edit, "default") }
        reject { data.initial(BoardOperation.Create, "chats") }
        reject { data.initial(BoardOperation.Create, "past") }
        val fallback = inventory().apply { remove("statuses") }
        assertEquals(boardStatuses, readBoard(fallback, null).statuses)
    }

    @Test fun neverResolveACardByTitleIndexOrAmbiguousId() {
        reject { readBoard(inventory(), "Check paper") }
        reject { readBoard(inventory(), "PROOF") }
        reject { readBoard(inventory().put("ok", false), "proof") }
        reject { readBoard(inventory().put("boards", JSONObject()), "proof") }
        reject { readBoard(inventory().put("statuses", JSONArray().put(42)), null) }
        reject { readBoard(inventory().apply { getJSONArray("cards").put(JSONObject().put("id", "proof")) }, "proof") }
        reject { readBoard(inventory().apply { getJSONArray("boards").put(JSONObject().put("id", "team")) }, null) }
        reject { readBoard(inventory().apply { getJSONArray("cards").getJSONObject(0).put("updatedAt", "10") }, "proof") }
        reject { readBoard(inventory().apply { getJSONArray("cards").getJSONObject(0).put("metadata", "missing") }, "proof") }
    }

    @Test fun opaqueExecutionAndClaimChangesAreDetectedEvenWithoutATimestamp() {
        fun snapshot(execution: String, claim: String) = readBoard(inventory().apply {
            val card = getJSONArray("cards").getJSONObject(0)
            card.put("execution", JSONObject(execution))
            card.getJSONObject("metadata").put("claim", JSONObject().put("ownerId", claim))
        }, "proof").card
        val original = snapshot("""{"status":"idle","runId":"first"}""", "ivy")
        assertEquals(original, snapshot("""{"runId":"first","status":"idle"}""", "ivy"))
        assertNotEquals(original, snapshot("""{"runId":"next","status":"idle"}""", "ivy"))
        assertNotEquals(original, snapshot("""{"runId":"first","status":"idle"}""", "wren"))
    }

    @Test fun privateOrTruncatedFieldsDoNotBecomeEditable() {
        for (notes in listOf("[redacted]", "otp = withheld", "Ink\u202Eproof", "x".repeat(128_001))) {
            val data = inventory()
            data.getJSONArray("cards").getJSONObject(0).put("notes", notes)
            reject { readBoard(data, "proof") }
        }
        val privateRow = inventory()
        privateRow.getJSONArray("cards").getJSONObject(0).put("isSensitive", true)
        reject { readBoard(privateRow, "proof") }
        assertEquals(listOf("print"), readBoard(privateRow, null).suggestions)
        assertTrue(boardText("Check print\nUse the proof 📄", 2048, multiline = true))
        assertFalse(boardText("Check print\nUse the proof", 2048))
        assertFalse(validCardId(" proof "))
        assertFalse(validBoardId("__all__"))
    }

    @Test fun sessionChoicesOnlyIncludeUniqueOrdinaryChatsForTheCurrentBot() {
        val reply = JSONObject(
            """{"sessions":[{"key":"agent:otto:good","customName":"Proof review","agentId":"otto"},
               {"sessionKey":"agent:otto:paper","derivedTitle":"Paper samples"},
               {"key":"agent:otto:cron:job","label":"Summary"},
               {"key":"agent:otto:job-one","label":"Nightly","createdVia":"cron"},
               {"key":"agent:otto:worker","label":"Background","hasAutomation":true},
               {"key":"agent:otto:subagent:check","label":"Internal"},
               {"key":"agent:otto:other","label":"Other Bot","agentId":"wren"},
               {"key":"agent:wren:main","label":"Different Bot"},
               {"key":"agent:otto:archive","label":"Old","archived":true},
               {"key":"agent:otto:hidden","label":"[redacted]"},
               {"key":"agent:otto:same","label":"Duplicate"},
               {"key":"agent:otto:same","label":"Duplicate key"},
               {"key":"agent:otto:first","label":"Ambiguous"},
               {"key":"agent:otto:second","label":"Ambiguous"},
               {"key":"agent:otto:no-title"}]}""",
        )
        val chats = readChats(reply, "otto")
        assertEquals(listOf("Proof review", "Paper samples"), chats.map { it.title })
        assertEquals(listOf("agent:otto:good", "agent:otto:paper"), chats.map { it.key })
        assertFalse(chats.toString().contains("agent:"))
    }

    @Test fun templatesPreserveUserTextAndLabelsHaveTheReviewedOrder() {
        val original = BoardDraft("team", "todo", title = "My draft", labels = " paper , ,print,blue  ")
        val docs = original.pick(BoardTemplate.Docs)
        assertEquals("My draft", docs.title)
        assertEquals(BoardTemplate.Docs.notes, docs.notes)
        val newNotes = docs.copy(notes = "Keep these notes").pick(BoardTemplate.Release).pick(null)
        assertEquals("Keep these notes", newNotes.notes)
        assertEquals(listOf("paper", "print", "blue"), newNotes.labelList)
        assertEquals("paper, print, blue", newNotes.normalized(true).labels)
        assertEquals(listOf("bugfix", "docs", "release", "pr_review", "plugin"), BoardTemplate.entries.map { it.id })
    }
}
