package com.hqbot.android.clawimport

import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MemoryImportContractTest {
    @Test fun onlyDocumentedReadsAndThreeAdminMutations() {
        assertEquals(mapOf(
            "agents.list" to "operator.sessions.read",
            "migrations.memory.plan" to "operator.admin",
            "migrations.memory.apply" to "operator.admin",
            "memory.sessionBackfill.preview" to "operator.admin",
            "memory.sessionBackfill.apply" to "operator.admin",
            "memory.sessionBackfill.rollback" to "operator.admin",
            "memory.search" to "operator.read",
            "agents.workspace.get" to "operator.read",
        ), importScopes)
        assertEquals(setOf("migrations.memory.apply", "memory.sessionBackfill.apply",
            "memory.sessionBackfill.rollback"), importMutations)
        assertFalse(ImportFixture(AGENTS, IMPORT, BACKFILL, ROLLBACK, SEARCH).page().available())
        assertTrue(ImportFixture(PLAN).page().available())
        assertTrue(ImportFixture(PREVIEW).page().available())
    }

    @Test fun chooseAnAgentAndOneProviderThenOnlySendEligibleItemsInPlanOrder() = runBlocking<Unit> {
        val api = migrationFixture(AGENTS)
        val page = api.page()
        page.loadAgents()
        assertNull(page.snapshot.agent)
        assertEquals(listOf(AGENTS), api.names())
        assertTrue(api.last(AGENTS).fields().isEmpty())
        val choices = requireNotNull(page.snapshot.agents)
        assertEquals(listOf("ivy", "wren"), choices.map { it.id })
        assertEquals("Wren · wren (System)", choices.last().label)
        page.chooseAgent(Agent("other"))
        assertNull(page.snapshot.agent)
        page.chooseAgent(choices.last())
        assertEquals(setOf("agentId"), api.last(PLAN).fields())
        assertEquals("wren", api.last(PLAN).getString("agentId"))
        assertEquals("ivy", api.profile)
        assertNull(page.snapshot.provider)
        page.reviewFiles()
        assertNull(page.snapshot.review)

        val providers = requireNotNull(page.snapshot.plan).providers
        val paint = providers.first()
        page.chooseProvider(paint)
        assertEquals(setOf("a", "h"), page.snapshot.chosen)
        paint.files.filterNot { it.status == FileStatus.Planned }.forEach { page.toggle(paint, it) }
        page.toggle(providers.last(), providers.last().files.first())
        assertEquals(setOf("a", "h"), page.snapshot.chosen)
        page.toggle(paint, collectionId = "art")
        assertEquals(setOf("h"), page.snapshot.chosen)
        page.toggle(paint, collectionId = "art")
        page.changeSource()
        page.chooseProvider(providers.last())
        assertEquals(setOf("b"), page.snapshot.chosen)
        page.chooseProvider(paint)
        page.reviewFiles()
        val review = page.snapshot.review as Review.Files
        assertEquals(listOf("a", "h"), review.ids)
        assertTrue(api.writes().isEmpty())
        page.confirm(review)
        assertEquals(listOf(AGENTS, PLAN, AGENTS, PLAN, IMPORT), api.names())
        val request = api.last(IMPORT)
        assertEquals(setOf("agentId", "providerId", "itemIds", "planFingerprint", "idempotencyKey"), request.fields())
        assertEquals("wren", request.getString("agentId"))
        assertEquals("paint", request.getString("providerId"))
        assertEquals("one", request.getString("planFingerprint"))
        assertEquals("""["a","h"]""", request.getJSONArray("itemIds").toString())
        assertNotNull(UUID.fromString(request.getString("idempotencyKey")))
        assertEquals(request.getString("idempotencyKey"), review.params().getString("idempotencyKey"))
        assertEquals(RunStatus.Complete, page.snapshot.run?.status)
        assertFalse(page.canOpenMemory())
        page.confirm(review)
        assertEquals(listOf(IMPORT), api.writes())
    }

    @Test fun overwriteReplansAndTheReviewedConflictIsTheOnlyReplacement() = runBlocking<Unit> {
        val api = migrationFixture()
        api.reply(IMPORT, """{"summary":{"migrated":1}}""")
        val page = api.page()
        page.chooseFiles()
        val old = requireNotNull(page.snapshot.provider)
        page.refreshPlan(true)
        assertEquals(setOf("agentId", "overwrite"), api.last(PLAN).fields())
        assertTrue(api.last(PLAN).getBoolean("overwrite"))
        assertEquals(setOf("a", "b", "h"), page.snapshot.chosen)
        page.clearFiles()
        page.reviewFiles()
        assertNull(page.snapshot.review)
        page.toggle(old, item = old.files.first())
        assertTrue(page.snapshot.chosen.isEmpty())
        val fresh = requireNotNull(page.snapshot.provider)
        page.toggle(fresh, fresh.files[1])
        page.reviewFiles()
        val review = page.snapshot.review as Review.Files
        assertEquals(1, review.conflicts)
        page.confirm(review)
        val params = api.last(IMPORT)
        assertTrue(params.getBoolean("overwrite"))
        assertEquals("""["b"]""", params.getJSONArray("itemIds").toString())
        assertEquals("two", params.getString("planFingerprint"))
        assertEquals(listOf(PLAN, PLAN, PLAN, IMPORT), api.names())
    }

    @Test fun changingTheSourceClearsReplacementAndRetiresEarlierHandles() = runBlocking<Unit> {
        val api = migrationFixture()
        val page = api.page()
        page.chooseFiles()
        val previous = requireNotNull(page.snapshot.provider)
        page.refreshPlan()
        assertNotSame(previous, page.snapshot.provider)
        page.clearFiles()
        page.toggle(previous, item = previous.files.first())
        assertTrue(page.snapshot.chosen.isEmpty())
        page.refreshPlan(true)
        assertTrue("b" in page.snapshot.chosen)
        val differentSource = requireNotNull(page.snapshot.plan).providers.last()
        page.chooseProvider(differentSource)
        assertEquals("paint", page.snapshot.provider?.id)
        page.changeSource()
        assertFalse(page.snapshot.overwrite)
        assertFalse(api.last(PLAN).has("overwrite"))
        assertNull(page.snapshot.provider)
        page.chooseProvider(differentSource)
        assertNull(page.snapshot.provider)
        page.chooseProvider(requireNotNull(page.snapshot.plan).providers.first())
        assertFalse("b" in page.snapshot.chosen)
        assertTrue(api.writes().isEmpty())
    }

    @Test fun summaryOnlySourcesAndMissingFingerprintsStayPreviewOnly() = runBlocking<Unit> {
        for (raw in listOf(
            """{"sources":[{"providerId":"a","planFingerprint":"p","items":[{"id":"x","status":"planned"}]}]}""",
            """{"providers":[],"sources":[{"id":"b","items":[{"id":"x","status":"planned"}]}]}""",
            """{"providers":[{"providerId":"a","items":[{"id":"x","status":"planned"}]}]}""",
            """{"providers":[{"providerId":"a","found":false,"planFingerprint":"p","items":[{"id":"x","status":"planned"}]}]}""",
            """{"providers":[{"planFingerprint":"p","items":[{"id":"x","status":"planned"}]}]}""",
            """{"providers":[{"providerId":"a","planFingerprint":"p","items":[{"status":"planned"}]}]}""",
        )) {
            val api = migrationFixture()
            api.reply(PLAN, raw)
            val page = api.page()
            page.chooseFiles()
            assertEquals(1, page.snapshot.provider?.files?.size)
            page.reviewFiles()
            assertNull(page.snapshot.review)
            assertEquals(listOf(PLAN), api.names())
        }
    }

    @Test fun olderSourceAndSessionSummariesDoNotInventFileCountsOrDates() = runBlocking<Unit> {
        val api = migrationFixture(PREVIEW, BACKFILL)
        api.reply(PLAN, """{"sources":[{"id":"paint","conversationCount":1}]}""")
        api.reply(PREVIEW, """{"candidates":1}""")
        val page = api.page()
        page.chooseFiles()
        val source = requireNotNull(page.snapshot.provider)
        assertEquals("1 conversation", source.summary)
        assertNull(source.found)
        assertFalse(source.available)
        page.reviewFiles()
        assertNull(page.snapshot.review)
        page.changeSource()
        page.chooseSessions()
        page.preview()
        assertEquals("1 candidate", page.snapshot.preview?.summary)
        assertNull(page.snapshot.preview?.days)
        api.reply(PREVIEW, """{"agents":[{"agentId":"ivy","sessions":3,"alreadyIndexed":1}]}""")
        page.preview()
        assertEquals(listOf("3 sessions", "1 already indexed"), page.snapshot.preview?.details)
        page.reviewSessions()
        assertNull(page.snapshot.review)
        assertEquals(listOf(PLAN, PREVIEW, PREVIEW), api.names())
    }

    @Test fun aLargeSelectionHasAnExplicitLimitAndCanReachLaterFiles() = runBlocking<Unit> {
        val api = migrationFixture()
        api.methods[PLAN] = {
            val plan = filePlan()
            val files = JSONArray()
            repeat(501) { i -> files.put(JSONObject().put("status", "planned").put("id", "file$i")) }
            plan.firstProvider().put("items", files)
            plan
        }
        val page = api.page()
        page.chooseFiles()
        val source = requireNotNull(page.snapshot.provider)
        assertEquals(500, page.snapshot.chosen.size)
        page.toggle(source, source.files.last())
        assertEquals(Problem.Selection, page.snapshot.problem)
        assertFalse("file500" in page.snapshot.chosen)
        page.clearFiles()
        page.toggle(source, source.files.last())
        page.reviewFiles()
        assertEquals(listOf("file500"), (page.snapshot.review as Review.Files).ids)
        assertTrue(api.writes().isEmpty())
    }

    @Test fun contradictoryProviderItemAndDestinationIdentitiesFailClosed() = runBlocking<Unit> {
        val corruptions = listOf<(JSONObject) -> Unit>(
            { it.put("agentId", "wren") },
            { it.put("effectiveAgentId", "wren") },
            { it.put("accountId", "unrelated") },
            { it.put("agentScope", "all") },
            { it.put("agentIds", JSONArray().put("ivy").put("wren")) },
            { it.firstFile().put("profile", "wren") },
            { it.put("overwrite", true) },
            { it.firstProvider().put("agentId", "wren") },
            { it.firstProvider().put("target", "/studio/wren/memory") },
            { it.firstFile().put("providerId", "paper") },
            { it.firstFile().put("workspace", "/studio/wren") },
            { it.firstFile().getJSONObject("details").put("agentId", "wren") },
            { it.firstFile().getJSONObject("details").put("workspace", "/studio/wren") },
            { it.firstFile().put("target", "/studio/ivy-copy/memory/a.md") },
            { it.firstFile().put("target", "memory/../unrelated.md") },
            { it.getJSONArray("providers").getJSONObject(1).put("providerId", "paint") },
            { it.firstProvider().getJSONArray("items").getJSONObject(1).put("id", "a") },
            { it.firstFile().put("sensitive", true) },
        )
        for (corrupt in corruptions) {
            val api = migrationFixture()
            api.methods[PLAN] = { filePlan().also(corrupt) }
            val page = api.page()
            page.destination()
            assertNull(page.snapshot.plan)
            assertNotNull(page.snapshot.problem)
            assertEquals(listOf(PLAN), api.names())
        }
    }

    @Test fun sameDestinationTwiceCannotBeReviewed() = runBlocking<Unit> {
        for (target in listOf("memory/brush.md", "./memory//brush.md", "memory\\brush.md")) {
            val api = migrationFixture()
            api.methods[PLAN] = {
                filePlan().also { it.firstProvider().getJSONArray("items").getJSONObject(7).put("target", target) }
            }
            val page = api.page()
            page.chooseFiles()
            page.reviewFiles()
            assertNull(page.snapshot.review)
            assertEquals(Problem.Target, page.snapshot.problem)
            assertTrue(api.writes().isEmpty())
        }
    }
}
