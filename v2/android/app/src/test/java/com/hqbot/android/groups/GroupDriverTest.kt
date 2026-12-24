package com.hqbot.android.groups

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class GroupDriverTest {
    @Test fun appSendUsesHiddenSessionsForTheReviewedRecipientsOnly() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val opened = driver.load(f.room("studio"))
        val draft = Draft("@ink Compare the proofs")
        journal.update { it.copy(draft = draft) }
        val post = prepareDelivery(opened, draft, "first-send")
        f.expectNoWrites()
        driver.send(opened, post)
        val next = driver.load(opened.room)
        val creation = f.named("session.create").single()
        assertEquals("ink", creation.str("profile"))
        assertTrue(creation.flag("hidden"))
        assertTrue(creation.flag("room_plumbing"))
        assertTrue(creation.flag("follow_profile_config"))
        assertTrue(creation.str("idempotency_key").isNotEmpty())
        assertEquals("Group: studio · ${post.thread}", creation.str("title"))
        val request = f.named("prompt.submit").single()
        assertEquals("ink", request.str("profile"))
        assertTrue(request.str("session_id").startsWith("run-"))
        assertTrue(request.str("text").contains("You (user): @ink Compare the proofs"))
        assertEquals(listOf("", "ink"), next.entries.filter { it.thread == post.thread }.map { it.member })
        assertFalse(journal.value.draft.present)
        assertNull(journal.value.outbox)
        assertNull(journal.value.waiting)
        assertNull(journal.value.plan)
        assertTrue(f.named("groups.send").isEmpty())
    }

    @Test fun reviewedPassIsBoundedAndFurtherRoundsNeedAnotherAction() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val view = driver.load(f.room("studio"))
        val post = prepareDelivery(view, Draft("Compare both"))
        driver.send(view, post)
        assertEquals(listOf("ivy", "ink"), f.named("prompt.submit").map { it.str("profile") })
        val after = driver.load(view.room)
        val plan = journal.value.plan!!
        assertEquals(1, plan.round)
        assertEquals(listOf("ivy"), plan.queue)
        assertFalse(after.maySend)
        val reopened = GroupDriver(f.repo, f.journal())
        val checkpoint = f.writes.size
        val refreshed = reopened.load(after.room)
        reopened.load(refreshed.room)
        assertEquals(checkpoint, f.writes.size)
        reopened.continuePlan(refreshed, plan)
        assertEquals(3, f.named("prompt.submit").size)
        assertNull(f.journal().value.plan)
        assertTrue(reopened.load(after.room).entries.none { it.text == "(pass)" })
    }

    @Test fun holdAndResumeFollowReviewedTextAndPersistBetweenOpens() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val opened = driver.load(f.room("studio"))
        val pause = prepareDelivery(opened, Draft("@ivy pause"))
        driver.send(opened, pause)
        val paused = driver.load(opened.room)
        assertEquals(setOf("ivy"), paused.holds)
        assertTrue(f.named("session.create").isEmpty())
        assertTrue(f.named("prompt.submit").isEmpty())
        val reopened = GroupDriver(f.repo, f.journal())
        val fresh = reopened.load(paused.room)
        val resume = prepareDelivery(fresh, Draft("@ivy resume", pause.id, pause.thread))
        reopened.send(fresh, resume)
        assertTrue(reopened.load(fresh.room).holds.isEmpty())
        assertEquals("ivy", f.named("prompt.submit").single().str("profile"))
    }

    @Test fun receiptLossAndReconnectNeverResubmitOrPublishWithoutCheck() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val view = driver.load(f.room("studio"))
        val post = prepareDelivery(view, Draft("@ivy Read the notes"))
        f.after = { method, _, result ->
            if (method == "prompt.submit") f.connected = false
            result
        }
        refused(SCOPE_CHANGED) { driver.send(view, post) }
        assertNotNull(journal.value.waiting)
        assertEquals(1, f.named("prompt.submit").size)
        val next = GroupFixture(sample = f.sample)
        val restored = next.journal()
        val restarted = GroupDriver(next.repo, restored)
        val current = restarted.load(next.room("studio"))
        assertTrue(current.canCheck)
        assertFalse(current.maySend)
        assertTrue(current.entries.none { it.member == "ivy" && it.thread == post.thread })
        next.expectNoWrites()
        restarted.check(current)
        val complete = restarted.load(current.room)
        assertNull(restored.value.waiting)
        assertEquals(1, complete.entries.count { it.member == "ivy" && it.thread == post.thread })
        assertTrue(next.named("prompt.submit").isEmpty())
        assertTrue(next.named("session.create").isEmpty())
        assertEquals(1, next.named("profiles.configure").size)
    }

    @Test fun acceptedMirrorWithLostResponseNeedsAReviewBeforePrompts() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val view = driver.load(f.room("studio"))
        val post = prepareDelivery(view, Draft("@ink Review the sample"))
        f.after = { method, _, answer ->
            if (method == "profiles.configure") f.connected = false
            answer
        }
        refused { driver.send(view, post) }
        assertEquals(post, journal.value.outbox)
        val next = GroupFixture(sample = f.sample)
        val fresh = next.journal()
        val restart = GroupDriver(next.repo, fresh)
        val before = restart.load(next.room("studio"))
        assertTrue(post.found(before.entries))
        restart.recoverDelivery(before.room, post)
        assertNotNull(fresh.value.plan)
        assertNull(fresh.value.outbox)
        next.expectNoWrites()
        restart.continuePlan(restart.load(before.room), fresh.value.plan!!)
        assertEquals(1, next.named("prompt.submit").size)
        assertEquals(1, restart.load(before.room).entries.count { it.id == post.id })
    }

    @Test fun ambiguousPromptFailureNeverCreatesAnotherTurnOnRefresh() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val before = driver.load(f.room("studio"))
        f.before = { method, _ ->
            if (method == "prompt.submit") throw CancellationException("Closing the page")
            null
        }
        try {
            driver.send(before, prepareDelivery(before, Draft("@ink Check the sample")))
            fail("Expected cancellation")
        } catch (_: CancellationException) {
            assertNotNull(journal.value.waiting)
        }
        val again = driver.load(before.room)
        refused(TURN_CHANGED) { driver.check(again) }
        assertEquals(1, f.named("prompt.submit").size)
        assertTrue(again.canCheck)
    }

    @Test fun stopUsesARefreshedRuntimeAndNeverTheStoredSessionId() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val opened = driver.load(f.room("studio"))
        f.after = { method, _, answer ->
            if (method == "prompt.submit") refuse(UNCONFIRMED)
            answer
        }
        refused { driver.send(opened, prepareDelivery(opened, Draft("@ink Review"))) }
        val turn = journal.value.waiting!!
        var running = true
        f.after = { method, _, answer ->
            if (method == "session.resume") answer.put("session_id", "rotated").put("running", running)
            answer
        }
        f.before = { method, _ ->
            if (method == "session.interrupt") {
                running = false
                json("status" to "interrupted")
            } else null
        }
        driver.stop(driver.load(opened.room))
        val args = f.named("session.interrupt").single()
        assertEquals("rotated", args.str("session_id"))
        assertNotEquals(turn.stored, args.str("session_id"))
        assertEquals("ink", args.str("profile"))
        assertNull(journal.value.waiting)
        assertNull(journal.value.plan)
        assertEquals(setOf("ivy", "ink"), journal.value.holds)
        assertEquals(1, f.named("prompt.submit").size)
        assertEquals(2, journal.value.sessions.getValue(sessionKey(turn.thread, "ink")).baseline)
        f.after = { _, _, answer -> answer }
        val stopped = driver.load(opened.room)
        val prior = stopped.entries.single { it.thread == turn.thread }
        driver.send(stopped, prepareDelivery(stopped, Draft("@ink resume", prior.key, prior.threadKey)))
        assertEquals(2, f.named("prompt.submit").size)
        assertEquals(1, f.named("session.create").size)
        assertNull(journal.value.waiting)
    }

    @Test fun appRoomCannotFallbackToAnUnboundSessionOrAnUnavailableGateway() = runBlocking<Unit> {
        val f = GroupFixture(GroupsPolicy(sessions = GroupSessionProtocol.Unavailable))
        val driver = GroupDriver(f.repo, f.journal())
        val view = driver.load(f.room("studio"))
        assertFalse(view.maySend)
        refused { prepareDelivery(view, Draft("@ivy Review")) }
        f.expectNoWrites()
        val live = GroupFixture()
        val record = live.repo.fresh(live.room("studio"))
        val member = record.room.member("ivy")!!
        live.before = { method, _ -> if (method == "session.resume") json(
            "session_id" to "runtime", "stored_session_id" to "stored", "running" to false,
            "title" to "Group: studio · proof", "profile" to "ivy",
            "messages" to listOf(json("role" to "user", "content" to "Private notes"))) else null }
        refused(TURN_CHANGED) { MemberSessions(live.gateway).prepare(record.room, member, "proof", null) }
        live.expectNoWrites()
    }
}
