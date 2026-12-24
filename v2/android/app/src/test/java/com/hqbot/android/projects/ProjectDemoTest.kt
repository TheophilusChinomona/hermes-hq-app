package com.hqbot.android.projects

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class ProjectDemoTest {
    @Test fun publicLookupAndScreenUseTheSameMemoryOnlyDemo() = runBlocking<Unit> {
        val api = FixtureApi(accountId = "lookup-fixture")
        val source = projectSource(api)
        val initial = projects(api)
        assertEquals("studio", initial.first().id)
        assertEquals("Studio renovation", initial.first().name)
        assertEquals("default", initial.first().profile)
        assertEquals("ivy", initial.single { it.id == "guide" }.profile)
        assertEquals(listOf("Otto", "Ivy", "Herald", "Wren", "Juno"), source.profiles.map { source.preferences().botName(it) })
        val made = checkNotNull(source.change(null, ProjectChange.Create("New samples", "Boards", "")))
        assertEquals("New samples", projects(api).single { it.id == made.id }.name)
        assertTrue(projects(FixtureApi(accountId = "other-fixture")).none { it.id == made.id })
        assertTrue(projects(FixtureApi(accountId = "lookup-fixture", profile = "ivy")).none { it.id == made.id })
        source.change(made, ProjectChange.Delete)
        assertEquals(initial, projects(api))
    }

    @Test fun autoFolderCollisionsAndCreationNeverOverwriteAnExistingProject() = runBlocking<Unit> {
        val demo = DemoProjects(now = FIXTURE_NOW)
        val first = checkNotNull(demo.change(null, ProjectChange.Create("Notes", "", "")))
        val second = checkNotNull(demo.change(null, ProjectChange.Create("Notes", "", "")))
        assertNotEquals(first.id, second.id)
        assertEquals("/home/demo/Projects/notes", first.root)
        assertEquals(first.root + "-2", second.root)
        expectWriteProblem("already") { demo.change(null, ProjectChange.Create("Other", "", first.root)) }
        assertEquals(first.root, demo.folder(null, "~/Projects/notes").path)
        assertEquals(listOf("home"), demo.folder("/").folders.map { it.name })
        expectWriteProblem("folder") { demo.folder("/missing") }
    }

    @Test fun projectLifecycleChangesOnlyTheTargetAndLeavesFilesAndChatsOnRemoval() = runBlocking<Unit> {
        val demo = DemoProjects(now = FIXTURE_NOW)
        val before = demo.directory()
        val studio = checkNotNull(before.find("studio"))
        val edited = checkNotNull(demo.change(studio, ProjectChange.Edit("Renovation", "Updated plan")))
        assertEquals("Renovation", edited.name)
        assertEquals("Updated plan", edited.description)
        val linked = checkNotNull(demo.change(edited, ProjectChange.Link("/home/demo/Projects/experiments", "Experiments")))
        assertEquals(3, linked.folders.size)
        val primary = checkNotNull(demo.change(linked, ProjectChange.Primary(linked.folders.last().path)))
        assertEquals(primary.folders.last().path, primary.root)
        assertEquals(1, primary.folders.count { it.primary })
        val unlinked = checkNotNull(demo.change(primary, ProjectChange.Unlink(primary.root)))
        assertEquals(2, unlinked.folders.size)
        assertTrue(unlinked.folders.first().primary)
        assertEquals(primary.root, demo.folder(primary.root).path)
        val archived = checkNotNull(demo.change(unlinked, ProjectChange.Archive(true)))
        assertFalse(archived.active)
        assertTrue(archived.archived)
        val restored = checkNotNull(demo.change(archived, ProjectChange.Archive(false)))
        val active = checkNotNull(demo.change(restored, ProjectChange.Activate(true)))
        assertTrue(active.active)
        assertNull(demo.change(active, ProjectChange.Delete))
        val after = demo.directory()
        assertNull(after.find("studio"))
        assertEquals(before.find(projectSelection("ivy", "guide")), after.find(projectSelection("ivy", "guide")))
        assertTrue(after.other.containsAll(studio.chats))
        assertEquals(studio.root, demo.folder(studio.root).path)
    }

    @Test fun projectPinAndSharedPinRemainIndependent() = runBlocking<Unit> {
        val demo = DemoProjects(now = FIXTURE_NOW)
        val studio = checkNotNull(demo.directory().find("studio"))
        val photo = studio.chats.single { it.id == "photos" }
        val base = demo.preferences()[studio.key]
        val next = base.copy(localPins = true).withPin(photo, true)
        assertEquals(listOf(photo.key), demo.settings(studio.key, base, next)[studio.key].pins)
        assertFalse(demo.chats(studio).chats.first { it.id == photo.id }.pinned)
        demo.pin(photo, true)
        assertTrue(demo.chats(studio).chats.first { it.id == photo.id }.pinned)
        assertEquals(listOf(photo.key), demo.preferences()[studio.key].pins)
        expectWriteProblem("changed") { demo.settings(studio.key, base, base.copy(defaultBot = "wren")) }
        assertEquals("default", demo.preferences()[studio.key].defaultBot)
    }

    @Test fun movingUnfiledChatRetainsTheOwnerAndDoesNotDuplicate() = runBlocking<Unit> {
        val demo = DemoProjects(now = FIXTURE_NOW)
        val before = demo.directory()
        val chat = before.other.single { it.id == "weekly" }
        val project = checkNotNull(before.find("studio"))
        demo.move(chat, project)
        val after = demo.directory()
        assertTrue(after.other.none { it.key == chat.key })
        val moved = demo.chats(project).chats.single { it.key == chat.key }
        assertEquals(project.root, moved.cwd)
        assertEquals(chat.profile, moved.profile)
        assertTrue(moved.pinned)
        assertEquals("weekly", demo.search("priorities", after, after.find("studio")).chats.single().id)
        assertTrue(demo.search("priorities", after, after.find(projectSelection("wren", "summer"))).chats.isEmpty())
    }

    @Test fun demoReviewSupportsChecksMultiPullPatchesAndManualMarks() = runBlocking<Unit> {
        val demo = DemoProjects(now = FIXTURE_NOW)
        val guide = checkNotNull(demo.directory().find(projectSelection("ivy", "guide")))
        val chats = demo.chats(guide).chats
        val reviews = demo.reviews(chats, true)
        assertEquals(chats.size, reviews.size)
        val open = chats.first { it.id == "guide-index" }
        val status = reviews.getValue(open.key)
        assertEquals(setOf(PullState.Open, PullState.Merged), status.states)
        assertTrue(status.lead.files.any { it.binary })
        assertTrue(status.lead.files.any { !it.patch.isNullOrEmpty() })
        assertTrue(reviews.values.any { it.lead.checks?.state == CheckState.Failed })
        assertTrue(reviews.values.any { it.lead.number == null && it.lead.branch.isNotBlank() })
        assertEquals(Stage.entries.map { it.label },
            groupChats(chats, demo.preferences()[guide.key], reviews, FIXTURE_NOW).map { it.title })
        demo.mark(open, true)
        assertEquals(PullState.Closed, demo.reviews(listOf(open), true).getValue(open.key).state)
        demo.mark(open, false)
        assertEquals(status, demo.reviews(listOf(open), true).getValue(open.key))
    }

    @Test fun repositoryLinksAreDistinctFromProjectFoldersAndRejectStaleUpdates() = runBlocking<Unit> {
        val demo = DemoProjects(now = FIXTURE_NOW)
        val project = checkNotNull(demo.directory().find(projectSelection("ivy", "guide")))
        val linked = demo.links().single()
        expectWriteProblem("changed") { demo.link(project, null, "/new", "") }
        val update = checkNotNull(demo.link(project, linked, "/work/mirror/", "git@github.com:team/guide.git"))
        assertEquals("team/guide", update.publicRepo)
        assertEquals("/work/mirror", update.path)
        assertTrue(update.mirror)
        assertEquals(project.root, demo.directory().find(projectSelection("ivy", "guide"))?.root)
        expectWriteProblem("changed") { demo.link(project, linked, null, "") }
        assertNull(demo.link(project, update, null, ""))
        assertTrue(demo.links().isEmpty())
        assertEquals(project, demo.directory().find(projectSelection("ivy", "guide")))
    }
}
