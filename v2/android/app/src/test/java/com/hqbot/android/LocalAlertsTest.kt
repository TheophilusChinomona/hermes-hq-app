package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class LocalAlertsTest {
    private class Records : LocalStore {
        val entries = mutableMapOf<String, String>()
        override fun read(key: String) = entries[key]?.let(::JSONObject)
        override fun write(key: String, data: JSONObject) { entries[key] = data.toString() }
        override fun remove(key: String) { entries.remove(key) }
        override fun removeHistory(account: String, legacy: Collection<String>) = Unit
        override fun removeAccount(account: String) = Unit
    }

    private val disk = Records()
    private val owner = "fiction"
    private val now = 1_745_000_000_000L
    private val ref = ThreadRef("otto", "one", "Oak gallery", "Private draft")
    private val chat = ChatSnapshot(ref, "runtime", generation = 3, revision = 2, replayEpoch = "first")
    private val signal = AlertSignal(AlertKind.REPLY, "signal")
    private fun approval(name: String = "p1", command: String = "Open sample") =
        Question.parse(obj("prompt_id" to name, "command" to command, "deadline_at" to (now + 5000),
            "execution_generation" to 3, "choices" to JSONArray(listOf("once", "deny"))), "runtime", "approval")!!

    @Test fun groupRepliesAreSingleUseAccountScopedRoomDestinations() {
        val key = "gw:otto/prints"
        val room = ThreadRef("otto", roomNoticeId(key), "Night gallery", "Project expenses")
        val signal = AlertSignal(AlertKind.REPLY, "reply-7", room = key)
        val target = checkNotNull(disk.claimAlert(owner, room, signal, now))
        assertNull(disk.claimAlert(owner, room, signal, now))
        assertEquals(target, AlertTarget.list(disk.read("$owner/alerts"), owner, now).single())
        assertTrue(AlertTarget.list(disk.read("$owner/alerts"), "another", now).isEmpty())
        assertFalse(target.matches(room))
        assertFalse(target.json().toString().contains("Night gallery"))
        assertFalse(target.json().toString().contains("Project expenses"))
        assertEquals("HQ Bot" to AlertKind.REPLY.generic, AlertKind.REPLY.copy(room, false))
    }

    @Test fun wrongRoomOrProfileCannotTurnAnAlertIntoAChatOrDecision() {
        val key = "gw:otto/prints"
        val real = AlertTarget(owner, "otto", roomNoticeId(key), now, "one", room = key)
        assertTrue(real.valid(now))
        assertFalse(real.copy(room = "gw:otto/cameras").valid(now))
        assertFalse(real.copy(profile = "ivy").valid(now))
        assertFalse(real.copy(sid = "ordinary").valid(now))
        assertFalse(real.copy(kind = AlertKind.APPROVAL, requestId = "ok", proof = "one").valid(now))
        val invalid = "gw:otto/bad\nname"
        assertFalse(real.copy(sid = roomNoticeId(invalid), room = invalid).valid(now))
    }

    @Test fun mutedBotsStillGetRequestsAndFailures() {
        val muted = obj().changeMute("otto", -1)
        for (kind in AlertKind.entries) {
            assertEquals(kind.name, kind != AlertKind.REPLY && kind != AlertKind.BACKGROUND, kind.enabled(muted, "otto"))
            assertTrue(kind.enabled(muted, "ivy"))
            assertFalse(kind.enabled(obj(kind.preference to false), "ivy"))
        }
    }
    @Test fun needsMeAndMuteHonorProjectChoices() {
        val p = com.hqbot.android.projects.ProjectSummary("p", "Studio", "otto", notifications = "needsMe")
        assertFalse(AlertKind.REPLY.enabled(obj(), "otto", p))
        assertTrue(AlertKind.FAILURE.enabled(obj(), "otto", p))
        val muted = p.copy(notifications = "mute")
        assertFalse(AlertKind.FAILURE.enabled(obj(), "otto", muted))
        assertTrue(AlertKind.APPROVAL.enabled(obj(), "otto", muted))
        assertTrue(AlertKind.INPUT.enabled(obj(), "otto", muted))
    }
    @Test fun previewIsOptInAndRequestAndFailureContentsAreAlwaysOmitted() {
        for (kind in AlertKind.entries) {
            val (title, body) = kind.copy(ref, false)
            assertEquals("HQ Bot", title)
            assertFalse(body.contains("Private"))
            assertEquals(kind == AlertKind.REPLY, kind.copy(ref, true).second.contains("Private"))
        }
        val (title, line) = AlertKind.REPLY.copy(ref.copy(title = "Studio\n\u202eTest", preview = "Password: fictional"), true)
        assertEquals("Studio Test", title)
        assertFalse(line.contains("fictional"))
    }
    @Test fun replayRemainsSuppressedAfterReadAndAcrossDeviceSessions() {
        val first = disk.claimAlert(owner, ref, signal, now)!!
        assertNull(disk.claimAlert(owner, ref, signal, now + 1))
        assertEquals(first, disk.takeAlert(listOf(owner), first.token, now + 2))
        assertNull(disk.claimAlert(owner, ref, signal, now + 3))
        assertNotNull(disk.claimAlert(owner, ref.copy(sid = "two"), signal, now + 4))
        assertNotNull(disk.claimAlert("other", ref, signal, now + 5))
    }
    @Test fun aQuestionDoesNotOverwriteAnEarlierApprovalOrMessage() {
        val reply = disk.claimAlert(owner, ref, signal, now)!!
        val pending = disk.claimAlert(owner, ref, AlertSignal.request(approval()), now)!!
        val second = disk.claimAlert(owner, ref, AlertSignal.request(approval("p2")), now)!!
        assertEquals(3, setOf(reply.systemId, pending.systemId, second.systemId).size)
        assertEquals(listOf(pending), disk.dismissAlerts(owner, now) { it.requestId == "p1" })
        assertNull(disk.takeAlert(listOf(owner), pending.token, now))
        assertEquals(second, disk.takeAlert(listOf(owner), second.token, now))
        assertEquals(reply, disk.takeAlert(listOf(owner), reply.token, now))
    }
    @Test fun approvalMustStillMatchItsExactContextGenerationAndRuntime() {
        val request = approval()
        val item = disk.claimAlert(owner, ref, AlertSignal.request(request), now)!!
        val snapshot = chat.copy(questions = listOf(request))
        assertEquals(request, item.question(snapshot, now))
        assertNull(item.question(chat, now))
        assertNull(item.question(snapshot.copy(runtime = "other"), now))
        assertNull(item.question(snapshot.copy(generation = 4), now))
        assertNull(item.question(snapshot.copy(thread = ref.copy(profile = "ivy")), now))
        assertNull(item.question(snapshot.copy(questions = listOf(approval(command = "Different action"))), now))
        assertNull(item.question(snapshot.copy(questions = listOf(request.copy(readOnly = true))), now))
        assertNull(disk.takeAlert(listOf(owner), item.token, now + 5000))
    }
    @Test fun changedApprovalRetiresTheOldTapAndTheLedgerContainsNoBody() {
        val old = disk.claimAlert(owner, ref, AlertSignal.request(approval()), now)!!
        val new = disk.claimAlert(owner, ref, AlertSignal.request(approval(command = "Choose a colour")), now)!!
        assertEquals(old.systemId, new.systemId)
        assertNull(disk.takeAlert(listOf(owner), old.token, now))
        val raw = disk.entries.values.joinToString()
        for (body in listOf("Open sample", "Choose a colour", "Oak gallery", "Private draft")) assertFalse(raw.contains(body))
    }
    @Test fun duplicateCompletionUsesRunIdentityAndEpochNotTransportSequence() {
        val e = GatewayEvent("message.complete", "runtime", obj("run_id" to "fixed"), 4)
        val first = AlertSignal.turn(e, chat)
        assertEquals(first, AlertSignal.turn(e.copy(sequence = 6), chat))
        assertNotEquals(first, AlertSignal.turn(e, chat.copy(replayEpoch = "second")))
        assertNotEquals(first, AlertSignal.turn(e, chat.copy(generation = 4)))
    }
    @Test fun onlyCreditNoticesCanOmitAChatId() {
        val empty = ref.copy(sid = "")
        assertNull(disk.claimAlert(owner, empty, signal, now))
        val billing = disk.claimAlert(owner, empty, AlertSignal(AlertKind.CREDIT, "balance"), now)
        assertNotNull(billing)
        assertEquals(billing, disk.takeAlert(listOf(owner), billing!!.token, now))
    }
    @Test fun boundedNotificationListCancelsEvictionsAndKeepsSeparateBotIds() {
        val removed = mutableListOf<AlertTarget>()
        val first = disk.claimAlert(owner, ref, signal, now)!!
        repeat(80) { index -> disk.claimAlert(owner, ref.copy(profile = "profile$index"), signal, now, removed::add) }
        assertEquals(listOf(first), removed)
        val all = disk.dismissAlerts(owner, now) { true }
        assertEquals(80, all.size)
        assertTrue(all.none { it.profile == ref.profile })
    }
    @Test fun alertSwitchesAreDirectSearchTargetsAndHermesKindsStayOffOpenClaw() {
        val pages = Directory.shown(Engine.HERMES, obj())
        val claw = Directory.shown(Engine.OPENCLAW, obj())
        for (kind in AlertKind.entries) {
            val match = searchControls(kind.label, pages, Engine.HERMES).single()
            assertEquals("notifications", match.page)
            assertEquals(kind.preference, match.key)
            assertEquals(kind != AlertKind.CREDIT && kind != AlertKind.BACKGROUND && kind != AlertKind.TASK,
                searchControls(kind.label, claw, Engine.OPENCLAW).any { it.key == match.key })
        }
    }
}
