package com.hqbot.android.projects

import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SessionProjectsTest {
    private val first = fixtureProject().copy(count = 1, chats = listOf(fixtureChat("paper")))
    private val second = fixtureProject("second", "ivy").copy(count = 1, chats = listOf(fixtureChat("ink", "ivy")))
    private val roster = ProjectRoster(first.chats + second.chats, emptySet(), setOf("default", "ivy"))
    private val calls = mutableListOf<Pair<String, String?>>()

    private inner class Source(
        val row: Project,
        val simple: Boolean = false,
        val extra: List<ProjectChat> = emptyList(),
    ) : ProjectSource by DemoProjects(row.profile) {
        // DemoProjects maps unknown handles to its starter Bot. This fixture
        // also serves arbitrary peers to test real gateway ownership checks.
        override val profile: String = row.profile
        override suspend fun directory(includeRecents: Boolean) =
            ProjectDirectory(listOf(row), treeOnly = simple)

        override suspend fun chats(project: Project, previous: ChatPage?): ChatPage {
            assertEquals(row.profile, project.profile)
            assertEquals(row.id, project.id)
            calls += row.profile to previous?.cursor
            val more = row.hasMore && previous == null
            if (previous != null) assertEquals("cursor-" + row.profile, previous.cursor)
            return ChatPage(row.chats + extra + if (previous == null) emptyList() else
                listOf(fixtureChat("older", row.profile)), cursor = if (more) "cursor-" + row.profile else null, hasMore = more)
        }
    }

    @Test fun sharedProjectsHaveIndependentCursorsAndCompletedBotsDoNotRefetch() = runBlocking<Unit> {
        val a = Source(first.copy(hasMore = true))
        val b = Source(second)
        val source = SessionProjects(a, { roster }) { b }
        val item = source.directory().projects.single()
        val one = source.chats(item)
        assertEquals(2, one.chats.size)
        assertTrue(one.hasMore)
        val two = source.chats(item, one)
        assertFalse(two.hasMore)
        assertEquals(3, two.chats.size)
        assertEquals(listOf("default" to null, "ivy" to null, "default" to "cursor-default"), calls)
    }

    @Test fun parallelOwnerCursorsNeverShareAContinuationToken() = runBlocking<Unit> {
        val source = SessionProjects(Source(first.copy(hasMore = true)), { roster }) { Source(second.copy(hasMore = true)) }
        val item = source.directory().projects.single()
        val page = source.chats(item, source.chats(item))
        assertEquals(4, page.chats.size)
        assertEquals(listOf("default" to "cursor-default", "ivy" to "cursor-ivy"), calls.takeLast(2))
    }

    @Test fun completeTreeOnlyGatewayDoesNotNeedAnotherReadForEachBot() = runBlocking<Unit> {
        val source = SessionProjects(Source(first, true), { roster }) { Source(second, true) }
        val item = source.directory().projects.single()
        assertEquals(2, item.chatCount())
        val page = source.chats(item)
        assertEquals(setOf("paper", "ink"), page.chats.map { it.id }.toSet())
        assertFalse(page.hasMore)
        assertTrue(calls.isEmpty())
    }

    @Test fun aTruncatedTreeStillRequestsThePageOfMissingChats() = runBlocking<Unit> {
        val source = SessionProjects(Source(first.copy(count = 2), true), { roster }) { Source(second, true) }
        source.chats(source.directory().projects.single())
        assertEquals(listOf("default" to null), calls)
    }

    @Test fun membershipUpdatesCannotResurrectAHiddenOrUnlistedSession() = runBlocking<Unit> {
        val hidden = fixtureChat("hidden", "ivy")
        val removed = fixtureChat("removed", "herald")
        val source = SessionProjects(Source(first), { roster.copy(excluded = setOf(hidden.key)) }) {
            Source(second, extra = listOf(hidden, removed))
        }
        val page = source.chats(source.directory().projects.single())
        assertTrue(hidden.key in page.hiddenKeys)
        assertEquals(listOf("ink", "paper"), page.chats.map { it.id }.sorted())
    }

    @Test fun anAggregateListingDoesNotReopenAlreadyCoveredBots() = runBlocking<Unit> {
        val secondary = second.chats.single().copy(projectId = first.id)
        val source = SessionProjects(Source(first), { roster.copy(rows = listOf(secondary)) }) {
            error("No peer required")
        }
        val dir = source.directory()
        assertNull(dir.warning)
        assertEquals(2, dir.projects.single().chatCount())
    }

    @Test fun disconnectedPeersCannotBecomeTheDestinationForAnEdit() = runBlocking<Unit> {
        val source = SessionProjects(Source(first), { roster }) { throw ProjectFailure("offline") }
        val dir = source.directory()
        assertNotNull(dir.warning)
        assertEquals("default", dir.projects.single().profile)
        expectProblem("own Bot") { source.forProject(second) }
    }

    @Test fun anUnexpectedOwnerIsRejectedBeforeAnyDirectoryOrDetailRead() = runBlocking<Unit> {
        val source = SessionProjects(Source(first), { roster }) { Source(second.copy(profile = "herald")) }
        assertNotNull(source.directory().warning)
        assertTrue(calls.isEmpty())
        expectProblem("own Bot") { source.forProject(second) }
    }

    @Test fun switchingFoldersWithTheSameIdChoosesTheCorrectProfileSource() = runBlocking<Unit> {
        val path = "/ivy/collection"
        val peerRow = fixtureChat("shared", "ivy", path).copy(projectId = "book")
        val b = Source(fixtureProject(profile = "ivy", root = path, chats = listOf(peerRow)))
        val a = Source(first)
        val source = SessionProjects(a, { roster.copy(rows = first.chats + peerRow) }) { b }
        val dir = source.directory()
        val mine = checkNotNull(dir.find("book"))
        val theirs = checkNotNull(dir.find(projectSelection("ivy", "book")))
        assertSame(a, source.forProject(mine))
        assertSame(b, source.forProject(theirs))
        assertEquals(listOf(peerRow), source.chats(theirs).chats)
        assertEquals(listOf("ivy" to null), calls)
    }

    @Test(expected = CancellationException::class)
    fun anAccountChangeCancelsTheWholeDirectoryLoad() = runBlocking<Unit> {
        SessionProjects(Source(first), { roster }) { throw CancellationException("account changed") }.directory()
    }

    @Test fun peerDiscoveryIsBoundedAndIgnoresOwnersOutsideTheRoster() = runBlocking<Unit> {
        val names = (1..10).map { "person" + it }
        val input = names.map { name -> fixtureChat(name, name, "/notes/" + name) }
        val count = AtomicInteger()
        val peak = AtomicInteger()
        val seen = java.util.Collections.synchronizedSet(mutableSetOf<String>())
        val source = SessionProjects(Source(first), {
            ProjectRoster(input + input + fixtureChat("x", "wren"), emptySet(), names.toSet() + "default")
        }) { name ->
            val active = count.incrementAndGet()
            peak.updateAndGet { maxOf(it, active) }
            try {
                delay(5)
                seen.add(name)
                Source(fixtureProject(name, name, "/notes/" + name))
            } finally { count.decrementAndGet() }
        }
        val dir = source.directory()
        assertEquals(names.toSet(), seen)
        assertTrue(peak.get() in 1..3)
        assertEquals(11, dir.projects.size)
    }

    @Test fun onlyAnEmptyCompatibilityResultCanUseTheTreeWithoutAWarning() = runBlocking<Unit> {
        fun source(reply: JSONObject) = projectSource(object : FixtureApi(demo = false) {
            override suspend fun rpc(method: String, params: JSONObject) = when (method) {
                "projects.list" -> reply
                "projects.tree" -> json("projects" to JSONArray().put(json("id" to "one", "path" to "/one")))
                else -> error(method)
            }
        })
        val older = source(JSONObject()).directory(false)
        assertTrue(older.treeOnly)
        assertNull(older.warning)
        val invalid = source(json("error" to "unavailable")).directory(false)
        assertFalse(invalid.treeOnly)
        assertNotNull(invalid.warning)
    }
}
