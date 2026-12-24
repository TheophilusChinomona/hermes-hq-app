package com.hqbot.android

import com.hqbot.android.projects.ProjectSummary
import org.junit.Assert.*
import org.junit.Test

class DrawerProjectsTest {
    private val ivy = Bot("ivy", "Ivy", primaryChat = "main")
    private val research = Bot("research", "Research", primaryChat = "home")
    private val saved = ProjectSummary("studio", "Studio renovation", ivy.key, "/fixture/studio")
    private val plan = ThreadRef(ivy.key, "same", "Floor plan", updated = 2, project = "studio",
        projectId = saved.id, cwd = saved.folder)
    private val photo = plan.copy(profile = research.key, title = "Reference photos", updated = 1)
    private val finish = plan.copy(sid = "fin", title = "Finish samples", updated = 3)
    private val roster = listOf(ivy, research)
    private val index = mapOf(ivy.key to listOf(saved))
    private val both = listOf(plan, photo, finish)

    @Test fun sharedFolderIncludesEveryVisibleMemberWithItsOwnExactChatIdentity() {
        val group = drawerProjects(ivy.key, roster, both + photo, emptySet(), index).single()
        assertEquals("Studio renovation", group.title)
        assertEquals("3 chats · 2 bots", group.summary)
        assertEquals(listOf(finish, plan, photo), group.members)
        assertNotEquals(plan.key, photo.key)
        assertEquals("ivy", group.owner)
        assertEquals("studio", group.id)
    }

    @Test fun sameTitlesAndIdsAndSimilarPathsAreNotFolderEvidence() {
        for (folder in listOf("", "/fixture/studio/notes", "/fixture/Studio", "/fixture/studio-two",
                "/fixture/studio/.", "/fixture//studio", "studio")) {
            val rows = listOf(plan, photo.copy(cwd = folder))
            assertEquals(listOf(plan), drawerProjects("ivy", roster, rows, emptySet(), index).single().members)
        }
        assertEquals("2 chats", drawerProjects("ivy", roster, both, emptySet(), emptyMap()).single().summary)
        val conflict = index + (research.key to listOf(saved.copy(profile = research.key, folder = "/other")))
        assertEquals("2 chats", drawerProjects("ivy", roster, both, emptySet(), conflict).single().summary)
    }

    @Test fun anArchivedHiddenDeletedOrPrimaryChatCannotReappearThroughAFolder() {
        val rows = both + photo.copy(sid = "old", archived = true) + photo.copy(sid = "secret", hidden = true) +
            photo.copy(sid = "home") + photo.copy(sid = "") + photo.copy(profile = "retired")
        val group = drawerProjects("ivy", roster, rows, setOf(photo.key), index).single()
        assertEquals(listOf(finish, plan), group.members)
        assertFalse(group.shared)
        assertEquals("2 chats", drawerProjects("ivy", listOf(ivy), both, emptySet(), index).single().summary)
        assertTrue(drawerProjects("ivy", listOf(research), both, emptySet(), index).isEmpty())
    }

    @Test fun emptyFoldersAreDiscoverableAndFolderParticipantsNeedNoCopiedProjectId() {
        val guest = photo.copy(projectId = "", project = "", cwd = "/fixture/studio/")
        val group = drawerProjects(ivy.key, roster, listOf(guest), emptySet(), index).single()
        assertEquals("1 chat · 2 bots", group.summary)
        assertEquals(listOf(guest), group.members)
        assertEquals("0 chats", drawerProjects(ivy.key, roster, emptyList(), emptySet(), index).single().summary)
        assertTrue(drawerProjects(ivy.key, roster, both, emptySet(), mapOf(
            ivy.key to listOf(saved.copy(archived = true)))).isEmpty())
    }

    @Test fun allBotsKeepsOwnerScopedGroupsWhenTitlesAndIdsCoincide() {
        val folders = drawerProjects("", roster, both, emptySet(), index)
        assertEquals(2, folders.size)
        assertEquals(listOf(finish, plan), folders.single { it.owner == ivy.key }.members)
        assertEquals(listOf(photo), folders.single { it.owner == research.key }.members)
    }

    @Test fun unrelatedFoldersCannotShareAnAmbiguousRoot() {
        val nested = saved.copy(id = "other", name = "New work")
        val folders = drawerProjects(ivy.key, roster, both, emptySet(), mapOf(ivy.key to listOf(saved, nested)))
        assertEquals(2, folders.size)
        assertFalse(folders.any { it.shared })
        assertFalse(folders.any { photo in it.members })
    }
}
