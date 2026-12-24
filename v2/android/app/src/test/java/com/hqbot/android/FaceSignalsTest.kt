package com.hqbot.android

import java.io.File
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class FaceSignalsTest {
    private val active = ChatSnapshot(ThreadRef("ivy", "a", "Materials"), "rt", running = true)
    private val quiet = active.copy(running = false)
    private fun frame(name: String, vararg values: Pair<String, Any?>) = GatewayEvent(name, "rt", obj(*values))
    private fun TestScope.clock() = FaceSignals({ backgroundScope }) { testScheduler.currentTime }
    private fun TestScope.move(millis: Long) { advanceTimeBy(millis); runCurrent() }

    @Test fun knownToolsOutrankConnectorVerbsAndFragmentsNeverMatch() {
        val samples = mapOf(
            "functions.web_extract" to "reading", "vision_analyze" to "reading", "reader" to "running",
            "functions.search_files" to "searching", "browser_search" to "browsing", "computer_use" to "browsing",
            "skills_list" to "searching", "todo_list" to "writing", "image_generate" to "creating",
            "GMAIL_SEND_EMAIL" to "messaging", "notion_search_pages" to "searching",
            "functions.message_agent" to "messaging", "functions.clarify" to "asking", "execute_code" to "running"
        )
        for ((tool, state) in samples) assertEquals(tool, state, toolExpression(tool))
        assertNull(toolExpression("  "))
    }

    @Test fun aFastStepGetsItsDwellAndYieldsToTheLatestEvent() = runTest {
        val motion = clock()
        motion.restored(active)
        assertEquals("thinking", motion.expression(active))
        motion.accept(active, active, frame("tool.start", "name" to "web_search"))
        move(300)
        motion.accept(active, active, frame("tool.complete"))
        move(500)
        motion.accept(active, active, frame("message.delta"))
        move(1399)
        assertEquals("searching", motion.expression(active))
        move(1)
        assertEquals("replying", motion.expression(active))
        motion.accept(active, active, frame("tool.start", "name" to "computer_use"))
        motion.accept(active, active, frame("message.delta"))
        move(2450)
        assertEquals("replying", motion.expression(active))
    }

    @Test fun finishedAndFailedEachPlayOnceAndGiveWayImmediatelyToANewTurn() = runTest {
        val motion = clock()
        motion.accept(active, quiet, frame("message.complete"))
        move(2399)
        assertEquals("success", motion.expression(quiet))
        move(1)
        assertEquals("", motion.expression(quiet))
        motion.accept(active, quiet, frame("turn.error"))
        move(1899)
        assertEquals("failure", motion.expression(quiet))
        move(1)
        assertEquals("", motion.expression(quiet))
        motion.accept(active, quiet, frame("message.complete", "status" to "provider_error"))
        assertEquals("failure", motion.expression(quiet))
        motion.accept(quiet, active, frame("message.start"))
        assertEquals("thinking", motion.expression(active))
        motion.accept(active, quiet, frame("message.complete", "status" to "interrupted"))
        assertEquals("", motion.expression(quiet))
    }

    @Test fun replayAndHiddenStepsDoNotAnimateAndTheNextLiveFrameRecovers() = runTest {
        val motion = clock()
        val search = frame("tool.start", "name" to "web_search")
        motion.accept(quiet, active, search.copy(replayed = true))
        assertEquals("", motion.expression(active))
        motion.accept(quiet, active, frame("tool.start", "name" to "web_search", "model_only" to true))
        assertEquals("", motion.expression(active))
        motion.accept(active, active, search)
        assertEquals("searching", motion.expression(active))
        motion.accept(active, quiet, frame("message.complete").copy(replayed = true))
        assertEquals("", motion.expression(quiet))
    }

    @Test fun aMissedEndingExpiresAfterTwentyMinutesOfSilenceNotOfWork() = runTest {
        val motion = clock()
        motion.accept(quiet, active, frame("message.delta"))
        move(19 * 60_000)
        motion.accept(active, active, frame("message.delta"))
        move(19 * 60_000)
        assertEquals("replying", motion.expression(active))
        move(60_000)
        assertEquals("", motion.expression(active))
        motion.accept(active, active, frame("tool.start", "name" to "delegate_task"))
        assertEquals("messaging", motion.expression(active))
    }

    @Test fun questionsOverrideAnotherConversationButNeverAnotherBotOrAccount() = runTest {
        val motion = clock()
        val q = Question("offer", "clarify", "rt", 1, "Choose", "", listOf("Yes"), "")
        val second = quiet.copy(thread = ThreadRef("ivy", "b", "Other"), questions = listOf(q))
        motion.accept(active, quiet, frame("message.complete"))
        val all = listOf(quiet, second)
        assertEquals("asking", motion.forBot("ivy", quiet.thread.key, all))
        assertEquals("", motion.forBot("wren", null, all))
        assertEquals("success", motion.forBot("ivy", null, listOf(quiet, second.copy(questions = listOf(q.copy(deadline = 1))))))
        motion.reset()
        move(5_000)
        assertEquals("", motion.forBot("ivy", null, listOf(quiet)))
    }

    @Test fun quietExpressionsKeepFixedHeadsAndShowDistinctOutcomes() {
        val motion = FaceMotion(JSONObject(File("src/main/assets/hq-motion.json").readText()))
        for (name in listOf("success", "failure", "searching", "asking", "reading", "browsing", "thinking")) {
            val pose = requireNotNull(motion.still(name))
            assertEquals(0f, pose.roll)
            assertEquals(1f, pose.sx)
            assertEquals(0f, pose.x)
            assertTrue(pose.left.height > 0f)
        }
        assertTrue(motion.still("success")!!.left.y < motion.still("failure")!!.left.y)
        assertEquals(72, motion.cycle("success", 42).size)
        assertEquals(57, motion.cycle("failure", 42).size)
    }
}
