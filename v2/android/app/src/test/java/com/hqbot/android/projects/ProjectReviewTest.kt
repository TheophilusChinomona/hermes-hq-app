package com.hqbot.android.projects

import org.junit.Assert.*
import org.junit.Test

class ProjectReviewTest {
    @Test fun publicRepositoryAcceptsNativeAndDesktopFormsAndKeepsBlankDistinct() {
        listOf(
            "team/guide", "github.com/team/guide", "https://github.com/team/guide/pull/12?tab=files",
            "git@github.com:team/guide.git", "ssh://git@github.com/team/guide.git", "http://GITHUB.com/team/guide/",
        ).forEach { assertEquals(it, "team/guide", publicRepository(it)) }
        assertEquals("", publicRepository("  "))
        listOf(
            "github.com/", "https://github.com/team", "https://github.com.example.invalid/team/guide",
            "https://user@github.com/team/guide", "https://github.com:443/team/guide", "/guide", "team/..",
            "team/guide/two", "team/re po", "team/guide\nmore", "file:///guide", "a".repeat(40) + "/guide",
        ).forEach { assertNull(it, publicRepository(it)) }
    }

    @Test fun pullAndCheckReferencesAreStrictlyBoundToGitHub() {
        val good = "https://github.com/team/guide/pull/24"
        assertEquals(good, validPullLink(good, 24, "team/guide"))
        assertNull(validPullLink(good, 23, "team/guide"))
        assertNull(validPullLink(good, 24, "team/other"))
        assertNull(validPullLink("$good/files", 24, "team/guide"))
        assertNull(validPullLink(good, null, "team/guide"))
        val checks = "https://github.com/team/guide/actions/runs/42"
        assertEquals(checks, validCheckLink(checks))
        listOf("http://github.com/a", "https://user@github.com/a", "https://github.com:8443/a",
            "https://github.com.example.invalid/a", "file:///tmp", "https://github.com/").forEach { assertNull(validCheckLink(it)) }
    }

    @Test fun generatedDraftsUseOnlyNumbersOrSimpleRefs() {
        val open = PullItem(PullState.Open, 31, title = "Never put this title in a draft",
            branch = "arbitrary name", checks = failsChecks, comments = listOf("Never include this text"))
        assertEquals("Merge pull request #31.", open.request(fix = false, manual = false))
        assertEquals("The checks on pull request #31 are failing. Fix them.", open.request(fix = true, manual = false))
        assertNull(open.request(fix = false, manual = true))
        assertNull(open.request(fix = true, manual = true))
        assertNull(open.copy(number = 0).request(false, false))
        assertNull(open.copy(checks = passes).request(true, false))
        val branch = open.copy(state = PullState.Draft, number = null, branch = "fix/guide-a.2", base = "main")
        assertEquals("Merge the branch fix/guide-a.2 into main.", branch.request(false, false))
        assertEquals("Merge the branch fix/guide-a.2.", branch.copy(base = "").request(false, false))
        assertNull(branch.request(true, false))
        listOf("", "../other", "name..branch", "a\nb", "a b", "a; extra", "-flag", "x".repeat(201),
            "/absolute", "a//b", "a.lock", "feature/").forEach {
            assertNull(it, branch.copy(branch = it).request(false, false))
        }
        assertNull(branch.copy(base = "other\nwords").request(false, false))
        listOf(PullState.None, PullState.Unknown, PullState.Closed, PullState.Merged).forEach { state ->
            assertNull(open.copy(state = state).request(true, false))
            assertNull(open.copy(state = state).request(false, false))
        }
    }

    @Test fun multiPullStatesCountEachChatOncePerStateAndManualClosedOverridesThem() {
        val record = fixtureReview().copy(others = listOf(
            PullItem(PullState.Merged, 20), PullItem(PullState.Draft, 3), PullItem(PullState.Open, 8),
        ), hasItems = true)
        assertEquals(setOf(PullState.Open, PullState.Merged, PullState.Draft), record.states)
        assertEquals("Open #24 · 2 more pending", record.summary)
        assertTrue(record.canMark)
        assertFalse(fixtureReview().canMark)
        val marked = record.copy(manual = true)
        assertEquals(setOf(PullState.Closed), marked.states)
        assertTrue(marked.canMark)
        assertFalse(fixtureReview(PullState.Merged).canMark)
        assertTrue(fixtureReview(PullState.Unknown).canMark)
    }

    @Test fun unifiedDiffNumbersTrackEachSideAndRestartAtTheNextHunk() {
        val raw = "--- a/guide\n+++ b/guide\n@@ -7,2 +11,3 @@ caption\n-old\n+new\n+other\n same\n" +
            "\\ No newline at end of file\n@@ -80 +90 @@\n---old marker\n+++new marker\n"
        val rows = diffLines(raw)
        assertEquals(listOf(null, null, null, 7L, 11L, 12L, 13L, null, 80L, 90L), rows.map { it.number })
        assertEquals(DiffKind.Removed, rows[8].kind)
        assertEquals(DiffKind.Added, rows[9].kind)
        assertTrue(diffLines("plain\n+unanchored").all { it.number == null })
        assertNull(diffLines("@@ broken @@\n+unknown").last().number)
        assertEquals(1L, diffLines("@@ -0,0 +1 @@\n+first").last().number)
    }

    @Test fun lineDraftContainsOnlyChosenPathLocationAndNote() {
        val line = DiffLine(11L, DiffKind.Added, "+some untrusted code")
        assertEquals("In `src/Guide.kt` line 11\n\nPlease explain this.", lineRequest("src/Guide.kt", line, " Please explain this. "))
        assertEquals("In `guide.md` original line 11\n\nWhy?", lineRequest("guide.md", line.copy(kind = DiffKind.Removed), "Why?"))
        assertNull(lineRequest("a", line, "  "))
        assertNull(lineRequest("a\nb", line, "note"))
        assertNull(lineRequest("a`b", line, "note"))
        assertNull(lineRequest("a", line.copy(number = null), "note"))
        assertNull(lineRequest("a", line.copy(kind = DiffKind.Header), "note"))
    }

    @Test fun codingPriorityHonorsQuestionsUnreadBusyFailingAndQuietDone() {
        val chat = fixtureChat()
        val failed = fixtureReview(checks = failsChecks)
        assertEquals(Stage.Ready, stageOf(chat, fixtureReview(), false))
        assertEquals(Stage.Active, stageOf(chat, fixtureReview(checks = null), false))
        assertEquals(Stage.Active, stageOf(chat, fixtureReview(checks = runningChecks), false))
        assertEquals(Stage.Active, stageOf(chat, fixtureReview(PullState.Draft), false))
        assertEquals(Stage.Needs, stageOf(chat.copy(working = true, needsInput = true), fixtureReview(), false))
        assertEquals(Stage.Needs, stageOf(chat.copy(working = true), failed, false))
        assertEquals(Stage.Needs, stageOf(chat.copy(unread = true), fixtureReview(PullState.Merged), false))
        assertEquals(Stage.Active, stageOf(chat.copy(working = true, unread = true), fixtureReview(), false))
        assertEquals(Stage.Done, stageOf(chat.copy(archived = true), failed, false))
        assertEquals(Stage.Done, stageOf(chat, fixtureReview(manual = true), false))
        assertEquals(Stage.Done, stageOf(chat, fixtureReview(PullState.Merged), false))
        assertEquals(Stage.Active, stageOf(chat.copy(working = true), fixtureReview(PullState.Merged), false))
        assertEquals(Stage.Done, stageOf(chat, fixtureReview(), true))
        assertEquals(Stage.Needs, stageOf(chat, fixtureReview(checks = Checks(CheckState.Passed, 2, 1, 0)), false))
    }

    @Test fun codingGroupingAndFiltersUseTheSameClassifierEvenForTheNewestSort() {
        val ready = fixtureChat("ready", age = 7)
        val question = fixtureChat("question", age = 9).copy(needsInput = true)
        val failed = fixtureChat("failed")
        val unread = fixtureChat("unread", age = 3).copy(unread = true)
        val busy = fixtureChat("busy").copy(working = true)
        val done = fixtureChat("done")
        val rows = listOf(failed, done, ready, question, busy, unread)
        val options = ProjectOptions(coding = true)
        val answers = mapOf(
            ready.key to fixtureReview().copy(others = listOf(PullItem(PullState.Merged, 4))),
            failed.key to fixtureReview(checks = failsChecks),
            done.key to fixtureReview(PullState.Closed),
        )
        val groups = groupChats(rows, options, answers, FIXTURE_NOW)
        assertEquals(listOf("Ready for review", "Needs you", "Active", "Done"), groups.map { it.title })
        assertEquals(listOf(question, failed, unread), groups[1].chats)
        val filtered = groupChats(rows, options, answers, FIXTURE_NOW, ProjectFilter(stage = Stage.Ready, pull = PullState.Merged))
        assertEquals(listOf(ready), filtered.single().chats)
        val new = groupChats(rows, options.copy(sort = ProjectSort.Newest), answers, FIXTURE_NOW, ProjectFilter(stage = Stage.Needs))
        assertEquals(listOf(failed, unread, question), new.single().chats)
    }

    @Test fun draftRequiresAcceptanceAndTargetsTheRightChatBeforeHandingOffTextOnce() {
        val calls = mutableListOf<String>()
        val chat = fixtureChat("same", bot = "ivy")
        val callbacks = ProjectCallbacks(
            open = { bot, id -> calls.add("open $bot/$id") },
            newChat = { _, _ -> fail("Review must use the existing chat") },
            draft = { text -> calls.add("draft $text") },
        )
        val draft = reviewDraft(fixtureProject(), chat, "Ivy", "Ask Ivy to merge?",
            "Merge pull request #24.", "Checks are failing.", callbacks) { calls.add("close") }
        assertTrue(calls.isEmpty())
        assertTrue(draft.body.contains("Checks are failing."))
        assertTrue(draft.body.contains("Nothing will be sent."))
        assertTrue(draft.body.contains("Chat same"))
        draft.proceed()
        draft.proceed()
        assertEquals(listOf("close", "open ivy/same", "draft Merge pull request #24."), calls)
    }

    @Test fun identicalBranchNamesStayScopedToTheirRepositoryAcrossCursorPages() {
        val one = fixtureChat("one").copy(branch = "main", repo = "/work/book")
        val two = fixtureChat("two").copy(branch = "main", repo = "/work/book")
        val other = fixtureChat("three").copy(branch = "main", repo = "/work/tools")
        fun repo(chat: ProjectChat) = ProjectRepo(chat.repo, folderName(chat.repo), listOf(
            BranchLane("main", main = true, count = 1, sessions = setOf(chat.key), repository = chat.repo),
        ))
        val merged = mergedRepos(listOf(repo(one), repo(other)), listOf(repo(two)))
        assertEquals(2, merged.size)
        val branch = merged.first().lanes.single()
        assertEquals(2, branch.count)
        assertEquals(setOf(one.key, two.key), branch.sessions)
        assertTrue(branch.includes(one))
        assertTrue(branch.includes(two.copy(branch = "")))
        assertFalse(branch.includes(other))
        assertFalse(merged.last().lanes.single().includes(one))
    }

    @Test fun branchFilterUsesLaneMembershipAndAvoidsMistakingWorkingFolderForBranch() {
        val current = fixtureChat().copy(branch = "topic")
        val other = current.copy(id = "other", branch = "another")
        val lane = BranchLane("topic", current.cwd, sessions = setOf(current.key))
        val filter = ProjectFilter(lane = lane)
        assertTrue(filter.matches(current, null, Stage.Active))
        assertFalse(filter.matches(other, null, Stage.Active))
        assertTrue(filter.matches(current.copy(branch = "", cwd = "/else"), null, Stage.Active))
        assertFalse(filter.copy(profile = "ivy").matches(current, null, Stage.Active))
    }
}
