package com.hqbot.android

import com.hqbot.android.quick.*
import com.hqbot.android.work.JOBS
import com.hqbot.android.work.TASKS
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FavoriteActionsTest {
    @Test fun onlyAnUnambiguousMainBotChatCanReceiveAnInlineQuestion() {
        val bot = Bot("ivy", "Ivy", primaryChat = "room")
        val room = ThreadRef("ivy", "room", "Bot Chat")
        val other = room.copy(profile = "maple")
        assertEquals(room, favoriteChat(bot, listOf(room, other)))
        assertEquals(room.key, favoriteChat(bot, listOf(other))?.key)
        assertNull(favoriteChat(bot.copy(primaryChat = ""), listOf(room)))
        assertNull(favoriteChat(bot, listOf(room, room.copy(title = "Also chat"))))
        for (changed in listOf(room.copy(archived = true), room.copy(protected = true),
            room.copy(project = "Studio"), room.copy(projectId = "123"))) {
            assertNull(favoriteChat(bot, listOf(changed)))
        }
    }

    @Test fun onlyPublicCompletedAnswersFromTheReviewedConversationAreShown() {
        val room = ThreadRef("ivy", "room", "Bot Chat")
        val question = FavoriteQuestion("tile", room.profile, "first", "When?", room.key, true)
        val user = Bubble("u", "user", "When?", inputId = "hq-first")
        val answer = Bubble("a", "assistant", "Today")
        val chat = ChatSnapshot(room, "rt", rows = listOf(user, answer))
        assertEquals("Today", question.reply(chat)?.text)
        assertNull(question.reply(chat.copy(thread = room.copy(sid = "other"))))
        for (discard in listOf(answer.copy(partial = true), answer.copy(failed = true),
            answer.copy(decisionOnly = true), answer.copy(commentary = true))) {
            assertNull(question.reply(chat.copy(rows = listOf(user, discard))))
        }
        assertNull(question.reply(chat.copy(rows = listOf(user, user.copy(inputId = "later"), answer))))
    }

    @Test fun savedFoldersKeepTheExactBotAndRejectRelativeOrAmbiguousPaths() {
        val folder = QuickTile(obj("id" to "f", "kind" to "files-folder", "bot" to "ivy",
            "folderPath" to "/Studio/Design/"))
        val roster = listOf("default", "ivy")
        assertEquals("ivy" to "/Studio/Design", folder.folderTarget("default", roster))
        assertNull(folder.folderTarget("default", listOf("default")))
        assertNull(folder.folderTarget("default", roster + "ivy"))
        for (bad in listOf("../Notes", "/Studio/../Notes", "file:///private", "")) {
            assertNull(folder.change("folderPath" to bad).folderTarget("default", roster))
        }
    }

    @Test fun tileTargetsRejectRenamesAndMissingPagesInsteadOfUsingTheFirstPage() {
        val page = obj("id" to "second", "name" to "Second")
        val pin = obj("id" to "item", "label" to "Sunrise", "kind" to "image", "profile" to "ivy",
            "sessionId" to "chat", "sessionTitle" to "Visit", "pinnedAt" to 5, "value" to "/Studio/Sunrise.png",
            "page" to "second")
        val data = obj("pages" to JSONArray().put(page), "pins" to JSONArray().put(pin))
        val board = com.hqbot.android.library.TileBoard.decode("default", setOf("default", "ivy"), 1, false,
            obj("v" to 1, "at" to 0, "data" to data))
        val item = FavoriteTileTarget(false, "item", "Sunrise")
        assertEquals("second" to board.pins.single(), item.resolve(board))
        assertNull(item.copy(name = "Earlier name").resolve(board))
        assertNull(item.copy(id = "unknown").resolve(board))
        assertNull(FavoriteTileTarget(true, "other", "Second").resolve(board))
        assertEquals("second" to null, FavoriteTileTarget(true, "second", "Second").resolve(board))
    }

    private class Studio : HqApi {
        override val accountId = "sample"
        override val profile = "default"
        override val profiles = listOf("default", "ivy")
        override val demo = false
        override var readOnly = false
        var task = obj("id" to "a", "title" to "Frame the print", "status" to "open", "rev" to 11)
        var job = obj("id" to "brief", "name" to "Morning brief", "profile" to "ivy",
            "state" to "scheduled", "enabled" to true, "prompt" to "Read today's events")
        var locked = false
        var missingReceipt = false
        var anonymousReceipt = false
        var duplicate = false
        var afterRead: () -> Unit = {}
        val changes = mutableListOf<String>()
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
            if (method == "GET") {
                val row = if (path == TASKS) task else job
                val list = JSONArray().put(row.copyObject())
                if (duplicate) list.put(row.copyObject())
                afterRead()
                return when (path) {
                    TASKS -> obj("tasks" to list, "read_only" to locked)
                    JOBS -> obj("jobs" to list, "read_only" to locked)
                    else -> error("Unexpected read")
                }
            }
            changes += "$profile $method $path"
            when (path) {
                "$TASKS/a" -> {
                    assertEquals("default", profile)
                    assertEquals(11, body!!.getInt("rev"))
                    task.put("status", body.getString("status")).put("rev", 12)
                }
                "$JOBS/brief/trigger" -> assertEquals("ivy", profile)
                else -> error("Unexpected write")
            }
            if (missingReceipt) throw java.io.IOException("Lost acknowledgement")
            return if (path == "$TASKS/a") obj("task" to task) else if (anonymousReceipt) obj("ok" to true) else job.copyObject()
        }
        override suspend fun rpc(method: String, params: JSONObject): JSONObject = error("No RPC")
        override suspend fun download(path: String, profile: String): ByteArray = error("No file read")
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject = error("No upload")
    }
    private val api = Studio()
    private val task = api.task.favoriteTask(true)
    private val job = api.job.favoriteJob(true)

    @Test fun completingRequiresTheExactRevisionAndAValidReceipt() = runBlocking {
        assertTrue(applyFavoriteEntry(api, task) { true } is FavoriteResult.Confirmed)
        assertEquals("done", api.task.text("status"))
        assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, task) { true })
        assertEquals(listOf("default PATCH $TASKS/a"), api.changes)
    }
    @Test fun staleRevisionAndMissingItemAreBlocked() = runBlocking {
        api.task.put("rev", 12)
        assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, task) { true })
        api.task.put("id", "b")
        assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, task) { true })
        assertTrue(api.changes.isEmpty())
    }
    @Test fun ambiguousAndReadOnlyCardsNeverWrite() = runBlocking {
        for (row in listOf(task, job)) {
            api.duplicate = true
            assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, row) { true })
            api.duplicate = false
            api.locked = true
            assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, row) { true })
            api.locked = false
            api.readOnly = true
            assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, row) { true })
            api.readOnly = false
        }
        assertTrue(api.changes.isEmpty())
    }
    @Test fun changingTheConnectionDuringPreflightCancelsTheAction() = runBlocking {
        for (row in listOf(task, job)) {
            var same = true
            api.afterRead = { same = false }
            assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, row) { same })
        }
        assertTrue(api.changes.isEmpty())
    }
    @Test fun runRequiresSameOwnerInstructionsAndSchedule() = runBlocking {
        api.job.put("prompt", "Different instructions")
        assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, job) { true })
        api.job.put("profile", "default")
        assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, job) { true })
        assertTrue(api.changes.isEmpty())
        api.job.put("profile", "ivy")
        assertTrue(applyFavoriteEntry(api, api.job.favoriteJob(true)) { true } is FavoriteResult.Confirmed)
        assertEquals(listOf("ivy POST $JOBS/brief/trigger"), api.changes)
    }
    @Test fun aNewRunInvalidatesTheEarlierReviewAndUnlocksANewOne() = runBlocking {
        val original = job.changeKey
        api.job.put("last_run_at", "2026-06-01T09:00:00Z")
        val updated = api.job.favoriteJob(true)
        assertNotEquals(original, updated.changeKey)
        assertEquals(FavoriteResult.Changed, applyFavoriteEntry(api, job) { true })
        assertTrue(api.changes.isEmpty())
        assertTrue(applyFavoriteEntry(api, updated) { true } is FavoriteResult.Confirmed)
    }
    @Test fun pausedScriptAndBusyRunsNeedTheirOwnPage() {
        assertFalse(api.job.copyObject().put("enabled", false).favoriteJob(true).mayChange)
        assertFalse(api.job.copyObject().put("script", "saved").favoriteJob(true).mayChange)
        assertFalse(api.job.copyObject().put("state", "running").favoriteJob(true).mayChange)
        assertFalse(api.job.copyObject().put("state", "completed").favoriteJob(true).mayChange)
    }
    @Test fun aRunReceiptWithoutItsJobIdIsUnconfirmed() = runBlocking {
        api.anonymousReceipt = true
        assertEquals(FavoriteResult.Uncertain, applyFavoriteEntry(api, job) { true })
        assertEquals(listOf("ivy POST $JOBS/brief/trigger"), api.changes)
    }
    @Test fun aMissingAcknowledgementNeverReplays() = runBlocking {
        api.missingReceipt = true
        for (row in listOf(task, job)) assertEquals(FavoriteResult.Uncertain, applyFavoriteEntry(api, row) { true })
        assertEquals(2, api.changes.size)
    }
    @Test fun jobReviewRequiresTheRosterButNotAnUnrelatedChat() = runBlocking {
        val run = QuickTile(obj("kind" to "run-job", "id" to "j", "job" to "ivy|brief"))
        val plan = ReviewPlan(listOf(ReviewedStep("Run", "Ivy", Handoff.Destination("jobs"))))
        val approved = checkFavoriteTargets(api, run, plan, 0, api.profiles, { true }) { false }
        assertNull(approved.error)
        assertEquals("brief", approved.rows.single().job?.id)
        assertTrue(requireNotNull(approved.rows.single().job).runnable)
        api.locked = true
        val locked = checkFavoriteTargets(api, run, plan, 0, api.profiles, { true }) { false }
        assertNull(locked.error)
        assertFalse(requireNotNull(locked.rows.single().job).runnable)
        api.locked = false
        val missing = checkFavoriteTargets(api, run, plan, 0, listOf("default"), { true }) { true }
        assertNotNull(missing.error)
        assertTrue(api.changes.isEmpty())
    }

    @Test fun messageStepsStillRequireANonconflictingChat() = runBlocking {
        val step = obj("kind" to "send", "id" to "s", "bot" to "ivy", "message" to "Review")
        val tile = QuickTile(obj("kind" to "routine", "id" to "r", "steps" to JSONArray().put(step)))
        val plan = ReviewPlan(listOf(ReviewedStep("Send", "Ivy", Handoff.Draft("ivy", "Review"))))
        assertNotNull(checkFavoriteTargets(api, tile, plan, 0, api.profiles, { true }) { false }.error)
        assertTrue(api.changes.isEmpty())
    }

    @Test fun savedWorkPreservesListAndColumnAndFailsForAmbiguousBots() {
        fun target(kind: String, vararg params: Pair<String, String>) =
            QuickTile(com.hqbot.android.obj("kind" to kind, "id" to "t", *params))
        assertEquals("list:class", target("tasks", "taskView" to "list:class").workPreset(api.profiles)?.view)
        assertEquals("ready", target("kanban", "columnStatus" to "ready").workPreset(api.profiles)?.column)
        assertNull(target("kanban", "columnStatus" to "unavailable").workPreset(api.profiles))
        val run = target("run-job", "job" to "ivy|brief")
        assertEquals("brief", run.workPreset(api.profiles)?.id)
        assertNull(run.workPreset(api.profiles + "ivy"))
        assertNull(run.workPreset(listOf("default")))
    }
}
