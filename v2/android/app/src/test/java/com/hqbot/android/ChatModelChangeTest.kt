package com.hqbot.android

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChatModelChangeTest {
    private val target = ModelChoice("grove", "cove", "high")
    private val owner = ChatModelOwner("north", "ivy", "room", "rt", 2, 61)
    private val limits = PickOptions(true, listOf("low", "high"), true)
    private val chat = ChatSnapshot(ThreadRef("ivy", "room", "Sketches"), "rt", generation = 2,
        revision = 61, modelSession = true)
    private val token = "ab".repeat(32)
    private fun receipt() = obj("operation" to "model", "session_id" to "rt", "model" to "grove",
        "provider" to "cove", "revision" to 62)
    private fun review() = obj("operation" to "model", "session_id" to "rt", "target_model" to "grove",
        "target_provider" to "cove", "status" to "confirmation_required", "confirm" to token)
    private val read = obj("value" to "normal", "options" to JSONArray(listOf("normal", "fast")))
    private val before = SpeedReading(false, "normal")
    private class TestApi(val replies: MutableList<JSONObject> = mutableListOf()) : HqApi {
        val calls = mutableListOf<Pair<String, JSONObject>>()
        override val accountId = "north"
        override val profile = "ivy"
        override val profiles = listOf("ivy")
        override val demo = false
        override suspend fun rpc(method: String, params: JSONObject): JSONObject {
            calls += method to params
            return replies.removeAt(0)
        }
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String) = error("Unexpected REST")
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String) = error("Unexpected upload")
        override suspend fun download(path: String, profile: String) = error("Unexpected download")
    }

    @Test fun mobileSelectionHasSessionScopeAndReviewAppliesOnlyOnce() {
        val mobile = owner.copy(canonical = false)
        val initial = mobile.mobileModelChange(target, limits, null)
        assertEquals(3, initial.length())
        assertEquals("rt", initial.getString("session_id"))
        assertEquals("model", initial.getString("key"))
        assertEquals("grove --provider cove --session --reasoning high", initial.getString("value"))
        val response = obj("key" to "model", "scope" to "session", "value" to "grove", "confirm_required" to true)
        val approval = checkNotNull(mobile.readMobileChoice(response, target, false))
        assertThrows(GatewayError::class.java) { mobile.copy(stored = "other").mobileModelChange(target, limits, approval) }
        assertThrows(GatewayError::class.java) { mobile.mobileModelChange(target.copy(provider = "south"), limits, approval) }
        val accepted = mobile.mobileModelChange(target, limits, approval)
        assertEquals(true, accepted.get("confirm_expensive_model"))
        assertEquals(initial.get("value"), accepted.get("value"))
        assertThrows(GatewayError::class.java) { mobile.mobileModelChange(target, limits, approval) }
        assertThrows(GatewayError::class.java) { mobile.readMobileChoice(response, target, true) }
        assertNull(mobile.readMobileChoice(response.put("confirm_required", false), target, true))
        assertEquals("reset", mobile.mobileModelChange(null, PickOptions(), null).get("value"))
    }

    @Test fun refusesMobileFlagsAndUnverifiedAcknowledgements() {
        val mobile = owner.copy(canonical = false)
        for (bad in listOf("reset", "model --global", "--once", "a\nb", "a --provider cove", "")) {
            assertThrows(GatewayError::class.java) { mobile.mobileModelChange(target.copy(model = bad), limits, null) }
            if (bad != "reset")
                assertThrows(GatewayError::class.java) { mobile.mobileModelChange(target.copy(provider = bad), limits, null) }
        }
        val response = obj("key" to "model", "scope" to "session", "value" to "grove", "confirm_required" to false)
        for ((field, bad) in mapOf("key" to "provider", "scope" to "global", "session_id" to "other",
            "profile" to "south", "value" to "fern", "confirm_required" to "false", "ok" to false)) {
            assertThrows(GatewayError::class.java) { mobile.readMobileChoice(response.copyObject().put(field, bad), target, false) }
        }
        assertThrows(GatewayError::class.java) { owner.mobileModelChange(target, limits, null) }
    }

    @Test fun firstMessageIncludesChosenModelUsingTheConnectedProtocol() {
        val thread = ThreadRef("ivy", "", "New chat")
        val draft = Draft(text = "Sample request")
        for (canonical in listOf(true, false)) {
            val field = if (canonical) "reasoning" else "reasoning_effort"
            val request = newChatParams(thread, draft, null, canonical, target)
            assertEquals("grove", request.get("model"))
            assertEquals("cove", request.get("provider"))
            assertEquals("high", request.get(field))
            assertFalse(request.has(if (canonical) "reasoning_effort" else "reasoning"))
            assertEquals(target, ModelChoice.parse(request))
            val defaults = newChatParams(thread, draft, null, canonical)
            assertFalse(defaults.has("model") || defaults.has("provider") || defaults.has(field))
        }
    }

    @Test fun refusesStaleProtectedRunningOrDifferentChats() {
        val api = TestApi()
        assertTrue(owner.matches(api, chat))
        assertFalse(owner.copy(account = "south").matches(api, chat))
        assertFalse(owner.copy(profile = "default").matches(api, chat))
        for (other in listOf(chat.copy(revision = 62), chat.copy(generation = 3), chat.copy(runtime = "other"),
            chat.copy(thread = chat.thread.copy(protected = true)), chat.copy(thread = chat.thread.copy(archived = true)),
            chat.copy(thread = chat.thread.copy(sid = "another")), chat.copy(running = true), chat.copy(modelSession = false),
            chat.copy(queue = listOf(Queued("one", "hello", 2))), chat.copy(activeAdmission = "submission"))) {
            assertFalse(owner.matches(api, other))
        }
    }
    @Test fun payloadMatchesTheReferenceAndExcludesLocalMetadata() {
        val input = owner.modelChange(target, limits)
        assertEquals("ivy", input.getString("profile"))
        assertEquals("rt", input.getString("session_id"))
        assertEquals(2, input.getInt("expected_generation"))
        assertEquals(61, input.getInt("expected_revision"))
        assertEquals("model", input.getString("operation"))
        assertEquals(setOf("model", "provider", "reasoning"), input.child("payload").keys().asSequence().toSet())
        assertEquals("high", input.child("payload").getString("reasoning"))
        assertEquals("reset", owner.modelChange(null, limits).child("payload").getString("model"))
        assertThrows(GatewayError::class.java) { owner.modelChange(target.copy(model = "reset"), limits) }
        assertThrows(GatewayError::class.java) { owner.modelChange(target.copy(reasoning = "medium"), limits) }
        assertThrows(GatewayError::class.java) { owner.modelChange(target, limits.copy(available = false)) }
    }
    @Test fun approvalBelongsToOneSessionAndOneChoiceAndIsConsumedOnlyOnce() {
        val received = owner.readModelChange(review(), target, false)!!
        assertFalse(received.toString().contains(token))
        assertThrows(GatewayError::class.java) { owner.copy(revision = 62).modelChange(target, limits, received) }
        assertThrows(GatewayError::class.java) { owner.modelChange(target.copy(provider = "pond"), limits, received) }
        assertEquals(token, owner.modelChange(target, limits, received).child("payload").text("confirm"))
        assertThrows(GatewayError::class.java) { owner.modelChange(target, limits, received) }
        assertThrows(GatewayError::class.java) { owner.readModelChange(review(), target, true) }
    }
    @Test fun uncertainWrongOrStaleReceiptsCannotReportSuccess() {
        for (bad in listOf(review().put("confirm", "x"), review().put("target_provider", "pond"),
            receipt().put("revision", 61), receipt().put("session_id", "other"), receipt().put("profile", "default"),
            receipt().put("operation", "rewind"), receipt().put("model", "fern"), receipt().put("ok", false),
            receipt().put("status", "error"), receipt().put("deferred", true))) {
            assertThrows(GatewayError::class.java) { owner.readModelChange(bad, target, false) }
        }
        assertNull(owner.readModelChange(receipt(), target, false))
        assertNull(owner.readModelChange(receipt().put("status", "noop").put("revision", 61), null, false))
    }
    @Test fun staleOrDetachedPickerCannotDispatch() {
        val api = TestApi()
        assertThrows(GatewayError::class.java) {
            runBlocking { api.applyChatModel(owner, target, limits, null) { false } }
        }
        assertTrue(api.calls.isEmpty())
    }
    @Test fun sessionSpeedUnderstandsMobileRepliesAndRetainsServerSpelling() {
        val mobile = owner.copy(canonical = false)
        val normal = obj("value" to "normal")
        val ack = obj("key" to "fast", "value" to "fast")
        val api = TestApi(mutableListOf(normal, ack, obj("value" to "fast")))
        val live = runBlocking { api.changeSpeed(mobile, before, true) { true } }
        assertEquals(SpeedReading(true, "fast"), live)
        assertTrue(api.calls.all { it.second.text("session_id") == "rt" && it.second.text("key") == "fast" })
        assertEquals("session", api.calls[1].second.get("scope"))
        assertNull(speedReading(mobile, ack.copyObject().put("scope", "global"), false))
        assertNull(speedReading(mobile, ack.copyObject().put("success", false), false))
        assertNull(speedReading(owner, ack, false))
        assertNull(speedReading(owner, normal, true))
        val changed = TestApi(mutableListOf(read, obj("key" to "service_tier", "scope" to "session", "value" to "fast"),
            read.copyObject().put("value", "priority")))
        assertEquals("priority", runBlocking { changed.changeSpeed(owner, before, true) { true } }.wireValue)
    }

    @Test fun speedReadSupportsTheGatewayOptionFormatOnly() {
        assertEquals(before, speedReading(owner, read, true))
        assertNull(speedReading(owner, read.copyObject().put("options", JSONArray().put("normal")), true))
        assertNull(speedReading(owner, read.copyObject().put("scope", "global"), true))
        assertNull(speedReading(owner, read.copyObject().put("session_id", "other"), true))
        assertNull(speedReading(owner, read.copyObject().put("value", 1), true))
        assertNull(speedReading(owner, read, false))
    }
    @Test fun speedReviewRequiresMatchingPreflightAndReadback() {
        val written = obj("key" to "service_tier", "scope" to "session", "value" to "priority")
        val after = read.copyObject().put("value", "fast")
        val api = TestApi(mutableListOf(read, written, after))
        runBlocking { api.changeSpeed(owner, before, true) { true } }
        assertEquals(listOf("config.get", "config.set", "config.get"), api.calls.map { it.first })
        assertTrue(api.calls.all { it.second.text("session_id") == "rt" && it.second.text("key") == "service_tier" })
        assertEquals("fast", api.calls[1].second.text("value"))
        val refused = TestApi(mutableListOf(after))
        assertThrows(GatewayError::class.java) { runBlocking { refused.changeSpeed(owner, before, true) { true } } }
        assertEquals(1, refused.calls.size)
        val stale = TestApi(mutableListOf(read, written, read))
        assertThrows(GatewayError::class.java) { runBlocking { stale.changeSpeed(owner, before, true) { true } } }
        assertEquals(1, stale.calls.count { it.first == "config.set" })
    }
}
