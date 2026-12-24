package com.hqbot.android

import kotlinx.coroutines.*
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class SpawnModelTest {
    private fun helper(id: String, parent: String = "", session: String = "work", start: Long = 1000L) =
        SpawnRecord(id, parent, session, id, "Paper", start, 1, HelperPhase.RUNNING)

    @Test fun oneProcessCanReportTheSameChatUnderTwoBots() {
        val letter = helper("letter")
        val folder = helper("folder", session = "own")
        val known = listOf(ThreadRef("ivy", "work", "Post"), ThreadRef("default", "own", "Desk"))
        val tree = spawnReport(listOf("default", "ivy"), listOf(
            SpawnAnswer("default", listOf(letter, folder), false),
            SpawnAnswer("ivy", listOf(letter), true)), known)
        assertEquals(2, tree.total)
        assertEquals(listOf("Desk", "Post"), tree.chats.map { it.thread?.title })
        assertTrue(tree.paused)
        assertTrue(tree.missing.isEmpty())
    }

    @Test fun mismatchedAmbiguousOrHiddenChatsNeverProduceLinks() {
        val known = listOf(ThreadRef("ivy", "work", "Post"), ThreadRef("default", "work", "Desk"),
            ThreadRef("ivy", "gone", "Old", archived = true), ThreadRef("default", "hide", "Hidden", hidden = true))
        val helpers = listOf("work", "gone", "hide", "unknown").map { helper(it, session = it) }
        val tree = spawnReport(listOf("default", "ivy"), listOf(SpawnAnswer("default", helpers, false)), known)
        assertEquals(4, tree.total)
        assertTrue(tree.chats.none { it.thread != null })
        assertEquals(setOf("ivy"), tree.missing)
    }

    @Test fun childOrderUsesTimeAndKeepsMissingParents() {
        val result = spawnLines(listOf(helper("later", "first", start = 300), helper("earlier", "first", start = 200),
            helper("first", start = 100), helper("lost", "nowhere", start = 500)))
        assertEquals(listOf("first", "earlier", "later", "lost"), result.map { it.record.id })
        assertEquals(listOf(0, 1, 1, 0), result.map { it.level })
    }

    @Test fun aCycleAndADeepChainAreBothFinite() {
        val cycle = listOf(helper("z", "a"), helper("a", "z", start = 10), helper("z", "a"))
        assertEquals(listOf("a", "z"), spawnLines(cycle).map { it.record.id })
        val deep = spawnLines((1..10000).map { helper("$it", (it - 1).toString()) })
        assertEquals(9999, deep.last().level)
    }

    @Test fun activeParsingUsesSecondsAndMatchesNativeTimingAndLabels() {
        val raw = obj("active" to JSONArray().put(obj()).put(obj("subagent_id" to "r", "goal" to "Create index",
            "owner_agent_session_id" to "own", "tool_count" to 1, "started_at" to 1791000000)).put(
            obj("subagent_id" to "s", "status" to "interrupted", "started_at" to 1791000000000L)))
        val result = SpawnAnswer.read("default", raw).records
        assertEquals(2, result.size)
        assertEquals("1 tool · Running 2m 10s", result.first().description(1791000130000L))
        assertEquals(result.first().started, result.last().started)
        assertEquals("Failed", result.last().description(0))
        assertEquals(HelperPhase.DONE, HelperPhase.parse("completed"))
        assertEquals(HelperPhase.QUEUED, HelperPhase.parse("waiting"))
    }

    @Test fun malformedReadIsNotAnEmptyTree() {
        assertTrue(runCatching { SpawnAnswer.read("default", obj("paused" to false)) }.isFailure)
        assertTrue(SpawnAnswer.read("default", obj("active" to JSONArray())).records.isEmpty())
    }

    @Test fun failureOnOneBotKeepsAnotherAndRejectsMismatchedOwner() = runBlocking {
        val results = readHelpers(listOf("default", "ivy", "junior", "default")) { profile ->
            when (profile) {
                "ivy" -> error("Sleeping")
                "junior" -> SpawnAnswer("other", emptyList(), false)
                else -> SpawnAnswer(profile, listOf(helper("test")), true)
            }
        }
        assertEquals(listOf("default"), results.map { it.profile })
    }

    @Test fun leavingThePageCancelsPendingReads() = runBlocking {
        val started = CompletableDeferred<Unit>()
        var closed = false
        val job = launch {
            readHelpers(listOf("default")) {
                try { started.complete(Unit); awaitCancellation() } finally { closed = true }
            }
        }
        started.await()
        job.cancelAndJoin()
        assertTrue(closed)
    }
}
