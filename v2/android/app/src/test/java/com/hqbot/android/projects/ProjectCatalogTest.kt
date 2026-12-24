package com.hqbot.android.projects

import com.hqbot.android.destination
import com.hqbot.android.matchesSelection
import com.hqbot.android.projectMatches
import org.junit.Assert.*
import org.junit.Test

class ProjectCatalogTest {
    private val primary = fixtureProject().copy(count = 1, chats = listOf(fixtureChat("same")))
    private val second = fixtureProject("notes", "ivy", root = "/work/book/", name = "Reference")
        .copy(count = 1, chats = listOf(fixtureChat("same", "ivy", age = 10)))
    private val roster = ProjectRoster(emptyList(), emptySet(), setOf("default", "ivy", "herald"))
    private fun catalog(a: Project, b: Project, snapshot: ProjectRoster = roster) =
        projectCatalog(linkedMapOf(a.profile to ProjectDirectory(listOf(a)), b.profile to ProjectDirectory(listOf(b))), snapshot)

    @Test fun sharedAbsoluteRootKeepsBothIdenticallyNamedChatsAndThePrimaryOwner() {
        val directory = catalog(primary, second)
        val project = directory.directory.projects.single()
        assertEquals("Field guide", project.name)
        assertEquals("default", project.profile)
        assertEquals(listOf("default", "ivy"), project.chats.map { it.profile })
        assertEquals(2, project.chatCount())
        assertEquals(listOf("book", "notes"), directory.members.getValue(project.selection).map { it.id })
        val inverse = catalog(second, primary).directory.projects.single()
        assertEquals("ivy", inverse.profile)
        assertEquals("Reference", inverse.name)
        assertEquals(project.chats, inverse.chats)
    }

    @Test fun foldersWithEqualIdsAndDifferentRootsRemainIndependent() {
        val foreign = fixtureProject("book", "ivy", "/another/book")
        val dir = catalog(primary, foreign).directory
        assertEquals(2, dir.projects.size)
        assertEquals(primary.root, dir.find("book")?.root)
        assertEquals(foreign.root, dir.find(foreign.selection)?.root)
        assertNull(dir.find(projectSelection("herald", "book")))
        val names = projectSuffixes(dir.projects)
        assertEquals("work/book", names[primary.selection])
        assertEquals("another/book", names[foreign.selection])
    }

    @Test fun missingOrAmbiguousRootsDoNotCombineDifferentOwners() {
        for (folder in listOf("", "/", "~/book", "relative", "/work/../book", "/work//book", "//home", "/a/.hermes",
            "/a/.hermes/profiles/ivy")) {
            val a = fixtureProject(root = folder)
            val b = fixtureProject("b", "ivy", folder)
            assertEquals(folder, 2, catalog(a, b).directory.projects.size)
        }
        val double = primary.copy(id = "mirror", chats = emptyList())
        val foreign = fixtureChat("foreign", "herald")
        val result = projectCatalog(linkedMapOf(
            "default" to ProjectDirectory(listOf(primary, double)), "ivy" to ProjectDirectory(listOf(second)),
        ), roster.copy(rows = listOf(foreign)))
        assertEquals(3, result.directory.projects.size)
        assertEquals(listOf(foreign), result.directory.other)
    }

    @Test fun caseAndArchiveBoundariesArePreserved() {
        assertEquals(2, catalog(primary, second.copy(root = "/work/Book/")).directory.projects.size)
        val archived = second.copy(archived = true)
        val dir = catalog(primary, archived).directory
        assertEquals(2, dir.projects.size)
        assertEquals(listOf("default"), dir.sorted(ProjectPreferences(), false).map { it.profile })
        assertEquals(listOf("ivy"), dir.sorted(ProjectPreferences(), true).map { it.profile })
    }

    @Test fun primaryHiddenOrExcludedKeysAreNotRevivedByTheSidebarOrAPeer() {
        val privateRow = fixtureChat("private", "ivy")
        val hidden = fixtureChat("hidden", "default")
        val removed = fixtureChat("removed", "wren")
        val dir = catalog(primary.copy(hiddenKeys = setOf(privateRow.key)),
            second.copy(chats = second.chats + listOf(privateRow, removed, hidden)),
            roster.copy(rows = listOf(privateRow, hidden, removed), excluded = setOf(hidden.key))).directory
        assertEquals(2, dir.projects.single().chats.size)
        assertTrue(dir.other.isEmpty())
        assertEquals(setOf(privateRow.key, hidden.key), dir.hiddenKeys)
    }

    @Test fun aFreshReadCanUnpinAndMarkReadEvenIfTheSidebarIsStale() {
        val old = primary.chats.single().copy(pinned = true, unread = true)
        val rows = catalog(primary, second, roster.copy(rows = listOf(old))).directory.projects.single().chats
        assertEquals(2, rows.size)
        assertFalse(rows.single { it.profile == "default" }.pinned)
        assertFalse(rows.single { it.profile == "default" }.unread)
    }

    @Test fun recentRowsJoinTheCorrectRootAndOtherChatsKeepTheirOwners() {
        val recent = fixtureChat("tracing", "ivy").copy(projectId = "notes")
        val first = fixtureChat("loose", root = "/separate")
        val other = fixtureChat("loose", "ivy", "/elsewhere")
        val dir = catalog(primary, second, roster.copy(rows = listOf(recent, first, other))).directory
        assertEquals(3, dir.projects.single().chatCount())
        assertTrue(recent in dir.projects.single().chats)
        assertEquals(setOf(first.key, other.key), dir.other.map { it.key }.toSet())
    }

    @Test fun unobservedRowsCountOnceAndDuplicatePreviewsDoNotInflateTheCount() {
        val bigger = primary.copy(count = 5, hasMore = true)
        val extra = second.copy(count = 2, hasMore = true)
        val project = catalog(bigger, extra, roster.copy(rows = second.chats)).directory.projects.single()
        assertEquals(7, project.chatCount())
        assertTrue(project.hasMore)
    }

    @Test fun untrustedDirectoryOwnersAreNotSubstitutedWhenTheRosterChanges() {
        val foreign = fixtureProject(profile = "other")
        val dir = projectCatalog(mapOf("default" to ProjectDirectory(listOf(primary, foreign))),
            roster.copy(rows = listOf(fixtureChat("third", "wren")))).directory
        assertEquals(listOf(primary), dir.projects)
        assertTrue(dir.other.isEmpty())
    }

    @Test fun searchResolvesRepeatedProjectIdsToTheEntireOwningRoute() {
        val one = primary.summary()
        val two = second.summary().copy(id = one.id, name = "Field guide", folder = "/ivy/guide")
        val grouped = listOf(one, two).groupBy { it.profile }
        val matches = projectMatches("field", roster.profiles, "ivy", grouped)
        assertEquals(listOf("projects-for/ivy/book", "projects-for/default/book"), matches.map { it.destination })
        assertEquals(listOf(one), projectMatches("guide", setOf("default"), "default", grouped))
    }

    @Test fun searchDeduplicatesOnlyKnownSharedRootsAndRecognizesEachAlias() {
        val one = primary.summary()
        val two = second.summary()
        val index = listOf(one, two).groupBy { it.profile }
        assertEquals(listOf(one), projectMatches("book", roster.profiles, "default", index))
        assertEquals(listOf(two), projectMatches("book", roster.profiles, "ivy", index))
        assertEquals(listOf(two), projectMatches("Reference", roster.profiles, "default", index))
    }

    @Test fun mismatchedArchivedAndNoLongerVisibleSearchRowsStayOutOfResults() {
        val one = primary.summary()
        val two = second.summary()
        assertTrue(projectMatches("book", setOf("default"), "ivy",
            mapOf("default" to listOf(two, one.copy(archived = true)), "ivy" to listOf(two))).isEmpty())
        assertEquals("projects-for/ivy/folder/example", two.copy(id = "folder/example").destination)
    }

    @Test fun aNewDraftRequiresAnExactLiveSelection() {
        val chosen = primary.summary()
        assertTrue(chosen.matchesSelection(primary))
        assertTrue(chosen.copy(folder = primary.root + "/").matchesSelection(primary))
        assertFalse(chosen.copy(profile = "ivy").matchesSelection(primary))
        assertFalse(chosen.copy(id = "shadow").matchesSelection(primary))
        assertFalse(chosen.copy(folder = "/other").matchesSelection(primary))
        assertFalse(chosen.copy(saved = false).matchesSelection(primary))
        assertFalse(chosen.copy(archived = true).matchesSelection(primary))
        assertFalse(chosen.matchesSelection(primary.copy(archived = true)))
    }
}
