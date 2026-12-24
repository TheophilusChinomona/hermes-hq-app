package com.hqbot.android.groups

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class HostedGroupTest {
    @Test fun directoryLoadsBothSourcesWithoutDispatchingWork() = runBlocking<Unit> {
        val f = GroupFixture()
        val index = f.repo.index()
        assertEquals(4, index.rooms.count { it.hosted })
        assertEquals("Studio notes", index.rooms.single { !it.hosted }.name)
        assertTrue(index.features.hosts(listOf("ivy", "research")))
        assertFalse(index.features.hosts(listOf("ivy", "ink")))
        assertTrue(index.mirrorWritable)
        assertEquals(f.sample.profiles.toSet(), f.named("groups.list").map { it.str("profile") }.toSet())
        val view = f.open("launch")
        assertEquals(listOf("", "ivy", "research"), view.entries.map { it.member })
        assertEquals("Ivy · @ivy", view.entries[1].speaker(view.room))
        assertEquals("Plan the studio opening", view.context.purpose)
        assertEquals("Replied", view.activity.last().text)
        val archive = f.open("archive")
        assertFalse(archive.writable)
        assertEquals("Scheduled", archive.entries.single().speaker(archive.room))
        f.expectNoWrites()
    }

    @Test fun creationIsIdempotentAndHostedSettingsNeverWriteTheMirror() = runBlocking<Unit> {
        val f = GroupFixture()
        val index = f.repo.index()
        val picked = listOf("ivy", "research")
        var prepared = 0
        val made = f.repo.create(index, "Sketches", picked, "new-room") { prepared++ }
        val restored = f.repo.create(index, "Sketches", picked, "new-room") { prepared++ }
        assertEquals(made.key, restored.key)
        assertEquals(1, prepared)
        assertEquals(1, f.named("groups.create").size)
        val view = f.hosted.load(made)
        f.hosted.rename(view, "Working sketches")
        val renamed = f.hosted.load(made)
        assertEquals("Working sketches", renamed.room.name)
        val roster = rosterFor(listOf("ivy", "jasper"), index.bots, renamed.room.members)
        f.hosted.updateMembers(renamed, roster)
        val args = f.named("groups.members.update").single()
        assertEquals(renamed.room.revision, args.count("expected_revision"))
        assertEquals("ivy", args.rows("members").first().str("member_id"))
        val updated = f.hosted.load(renamed.room)
        assertEquals(listOf("ivy", "jasper"), updated.room.members.map { it.profile })
        val change = GroupContext("  Work on   notes ", "Share drafts here", "lead", "jasper")
        f.hosted.context(updated, change)
        val withContext = f.hosted.load(updated.room)
        assertEquals(change.normalized(), withContext.context)
        refused { f.hosted.disband(withContext, "wrong") }
        f.hosted.disband(withContext, withContext.room.name)
        assertTrue(f.repo.index().rooms.none { it.key == made.key })
        assertTrue(f.writes.all { it.method.startsWith("groups.") && it.args.str("profile") == "default" })
    }

    @Test fun lostSendReceiptCanBeCheckedWithoutReplaying() = runBlocking<Unit> {
        val f = GroupFixture()
        val before = f.open("launch")
        val journal = f.journal()
        val draft = Draft("@ivy Please compare", before.entries.last().id, "doors")
        journal.update { it.copy(draft = draft) }
        val post = prepareDelivery(before, draft, "cid-01")
        f.after = { method, _, reply -> if (method == "groups.send") refuse(UNCONFIRMED) else reply }
        refused(UNCONFIRMED) { f.hosted.send(before, post) { journal.markPending(post) } }
        assertEquals(post, journal.value.outbox)
        val fresh = f.hosted.load(before.room, refresh = true)
        assertTrue(post.found(fresh.entries))
        assertTrue(fresh.working)
        assertEquals("ivy", fresh.live.single().first)
        f.hosted.send(fresh, post) { throw AssertionError("Receipt was already present") }
        assertEquals(1, f.named("groups.send").size)
        val args = f.named("groups.send").single()
        assertEquals("cid-01", args.str("event_id"))
        assertEquals("doors", args.obj("payload").str("thread_id"))
        assertEquals("default", args.str("profile"))
        assertFalse(args.has("reply"))
        journal.accepted(post)
        assertNull(journal.value.outbox)
        assertFalse(journal.value.draft.present)
    }

    @Test fun hostedReplyIsAttributedOnlyToTheMentionedBot() = runBlocking<Unit> {
        var now = 1_790_000_000_000L
        val f = GroupFixture(sample = GroupDemo { now })
        val view = f.open("launch")
        val post = prepareDelivery(view, Draft("@ivy Please compare"))
        f.hosted.send(view, post) {}
        now += 5000L
        val after = f.hosted.load(view.room)
        assertFalse(after.working)
        assertEquals(listOf("", "ivy"), after.entries.filter { it.thread == post.thread }.map { it.member })
        assertEquals(1, f.writes.size)
        assertTrue(f.named("session.create").isEmpty())
    }

    @Test fun stopChecksTheExactLiveTurnAndDoesNotContinueIt() = runBlocking<Unit> {
        val f = GroupFixture()
        val opened = f.open("launch")
        val post = prepareDelivery(opened, Draft("Compare both"))
        f.hosted.send(opened, post) {}
        val busy = f.hosted.load(opened.room)
        assertTrue(busy.working)
        refused(CHANGED) { f.hosted.stop(busy.copy(live = listOf("ivy" to "Stopping"))) }
        assertTrue(f.named("groups.stop").isEmpty())
        f.hosted.stop(busy)
        val stopped = f.hosted.load(busy.room)
        assertFalse(stopped.working)
        assertTrue(stopped.live.isEmpty())
        assertEquals(1, f.named("groups.stop").size)
        assertTrue(f.named("groups.continue").isEmpty())
    }

    @Test fun explicitContinueIsBoundToTheCurrentPausedDiscussion() = runBlocking<Unit> {
        val f = GroupFixture()
        val paused = f.open("gallery")
        assertEquals("walk", paused.paused)
        refused { f.hosted.resume(paused.copy(paused = "different")) }
        f.expectNoWrites()
        f.hosted.resume(paused)
        val next = f.hosted.load(paused.room)
        assertEquals("", next.paused)
        assertEquals("walk", f.named("groups.continue").single().str("discussion_event_id"))
        refused { f.hosted.resume(paused) }
        assertEquals(1, f.writes.size)
    }

    @Test fun approvalRequiresTheFullReviewedPayloadAndExactGeneration() = runBlocking<Unit> {
        val f = GroupFixture()
        val opened = f.open("book")
        val request = opened.requests.single()
        assertFalse(request.permits("always"))
        assertFalse(request.permits("session"))
        assertFalse(request.copy(expires = 1L).permits("once"))
        assertTrue(request.permits("once"))
        assertFalse(opened.maySend)
        refused { f.hosted.decide(opened, request, "always") }
        f.after = { method, _, answer ->
            if (method == "groups.state") answer.obj("driver_status").rows("pending_actions").single()
                .obj("approval").put("command", "A different chapter")
            answer
        }
        refused { f.hosted.decide(opened, request, "once") }
        f.after = { method, _, answer ->
            if (method == "groups.state") answer.obj("driver_status").rows("pending_actions").single()
                .put("execution_generation", 4)
            answer
        }
        refused { f.hosted.decide(opened, request, "deny") }
        f.expectNoWrites()
        f.after = { _, _, answer -> answer }
        f.hosted.decide(opened, request, "deny")
        val sent = f.named("groups.approve").single()
        assertEquals("sample-one", sent.str("request_id"))
        assertEquals(3L, sent.count("execution_generation"))
        assertEquals("jasper", sent.str("member_id"))
        assertEquals("deny", sent.str("choice"))
        assertFalse(f.hosted.load(opened.room).pending)
        refused { f.hosted.decide(opened, request, "once") }
        assertEquals(1, f.writes.size)
    }

    @Test fun approvalSettingsAreProfileScopedAndOptIn() = runBlocking<Unit> {
        val closed = GroupFixture()
        val a = closed.open("launch")
        refused { closed.hosted.approvalMode(a, a.room.members.first()) }
        closed.expectNoWrites()
        val f = GroupFixture(GroupsPolicy(profileApprovalModes = true))
        val view = f.open("launch")
        val bot = view.room.member("research")!!
        assertEquals("manual", f.hosted.approvalMode(view, bot))
        refused { f.hosted.approvalMode(view, bot, "off", "smart") }
        assertEquals("smart", f.hosted.approvalMode(view, bot, "manual", "smart"))
        assertEquals("research", f.named("config.set").single().str("profile"))
        assertEquals("approvals.mode", f.named("config.set").single().str("key"))
    }

    @Test fun membershipNeedsANewerReceiptAndTheCommittedRoster() = runBlocking<Unit> {
        for (fault in listOf("old receipt", "missing revision", "lost update", "new authority", "stale read")) {
            val f = GroupFixture()
            val before = f.open("launch")
            val seats = rosterFor(listOf("ivy", "jasper"), f.gateway.registry().bots, before.room.members)
            var submitted = false
            f.after = { method, _, result ->
                val response = result.cloneJson()
                if (method == "groups.members.update") {
                    submitted = true
                    if (fault == "old receipt") response.obj("room").put("revision", before.room.revision)
                    if (fault == "missing revision") response.obj("room").remove("revision")
                } else if (submitted && method == "groups.state") {
                    val room = response.obj("room")
                    when (fault) {
                        "lost update" -> room.getJSONArray("members").getJSONObject(1).put("profile", "research")
                        "new authority" -> room.put("authority_epoch", 800)
                        "stale read" -> room.put("revision", before.room.revision)
                    }
                }
                response
            }
            refused(UNCONFIRMED) { f.hosted.updateMembers(before, seats) }
            assertEquals(fault, 1, f.named("groups.members.update").size)
        }
    }

    @Test fun refusalAfterReviewNeverFallsBackToAnotherProtocol() = runBlocking<Unit> {
        val f = GroupFixture()
        val view = f.open("launch")
        val post = prepareDelivery(view, Draft("Review"))
        f.after = { method, _, answer ->
            if (method == "groups.capabilities") answer.put("methods", array(answer.strings("methods") - "groups.send"))
            answer
        }
        refused(UNAVAILABLE) { f.hosted.send(view, post) { throw AssertionError("No method") } }
        f.after = { method, _, answer ->
            if (method == "groups.state") answer.obj("room").put("revision", 99)
            answer
        }
        refused(CHANGED) { f.hosted.send(view, post) { throw AssertionError("Stale revision") } }
        f.after = { method, _, answer ->
            if (method == "groups.state") answer.obj("room").put("read_only", true)
            answer
        }
        refused(READ_ONLY) { f.hosted.rename(view, "Plan") }
        f.expectNoWrites()
    }

    @Test fun readOnlyOrChangingAccountsCannotWriteEvenWithPreparedObjects() = runBlocking<Unit> {
        val f = GroupFixture(GroupsPolicy(readOnly = true))
        val index = f.repo.index()
        assertTrue(index.rooms.all { it.readOnly })
        assertFalse(index.mirrorWritable)
        refused(READ_ONLY) { f.gateway.changing { fail() } }
        refused(READ_ONLY) { f.gateway.call("groups.stop", profile = "default") }
        f.expectNoWrites()
        val live = GroupFixture()
        val before = live.open("launch")
        live.after = { method, _, answer ->
            if (method == "groups.state") live.connected = false
            answer
        }
        refused(SCOPE_CHANGED) { live.hosted.rename(before, "Different account") }
        live.expectNoWrites()
    }

    @Test fun logsRejectRewindsCrossRoomRowsUnknownAuthoritiesAndDuplicateEvents() = runBlocking<Unit> {
        val f = GroupFixture()
        val room = f.room("launch")
        val row = json("room_id" to room.id, "seq" to 1, "event_id" to "one",
            "kind" to "message.member", "payload" to json("content" to "Notes"))
        fun page(event: JSONObject) = json("events" to listOf(event), "cursor" to 1, "latest_seq" to 1)
        assertEquals(1L, readLogPage(page(row), room, 0).cursor)
        refused { readLogPage(page(row), room, 1) }
        refused { readLogPage(page(row.cloneJson().put("room_id", "wrong")), room, 0) }
        refused { readLogPage(page(row).put("authority", json("epoch" to 17)), room, 0) }
        refused { readLogPage(json("events" to emptyList<JSONObject>(), "cursor" to 0, "has_more" to true), room, 0) }
        refused { timeline(GroupView(room, GroupFeatures()), listOf(row, row.cloneJson().put("seq", 2)), false) }
    }

    @Test fun sameBotStartingADifferentTurnCannotBeStoppedFromTheOldView() = runBlocking<Unit> {
        val f = GroupFixture()
        var thread = "original"
        f.after = { method, _, result ->
            if (method == "groups.state") result.obj("driver_status").put("working", true)
                .put("member_activity", array(listOf(json("member_id" to "ivy", "status" to "running",
                    "thread_id" to thread, "execution_generation" to 3))))
            result
        }
        val original = f.open("launch")
        thread = "another-thread"
        refused(CHANGED) { f.hosted.stop(original) }
        f.expectNoWrites()
    }

    @Test fun changingTheLeadOrReadOnlyHistoryIsGuarded() = runBlocking<Unit> {
        val f = GroupFixture()
        val first = f.open("launch")
        f.hosted.context(first, first.context.copy(routing = "lead", lead = "ivy"))
        val updated = f.hosted.load(first.room)
        val roster = rosterFor(listOf("default", "research"), f.gateway.registry().bots, updated.room.members)
        refused { f.hosted.updateMembers(updated, roster) }
        assertTrue(f.named("groups.members.update").isEmpty())
        f.after = { method, _, result ->
            if (method == "groups.log") result.put("read_only", true)
            result
        }
        val locked = f.hosted.load(updated.room, refresh = true)
        assertFalse(locked.writable)
        refused { f.hosted.rename(locked, "Refused") }
        assertTrue(f.named("groups.rename").isEmpty())
    }

    @Test fun retryAndDiscardApplyOnlyToTheReviewedTaskAttempt() = runBlocking<Unit> {
        for (kind in listOf("retry", "discard")) {
            val f = GroupFixture()
            var generation = 5
            f.after = { method, _, response ->
                if (method == "groups.state") response.obj("driver_status").put("pending_actions",
                    array(listOf(json("kind" to kind, "member_id" to "jasper", "task_id" to "review-chapter",
                        "execution_generation" to generation))))
                response
            }
            val opened = f.open("book")
            val item = opened.requests.single()
            generation++
            refused { f.hosted.decide(opened, item, kind) }
            f.expectNoWrites()
            generation--
            f.hosted.decide(opened, item, kind)
            val args = f.named("groups.$kind").single()
            assertEquals("review-chapter", args.str("task_id"))
            assertEquals(5L, args.count("execution_generation"))
            assertFalse(args.has("choice"))
        }
    }

    @Test fun unknownTargetsAndGapInHistoryStayReadableWithoutWrites() = runBlocking<Unit> {
        val f = GroupFixture()
        f.after = { method, _, response ->
            if (method == "groups.state") response.obj("room").rows("members").first()
                .put("target", json("kind" to "future"))
            if (method == "groups.log") response.put("events", array(response.rows("events").drop(1)))
            response
        }
        val view = f.open("launch")
        assertFalse(view.historyComplete)
        assertFalse(view.writable)
        assertFalse(view.maySend)
        assertTrue(view.entries.isNotEmpty())
        refused { prepareDelivery(view, Draft("Check")) }
        f.expectNoWrites()
    }

    @Test fun boundedWindowsPageBackWithoutMixingRooms() = runBlocking<Unit> {
        val f = GroupFixture()
        f.after = { method, _, answer ->
            if (method == "groups.capabilities") answer.put("max_log_limit", 2)
            answer
        }
        val recent = f.open("launch")
        assertTrue(recent.earlier)
        assertEquals("research", recent.entries.single().member)
        val all = f.hosted.load(recent.room, earlier = true)
        assertFalse(all.earlier)
        assertEquals(3, all.entries.size)
        assertEquals(listOf(2L, 0L, 2L), f.named("groups.log").map { it.count("since_seq") })
        assertEquals("Scheduled", f.open("archive").entries.single().speaker(f.room("archive")))
        f.expectNoWrites()
    }
}
