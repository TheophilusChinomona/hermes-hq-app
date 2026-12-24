package com.hqbot.android.offers

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OfferProposalTest {
    private fun listChat(offer: JSONObject = listOffer()) =
        ChatFixture(FakeApi(snapshot(offers = arr(offer))))

    private fun planChat(offer: JSONObject = goalOffer()) =
        ChatFixture(FakeApi(snapshot(offers = arr(offer))))

    private fun FakeApi.acceptList(withList: Boolean = true): JSONObject {
        val proposal = data.first("offers")
        val made = task("new-tour", "Confirm tour times", 1)
        if (withList) {
            data.getJSONArray("sections").put(obj("id" to "tours", "name" to "Studio tours", "bot" to PROFILE))
            made.put("section", "tours")
        }
        data.getJSONArray("tasks").put(made)
        proposal.put("state", "accepted").put("listed", withList).put("added", arr("new-tour"))
        return answer()
    }

    private fun FakeApi.acceptPlan(): JSONObject {
        val proposal = data.first("offers")
        val goal = data.first("goals")
        goal.put("rev", 9).put("milestones", arr(obj("id" to "class", "title" to "Trial class")))
        val made = task("invite", "Draft an invitation", 1).put("who", "bot").put("bot", PROFILE).put("goal", "studio")
        data.getJSONArray("tasks").put(made)
        proposal.put("state", "accepted").put("added", arr("invite")).put("in_goal", true)
            .put("made_milestones", arr("class"))
        return answer()
    }

    @Test fun changeRequestAppendsToLatestDraftOnceAndSendsNothing() = runBlocking<Unit> {
        val chat = planChat()
        chat.load(goalRow())
        val card = chat.only
        assertTrue(card.canRequestChange)
        assertTrue(card.changePrompt().contains("Open the studio"))
        var draft = "There is an existing draft.\nI just added this sentence."
        val text = "Could we start with a trial on Friday?"
        var insertions = 0
        assertFalse(chat.session.insertChange(card, "   ") { throw AssertionError() })
        assertTrue(chat.session.insertChange(card, text) { request ->
            insertions++
            assertEquals(studioScope, request.scope)
            assertEquals(card.source.key, request.key)
            assertEquals(text, request.appendTo(""))
            assertEquals("Latest\n\n$text", request.appendTo("Latest\n"))
            draft = request.appendTo(draft)
            assertEquals(draft, request.appendTo(draft))
            true
        })
        assertFalse(chat.session.insertChange(card, text) { throw AssertionError() })
        chat.session.refresh()
        assertFalse(chat.only.canRequestChange)
        assertEquals(1, insertions)
        assertEquals("There is an existing draft.\nI just added this sentence.\n\n$text", draft)
        assertEquals(0, chat.api.writes.size)
    }

    @Test fun failedDraftHandoffMayBeRetriedOnlyInTheOriginalChat() = runBlocking<Unit> {
        val chat = listChat()
        chat.load(listRow())
        assertFalse(chat.session.insertChange(chat.only, "Add a day.") { false })
        assertTrue(chat.only.canRequestChange)
        chat.connection = chat.connection?.copy(scope = studioScope.copy(sessionId = "other"))
        assertFalse(chat.session.insertChange(chat.only, "Add a day.") { throw AssertionError() })
        assertTrue(chat.api.writes.isEmpty())
    }

    @Test fun revisedPlanReplacesWaitingIdAndAddsOnlyItsReviewedGoalAndTasks() = runBlocking<Unit> {
        val chat = planChat()
        chat.load(goalRow())
        val first = chat.only
        val old = requireNotNull(chat.session.review(first, OfferAction.ACCEPT))
        val replacement = goalOffer(id = "revised-plan")
        chat.api.data.put("offers", arr(replacement))
        chat.api.bump()
        chat.session.confirm(old)
        assertTrue(chat.api.writes.isEmpty())
        assertEquals(OfferStatus.MISSING, chat.only.status)
        chat.load(goalRow(), goalRow(id = "revised-plan"))
        val current = chat.state.cards.getValue("proposal:revised-plan")
        assertEquals("Open the studio", current.title)
        assertEquals("studio", current.destination.goalId)
        assertEquals(OfferStatus.PROPOSED, current.status)
        chat.api.write = { chat.api.acceptPlan() }
        val token = chat.decide(OfferAction.ACCEPT, current)
        chat.session.confirm(old)
        chat.session.confirm(token)
        chat.session.refresh()
        chat.api.writes.single().exact("POST", "$BASE/offers/revised-plan", "action" to "accept",
            "list" to true, "plan" to true, "in_goal" to true)
        val settled = chat.state.cards.getValue(current.source.key)
        assertEquals(OfferStatus.ACCEPTED, settled.status)
        assertEquals(listOf(OfferAction.UNDO_ACCEPTANCE), settled.actions)
        assertEquals("studio", settled.item?.added?.single()?.goal)
        assertEquals("Trial class", settled.item?.goal?.milestones?.get("class")?.title)
        assertEquals(listOf(studioScope), chat.invalidations)
    }

    @Test fun acceptingOnceAndUndoingCannotReopenTheOriginalListDecision() = runBlocking<Unit> {
        val chat = listChat()
        chat.load(listRow())
        val original = chat.api.data.duplicate()
        chat.api.write = { chat.api.acceptList() }
        val token = chat.decide(OfferAction.ACCEPT)
        assertEquals(OfferStatus.ACCEPTED, chat.only.status)
        assertEquals("tours", chat.only.destination.sectionId)
        chat.api.writes.single().exact("POST", "$BASE/offers/tour", "action" to "accept", "list" to true)
        assertEquals(2, chat.api.data.getJSONArray("tasks").length())
        chat.api.write = {
            chat.api.data.put("tasks", arr(closing())).put("sections", arr())
            chat.api.data.first("offers").put("state", "undone").put("added", arr())
            chat.api.answer()
        }
        val undo = chat.decide(OfferAction.UNDO_ACCEPTANCE)
        assertEquals(OfferStatus.UNDONE, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
        chat.api.writes.last().exact("POST", "$BASE/offers/tour", "action" to "undo", "list" to true)
        chat.session.confirm(token)
        chat.session.confirm(undo)
        chat.api.data = original.put("rev", 35)
        chat.session.refresh()
        assertTrue(chat.only.actions.isEmpty())
        assertEquals(2, chat.api.writes.size)
    }

    @Test fun addWithoutListAndDeclineHaveMinimalVerifiedBodies() = runBlocking<Unit> {
        val chat = listChat()
        chat.load(listRow())
        chat.api.write = { chat.api.acceptList(withList = false) }
        chat.decide(OfferAction.WITHOUT_LIST)
        chat.api.writes.single().exact("POST", "$BASE/offers/tour", "action" to "accept", "list" to false)
        assertEquals(OfferStatus.ACCEPTED, chat.only.status)
        assertNull(chat.only.item?.added?.single()?.section)
        val declined = listChat()
        declined.load(listRow())
        declined.api.write = {
            declined.api.data.first("offers").put("state", "declined")
            declined.api.answer()
        }
        declined.decide(OfferAction.DECLINE)
        declined.api.writes.single().exact("POST", "$BASE/offers/tour", "action" to "decline", "list" to true)
        assertEquals(OfferStatus.DECLINED, declined.only.status)
        assertTrue(declined.only.actions.isEmpty())
    }

    @Test fun replayCanFillInAMissingGoalHintButCannotEraseAConflictingOne() = runBlocking<Unit> {
        val chat = planChat()
        val live = obj("type" to "tool.complete", "session_id" to CHAT,
            "payload" to obj("tool_id" to "live-plan", "name" to "goals_offer",
                "result" to obj("offer" to "waiting", "id" to "first-plan", "kind" to "plan")))
        chat.load(live, goalRow())
        assertEquals(OfferStatus.PROPOSED, chat.only.status)
        chat.load(goalRow(), live)
        assertEquals(OfferStatus.PROPOSED, chat.only.status)
        chat.load(goalRow().apply { getJSONObject("args").put("goal", "another-goal") }, live)
        assertEquals(OfferStatus.CHANGED, chat.only.status)
        assertTrue(chat.only.actions.isEmpty())
        assertTrue(chat.api.writes.isEmpty())
    }

    @Test fun oneChangedFieldOrAmbiguousTargetInvalidatesThePreflight() = runBlocking<Unit> {
        val mutations: List<(JSONObject) -> Unit> = listOf(
            { it.first("offers").put("goal", "other") },
            { it.first("offers").put("kind", "tasks") },
            { it.first("offers").put("bot", "research") },
            { it.first("offers").put("session_id", "other") },
            { it.first("offers").remove("session_id") },
            { it.first("offers").put("held", true) },
            { it.first("offers").put("why", "A different reason") },
            { it.first("offers").put("setup", obj("name" to "Rename the studio")) },
            { it.first("offers").put("built_on", arr("A different premise")) },
            { it.first("offers").first("milestones").put("due", "2031-07-10") },
            { it.first("offers").first("tasks").put("notes", "New commitment") },
            { it.first("offers").first("tasks").put("bot", "research") },
            { it.first("goals").put("rev", 10) },
            { it.first("goals").put("status", "paused") },
            { it.first("goals").put("lead", "research") },
            { it.getJSONArray("goals").put(goal()) },
            { it.getJSONArray("offers").put(goalOffer()) },
            { it.getJSONArray("offers").put(goalOffer(id = "competing-plan")) },
            { it.put("goal_bots", false) },
            { it.getJSONObject("settings").put("goals", false) },
            { it.put("read_only", true) },
        )
        for ((index, change) in mutations.withIndex()) {
            val chat = planChat()
            chat.load(goalRow())
            val review = requireNotNull(chat.session.review(chat.only, OfferAction.ACCEPT))
            change(chat.api.data)
            chat.api.bump()
            chat.session.confirm(review)
            assertTrue("Unexpected write for mutation $index", chat.api.writes.isEmpty())
            assertNull(chat.state.review)
            assertNotNull("Missing change notice for mutation $index", chat.only.notice)
            assertFalse(chat.state.busy)
        }
    }

    @Test fun historyPreviewCannotAuthorizeDifferentContentOrAListWithTheSameName() = runBlocking<Unit> {
        val variants = listOf(
            listOffer().apply { first("tasks").put("title", "A different task") },
            listOffer().put("why", "A different reason"),
            listOffer().apply { first("tasks").put("due", "2031-07-11") },
            listOffer().put("section", "other").put("new", false),
            listOffer().put("session_id", "other"),
            listOffer().put("move", arr(obj("id" to "desk", "title" to "Measure the welcome desk"))),
        )
        for (wire in variants) {
            val chat = listChat(wire)
            chat.load(listRow())
            assertTrue(chat.only.actions.isEmpty())
        }
        val chat = listChat()
        chat.api.data.getJSONArray("sections").put(obj("name" to "STUDIO TOURS", "id" to "other"))
        chat.load(listRow())
        assertEquals(OfferStatus.CHANGED, chat.only.status)
    }

    @Test fun wrongGoalOrMissingMilestoneCannotBeReportedAsSuccessfulAcceptance() = runBlocking<Unit> {
        for (wrongGoal in listOf(true, false)) {
            val chat = planChat()
            chat.load(goalRow())
            chat.api.write = {
                val reply = chat.api.acceptPlan()
                if (wrongGoal) chat.api.data.getJSONArray("tasks").getJSONObject(1).put("goal", "different")
                else chat.api.data.first("goals").put("milestones", arr())
                reply
            }
            val review = chat.decide(OfferAction.ACCEPT)
            assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
            assertTrue(chat.only.actions.isEmpty())
            chat.session.confirm(review)
            chat.session.refresh()
            assertEquals(1, chat.api.writes.size)
            assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
        }
    }

    @Test fun acceptedElsewhereAndEditedItemsCannotBeReacceptedOrUndoneSilently() = runBlocking<Unit> {
        val chat = listChat()
        chat.load(listRow())
        val token = requireNotNull(chat.session.review(chat.only, OfferAction.ACCEPT))
        chat.api.acceptList()
        chat.session.confirm(token)
        assertTrue(chat.api.writes.isEmpty())
        assertEquals(OfferStatus.ACCEPTED, chat.only.status)
        val undo = requireNotNull(chat.session.review(chat.only, OfferAction.UNDO_ACCEPTANCE))
        chat.api.data.getJSONArray("tasks").getJSONObject(1).put("rev", 2).put("edited", true)
        chat.api.bump()
        chat.session.confirm(undo)
        assertTrue(chat.only.actions.isEmpty())
        assertTrue(chat.api.writes.isEmpty())
    }

    @Test fun justTasksAndGoalOnlyRespectDistinctNativeOptions() = runBlocking<Unit> {
        val tasks = planChat(goalOffer("tasks"))
        tasks.load(goalRow("tasks"))
        assertTrue(OfferAction.GOAL_ONLY !in tasks.only.actions)
        tasks.api.write = {
            tasks.api.data.getJSONArray("tasks").put(task("invite", "Draft an invitation", 1)
                .put("who", "bot").put("bot", PROFILE))
            tasks.api.data.first("offers").put("state", "accepted").put("added", arr("invite")).put("in_goal", false)
            tasks.api.answer()
        }
        tasks.decide(OfferAction.JUST_TASKS)
        tasks.api.writes.single().exact("POST", "$BASE/offers/first-plan", "action" to "accept",
            "list" to true, "plan" to true, "in_goal" to false)
        assertEquals(OfferStatus.ACCEPTED, tasks.only.status)
        val newGoal = planChat(goalOffer("goal"))
        newGoal.api.data.put("goals", arr())
        newGoal.load(goalRow("goal"))
        assertTrue(OfferAction.JUST_TASKS !in newGoal.only.actions)
        newGoal.api.write = {
            newGoal.api.data.getJSONArray("goals").put(goal())
            newGoal.api.data.first("offers").put("state", "accepted").put("plan", false)
                .put("in_goal", true).put("made_goal", "studio").put("added", arr())
            newGoal.api.answer()
        }
        newGoal.decide(OfferAction.GOAL_ONLY)
        newGoal.api.writes.single().exact("POST", "$BASE/offers/first-plan", "action" to "accept",
            "list" to true, "plan" to false, "in_goal" to true)
        assertEquals(OfferStatus.ACCEPTED, newGoal.only.status)
        assertEquals("studio", newGoal.only.destination.goalId)
    }

    @Test fun movingExistingTasksTakesAnIndependentDecision() = runBlocking<Unit> {
        for (action in listOf(OfferAction.MOVE, OfferAction.LEAVE)) {
            val offer = listOffer().put("move", arr(obj("id" to "desk", "title" to "Measure the welcome desk")))
            val chat = listChat(offer)
            chat.load(listRow(offer.duplicate()))
            assertTrue(OfferAction.MOVE !in chat.only.actions)
            chat.api.write = {
                offer.put("move_state", "new")
                chat.api.acceptList()
            }
            chat.decide(OfferAction.ACCEPT)
            assertEquals(1, chat.api.writes.size)
            assertTrue(OfferAction.MOVE in chat.only.actions)
            chat.api.write = {
                if (action == OfferAction.MOVE) {
                    chat.api.data.first("tasks").put("section", "tours").put("rev", 4)
                    offer.put("move_state", "moved")
                } else offer.put("move_state", "left")
                chat.api.answer()
            }
            chat.decide(action)
            chat.api.writes.last().exact("POST", "$BASE/offers/tour", "action" to action.name.lowercase(), "list" to true)
            assertEquals(OfferStatus.ACCEPTED, chat.only.status)
            assertTrue(OfferAction.MOVE !in chat.only.actions)
        }
    }

    @Test fun aTaskAddedAfterReviewOrALostMilestoneReferenceStopsTheWrite() = runBlocking<Unit> {
        val chat = planChat()
        chat.load(goalRow())
        val token = requireNotNull(chat.session.review(chat.only, OfferAction.ACCEPT))
        chat.api.data.getJSONArray("tasks").put(task("other", " DRAFT   an invitation ").put("goal", "studio"))
        chat.api.bump()
        chat.session.confirm(token)
        assertTrue(chat.api.writes.isEmpty())
        assertEquals(OfferStatus.CHANGED, chat.only.status)
        val missing = planChat(goalOffer().apply { first("tasks").put("milestone", "no-longer-here") })
        missing.load(goalRow())
        assertTrue(missing.only.actions.isEmpty())
    }

    @Test fun contradictoryWaitingReceiptsDoNotAuthorizeNewDecisions() = runBlocking<Unit> {
        for (field in listOf("listed", "plan", "in_goal", "move_state", "answered_at", "kept")) {
            val value: Any = when (field) {
                "answered_at" -> "2031-03-05T09:00:00Z"
                "move_state" -> "moved"
                "kept" -> arr("previous-task")
                else -> true
            }
            val chat = listChat(listOffer().put(field, value))
            chat.load(listRow())
            assertTrue(field, chat.only.actions.isEmpty())
        }
    }

    @Test fun undoAcknowledgementCannotHideALeftoverListOrSetup() = runBlocking<Unit> {
        val list = listChat()
        list.load(listRow())
        list.api.write = { list.api.acceptList() }
        list.decide(OfferAction.ACCEPT)
        list.api.write = {
            list.api.data.put("tasks", arr(closing()))
            list.api.data.first("offers").put("state", "undone").put("added", arr())
            list.api.answer()
        }
        list.decide(OfferAction.UNDO_ACCEPTANCE)
        assertEquals(OfferStatus.UNCONFIRMED, list.only.status)
        list.api.data.put("sections", arr())
        list.api.bump()
        list.session.refresh()
        assertEquals(OfferStatus.UNDONE, list.only.status)
        assertEquals(2, list.api.writes.size)

        val setup = goalOffer().put("tasks", arr()).put("milestones", arr()).put("setup", obj("why" to "Teach small classes."))
        val plan = planChat(setup)
        plan.load(goalRow())
        plan.api.write = {
            setup.put("state", "accepted").put("in_goal", true)
            plan.api.data.first("goals").put("rev", 9).put("why", "Teach small classes.")
            plan.api.answer()
        }
        plan.decide(OfferAction.ACCEPT)
        assertEquals(OfferStatus.ACCEPTED, plan.only.status)
        plan.api.write = {
            setup.put("state", "undone")
            plan.api.answer()
        }
        plan.decide(OfferAction.UNDO_ACCEPTANCE)
        assertEquals(OfferStatus.UNCONFIRMED, plan.only.status)
        assertTrue(plan.only.actions.isEmpty())
    }

    @Test fun aRenameWithNoReasonKeepsThePreviousGoalNameAsItsReason() = runBlocking<Unit> {
        for (copied in listOf(false, true)) {
            val proposal = goalOffer().put("tasks", arr()).put("milestones", arr())
                .put("setup", obj("name" to "Open a teaching studio"))
            val chat = planChat(proposal)
            chat.load(goalRow())
            chat.api.write = {
                val goal = chat.api.data.first("goals")
                goal.put("title", "Open a teaching studio").put("rev", 9)
                if (copied) goal.put("why", "Open the studio")
                proposal.put("state", "accepted").put("in_goal", true)
                chat.api.answer()
            }
            chat.decide(OfferAction.ACCEPT)
            assertEquals(if (copied) OfferStatus.ACCEPTED else OfferStatus.UNCONFIRMED, chat.only.status)
            assertEquals(1, chat.api.writes.size)
        }
    }

    @Test fun mismatchedOwnershipNotesOrGoalFieldsInvalidateReceipts() = runBlocking<Unit> {
        val variants: List<(JSONObject) -> Unit> = listOf(
            { it.first("sections").put("bot", "other") },
            { it.getJSONArray("tasks").getJSONObject(1).put("notes", "This was not reviewed") },
            { it.getJSONArray("tasks").getJSONObject(1).put("source",
                obj("kind" to "chat", "profile" to PROFILE, "session_id" to "other")) },
        )
        for (change in variants) {
            val chat = listChat()
            chat.load(listRow())
            chat.api.write = { chat.api.acceptList().also { change(chat.api.data) } }
            chat.decide(OfferAction.ACCEPT)
            assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
            assertTrue(chat.only.actions.isEmpty())
        }
        val create = planChat(goalOffer("goal").put("due", "2031-03-20"))
        create.api.data.put("goals", arr())
        create.load(goalRow("goal"))
        create.api.write = {
            create.api.data.getJSONArray("goals").put(goal().put("due", "2031-04-20"))
            create.api.data.first("offers").put("state", "accepted").put("plan", false)
                .put("in_goal", true).put("made_goal", "studio").put("added", arr())
            create.api.answer()
        }
        create.decide(OfferAction.GOAL_ONLY)
        assertEquals(OfferStatus.UNCONFIRMED, create.only.status)
    }

    @Test fun aMissingUnreadableOrUnrelatedAnswerCannotBeTreatedAsSuccess() = runBlocking<Unit> {
        for (result in listOf(obj(), obj("ok" to true), obj("offer" to listOffer("other")))) {
            val chat = listChat()
            chat.load(listRow())
            chat.api.write = { result }
            val token = chat.decide(OfferAction.ACCEPT)
            assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
            chat.session.refresh()
            chat.session.confirm(token)
            assertEquals(OfferStatus.UNCONFIRMED, chat.only.status)
            assertTrue(chat.only.actions.isEmpty())
            assertEquals(1, chat.api.writes.size)
        }
    }
}
