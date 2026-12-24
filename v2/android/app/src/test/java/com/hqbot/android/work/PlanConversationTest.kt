package com.hqbot.android.work

import com.hqbot.android.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PlanConversationTest {
    private val task get() = obj("id" to "task-one", "title" to "Choose the lamp", "who" to "together",
        "bot" to "ivy", "rev" to 1, "source" to obj("profile" to "default", "session_id" to "unrelated"))
    private val roster = listOf("default", "ivy", "herald")
    private fun parse(row: JSONObject, kind: PlanKind = PlanKind.TASK, local: JSONObject = obj()) =
        PlanConversation.read("gallery", kind, row, roster, local)

    @Test fun explicitEmptyChatIgnoresTheOldLocalBindingAndStartsFreshOnTheAssignedBot() {
        val cached = obj("task.task-one" to parse(task).link("old"), "goal.task-one" to parse(task).link("old"))
        val emptyTask = parse(task.put("chat", obj()), local = cached)
        val emptyGoal = parse(task.put("lead", "ivy").put("chat", obj()), PlanKind.GOAL, cached)
        for (binding in listOf(emptyTask, emptyGoal)) {
            assertTrue(binding.thread().fresh)
            assertEquals("ivy", binding.profile)
            assertEquals("", binding.sid)
        }
        assertNotEquals(emptyTask.thread().key, emptyGoal.thread().key)
    }

    @Test fun namedHiddenThreadsHaveUniqueDraftKeysBeforeTheFirstMessage() {
        val thread = parse(task).thread()
        assertNotEquals(thread.key, parse(task.put("id", "task-two")).thread().key)
        assertNotEquals(thread.key, parse(task.put("lead", "ivy"), PlanKind.GOAL).thread().key)
        assertNotEquals(thread.key, ThreadRef("ivy", "", "Bot Chat", hidden = true).key)
        assertTrue(thread.fresh)
        val params = newChatParams(thread, Draft(), null, true)
        assertTrue(params.getBoolean("hidden"))
        assertEquals("Task: Choose the lamp · task-o", params.getString("title"))
        assertEquals("ivy", params.getString("profile"))
        assertFalse(params.toString().contains("unrelated"))
    }

    @Test fun sessionNameUsesNativeShorteningWithoutSplittingTheLastCharacter() {
        val title = "Art" + "a".repeat(65) + "🌱"
        assertEquals("Task: $title! · task-o", parse(task.put("title", title + "!")).sessionTitle)
        assertEquals("Task: $title… · task-o", parse(task.put("title", title + "!?")).sessionTitle)
    }

    @Test fun personalTaskMayUseTheSourceBotButNeverItsConversation() {
        val chat = parse(task.put("who", "me"))
        assertEquals("default", chat.profile)
        assertTrue(chat.sid.isEmpty())
        assertEquals("ivy", parse(task.put("who", "me").put("chat", chat.link("old").put("profile", "ivy"))).profile)
    }

    @Test fun localLegacyFallbackYieldsToExplicitNullAndNewSharedBindings() {
        val cached = obj("task.task-one" to obj("profile" to "ivy", "session_id" to "local"))
        assertEquals("local", parse(task, local = cached).sid)
        assertTrue(parse(task, local = cached).localOnly)
        assertTrue(parse(task.put("chat", JSONObject.NULL), local = cached).sid.isBlank())
        assertTrue(parse(task.put("chat_known", true), local = cached).sid.isBlank())
        val refreshed = parse(task.put("chat", parse(task).link("remote")), local = cached)
        assertEquals("remote", refreshed.sid)
        assertFalse(refreshed.localOnly)
        assertTrue(parse(task.put("bot", "herald"), local = cached).sid.isBlank())
    }

    @Test fun aChangedTeamOrUnreadableChatIsNeverSilentlyRedirected() {
        for (row in listOf(task.put("who", false), task.put("bot", true), task.put("bot", "missing"), task.put("chat", "elsewhere"),
            task.put("chat", obj("profile" to "ivy")), task.put("chat", parse(task).link("../shared")),
            task.put("chat", parse(task).link("other").put("profile", "herald"))))
            assertThrows(GatewayError::class.java) { parse(row) }
        assertThrows(GatewayError::class.java) { parse(task, PlanKind.GOAL) }
        val goal = task.put("lead", "herald").put("chat", parse(task).link("old"))
        assertThrows(GatewayError::class.java) { parse(goal, PlanKind.GOAL) }
    }

    @Test fun firstDraftShowsNotesAndStepsWhileExistingChatGetsJustTheReply() {
        val row = task.put("notes", "Try them both").put("steps", array(listOf(
            obj("title" to "Measure", "who" to "bot", "done" to true))))
        val first = parse(row).draft(row, "Compare those")
        assertTrue(first.contains("Try them both"))
        assertTrue(first.contains("- [x] Measure (you)"))
        assertTrue(first.endsWith("(Task id task-one)"))
        assertEquals("Compare those", parse(row.put("chat", parse(task).link("room"))).draft(row, "Compare those"))
    }

    @Test fun titleCollisionOrExistingHistoryCannotReceiveAFreshItemDraft() {
        val item = parse(task)
        val original = item.thread()
        val saved = ChatSnapshot(original.copy(sid = "room", title = item.sessionTitle), "runtime")
        val reply = obj("hidden" to true, "title" to item.sessionTitle, "message_count" to 0)
        verifyNewChat(original, saved, reply, Draft(), true)
        for (bad in listOf(obj(), reply.copyJson().put("hidden", false), reply.copyJson().put("title", "Bot Chat"),
            reply.copyJson().put("message_count", 1), reply.copyJson().put("messages_omitted", true)))
            assertThrows(GatewayError::class.java) { verifyNewChat(original, saved, bad, Draft(), true) }
    }
}
