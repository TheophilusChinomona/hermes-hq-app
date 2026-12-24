package com.hqbot.android.phone

import com.hqbot.android.calls.CallOwner
import com.hqbot.android.calls.PhoneCall
import java.math.BigDecimal
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** No sockets. Even non-demo account tests inject a local PhoneWire before any key is constructed. */
private class MemoryPhoneVault : PhoneVault {
    var saved: String? = null
    var locked = false
    var rejectWrite = false
    var writes = 0
    override suspend fun read(accountId: String): String? {
        check(!locked)
        return saved
    }
    override suspend fun write(accountId: String, value: String?) {
        check(!locked && !rejectWrite)
        writes++
        saved = value
    }
}

private class StudioRig {
    val owner = CallOwner("fictional", "ivy", "studio-chat", false)
    var access = PhoneAccess(owner, writable = true, foreground = true)
    val vault = MemoryPhoneVault()
    val provider = PhoneDemo()
    var clock = 1_800_000_000_000L
    var approves = true
    var providerRates = false
    var priced = true
    var total = BigDecimal("0.75")
    val approvals = mutableListOf<PhoneApproval>()
    val requests = mutableListOf<PhoneRequest>()
    var before: suspend (PhoneRequest) -> Unit = {}
    var after: suspend (PhoneRequest, JSONObject) -> JSONObject = { _, response -> response }
    var duringApproval: suspend (PhoneApproval) -> Unit = {}
    val changes get() = requests.filter { it.method != PhoneMethod.GET }
    val dials get() = changes.filter { it.parts == listOf("calls") }
    val ends get() = changes.filter { it.parts.last() == "hangup" }
    val guidance get() = changes.filter { it.parts.last() == "ai_assistant_add_messages" }

    private val wire = PhoneWire { request ->
        requests.add(request)
        before(request)
        after(request, provider.exchange(request))
    }
    fun open() = PhoneServiceModel(owner.account, demo = false, vault = vault, access = { access },
        approve = { decision ->
            approvals.add(decision)
            duringApproval(decision)
            approves
        },
        quote = { target ->
            if (priced) PhoneCost(target.revision, total, "USD", clock + 90_000) else null
        },
        now = { clock }, fixture = wire, providerRates = providerRates)

    val choices = PhoneChoices("studio-line", VoiceTarget.Use("studio-voice"),
        AssistantTarget.Use("studio-assistant"), questions = QuestionTarget.Set(PhoneHook.parse(DEMO_QUESTIONS)))

    suspend fun connected(): PhoneServiceModel {
        val model = open()
        model.connect(owner, "x".repeat(20))
        return model
    }

    suspend fun ready(): PhoneServiceModel {
        val model = connected()
        val review = model.prepareSetup(owner, choices)
        model.applySetup(owner, review.token)
        return model
    }

    suspend fun dial(model: PhoneServiceModel): PhoneCall {
        val review = model.review(owner, studioProposal.plan)
        return model.dial(owner, review.token)
    }
}

class PhoneServiceModelTest {
    @Test fun choiceDialogKeepsTheDraftButCannotAuthorizeProviderActionsFromAnUnfocusedPage() {
        val rig = StudioRig()
        val model = rig.open()
        fun state() = requireNotNull(model.view(rig.owner))
        assertTrue(state().canConfigure)
        rig.access = rig.access.copy(foreground = false)
        assertTrue(state().canEditSetup)
        assertFalse(state().canConfigure)
        rig.access = rig.access.copy(writable = false, foreground = true)
        assertFalse(state().canEditSetup)
        assertFalse(state().canConfigure)
        assertTrue(rig.requests.isEmpty())
    }

    @Test fun demoStaysOfflineAndExercisesRepairReviewQuestionsAndHangup() = runBlocking {
        val owner = CallOwner("fictional", "ivy", "studio-chat", true)
        val model = PhoneServiceModel(owner.account, true, null, { PhoneAccess(owner, true, true) },
            approve = { error("No approval in demo") }, quote = { error("No billing in demo") },
            fixture = PhoneWire { error("No host network in demo") })
        model.restore()
        val inventory = model.checkSetup(owner)
        assertTrue(inventory.directory.needsRepair(inventory.directory.connections.last()))
        val choices = PhoneChoices("second-line",
            VoiceTarget.Configure("second-voice", OutboundTarget.Use("studio-route"), null),
            AssistantTarget.Use("second-assistant", optimize = true), questions = QuestionTarget.Keep)
        val repair = model.prepareSetup(owner, choices)
        assertTrue(repair.details.any { it.contains("every linked number") })
        model.applySetup(owner, repair.token)
        val checked = model.checkSetup(owner)
        assertFalse(checked.directory.needsRepair(checked.directory.connections.last()))
        assertFalse(checked.checks.any { it.state == CheckState.Fix })
        assertEquals("+12125550101", model.view(owner)?.setup?.from)
        assertTrue(model.history(owner).isEmpty())
        val rejected = model.prepareCall(owner, studioProposal)
        model.discard(owner, rejected.token)
        assertTrue(runCatching { model.placeCall(owner, rejected.token) }.isFailure)
        val other = studioProposal.copy(plan = studioProposal.plan.copy(to = "+12125550143"))
        assertTrue(runCatching { model.prepareCall(owner, other) }.isFailure)
        val accepted = model.prepareCall(owner, studioProposal)
        assertTrue(accepted.details.any { it.contains("No charge") })
        val placed = model.placeCall(owner, accepted.token)
        val live = model.checkCall(owner, placed.id)
        val question = checkNotNull(live.question)
        val answer = model.intervene(owner, live.id, "Tuesday", question.id)
        assertTrue(answer.lines.contains("You — Tuesday"))
        model.intervene(owner, live.id, "Please confirm the time.", null)
        val done = model.hangUp(owner, live.id)
        assertFalse(done.active)
        assertTrue(checkNotNull(done.result).summary.contains("Tuesday"))
        assertTrue(runCatching { model.addToDraft(owner, done.id, done.result!!.summary) { true } }.isFailure)
        model.deleteHistory(owner, setOf(done.id))
        assertTrue(model.history(owner).isEmpty())
        model.close()
    }

    @Test fun connectAndSetupCheckOnlyReadAndARejectedReplacementPreservesOldChoices() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        assertTrue(rig.changes.isEmpty())
        assertTrue(model.checkSetup(rig.owner).checks.none { it.state == CheckState.Fix })
        val old = rig.vault.saved
        rig.before = { if (it.parts == listOf("ai", "assistants")) throw PhoneRefused(403) }
        assertTrue(runCatching { model.connect(rig.owner, "y".repeat(20), replace = true) }.isFailure)
        assertEquals(old, rig.vault.saved)
        assertTrue(checkNotNull(model.view(rig.owner)).ready)
        assertTrue(runCatching { model.prepareSetup(rig.owner, rig.choices) }.isFailure)
        assertTrue(rig.changes.isEmpty())
        assertFalse(rig.approvals.toString().contains("x".repeat(20)))
        assertTrue(rig.requests.all { it.url().host == "api.samplehost.invalid" && it.url().query?.contains("x".repeat(20)) != true })
    }

    @Test fun setupCreatesOnlyReviewedResourcesAndLinksLast() = runBlocking {
        val rig = StudioRig()
        val model = rig.connected()
        val choices = rig.choices.copy(
            voice = VoiceTarget.Configure(null, OutboundTarget.Create("CA"), PhoneHook.parse(DEMO_EVENTS)),
            assistant = AssistantTarget.Create
        )
        val review = model.prepareSetup(rig.owner, choices)
        assertTrue(review.details.any { it.contains("Incoming call routing") })
        assertTrue(review.details.any { it.contains("CA only") })
        assertTrue(review.details.any { it.contains("USD 0.75") })
        assertTrue(review.details.none { it.contains("/studio") })
        assertTrue(rig.changes.isEmpty())
        model.applySetup(rig.owner, review.token)
        assertEquals(listOf("outbound_voice_profiles", "call_control_applications", "ai/assistants",
            "phone_numbers/studio-line"), rig.changes.map { it.parts.joinToString("/") })
        assertEquals(PhoneMethod.PATCH, rig.changes.last().method)
        assertEquals(listOf("CA"), rig.changes.first().body!!.getJSONArray("whitelisted_destinations").words())
        assertEquals(DEMO_EVENTS, rig.changes[1].body!!.getString("webhook_event_url"))
        assertEquals(listOf("telephony"), rig.changes[2].body!!.getJSONArray("enabled_features").words())
        assertEquals(4, rig.changes.mapNotNull { it.once }.distinct().size)
        assertEquals(listOf("CA"), model.view(rig.owner)?.setup?.countries)
        assertTrue(runCatching { model.applySetup(rig.owner, review.token) }.isFailure)
        assertTrue(rig.dials.isEmpty())
    }

    @Test fun unpricedChangedOrDeniedSetupNeverMutatesProviderOrSavedRoute() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val prior = rig.vault.saved
        val owner = rig.owner
        val change = rig.choices.copy(recording = true)
        rig.priced = false
        val unpriced = model.prepareSetup(owner, change)
        assertFalse(unpriced.enabled)
        assertTrue(runCatching { model.applySetup(owner, unpriced.token) }.isFailure)
        assertFalse(rig.approvals.any { it.cost != null })
        rig.priced = true
        val repriced = model.prepareSetup(owner, change)
        rig.duringApproval = {
            assertEquals(PhoneAction.ApplySetup, it.action)
            assertEquals("USD 0.75", it.cost?.label)
            rig.total = BigDecimal("0.85")
        }
        assertTrue(runCatching { model.applySetup(owner, repriced.token) }.isFailure)
        rig.duringApproval = {}
        rig.approves = false
        val denied = model.prepareSetup(owner, change)
        assertTrue(runCatching { model.applySetup(owner, denied.token) }.isFailure)
        assertTrue(rig.changes.isEmpty())
        assertEquals(prior, rig.vault.saved)
        assertFalse(checkNotNull(model.view(owner)?.setup).recording)
        assertTrue(checkNotNull(model.view(owner)).ready)
    }

    @Test fun failedAssistantVerificationNeverMovesTheLineAndPartialSetupBlocksCalls() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val changes = rig.choices.copy(
            voice = VoiceTarget.Configure(null, OutboundTarget.Use("studio-route"), PhoneHook.parse(DEMO_EVENTS)),
            assistant = AssistantTarget.Create)
        val review = model.prepareSetup(rig.owner, changes)
        rig.after = { request, response ->
            if (request.parts.take(2) == listOf("ai", "assistants") && request.parts.last().startsWith("created-")) {
                response.getJSONObject("data").put("enabled_features", JSONArray())
            }
            response
        }
        assertTrue(runCatching { model.applySetup(rig.owner, review.token) }.isFailure)
        assertFalse(rig.changes.any { it.parts.first() == "phone_numbers" })
        val opened = rig.open()
        opened.restore()
        assertTrue(checkNotNull(opened.view(rig.owner)).interrupted)
        assertTrue(runCatching { rig.dial(opened) }.isFailure)
        assertTrue(rig.dials.isEmpty())
    }

    @Test fun routingChangeAfterReviewRequiresNewApprovalBeforeAnyMutation() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val repair = rig.choices.copy(voice =
            VoiceTarget.Configure("studio-voice", OutboundTarget.Use("studio-route"), PhoneHook.parse(DEMO_EVENTS)))
        val review = model.prepareSetup(rig.owner, repair)
        rig.after = { request, response ->
            if (request.parts == listOf("call_control_applications", "studio-voice")) {
                response.getJSONObject("data").put("application_name", "Changed")
            }
            response
        }
        assertTrue(runCatching { model.applySetup(rig.owner, review.token) }.isFailure)
        assertTrue(rig.changes.isEmpty())
        assertTrue(runCatching { model.prepareCall(rig.owner, studioProposal) }.isFailure)
        assertTrue(rig.dials.isEmpty())
    }

    @Test fun recordingPatchPreservesOtherSettingsAndTransportCannotBypassConsent() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val setup = model.prepareSetup(rig.owner, rig.choices.copy(recording = true))
        model.applySetup(rig.owner, setup.token)
        val patch = rig.changes.single()
        assertEquals(listOf("ai", "assistants", "studio-assistant"), patch.parts)
        assertEquals(PhoneMethod.POST, patch.method)
        val recording = patch.body!!.getJSONObject("telephony_settings").getJSONObject("recording_settings")
        assertEquals("dual", recording.getString("channels"))
        assertTrue(recording.getBoolean("enabled"))
        assertTrue(runCatching { model.review(rig.owner, studioProposal.plan) }.isFailure)
        val first = model.prepareCall(rig.owner, studioProposal)
        assertTrue(first.recording)
        assertTrue(runCatching { model.placeCall(rig.owner, first.token, recordingConsent = false) }.isFailure)
        assertTrue(rig.dials.isEmpty())
        val second = model.prepareCall(rig.owner, studioProposal)
        model.placeCall(rig.owner, second.token, recordingConsent = true)
        val assistant = rig.dials.single().body!!.getJSONObject("assistant")
        assertTrue(assistant.getString("greeting").contains("recorded"))
        assertTrue(assistant.getString("instructions").contains("does not agree"))
    }

    @Test fun changedExpiredCanceledOrUnpricedTicketsCannotStartACall() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val owner = rig.owner
        val plan = studioProposal.plan
        rig.priced = false
        val unavailable = model.prepareCall(owner, studioProposal)
        assertFalse(unavailable.enabled)
        assertTrue(runCatching { model.placeCall(owner, unavailable.token) }.isFailure)
        assertTrue(runCatching { model.review(owner, plan) }.isFailure)
        rig.priced = true
        val rejected = model.review(owner, plan)
        model.cancel(owner, rejected.token)
        assertTrue(runCatching { model.dial(owner, rejected.token) }.isFailure)
        val expired = model.review(owner, plan)
        rig.clock = expired.expires
        assertTrue(runCatching { model.dial(owner, expired.token) }.isFailure)
        val moved = model.review(owner, plan)
        rig.access = rig.access.copy(generation = 1)
        assertTrue(runCatching { model.dial(owner, moved.token) }.isFailure)
        val wrong = model.review(owner, plan)
        assertTrue(runCatching { model.dial(owner.copy(session = "another"), wrong.token) }.isFailure)
        assertTrue(runCatching { model.dial(owner, wrong.token) }.isFailure)
        val denied = model.review(owner, plan)
        rig.approves = false
        assertTrue(runCatching { model.dial(owner, denied.token) }.isFailure)
        rig.approves = true
        val switched = model.review(owner, plan)
        rig.duringApproval = { rig.access = rig.access.copy(owner = owner.copy(profile = "wren")) }
        assertTrue(runCatching { model.dial(owner, switched.token) }.isFailure)
        assertTrue(rig.dials.isEmpty())
    }

    @Test fun onlyReviewedDirectActionsCanUseProviderRates() = runBlocking {
        val rig = StudioRig().apply { providerRates = true; priced = false }
        val model = rig.ready()
        val owner = rig.owner
        val settings = model.prepareSetup(owner, rig.choices.copy(recording = true))
        assertTrue(settings.providerRates)
        val writes = rig.changes.size
        assertTrue(runCatching { model.applySetup(owner, settings.token) }.isFailure)
        assertEquals(writes, rig.changes.size)
        assertTrue(runCatching { model.review(owner, studioProposal.plan) }.isFailure)
        val missing = model.prepareCall(owner, studioProposal)
        assertTrue(missing.providerRates && missing.enabled)
        assertTrue(runCatching { model.placeCall(owner, missing.token) }.isFailure)
        assertTrue(runCatching { model.placeCall(owner, missing.token, acceptRates = true) }.isFailure)
        val denied = model.prepareCall(owner, studioProposal)
        rig.approves = false
        assertTrue(runCatching { model.placeCall(owner, denied.token, acceptRates = true) }.isFailure)
        assertTrue(rig.dials.isEmpty())
        rig.approves = true
        val final = model.prepareCall(owner, studioProposal)
        assertTrue(final.details.any { it.contains("current rates") })
        model.placeCall(owner, final.token, acceptRates = true)
        assertTrue(runCatching { model.placeCall(owner, final.token, acceptRates = true) }.isFailure)
        assertEquals(1, rig.dials.size)
        assertTrue(rig.approvals.last().cost == null)
    }

    @Test fun costChangingDuringApprovalAndKeyInUntrustedContentBothFailClosed() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val plan = studioProposal.plan
        val review = model.review(rig.owner, plan)
        rig.duringApproval = { rig.total = BigDecimal("0.80") }
        assertTrue(runCatching { model.dial(rig.owner, review.token) }.isFailure)
        assertTrue(runCatching { model.review(rig.owner, plan.copy(purpose = "x".repeat(20))) }.isFailure)
        assertTrue(runCatching {
            model.prepareSetup(rig.owner, rig.choices.copy(callingFor = "x".repeat(20)))
        }.isFailure)
        assertTrue(rig.changes.isEmpty())
        assertTrue(model.history(rig.owner).isEmpty())
    }

    @Test fun oneUseDialPersistsBeforePostAndNeverLeaksToAnotherChatOrProfile() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val owner = rig.owner
        val original = rig.access
        rig.before = { request ->
            if (request.parts == listOf("calls")) {
                val disk = PhoneStorage.decode(owner.account, rig.vault.saved)
                assertEquals(PhonePhase.Uncertain, disk.active?.phase)
            }
        }
        val review = model.review(owner, studioProposal.plan)
        val first = async { model.dial(owner, review.token) }
        val second = async { runCatching { model.dial(owner, review.token) } }
        val call = first.await()
        assertTrue(second.await().isFailure)
        assertEquals("ringing", call.state)
        val request = rig.dials.single()
        val body = checkNotNull(request.body)
        assertEquals(call.id, request.once)
        assertEquals(call.id, body.getString("command_id"))
        assertEquals(DEMO_FROM, body.getString("from"))
        assertEquals(DEMO_TO, body.getString("to"))
        assertEquals(45, body.getInt("timeout_secs"))
        assertEquals(1800, body.getInt("time_limit_secs"))
        assertEquals("premium", body.getString("answering_machine_detection"))
        assertFalse(body.toString().contains(owner.session))
        assertTrue(runCatching { rig.dial(model) }.isFailure)
        assertTrue(runCatching { model.disconnect(owner) }.isFailure)
        assertTrue(runCatching { model.deleteHistory(owner, setOf(call.id)) }.isFailure)
        val reopened = rig.open()
        assertEquals(call, reopened.history(owner).single())
        for (other in listOf(owner.copy(profile = "wren"), owner.copy(session = "other-chat"))) {
            rig.access = original.copy(owner = other)
            assertTrue(reopened.history(other).isEmpty())
            assertTrue(runCatching { reopened.hangUp(other, call.id) }.isFailure)
            assertTrue(runCatching { reopened.checkCall(owner, call.id) }.isFailure)
        }
        rig.access = original.copy(profileKey = "new-home")
        assertTrue(reopened.history(owner).isEmpty())
        assertTrue(checkNotNull(reopened.view(owner)).activeElsewhere)
        assertTrue(rig.ends.isEmpty())
    }

    @Test fun navigationDuringDialRetainsReceiptWithoutReturningItToTheReplacementChat() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val original = rig.access
        val other = rig.owner.copy(session = "another-chat")
        rig.after = { request, response ->
            if (request.parts == listOf("calls")) rig.access = original.copy(owner = other, generation = 1)
            response
        }
        assertTrue(runCatching { rig.dial(model) }.isFailure)
        assertTrue(model.history(other).isEmpty())
        assertTrue(runCatching { rig.dial(model) }.isFailure)
        rig.access = original.copy(generation = 2)
        val restored = rig.open()
        val call = restored.history(rig.owner).single()
        assertTrue(call.canHangUp)
        restored.hangUp(rig.owner, call.id)
        assertEquals(1, rig.dials.size)
        assertEquals(1, rig.ends.size)
    }

    @Test fun lostDialResponseSurvivesReopenAndRequiresExplicitResolution() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        rig.after = { request, response ->
            if (request.parts == listOf("calls")) throw java.io.IOException("fixture disconnected")
            response
        }
        val unknown = rig.dial(model)
        assertEquals("uncertain", unknown.state)
        assertTrue(unknown.unconfirmed)
        val restored = rig.open()
        assertEquals(unknown, restored.history(rig.owner).single())
        assertTrue(runCatching { rig.dial(restored) }.isFailure)
        assertTrue(runCatching { restored.hangUp(rig.owner, unknown.id) }.isFailure)
        assertEquals(1, rig.dials.size)
        restored.resolveDial(rig.owner, unknown.id)
        assertEquals("unknown", restored.history(rig.owner).single().state)
        assertEquals(1, rig.dials.size)
        assertTrue(rig.ends.isEmpty())
        rig.before = { if (it.parts == listOf("calls")) throw PhoneRefused(402) }
        val declined = rig.dial(restored)
        assertEquals("failed", declined.state)
        assertTrue(checkNotNull(declined.result).summary.contains("credit"))
        assertEquals(2, rig.dials.size)
    }

    @Test fun exactQuestionAndFreshCallAreRequiredForEachExplicitReply() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val owner = rig.owner
        val call = rig.dial(model)
        val live = model.checkCall(owner, call.id)
        assertEquals("talking", live.state)
        val question = checkNotNull(live.question)
        assertEquals(listOf("Monday", "Tuesday"), question.choices)
        assertFalse(live.lines.any { it.contains("http_status") })
        assertTrue(runCatching { model.intervene(owner, call.id, "Monday", null) }.isFailure)
        assertTrue(runCatching { model.intervene(owner, call.id, "Monday", "outdated") }.isFailure)
        assertTrue(runCatching { model.intervene(owner, call.id, "password=fiction", question.id) }.isFailure)
        assertTrue(rig.guidance.isEmpty())
        rig.after = { request, response ->
            if (request.parts.last() == "messages") {
                response.getJSONArray("data").getJSONObject(2).getJSONArray("tool_calls")
                    .getJSONObject(0).put("id", "replacement")
            }
            response
        }
        assertTrue(runCatching { model.intervene(owner, call.id, "Monday", question.id) }.isFailure)
        assertTrue(rig.guidance.isEmpty())
        rig.after = { _, response -> response }
        val current = checkNotNull(model.checkCall(owner, call.id).question)
        val answered = model.intervene(owner, call.id, "Monday", current.id)
        assertNull(answered.question)
        assertEquals(1, answered.lines.count { it == "You — Monday" })
        val messages = rig.guidance.single().body!!.getJSONArray("messages").objects()
        assertEquals(listOf("tool", "tool", "system"), messages.map { it.word("role") })
        assertEquals(listOf("first", "second"), messages.take(2).map { it.word("tool_call_id") })
        val reopened = rig.open()
        assertNull(reopened.checkCall(owner, call.id).question)
        assertTrue(runCatching { reopened.intervene(owner, call.id, "Monday", current.id) }.isFailure)
        reopened.intervene(owner, call.id, "Please confirm the time.", null)
        assertEquals(2, rig.guidance.size)
        assertEquals(1, rig.guidance.last().body!!.getJSONArray("messages").length())
        rig.access = rig.access.copy(writable = false)
        assertTrue(runCatching { reopened.intervene(owner, call.id, "One more thing", null) }.isFailure)
        val ending = reopened.hangUp(owner, call.id)
        assertEquals("ending", ending.state)
        assertTrue(runCatching { reopened.hangUp(owner, call.id) }.isFailure)
        val done = reopened.checkCall(owner, call.id)
        assertEquals("finished", done.state)
        assertEquals(1, rig.ends.size)
        val result = checkNotNull(done.result)
        assertTrue(result.summary.contains("37 seconds"))
        assertTrue(result.summary.contains("Monday opening"))
        assertFalse(result.summary.contains("confirm the time"))
        assertTrue(result.transcript.contains("confirm the time"))
        assertFalse(result.summary.contains("Which day works?"))
        assertEquals(1, result.transcript.lines().count { it == "Question — Which day works?" })
        assertEquals(1, result.transcript.lines().count { it == "You — Monday" })
        assertFalse(result.transcript.contains("http_status"))
    }

    @Test fun interruptedGuidanceAndHangupNeverReplayOnRefreshOrRestart() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val call = rig.dial(model)
        val q = checkNotNull(model.checkCall(rig.owner, call.id).question)
        rig.after = { request, response ->
            if ("actions" in request.parts) throw java.io.IOException("lost response")
            response
        }
        assertTrue(runCatching { model.intervene(rig.owner, call.id, "Monday", q.id) }.isFailure)
        val restored = rig.open()
        val active = restored.checkCall(rig.owner, call.id)
        assertFalse(active.canGuide)
        assertTrue(runCatching { restored.intervene(rig.owner, call.id, "Monday", q.id) }.isFailure)
        assertEquals(1, rig.guidance.size)
        assertTrue(runCatching { restored.hangUp(rig.owner, call.id) }.isFailure)
        val observed = rig.open()
        assertEquals("ending", observed.history(rig.owner).single().state)
        assertTrue(runCatching { observed.hangUp(rig.owner, call.id) }.isFailure)
        val done = observed.checkCall(rig.owner, call.id)
        assertFalse(done.active)
        assertEquals(1, rig.ends.size)
        assertEquals(1, rig.guidance.size)
        assertEquals(1, rig.dials.size)
    }

    @Test fun olderReadCannotReopenCallOrOverwriteStopReceipt() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val owner = rig.owner
        val call = rig.dial(model)
        model.checkCall(owner, call.id)
        val started = CompletableDeferred<Unit>()
        val unblock = CompletableDeferred<Unit>()
        rig.after = { request, response ->
            if (request.method == PhoneMethod.GET && request.parts.first() == "calls") {
                started.complete(Unit)
                unblock.await()
            }
            response
        }
        val stale = async { model.checkCall(owner, call.id) }
        started.await()
        val end = model.hangUp(owner, call.id)
        unblock.complete(Unit)
        assertEquals("ending", end.state)
        assertEquals("ending", stale.await().state)
        assertEquals("finished", model.checkCall(owner, call.id).state)
        assertEquals(1, rig.ends.size)
    }

    @Test fun disconnectAtCompletionKeepsOneResultAndOneReviewedDraftInTheExactChat() = runBlocking {
        val rig = StudioRig()
        val owner = rig.owner
        val initial = rig.ready()
        val call = rig.dial(initial)
        initial.checkCall(owner, call.id)
        initial.hangUp(owner, call.id)
        rig.before = { if (it.method == PhoneMethod.GET) throw java.io.IOException("offline") }
        assertTrue(initial.checkCall(owner, call.id).unconfirmed)
        initial.close()
        rig.before = {}
        val after = rig.open()
        val done = after.checkCall(owner, call.id)
        val receipt = checkNotNull(done.result)
        assertEquals(1, after.history(owner).size)
        val insertions = mutableListOf<PhoneDraft>()
        val original = rig.access
        rig.access = original.copy(owner = owner.copy(session = "another-chat"))
        assertTrue(runCatching { after.addToDraft(owner, call.id, receipt.summary) { insertions.add(it) } }.isFailure)
        rig.access = original
        assertTrue(runCatching { after.addToDraft(owner, call.id, "unreviewed") { insertions.add(it) } }.isFailure)
        assertTrue(insertions.isEmpty())
        after.addToDraft(owner, call.id, receipt.summary) { draft ->
            val claimed = PhoneStorage.decode(owner.account, rig.vault.saved).records.single()
            assertEquals(DraftStatus.Unconfirmed, claimed.draft)
            insertions.add(draft)
        }
        val reopened = rig.open()
        assertEquals(1, reopened.history(owner).size)
        assertEquals(DraftStatus.Added, reopened.view(owner)?.history?.single()?.status)
        assertTrue(runCatching { reopened.addToDraft(owner, call.id, receipt.summary) { insertions.add(it) } }.isFailure)
        assertEquals(PhoneDraft(owner, call.id, receipt.summary), insertions.single())
        assertFalse(insertions.single().text.contains("Good afternoon"))
        reopened.disconnect(owner)
        assertFalse(checkNotNull(rig.vault.saved).contains("x".repeat(20)))
        assertEquals(done, reopened.history(owner).single())
        reopened.deleteHistory(owner, setOf(call.id))
        assertTrue(rig.open().history(owner).isEmpty())
        assertFalse(checkNotNull(rig.vault.saved).contains("Good afternoon"))
        assertEquals(1, rig.ends.size)
        assertEquals(1, rig.dials.size)
    }

    @Test fun refusedDraftCanBeReviewedAgainButAnAmbiguousDraftIsNeverRepeated() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        val owner = rig.owner
        val call = rig.dial(model)
        model.hangUp(owner, call.id)
        val result = checkNotNull(model.checkCall(owner, call.id).result)
        val text = result.summary + "\nCall transcript (quoted conversation)\n" + result.transcript
        assertTrue(runCatching { model.addToDraft(owner, call.id, text) { false } }.isFailure)
        assertEquals(DraftStatus.Pending, model.view(owner)?.history?.single()?.status)
        var count = 0
        assertTrue(runCatching {
            model.addToDraft(owner, call.id, text) { count++; throw IllegalStateException("lost acknowledgement") }
        }.isFailure)
        val next = rig.open()
        next.restore()
        assertEquals(DraftStatus.Unconfirmed, next.view(owner)?.history?.single()?.status)
        assertTrue(runCatching { next.addToDraft(owner, call.id, text) { count++; true } }.isFailure)
        assertEquals(1, count)
        next.acknowledgeDraft(owner, call.id)
        assertEquals(DraftStatus.Added, next.view(owner)?.history?.single()?.status)
    }

    @Test fun lockedVaultIsNeverAnEmptySetupAndFailedIntentSavePreventsDial() = runBlocking {
        val rig = StudioRig()
        rig.vault.locked = true
        val locked = rig.open()
        assertTrue(runCatching { locked.restore() }.isFailure)
        assertTrue(runCatching { locked.connect(rig.owner, "z".repeat(20)) }.isFailure)
        assertTrue(rig.requests.isEmpty())
        assertEquals(0, rig.vault.writes)
        rig.vault.locked = false
        val model = rig.ready()
        rig.vault.rejectWrite = true
        assertTrue(runCatching { rig.dial(model) }.isFailure)
        assertTrue(rig.dials.isEmpty())
        assertTrue(model.history(rig.owner).isEmpty())
        rig.vault.rejectWrite = false
        model.signOut()
        assertNull(rig.vault.saved)
        assertNull(model.view(rig.owner))
        assertTrue(runCatching { model.restore() }.isFailure)
    }

    @Test fun receiptSaveFailureKeepsAStopControlAndExplicitSaveWithoutRedial() = runBlocking {
        val rig = StudioRig()
        val model = rig.ready()
        rig.after = { request, response ->
            if (request.parts == listOf("calls")) rig.vault.rejectWrite = true
            response
        }
        assertTrue(runCatching { rig.dial(model) }.isFailure)
        val state = checkNotNull(model.view(rig.owner))
        assertTrue(state.needsSave)
        val call = checkNotNull(state.active).call
        assertTrue(call.canHangUp)
        model.hangUp(rig.owner, call.id)
        assertEquals(1, rig.ends.size)
        rig.vault.rejectWrite = false
        model.saveAgain(rig.owner)
        val restored = rig.open()
        assertFalse(restored.checkCall(rig.owner, call.id).active)
        assertEquals(1, rig.dials.size)
        assertEquals(1, rig.ends.size)
    }
}
