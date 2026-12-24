package com.hqbot.android.quick

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class QuickReviewTest {
    private val message = obj("id" to "a", "kind" to "send", "bot" to "ivy", "message" to "Outline {{topic}}.")
    private val page = obj("id" to "b", "kind" to "open-page", "page" to "tasks")
    private val job = obj("id" to "c", "kind" to "run-job", "job" to "herald|brief", "jobName" to "Morning brief")
    private fun routine(vararg steps: Any) = action("routine", "morning", "steps" to steps.toList().array())
    private fun problem(item: QuickTile, scope: QuickScope = studioScope, feed: QuickFeed = emptyFeed) =
        issue(item, scope, emptyList(), feed)

    @Test fun exactOwnerAndCurrentGatewayAreRequired() {
        val send = action("send", "note", "message" to "Review this.", "gatewayId" to "studio")
        assertNull(problem(send))
        for (wrong in listOf("other", "Studio", "studio ", "")) {
            assertNotNull(problem(send, studioScope.copy(account = wrong)))
        }
        assertNotNull(problem(send.change("bot" to "Ivy")))
        assertNotNull(problem(send.change("bot" to "")))
        assertNotNull(problem(send, studioScope.copy(profiles = listOf("ivy", "ivy"))))
        assertNotNull(problem(send, studioScope.copy(profiles = emptyList())))
        assertNotNull(problem(send, feed = QuickFeed("other")))
        assertNotNull(problem(routine(job.patch("bot" to "wren"))))
        assertNotNull(problem(routine(job.patch("job" to "herald|"))))
        assertNotNull(problem(routine(job.patch("job" to "missing|brief"))))
        assertNull(problem(routine(job)))
    }

    @Test fun missingAmbiguousAndRenamedTargetsStopBeforeAnyHandoff() = runBlocking {
        val selected = QuickCardSummary("job-card", "herald|brief", "herald", "Morning brief")
        val item = routine(message, job, page)
        for (items in listOf(
            emptyList(), listOf(selected.copy(available = false)), listOf(selected, selected),
            listOf(selected.copy(name = "Other job")), listOf(selected.copy(profile = "ivy"))
        )) {
            val feed = QuickFeed("studio", items, completeKinds = setOf("job-card"))
            val plan = preflight(item, studioScope, emptyList(), feed)
            assertTrue(plan.error.orEmpty().contains("Step 2"))
            assertTrue(plan.rows.isEmpty())
        }
        val feed = QuickFeed("studio", listOf(selected))
        val ok = preflight(item, studioScope, emptyList(), feed)
        assertNull(ok.error)
        assertEquals(3, ok.rows.size)
        assertEquals(Handoff.Draft("ivy", "Outline maps."), ok.rows[0].filled(mapOf("topic" to "maps")))
        assertEquals(Handoff.Destination("jobs"), ok.rows[1].handoff)
        assertEquals(Handoff.Destination("tasks"), ok.rows[2].handoff)
    }

    @Test fun malformedRoutineStepsAreNeverSkippedOrInterpretedAsPages() {
        val unknown = obj("kind" to "future", "id" to "other")
        val broken = listOf(
            routine(), routine(message, message), routine(page, message), routine(message, unknown),
            routine(message, "broken"), routine(message, JSONObject.NULL),
            routine(message.patch("bot" to false)), routine(message.patch("gatewayId" to "other")),
            routine(message.patch("steps" to JSONArray())), routine(message.patch("id" to "")),
            routine(*Array(17) { message.patch("id" to "step-$it") })
        )
        for (item in broken) {
            assertNotNull(problem(item))
            val state = boardOf(item).state()
            assertEquals(item.data.getJSONArray("steps").length(),
                state.getJSONArray("tiles").getJSONObject(0).getJSONArray("steps").length())
        }
        val future = message.patch("nextVersion" to obj("marker" to "retained"))
        val reread = readBoard(boardOf(routine(future, page)).state(), studioScope)
        assertEquals("retained", reread.tiles.single().steps.first().getJSONObject("nextVersion").getString("marker"))
    }

    @Test fun markedPrivateAndExecutableExtensionsStayInert() = runBlocking {
        val ordinary = action("send", "normal", "message" to "Outline the guide")
        for (marker in listOf("private", "sensitive", "privateFields", "script", "javascript", "shell")) {
            val restricted = ordinary.change(marker to true)
            assertFalse(restricted.supported)
            assertNull(quickFavoritesDocument(boardOf(restricted).state()))
            assertEquals("Unavailable action", restricted.title)
            val result = preflight(restricted, studioScope, emptyList(), emptyFeed)
            assertTrue(result.rows.isEmpty())
            assertNotNull(result.error)
            assertNotNull(problem(routine(message.patch(marker to true), page)))
        }
        val marked = obj("id" to "p", "text" to "Example", "private" to true)
        val board = readBoard(obj(LIBRARY to JSONArray().put(marked)), studioScope)
        assertFalse(board.libraryReadable)
        assertTrue(board.prompts.isEmpty())
    }

    @Test fun preflightCanBeCancelledBeforeEvenTheFirstHandoff() = runBlocking {
        val reached = CompletableDeferred<Unit>()
        var result: ReviewPlan? = null
        val work = launch {
            result = preflight(routine(message, job, page), studioScope, emptyList(), emptyFeed,
                onProgress = { step, _ ->
                    if (step == 2) {
                        reached.complete(Unit)
                        awaitCancellation()
                    }
                })
        }
        withTimeout(3000) { reached.await() }
        work.cancelAndJoin()
        assertTrue(work.isCancelled)
        assertNull(result)
    }

    @Test fun changingTheReviewDiscardsTheWholePlan() = runBlocking {
        var current = true
        val source = routine(message, page)
        val result = preflight(source, studioScope, emptyList(), emptyFeed, stillCurrent = { current },
            onProgress = { index, _ -> if (index == 2) current = false })
        assertNotNull(result.error)
        assertTrue(result.rows.isEmpty())
        val board = boardOf(source)
        assertTrue(sameReview(source, board, studioScope, HOME, "", emptyFeed))
        assertFalse(sameReview(source, board.remove(source.id), studioScope, HOME, "", emptyFeed))
        assertFalse(sameReview(source, board.put(source.change("name" to "Changed")), studioScope, HOME, "", emptyFeed))
        val other = FavoritePage(obj("id" to "other", "name" to "Studio"))
        assertFalse(sameReview(source, board.putPage(other), studioScope, HOME, "", emptyFeed))
    }

    @Test fun progressIsLocalBoundToTheExactRoutineAndNeverAnApproval() {
        val tile = routine(message, job, page)
        val first = boardOf(tile).markReviewed(tile, 1)
        val again = readBoard(first.state(), studioScope)
        assertEquals(1, again.reviewPosition(again.tiles.single()))
        assertEquals(0, again.reviewPosition(routine(message.patch("message" to "Other words"), job, page)))
        assertEquals(0, again.markReviewed(tile, 0).reviewPosition(tile))
        assertFalse(quickFavoritesDocument(first.state())!!.has("routineReviews"))
        assertFalse(first.root.getJSONObject("routineReviews").toString().contains("Outline"))
    }

    @Test fun aRenameOrRepairToAnUnfinishedStepDoesNotReplayTheAcceptedPrefix() {
        val original = routine(message, job, page)
        val first = boardOf(original).recordStep(original, 0, RoutineResult.Accepted)!!
        val repair = routine(message, job.patch("job" to "herald|next"), page).change("name" to "New name")
        val fixed = first.put(repair)
        assertEquals(1, fixed.reviewPosition(repair))
        assertEquals(RoutineResult.Accepted, fixed.reviewResult(repair, 0))
        assertNull(fixed.recordStep(original, 0, RoutineResult.Accepted))
        assertNull(fixed.recordStep(original, 1, RoutineResult.Requested))
        val second = fixed.recordStep(repair, 1, RoutineResult.Requested)!!
        assertEquals(2, second.reviewPosition(repair))
        assertEquals(RoutineResult.Requested, second.reviewResult(repair, 1))
        assertFalse(quickFavoritesDocument(second.state())!!.has("routineReviews"))
        assertEquals(0, second.reviewPosition(repair.change("gatewayId" to "another")))
    }

    @Test fun allLegacyDeliveryModesYieldOnlyDrafts() = runBlocking {
        for (kind in listOf("send", "prompt", "new-chat")) {
            for (flag in listOf(null, false, true)) {
                val item = action(kind, "d", "bot" to "wren", "message" to "Plan {{topic}}.", "flag" to flag, "draftOnly" to false)
                val row = preflight(item, studioScope, emptyList(), emptyFeed).rows.single()
                assertEquals(Handoff.Draft("wren", "Plan {{topic}}."), row.handoff)
                assertNull(row.filled(emptyMap()))
                assertEquals(Handoff.Draft("wren", "Plan chapters."), row.filled(mapOf("topic" to "chapters")))
            }
        }
        for (kind in listOf("memo", "talk", "open-chat", "bot-card")) {
            val row = preflight(action(kind), studioScope, emptyList(), emptyFeed).rows.single()
            assertEquals(Handoff.Draft("ivy", ""), row.handoff)
        }
        for (kind in asks) {
            val item = action(kind)
            assertNotNull(preflight(item, studioScope, emptyList(), emptyFeed, " \n").error)
            val row = preflight(item, studioScope, emptyList(), emptyFeed, "  Any notes? ").rows.single()
            assertEquals(Handoff.Draft("ivy", "Any notes?"), row.handoff)
        }
    }

    @Test fun linksStayInertAndCannotContainSignInOrQueryData() = runBlocking {
        assertEquals("https://example.com/guide", safeAddress("example.com/guide"))
        for (value in listOf("", "file:///guide", "javascript:bad", "intent://example.com",
            "https://name@example.com", "https://example.com/?q=blue", "https://example.com/#one", "https://no space")) {
            assertNull(safeAddress(value))
        }
        val plan = preflight(action("link", "address", "url" to "example.com/guide"), studioScope, emptyList(), emptyFeed)
        assertEquals(Handoff.Address("https://example.com/guide"), plan.rows.single().handoff)
    }

    @Test fun routeIdsCannotCarryParametersOrInvokeUnsupportedPages() = runBlocking {
        assertFalse("quick-actions" in quickRouteIds)
        assertFalse("favorites" in quickRouteIds)
        for (id in quickRouteIds) {
            val shortcut = pageShortcut(id, studioScope, HOME)
            val plan = preflight(shortcut, studioScope, emptyList(), emptyFeed)
            assertEquals(Handoff.Destination(id), plan.rows.single().handoff)
        }
        for (bad in listOf("tiles", "favorites", "quick-actions", "tasks?new=1", "../jobs", "https://example.com")) {
            assertNotNull(problem(action("page", "x", "page" to bad)))
        }
        assertNotNull(problem(routine(message, page), studioScope.copy(routes = setOf("sessions"))))
        assertEquals("pinned", (preflight(action("dashboard-tile", "x", "pin" to "reading"),
            studioScope, emptyList(), emptyFeed).rows.single().handoff as Handoff.Destination).id)
    }

    @Test fun slashCommandsAreSingleLineReviewTextOnly() = runBlocking {
        val tile = action("slash-command", "usage", "command" to "/usage week")
        val plan = preflight(tile, studioScope, emptyList(), emptyFeed)
        assertEquals(Handoff.Draft("ivy", "/usage week"), plan.rows.single().handoff)
        assertNotNull(problem(tile.change("command" to "usage")))
        assertNotNull(problem(tile.change("command" to "/usage\n/help")))
        assertNotNull(problem(tile.change("command" to "/status\r/help")))
        assertNotNull(problem(tile.change("command" to "/usage {{period}}")))
    }

    @Test fun variableSubstitutionIsLiteralBoundedAndNonRecursive() {
        val template = "Review {{ topic }} and {{topic}}. Ask {{person}}."
        assertEquals(listOf("topic", "person"), promptFields(template))
        assertEquals("Review maps and maps. Ask Ivy.", fillPrompt(template, mapOf("topic" to " maps ", "person" to "Ivy")))
        assertEquals("$&{{later}}", fillPrompt("{{topic}}", mapOf("topic" to "$&{{later}}")))
        assertNull(fillPrompt(template, mapOf("topic" to "maps", "person" to "   ")))
        assertNull(fillPrompt(template, emptyMap()))
        for (field in listOf("{{}}", "{{ }}", "{{topic", "{{name}}}", "{{{{topic}}}}", "{{api key}}",
            "{{password}}", "{{private note}}", "{{person.name}}", "{{name()}}")) {
            assertNull(promptFields(field))
        }
        assertNull(promptFields("a".repeat(TEXT_LIMIT + 1)))
        assertNull(promptFields((0..16).joinToString { "{{field $it}}" }))
        val repeated = "{{topic}}".repeat(16)
        val values = mapOf("topic" to "a".repeat(1000))
        assertEquals(TEXT_LIMIT, fillPrompt(repeated, values)?.length)
        assertNull(fillPrompt("$repeated!", values))
        assertNull(fillPrompt("$repeated{{topic}}", values))
        val board = boardOf()
        assertSame(board, board.savePrompt(null, "Example", "Use {{access key}}"))
    }

    @Test fun promptLibraryUsesAppleDatesAndRefusesStaleOrAmbiguousLinkedText() {
        val board = boardOf().savePrompt(null, "Outline", "  List {{topic}}.  ", 978307201500L)
        val first = board.prompts.single()
        assertEquals(1.5, first.data.getDouble("updated"), 0.0001)
        val same = board.savePrompt(null, "", first.text)
        assertEquals(first.id, same.prompts.single().id)
        assertEquals(first.title, same.prompts.single().title)
        val tile = action("prompt", "linked", "promptId" to first.id.lowercase(), "message" to "Old copy")
        assertEquals("List {{topic}}.", tile.template(board.prompts))
        assertNull(tile.template(listOf(first, first)))
        val present = board.put(tile)
        val fixed = present.savePrompt(first, "Revised", "Different message")
        assertFalse(sameReview(tile, fixed, studioScope, HOME, first.text, emptyFeed))
        assertSame(fixed, fixed.savePrompt(first, "Prior version", "Stale"))
        val removed = present.removePrompt(first)
        assertNull(tile.template(removed.prompts))
        assertTrue(issue(tile, studioScope, removed.prompts, emptyFeed)!!.contains("missing"))
        assertEquals("Old copy", tile.change("promptId" to null).template(emptyList()))
        val invalid = board.copy(root = obj(LIBRARY to listOf(first.data, first.data).array()))
        assertFalse(invalid.libraryReadable)
        assertSame(invalid, invalid.savePrompt(null, "Other", "Text"))
    }
}
