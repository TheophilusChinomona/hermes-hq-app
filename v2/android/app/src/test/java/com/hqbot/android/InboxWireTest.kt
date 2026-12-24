package com.hqbot.android

import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class InboxWireTest {
    @Test fun providerDataIsOnlyAnOpaqueHint() {
        val device = "af".repeat(16)
        val packet = mapOf("hqInbox" to device)
        assertEquals(device, inboxWakeDevice(packet, false))
        assertNull(inboxWakeDevice(packet, true))
        assertNull(inboxWakeDevice(packet + ("session" to "studio"), false))
        assertNull(inboxWakeDevice(mapOf("hqInbox" to ""), false))
        assertNull(inboxWakeDevice(mapOf("hqInbox" to device.uppercase()), false))
        assertNull(inboxWakeDevice(mapOf("text" to device), false))
    }

    private class Records : LocalStore {
        private val entries = mutableMapOf<String, String>()
        override fun read(key: String) = entries[key]?.let(::JSONObject)
        override fun write(key: String, data: JSONObject) { entries[key] = data.toString() }
        override fun remove(key: String) { entries.remove(key) }
        override fun removeHistory(account: String, legacy: Collection<String>) = Unit
        override fun removeAccount(account: String) = Unit
    }

    private val disk = Records()
    private val key = InboxKey.create(setOf("ivy"))
    private val now = 1_800_000_000_000L
    private val prefs = obj("notifications" to true)
    private val owner = "fiction"
    private val sent = mutableListOf<AlertTarget>()
    private val removed = mutableListOf<AlertTarget>()
    private val feed = InboxBatch(disk, { removed.add(it) }) { _, target -> sent.add(target) }
    private val thread = ThreadRef("ivy", "sample", "Conversation")
    init { disk.write(inboxKey(owner), key.record()) }

    private fun content(kind: String = "turnDone") = obj("device" to key.device, "profile" to thread.profile,
        "sid" to thread.sid, "kind" to kind, "request" to "question", "event" to "question", "settled" to false,
        "created" to now, "expires" to now + 600000)
    private fun encode(content: JSONObject): JSONObject {
        val secret = Base64.getDecoder().decode(key.record().getString("seal"))
        val nonce = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(secret, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD("dispatch-push seal v1".toByteArray())
        return obj("v" to 1, "kid" to key.kid,
            "box" to Base64.getEncoder().encodeToString(nonce + cipher.doFinal(content.toString().toByteArray())))
    }

    private fun response(vararg rows: JSONObject) = obj("registered" to true, "events" to JSONArray(rows.toList()))
    private fun packet(seq: Int, data: JSONObject = content()) = obj("seq" to seq, "seal" to encode(data))
    private fun event(seq: Int = 1, data: JSONObject = content()) =
        key.events(response(packet(seq, data)), now).single()

    @Test fun opensThePinnedPythonCompanionFixture() {
        val fixture = InboxKey("1".repeat(32), "1".repeat(64),
            Base64.getEncoder().encodeToString(ByteArray(32) { (it + 1).toByte() }), setOf("ivy"))
        val box = JSONObject(checkNotNull(javaClass.getResourceAsStream("/inbox-vector.json")).bufferedReader().use { it.readText() })
        val note = fixture.events(response(obj("seq" to 1, "seal" to box)), now).single()
        assertEquals(AlertKind.INPUT, note.signal.kind)
        assertEquals("question", note.signal.requestId)
        assertEquals(thread, note.thread)
    }

    @Test fun proofAndSealAreIndependentAndNeverPrinted() {
        assertEquals(key, InboxKey.restore(key.record()))
        assertNotEquals(key.kid, InboxKey.create(key.profiles).kid)
        assertNotEquals(key.device, InboxKey.create(key.profiles).device)
        assertFalse(key.identity().has("seal"))
        assertFalse(key.poll().has("profiles"))
        assertFalse(key.toString().contains(key.record().getString("seal")))
        assertFalse(key.toString().contains(key.identity().getString("proof")))
        assertNull(InboxKey.restore(key.record().put("proof", "x")))
        assertNull(InboxKey.restore(key.record().put("cursor", -1L)))
    }

    @Test fun followingIsAvailableOnlyWithAnExplicitCapabilityAndExpires() {
        val old = key.record().apply { remove("watch") }
        assertFalse(checkNotNull(InboxKey.restore(old)).watch)
        assertFalse(checkNotNull(InboxKey.restore(old.put("watch", "true"))).watch)
        val optedIn = key.copy(watch = true)
        assertEquals(optedIn, InboxKey.restore(optedIn.record()))
        assertFalse(optedIn.poll().has("watch"))
        val session = WatchSession("fiction", optedIn.device, now + WATCH_DURATION)
        assertEquals(WATCH_DURATION, session.remaining(now - 100))
        assertEquals(1L, session.remaining(now + WATCH_DURATION - 1))
        assertEquals(0L, session.remaining(now + WATCH_DURATION))
        assertEquals(0L, session.remaining(now + WATCH_DURATION + 1))
        assertNotEquals(session.token, WatchSession("fiction", optedIn.device, session.until).token)
    }

    @Test fun malformedRepliesCannotAdvancePastUnverifiedItems() {
        val wrongKey = InboxKey.create(key.profiles)
        val box = packet(2)
        box.child("seal").put("kid", wrongKey.kid)
        assertTrue(runCatching { wrongKey.events(response(box), now) }.isFailure)
        for (bad in listOf(
            response(packet(1), packet(1)), response(packet(3), packet(2)), response(packet(0)), response(box),
            response(packet(2, content().put("device", wrongKey.device))), response(packet(1, content("admin"))),
            response(packet(1, content().put("profile", "elsewhere"))), response(packet(1, content("input").put("request", ""))),
            response(packet(1, content().put("created", now + 599999))), response(packet(1, content().put("sid", "\n"))),
            response(packet(2, content().put("settled", "false"))), obj("registered" to false)
        )) assertTrue(runCatching { key.events(bad, now) }.isFailure)
        assertEquals(0L, InboxKey.restore(disk.read(inboxKey(owner)))?.cursor)
    }

    @Test fun oncePerEventEvenAfterAColdTap() {
        val first = feed.apply(owner, key, prefs, listOf(event()), now)
        assertEquals(1, sent.size)
        val saved = disk.takeAlert(listOf(owner), sent.single().token, now)
        assertEquals(thread.sid, saved?.sid)
        assertNull(disk.takeAlert(listOf(owner), sent.single().token, now))
        feed.apply(owner, first, prefs, listOf(event(2)), now)
        assertEquals(1, sent.size)
    }

    @Test fun aLatePollDoesNotReplaceAWebSocketAlert() {
        val target = disk.claimAlert(owner, thread, AlertSignal(AlertKind.REPLY, "socket"), now)!!
        feed.apply(owner, key, prefs, listOf(event()), now + 30_000)
        assertTrue(sent.isEmpty())
        assertEquals(target, disk.takeAlert(listOf(owner), target.token, now + 30_000))
    }

    @Test fun hiddenByMuteReadAndForegroundOrExpiry() {
        var last = feed.apply(owner, key, prefs.changeMute("ivy", -1), listOf(event()), now)
        last = feed.apply(owner, last, prefs, listOf(event(2)), now + 100, thread.key)
        last = feed.apply(owner, last, prefs, listOf(event(3)), now + 601000)
        disk.saveInboxRead(owner, thread, now + 500)
        last = feed.apply(owner, last, prefs, listOf(event(4)), now + 1000)
        assertEquals(4L, last.cursor)
        assertTrue(sent.isEmpty())
    }

    @Test fun projectChoicesAndPermissionsApplyToBackgroundMessages() {
        disk.write("$owner/inbox-projects", obj("quiet" to JSONArray(listOf(thread.key))))
        val last = feed.apply(owner, key, prefs, listOf(event()), now)
        assertTrue(sent.isEmpty())
        feed.apply(owner, last, prefs, listOf(event(2, content("input"))), now)
        assertEquals(AlertKind.INPUT, sent.single().kind)
        assertTrue(runCatching { feed.apply(owner, key, obj(), listOf(event()), now) }.isFailure)
    }

    @Test fun revokeAndCredentialReplacementWinOverInFlightPoll() {
        for (replacement in listOf(key.copy(enabled = false), InboxKey.create(key.profiles))) {
            disk.write(inboxKey(owner), replacement.record())
            assertTrue(runCatching { feed.apply(owner, key, prefs, listOf(event()), now) }.isFailure)
            assertEquals(replacement, InboxKey.restore(disk.read(inboxKey(owner))))
        }
        assertTrue(sent.isEmpty())
    }

    @Test fun settledQuestionClearsTheReviewTarget() {
        val first = feed.apply(owner, key, prefs, listOf(event(1, content("approval"))), now)
        assertEquals(REMOTE_REVIEW, sent.single().proof)
        feed.apply(owner, first, prefs, listOf(event(2, content("approval").put("settled", true))), now)
        assertEquals(sent, removed)
        assertNull(disk.takeAlert(listOf(owner), sent.single().token, now))
    }

    @Test fun reviewRequiresTheCurrentLiveQuestionInTheRightSessionAndGeneration() {
        feed.apply(owner, key, prefs, listOf(event(1, content("approval"))), now)
        val target = sent.single()
        val question = Question.parse(obj("prompt_id" to "question", "command" to "Sample",
            "execution_generation" to 3, "choices" to JSONArray(listOf("once", "deny"))), "runtime", "approval")!!
        val chat = ChatSnapshot(thread, "runtime", generation = 3, revision = 2, questions = listOf(question))
        assertEquals(question, target.question(chat, now))
        assertNull(target.question(chat.copy(generation = 4), now))
        assertNull(target.question(chat.copy(questions = emptyList()), now))
        assertNull(target.question(chat.copy(runtime = "other"), now))
        assertNull(target.question(chat.copy(thread = thread.copy(profile = "otto")), now))
        assertNull(target.question(chat, now + 600000))
    }
}
