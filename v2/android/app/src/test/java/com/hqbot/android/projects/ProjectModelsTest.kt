package com.hqbot.android.projects

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class ProjectModelsTest {
    @Test fun defaultBotFollowsTheSavedChoiceAndFallsBackOnlyToASingleOwner() {
        val bots = listOf("default", "ivy", "herald")
        assertEquals("ivy", resolveDefaultBot("ivy", listOf("default"), bots))
        assertNull(resolveDefaultBot("ask", listOf("default"), bots))
        assertEquals("default", resolveDefaultBot(null, listOf("default", "default"), bots))
        assertEquals("herald", resolveDefaultBot("gone", listOf("herald"), bots))
        assertNull(resolveDefaultBot("gone", listOf("ivy", "herald"), bots))
        assertNull(resolveDefaultBot(null, emptyList(), bots))
    }

    @Test fun gatewayFoldersAreNeverResolvedOnThePhone() {
        assertEquals("/work/book", normalized(" /work/book/// "))
        assertEquals("/", normalized("///"))
        assertEquals("", normalized(" "))
        assertEquals("book", folderName("/work/book/"))
        assertEquals("", folderName("/"))
        assertEquals("/work", parentFolder("/work/book///"))
        assertEquals("/", parentFolder("/work"))
        assertNull(parentFolder("/"))
        assertTrue(validFolder("/work/design samples"))
        assertTrue(validFolder("~/Projects/new"))
        assertFalse(validFolder("~/Projects/new", homeAllowed = false))
        listOf("/", "", "~", ".", "relative", "/a/./b", "/a/../b", "/a\nb").forEach { assertFalse(it, validFolder(it)) }
    }

    @Test fun folderStartsPreferTypedProjectsHomeDefaultThenRoot() {
        assertEquals(listOf("/home/demo/notes", "/home/demo/Projects", "/home/demo", "/site", "/"),
            folderStarts("~/notes/", "/home/demo", "/site"))
        assertEquals(listOf("/home/demo/Projects", "/home/demo", "/"),
            folderStarts("/home/demo/Projects/", "/home/demo", "/home/demo/"))
        assertEquals(listOf("/work", "/"), folderStarts("~/unknown", null, "/work"))
        assertEquals(listOf("/"), folderStarts("relative", null, null))
    }

    @Test fun generatedFoldersFollowTheNativeSlugAndCollisionRules() {
        assertEquals("~/Projects/field-guide", suggestedFolder(" / Field  &  GUIDE! "))
        assertEquals("~/Projects/field-guide-2", suggestedFolder("Field guide", 2))
        assertEquals("~/Projects/project-5", suggestedFolder("🌲", 5))
        assertEquals("~/Projects/" + "a".repeat(64), suggestedFolder("a".repeat(72)))
        assertEquals("~/Projects/" + "a".repeat(63), suggestedFolder("a".repeat(63) + " / more"))
    }

    @Test fun naturalOrderHandlesNumbersWithoutOverflowOrLocaleDependence() {
        val names = listOf("site10", "site2", "Site1", "site" + "9".repeat(30))
        assertEquals(listOf("Site1", "site2", "site10", "site" + "9".repeat(30)), names.sortedWith(nameOrder))
    }

    @Test fun workspaceKeysAndChatPinsHaveDifferentScopes() {
        val a = fixtureProject(root = " /work/book// ")
        assertEquals("/work/book", a.key)
        assertEquals(a.key, a.copy(profile = "ivy").key)
        assertEquals("id:ivy/book", a.copy(root = "", profile = "ivy").key)
        assertEquals("home", a.copy(home = true).key)
        assertEquals("ivy\u001fsample", fixtureChat(bot = "ivy").key)
        assertNotEquals(fixtureChat().key, fixtureChat(bot = "ivy").key)
    }

    @Test fun longestBoundaryAndExplicitMembershipTakePrecedence() {
        val parent = fixtureProject()
        val nested = fixtureProject("nested", root = "/work/book/art")
        val alternate = fixtureProject("app", root = "/app").copy(
            folders = listOf(ProjectFolder("/other/docs")),
            repos = listOf(ProjectRepo("/repo", "repo", listOf(BranchLane("fix", "/trees/fix")))),
        )
        val index = ProjectIndex(listOf(parent, nested, alternate))
        assertEquals(nested, index.owner(fixtureChat(root = "/work/book/art/icons")))
        assertEquals(parent, index.owner(fixtureChat(root = "/work/book/artist")))
        assertNull(index.owner(fixtureChat(root = "/work/bookcase")))
        assertEquals(alternate, index.owner(fixtureChat(root = "/other/docs/new")))
        assertEquals(alternate, index.owner(fixtureChat(root = "/trees/fix/a")))
        assertEquals(alternate, index.owner(fixtureChat(root = "/repo/kit")))
        assertEquals(parent, index.owner(fixtureChat(root = "/work/book/art").copy(projectId = "book")))
        assertTrue(containsPath("/", "/anything"))
    }

    @Test fun membershipByIdIsScopedEvenAcrossEqualProjectAndChatIds() {
        val first = fixtureProject().copy(sessionIds = setOf("same"))
        val second = fixtureProject(profile = "ivy", root = "/other").copy(sessionIds = setOf("same"))
        val index = ProjectIndex(listOf(first, second))
        assertEquals(first, index.owner(fixtureChat("same", root = "")))
        assertEquals(second, index.owner(fixtureChat("same", bot = "ivy", root = "")))
        assertNull(index.owner(fixtureChat("same", bot = "wren", root = "")))
        assertEquals(second, index.owner(fixtureChat("another", bot = "ivy", root = "").copy(projectId = "book")))
    }

    @Test fun directoryIncludesSavedEmptyProjectsButHidesAutoHomesAndEmptyDiscoveries() {
        val project = fixtureProject()
        val empty = fixtureProject("empty", root = "/work/empty", name = "Empty")
        val recent = fixtureChat("recent")
        val discovery = fixtureProject("auto", root = "/trees/checkout").copy(auto = true, saved = false, count = 0)
        val own = discovery.copy(id = "work", root = "/work", chats = listOf(fixtureChat("own", root = "/work")))
        val hidden = discovery.copy(id = "hidden", root = "/home/demo/.hermes/profiles/ivy")
        val savedOnHome = fixtureProject("saved", root = "/home/demo/.hermes")
        val home = discovery.copy(id = "home", home = true, chats = listOf(fixtureChat("unfiled", root = "")))
        val dir = combineDirectory(listOf(project, empty, savedOnHome), listOf(discovery, own, hidden, home), listOf(recent), setOf("/work"))
        assertEquals(listOf("book", "empty", "saved"), dir.projects.map { it.id })
        assertEquals(listOf(recent), dir.find("book")?.chats)
        assertEquals(setOf("own", "unfiled"), dir.other.map { it.id }.toSet())
        assertNull(dir.find("BOOK"))
        assertNull(dir.find("Field guide"))
        assertTrue(isProfileHome("/a/.hermes/profiles/ivy/"))
        assertFalse(isProfileHome("/a/.hermes/profiles/ivy/site"))
    }

    @Test fun directoryMergesTreeMetadataWithoutLosingSavedNamesAndFolders() {
        val saved = fixtureProject().copy(description = "Studio plans", active = true)
        val node = saved.copy(name = "Old label", saved = false, active = false, count = 20,
            chats = listOf(fixtureChat("one")), sessionIds = setOf("two"), hasMore = true)
        val dir = combineDirectory(listOf(saved), listOf(node), listOf(fixtureChat("two", root = "")))
        val p = dir.projects.single()
        assertTrue(p.saved && p.active && p.hasMore)
        assertEquals("Field guide", p.name)
        assertEquals(saved.folders, p.folders)
        assertEquals(20, p.chatCount())
        assertEquals(2, p.chats.size)
        assertTrue(p.matches("studio book"))
        assertFalse(p.matches("unknown"))
        assertNull(fixtureProject().chatCount())
        assertNull(fixtureProject().copy(count = 0, hasMore = true).chatCount())
    }

    @Test fun repeatedShelfPreviewAndLaneRowsKeepRichFieldsWithoutMergingBots() {
        val head = fixtureChat(age = DAY).copy(title = "Names", working = true, unread = true)
        val sparse = head.copy(title = "Untitled chat", preview = "", branch = "feature/index", working = false, unread = false)
        val rows = mergeChats(listOf(head), listOf(sparse), listOf(head.copy(profile = "ivy", time = FIXTURE_NOW)))
        assertEquals(2, rows.size)
        assertEquals("ivy", rows.first().profile)
        val merged = rows.last()
        assertTrue(merged.working && merged.unread)
        assertEquals("Names", merged.title)
        assertEquals("feature/index", merged.branch)
        assertEquals(head.preview, merged.preview)
    }

    @Test fun filtersExcludeRunsHiddenSessionsAndPrivateTileChatsBeforeCounting() {
        listOf("cron", "oneshot", "tool", "subagent", "KANBAN", "automation", "scheduled", "job").forEach {
            assertFalse(it, ordinaryChat("x", it, "A", "Demo", false))
        }
        assertFalse(ordinaryChat("cron_task", "gui", "", "", false))
        assertFalse(ordinaryChat("x", "gui", "", "", true))
        assertFalse(ordinaryChat("x", "gui", "Bot Chat", "", false))
        assertFalse(ordinaryChat("x", "gui", "Group: Studio", "", false))
        assertFalse(ordinaryChat("x", "gui", "Draft", "Make me a live tile for my Hermes HQ Dashboard", false))
        assertTrue(ordinaryChat("gui", "desktop", "Project notes", "About a tile", false))
    }

    @Test fun favoritesManualOrderArchivedAndUnknownTimesCoexist() {
        val rows = listOf("a", "b", "c", "d", "e").map { fixtureProject(it, root = "/$it", name = it) }
        val prefs = ProjectPreferences(mapOf("/a" to ProjectOptions(favorite = true), "/e" to ProjectOptions(archived = true)),
            listOf("/b", "/a", "/c"))
        val dir = ProjectDirectory(rows.map { it.copy(archived = it.id == "d") })
        assertEquals(listOf("a", "b", "c"), dir.sorted(prefs, false).map { it.id })
        assertEquals(setOf("d", "e"), dir.sorted(prefs, true).map { it.id }.toSet())
    }

    @Test fun matchingNamesKeepOnlyTheShortestUnambiguousRealFolderSuffix() {
        val rows = listOf(
            fixtureProject("a", root = "/Field", name = "Café"),
            fixtureProject("b", root = "/west/Field", name = "CAFE"),
            fixtureProject("c", root = "/east/Field", name = "Ｃａｆｅ"),
            fixtureProject("d", root = "/east/field", name = "cafe"),
            fixtureProject("e", root = "/work/solo", name = "Different"),
            fixtureProject("f", root = "", name = "Cafe"),
        )
        assertEquals(mapOf("a" to "/Field", "b" to "west/Field", "c" to "east/Field",
            "d" to "field", "f" to "@default · f"), projectSuffixes(rows))
        assertTrue(rows.first().matches("cafe"))
        assertTrue(rows[2].matches("café"))
        assertFalse(rows[2].matches("west"))
    }

    @Test fun manualOrderKeepsUnseenNewerRowsAboveTheRunAndPreservesOtherBotsKeys() {
        fun row(id: String, time: Long) = fixtureProject(id, root = "/$id", name = id).copy(updated = time)
        val a = row("a", 2)
        val b = row("b", 4)
        val c = row("c", 3)
        val d = row("d", 1)
        val e = row("e", 5)
        val original = ProjectPreferences(order = listOf("/other", "/a", "/b", "/offline"))
        val directory = ProjectDirectory(listOf(a, b, c, d, e))
        val shown = directory.sorted(original, false)
        assertEquals(listOf(e, a, b, c, d), shown)
        assertEquals(listOf("/other", "/b", "/a", "/offline"), movedProjectOrder(listOf(a, b), b, -1, original))
        val next = checkNotNull(movedProjectOrder(shown, c, -1, original))
        assertEquals(listOf(e, a, c, b, d), directory.sorted(original.copy(order = next), false))
        assertNull(movedProjectOrder(shown, e, -1, original))
        assertNull(movedProjectOrder(shown, d, 1, original))
        assertNull(movedProjectOrder(shown + d, c, -1, original))
    }

    @Test fun favoritesRemainInAStableBlockEvenWhenAChatStartsWaiting() {
        val star = fixtureProject("a", root = "/a")
        val waitingStar = fixtureProject("b", root = "/b", chats = listOf(fixtureChat().copy(needsInput = true)))
        val active = fixtureProject("c", root = "/c")
        val waiting = waitingStar.copy(id = "d", root = "/d")
        val prefs = ProjectPreferences(mapOf("/a" to ProjectOptions(favorite = true), "/b" to ProjectOptions(favorite = true)),
            favoriteOrder = listOf("/a", "/b"))
        val ordered = ProjectDirectory(listOf(active, waiting, waitingStar, star)).sorted(prefs, false)
        assertEquals(listOf(star, waitingStar, waiting, active), ordered)
        assertNull(movedProjectOrder(ordered, waitingStar, 1, prefs))
        assertEquals(listOf("/b", "/a", "/d", "/c"), movedProjectOrder(ordered, star, 1, prefs))
    }

    @Test fun summariesExposeNewChatDefaultsAndNeverSilenceARequestForInput() {
        val p = fixtureProject().summary(ProjectOptions(provider = "demo", model = "Oak", reasoning = "high",
            notify = "mute", keep = true, archived = true))
        assertTrue(p.keepChats && p.archived)
        assertEquals("Oak", p.model)
        assertEquals("demo", p.provider)
        assertEquals("high", p.reasoningEffort)
        listOf("approval", "approval.request", "input", "questions", "approvals").forEach { assertTrue(p.allowsNotification(it)) }
        val needs = p.copy(notifications = "needsMe")
        listOf("message.complete", "turnDone", "backgroundDone", "work", "plugins", "replies").forEach {
            assertFalse(p.allowsNotification(it))
            assertFalse(needs.allowsNotification(it))
            assertTrue(p.copy(notifications = "all").allowsNotification(it))
        }
        assertFalse(p.allowsNotification("unknown"))
        assertTrue(needs.allowsNotification("unknown"))
    }

    @Test fun autoDoneWireAndQuietChatRulesRespectActivityAndPins() {
        assertEquals(AutoDone(7, true), AutoDone.parse("7+merged"))
        assertEquals(AutoDone(), AutoDone.parse("30"))
        assertEquals("never+merged", AutoDone.parse("never+merged").wire)
        val rules = ProjectOptions(autoDone = AutoDone(3, true))
        val old = fixtureChat(age = 4 * DAY)
        assertTrue(isDone(old, rules, null, FIXTURE_NOW))
        assertFalse(isDone(fixtureChat(age = 3 * DAY), rules, null, FIXTURE_NOW))
        assertFalse(isDone(old.copy(time = null), rules, null, FIXTURE_NOW))
        assertFalse(isDone(old.copy(pinned = true), rules, null, FIXTURE_NOW))
        assertFalse(isDone(old, rules.withPin(old, true), null, FIXTURE_NOW))
        assertTrue(isDone(old.copy(archived = true), ProjectOptions(), null, FIXTURE_NOW))
        listOf(old.copy(unread = true), old.copy(working = true), old.copy(needsInput = true)).forEach {
            assertFalse(isDone(it.copy(archived = true), rules, null, FIXTURE_NOW))
        }
        val merged = fixtureReview(PullState.Merged)
        assertFalse(isDone(fixtureChat(), rules, merged, FIXTURE_NOW))
        assertTrue(isDone(fixtureChat(), rules.copy(coding = true), merged, FIXTURE_NOW))
        assertFalse(isDone(fixtureChat(), rules.copy(coding = true), merged.copy(manual = true), FIXTURE_NOW))
    }

    @Test fun standardGroupsLiftQuestionsAbovePinsAndKeepQuietDoneLast() {
        val wait = fixtureChat("wait", age = 9).copy(pinned = true, needsInput = true, working = true, unread = true)
        val pin = fixtureChat("pin", age = 8)
        val working = fixtureChat("working", age = 3).copy(working = true)
        val unread = fixtureChat("new", age = 5).copy(working = true, unread = true)
        val quiet = fixtureChat("quiet")
        val done = fixtureChat("done", age = 2).copy(archived = true)
        val rows = listOf(quiet, unread, wait, done, working, pin, wait)
        val options = ProjectOptions().withPin(pin, true)
        val groups = groupChats(rows, options, emptyMap(), FIXTURE_NOW)
        assertEquals(listOf("Needs you", "Pinned", "Active", "Done"), groups.map { it.title })
        assertEquals(listOf("wait", "pin", "new", "working", "quiet", "done"), groups.flatMap { it.chats }.map { it.id })
        val split = groupChats(rows, options.copy(sort = ProjectSort.ByStatus), emptyMap(), FIXTURE_NOW)
        assertEquals(listOf("Pinned", "New", "Working", "Earlier", "Done"), split.map { it.title })
        val newest = groupChats(rows, options.copy(sort = ProjectSort.Newest), emptyMap(), FIXTURE_NOW)
        assertEquals(listOf("quiet", "working", "new"), newest.first { it.title == "Active" }.chats.map { it.id })
        val filtered = groupChats(rows, options, emptyMap(), FIXTURE_NOW, ProjectFilter(chatState = ChatState.Needs))
        assertEquals(listOf(wait), filtered.single().chats)
    }

    @Test fun graphemeReplacementPreservesFamiliesFlagsSkinTonesAndKeycaps() {
        assertNull(oneMark("  "))
        assertEquals("🚀", oneMark("🌿🚀", "🌿"))
        assertEquals("🌿", oneMark("🌿🚀", "🚀"))
        listOf("👨‍👩‍👦", "🇳🇿", "👍🏽", "1️⃣", "🛠️", "e\u0301").forEach { assertEquals(it, oneMark("a$it")) }
        assertNull(oneMark("a\nb"))
    }

    @Test fun mutationsRejectMissingSavedIdentityDuplicatesAndInvalidNames() {
        val project = fixtureProject()
        expectProblem("name") { validateChange(null, ProjectChange.Create(" ", "", "")) }
        expectProblem("96") { validateChange(project, ProjectChange.Edit("x".repeat(97), "")) }
        expectProblem("folder") { validateChange(null, ProjectChange.Create("Good", "", "/a/../b")) }
        expectProblem("already") { validateChange(project, ProjectChange.Link("/work/book/", "")) }
        expectProblem("no longer") { validateChange(project, ProjectChange.Unlink("/elsewhere")) }
        expectProblem("saved") { validateChange(project.copy(saved = false), ProjectChange.Delete) }
        expectProblem("restore") { validateChange(project.copy(archived = true), ProjectChange.Activate(true)) }
        validateChange(null, ProjectChange.Create("Field guide", "", ""))
    }

    @Test fun cancellingReadsIsNotAnEmptyOrFailedResult() = runBlocking<Unit> {
        try {
            optionalRead<Unit> { throw CancellationException("stopped") }
            fail("Cancellation was swallowed")
        } catch (e: CancellationException) {
            assertEquals("stopped", e.message)
        }
        assertEquals("Fallback", problem(Exception("irrelevant remote details"), "Fallback"))
        assertEquals("Custom", problem(ProjectFailure("Custom"), "Fallback"))
    }
}
