package com.hqbot.android

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import kotlinx.coroutines.test.StandardTestDispatcher
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.test.ext.junit.runners.AndroidJUnit4
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Exercise the real Android Keystore, OkHttp, WebSocket and Compose stack without a live account.
 * Only the test's independent client trusts its one ephemeral loopback certificate.
 */
@RunWith(AndroidJUnit4::class)
class GatewayDeviceTest {
    @Volatile private var chatPrefsQa: ChatPrefsQaGateway? = null

    private fun chatPrefsCase(workflow: ChatPrefsQaFlows.() -> Unit) {
        val wire = ChatPrefsQaGateway(server.port, bot, room, results)
        chatPrefsQa = wire
        canonical = true
        followUps = true
        pauseReply = true
        signIn()
        ChatPrefsQaFlows(ui, wire, disk, { model }, ::findWorkspace, ::reopenAccount,
            { offlineLaunch = it }).exercise(workflow)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && mutations.isEmpty() && sessionEdits.isEmpty())
    }

    @Test fun s08LiveToolLayouts() = chatPrefsCase { liveLayouts() }
    @Test fun s08HiddenOutputOwnership() = chatPrefsCase { hiddenOutput() }
    @Test fun s09FileCardsAndReactions() = chatPrefsCase { fileCardsAndReactions() }
    @Test fun s10ComposerAndLinkReview() = chatPrefsCase { composerAndLinks() }
    @Test fun s11AutoUncertainCorrection() = chatPrefsCase { autoCorrection() }
    @Test fun s11SteerFallback() = chatPrefsCase { steerFallback() }
    @Test fun s11QueueOneDraftOverride() = chatPrefsCase { queueOverride() }
    @Test fun s12OfflineAndFreshStartup() = chatPrefsCase { startupChoices() }
    @Test fun s12ProjectPromptRecovery() = chatPrefsCase { projectChoice() }
    @Test fun s13ShortcutBotFallback() = chatPrefsCase { shortcutBot() }
    @Test fun s14EdgeAndFlash() = chatPrefsCase { edgeAndFlash() }
    @Test fun s15AttachmentByteLimit() = chatPrefsCase { attachmentCeiling() }

    @Volatile private var assistQaGateway: AssistQaGateway? = null

    private fun assistQaCase(flow: AssistQa.() -> Unit) {
        val fixture = AssistQaGateway()
        assistQaGateway = fixture
        chatPrefsCase { AssistQa(this, fixture).exercise(flow) }
    }

    @Test fun c49AssistQaLateStepAfterFinalReply() = assistQaCase { lateResultRepairsTheOpenStepsList() }
    @Test fun c51AssistQaWholeResultAndScopedCopy() = assistQaCase { fullOutputAndTurnSummaries() }
    @Test fun c52AssistQaDelayAndOptionalThinking() = assistQaCase { optionalThinkingDuringProviderWait() }
    @Test fun c53AssistQaSteerFirstInterruptSecond() = assistQaCase { guideOneStopAnother() }
    @Test fun c53AssistQaReusedChildSession() = assistQaCase { replacedChildCannotReceiveDraft() }
    @Test fun c53AssistQaStopOwnerAndAmbiguousReceipt() = assistQaCase { stopChecksOwnerAndReceipt() }
    @Test fun c53AssistQaSeparateOutputAndDrafts() = assistQaCase { outputAndGuidanceStayWithSelection() }
    @Test fun c53AssistQaReportsDuringStopReview() = assistQaCase { completedReportsRetainTheirOwnSteps() }
    @Test fun c54AssistQaBackgroundAndTwoWaits() = assistQaCase { backgroundAndOpenTeammate() }
    @Test fun c54AssistQaLocalDismissalAndRefresh() = assistQaCase { waitDismissalSurvivesOnlyTheSameStatus() }
    @Test fun c60AssistQaReloadAndRefreshNotes() = assistQaCase { savedProgressFollowsItsOwnRun() }
    @Test fun c61AssistQaGroupedReportsAcrossReload() = assistQaCase { groupedReportsKeepTranscriptOrder() }

    // IO callbacks must queue recomposition for the UI thread. Inline resumption on the
    // loopback server's dispatcher can create a LazyColumn without a Choreographer.
    private val effects = StandardTestDispatcher()
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>(effectContext = effects)

    // Compose 1.8's idle check advances frames for snapshots and animations. A queued
    // accessibility scroll has neither until its first dispatch. Give work that is
    // already due a turn on the main thread before checking the next layout.
    private val dueEffects = object : androidx.compose.ui.test.IdlingResource {
        override val isIdleNow: Boolean
            get() {
                if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper() && ui.mainClock.autoAdvance) {
                    effects.scheduler.runCurrent()
                }
                return true
            }
    }
    private val workspace = "instrument-" + id()
    private val fixtureRecords = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    @Volatile private var reviewedAccount: String? = null
    private val server = MockWebServer()
    @Volatile private var requireAccess = false
    @Volatile private var oldDashboard = false
    private val accessAttempts = AtomicInteger()
    private val juniper = OpenClawLoopback()
    private val messaging = LoopbackMessaging()
    @Volatile private var groupFixture: LoopbackGroups? = null
    @Volatile private var providerChecks: LoopbackProviders? = null
    private var secondary: MockWebServer? = null
    @Volatile private var prefsQaGateway: PrefsQaLoopback? = null
    private val prefsQaDocuments = mutableStateOf<PrefsQaDocuments?>(null)
    private lateinit var certificates: HandshakeCertificates
    private lateinit var client: OkHttpClient
    private lateinit var disk: LocalStore
    private var store = ViewModelStore()
    private val current = mutableStateOf<HqModel?>(null)
    private val muteClock = mutableStateOf(MuteClock())
    private val model get() = checkNotNull(current.value)

    @Volatile private var mobileBrowserFixture: MobileBrowserLoopback? = null
    private fun mobileBrowserWire() = MobileBrowserLoopback(client, server.port).also { mobileBrowserFixture = it }
    private fun mobileBrowserDemo() = MobileBrowserQa(ui, { model }, ::findWorkspace, ::reopenAccount, disk)

    @Test fun m50MobileBrowserQaAskUsesTheReselectedTabAfterCancel() = mobileBrowserDemo().switchedTabAsk()
    @Test fun m50MobileBrowserQaSearchAndPinKeepBothBotsDraftsSeparate() = mobileBrowserDemo().pinFollowsChat()
    @Test fun m51MobileBrowserQaRestartRestoresSelectionAndPausesEveryPage() = mobileBrowserDemo().restartSelectedTab()
    @Test fun m51MobileBrowserQaTurningOffRememberKeepsOnlyChosenPins() = mobileBrowserDemo().restartPinsOnly()
    @Test fun m52MobileBrowserQaReadingAndHighlightsNeedFreshConsentPerTab() = mobileBrowserDemo().freshTabReading()
    @Test fun m52MobileBrowserQaBackgroundingEndsThePendingExcerptReview() = mobileBrowserDemo().backgroundEndsReview()
    @Test fun m53MobileBrowserQaPreviewRetriesWithoutReusingAnExpiredOwner() = mobileBrowserWire().previewRecovery()
    @Test fun m56ProfileAndWindowFromTheChatTitleKeepsTheOriginalDraft() = mobileBrowserDemo().profileShortcut()
    @Test fun s37MobileBrowserQaResolveAnOverrideThenStopRealProfileUse() = mobileBrowserDemo().resolveManagedProfile()
    @Test fun s37MobileBrowserQaChangedNetworkPolicyRequiresNewReview() = mobileBrowserWire().changedProfileReview()
    @Test fun s38MobileBrowserQaSearchApplyExceptionsAndRevertForAllBots() = mobileBrowserDemo().cloudExceptions()
    @Test fun s38MobileBrowserQaCloudScopeAndSelectedProfileAreIndependent() = mobileBrowserWire().cloudScope()

    private val submitted = CopyOnWriteArrayList<String>()
    private val requests = CopyOnWriteArrayList<String>()
    private val logins = AtomicInteger()
    private val connections = AtomicInteger()
    private lateinit var address: String
    private val results = CopyOnWriteArrayList<JSONObject>()
    private val reactions = CopyOnWriteArrayList<JSONObject>()
    private val reactionSettings = CopyOnWriteArrayList<JSONObject>()
    private val ranCommands = CopyOnWriteArrayList<JSONObject>()
    @Volatile private var offerCommand = true
    private val mutations = CopyOnWriteArrayList<JSONObject>()
    private val payloads = CopyOnWriteArrayList<JSONObject>()
    private val version = AtomicInteger(5)
    @Volatile private var stream: WebSocket? = null
    private val prompts = CopyOnWriteArrayList<JSONObject>()
    private val choices = CopyOnWriteArrayList<String>()
    private val sequence = AtomicInteger()
    @Volatile private var canonical = false
    @Volatile private var suggestionMode = false
    @Volatile private var teamMode = false
    @Volatile private var pauseReply = false
    @Volatile private var offlineLaunch = false
    @Volatile private var followUps = false
    private val corrections = CopyOnWriteArrayList<JSONObject>()
    @Volatile private var instructions = "Start from the studio plan."
    private val instructionWrites = CopyOnWriteArrayList<String>()
    @Volatile private var decisionMode = false
    private val uploadBytes by lazy { ByteArray(FILE_MB + PART_BYTES / 2 + 101) { ('A'.code + it % 23).toByte() } }
    @Volatile private var staged = ""
    @Volatile private var received = false
    @Volatile private var deleteRequest: JSONObject? = null
    @Volatile private var toolHistory = false
    @Volatile private var outputGone = false
    private val sampleOutput by lazy { "Line from the studio.\n".repeat(5600) + "Last sample line." }
    private val serverOffsets = CopyOnWriteArrayList<Int>()
    @Volatile private var taskRows = JSONArray()
    private val favoriteTaskWrites = AtomicInteger()
    private val favoriteRuns = AtomicInteger()
    @Volatile private var showFavoriteJob = false
    @Volatile private var hermesJobChecks: HermesJobGateway? = null
    @Volatile private var voiceQaGateway: VoiceQaGateway? = null

    private fun voiceQaCase(route: VoiceQaRoute = VoiceQaRoute.SAMPLE, workflow: VoiceQaWorkflows.() -> Unit) {
        val wire = VoiceQaGateway(route, server.port) { silentWave }
        voiceQaGateway = wire
        if (route != VoiceQaRoute.SAMPLE) signIn()
        if (route == VoiceQaRoute.LIVE) {
            results += wire.proposal()
            restart()
        }
        val steps = VoiceQaWorkflows(ui, ui.activity, wire, { model }, disk, ::findWorkspace) { arrival ->
            if (arrival != null) results += arrival
            restart()
        }
        steps.start()
        steps.workflow()
        wire.checkRequests()
        assertEquals(if (route == VoiceQaRoute.SAMPLE) 0 else 1, logins.get())
        if (route == VoiceQaRoute.SAMPLE) assertEquals(0, server.requestCount)
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && choices.isEmpty() && mutations.isEmpty())
        assertTrue(requests.none { it in setOf("prompt.submit", "session.create", "session.mutate",
            "session.steer", "config.set", "profiles.configure", "slash.exec", "file.attach", "approval.respond") })
    }

    @Test fun m41VoiceQaRecoversPartialWordsThroughDenialAndOfflineRetry() =
        voiceQaCase { interruptedDictation() }

    @Test fun m41VoiceQaDiscardsAudioAndRecoversFromMissingHermesSpeech() =
        voiceQaCase { hermesTakeRecovery() }

    @Test fun m42VoiceQaCancelsLockedTakeAndRemovesOnlyTheReviewedRetake() =
        voiceQaCase { cancelAndRetakeMemo() }

    @Test fun m42VoiceQaRestoresOnlyAcceptedWordsAcrossTwoRestarts() =
        voiceQaCase(VoiceQaRoute.MEMO) { reviewMemoAfterRestart() }

    @Test fun m44VoiceQaUsesTheSelectedEngineWithoutStartingAudio() =
        voiceQaCase { voiceModelChoice() }

    @Test fun m43VoiceQaKeepsVoiceAndSpeedWithEachBotsDraft() =
        voiceQaCase { botVoices() }

    @Test fun m44VoiceQaSavesOnlyTurnsAfterConsentAndConfirmsRemoval() =
        voiceQaCase { transcriptFromHold() }

    @Test fun m45VoiceQaBlocksDelegationAndAddsOnlyOneEditedPhrase() =
        voiceQaCase { delegationReview() }

    @Test fun m45VoiceQaReviewsEachLiveRequestAndReconnectsWithoutReplay() =
        voiceQaCase { realtimeDelegation() }

    @Test fun m45VoiceQaCancelsBeforeDeliveryAndRejectsAStaleLiveTurn() =
        voiceQaCase { realtimeCancellation() }

    @Test fun m46VoiceQaResumesOnChosenOutputAndRecoversMissingVoices() =
        voiceQaCase { interruptedReader() }

    @Test fun m46VoiceQaRetriesDiscoveryPreviewsSilentlyAndDeclinesUnconfiguredProposal() =
        voiceQaCase(VoiceQaRoute.LIVE) { liveDiscoveryAndProposal() }

    @Test fun m47VoiceQaRechecksOnlyTheReviewedCallerRepair() =
        voiceQaCase { repairCaller() }

    @Test fun m48VoiceQaDeclinesThenSupervisesOneStudioCallAndRemovesItsReceipt() =
        voiceQaCase { superviseStudio() }

    @Test fun m49VoiceQaRecoversScopedHistoryAndOneNativeReceiptAfterReconnect() =
        voiceQaCase(VoiceQaRoute.HISTORY) { recoverPhoneHistory() }

    @Volatile private var includeSavedSession = false
    private val usageRequests = CopyOnWriteArrayList<JSONObject>()
    @Volatile private var flagsEnabled = false
    private val sharedPins = java.util.concurrent.ConcurrentHashMap<String, Boolean>()
    private val sharedUnread = java.util.concurrent.ConcurrentHashMap<String, Boolean>()
    private val sessionEdits = CopyOnWriteArrayList<JSONObject>()
    private val lastActive = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private fun flagRow(key: String) = obj("id" to "side", "title" to "Plans " + key, "profile" to key,
        "last_active" to (lastActive[key] ?: 1800000000L),
        "pinned" to (sharedPins[key] == true), "unread" to (sharedUnread[key] == true),
        "last_read_at" to (if (sharedUnread[key] == true) 0L else 1800000000L))
    @Volatile private var archived = true
    @Volatile private var memoMode = false
    private val silentWave by lazy { com.hqbot.android.calls.callWave(ShortArray(32_000), 0, 32_000) }
    private val uploadName get() = if (memoMode) "voice-memo.wav" else "brief.txt"
    private val storedFile get() = "/studio/review/$uploadName"

    private fun fixture(body: JSONObject) = MockResponse().setHeader("Content-Type", "application/json").setBody(body.toString())
    private val bot = obj("name" to "default", "display_name" to "Maple", "canonical_session" to obj("id" to "room"),
        "ui_meta_revisions" to JSONObject(), "model" to "Test model")
    private val room = obj("id" to "room", "title" to "Gallery plans", "profile" to "default")

    @Volatile private var identityQaGateway: IdentityQaGateway? = null

    private fun identityQaCase(legacyPin: Boolean = false, flow: IdentityQaFlows.() -> Unit) {
        val gateway = IdentityQaGateway(server.port)
        identityQaGateway = gateway
        signIn()
        IdentityQaFlows(ui, gateway, { model }, disk, { restart() }, ::reopenAccount, ::findWorkspace)
            .exercise(legacyPin, flow)
        assertEquals(1, logins.get())
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && mutations.isEmpty() && choices.isEmpty())
        assertTrue(instructionWrites.isEmpty() && sessionEdits.isEmpty() && reactionSettings.isEmpty())
    }

    @Test fun m61IdentityQaDuplicateCopiesShapeWithoutPinsOrHistory() = identityQaCase { duplicateWithAppearance() }
    @Test fun m61IdentityQaCreateAfterHandleChecks() = identityQaCase { createFromTemplate() }
    @Test fun m61IdentityQaCopyOnlyModelAndProvider() = identityQaCase { copyOnlyTheModel() }
    @Test fun m61IdentityQaReviewTransferCostTwice() = identityQaCase(legacyPin = true) { transferWithCostReview() }
    @Test fun m61IdentityQaRejectStaleCostApproval() = identityQaCase { staleCostApproval() }
    @Test fun m61IdentityQaRebaseDisplayName() = identityQaCase { rebaseDisplayName() }
    @Test fun m61IdentityQaRenameKeepsHistoryPinsAndJobs() = identityQaCase(legacyPin = true) { renameAfterVerifiedHistory() }
    @Test fun m61IdentityQaWaitForCompletedDeletion() = identityQaCase { deleteAfterDirectorySettles() }
    @Test fun m61IdentityQaRecoverIncompleteDirectory() = identityQaCase { incompleteDirectory() }
    @Test fun m61IdentityQaCompareScopedProfiles() = identityQaCase { compareAgainstIvy() }
    @Test fun m62IdentityQaRestoreTwoDraftsAfterRestart() = identityQaCase { recoverTwoBots() }
    @Test fun m62IdentityQaRevisionConflictAndLostReceipt() = identityQaCase { revisionAndUncertainSave() }
    @Test fun m62IdentityQaOfflineDraftBecomesManaged() = identityQaCase { offlineManagedDraft() }


    @Volatile private var configQaGateway: ConfigQaGateway? = null

    private fun configQa(workflow: ConfigQaUi.() -> Unit) {
        val gateway = ConfigQaGateway(server.port)
        configQaGateway = gateway
        flagsEnabled = true
        canonical = true
        signIn()
        ConfigQaUi(ui, gateway, disk, { model }, ::findWorkspace, { restart() }, ::reopenAccount, ::push)
            .exercise(workflow)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && payloads.isEmpty() && ranCommands.isEmpty() && choices.isEmpty())
        assertTrue(mutations.isEmpty() && sessionEdits.isEmpty() && instructionWrites.isEmpty())
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
    }

    @Test fun s30ConfigQaChatPhotoAndClarification() = configQa { chatBehavior() }
    @Test fun s30ConfigQaBotSwitchAndDefaults() = configQa { changeBot() }
    @Test fun s31ConfigQaMemoryAndCompression() = configQa { memoryBudgets() }
    @Test fun s31ConfigQaStaleCompression() = configQa { compressionConflict() }
    @Test fun s32ConfigQaWorkspaceDiscovery() = configQa { workspaceDiscovery() }
    @Test fun s33ConfigQaArchivePolicy() = configQa { archivePolicy() }
    @Test fun s33ConfigQaFolderOverrideAndFallback() = configQa { projectFolder() }
    @Test fun s34ConfigQaTasksPinAndList() = configQa { sharedTasks() }
    @Test fun s34ConfigQaRejectedTaskSwitch() = configQa { rejectedTasks() }
    @Test fun s35ConfigQaApprovalAndPrivacy() = configQa { safety() }
    @Test fun s36ConfigQaBackendAndOutputLimits() = configQa { agentLimits() }
    @Test fun s36ConfigQaOfflineRecovery() = configQa { offlineLimits() }

    private val listener get() = socketListener(null)
    private fun socketListener(projectOwner: String?): WebSocketListener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            marketQaFixture?.opened(webSocket)
            stream = webSocket
            connections.incrementAndGet()
            webSocket.send(obj("method" to "event", "params" to obj("type" to "gateway.ready",
                "payload" to obj("session_authority" to canonical,
                    "performance" to if (toolHistory) obj("version" to 1, "history_path" to "hermes-hq-performance.v1",
                        "history_display" to 1, "history_tool_refs" to 1) else null))).toString())
        }
        override fun onMessage(webSocket: WebSocket, text: String) {
            val rpc = JSONObject(text)
            val method = rpc.text("method")
            val input = rpc.child("params")
            if (method.isEmpty()) return
            voiceQaGateway?.rpc(method, input)?.let { reply ->
                requests += method
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to reply).toString())
                return
            }
            if (configQaGateway?.rpc(webSocket, rpc) == true) {
                requests += method
                return
            }
            requests += method
            marketQaFixture?.rpc(webSocket, method, input)?.let { answer ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to answer).toString())
                return
            }
            if (comparisonQa?.rpc(webSocket, rpc) == true) return
            insightsQaGateway?.rpc(this, method, input)?.let { reply ->
                webSocket.send(reply.put("jsonrpc", "2.0").put("id", rpc.get("id")).toString())
                return
            }
            dashboardTilesQa?.rpc(method, input)?.let { reply ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to reply).toString())
                return
            }
            filesQaGateway?.rpc(method, input)?.let { reply ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to reply).toString())
                return
            }
            hermesJobChecks?.rpc(method, input)?.let { answer ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to answer).toString())
                return
            }
            viewerQaWire?.rpc(method, input)?.let { answer ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to answer).toString())
                return
            }
            if (smallFileRecovery && method == "file.attach") {
                val name = input.text("name")
                smallFileRequests += name
                val firstAttempt = name == "second.txt" && smallFileRequests.count { it == name } == 1
                val ok = !firstAttempt && input.text("session_id") == "rt" && name in setOf("first.txt", "second.txt") &&
                    input.text("data_url") == "data:text/plain;base64," +
                    java.util.Base64.getEncoder().encodeToString(name.toByteArray()) && !input.has("path")
                val result = if (ok) obj("attached" to true, "path" to "/studio/" + name,
                    "ref_text" to "@file:/studio/" + name) else obj("attached" to false)
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to result).toString())
                return
            }
            modelQaGateway?.rpc(this, method, input)?.let { answer ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to answer).toString())
                return
            }
            if (taskFixture?.rpc(webSocket, rpc) == true) return
            if (quickQaGateway?.rpc(webSocket, rpc) == true) return
            checkinsQa?.rpc(webSocket, method, input)?.let { reply ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to reply).toString())
                return
            }
            groupFixture?.reply(method, input)?.let { reply ->
                webSocket.send(reply.put("jsonrpc", "2.0").put("id", rpc.get("id")).toString())
                return
            }
            projectFixture?.rpc(method, input, projectOwner)?.let { answer ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to answer).toString())
                return
            }
            prefsQaGateway?.rpc(method, input)?.let { answer ->
                webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to answer).toString())
                return
            }
            val result = when (method) {
                "profiles.list" -> obj("profiles" to JSONArray().put(bot).apply {
                    if (flagsEnabled) put(obj("name" to "ivy", "display_name" to "Ivy"))
                })
                "commands.catalog" -> obj(
                    "pairs" to JSONArray().put(JSONArray(listOf("/brief", "Read a fictional summary"))),
                    "commands" to obj("brief" to obj("slash_exec" to offerCommand, "argument_mode" to "options",
                        "desktop_subcommands" to JSONArray(listOf("show")))))
                "slash.exec" -> {
                    ranCommands += input
                    obj("output" to "The gallery is open.", "directive" to obj("type" to "send", "message" to "Ask about hours"))
                }
                "session.transcript" -> obj("session_id" to "rt", "profile" to "default", "execution_generation" to 2,
                    "rows" to JSONArray(results.toList()))
                "session.usage" -> {
                    usageRequests += input
                    obj("session_id" to "rt", "usage" to obj("total" to 15100, "input" to 15000,
                        "output" to 100, "cost_usd" to 0.23, "calls" to 4,
                        "access_token" to "fictional-only"))
                }
                "session.context_breakdown" -> obj("context_used" to 250, "context_max" to 1000)
                "session.resume" -> obj("session_id" to "rt", "stored_session_id" to "room", "profile" to "default",
                    "todo_state" to if (teamMode) plan(1) else null,
                    "queue_held" to if (followUps) false else null,
                    "info" to if (followUps) obj("desktop_protocol" to "hermes-gateway-v1", "profile_name" to "default")
                        else if (decisionMode) obj("tools" to obj("mail" to JSONArray(listOf("draft_message")))) else null,
                    "execution_generation" to 2, "revision" to version.get(), "messages" to JSONArray(results.toList()),
                    "subscription_id" to "sub", "messages_omitted" to toolHistory, "prompts" to JSONArray(prompts.toList()))
                "approval.respond" -> {
                    val match = prompts.singleOrNull { it.text("prompt_id") == input.text("prompt_id") }
                    if (match == null || !prompts.remove(match)) obj("status" to "expired")
                    else {
                        choices += input.text("choice")
                        obj("prompt_id" to input.text("prompt_id"), "status" to "resolved")
                    }
                }
                "config.set" -> {
                    reactionSettings += input
                    obj("ok" to true)
                }
                "message.react" -> {
                    reactions += input
                    val target = results.indexOfFirst { it.optLong("row_id") == input.optLong("row_id", -1) }
                    if (target < 0 || input.text("author") != "user" || input.text("session_id") != "rt" ||
                        !input.has("emoji") || input.has("newest_role")) obj("ok" to false) else {
                        val row = results[target]
                        val kept = row.rows("reactions").filterNot { it.text("author") == "user" }
                        val list = JSONArray(kept)
                        if (!input.isNull("emoji")) list.put(obj("author" to "user", "emoji" to input.text("emoji")))
                        results[target] = row.copyObject().put("reactions", list)
                        obj("reactions" to list, "row_id" to row.optLong("row_id"))
                    }
                }
                "process.list" -> obj("processes" to JSONArray().put(obj("session_id" to "press", "status" to "finished")))
                "session.mutate" -> {
                    mutations += input
                    if (canonical && input.text("operation") == "compress") {
                        val answer = obj("session_id" to "rt", "operation" to "compress", "request_id" to input.text("request_id"),
                            "status" to "preview", "lines" to JSONArray(listOf("Gallery summary preview", "Keep the latest three messages.")))
                        webSocket.send(obj("id" to rpc.get("id"), "result" to answer).toString())
                        return
                    }
                    val row = input.child("payload").optLong("target_message_id")
                    if (!canonical || input.text("session_id") != "rt" || input.text("operation") != "rewind" ||
                        input.optInt("expected_revision") != version.get() || input.optInt("expected_generation") != 2 ||
                        input.text("request_id").isBlank() || results.none { it.optLong("row_id") == row && it.text("role") == "user" })
                    {
                        webSocket.send(obj("id" to rpc.get("id"), "error" to obj("code" to 409)).toString())
                        return
                    }
                    val index = results.indexOfFirst { it.optLong("row_id") == row }
                    results.removeAll(results.drop(index).toSet())
                    obj("session_id" to "rt", "operation" to "rewind", "revision" to version.incrementAndGet(), "execution_generation" to 2)
                }
                "file.attach" -> {
                    val good = received && staged.isNotBlank() && input.text("path") == staged && !input.has("data_url") &&
                        input.text("name") == uploadName && input.text("session_id") == "rt"
                    obj("attached" to good, "uploaded" to good, "path" to storedFile, "ref_text" to "@file:$storedFile")
                }
                "session.redirect", "session.steer" -> {
                    corrections += input
                    val steer = method == "session.steer"
                    val uncertain = input.text("text") == "Add the second gallery"
                    obj("status" to if (steer) "queued" else "rejected", "delivered" to steer,
                        "ref" to obj("session_id" to "rt", "profile_id" to "default"),
                        "text" to input.text("text"), "execution_generation" to if (uncertain) 3 else 2)
                }
                "prompt.submit" -> {
                    if (input.text("session_id") != "rt") return
                    val message = input.text("text")
                    submitted += message
                    payloads += input
                    if (decisionMode) {
                        // The fictional gateway deliberately loses the receipt. No decision is written to the chat.
                        webSocket.send(obj("id" to rpc.get("id"), "result" to obj("status" to "unknown")).toString())
                        return
                    }
                    if (!canonical && input.has("truncate_before_row_id")) {
                        val row = input.optLong("truncate_before_row_id")
                        val index = results.indexOfFirst { it.optLong("row_id") == row && it.text("role") == "user" }
                        if (index < 0 || !input.optBoolean("confirm_truncate") || !input.optBoolean("confirm_empty_truncate")) {
                            webSocket.close(1011, "Missing boundary")
                            return
                        }
                        results.removeAll(results.drop(index).toSet())
                    }
                    if (message == "Interrupt this fictional turn") {
                        webSocket.close(1011, "Simulated interruption")
                        return
                    }
                    val id = version.incrementAndGet() * 2
                    results += obj("row_id" to id, "role" to "user", "content" to message,
                        "submission_id" to input.text("submission_id"))
                    if (canonical) obj("status" to "started", "admission_id" to "test-$id", "execution_generation" to 2,
                        "user_row_id" to id, "ref" to obj("session_id" to "rt", "profile_id" to "default"))
                    else obj("status" to "streaming", "user_row_id" to id, "survivor_row_id_map" to obj())
                }
                else -> connectorFixture?.rpc(method, input) ?: obj("server_requests" to true)
            }
            webSocket.send(obj("jsonrpc" to "2.0", "id" to rpc.get("id"), "result" to result).toString())
            fun event(kind: String, body: String, seq: Int) {
                webSocket.send(obj("method" to "event", "params" to obj("type" to kind, "seq" to seq, "session_id" to "rt",
                    "payload" to obj("text" to body))).toString())
            }
            if (method == "prompt.submit" && !pauseReply) {
                val answer = "The gallery opens on Friday."
                results += obj("row_id" to version.get() * 2 + 1, "role" to "assistant", "content" to answer)
                event("message.delta", "The gallery ", sequence.incrementAndGet())
                event("message.complete", answer, sequence.incrementAndGet())
            }
        }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(code, reason) }
    }

    @Before fun setup() {
        ui.registerIdlingResource(dueEffects)
        results += obj("id" to "1", "row_id" to 1, "role" to "user", "content" to "Saved studio note")
        val cert = HeldCertificate.Builder().commonName("HQ test").addSubjectAlternativeName("127.0.0.1").build()
        val identity = HandshakeCertificates.Builder().heldCertificate(cert).build()
        certificates = identity
        val trust = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        server.useHttps(identity.sslSocketFactory(), false)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                mobileBrowserFixture?.let { return it.dispatch(request) }
                val route = request.requestUrl?.encodedPath.orEmpty()
                if (offlineLaunch) return MockResponse().setResponseCode(503)
                val signedIn = request.getHeader("Cookie") == "hermes_session_at=fixture-only"
                requests += route
                if (route == TERMINAL_PATH) return checkNotNull(terminalGateway).response(request, signedIn)
                comparisonQa?.http(request, route, signedIn, listener)?.let { return it }
                insightsQaGateway?.http(request, route, signedIn) { listener }?.let { return it }
                dashboardTilesQa?.http(request, route, signedIn)?.let { return it }
                if (signedIn) filesQaGateway?.http(request, route)?.let { return it }
                sessionsQaGateway?.http(request, route, signedIn, listener)?.let { return it }
                deliverQaGateway?.http(request, route, signedIn, listener)?.let { return it }
                mailCardsQa?.http(request, route, signedIn, listener)?.let { return it }
                if (signedIn) projectFixture?.http(request, route)?.let { return it }
                if (signedIn) quickQaGateway?.http(request, route)?.let { return it }
                checkinsQa?.http(request, route, signedIn)?.let { return it }
                identityQaGateway?.http(request, route, signedIn, listener)?.let { return it }
                marketQaFixture?.http(request, route, signedIn)?.let { return it }
                voiceQaGateway?.http(request, route, signedIn)?.let { return it }
                configQaGateway?.http(request, route, signedIn)?.let { return it }
                modelQaGateway?.http(request, route, signedIn) { listener }?.let { return it }
                if (signedIn) prefsQaGateway?.http(request, route)?.let { return it }
                val providers = providerChecks
                assistQaGateway?.http(request, route, signedIn, checkNotNull(chatPrefsQa), listener)?.let { return it }
                chatPrefsQa?.http(request, route, signedIn) { listener }?.let { return it }
                if (signedIn) taskFixture?.http(request, route)?.let { return it }
                if (signedIn) hermesJobChecks?.http(request, route)?.let { return it }
                viewerQaWire?.http(request, route, signedIn)?.let { return it }
                return when {
                    route == "/claw" -> juniper.upgrade()
                    route.startsWith("/claw/") -> juniper.live.stream(request)
                    requireAccess && route == "/api/status" &&
                        (request.getHeader("CF-Access-Client-Id") != "fixture-id" ||
                            request.getHeader("CF-Access-Client-Secret") != "fixture-value") -> {
                        accessAttempts.incrementAndGet()
                        MockResponse().setResponseCode(302)
                            .setHeader("Location", "/cdn-cgi/access/login/studio")
                    }
                    route == "/api/status" -> fixture(obj("auth_required" to true, "auth_providers" to JSONArray().put("fictional")))
                    route == "/api/auth/providers" && oldDashboard -> MockResponse().setResponseCode(404)
                    route == "/api/auth/providers" -> fixture(obj("providers" to JSONArray().put(
                        obj("name" to "fictional", "supports_password" to true))))
                    route == "/auth/password-login" -> {
                        logins.incrementAndGet()
                        fixture(obj("ok" to true)).addHeader("Set-Cookie", "hermes_session_at=fixture-only; Path=/; Secure; HttpOnly")
                    }
                    route == "/api/ws" && request.requestUrl?.queryParameter("ticket") == "single-use" && !signedIn ->
                        MockResponse().withWebSocketUpgrade(socketListener(request.requestUrl?.queryParameter("profile")))
                    !signedIn -> MockResponse().setResponseCode(401)
                    providers != null && providers.handles(route) -> providers.handle(request, route)
                    route.startsWith("/api/messaging/") || route.startsWith("/api/pairing") -> messaging.handle(request, route)
                    suggestionMode && route == "/api/plugins/hermes-hq-proactive/status" ->
                        fixture(obj("version" to "0.8.0-beta.3"))
                    suggestionMode && route == "/api/plugins/hermes-hq-proactive/cards" && request.method == "PUT" ->
                        fixture(obj("ok" to true))
                    suggestionMode && route == "/api/plugins/hermes-hq-proactive/tasks/states" && request.method == "GET" ->
                        fixture(obj("states" to JSONObject(), "partial" to false))
                    route.startsWith("/api/plugins/hermes-hq-performance/") && toolHistory -> outputFixture(request)
                    route == com.hqbot.android.work.TASKS + "/finish" && request.method == "PATCH" -> {
                        val row = taskRows.getJSONObject(0)
                        val payload = JSONObject(request.body.clone().readUtf8())
                        if (row.getLong("rev") != payload.getLong("rev")) return MockResponse().setResponseCode(409)
                        favoriteTaskWrites.incrementAndGet()
                        row.put("rev", row.getLong("rev") + 1L).put("status", payload.getString("status"))
                        fixture(obj("task" to row))
                    }
                    showFavoriteJob && route == "/api/cron/jobs" && request.method == "GET" ->
                        fixture(obj("jobs" to JSONArray().put(obj("name" to "Studio summary", "profile" to "default",
                            "id" to "brief", "state" to "scheduled", "prompt" to "Check the gallery schedule",
                            "enabled" to true, "schedule" to "0 8 * * *", "deliver" to "local"))))
                    showFavoriteJob && route == "/api/cron/jobs/brief/trigger" && request.method == "POST" -> {
                        favoriteRuns.incrementAndGet()
                        fixture(obj("id" to "brief", "profile" to "default", "state" to "scheduled"))
                    }
                    route == com.hqbot.android.work.TASKS && request.method == "GET" ->
                        fixture(obj("tasks" to taskRows, "sections" to JSONArray()))
                    route == "/api/profiles/default/soul" && request.method == "GET" ->
                        fixture(obj("exists" to true, "content" to instructions, "revision" to digest(instructions)))
                    route == "/api/profiles/default/soul" && request.method == "PUT" -> {
                        instructions = JSONObject(request.body.clone().readUtf8()).getString("content")
                        instructionWrites += instructions
                        fixture(obj("ok" to true))
                    }
                    memoMode && route == "/api/audio/transcribe" && request.method == "POST" -> {
                        val input = JSONObject(request.body.clone().readUtf8())
                        val encoded = java.util.Base64.getEncoder().encodeToString(silentWave)
                        if (input.text("data_url") != "data:audio/wav;base64,$encoded" ||
                            input.text("mime_type") != "audio/wav") return MockResponse().setResponseCode(400)
                        fixture(obj("transcript" to "Copper samples", "final" to true))
                    }
                    route == "/api/files" && request.method == "GET" -> fixture(obj("path" to "/studio"))
                    route == "/api/files/upload-stream" && request.method == "POST" -> {
                        val raw = request.body.clone().readUtf8()
                        val path = Regex("/studio/\\.dispatch-attachments/[0-9a-f-]{36}/" + Regex.escape(uploadName)).find(raw)?.value
                        val expected = if (memoMode) silentWave else uploadBytes
                        if (path == null || !raw.contains("name=\"overwrite\"") || !raw.contains("\r\n\r\nfalse\r\n") ||
                            request.body.indexOf(okio.ByteString.of(*expected)) < 0) {
                            return MockResponse().setResponseCode(400)
                        }
                        staged = path
                        received = true
                        fixture(obj("ok" to true, "path" to path))
                    }
                    route == "/api/files" && request.method == "DELETE" -> {
                        deleteRequest = JSONObject(request.body.clone().readUtf8())
                        fixture(obj("ok" to true))
                    }
                    route == "/api/fs/download" && request.requestUrl?.queryParameter("path") == storedFile &&
                        request.requestUrl?.queryParameter("session_id") == "room" ->
                        MockResponse().setHeader("Content-Type", if (memoMode) "audio/wav" else "text/plain")
                            .setBody(okio.Buffer().write(if (memoMode) silentWave else uploadBytes))
                    route == "/api/auth/me" -> fixture(obj("user_id" to "gallery", "provider" to "fictional"))
                    route == "/api/auth/ws-ticket" -> fixture(obj("ticket" to "single-use"))
                    flagsEnabled && route == "/api/profiles/sessions/sidebar" -> {
                        val rooms = JSONArray().put(room)
                        for (key in listOf("default", "ivy")) rooms.put(flagRow(key))
                        fixture(obj("recents" to obj("sessions" to rooms)))
                    }
                    flagsEnabled && route == "/api/profiles/sessions" && request.requestUrl?.queryParameter("archived") == "only" &&
                        request.requestUrl?.queryParameter("profile") == "all" ->
                        fixture(obj("sessions" to JSONArray().apply {
                            if (archived) put(obj("id" to "old", "profile" to "ivy", "title" to "Older sketches", "archived" to true))
                        }))
                    flagsEnabled && route == "/api/sessions/side" && request.method == "GET" ->
                        fixture(flagRow(request.requestUrl?.queryParameter("profile").orEmpty()))
                    flagsEnabled && route.endsWith("/mutation-snapshot") -> fixture(obj("exists" to true,
                        "profile" to request.requestUrl?.queryParameter("profile"), "runtime_revision" to 17, "runtime_generation" to 3))
                    flagsEnabled && route in setOf("/api/sessions/side", "/api/sessions/old") && request.method == "PATCH" -> {
                        val body = JSONObject(request.body.clone().readUtf8())
                        val owner = body.text("profile")
                        if (owner.isBlank() || owner != request.requestUrl?.queryParameter("profile") || body.text("request_id").isEmpty() ||
                            body.optInt("expected_revision") != 17 || body.optInt("expected_generation") != 3)
                            return MockResponse().setResponseCode(409)
                        sessionEdits += body
                        if (body.has("pinned")) sharedPins[owner] = body.getBoolean("pinned")
                        if (body.has("unread")) sharedUnread[owner] = body.getBoolean("unread")
                        if (body.has("archived") && owner == "ivy" && route.endsWith("/old")) archived = body.getBoolean("archived")
                        fixture(obj("ok" to true, "profile" to owner, "session_id" to route.substringAfterLast('/')))
                    }
                    route.startsWith("/api/plugins/kanban/") ->
                        kanbanFixture?.http(request, route) ?: MockResponse().setResponseCode(404)
                    route == "/api/profiles/sessions/sidebar" -> {
                        val chats = JSONArray().put(room)
                        if (includeSavedSession) chats.put(obj("id" to "earlier", "title" to "Winter sketches",
                            "profile" to "default", "source" to "telegram", "cwd" to "/studio/archive",
                            "git_branch" to "snow", "message_count" to 12, "model" to "Sketch", "token" to "fictional-only"))
                        fixture(obj("recents" to obj("sessions" to chats)))
                    }
                    else -> connectorFixture?.http(request, route) ?: MockResponse().setResponseCode(404)
                }
            }
        }
        server.start(InetAddress.getByName("127.0.0.1"), 0)
        address = "https://127.0.0.1:" + server.port
        client = OkHttpClient.Builder().sslSocketFactory(trust.sslSocketFactory(), trust.trustManager)
            .addInterceptor { chain ->
                // Check the actual target before I/O. MockWebServer reconstructs the
                // RecordedRequest URL from Host, which HTTP/2 can omit in favor of :authority.
                val url = chain.request().url
                comparisonQa?.requireLoopback(url)
                dashboardTilesQa?.requireLoopback(url)
                sessionsQaGateway?.requireLoopback(url)
                deliverQaGateway?.requireLoopback(url)
                mailCardsQa?.requireLoopback(url)
                quickQaGateway?.requireLoopback(url)
                identityQaGateway?.requireLoopback(url)
                insightsQaGateway?.checkOrigin(url)
                configQaGateway?.requireLoopback(url)
                modelQaGateway?.requireLoopback(url)
                viewerQaWire?.requireLoopback(url)
                checkinsQa?.requireLoopback(url)
                chatPrefsQa?.requireLoopback(url, offlineLaunch)
                voiceQaGateway?.requireLoopback(url)
                if (hermesJobChecks != null || filesQaGateway != null) {
                    check(url.isHttps && url.host == "127.0.0.1" && url.port == server.port)
                }
                prefsQaGateway?.requireOrigin(url, secondary?.port)
                marketQaFixture?.requireLoopback(url)
                chain.proceed(chain.request())
            }
            .retryOnConnectionFailure(false).followRedirects(false).callTimeout(10, TimeUnit.SECONDS).build()
        val app = ui.activity.application
        val vault = Vault(app)
        disk = object : LocalStore {
            override fun read(key: String) = vault.read("$workspace/$key")
            override fun write(key: String, data: JSONObject) {
                fixtureRecords.add(key)
                vault.write("$workspace/$key", data)
            }
            override fun remove(key: String) = vault.remove("$workspace/$key")
            override fun hasAttachmentPart(key: String) = vault.hasAttachmentPart("$workspace/$key")
            override fun readBinary(key: String) = vault.readBinary("$workspace/$key")
            override fun writeBinary(key: String, data: ByteArray) = vault.writeBinary("$workspace/$key", data)
            override fun removeAccount(account: String) {
                check(reviewedAccount == account) { "Unexpected account removal in fixture" }
                fixtureRecords.filter { it.startsWith("$account/") }.forEach { remove(it) }
            }
            override fun removeHistory(account: String, legacy: Collection<String>) = error("Unexpected history removal")
        }
        ui.runOnUiThread { startModel(app) }
        ui.setContent { current.value?.let { m -> key(m) { HqTheme(m.prefs, m.engine) { WithArtwork {
            val source = androidx.compose.runtime.remember {
                com.hqbot.android.compare.ComparisonPhotoSource { url -> checkNotNull(comparisonQa).photo(url) }
            }
            androidx.compose.runtime.CompositionLocalProvider(com.hqbot.android.compare.LocalComparisonPhotoSource provides source,
                androidx.compose.ui.platform.LocalLayoutDirection provides (sessionDirection.value ?:
                    androidx.compose.ui.platform.LocalLayoutDirection.current),
                LocalMuteClock provides muteClock.value) {
            val files = kanbanDocuments.value
            val picker = dashboardTilesPicker.value
            val preferences = prefsQaDocuments.value
            if (preferences != null) preferences.Provide(m) { Home(m) } else
            if (picker != null) picker.Provide { Home(m) } else
            if (files == null) Home(m) else files.Provide { Home(m) }
            }
        } } } } }
    }

    @Volatile private var kanbanFixture: LoopbackBoard? = null
    private val kanbanDocuments = mutableStateOf<BoardDocuments?>(null)

    private fun portraitBands(): BoardDocuments.Sample {
        val image = android.graphics.Bitmap.createBitmap(96, 32, android.graphics.Bitmap.Config.ARGB_8888)
        val paint = android.graphics.Paint()
        val canvas = android.graphics.Canvas(image)
        val colors = listOf(android.graphics.Color.RED, android.graphics.Color.GREEN, android.graphics.Color.BLUE)
        for ((i, color) in colors.withIndex()) {
            paint.color = color
            canvas.drawRect(i * 32f, 0f, (i + 1) * 32f, 32f, paint)
        }
        val output = java.io.ByteArrayOutputStream()
        check(image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, output))
        image.recycle()
        return BoardDocuments.Sample("bands", "portrait.png", "image/png", output.toByteArray())
    }

    @Test fun c18PickAndMoveABotPortraitRetainsTheOriginalUntilChooseAndSave() {
        org.junit.Assume.assumeTrue(android.os.Build.VERSION.SDK_INT >= 29)
        val image = portraitBands()
        val library = BoardDocuments(image)
        ui.runOnIdle { kanbanDocuments.value = library }
        signIn()
        val original = ui.runOnIdle { model.styled(model.bot!!).photo }
        click(hasContentDescription("Bot Info"))
        click(hasText("Edit"))
        fun pick() {
            ui.runOnIdle { library.choose(image) }
            click(hasText(" Photo") and hasClickAction())
            waitFor(hasTestTag("portrait.frame"))
        }
        pick()
        click(hasText("Fit"))
        click(hasText("Cancel") and hasAnyAncestor(isDialog()))
        ui.runOnIdle { assertEquals(original, model.styled(model.bot!!).photo) }
        pick()
        val frame = ui.onNodeWithTag("portrait.frame")
        frame.performTouchInput { swipeLeft() }
        click(hasText("Reset"))
        frame.performTouchInput { swipeLeft() }
        click(hasText("Choose"))
        waitFor(hasText("Use a face instead"))
        ui.runOnIdle { assertEquals(original, model.styled(model.bot!!).photo) }
        click(hasText("Save on this device"))
        val saved = ui.runOnIdle {
            assertEquals(original, model.bot!!.photo)
            model.styled(model.bot!!).photo
        }
        check(saved.startsWith("data:image/png;base64,") && !mirrorPortrait(saved))
        val result = checkNotNull(decodePortrait(saved))
        try {
            assertEquals(256, result.width)
            assertEquals(256, result.height)
            assertEquals(android.graphics.Color.BLUE, result.getPixel(128, 128))
        } finally { result.recycle() }
    }

    @Test fun c18WholePhotoUsesAnOpaqueBackdropAndStripsMetadata() {
        val frame = portraitForEditing(portraitBands().bytes + "unused-trailer".toByteArray())
        val saved = frame.encode(FramePlacement(frame.photo.fit))
        val raw = java.util.Base64.getDecoder().decode(saved.substringAfter(','))
        check(!raw.toString(Charsets.ISO_8859_1).contains("unused-trailer"))
        val pixels = checkNotNull(decodePortrait(saved))
        try {
            assertEquals(android.graphics.Color.RED, pixels.getPixel(23, 128))
            assertEquals(android.graphics.Color.GREEN, pixels.getPixel(128, 128))
            assertEquals(android.graphics.Color.BLUE, pixels.getPixel(233, 128))
            val fill = pixels.getPixel(128, 4)
            assertEquals(255, android.graphics.Color.alpha(fill))
            check(android.graphics.Color.green(fill) > 210)
        } finally { pixels.recycle() }
    }

    private fun kanbanCase(scenario: BoardCase) {
        val fixture = LoopbackBoard(scenario)
        fixture.documents?.let { files -> ui.runOnIdle { kanbanDocuments.value = files } }
        kanbanFixture = fixture
        flagsEnabled = true
        signIn()
        val account = ui.runOnIdle { checkNotNull(model.api).accountId }
        val pins = ui.runOnIdle { model.savedPins.toList() }
        BoardWorkflows(ui, fixture, ::findWorkspace).exercise()
        ui.runOnIdle {
            assertEquals(account, model.api?.accountId)
            assertEquals("default", model.api?.profile)
            assertEquals("default", model.selected?.profile)
            assertEquals("room", model.selected?.sid)
            assertEquals(pins, model.savedPins.toList())
            assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && "prompt.submit" !in requests)
            assertEquals(1, logins.get())
        }
    }

    @Test fun kanbanRenamesAndArchivesOnlyTheSelectedBoard() = kanbanCase(BoardCase.BOARDS)
    @Test fun kanbanQueuesExactlyTheReviewedOptions() = kanbanCase(BoardCase.QUEUE)
    @Test fun kanbanRecoversTheAcceptedCardWithoutCreatingItTwice() = kanbanCase(BoardCase.BLOCKED)
    @Test fun kanbanRetriesFeedbackReclaimsAndRetiresTheSelectedCards() = kanbanCase(BoardCase.RECOVER)
    @Test fun kanbanFollowsTheDependencyAndRefreshesCountsActivityAndLog() = kanbanCase(BoardCase.LINKS)
    @androidx.test.filters.SdkSuppress(minSdkVersion = 29)
    @Test fun kanbanUploadsReopensAndRemovesOnlyTheChosenEvidence() = kanbanCase(BoardCase.EVIDENCE)
    @Test fun kanbanRejectsAnEstimateForTheWrongCardAndRetries() = kanbanCase(BoardCase.ESTIMATE)

    @Volatile private var dashboardTilesQa: LoopbackDashboardTiles? = null
    private val dashboardTilesPicker = mutableStateOf<DashboardPngPicker?>(null)

    private fun dashboardTilesCase(scenario: DashboardQaCase) {
        val wire = LoopbackDashboardTiles(scenario, address, bot)
        dashboardTilesQa = wire
        flagsEnabled = true
        canonical = wire.makesTiles
        if (wire.attachment) results += obj("id" to "2", "row_id" to 2, "role" to "assistant",
            "content" to "Here is the proof.\nMEDIA:$QA_CHAT_FILE")
        val picker = if (scenario == DashboardQaCase.RESTORE) DashboardPngPicker(ui.activity) else null
        try {
            if (picker != null) ui.runOnIdle { dashboardTilesPicker.value = picker }
            signIn()
            DashboardDeviceFlows(ui, ui.activity, wire, { model }, { restart() }, ::findWorkspace).exercise(picker)
            val made = when (scenario) {
                DashboardQaCase.MAKE -> 3
                DashboardQaCase.RECOVER -> 1
                else -> 0
            }
            val chat = listOfNotNull(wire.expectedChat)
            assertEquals(chat, submitted.toList())
            assertEquals(made, requests.count { it == "session.create" })
            assertEquals(made + chat.size, requests.count { it == "prompt.submit" })
            assertTrue(ranCommands.isEmpty() && requests.none { it == "config.set" || it == "session.mutate" })
            assertEquals(1, logins.get())
        } finally {
            picker?.dispose()
        }
    }

    @Test fun w24ChatPinMovesAndReordersBesideTheOtherBotsSameFile() = dashboardTilesCase(DashboardQaCase.ORGANIZE)
    @Test fun w25SeparateMakerSurvivesRestartAndRevisesOnlyTheCopy() = dashboardTilesCase(DashboardQaCase.MAKE)
    @Test fun w25StaleGenerationAndChangedBytesCannotReplayAnUnconfirmedSave() = dashboardTilesCase(DashboardQaCase.RECOVER)
    @Test fun c45PointAtAHeadingReviewAndSendWithoutUsingTheDraft() = dashboardTilesCase(DashboardQaCase.COMMENT)
    @Test fun c45AskAboutTheWholePageAndRereadOnlyTheOwningFile() = dashboardTilesCase(DashboardQaCase.QUESTION)
    @Test fun c45ChangedFileRejectsAReviewedCommentWithoutSending() = dashboardTilesCase(DashboardQaCase.STALE_PAGE)
    @Test fun w26AttachmentStaysInertAndReviewedControlsProtectTheDraft() = dashboardTilesCase(DashboardQaCase.LIVE)
    @Test fun w26OnlyAnExplicitChatSendDeliversTheReviewedAction() = dashboardTilesCase(DashboardQaCase.SEND)
    @Test fun w26AnotherBotsMatchingFileCannotReplaceTheReviewedOwner() = dashboardTilesCase(DashboardQaCase.OWNER)
    @Test fun w27OnlyTheReviewedJobPausesResumesFailsAndRetries() = dashboardTilesCase(DashboardQaCase.SCHEDULE)
    @Test fun w28RestoreKeepsBothSavedDesignsAndExportsTheRestoredFace() = dashboardTilesCase(DashboardQaCase.RESTORE)
    @Test fun w29PageIconOrderAndBotSpecificIdeasSurviveNavigation() = dashboardTilesCase(DashboardQaCase.PAGES)

    @Volatile private var filesQaGateway: FilesQaGateway? = null

    private fun exerciseFilesQa(scenario: FilesQaCase) {
        val wire = FilesQaGateway(scenario, bot, room, results.toList())
        filesQaGateway = wire
        signIn()
        FilesQaWorkflows(ui, ui.activity, wire, { model }, ::findWorkspace, { restart() }).exercise()
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && mutations.isEmpty())
        assertTrue(requests.none { it == "prompt.submit" || it == "file.attach" || it == "/api/files/upload-stream" })
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
    }

    @Test fun w30FilesQaOlderImageAndUnopenedDocumentKeepTheirSourcesThroughAPinEdit() =
        exerciseFilesQa(FilesQaCase.ARCHIVE)

    @Test fun w30FilesQaResetDuringRefreshKeepsTheLastCompleteIndexUntilRetry() =
        exerciseFilesQa(FilesQaCase.RESCAN)

    @Test fun w31FilesQaChosenRootNestedPreviewAndOtherBotReturnToTheChatFolder() =
        exerciseFilesQa(FilesQaCase.FOLDERS)

    @Test fun w31FilesQaPinnedFolderRejectsTheWrongBotAndRetriesInPlace() =
        exerciseFilesQa(FilesQaCase.OWNERSHIP)

    @Test fun w32FilesQaNestedChangesSeparateBothSidesDeletionAndNonGitFallback() =
        exerciseFilesQa(FilesQaCase.DIFFS)

    @Test fun w32FilesQaMissingStatusStillRevalidatesAChangeBeforeRequestingItsDiff() =
        exerciseFilesQa(FilesQaCase.MOVED)

    @Test fun w32FilesQaPinnedChangesUsesTheOpenChatFolderAndReturnsToItsDraft() =
        exerciseFilesQa(FilesQaCase.PINNED_CHANGES)

    @Test fun w33FilesQaRelativeHeadingReturnsToItsNoteAndRefusesAStaleExcerpt() =
        exerciseFilesQa(FilesQaCase.NOTES)

    @Test fun w33FilesQaTwoSheetsSortFilterCopyAndReviewOnlyTheSavedCell() =
        exerciseFilesQa(FilesQaCase.SHEETS)

    @Test fun w34FilesQaRepeatedPathHidesAcrossRestartForOnlyOneBotAndRestores() =
        exerciseFilesQa(FilesQaCase.HIDE)

    @Test fun w34FilesQaExplicitUnpinAndHideLeaveTheOtherBotsMatchingPinAlone() =
        exerciseFilesQa(FilesQaCase.UNPIN)

    @Test fun w35FilesQaReviewingAPinnedArtifactTargetsTheOriginalIvySessionOnlyAfterConfirmation() =
        exerciseFilesQa(FilesQaCase.REVIEW)

    @Test fun w35FilesQaAskAboutAnOpenReportAppendsOnlyToTheReviewedDraft() =
        exerciseFilesQa(FilesQaCase.ASK)

    @Test fun w35FilesQaReadOnlyReportKeepsItsPreviewWithoutOfferingAsk() =
        exerciseFilesQa(FilesQaCase.LIMITED)

    private fun outputFixture(request: RecordedRequest): MockResponse {
        val base = "/api/plugins/hermes-hq-performance/sessions/room/messages"
        val url = request.requestUrl!!
        if (request.method != "GET" || url.queryParameter("profile") != "default") return MockResponse().setResponseCode(403)
        return when (url.encodedPath) {
            base -> {
                if (url.queryParameter("tool_refs") != "content.v1" || url.queryParameter("projection") != "display.v1")
                    return MockResponse().setResponseCode(400)
                fixture(obj("profile" to "default", "session_id" to "room", "display_messages" to
                    JSONArray(results.toList()).put(obj("row_id" to 18, "role" to "tool",
                        "name" to "Sample layout", "content" to "Read the sample layout",
                        "display_metadata" to obj("tool_result_metadata" to obj("inline_diff" to "-oak\n+brass")),
                        "display_payload_ref" to obj("schema" to "tool.content.v1", "bytes" to sampleOutput.length,
                            "row_id" to 18, "session_id" to "room", "profile" to "default")))))
            }
            "$base/18/content/preview" -> {
                val offset = url.queryParameter("offset")!!.toInt()
                serverOffsets += offset
                check(url.queryParameter("max_chars") == "20000")
                if (outputGone) return MockResponse().setResponseCode(404)
                val next = minOf(offset + 20000, sampleOutput.length)
                fixture(obj("schema" to "tool.preview.v1", "content" to sampleOutput.substring(offset, next),
                    "offset" to offset, "total_chars" to sampleOutput.length,
                    "next_offset" to next.takeIf { it < sampleOutput.length }))
            }
            "$base/18/content" -> fixture(obj("content" to sampleOutput))
            else -> MockResponse().setResponseCode(404)
        }
    }

    @Volatile private var modelQaGateway: ModelQaGateway? = null

    private fun exerciseModelQa(mobile: Boolean = false, workflow: ModelQaWorkflows.() -> Unit) {
        canonical = !mobile
        val wire = ModelQaGateway(server.port, bot, room)
        modelQaGateway = wire
        signIn()
        ModelQaWorkflows(ui, wire, { model }, disk, ::findWorkspace, { restart() }).exercise(workflow)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && payloads.isEmpty() && mutations.isEmpty() && sessionEdits.isEmpty())
        assertTrue(ranCommands.isEmpty() && choices.isEmpty() && instructionWrites.isEmpty())
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
    }

    private fun startModel(app: Application) {
        current.value = ViewModelProvider(store, object : ViewModelProvider.Factory {
            override fun <T : ViewModel> create(modelClass: Class<T>): T = modelClass.cast(HqModel(app, disk, client, client))!!
        })[HqModel::class.java]
        model.foreground(true)
    }

    @After fun cleanup() {
        ui.runOnUiThread { current.value = null; store.clear() }
        ui.unregisterIdlingResource(dueEffects)
        sessionsQaGateway?.destinations?.close()
        prefsQaDocuments.value?.close()
        if (::client.isInitialized) {
            client.dispatcher.cancelAll()
            client.connectionPool.evictAll()
        }
        secondary?.shutdown()
        if (::address.isInitialized) server.shutdown()
        Vault(ui.activity.application).removeAccount(workspace)
        prefsQaGateway?.checkRequests()
        projectFixture?.verify()
        marketQaFixture?.checkRequests()
        voiceQaGateway?.checkRequests()
        chatPrefsQa?.checkRequests()
        assistQaGateway?.checkRequests()
        configQaGateway?.checkRequests()
        modelQaGateway?.checkRequests()
        providerChecks?.verify()
        identityQaGateway?.checkRequests()
        checkinsQa?.checkRequests()
        quickQaGateway?.checkRequests()
        sessionsQaGateway?.checkRequests()
        deliverQaGateway?.checkRequests()
        mailCardsQa?.checkRequests()
        comparisonQa?.checkRequests()
        mobileBrowserFixture?.checkRequests()
        insightsQaGateway?.checkRequests()
        dashboardTilesQa?.gate?.checkRequests()
        hermesJobChecks?.checkRequests()
        viewerQaWire?.checkRequests()
    }

    private fun waitFor(matcher: SemanticsMatcher) {
        try {
            ui.waitUntil(15000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
        } catch (e: ComposeTimeoutException) {
            // Fictional fixture only. Distinguish a missing notice from a different recovery state.
            val labels = ui.onAllNodes(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.Text))
                .fetchSemanticsNodes().flatMap { item ->
                    item.config[androidx.compose.ui.semantics.SemanticsProperties.Text].map { it.text.take(80) }
                }.take(30)
            throw AssertionError("Fixture step ${matcher.description}. Labels: $labels. " + ui.runOnIdle {
                listOf(model.link, model.loginError, model.connectionMessage, model.notice, model.nav.page,
                    "turn=" + model.chat?.runtime, "saves=" + instructionWrites.size, "commands=" + ranCommands.size,
                    requests.toList(), juniper.calls.toList(), juniper.errors.toList()).toString()
            }, e)
        }
    }
    private fun click(matcher: SemanticsMatcher) {
        waitFor(matcher)
        ui.onNode(matcher).performSemanticsAction(SemanticsActions.OnClick)
    }
    private fun fill(label: String, text: String) {
        val field = hasText(label) and hasSetTextAction()
        waitFor(field)
        ui.onNode(field).performTextReplacement(text)
    }
    private fun signIn() {
        if (!ui.runOnIdle { model.credentialsForm }) click(hasText("I have an address"))
        fill("Gateway address", address)
        click(hasText("Continue") and isEnabled())
        fill("Username", "gallery")
        fill("Password", "fictional-example")
        click(hasText("Sign in") and isEnabled())
        click(hasText("Maple"))
        waitFor(hasText("Saved studio note"))
        waitFor(hasTestTag("composer") and isEnabled())
        assertEquals(1, connections.get())
        assertEquals(1, logins.get())
    }

    private fun restart(expectedLogins: Int = 1) {
        val app = ui.activity.application
        ui.runOnIdle { model.foreground(false); current.value = null; store.clear(); store = ViewModelStore() }
        ui.waitForIdle()
        ui.runOnUiThread { startModel(app) }
        ui.waitUntil(15000) { ui.runOnIdle { model.online } }
        if (expectedLogins == 1) click(hasText("Maple"))
        else ui.runOnIdle { model.openBot(model.bots.single()) }
        waitFor(hasTestTag("composer") and isEnabled())
        assertEquals(expectedLogins, logins.get())
        assertTrue(connections.get() >= 2)
    }

    @Test fun c33ChatModelReviewSpeedAndResetStayWithSavedSession() {
        exerciseModelQa { sharedModel() }
    }
    @Test fun c33MobileModelReviewAndResetStayWithSavedSession() {
        exerciseModelQa(mobile = true) { mobileModel() }
    }
    @Test fun s16DefaultReviewAndOverridesStayWithTheExactBotAndChat() = exerciseModelQa { defaultAndOverrides() }
    @Test fun s17FavoritesAndEffortSurviveRestartWithASlowCatalog() = exerciseModelQa { favoritesAndSlowCatalog() }
    @Test fun s17SavedSpeedIsOfferedAfterReadbackAndRequiresASeparateConfirmation() = exerciseModelQa { restoreSpeed() }
    @Test fun s18AutomaticWindowsAndReviewedLimitsFollowEachBot() = exerciseModelQa { contextLimits() }
    @Test fun s18WrongBotAndRevisedWindowKeepTheOriginalDraft() = exerciseModelQa { contextConflict() }
    @Test fun s19ReorderedFallbacksRecheckAvailabilityAndRetainRouteMetadata() = exerciseModelQa { fallbackChain() }
    @Test fun s20VisionCostConsentExpiresOnBackAndInheritanceFollowsTheMainModel() = exerciseModelQa { visionInheritance() }
    @Test fun s21CopiedMixtureAndItsLegacyMirrorReachTheChatPicker() = exerciseModelQa { mixturePresets() }
    @Test fun s22PinRevisionAndJobOwnerGuardTileModelsAndSchedules() = exerciseModelQa { tileJobs() }
    @Test fun s23UnavailableBackendReturnsToDefaultBeforeChangingLimits() = exerciseModelQa { backendRecovery() }
    @Test fun s24ApplyingAPresetRestoresBothRoutesAndTheOrderedFallback() = exerciseModelQa { savedRoutes() }
    @Test fun s25ConflictedMenuChangesRequireNewReviewAndKeepRequestIds() = exerciseModelQa { revisionedMenu() }
    @Test fun s25MissingRevisionsLeaveTheSharedMenuReadOnly() = exerciseModelQa { unversionedMenus() }
    @Test fun m64PriceComparisonSeparatesUnknownFromZeroAndChecksPlanResets() = exerciseModelQa { compareHeadroom() }
    @Test fun m64ForeignCatalogAndUnavailableModelsCannotReplaceTheChat() = exerciseModelQa { foreignAndBlockedPrices() }

    @Volatile private var taskFixture: LoopbackTasks? = null

    private fun taskCase(scenario: TaskCase, workflow: TaskWorkflows.() -> Unit) {
        canonical = scenario == TaskCase.THREAD || scenario == TaskCase.TEAM
        flagsEnabled = true
        val wire = LoopbackTasks(scenario)
        taskFixture = wire
        signIn()
        ui.runOnIdle { model.savePageActions(PageActions(enabled = true)) }
        val words = "Keep  the gallery draft.\nCheck the blue margin."
        ui.onNodeWithTag("composer").performTextReplacement(words)
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        val account = ui.runOnIdle { checkNotNull(model.api).accountId }
        val original = ui.runOnIdle { checkNotNull(model.selected).key }
        val draft = ui.runOnIdle { model.draft() }
        val pins = ui.runOnIdle { model.savedPins.toList() }
        if (scenario == TaskCase.STALE) {
            findWorkspace("Tasks", "Tasks")
            androidx.test.espresso.Espresso.closeSoftKeyboard()
        } else {
            click(hasTestTag("tab-more"))
            waitFor(hasTestTag("more.directory"))
            val row = hasTestTag("more-row-tasks")
            ui.onNodeWithTag("more.directory").performScrollToNode(row)
            click(row)
        }
        waitFor(hasTestTag("tasks.view") and hasText("Today"))
        TaskWorkflows(ui, wire, model).workflow()
        wire.verify()
        ui.runOnIdle { assertEquals(draft, model.drafts[original]) }
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText(words) and isEnabled())
        waitFor(hasText("Saved studio note"))
        ui.runOnIdle {
            assertEquals(account, model.api?.accountId)
            assertEquals("default", model.api?.profile)
            assertEquals(original, model.selected?.key)
            assertEquals("default", model.selected?.profile)
            assertEquals("room", model.selected?.sid)
            assertEquals(draft, model.draft())
            assertEquals(pins, model.savedPins.toList())
            assertTrue(model.sending.isEmpty() && submitted.isEmpty() && ranCommands.isEmpty())
            assertTrue(requests.none { it == "config.set" || it == "session.create" || it == "session.mutate" })
            assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
            assertEquals(1, logins.get())
        }
        wire.finish(requests.count { it == "prompt.submit" })
    }

    @Test fun w16MoveAndPromoteAStepPreservesTheBotAndOtherSteps() =
        taskCase(TaskCase.STEPS) { stepsBecomeTasks() }

    @Test fun w13SharedTaskKeepsItsOwnerStepAndHistoryAfterReopeningFromAPin() =
        taskCase(TaskCase.ASSIGN) { captureAndAssign() }

    @Test fun w14RenameAndRecolorThenMoveThreeFilteredTasksInManualOrder() =
        taskCase(TaskCase.LISTS) { listsAndTriage() }

    @Test fun w15TimedRepeatReschedulesAndAdvancesItsStartAndReminder() =
        taskCase(TaskCase.TIMING) { timingAndRepeat() }

    @Test fun w16StaleTaskRequiresReviewAndMergesStepsBeforeDuplicatingAndDeleting() =
        taskCase(TaskCase.STALE) { conflictAndCopy() }

    @Test fun w17w18AskFirstKeepsQuietHoursAndOnlyAcceptedIdeasBecomeTasks() =
        taskCase(TaskCase.IDEAS) { suggestionsAndCapture() }

    @Test fun w19TaskAnswerAndLatestFileRevisionUseTheExistingIvyThread() =
        taskCase(TaskCase.THREAD) { replyAndReviewFile() }

    @Test fun w20QuickEntrySavesBothTheParsedScheduleAndTheLiteralWords() =
        taskCase(TaskCase.QUICK) { parsedAndLiteral() }

    @Test fun w21WeekAndOwnerNarrowTheDayAndOverdueTasksKeepTheirTimes() =
        taskCase(TaskCase.WEEK) { weekAndOverdue() }

    @Test fun w22GoalSearchFindsTheLinkedMilestoneAndMetricAfterRestart() =
        taskCase(TaskCase.GOAL) {
            measuredGoal {
                restart()
                findWorkspace("Goals", "Goals")
            }
        }

    @Test fun w23GoalLeadCanProposeAPlanForReviewAndUndoWithoutLosingOtherTasks() =
        taskCase(TaskCase.TEAM) { teamAndPlan { findWorkspace("Tasks", "Tasks") } }

    @Volatile private var connectorFixture: LoopbackConnectors? = null

    private fun connectorCase(scenario: ConnectorCase, workflow: ConnectorWorkflows.() -> Unit) {
        flagsEnabled = true // Maple's chat stays open while the service picker can target Ivy.
        signIn()
        val draft = "Keep the paper exhibit notes here."
        ui.onNodeWithTag("composer").performTextReplacement(draft)
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        val owner = ui.runOnIdle { checkNotNull(model.api).accountId }
        val pins = ui.runOnIdle { model.savedPins.toList() }
        val fixture = LoopbackConnectors(scenario, address)
        connectorFixture = fixture
        if (scenario == ConnectorCase.ACCOUNTS) {
            findWorkspace("Connect Apps", "Connect Apps")
            androidx.test.espresso.Espresso.closeSoftKeyboard()
        } else {
            click(hasTestTag("tab-more"))
            waitFor(hasTestTag("more.directory"))
            val apps = hasTestTag("more-row-connect-apps")
            ui.onNodeWithTag("more.directory").performScrollToNode(apps)
            click(apps)
        }
        ConnectorWorkflows(ui, fixture).workflow()
        fixture.finish()
        fun unchanged() = ui.runOnIdle {
            assertEquals(owner, model.api?.accountId)
            assertEquals("default", model.api?.profile)
            assertEquals("default", model.selected?.profile)
            assertEquals("room", model.selected?.sid)
            assertEquals(pins, model.savedPins.toList())
            assertEquals(draft, model.draft().text)
            assertTrue(submitted.isEmpty() && ranCommands.isEmpty())
            assertTrue(requests.none { it.startsWith("/fixture/") || it == "prompt.submit" || it == "config.set" })
            assertEquals(1, logins.get())
        }
        unchanged()
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText(draft) and isEnabled())
        waitFor(hasText("Saved studio note"))
        unchanged()
        fixture.verify()
    }

    @Test fun webConnectorChecksHeadersDiscoversToolsDisablesAndRemoves() =
        connectorCase(ConnectorCase.WEB) { webServer() }

    @Test fun localConnectorReviewsOnlyFictionalMetadataAndRemovesWithoutProbing() =
        connectorCase(ConnectorCase.LOCAL) { localMetadata() }

    @Test fun connectorToolRulesKeepApprovalAndBlockingSeparateOnIvy() =
        connectorCase(ConnectorCase.RULES) { toolRules(legacy = false) }

    @Test fun connectorDraftCombinesTwoReviewedRulesAndLeavesHiddenToolsAlone() =
        connectorCase(ConnectorCase.BATCH) { toolRules(legacy = false, batch = true) }

    @Test fun olderConnectorGatewayOffersOnlyAllowAndBlockAndPreservesItsIncludeList() =
        connectorCase(ConnectorCase.LEGACY) { toolRules(legacy = true) }

    @Test fun connectorFailureRecoversOnlyOnTheAffectedBot() =
        connectorCase(ConnectorCase.RECOVERY) { failedServer() }

    @Test fun nousRenameAndDisconnectAffectOnlyTheReviewedSharedAccount() =
        connectorCase(ConnectorCase.ACCOUNTS) { namedAccounts() }

    @Test fun nousReadOnlyKeepsHiddenAndOrganizationManagedToolsAndOtherAppsInPlace() =
        connectorCase(ConnectorCase.PRESETS) { readOnlyPreset() }

    @Test fun nousAccessRechecksTheMemberRevisionAndPreservesOrganizationAndOtherAppRules() =
        connectorCase(ConnectorCase.ACCESS) { managedAccess() }


    private fun groupWorkflow(seed: GroupSeed, workflow: GroupDeviceWorkflows.() -> Unit) {
        val rooms = LoopbackGroups(bot, seed)
        groupFixture = rooms
        signIn()
        val account = ui.runOnIdle { model.account!!.key }
        GroupDeviceWorkflows(ui, rooms, ::waitFor, ::click,
            directory = { findWorkspace("Group Chats", "Group Chats") },
            reopen = {
                reopenAccount()
                ui.waitUntil(15_000L) { ui.runOnIdle { model.online } }
            }).exercise(workflow)
        assertEquals(account, ui.runOnIdle { model.account?.key })
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty())
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
    }

    @Test fun c22MutedBotExpiresInAnOpenScreenAcrossATimeChangeAndRestart() {
        val start = timeNow()
        fun advance(ms: Long) = ui.runOnIdle { muteClock.value = MuteClock { start + ms } }
        advance(0)
        signIn()
        click(hasContentDescription("Bot Info"))
        click(hasText("Mute"))
        click(hasText("One hour"))
        waitFor(hasText("Unmute"))
        ui.runOnIdle {
            assertEquals(start + 3_600_000, model.prefs.child("muteUntil").getLong("default"))
            assertFalse(AlertKind.REPLY.enabled(model.prefs, "default"))
            assertFalse(AlertKind.BACKGROUND.enabled(model.prefs, "default"))
            assertTrue(AlertKind.APPROVAL.enabled(model.prefs, "default"))
            assertTrue(AlertKind.INPUT.enabled(model.prefs, "default"))
            assertTrue(AlertKind.REPLY.enabled(model.prefs, "ivy"))
        }
        restart()
        click(hasContentDescription("Bot Info"))
        waitFor(hasText("Unmute"))
        advance(3_599_000)
        waitFor(hasText("Unmute"))
        advance(3_600_000)
        waitFor(hasText("Mute"))
        ui.runOnIdle {
            assertFalse(model.prefs.child("muteUntil").has("default"))
            assertTrue(AlertKind.REPLY.enabled(model.prefs, "default"))
        }
        click(hasText("Mute"))
        click(hasText("Until I unmute"))
        advance(30L * 86_400_000)
        click(hasText("Unmute"))
        waitFor(hasText("Mute"))
        ui.runOnIdle { assertTrue(AlertKind.REPLY.enabled(model.prefs, "default")) }
    }

    @Test fun c22MutedGroupExpiresAfterRestartAndPermanentMuteNeedsUnmute() {
        var now = timeNow()
        fun tick() {
            val instant = now
            ui.runOnIdle { muteClock.value = MuteClock { instant } }
        }
        tick()
        groupWorkflow(GroupSeed.Hosted) { timedMute { now += 3_600_000L; tick() } }
    }

    private fun groupAlerts(muted: Boolean) {
        groupWorkflow(GroupSeed.Hosted) {
            val fixture = checkNotNull(groupFixture)
            val owner = ui.runOnIdle {
                model.set("banners", true)
                model.set("previews", false)
                model.setMute("default", -1)
                model.account!!.key
            }
            var reads = 0
            checkRoomAlerts(muted, broadcast = { room ->
                reads = fixture.calls("groups.log").size
                val payload = obj("broadcast_id" to "late-ivy", "room_ids" to JSONArray(listOf(room)),
                    "text" to "Never use this text as a reply")
                push("groups.changed", payload.copyObject().put("replayed", true), "")
                push("groups.changed", obj("room_ids" to JSONArray(listOf("other-room"))), "")
                push("groups.changed", payload, "")
                push("groups.changed", payload, "")
            }, verify = {
                ui.waitUntil(6000) { ui.runOnIdle { model.roomInbox.settled } }
                assertEquals(reads + 1, fixture.calls("groups.log").size)
                ui.runOnIdle {
                    val peek = model.alerts.peek
                    if (muted) assertNull(peek)
                    else {
                        val delivery = requireNotNull(peek)
                        val target = delivery.target
                        assertEquals(owner, target.accountKey)
                        assertEquals("gw:default/" + fixture.roomId, target.room)
                        assertFalse(target.matches(requireNotNull(model.selected)))
                        assertTrue(delivery.thread.preview.contains("One more proof is ready."))
                        assertFalse(delivery.thread.preview.contains("Never use this text"))
                        assertTrue(target.valid(timeNow()))
                    }
                }
                assertTrue(delivered(owner).none { it.room.isNotEmpty() })
            })
        }
    }

    @Test fun c22AGroupReplyOpensTheExactRoomEvenWhenItsOwnerIsMuted() = groupAlerts(false)
    @Test fun c22MutedGroupDoesNotAnnounceFreshRepliesAndKeepsTheOriginalDraft() = groupAlerts(true)

    @Test fun c24HostedGroupKeepsBothBotsAfterRenameAndSearch() =
        groupWorkflow(GroupSeed.Empty, GroupDeviceWorkflows::createAndRename)

    @Test fun c25HostedGroupRechecksRevisionBeforeReplacingAnUnavailableSeat() =
        groupWorkflow(GroupSeed.FormerProfile, GroupDeviceWorkflows::reviewMembership)

    @Test fun c25MemberChatOpensTheExactBotAndBackRestoresUnsentGroupText() =
        groupWorkflow(GroupSeed.Hosted, GroupDeviceWorkflows::memberChatAndBack)

    @Test fun c29MemberApprovalSettingIsReviewedAndScopedToOneBot() =
        groupWorkflow(GroupSeed.Hosted, GroupDeviceWorkflows::memberApprovals)

    @Test fun c26GroupOrganizationStaysLocalAndDisbandRechecksDraftAndHistory() =
        groupWorkflow(GroupSeed.Hosted, GroupDeviceWorkflows::organizeAndDisband)

    @Test fun c27AppRunGroupReopensWithoutResumingOrReplayingTheMemberTurn() =
        groupWorkflow(GroupSeed.Legacy, GroupDeviceWorkflows::recoverAppRoom)

    @Test fun c28HostedMentionAndStopReachOnlyTheReviewedRound() =
        groupWorkflow(GroupSeed.Hosted, GroupDeviceWorkflows::mentionAndStop)

    @Test fun c29HostedApprovalRechecksRemoteSettlementBeforeContinue() =
        groupWorkflow(GroupSeed.Approvals, GroupDeviceWorkflows::approvalAndContinue)

    @Test fun c30HostedContextKeepsTheReviewedLeadAndRespectsRoutingSupport() =
        groupWorkflow(GroupSeed.Hosted, GroupDeviceWorkflows::contextAndLead)

    private fun providerCase(route: String = "providers", workflow: ProviderWorkflows.() -> Unit) {
        signIn()
        val draft = "Keep the paper samples here."
        ui.onNodeWithTag("composer").performTextReplacement(draft)
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        val fixture = LoopbackProviders(address)
        providerChecks = fixture
        val api = ui.runOnIdle {
            model.navigate(route)
            checkNotNull(model.api)
        }
        ProviderWorkflows(ui, fixture, api, route).workflow()
        fixture.verify()
        ui.runOnIdle {
            assertEquals(api.accountId, model.api?.accountId)
            assertEquals("default", model.api?.profile)
            assertEquals("room", model.selected?.sid)
            assertEquals(draft, model.draft().text)
            assertTrue(submitted.isEmpty())
        }
    }

    @Test fun customEndpointDiscoversEditsKeepsItsKeyAndChangesDefault() =
        providerCase { customEndpoint() }

    @Test fun rotationRejectsAStaleIndexAndRemovesOnlyTheExhaustedAccount() =
        providerCase { rotateAccounts() }

    @Test fun providerSignInListStaysOnTheSelectedTabAcrossDelayedReadsAndBack() =
        providerCase { signInWhileSwitchingTabs() }

    @Test fun providerSignInCancelsThenPollsAndSignsOutOnlyTheReviewedAccount() =
        providerCase { providerSignIn() }

    @Test fun environmentValuesStayMaskedAndRevealNeverLeavesTheDevice() =
        providerCase { environmentValues() }

    @Test fun webhookRoutesKeepSkillAndDirectDeliverySeparateThroughRemoval() =
        providerCase("webhooks") { webhookDelivery() }

    @Volatile private var marketQaFixture: MarketQaGateway? = null

    private fun marketQaCase(scenario: MarketQaCase, workflow: MarketQaUi.() -> Unit) {
        flagsEnabled = true
        val fixture = MarketQaGateway(scenario, server.port)
        marketQaFixture = fixture
        signIn()
        val driver = MarketQaUi(ui, fixture, { model }, ::findWorkspace)
        if (scenario == MarketQaCase.CATALOG_SKILL || scenario == MarketQaCase.CATALOG_PLUGIN) {
            MarketQaCatalog.withListings(server.port) {
                try {
                    driver.exercise(workflow)
                } finally {
                    // Dispose Marketplace before restoring the publisher cache, including on failure.
                    ui.runOnUiThread { current.value = null }
                    ui.waitForIdle()
                }
            }
        } else driver.exercise(workflow)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && sessionEdits.isEmpty())
        assertTrue(choices.isEmpty() && instructionWrites.isEmpty() && reactions.isEmpty())
        assertTrue(requests.none { it in setOf("prompt.submit", "session.create", "session.mutate", "config.set", "slash.exec") })
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
    }

    @Test fun w43MessagingRenewsAnExpiredLinkAndConnectsOnlyIvy() =
        marketQaCase(MarketQaCase.TELEGRAM) { telegramExpiry() }

    @Test fun w43TelegramSearchRecoversALostApplyReceiptWithoutResubmitting() =
        marketQaCase(MarketQaCase.LOST_RECEIPT) { telegramMissingReceipt() }

    @Test fun w45MarketplaceFiltersSourcesAndChecksBothCopiesAfterAScanBlock() =
        marketQaCase(MarketQaCase.CATALOG_SKILL) { catalogSkill() }

    @Test fun w45PinnedMarketplaceRejectsChangedCodeBeforeInstallingOnlyForIvy() =
        marketQaCase(MarketQaCase.CATALOG_PLUGIN) { catalogPlugin() }

    @Test fun w46SkillProtectionRequiresReadbackBeforeDisablingAndRemovingIvysCopy() =
        marketQaCase(MarketQaCase.SKILL_LIFECYCLE) { skillProtection() }

    @Test fun w51PluginUpdateBindsExtraPermissionsToTheReviewedVersionAndKeepsSettings() =
        marketQaCase(MarketQaCase.PLUGIN_UPDATE) { pluginUpdate() }

    @Test fun w52SharedDashboardChecksOwnerOnSwitchRetryPinAndDirectSearch() =
        marketQaCase(MarketQaCase.PAGE_OWNERS) { dashboardOwners() }

    @Test fun w52DashboardChecksSelectedBotBeforeEachReviewedChange() =
        marketQaCase(MarketQaCase.PAGE_INTERACTIVE) { dashboardInteraction() }

    @Test fun w52PluginDirectoryFiltersTheOwnersAndRunsAnInstalledDashboard() =
        marketQaCase(MarketQaCase.PAGE_DIRECTORY) { dashboardDirectory() }

    @Test fun w53PinnedGBrainRechecksSourceFiltersRecallAndRecoversAPrivateFact() =
        marketQaCase(MarketQaCase.BRAIN) { knowledge() }

    @Test fun w53GBrainSearchFollowsIvysSessionAndPreservesBothDrafts() =
        marketQaCase(MarketQaCase.BRAIN_IVY) { knowledgeForIvy() }

    @Test fun w53ReadOnlyGatewayShowsItsBannerAndGBrainRetryOnlyReadsStatus() =
        marketQaCase(MarketQaCase.BRAIN_READ_ONLY) { readOnlyKnowledge() }

    private fun beginTelegram() {
        signIn()
        findWorkspace("Telegram", "telegram qr")
        click(hasText("Set up with Telegram") and hasClickAction())
        click(hasText("Start Telegram setup") and hasClickAction())
        click(hasText("Start") and hasAnyAncestor(isDialog()))
        waitFor(hasTestTag("telegram.qr"))
        waitFor(hasTestTag("telegram.time"))
    }

    @Test fun telegramExpiresThenRechecksTheOwnerBeforeEnablingOneChannel() {
        beginTelegram()
        messaging.state = "gone"
        waitFor(hasTestTag("telegram.expired"))
        ui.onNodeWithTag("telegram.qr").assertDoesNotExist()
        click(hasText("Start again") and isEnabled())
        click(hasText("Start") and hasAnyAncestor(isDialog()))
        waitFor(hasTestTag("telegram.qr"))
        messaging.owner = "81"
        messaging.state = "ready"
        val ids = hasText("Allowed Telegram user IDs") and hasSetTextAction()
        waitFor(ids and hasText("81"))
        ui.onNodeWithTag("telegram.qr").assertDoesNotExist()
        ui.onNode(ids).performTextReplacement("91, 81 91")
        click(hasText("Review and enable") and isEnabled())
        waitFor(hasText("Enable Telegram?"))
        assertTrue(messaging.jobs.isEmpty())
        click(hasText("Enable") and hasAnyAncestor(isDialog()))
        waitFor(hasText("Telegram configured.", substring = true))
        assertEquals(2, messaging.starts.get())
        assertEquals(0, messaging.releases.get())
        assertEquals(listOf("91", "81"), messaging.jobs.single().namesOf("allowed_user_ids"))
        assertTrue(messaging.errors.toString(), messaging.errors.isEmpty())
    }

    @Test fun telegramRefusesAChangedOwnerAndRevokesThePendingLinkOnBack() {
        beginTelegram()
        messaging.owner = "902"
        messaging.state = "ready"
        waitFor(hasText("Allowed Telegram user IDs") and hasText("902"))
        click(hasText("Review and enable") and isEnabled())
        waitFor(hasText("Enable Telegram?"))
        messaging.owner = "409"
        click(hasText("Enable") and hasAnyAncestor(isDialog()))
        waitFor(hasText(com.hqbot.android.services.CHANGED, substring = true))
        assertTrue(messaging.jobs.isEmpty())
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        ui.waitUntil(10000) { messaging.releases.get() == 1 }
        waitFor(hasText("Set up with Telegram"))
        assertTrue(messaging.errors.toString(), messaging.errors.isEmpty())
    }

    @Test fun m86ReplacingAnExpiredIntegrationReviewsOnlyTheRestartThatIsNeeded() {
        messaging.editFields = true
        signIn()
        findWorkspace("Telegram", "telegram qr")
        fun action(label: String) = hasText(label) and hasClickAction() and isEnabled()
        fun field(index: Int) {
            val verb = if (index == 1) "Set" else "Replace"
            click(action("Telegram login"))
            click(action("$verb value"))
            waitFor(hasText("$verb Telegram login?"))
            val save = hasAnyAncestor(isDialog()) and hasText("Save")
            ui.onNode(save).assertIsNotEnabled()
            fillProtectedSample("Telegram login", "paper-stamp-$index")
            click(save and isEnabled())
            waitFor(hasText(if (index == 2) "Saved. Restart the gateway to apply this change."
                else "Updated Telegram on @default."))
            assertEquals(index, messaging.replacements.get())
            waitFor(action("Telegram login") and hasText("Configured"))
            ui.onNode(hasText("paper-stamp-", substring = true)).assertDoesNotExist()
        }
        fun probe() {
            click(action("Test connection"))
            waitFor(hasText("Test Telegram?"))
            click(hasAnyAncestor(isDialog()) and hasText("Test"))
        }
        field(1)
        ui.onNode(action("Gateway maintenance")).assertDoesNotExist()
        probe()
        waitFor(hasText("The test failed. Review the channel configuration and gateway status."))
        ui.onNode(hasText("paper-stamp-", substring = true)).assertDoesNotExist()
        field(2)
        waitFor(action("Gateway maintenance"))
        probe()
        waitFor(hasText("The connection test passed."))
        ui.onNode(action("Gateway maintenance")).assertExists()
        field(3)
        ui.onNode(action("Gateway maintenance")).assertDoesNotExist()
        assertEquals(2, messaging.probes.get())
        assertTrue(messaging.errors.toString(), messaging.errors.isEmpty())
    }

    @Test fun w43MismatchedTelegramReceiptDoesNotReportTheReviewedBotAsLinked() {
        beginTelegram()
        messaging.returnedBot = "OtherPaperBot"
        messaging.owner = "902"
        messaging.state = "ready"
        waitFor(hasText("Allowed Telegram user IDs") and hasText("902"))
        click(hasText("Review and enable"))
        click(hasText("Enable") and hasAnyAncestor(isDialog()))
        waitFor(hasText(com.hqbot.android.services.UNCONFIRMED))
        ui.onNode(hasText("Telegram configured.", substring = true)).assertDoesNotExist()
        waitFor(hasText("Return to channel"))
        ui.onNode(hasText("Review and enable")).assertDoesNotExist()
        assertEquals(1, messaging.jobs.size)
        assertEquals(0, messaging.releases.get())
    }

    @Test fun m87ChangedRequestFromAnotherClientNeverApprovesTheReplacement() {
        signIn()
        findWorkspace("Pairing requests", "paired users")
        val person = hasText("Casey Lake") and hasClickAction()
        click(person and hasText("Approve"))
        waitFor(hasText("Approve Casey Lake?"))
        messaging.requestId = "new-request"
        click(hasText("Approve") and hasAnyAncestor(isDialog()))
        waitFor(hasText(com.hqbot.android.services.CHANGED))
        assertTrue(messaging.access.isEmpty())
        messaging.paired = "approved"
        click(hasContentDescription("Refresh page") and hasClickAction())
        waitFor(person and hasText("Revoke"))
        click(person and hasText("Revoke"))
        waitFor(hasText("Revoke Casey Lake?"))
        messaging.paired = "revoked"
        click(hasText("Revoke") and hasAnyAncestor(isDialog()))
        waitFor(hasText(com.hqbot.android.services.CHANGED))
        assertTrue(messaging.access.isEmpty())
        assertTrue(messaging.errors.isEmpty())
    }

    @Test fun pairingApprovalAndRevocationFollowTheReviewedIdentity() {
        signIn()
        findWorkspace("Pairing requests", "paired users")
        val person = hasText("Casey Lake") and hasClickAction()
        click(person and hasText("Approve"))
        assertTrue(messaging.access.isEmpty())
        click(hasText("Approve") and hasAnyAncestor(isDialog()))
        waitFor(hasText("Access approved."))
        click(person and hasText("Revoke"))
        assertEquals(listOf("approved"), messaging.access.toList())
        click(hasText("Revoke") and hasAnyAncestor(isDialog()))
        waitFor(hasText("Access revoked."))
        assertEquals(listOf("approved", "revoked"), messaging.access.toList())
        waitFor(hasText("Lee Willow") and hasText("Revoke"))
        ui.onNode(person).assertDoesNotExist()
        assertTrue(messaging.errors.toString(), messaging.errors.isEmpty())
    }

    @Test fun leavingSetupScannerRetainsTheAddressAndNeverStartsASignIn() {
        click(hasText("I have an address"))
        fill("Gateway address", address)
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        for (action in listOf("manual", "close")) {
            click(hasText("Scan QR code") and isEnabled())
            waitFor(hasTestTag("setup-scanner.dialog"))
            click(hasTestTag("setup-scanner." + action) and isEnabled())
            waitFor(hasText("Gateway address") and hasText(address))
            ui.onNodeWithTag("setup-scanner.dialog").assertDoesNotExist()
        }
        assertTrue(juniper.calls.isEmpty())
        assertEquals(0, server.requestCount)
    }

    @Test fun pastedPairingMessageWaitsForReviewAndUsesOnlyItsOwnGateway() {
        click(hasText("I have an address"))
        val code = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(
            obj("url" to "$address/claw", "token" to "fictional-studio").toString().toByteArray())
        val text = "Copied from the gallery\nSetup code: oc-pair://$code\nMore at https://elsewhere.invalid/"
        val clipboard = ui.activity.getSystemService(android.content.ClipboardManager::class.java)
        val fixture = androidx.test.platform.app.InstrumentationRegistry.getArguments().getString("fixtureClipboard") == "true"
        fun paste() {
            if (fixture) {
                ui.runOnIdle { clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Studio", text)) }
                click(hasText("Paste") and hasClickAction())
            } else fill("Gateway address", text)
            waitFor(hasText(gatewayAddress("$address/claw", true)))
            ui.onAllNodes(hasText(code, substring = true), useUnmergedTree = true).assertCountEquals(0)
            ui.onAllNodes(hasText("fictional-studio", substring = true), useUnmergedTree = true).assertCountEquals(0)
            assertEquals(0, juniper.enrollments.get())
            assertTrue(juniper.calls.isEmpty())
            assertEquals(0, server.requestCount)
        }
        try {
            paste()
            click(hasText("Use a different code"))
            waitFor(hasText("Setup code") and hasSetTextAction() and hasText(""))
            paste()
            click(hasText("Connect") and hasClickAction() and isEnabled())
            click(hasText("Juniper") and hasClickAction())
            waitFor(hasText("Review the studio brief"))
            assertEquals(1, juniper.enrollments.get())
            assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        } finally {
            if (fixture && android.os.Build.VERSION.SDK_INT >= 28) clipboard.clearPrimaryClip()
        }
    }

    @Test fun m01AnOlderDashboardCanBeUpdatedWithoutReenteringItsAddress() {
        oldDashboard = true
        click(hasText("I have an address"))
        fill("Gateway address", address)
        click(hasText("Continue") and isEnabled())
        waitFor(hasText(GATEWAY_UPDATE_NEEDED))
        click(hasText("How to update Hermes"))
        waitFor(hasTestTag("setup.update"))
        assertEquals(0, logins.get())
        assertEquals(0, connections.get())
        assertTrue(ui.runOnIdle { model.accounts.isEmpty() })
        val requests = server.requestCount
        oldDashboard = false
        click(hasText("Return to sign-in"))
        waitFor(hasText("Gateway address") and hasText(address))
        assertEquals(requests, server.requestCount)
        click(hasText("Continue") and isEnabled())
        fill("Username", "gallery")
        fill("Password", "fictional-example")
        click(hasText("Sign in") and isEnabled())
        click(hasText("Maple"))
        waitFor(hasText("Saved studio note"))
        waitFor(hasTestTag("composer") and isEnabled())
        assertEquals(1, logins.get())
        assertEquals(1, connections.get())
    }

    @Test fun changingAddressOrHidingAccessRemovesAllPreviouslyEnteredCredentials() {
        click(hasText("Advanced setup · Cloud, SSH & more"))
        click(hasText("Behind Cloudflare Access"))
        fill("Gateway address", "gallery.example.com")
        fill("Access client ID", "example")
        fill("Access client secret", "previous")
        fill("Gateway address", address)
        for (label in listOf("Access client ID", "Access client secret")) {
            waitFor(hasText(label) and hasSetTextAction() and hasText(""))
            fill(label, "sample")
        }
        click(hasText("Hide Cloudflare Access"))
        click(hasText("Cloudflare Access"))
        for (label in listOf("Access client ID", "Access client secret"))
            waitFor(hasText(label) and hasSetTextAction() and hasText(""))
        assertEquals(0, server.requestCount)
    }

    private fun openClaw() {
        click(hasText("Connect to OpenClaw"))
        fill("Gateway address", "$address/claw")
        fill("Gateway token", "fictional-studio")
        click(hasText("Connect") and hasClickAction() and isEnabled())
        click(hasText("Juniper") and hasClickAction())
        waitFor(hasText("Review the studio brief"))
        waitFor(hasTestTag("composer") and isEnabled())
        assertEquals(Engine.OPENCLAW, ui.runOnIdle { model.engine })
        assertEquals(1, juniper.enrollments.get())
        assertEquals(1, juniper.identities.distinct().size)
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    private fun reopenAccount() {
        val app = ui.activity.application
        ui.runOnIdle {
            model.foreground(false)
            current.value = null
            store.clear()
            store = ViewModelStore()
        }
        ui.waitForIdle()
        ui.runOnUiThread { startModel(app) }
    }

    @Volatile private var terminalGateway: TerminalLoopback? = null

    private fun terminalFixture(): TerminalLoopback {
        val server = TerminalLoopback()
        terminalGateway = server
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep the studio list")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        return server
    }

    @Test fun m59TerminalChoiceIsLocalAndCanBeWithdrawnWithoutOpeningAShell() {
        val wire = terminalFixture()
        findWorkspace("Terminal", "command line")
        click(hasText("Not now"))
        ui.runOnIdle { assertFalse(model.prefs.has(TERMINAL_PREFS)) }
        findWorkspace("Terminal", "Terminal")
        click(hasText("Turn on") and hasClickAction())
        click(hasText("Remove Terminal access"))
        click(hasText("Cancel"))
        click(hasText("Remove Terminal access"))
        click(hasText("Remove access"))
        waitFor(hasText("Not now"))
        ui.runOnIdle { assertFalse(model.prefs.has(TERMINAL_PREFS)) }
        assertTrue(wire.openings.isEmpty() && wire.failures.isEmpty())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty())
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText("Keep the studio list"))
    }

    @Test fun m60TerminalRestoresSelectedShellAndReviewsMultipleLinesBeforeTyping() {
        val wire = terminalFixture()
        findWorkspace("Terminal", "Terminal")
        click(hasText("Turn on") and hasClickAction())
        click(hasText("Connect to terminal"))
        val input = hasTestTag("terminal.input") and isEnabled()
        waitFor(input)
        val first = wire.openings.single()
        click(hasContentDescription("New shell"))
        waitFor(hasTestTag("terminal.tab.1") and isSelected())
        waitFor(input)
        val second = wire.openings.last()
        assertTrue(first != second)
        click(hasContentDescription("Shell options"))
        ui.onNodeWithTag("terminal.name").performTextReplacement("Artwork")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        click(hasText("Larger"))
        click(hasText("Save") and hasAnyAncestor(isDialog()))
        waitFor(hasText("Artwork") and isSelected())
        val sample = "Sample one\nSample two"
        ui.onNode(input).performTextReplacement(sample)
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        click(hasText("Type") and hasClickAction())
        waitFor(hasTestTag("terminal.review") and hasText(sample))
        click(hasText("Cancel"))
        waitFor(input and hasText(sample))
        assertTrue(wire.inputs.isEmpty())
        click(hasContentDescription("Enter"))
        click(hasTestTag("terminal.confirm"))
        ui.waitUntil(6000) { wire.inputs.isNotEmpty() }
        assertEquals(listOf(second to "Sample one\rSample two\r"), wire.inputs.toList())
        click(hasText("Disconnect"))
        waitFor(hasText("Connect to terminal"))
        restart()
        findWorkspace("Terminal", "Terminal")
        click(hasText("Connect to terminal"))
        waitFor(hasText("Resumed"))
        waitFor(hasText("Artwork") and isSelected())
        assertEquals(listOf(first, second, second), wire.openings.toList())
        click(hasContentDescription("Close shell"))
        click(hasText("End shell"))
        waitFor(hasTestTag("terminal.tab.0") and isSelected())
        waitFor(input)
        ui.waitUntil(6000) { wire.endings.isNotEmpty() }
        assertEquals(listOf(second), wire.endings.toList())
        assertEquals(listOf(first, second, second, first), wire.openings.toList())
        assertTrue(wire.failures.isEmpty() && submitted.isEmpty() && ranCommands.isEmpty())
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText("Keep the studio list"))
        ui.runOnIdle {
            assertFalse("Sample one" in model.prefs.toString())
            assertFalse("Sample two" in model.prefs.toString())
        }
    }

    @Test fun m60TerminalStopsOnBackgroundAndDiscardsThePendingReview() {
        val wire = terminalFixture()
        findWorkspace("Terminal", "Terminal")
        click(hasText("Turn on") and hasClickAction())
        click(hasText("Connect to terminal"))
        val input = hasTestTag("terminal.input") and isEnabled()
        waitFor(input)
        ui.onNode(input).performTextReplacement("Fictional\nWords")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        click(hasContentDescription("Enter"))
        waitFor(hasTestTag("terminal.review"))
        ui.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
        ui.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
        waitFor(hasText("Connect to terminal"))
        ui.onNodeWithTag("terminal.review").assertDoesNotExist()
        ui.onNodeWithTag("terminal.input").assertDoesNotExist()
        click(hasText("Connect to terminal"))
        waitFor(hasText("Resumed"))
        ui.onNode(input).assertTextContains("")
        assertEquals(wire.openings.first(), wire.openings.last())
        assertTrue(wire.inputs.isEmpty() && wire.failures.isEmpty() && ranCommands.isEmpty())
    }

    private fun findWorkspace(label: String, search: String) {
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        ui.waitForIdle()
        click(hasTestTag("tab-more"))
        if (ui.runOnIdle { model.nav.page != "more" }) click(hasTestTag("tab-more"))
        val field = hasTestTag("search-Search pages and settings")
        if (ui.onAllNodes(field).fetchSemanticsNodes().isEmpty()) click(hasContentDescription("Search pages and settings"))
        waitFor(field)
        ui.onNode(field).performTextReplacement(search)
        click(hasText(label) and hasClickAction() and !hasSetTextAction())
    }

    @Test fun openClawStreamsRestoresHistoryAndKeepsTheChatSeparateFromHermes() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("Is the gallery ready?")
        click(hasTestTag("send") and isEnabled())
        waitFor(hasTestTag("bubble-assistant"))
        ui.waitUntil(8_000L) { ui.runOnIdle { model.chat?.running == false } }
        fun assertAnswer() = ui.runOnIdle {
            val reply = model.chat!!.rows.single { it.role == "assistant" }
            assertEquals("Ready for the gallery", reply.text)
            assertFalse(reply.partial)
        }
        assertAnswer()
        ui.onNodeWithTag("composer").performTextReplacement("Leave just this note")
        val owner = ui.runOnIdle { model.account!!.key }
        reopenAccount()
        ui.waitUntil(15_000L) { ui.runOnIdle { model.online } }
        ui.runOnIdle { model.openBot(model.bots.single()) }
        waitFor(hasTestTag("composer") and hasText("Leave just this note"))
        waitFor(hasTestTag("bubble-assistant"))
        assertAnswer()
        val grant = requireNotNull(disk.read("$owner/login"))
        assertFalse(grant.has("token"))
        assertFalse(grant.namesOf("scopes").contains("operator.admin"))
        assertEquals(1, juniper.enrollments.get())
        assertEquals(listOf("Is the gallery ready?"), juniper.sent.toList())
        assertEquals(1, juniper.identities.distinct().size)
        ui.runOnIdle { model.openLogin() }
        signIn()
        assertEquals(Engine.HERMES, ui.runOnIdle { model.engine })
        assertEquals("", ui.runOnIdle { model.draft().text })
        ui.runOnIdle { model.switch(model.accounts.single { it.key == owner }) }
        ui.waitUntil(15_000L) { ui.runOnIdle { model.online && model.account?.key == owner } }
        ui.runOnIdle { model.openBot(model.bots.single()) }
        waitFor(hasTestTag("composer") and hasText("Leave just this note"))
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun openClawWebSearchRequiresFreshReviewAndLosesAdminOnReconnection() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("Continue this drawing later")
        findWorkspace("Web Search", "search provider")
        click(hasText("Search defaults and testing"))
        fill("Maximum results (1–100)", "5")
        click(hasTestTag("search.review") and isEnabled())
        click(hasText("Cancel"))
        assertEquals(0, juniper.changes.get())
        click(hasTestTag("search.review") and isEnabled())
        click(hasText("Save changes") and isEnabled())
        waitFor(hasText("Web search defaults updated."))
        assertEquals(1, juniper.changes.get())
        assertEquals(5, juniper.limit)
        click(hasText("Reload") and isEnabled())
        fill("Search query", "Gallery opening hours")
        click(hasText("Review search") and isEnabled())
        assertTrue(juniper.searches.isEmpty())
        click(hasText("Run search"))
        waitFor(hasText("Search complete", substring = true))
        ui.onNodeWithText("Do not display test payload").assertDoesNotExist()
        assertEquals(listOf("Gallery opening hours"), juniper.searches.toList())
        juniper.admin = false
        reopenAccount()
        ui.waitUntil(15_000L) { ui.runOnIdle { model.online } }
        ui.runOnIdle { model.openBot(model.bots.single()) }
        waitFor(hasTestTag("composer") and hasText("Continue this drawing later"))
        findWorkspace("Web Search", "search provider")
        click(hasText("Test search"))
        waitFor(hasText("Review search"))
        ui.onNodeWithTag("search.review").assertDoesNotExist()
        assertEquals(1, juniper.changes.get())
        assertTrue(juniper.sent.isEmpty())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun openClawCaretakerAnswersAndRejoinsIndependentlyOfAgentChat() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("The walnut sample")
        findWorkspace("Ask OpenClaw", "custodian")
        click(hasText("New session") and isEnabled())
        click(hasText("Lighting guide") and hasClickAction())
        waitFor(hasText("Value sent to the gateway\nlighting"))
        assertTrue(juniper.caretakerMessages.isEmpty())
        click(hasText("Send to OpenClaw") and hasClickAction())
        waitFor(hasText("The guide is ready."))
        assertEquals(listOf("lighting"), juniper.caretakerMessages.toList())
        assertEquals(3, juniper.caretakerSessions.size)
        click(hasText("History & changes") and hasClickAction())
        waitFor(hasText("Try the lighting guide."))
        ui.onNodeWithText("Covered private example").assertDoesNotExist()
        findWorkspace("Ask OpenClaw", "custodian")
        click(hasText("Gallery help") and hasClickAction())
        waitFor(hasText("The guide is ready."))
        assertEquals(4, juniper.caretakerSessions.size)
        assertEquals(1, juniper.caretakerSessions.distinct().size)
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText("The walnut sample"))
        assertTrue(juniper.sent.isEmpty())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun openClawCatalogConfirmsTheSelectedAgentVersionAndInspectsAPlugin() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("After the catalog")
        findWorkspace("Skills", "clawhub")
        click(hasText("ClawHub") and hasClickAction())
        click(hasText("Sound map") and hasClickAction())
        waitFor(hasText("juniper’s workspace"))
        val details = ui.onNodeWithTag("catalog.details")
        val version = hasText("1.3.0") and hasClickAction()
        details.performScrollToNode(version)
        click(version)
        val review = hasText("Review installation") and isEnabled()
        details.performScrollToNode(review)
        click(review)
        waitFor(hasText("Install skill?"))
        assertEquals(0, juniper.installed.get())
        click(hasText("Install") and hasClickAction())
        waitFor(hasText("Installed Sound map", substring = true))
        assertEquals(1, juniper.installed.get())
        findWorkspace("Plugins", "extension catalog")
        click(hasText("Gallery") and hasClickAction())
        waitFor(hasText("All agents on this gateway"))
        assertTrue(juniper.calls.contains("plugins.inspect"))
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText("After the catalog"))
        assertTrue(juniper.sent.isEmpty())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun openClawLiveWorkspaceViewsOnlyTheSelectedOutputAndReleasesTheDisplay() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("Keep this studio note")
        findWorkspace("Live Workspace", "terminals")
        waitFor(hasText("In use", substring = true))
        click(hasText("Terminal 1") and hasClickAction())
        waitFor(hasText("View Terminal 1?"))
        assertFalse("terminal.attach" in juniper.calls)
        click(hasText("View output") and hasClickAction() and hasAnyAncestor(isDialog()))
        waitFor(hasTestTag("claw.terminal.output") and hasText("All samples ready.", substring = true))
        click(hasText("Stop viewing"))
        click(hasText("Browser") and hasClickAction())
        waitFor(hasText("Garden") and hasClickAction())
        click(hasText("Studio plan") and hasClickAction())
        fun inspect() {
            waitFor(hasTestTag("viewer.picture"))
            waitFor(hasTestTag("viewer.control") and hasText("View only"))
            ui.onNodeWithTag("viewer.take").assertDoesNotExist()
        }
        inspect()
        click(hasTestTag("viewer.stop"))
        click(hasText("Desktop") and hasClickAction())
        click(hasText("Gateway host") and hasClickAction())
        inspect()
        ui.waitUntil(5000) { juniper.live.feedback.get() >= 2 }
        click(hasTestTag("viewer.stop"))
        ui.waitUntil(5000) { juniper.live.released.get() == 1 }
        assertEquals(1, juniper.live.observed.get())
        assertEquals(1, juniper.calls.count { it == "terminal.attach" })
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        assertTrue(juniper.sent.isEmpty())
        assertEquals("Keep this studio note", ui.runOnIdle { model.draft().text })
    }

    @Test fun openClawWorkboardUpdatesOnlyTheReviewedCardAndRefreshesTheList() {
        openClaw()
        findWorkspace("Workboard", "kanban")
        click(hasText("Review light samples") and hasClickAction())
        click(hasTestTag("workboard.edit"))
        waitFor(hasTestTag("workboard.title") and hasText("Review light samples"))
        ui.onNodeWithTag("workboard.title").performTextReplacement("Review brass samples")
        click(hasTestTag("workboard.review") and isEnabled())
        waitFor(hasTestTag("workboard.confirm"))
        assertFalse("workboard.cards.update" in juniper.calls)
        click(hasTestTag("workboard.confirm") and isEnabled())
        waitFor(hasText("Card saved."))
        waitFor(hasText("Review brass samples") and hasClickAction())
        click(hasTestTag("workboard.create"))
        waitFor(hasTestTag("workboard.title"))
        ui.onNodeWithTag("workboard.title").performTextReplacement("Prepare a new colour swatch")
        click(hasTestTag("workboard.review") and isEnabled())
        click(hasTestTag("workboard.confirm") and isEnabled())
        waitFor(hasText("Card created."))
        waitFor(hasText("Prepare a new colour swatch") and hasClickAction())
        assertEquals(1, juniper.calls.count { it == "workboard.cards.update" })
        assertEquals(1, juniper.calls.count { it == "workboard.cards.create" })
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        assertTrue(juniper.sent.isEmpty())
    }

    @Test fun openClawMcpRequiresAdministratorReviewAndConfirmsServerReadback() {
        openClaw()
        findWorkspace("MCP Servers", "mcp servers")
        click(hasTestTag("mcp.server.0") and isEnabled())
        click(hasTestTag("mcp.review.ServerState"))
        waitFor(hasTestTag("mcp.acknowledge"))
        ui.onNodeWithTag("mcp.confirm").assertIsNotEnabled()
        assertTrue(juniper.mcpEnabled)
        assertFalse("config.patch" in juniper.calls)
        click(hasTestTag("mcp.acknowledge"))
        click(hasTestTag("mcp.confirm") and isEnabled())
        waitFor(hasText("The gateway confirmed the change."))
        assertFalse(juniper.mcpEnabled)
        assertEquals(7, juniper.limit)
        assertEquals(1, juniper.calls.count { it == "config.patch" })
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        ui.runOnIdle { model.changeReadOnly(checkNotNull(model.account), true) }
        ui.waitUntil(15000) { ui.runOnIdle { model.readOnly && model.online && !model.switching } }
        findWorkspace("MCP Servers", "mcp servers")
        click(hasTestTag("mcp.server.0") and isEnabled())
        waitFor(hasText("This gateway is read-only."))
        waitFor(hasText("Disabled"))
        ui.onNodeWithTag("mcp.review.ServerState").assertDoesNotExist()
        ui.onNodeWithTag("mcp.review.Transport").assertDoesNotExist()
        assertEquals(1, juniper.calls.count { it == "config.patch" })
    }

    @Test fun openClawJobsReviewEachEditAndShowTheSelectedRunTranscript() {
        openClaw()
        click(hasTestTag("tab-openclaw:jobs"))
        waitFor(hasTestTag("cron.directory"))
        ui.onNodeWithTag("cron.directory").performScrollToNode(hasText("Linen samples"))
        click(hasTestTag("cron.job") and hasText("Linen samples"))
        click(hasTestTag("cron.runs") and isEnabled())
        waitFor(hasTestTag("cron.history"))
        click(hasTestTag("cron.runRow") and hasText("Two fabrics in stock."))
        waitFor(hasTestTag("cron.transcript"))
        ui.onNodeWithTag("cron.transcript").performScrollToNode(hasText("Ivory and pearl are available."))
        listOf("cron.history", "cron.details").forEach { tag ->
            ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
            waitFor(hasTestTag(tag))
        }
        fun confirm() {
            waitFor(hasTestTag("cron.confirmation"))
            ui.onNodeWithTag("cron.confirm").assertIsNotEnabled()
            click(hasTestTag("cron.acknowledge"))
            click(hasTestTag("cron.confirm") and isEnabled())
        }
        click(hasText("Pause") and isEnabled())
        assertTrue(juniper.scheduler.updates.isEmpty())
        confirm()
        waitFor(hasText("Automatic runs paused."))
        assertEquals(false, juniper.scheduler.updates.single().get("enabled"))
        click(hasTestTag("cron.edit") and isEnabled())
        waitFor(hasTestTag("cron.name"))
        ui.onNodeWithTag("cron.name").performTextReplacement("Linen inventory")
        click(hasTestTag("cron.review") and isEnabled())
        assertEquals(1, juniper.scheduler.updates.size)
        confirm()
        waitFor(hasText("Job saved."))
        assertEquals("Linen inventory", juniper.scheduler.updates.last().getString("name"))
        assertEquals(2, juniper.calls.count { it == "cron.update" })
        assertEquals(1, juniper.calls.count { it == "cron.history" })
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        assertTrue(juniper.calls.none { it in setOf("cron.run", "cron.remove", "cron.add") })
    }

    @Test fun openClawJobsSearchPreservesQuickEntryAndOpensOnlyAnEditableDraft() {
        openClaw()
        ui.runOnIdle { model.savePageActions(PageActions(enabled = true)) }
        findWorkspace("Jobs", "scheduled cron")
        val draft = "Summarize the sample notes weekdays at 9"
        waitFor(hasTestTag("cron.capture"))
        ui.onNodeWithTag("cron.capture").performTextReplacement(draft)
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        click(hasContentDescription("Search jobs"))
        waitFor(hasTestTag("cron.search"))
        ui.onNodeWithTag("cron.search").performTextReplacement("linen")
        click(hasContentDescription("Cancel search"))
        waitFor(hasTestTag("cron.capture") and hasText(draft))
        click(hasTestTag("cron.capture.action"))
        waitFor(hasTestTag("cron.prompt") and hasText("Summarize the sample notes"))
        assertTrue(juniper.calls.none { it in setOf("cron.add", "cron.run", "cron.update") })
    }

    @Test fun openClawCreatesOnePausedJobFromDirectSearchWithoutRunningIt() {
        openClaw()
        findWorkspace("Jobs", "scheduled cron")
        click(hasTestTag("cron.new") and isEnabled())
        waitFor(hasTestTag("cron.prompt"))
        ui.onNodeWithTag("cron.prompt").performTextReplacement("List the new paper samples")
        ui.onNodeWithTag("cron.name").performTextReplacement("Paper samples")
        click(hasTestTag("cron.review") and isEnabled())
        waitFor(hasTestTag("cron.confirmation"))
        ui.onNodeWithTag("cron.confirm").assertIsNotEnabled()
        assertFalse(juniper.scheduler.created)
        click(hasTestTag("cron.acknowledge"))
        click(hasTestTag("cron.confirm") and isEnabled())
        waitFor(hasText("Job created."))
        assertTrue(juniper.scheduler.created)
        assertEquals(1, juniper.calls.count { it == "cron.add" })
        assertTrue(juniper.calls.none { it in setOf("cron.run", "cron.update", "cron.remove") })
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        assertTrue(juniper.sent.isEmpty())
    }

    @Test fun openClawFollowsAnAccountThemeAndSavingNeedsReviewAndReadback() {
        openClaw()
        findWorkspace("Themes", "desktop look")
        waitFor(hasTestTag("theme.gateway.current") and hasText("Tide", substring = true))
        ui.runOnIdle { assertEquals("oc-claw", model.prefs.activeSkin(model.engine).id) }
        click(hasTestTag("theme.gateway.follow") and isEnabled())
        ui.waitUntil(10000) { ui.runOnIdle {
            model.prefs.optBoolean(FOLLOW_GATEWAY_THEME) && model.prefs.text(CLAW_SKIN) == "oc-tide" &&
                model.prefs.text("theme") == "dark"
        } }
        click(hasContentDescription("Back"))
        val before = juniper.calls.count { it == "themes.list" }
        ui.waitUntil(10000) { juniper.calls.count { it == "themes.list" } > before ||
            ui.runOnIdle { model.nav.page != THEME_PAGE } }
        ui.waitForIdle()
        juniper.changeTheme("rose", "light")
        ui.waitUntil(10000) { ui.runOnIdle { model.prefs.text(CLAW_SKIN) == "oc-rose" } }
        findWorkspace("Themes", "desktop look")
        waitFor(hasTestTag("theme.gateway.follow") and isEnabled())
        val list = ui.onNodeWithTag("themes.list")
        list.performScrollToNode(hasTestTag("theme.oc-dash"))
        click(hasTestTag("theme.oc-dash"))
        ui.runOnIdle { assertFalse(model.prefs.optBoolean(FOLLOW_GATEWAY_THEME)) }
        list.performScrollToNode(hasTestTag("theme.gateway.push"))
        click(hasTestTag("theme.gateway.push") and isEnabled())
        waitFor(hasTestTag("theme.gateway.review"))
        assertEquals("rose", juniper.themeId)
        assertFalse("themes.set" in juniper.calls)
        click(hasTestTag("theme.gateway.confirm") and isEnabled())
        waitFor(hasTestTag("theme.gateway.current") and hasText("Dash", substring = true))
        assertEquals("dash", juniper.themeId)
        assertEquals(1, juniper.calls.count { it == "themes.set" })
        assertTrue(juniper.calls.lastIndexOf("themes.list") > juniper.calls.indexOf("themes.set"))
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun openClawWakeWordChangeRequiresReviewAndReadback() {
        openClaw()
        findWorkspace("Voice & Speech", "speech synthesis")
        click(hasTestTag("voice.wake") and isEnabled())
        waitFor(hasTestTag("voice.wake.input") and hasText("Hello studio"))
        ui.onNodeWithTag("voice.wake.input").performTextReplacement("Hey gallery")
        click(hasTestTag("voice.review") and isEnabled())
        waitFor(hasTestTag("voice.acknowledge"))
        ui.onNodeWithTag("voice.confirm").assertIsNotEnabled()
        assertEquals("Hello studio", juniper.wake)
        click(hasTestTag("voice.acknowledge"))
        click(hasTestTag("voice.confirm") and isEnabled())
        waitFor(hasText("The gateway confirmed the wake words."))
        assertEquals("Hey gallery", juniper.wake)
        assertEquals(1, juniper.calls.count { it == "voicewake.set" })
        assertTrue(juniper.calls.lastIndexOf("voicewake.get") > juniper.calls.indexOf("voicewake.set"))
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun openClawChecksOnlyTheChannelConfirmedByTheUser() {
        openClaw()
        findWorkspace("Channels", "channels")
        click(hasTestTag("channels.row.telegram"))
        click(hasTestTag("channels.check.one") and isEnabled())
        waitFor(hasText("Check this channel?"))
        assertTrue(juniper.checkedChannels.isEmpty())
        click(hasTestTag("channels.confirm"))
        waitFor(hasText("Check finished.", substring = true))
        assertEquals(listOf("telegram"), juniper.checkedChannels.toList())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        assertTrue(juniper.sent.isEmpty())
    }

    @Test fun openClawSystemsAndPortalsStayBoundToTheActiveAgent() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("Inspect the gallery")
        findWorkspace("Systems", "storage backups")
        waitFor(hasText("Studio station"))
        waitFor(hasText("Studio OS"))
        findWorkspace("Portals", "portals")
        waitFor(hasText("Gallery portal") and hasClickAction())
        ui.onNodeWithText("Another agent portal").assertDoesNotExist()
        click(hasText("Gallery portal") and hasClickAction())
        waitFor(hasText("Local sample dashboard"))
        ui.onNodeWithText("fictional-private", substring = true).assertDoesNotExist()
        assertEquals("Inspect the gallery", ui.runOnIdle { model.draft().text })
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        assertTrue(juniper.sent.isEmpty())
    }

    @Test fun openClawAgentFileRequiresANewReviewIfTheGatewayChanged() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("Try a second lamp")
        findWorkspace("Agent Files", "agent files")
        click(hasText("SOUL.md") and hasClickAction())
        click(hasText("Edit file") and isEnabled())
        ui.onNodeWithTag("agent.file.editor").performTextReplacement("Use two short paragraphs.")
        click(hasText("Review changes") and isEnabled())
        waitFor(hasText("Save SOUL.md?"))
        assertEquals(0, juniper.fileChanges.get())
        juniper.identityFile = "Use one short paragraph."
        click(hasText("Save file") and hasClickAction())
        click(hasText("Compare copies"))
        waitFor(hasText("Use one short paragraph."))
        assertEquals(0, juniper.fileChanges.get())
        click(hasText("Review replacement"))
        waitFor(hasText("Replace SOUL.md?"))
        click(hasText("Replace file"))
        waitFor(hasText("Saved SOUL.md."))
        assertEquals("Use two short paragraphs.", juniper.identityFile)
        assertEquals(1, juniper.fileChanges.get())
        androidx.test.espresso.Espresso.pressBack()
        click(hasText("Workspace") and hasClickAction())
        click(hasText("notes") and hasClickAction())
        click(hasText("lamp.md") and hasClickAction())
        waitFor(hasText("Use the bronze lamp."))
        ui.onNodeWithText("Edit file").assertDoesNotExist()
        androidx.test.espresso.Espresso.pressBack()
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText("Try a second lamp"))
        assertTrue(juniper.sent.isEmpty())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    private fun chooseBrass() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("Other chat")
        findWorkspace("Questions", "clarify")
        click(hasText("Which sample finish?") and hasClickAction())
        click(hasText("Matt brass") and hasClickAction())
        click(hasText("Review answers") and isEnabled())
        waitFor(hasText("Submit answers") and hasClickAction())
        assertTrue(juniper.answers.isEmpty())
    }

    @Test fun openClawQuestionsVerifyAndSendOneReviewedChoice() {
        chooseBrass()
        click(hasText("Submit answers") and hasClickAction())
        waitFor(hasText("Answer submitted."))
        waitFor(hasText("No questions are waiting for this Bot."))
        assertEquals(listOf("matte"), juniper.answers.toList())
        assertEquals(2, juniper.calls.count { it == "question.get" })
        assertTrue(juniper.sent.isEmpty())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun aQuestionAnsweredElsewhereCannotBeSubmittedFromTheReview() {
        chooseBrass()
        juniper.answeredElsewhere = true
        click(hasText("Submit answers") and hasClickAction())
        waitFor(hasText("The question changed or expired. No answer was sent."))
        waitFor(hasText("No questions are waiting for this Bot."))
        assertTrue(juniper.answers.isEmpty())
        assertTrue(juniper.sent.isEmpty())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun openClawCardActivityAndLinkedChatShareTheOriginalAgentAndDraft() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("Try the brass finish")
        findWorkspace("Workboard", "kanban")
        click(hasText("Review light samples") and hasClickAction())
        waitFor(hasText("Try the matte sample."))
        click(hasText("Activity") and hasClickAction())
        waitFor(hasText("Moved to Review"))
        ui.onNodeWithText("Private worker output").assertDoesNotExist()
        click(hasText("Session") and hasClickAction())
        waitFor(hasText("Attempt 1"))
        click(hasText("Open linked chat"))
        waitFor(hasTestTag("composer") and hasText("Try the brass finish"))
        ui.runOnIdle {
            assertEquals("juniper", model.selected?.profile)
            assertEquals("agent:juniper:main", model.selected?.sid)
        }
        findWorkspace("Dashboards", "widgets")
        click(hasText("Studio dashboard") and hasClickAction())
        waitFor(hasText("All samples are ready for review."))
        findWorkspace("Meetings", "transcripts")
        click(hasText("Lighting meeting") and hasClickAction())
        waitFor(hasText("Meet near the gallery."))
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
        assertTrue(juniper.sent.isEmpty())
    }

    @Test fun openClawPairingIsBoundToThisDeviceAndOnlyRemovesTheReviewedTablet() {
        openClaw()
        findWorkspace("Devices & Nodes", "pairing")
        val tablet = hasText("Gallery tablet", substring = true) and hasClickAction()
        val desktop = hasText("Studio desktop", substring = true) and hasClickAction()
        waitFor(hasTestTag("devices.search"))
        ui.onNodeWithTag("devices.list").performScrollToNode(desktop)
        click(desktop)
        click(hasTestTag("devices.inspect") and isEnabled())
        waitFor(hasText("Node description"))
        ui.onAllNodesWithText("private diagnostic data", substring = true).assertCountEquals(0)
        assertTrue(juniper.calls.contains("node.describe"))
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("devices.list"))
        ui.onNodeWithTag("devices.list").performScrollToNode(tablet)
        click(tablet)
        click(hasTestTag("devices.review") and isEnabled())
        waitFor(hasTestTag("devices.confirm") and !isEnabled())
        click(hasTestTag("devices.checkTarget"))
        assertEquals(0, juniper.unpaired.get())
        click(hasTestTag("devices.confirm") and isEnabled())
        waitFor(hasText("Device unpaired.", substring = true))
        ui.onAllNodes(tablet).assertCountEquals(0)
        assertEquals(1, juniper.unpaired.get())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun openClawMemoryImportConfirmsOnlyEligibleFilesAndReadsTheirDestination() {
        openClaw()
        ui.onNodeWithTag("composer").performTextReplacement("Keep the studio draft")
        findWorkspace("Memory Import", "migration")
        click(hasText("Juniper", substring = true) and hasText("Current agent") and hasClickAction())
        click(hasText("Paint", substring = true) and hasClickAction())
        waitFor(hasText("Refresh plan"))
        val review = hasText("Review import (1)") and isEnabled()
        ui.onNodeWithTag("memory.import.list").performScrollToNode(review)
        click(review)
        waitFor(hasText("Import selected memory?"))
        click(hasText("Cancel"))
        assertEquals(0, juniper.imports.get())
        click(review)
        click(hasText("Import memory") and isEnabled())
        waitFor(hasText("Import complete"))
        val checkFile = hasText("Check file in destination") and isEnabled()
        ui.onNodeWithTag("memory.import.list").performScrollToNode(checkFile)
        click(checkFile)
        waitFor(hasText("Found in Juniper", substring = true))
        assertEquals(1, juniper.imports.get())
        ui.onAllNodesWithText("A private sample note", substring = true).assertCountEquals(0)
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText("Keep the studio draft"))
        assertTrue(juniper.sent.isEmpty())
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    @Test fun revokedOpenClawGrantNeedsNewSignInAndKeepsTheDeviceIdentity() {
        openClaw()
        val owner = ui.runOnIdle { model.account!! }
        juniper.revoked = true
        reopenAccount()
        ui.waitUntil(15_000L) { ui.runOnIdle { model.link == LinkState.OFFLINE } }
        val count = juniper.identities.size
        assertTrue(count >= 3)
        assertEquals(1, juniper.enrollments.get())
        ui.runOnIdle { model.openLogin(owner) }
        fill("Gateway token", "fictional-studio")
        click(hasText("Connect") and hasClickAction() and isEnabled())
        ui.waitUntil(15_000L) { ui.runOnIdle { model.online && !model.credentialsForm } }
        assertEquals(2, juniper.enrollments.get())
        assertEquals(1, juniper.identities.distinct().size)
        assertEquals(owner.key, ui.runOnIdle { model.accounts.single().key })
        assertTrue(juniper.errors.toString(), juniper.errors.isEmpty())
    }

    private fun prefsQaCase(scenario: PrefsQaCase) {
        val wire = PrefsQaLoopback(server.port, bot)
        prefsQaGateway = wire
        flagsEnabled = true
        if (scenario == PrefsQaCase.FLAGS) {
            for (owner in listOf("default", "ivy")) sharedUnread[owner] = true
        }
        val files = if (scenario.documents) PrefsQaDocuments() else null
        if (files != null) ui.runOnIdle { prefsQaDocuments.value = files }
        signIn()
        val flags = PrefsQaFlags(sharedUnread, sharedPins, lastActive, sessionEdits)
        PrefsQaUi(ui, wire, { model }, disk, ::findWorkspace, { restart() }, ::reopenAccount,
            { offlineLaunch = it }, ::addSecondMaple, flags, files).exercise(scenario)
        assertEquals(if (scenario == PrefsQaCase.ACCOUNTS) 2 else 1, logins.get())
        assertEquals(if (scenario == PrefsQaCase.FLAGS) 2 else 0, sessionEdits.size)
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && mutations.isEmpty() && choices.isEmpty())
        assertTrue(requests.none { it in setOf("prompt.submit", "session.create", "session.mutate",
            "config.set", "slash.exec", "file.attach", "approval.respond", "clarify.respond") })
    }

    @Test fun offlineFlagsRecheckActivityAndSyncAcrossRestartsWithoutClearingNewReplies() {
        flagsEnabled = true
        for (bot in listOf("default", "ivy")) sharedUnread[bot] = true
        signIn()
        fun side(bot: String) = model.threads.single { it.sid == "side" && it.profile == bot }
        val app = ui.activity.application
        fun offlineRestart() {
            offlineLaunch = true
            ui.runOnIdle { model.foreground(false); current.value = null; store.clear(); store = ViewModelStore() }
            ui.waitForIdle()
            ui.runOnUiThread { startModel(app) }
            ui.waitUntil(15000) { ui.runOnIdle { model.link == LinkState.OFFLINE } }
        }
        offlineRestart()
        ui.runOnIdle {
            model.markRead(listOf(side("default"), side("ivy")), false)
            model.pinChat(side("ivy"), true)
            assertTrue(model.isPinned(side("ivy")))
            assertFalse(model.isPinned(side("default")))
            assertEquals(3, model.prefs.child(OFFLINE_FLAGS).length())
        }
        assertTrue(sessionEdits.isEmpty())
        offlineRestart()
        ui.runOnIdle {
            assertEquals(3, model.prefs.child(OFFLINE_FLAGS).length())
            assertFalse(side("default").unread)
            assertFalse(side("ivy").unread)
            assertTrue(model.isPinned(side("ivy")))
        }
        // A new reply arrived on the other Bot while this phone was offline.
        lastActive["default"] = 1800000240L
        offlineLaunch = false
        ui.runOnIdle { model.refresh() }
        ui.waitUntil(20000) { ui.runOnIdle {
            model.online && model.prefs.child(OFFLINE_FLAGS).length() == 0 &&
                !side("ivy").unread && side("ivy").pinned && side("default").unread
        } }
        assertEquals(2, sessionEdits.size)
        assertTrue(sessionEdits.all { it.text("profile") == "ivy" })
        assertTrue(sharedUnread["default"] == true)
        assertTrue(sharedUnread["ivy"] == false)
        assertTrue(sharedPins["ivy"] == true)
        // Another device changes the flags after Android’s acknowledgement.
        sharedUnread["ivy"] = true
        sharedPins["ivy"] = false
        ui.runOnIdle { model.refresh() }
        ui.waitUntil(15000) { ui.runOnIdle { side("ivy").unread && !model.isPinned(side("ivy")) } }
        assertEquals(2, sessionEdits.size)
        assertTrue(submitted.isEmpty())
    }

    @Test fun m11PrefsQaOfflineReadAndPinRespectNewerRepliesAndMatchingChatIds() = prefsQaCase(PrefsQaCase.FLAGS)
    @Test fun m11PrefsQaConcurrentBotPinsAndHiddenPathsKeepBothRestores() = prefsQaCase(PrefsQaCase.ORDER)

    @Test fun chatFlagsAndArchiveStayBoundToTheExactBotAcrossRestart() {
        flagsEnabled = true
        signIn()
        fun side(profile: String) = model.threads.single { it.sid == "side" && it.profile == profile }
        ui.runOnIdle {
            model.set("pinnedLook", "rows")
            model.set("chatsUnder", "pinned")
            model.setScoped("chatsUnderBots", "ivy", "recent:2")
            model.pinChat(side("ivy"), true)
        }
        ui.waitUntil(15000) { sharedPins["ivy"] == true && ui.runOnIdle { !model.changing } }
        ui.runOnIdle { model.markRead(listOf(side("default")), true) }
        ui.waitUntil(15000) { sharedUnread["default"] == true }
        restart()
        ui.runOnIdle {
            assertEquals("rows", model.prefs.text("pinnedLook"))
            assertEquals(ChatsUnder.TWO, ChatsUnder.forBot(model.prefs, "ivy"))
            assertEquals(ChatsUnder.PINNED, ChatsUnder.forBot(model.prefs, "default"))
            assertTrue(model.isPinned(side("ivy")))
            assertFalse(model.isPinned(side("default")))
            assertTrue(side("default").unread)
            assertFalse(side("ivy").unread)
            model.markRead(model.threads.filter { it.unread }, false)
        }
        ui.waitUntil(10000) { sharedUnread["default"] == false }
        click(hasTestTag("tab-sessions"))
        click(hasContentDescription("Filter and Sort"))
        click(hasText("Archived"))
        click(hasText("Older sketches"))
        click(hasText("Restore"))
        ui.waitUntil(10000) { !archived && ui.runOnIdle { !model.changing } }
        assertEquals(listOf("ivy", "default", "default", "ivy"), sessionEdits.map { it.text("profile") })
        assertTrue(sharedPins["ivy"] == true)
        assertTrue(submitted.isEmpty())
    }

    @Volatile private var projectFixture: LoopbackProjects? = null

    private fun projectCase(scenario: ProjectCase) {
        val fixture = LoopbackProjects(scenario, bot, room)
        projectFixture = fixture
        signIn()
        ProjectWorkflows(ui, ui.runOnIdle { model }, fixture).exercise(::findWorkspace)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && sessionEdits.isEmpty())
    }

    @Test fun w36ProjectSearchKeepsIdenticalIdsInDifferentFoldersSeparate() =
        projectCase(ProjectCase.OWNERS)

    @Test fun w36ProjectDirectoryReopensTheSameBotAfterSelectingItsNeighbour() =
        projectCase(ProjectCase.DIRECTORY)

    @Test fun w36ProjectDefaultsRecheckConflictsAndStartWithTheChosenBot() =
        projectCase(ProjectCase.DEFAULTS)

    @Test fun w36ProjectPinAndScopedSearchDistinguishTheSameChatIdOnTwoBots() =
        projectCase(ProjectCase.PINS)

    @Test fun w36ProjectLookFromSearchRebasesTheSavedSymbolAndResetsOnlyItsOwnFields() =
        projectCase(ProjectCase.LOOK)

    @Test fun w36ProjectFolderPickerRechecksTheProjectBeforeChangingPrimary() =
        projectCase(ProjectCase.FOLDERS)

    @Test fun w37ProjectRepositoryReadsWorktreesAndRefusesAStaleLink() =
        projectCase(ProjectCase.REPOSITORY)

    @Test fun w37ProjectFailedCheckInspectsDiffAndStagesOnlyTheReviewedFix() =
        projectCase(ProjectCase.CHECKS)

    @Test fun w37ProjectMergeDraftWaitsForReportedMergeBeforeMovingToDone() =
        projectCase(ProjectCase.MERGE)

    @Test fun w37ProjectRejectsWrongBotReviewAndReversesOnlyTheHqClosedMark() =
        projectCase(ProjectCase.MARK)

    @Volatile private var comparisonQa: LoopbackComparisons? = null

    private fun comparisonQaCase(scenario: ComparisonQaCase) {
        val wire = LoopbackComparisons(scenario, server.port, bot, room)
        comparisonQa = wire
        canonical = scenario == ComparisonQaCase.SEND || scenario.direct
        if (!scenario.sample) signIn()
        ComparisonQaChat(ui, wire, { model }, disk, { restart() }).exerciseComparisons()
        assertEquals(if (scenario.sample) 0 else 1, logins.get())
        val sends = scenario == ComparisonQaCase.SEND || scenario.direct && scenario != ComparisonQaCase.PRICE_CHANGE
        assertEquals(if (sends) 1 else 0, requests.count { it == "prompt.submit" })
        assertTrue(submitted.isEmpty() && payloads.isEmpty()) // No fallback to the generic prompt handler.
        assertTrue(ranCommands.isEmpty() && choices.isEmpty() && mutations.isEmpty() && sessionEdits.isEmpty())
        if (scenario.sample) assertTrue(requests.isEmpty() && connections.get() == 0)
    }

    @Test fun w56DirectAlertReviewPreservesDraftAndSendsOnlyOnce() = comparisonQaCase(ComparisonQaCase.WATCH)
    @Test fun w57ExplicitOrderApprovalIsScopedToTheExactItemizedTotal() = comparisonQaCase(ComparisonQaCase.PAY)
    @Test fun w57DecliningDoesNotAuthorizeOrRepeatAnOrder() = comparisonQaCase(ComparisonQaCase.DECLINE)
    @Test fun w57OrderChangedOnAnotherClientInvalidatesTheFinalDecision() = comparisonQaCase(ComparisonQaCase.PRICE_CHANGE)
    @Test fun w58ReviewedFareAlertUsesTheSelectedItinerary() = comparisonQaCase(ComparisonQaCase.FARE)
    @Test fun w59ReviewedRateAlertUsesTheSelectedStay() = comparisonQaCase(ComparisonQaCase.RATE)

    @Test fun w56ComparisonQaPricePurchaseAndStockDraftsUseOnlyTheEligibleProducts() =
        comparisonQaCase(ComparisonQaCase.PRODUCTS)

    @Test fun w56ComparisonQaRefusedHistoryRecoversWithOneStreamedCatalogInTheRightChat() =
        comparisonQaCase(ComparisonQaCase.STREAM)

    @Test fun w56ComparisonQaOnlyExplicitSendDeliversOneReviewedPriceQuestion() =
        comparisonQaCase(ComparisonQaCase.SEND)

    @Test fun w56ComparisonQaSampleOnlyProductGalleryEnlargesAndReturnsToTheSameImage() =
        comparisonQaCase(ComparisonQaCase.PRODUCT_GALLERY)

    @Test fun w57ComparisonQaOrderLineAndTotalPrecedeOneCancellationDraft() =
        comparisonQaCase(ComparisonQaCase.CANCEL)

    @Test fun w57ComparisonQaSeparateOrderDraftsApprovalStepsOnceWithoutCheckout() =
        comparisonQaCase(ComparisonQaCase.APPROVAL)

    @Test fun w57ComparisonQaAnOlderReviewCannotWriteAfterTheTranscriptChanges() =
        comparisonQaCase(ComparisonQaCase.STALE)

    @Test fun w57ComparisonQaExpiredAndInconsistentOrdersRequireANewQuote() =
        comparisonQaCase(ComparisonQaCase.TOTAL)

    @Test fun w57ComparisonQaMatchingOrderAndSessionIdsDoNotShareDecisionsBetweenBots() =
        comparisonQaCase(ComparisonQaCase.OWNERS)

    @Test fun w58ComparisonQaConnectionFareRulesAndSwitchReviewNameBothItineraries() =
        comparisonQaCase(ComparisonQaCase.FLIGHTS)

    @Test fun w59ComparisonQaStayTotalLocationNightlyWatchAndPropertySwitchStayInChat() =
        comparisonQaCase(ComparisonQaCase.HOTELS)

    @Test fun w59ComparisonQaSampleOnlyHotelGalleryPagesBothWaysAndKeepsTheDraft() =
        comparisonQaCase(ComparisonQaCase.HOTEL_GALLERY)

    @Volatile private var insightsQaGateway: InsightsQaGateway? = null

    private fun exerciseInsightsQa(scenario: InsightsQaCase) {
        val gateway = InsightsQaGateway(scenario, server.port, bot, room)
        insightsQaGateway = gateway
        signIn()
        InsightsQaFlows(ui, gateway, { model }, ::findWorkspace).exercise()
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && mutations.isEmpty() && sessionEdits.isEmpty())
        assertTrue(requests.none { it in setOf("prompt.submit", "session.create", "session.mutate",
            "config.set", "profiles.configure", "slash.exec", "file.attach", "approval.respond") })
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
        gateway.settled()
    }

    @Test fun w38InsightsQaLiveHelpersPollBothBotsAndRestoreParentChat() =
        exerciseInsightsQa(InsightsQaCase.LIVE)

    @Test fun w38InsightsQaSearchRunExpandHelperAndRefreshItsCompletion() =
        exerciseInsightsQa(InsightsQaCase.RUNS)

    @Test fun w38InsightsQaIvyRetriesOnlyTheSelectedRunAndReturnsToHerDraft() =
        exerciseInsightsQa(InsightsQaCase.RUN_RETRY)

    @Test fun w39InsightsQaIvyChecksHealthLogsAndRestartThenVerifiesReconnection() =
        exerciseInsightsQa(InsightsQaCase.RESTART)

    @Test fun w39InsightsQaActiveWorkBlocksRestartAndAnOldExitCannotConfirmTheNewRequest() =
        exerciseInsightsQa(InsightsQaCase.RESTART_RECOVERY)

    @Test fun w39InsightsQaChangedTargetRequiresNewReviewAndMatchingVersionReadback() =
        exerciseInsightsQa(InsightsQaCase.UPDATE)

    @Test fun w40InsightsQaCombinedDailyTotalsAndDifferentPeaksForAllPeriods() =
        exerciseInsightsQa(InsightsQaCase.USAGE)

    @Test fun w40InsightsQaWrongBotAndPeriodRecoverThroughPartialAndFullReports() =
        exerciseInsightsQa(InsightsQaCase.PARTIAL)

    @Test fun w41InsightsQaMapListSkillUsageAndRelatedMemoryKeepThePinnedPage() =
        exerciseInsightsQa(InsightsQaCase.STARS)

    @Test fun w41InsightsQaIvyRecoversTheGraphAndRereadsTheSelectedEntry() =
        exerciseInsightsQa(InsightsQaCase.STAR_RETRY)

    @Test fun w42InsightsQaClaudePreviewCancellationAndReopeningUseOneMapleChat() =
        exerciseInsightsQa(InsightsQaCase.CLAUDE)

    @Test fun w42InsightsQaCodexFolderSearchAndReopeningUseOneIvyChat() =
        exerciseInsightsQa(InsightsQaCase.CODEX)

    @Test fun w42InsightsQaMissingImportReceiptChecksThePreviewWithoutCopyingAgain() =
        exerciseInsightsQa(InsightsQaCase.IMPORT_RECOVERY)

    @Test fun instructionsSurviveRestartAndRequireReviewIfGatewayChanged() {
        signIn()
        val owner = ui.runOnIdle { model.account!!.key }
        val recovery = owner + "/instructions/default"
        val mine = "Show both finishes."
        ui.runOnIdle { model.navigate("instructions") }
        fill("Instructions", mine)
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        ui.waitUntil(12000) { disk.read(recovery)?.optString("text") == mine }
        instructions = "Another device chose slate."
        restart()
        ui.runOnIdle { model.navigate("instructions") }
        click(hasText("Restore draft"))
        waitFor(hasSetTextAction() and hasText(mine))
        val list = ui.onNode(hasScrollToIndexAction())
        list.performScrollToNode(hasText("Review and save"))
        ui.onNodeWithText("Review and save").assertIsNotEnabled()
        list.performScrollToNode(hasText("Latest gateway copy"))
        ui.onNodeWithText(instructions).assertExists()
        click(hasText("Continue with my draft"))
        assertTrue(instructionWrites.isEmpty())
        click(hasText("Keep draft"))
        waitFor(hasSetTextAction() and isEnabled() and hasText(mine))
        list.performScrollToNode(hasText("Review and save"))
        click(hasText("Review and save") and isEnabled())
        assertTrue(instructionWrites.isEmpty())
        click(hasText("Save") and isEnabled())
        ui.waitUntil(10000) { instructionWrites.isNotEmpty() }
        assertEquals(listOf(mine), instructionWrites.toList())
        ui.waitUntil(10000) { disk.read(recovery) == null }
        waitFor(hasText("Instructions saved."))
        ui.onNodeWithText("Save instructions for @default?").assertDoesNotExist()
        ui.onNode(hasSetTextAction() and hasText(mine)).assertIsEnabled()
        assertEquals(1, instructionWrites.size)
        assertTrue(submitted.isEmpty())
    }

    private fun push(name: String, body: JSONObject, session: String = "rt") {
        assertTrue(stream!!.send(obj("method" to "event", "params" to obj("type" to name,
            "seq" to sequence.incrementAndGet(), "session_id" to session, "payload" to body)).toString()))
    }

    private fun delivered(owner: String) = AlertTarget.list(disk.read(owner + "/alerts"), owner, timeNow())

    private fun plan(revision: Int) = obj("revision" to revision, "admission_id" to "gallery-plan",
        "summary" to "Prepare the gallery display", "execution_generation" to 2,
        "todos" to JSONArray().put(obj("content" to "Collect the proofs", "status" to "completed"))
            .put(obj("content" to "Check the captions", "status" to if (revision == 1) "in_progress" else "completed"))
            .put(obj("content" to "Review the map", "status" to if (revision == 1) "pending" else "in_progress")))

    @Test fun aRunningTurnAcceptsGuidanceOnceAndNeverRetriesAnAmbiguousCorrection() {
        canonical = true
        pauseReply = true
        followUps = true
        signIn()
        fun submit(message: String) {
            ui.onNodeWithTag("composer").performTextReplacement(message)
            click(hasTestTag("send") and isEnabled())
            ui.waitUntil(10000) { ui.runOnIdle { model.sending.isEmpty() } }
        }
        submit("Check the gallery hours")
        assertEquals(listOf("Check the gallery hours"), submitted.toList())
        assertTrue(payloads.single().text("api_text").startsWith(GUIDE_TAG + "\n"))
        assertTrue(payloads.single().text("api_text").endsWith("\n\nCheck the gallery hours"))
        ui.runOnIdle {
            assertTrue(model.chat!!.running)
            assertTrue(model.chat!!.modelSession)
            assertTrue(model.draft().text.isEmpty())
        }
        submit("Only on Saturday")
        assertEquals(2, corrections.size)
        assertEquals(listOf("session.redirect", "session.steer"), requests.filter { it in listOf("session.steer", "session.redirect") })
        corrections.forEach {
            assertEquals("Only on Saturday", it.text("text"))
            assertEquals("rt", it.text("session_id"))
            assertEquals(2L, it.getLong("execution_generation"))
        }
        ui.runOnIdle {
            assertTrue(model.draft().text.isEmpty())
            assertTrue(model.unconfirmed.isEmpty())
        }
        submit("Add the second gallery")
        assertEquals(3, corrections.size)
        ui.runOnIdle {
            assertTrue(model.draft().uncertain)
            assertEquals("Add the second gallery", model.draft().text)
            assertEquals(1, model.unconfirmed.size)
        }
        assertEquals(listOf("Check the gallery hours"), submitted.toList())
    }

    @Test fun liveReplyNotificationStopsWithoutInterruptingAndOnlyOpensTheOwningChat() {
        val manager = ui.activity.getSystemService(android.app.NotificationManager::class.java)
        org.junit.Assume.assumeTrue(manager.areNotificationsEnabled())
        pauseReply = true
        canonical = true
        signIn()
        fun notification() = manager.activeNotifications.firstOrNull {
            it.id == LIVE_ID && it.notification.channelId == LIVE_CHANNEL
        }?.notification
        ui.runOnIdle {
            model.set("notifications", true)
            model.set("liveReplies", true)
            model.set("previews", true)
        }
        val marker = "Private gallery caption"
        ui.onNodeWithTag("composer").performTextReplacement(marker)
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(10000) { notification() != null && ui.runOnIdle { model.chat?.running == true } }
        val shown = requireNotNull(notification())
        assertEquals(android.app.Notification.VISIBILITY_PRIVATE, shown.visibility)
        assertNotNull(shown.publicVersion)
        assertFalse(shown.extras.toString().contains(marker))
        assertFalse(shown.publicVersion.extras.toString().contains(marker))
        assertEquals("Stop following", shown.actions.single().title.toString())
        val target = ui.runOnIdle { checkNotNull(ReplyTransferStatus.active).route }
        ui.runOnIdle {
            model.selectTab("more")
            assertNull(model.replyTransfers.current("stale"))
            model.entry = "live/" + target
        }
        waitFor(hasTestTag("composer"))
        ui.runOnIdle { assertEquals("room", model.selected?.sid) }
        shown.actions.single().actionIntent.send()
        ui.waitUntil(8000) { notification() == null }
        ui.runOnIdle {
            assertNull(model.replyTransfers.current(target))
            assertTrue(model.chat?.running == true)
        }
        push("message.complete", obj("text" to "The frame is ready."))
        ui.waitUntil(10000) {
            ui.runOnIdle { model.chat?.rows?.lastOrNull()?.text == "The frame is ready." && model.chat?.running == false }
        }
        waitFor(hasTestTag("bubble-assistant"))
        ui.onNodeWithTag("composer").performTextReplacement("One more")
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(10000) { notification() != null && ui.runOnIdle { model.chat?.running == true } }
        ui.runOnIdle { model.foreground(false) }
        withFixtureDisplayOff {
            val progress = requireNotNull(notification())
            assertFalse(checkNotNull(progress.publicVersion).extras.toString().contains("One more"))
            push("message.complete", obj("text" to "All work finished."))
            waitForPlatform("The finished reply left a stale progress notification") { notification() == null }
        }
        ui.runOnIdle { model.foreground(true) }
        assertEquals(listOf(marker, "One more"), submitted.toList())
        assertFalse(requests.contains("session.interrupt"))
    }

    @Test fun liveTaskProgressStaysWithTheAttachedChatAndInspector() {
        teamMode = true
        signIn()
        val first = hasText("1 of 3 · Check the captions")
        val second = hasText("2 of 3 · Review the map")
        waitFor(first)
        push("todo.updated", plan(2), "another-session")
        push("todo.updated", plan(2).put("subscription_id", "expired"))
        push("todo.updated", plan(2).put("execution_generation", 1))
        ui.waitForIdle()
        ui.onNode(first).assertIsDisplayed()
        push("todo.updated", plan(2))
        waitFor(second)
        click(second)
        waitFor(hasText("Collect the proofs", substring = true))
        click(hasText("Hide from chat"))
        ui.waitUntil(6000) { ui.onAllNodes(second).fetchSemanticsNodes().isEmpty() }
        ui.runOnIdle { model.navigate("inspector") }
        click(hasText("Progress details"))
        waitFor(hasText("Review the map", substring = true))
        assertTrue(submitted.isEmpty())
        assertEquals(1, requests.count { it == "session.resume" })
    }

    @Volatile private var checkinsQa: CheckinsQaGateway? = null

    private fun checkinsQaCase(flow: CheckinsQaUi.() -> Unit) {
        val wire = CheckinsQaGateway(server.port)
        checkinsQa = wire
        canonical = true
        signIn()
        CheckinsQaUi(ui, wire, { model }, disk, { restart() }, ::findWorkspace).exercise(flow)
        assertEquals(1, logins.get())
        assertEquals(wire.submissions, requests.count { it == "prompt.submit" })
        assertTrue(submitted.isEmpty() && payloads.isEmpty() && ranCommands.isEmpty() && sessionEdits.isEmpty())
        assertTrue(mutations.isEmpty() && choices.isEmpty() && instructionWrites.isEmpty() && reactions.isEmpty())
    }

    @Test fun s39CheckinsQaReviewedInstall() {
        MarketQaCatalog.withListings(server.port) {
            try {
                checkinsQaCase { install() }
            } finally {
                ui.runOnUiThread { current.value = null }
                ui.waitForIdle()
            }
        }
    }

    @Test fun s39CheckinsQaManualPauseResume() = checkinsQaCase { manualPauseResume() }
    @Test fun s39CheckinsQaIvyScheduleConflict() = checkinsQaCase { scheduleConflict() }
    @Test fun s39CheckinsQaLostReadback() = checkinsQaCase { lostReadback() }
    @Test fun s39CheckinsQaChangedOffer() = checkinsQaCase { changedOffer() }
    @Test fun s39CheckinsQaDashboardPinAndSearch() = checkinsQaCase { dashboard() }
    @Test fun s40CheckinsQaSourcesAndTeammates() = checkinsQaCase { sourcesAndTeammates() }

    @Test fun m88CheckinsQaLiveReviewDraft() = checkinsQaCase { liveReview() }
    @Test fun m88CheckinsQaDisconnectedActiveBotRetainsLocalHideAndUndo() = checkinsQaCase { activeOffline() }
    @Test fun m88CheckinsQaOfflineUndoAndRemoteStart() = checkinsQaCase { offlineUndo() }
    @Test fun m88CheckinsQaLocalHideAndRemoteUndo() = checkinsQaCase { deviceOnlyHide() }
    @Test fun m88CheckinsQaUndoAndExpiry() = checkinsQaCase { undoReceipt() }
    @Test fun m88CheckinsQaReviewedStartOnce() = checkinsQaCase { reviewedStart() }
    @Test fun m88CheckinsQaPartialStatesAndQueue() = checkinsQaCase { partialQueue() }

    @Volatile private var mailCardsQa: MailCardsQaGateway? = null

    private fun mailCardsQaCase(flow: MailCardsQaUi.() -> Unit) {
        val wire = MailCardsQaGateway(server.port, bot, room, results.single())
        mailCardsQa = wire
        canonical = true
        signIn()
        MailCardsQaUi(ui, wire, disk, { model }, { restart() }, ::findWorkspace).exercise(flow)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && payloads.isEmpty() && choices.isEmpty() && mutations.isEmpty())
        assertTrue(ranCommands.isEmpty() && sessionEdits.isEmpty() && instructionWrites.isEmpty())
    }

    @Test fun m66MailCardsQaLiveRevisionCancelsReviewAndAcceptsOneEdit() = mailCardsQaCase { liveRevision() }
    @Test fun m66UnsentCardEditSurvivesModelRestartWithoutAuthorizingDelivery() = mailCardsQaCase { restoreUnsentDraft() }
    @Test fun m66MailCardsQaSkipPrecedesAnIdenticalNewDraft() = mailCardsQaCase { skipAndReissue() }
    @Test fun m66MailCardsQaChangedSenderRequiresFreshReview() = mailCardsQaCase { changedSender() }
    @Test fun m66MailCardsQaFailedVerificationKeepsTheAmendment() = mailCardsQaCase { recoverVerification() }
    @Test fun m67MailCardsQaCustomAnswerReplacesPreparedChoice() = mailCardsQaCase { customInstead() }
    @Test fun m67MailCardsQaLivePreparedReplyReconcilesTheQueue() = mailCardsQaCase { livePreparedReply() }
    @Test fun m67MailCardsQaPeerAnswerWinsBeforeConfirmation() = mailCardsQaCase { peerAnswered() }
    @Test fun m67MailCardsQaPinsAndSearchKeepAnswersScoped() = mailCardsQaCase { scopedAnswers() }
    @Test fun m68MailCardsQaRefusalRetriesJustOneDigestThread() = mailCardsQaCase { retryOneThread() }
    @Test fun m68MailCardsQaOnlyOnePreviewBecomesReplyable() = mailCardsQaCase { proseToLiveAlert() }
    @Test fun m68MailCardsQaConflictingThreadTargetsStayInert() = mailCardsQaCase { ambiguousThreads() }
    @Test fun m68MailCardsQaStaleEpochWaitsForAuthoritativeHistory() = mailCardsQaCase { staleAdmission() }

    @Test fun checkInStartChecksPluginAndAnUncertainReceiptSurvivesRestart() {
        canonical = true
        suggestionMode = true
        decisionMode = true
        val suggestion = obj("card_id" to "pt-agenda", "title" to "Prepare the studio tour",
            "pitch" to "The studio opens Friday.", "action_prompt" to "Draft the tour plan. Keep it here for review.",
            "source" to "Maple · Notes", "icon" to "draft")
        results += obj("role" to "tool", "name" to "proactive_task_deck", "row_id" to 7, "tool_call_id" to "tour-1",
            "result" to obj("ok" to true, "shown" to 1, "tasks" to JSONArray().put(suggestion)))
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("[Hermes HQ proactive pt-agenda: start]\nInjected review")
        click(hasTestTag("send") and isEnabled())
        waitFor(hasText(REVIEW_CARD_NOTICE))
        assertTrue(submitted.isEmpty())
        ui.onNodeWithTag("composer").performTextReplacement("Ask Maple later")
        click(hasTestTag("suggestions.review") and isEnabled())
        waitFor(hasTestTag("suggestions.start"))
        assertTrue(submitted.isEmpty())
        click(hasTestTag("suggestions.start") and isEnabled())
        waitFor(hasText("Delivery unconfirmed · Prepare the studio tour"))
        assertTrue(submitted.single().startsWith("[Hermes HQ proactive pt-agenda: start]"))
        assertTrue(payloads.single().text("submission_id").isNotBlank())
        assertEquals("rt", payloads.single().text("session_id"))
        assertEquals("default", payloads.single().text("profile"))
        assertTrue(requests.indexOf("/api/plugins/hermes-hq-proactive/tasks/states") in 0 until requests.indexOf("prompt.submit"))
        restart()
        waitFor(hasText("Delivery unconfirmed · Prepare the studio tour"))
        ui.onAllNodes(hasTestTag("suggestions.review") and isEnabled()).assertCountEquals(0)
        ui.onNodeWithTag("composer").assertTextContains("Ask Maple later")
        assertEquals(1, submitted.size)
    }

    @Test fun aCardUsesFreshHistoryAndAnUncertainAdmissionStaysBlockedAfterRestart() {
        decisionMode = true
        canonical = true
        results += obj("row_id" to 7, "role" to "tool", "name" to "draft_message", "tool_call_id" to "mail-1",
            "admission_id" to "admit-1", "args" to obj("app" to "Mail", "to" to "juno@example.com",
                "subject" to "Studio doors", "body" to "The gallery doors open Friday."), "result" to obj("ok" to true))
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("[Hermes HQ draft d-aaaaaaaa: send]\nNot a card")
        click(hasTestTag("send") and isEnabled())
        waitFor(hasText(REVIEW_CARD_NOTICE))
        assertTrue(submitted.isEmpty())
        ui.onNodeWithTag("composer").performTextReplacement("Unrelated note")
        click(hasTestTag("communications.choice.send") and isEnabled())
        click(hasTestTag("communications.openReview") and isEnabled())
        waitFor(hasTestTag("communications.confirm"))
        assertTrue(submitted.isEmpty())
        click(hasTestTag("communications.confirm"))
        waitFor(hasText("Delivery unconfirmed", substring = true))
        assertTrue(submitted.single().startsWith("[Hermes HQ draft d-"))
        assertTrue(payloads.single().text("input_id").startsWith("card-"))
        assertTrue(requests.indexOf("session.transcript") in 0 until requests.indexOf("prompt.submit"))
        restart()
        waitFor(hasText("Delivery unconfirmed", substring = true))
        ui.onAllNodes(hasTestTag("communications.choice.send") and isEnabled()).assertCountEquals(0)
        ui.onNodeWithTag("composer").assertTextContains("Unrelated note")
        assertEquals(1, submitted.size)
    }

    @Test fun s03PrefsQaOfflineThemeAndPeerPromptSurviveTwoColdLaunches() = prefsQaCase(PrefsQaCase.OFFLINE)
    @Test fun s03PrefsQaFourRacesRequireManualSyncAndPreserveTheTombstone() = prefsQaCase(PrefsQaCase.RACE)
    @Test fun s03PrefsQaUnreadableLibraryRecoversWithoutResurrectingAPrompt() = prefsQaCase(PrefsQaCase.PROMPTS)
    @Test fun s03PrefsQaFavoriteEditsReachMorePinAndSearchWithoutSending() = prefsQaCase(PrefsQaCase.FAVORITES)
    @Test fun s03PrefsQaIdenticalChatsOnTwoGatewaysKeepTheirOwnLocalChoices() = prefsQaCase(PrefsQaCase.ACCOUNTS)

    @Test fun moreOpensOnWorkAndKeepsCommunityInFooterSearchAndAbout() {
        signIn()
        val saved = ui.runOnIdle { model.savedPins }
        click(hasTestTag("tab-more"))
        waitFor(hasTestTag("more.directory"))
        ui.onNodeWithTag("more.discord.join").assertDoesNotExist()
        ui.onNodeWithText("Join the HQ Discord").assertDoesNotExist()
        ui.onNodeWithTag("more.directory").performScrollToNode(hasText("Connect Apps"))
        restart()
        click(hasTestTag("tab-more"))
        click(hasContentDescription("Search pages and settings"))
        waitFor(hasTestTag("search-Search pages and settings"))
        ui.onNodeWithTag("more.discord.join").assertDoesNotExist()
        ui.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("more.link.discord"))
        ui.onNodeWithTag("more.link.discord").assertExists()
        ui.onNodeWithTag("search-Search pages and settings").performTextReplacement("Discord")
        waitFor(hasText("Join the HQ Discord"))
        ui.onAllNodesWithText("Join the HQ Discord").assertCountEquals(1)
        ui.runOnIdle {
            assertEquals(saved, model.savedPins)
            model.navigate("about")
        }
        waitFor(hasText("Join the HQ Discord") and hasClickAction())
        ui.onNodeWithText("Join the HQ Discord").performScrollTo().assertIsDisplayed()
        ui.runOnIdle {
            assertEquals("about", model.nav.page)
            assertEquals(saved, model.savedPins)
        }
        assertTrue(submitted.isEmpty())
    }

    @androidx.test.filters.SdkSuppress(minSdkVersion = 29)
    @Test fun s04PrefsQaLocalBackupRejectsDuplicateTabsAndRestoresOnlyPreferences() = prefsQaCase(PrefsQaCase.DEVICE)
    @androidx.test.filters.SdkSuppress(minSdkVersion = 29)
    @Test fun s04PrefsQaSelectedIvyExportRestoresOnlyTheTwoResetFields() = prefsQaCase(PrefsQaCase.COPY)
    @androidx.test.filters.SdkSuppress(minSdkVersion = 29)
    @Test fun s04PrefsQaCancelToolRemovalAndImportOnlyTheReviewedTheme() = prefsQaCase(PrefsQaCase.CANCEL)
    @Test fun s04PrefsQaResetRejectsWrongOwnerAndChangedDefaultsOrValues() = prefsQaCase(PrefsQaCase.STALE)
    @Test fun s04PrefsQaPartialResetAndLostReceiptVerifyWithoutResending() = prefsQaCase(PrefsQaCase.RECEIPT)

    @Test fun personalDisplayIdentityDoesNotChangeLoginOrFollowAnExport() {
        signIn()
        val first = ui.runOnIdle { model.account!! }
        assertEquals("gallery", first.accountLabel)
        ui.onNodeWithTag("composer").performTextReplacement("My draft")
        ui.runOnIdle { model.navigate("gateway") }
        click(hasText("Account"))
        waitFor(hasText("Signed in as"))
        click(hasText("Chat display name"))
        fill("Display name", "Robin")
        click(hasText("Save") and isEnabled())
        waitFor(hasText("Chat display name") and hasText("Robin"))
        waitFor(hasText("Signed in as") and hasText("gallery"))
        ui.runOnIdle {
            assertEquals(first, model.account)
            assertFalse(exportPreferences(model.prefs).toString().contains("Robin"))
            model.back()
            assertEquals("gateway", model.nav.page)
            model.back()
        }
        waitFor(hasText("Robin"))
        restart()
        waitFor(hasText("Robin"))
        waitFor(hasTestTag("composer") and hasText("My draft"))
        ui.runOnIdle { model.searchSetting(controls.single { it.key == "myAccount" }) }
        click(hasTestTag("account.signOut"))
        waitFor(hasText("1 draft", substring = true) and hasText("return to sign-in", substring = true))
        click(hasText("Cancel"))
        ui.runOnIdle {
            assertEquals(first, model.account)
            assertEquals("My draft", model.draft().text)
        }
        reviewedAccount = first.key
        click(hasTestTag("account.signOut"))
        click(hasTestTag("account.remove.confirm") and isEnabled())
        waitFor(hasText("I have an address"))
        ui.waitUntil(10000) { ui.runOnIdle { !model.switching } }
        assertNull(disk.read(first.key + "/login"))
        assertNull(disk.read(first.key + "/prefs"))
        assertTrue(disk.read("directory")!!.rows("accounts").isEmpty())
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty())
    }

    private fun verifyGalleryReply() {
        val answer = "The gallery opens on Friday."
        ui.waitUntil(15000) { ui.runOnIdle {
            model.chat?.rows?.lastOrNull()?.let { it.role == "assistant" && it.text == answer && !it.partial } == true
        } }
        ui.assertVisibleReply(answer)
    }

    @Test fun offlineLaunchReopensOneSavedConversationWithTheUnsentDraft() {
        signIn()
        val app = ui.activity.application
        val draft = "A draft kept through a cold start"
        ui.onNodeWithTag("composer").performTextReplacement(draft)
        ui.runOnIdle {
            model.set(RESUME_LAST, true)
            model.storeLastChat(model.selected)
            assertEquals("room", model.prefs.child(LAST_CHAT).text("chat"))
        }
        offlineLaunch = true
        ui.runOnIdle { model.foreground(false); current.value = null; store.clear(); store = ViewModelStore() }
        ui.waitForIdle()
        ui.runOnUiThread { startModel(app) }
        ui.waitUntil(15000) { ui.runOnIdle { model.link == LinkState.OFFLINE } }
        waitFor(hasText("Saved studio note"))
        waitFor(hasTestTag("composer") and hasText(draft))
        ui.runOnIdle {
            assertEquals("room", model.selected?.sid)
            assertEquals("conversation", model.nav.page)
        }
        assertTrue(submitted.isEmpty())
        offlineLaunch = false
        ui.runOnIdle { model.refresh() }
        ui.waitUntil(15000) { ui.runOnIdle { model.online && model.chat?.runtime == "rt" } }
        waitFor(hasTestTag("composer") and hasText(draft))
        ui.onAllNodesWithText("Saved studio note").assertCountEquals(1)
        assertTrue(submitted.isEmpty())
        click(hasTestTag("send") and isEnabled())
        verifyGalleryReply()
        assertEquals(listOf(draft), submitted.toList())
        assertEquals(1, logins.get())
    }

    @Test fun readOnlyBlocksWritesAcrossRestartWhilePreservingPinsAndDrafts() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Private notes in the gallery")
        ui.runOnIdle {
            model.set("pins", JSONArray(listOf("bots", "terminal", "sessions")))
            assertTrue("terminal" in model.pins)
            model.navigate("gateway")
        }
        click(hasText("Read-only gateway") and hasClickAction())
        click(hasText("Cancel"))
        ui.runOnIdle { assertFalse(model.readOnly) }
        click(hasText("Read-only gateway") and hasClickAction())
        click(hasText("Use read-only"))
        ui.waitUntil(15000) { ui.runOnIdle { model.readOnly && model.online && !model.switching } }
        ui.runOnIdle {
            assertFalse("terminal" in model.pins)
            assertTrue("terminal" in model.savedPins)
            model.navigate("terminal")
            assertEquals("gateway", model.nav.page)
        }
        restart()
        waitFor(hasTestTag("composer") and hasText("Private notes in the gallery"))
        waitFor(hasTestTag("gateway.readOnlyBanner"))
        ui.onNodeWithTag("send").assertDoesNotExist()
        val limited = ui.runOnIdle {
            model.send()
            assertTrue(model.readOnly)
            assertEquals("Private notes in the gallery", model.draft().text)
            model.api!!
        }
        assertTrue(limited.readOnly)
        kotlinx.coroutines.runBlocking {
            for (method in listOf("session.steer", "prompt.submit", "approval.respond", "profiles.configure")) {
                val blocked = runCatching { limited.rpc(method, obj("session_id" to "rt")) }.exceptionOrNull()
                assertEquals(403, (blocked as? GatewayError)?.code)
                assertFalse(method in requests)
            }
        }
        click(hasTestTag("gateway.readOnlyBanner"))
        click(hasText("Read-only gateway") and hasClickAction())
        click(hasText("Allow changes"))
        ui.waitUntil(15000) { ui.runOnIdle { !model.readOnly && model.online && !model.switching } }
        ui.runOnIdle {
            assertTrue("terminal" in model.pins)
            model.openBot(model.bots.single())
        }
        waitFor(hasTestTag("send") and isEnabled())
        assertTrue(submitted.isEmpty())
        click(hasTestTag("send"))
        verifyGalleryReply()
        assertEquals(listOf("Private notes in the gallery"), submitted.toList())
    }

    @Test fun gatewayRenameAndReauthenticationKeepTheAccountAndConversation() {
        signIn()
        val first = ui.runOnIdle { model.account!! }
        ui.onNodeWithTag("composer").performTextReplacement("Keep this draft")
        ui.runOnIdle { model.navigate("gateway") }
        click(hasContentDescription("Rename " + first.name))
        fill("Gateway name", "Never stored")
        click(hasText("Cancel"))
        click(hasContentDescription("Rename " + first.name))
        fill("Gateway name", "Gallery work")
        click(hasText("Save") and isEnabled())
        waitFor(hasContentDescription("Rename Gallery work"))
        ui.runOnIdle {
            assertEquals(first.copy(name = "Gallery work"), model.account)
            assertEquals(1, connections.get())
            assertEquals("Keep this draft", model.draft().text)
        }
        click(hasText("Sign in again"))
        waitFor(hasText("Gateway address") and hasText(first.base))
        click(hasContentDescription("Back"))
        click(hasText("Add gateway"))
        waitFor(hasText("Gateway address") and hasText(""))
        click(hasContentDescription("Back"))
        restart()
        waitFor(hasTestTag("composer") and hasText("Keep this draft"))
        ui.runOnIdle { assertEquals(first.copy(name = "Gallery work"), model.account) }
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty())
    }

    @Test fun holdingTheComposerWithoutPermissionWaitsForAnExplicitRecordPress() {
        signIn()
        fun checkDenied() = assertEquals(android.content.pm.PackageManager.PERMISSION_DENIED,
            ui.activity.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO))
        checkDenied()
        val key = ui.runOnIdle { model.selected!!.key }
        ui.onNodeWithTag("composer.mic").performTouchInput { longClick(durationMillis = 900) }
        waitFor(hasTestTag("memo.record") and isEnabled())
        ui.onNodeWithTag("memo.status").assertTextEquals("Ready to record")
        ui.onNodeWithTag("memo.stop").assertDoesNotExist()
        ui.onNodeWithTag("memo.heldOverlay").assertDoesNotExist()
        ui.onNodeWithTag("memo.waveform").assertDoesNotExist()
        ui.onNodeWithTag("memo.live").assertDoesNotExist()
        ui.runOnIdle {
            assertNotNull(model.activeMemo)
            assertFalse(model.dictating)
        }
        click(hasTestTag("memo.close"))
        waitFor(hasTestTag("composer") and isEnabled())
        checkDenied()
        ui.runOnIdle {
            assertNull(model.activeMemo)
            assertEquals(key, model.selected?.key)
            assertTrue(model.draft().empty)
            assertTrue(prompts.isEmpty())
        }
    }

    @Test fun cancelThenAcceptSwitchDuringVoiceMemoDisposesOnlyTheOldMemo() {
        signIn()
        val owner = ui.runOnIdle { model.account!! }
        ui.onNodeWithTag("composer").performTextReplacement("This stays here")
        click(hasContentDescription("Add to message"))
        click(hasText("Voice memo"))
        waitFor(hasTestTag("memo.record"))
        val original = ui.runOnIdle { model.activeMemo!! }
        val events = ui.runOnIdle {
            model.diagnosticLog.also { it.mark(); it.measure(true) }
        }
        ui.runOnIdle { model.demo() }
        waitFor(hasText("Switch gateway"))
        click(hasTestTag("switch.cancel"))
        waitFor(hasTestTag("memo.record"))
        ui.runOnIdle {
            assertEquals(owner, model.account)
            assertTrue(model.ownsMemo(original))
            assertSame(events, model.diagnosticLog)
            assertTrue(events.measuring)
            assertEquals("This stays here", model.draft().text)
            model.demo()
        }
        click(hasText("Switch gateway"))
        waitFor(hasText("Otto"))
        ui.runOnIdle {
            assertTrue(original.released)
            assertNotSame(events, model.diagnosticLog)
            assertTrue(model.diagnosticLog.demo)
            assertEquals(0, events.size)
            assertFalse(events.measuring)
            assertEquals(0, model.diagnosticLog.size)
            assertFalse(model.ownsMemo(original))
            assertNull(model.activeMemo)
            assertTrue(model.drafts.values.all { it.files.isEmpty() })
            model.switch(owner)
        }
        click(hasText("Maple"))
        waitFor(hasTestTag("composer") and hasText("This stays here"))
        ui.runOnIdle { assertFalse(model.ownsMemo(original)); assertTrue(model.draft().files.isEmpty()) }
        assertTrue(submitted.isEmpty())
    }

    private fun addSecondMaple(): Account {
        val peer = MockWebServer()
        peer.useHttps(certificates.sslSocketFactory(), false)
        peer.dispatcher = server.dispatcher
        peer.start(InetAddress.getByName("127.0.0.1"), 0)
        secondary = peer
        ui.runOnIdle { model.navigate("gateway") }
        click(hasText("Add gateway"))
        fill("Gateway address", "https://127.0.0.1:" + peer.port)
        click(hasText("Continue") and isEnabled())
        fill("Username", "gallery")
        fill("Password", "fictional-example")
        click(hasText("Sign in") and isEnabled())
        waitFor(hasText("Maple"))
        val other = ui.runOnIdle { model.account!! }
        click(hasText("Maple"))
        waitFor(hasTestTag("composer") and isEnabled())
        return other
    }

    @Test fun m04HeadersOnlyOfferASwitchForSavedGatewaysAndKeepBothDrafts() {
        signIn()
        val first = ui.runOnIdle { model.account!! }
        ui.onNodeWithTag("composer").performTextReplacement("North gallery notes")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        click(hasTestTag("tab-more"))
        waitFor(hasTestTag("more.directory"))
        ui.onNodeWithTag("header.gateways").assertDoesNotExist()
        click(hasTestTag("tab-bots"))
        waitFor(hasTestTag("composer") and hasText("North gallery notes"))
        val second = addSecondMaple()
        ui.onNodeWithTag("composer").performTextReplacement("South gallery notes")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        fun choose(tab: String, target: Account, draft: String) {
            val previous = ui.runOnIdle { model.account!! }
            val options = ui.runOnIdle { model.accounts }
            click(hasTestTag("tab-" + tab))
            click(hasTestTag("header.gateways"))
            waitFor(hasTestTag("header.gatewayOptions"))
            ui.onNodeWithTag("header.gateway." + options.indexOf(previous)).assertIsSelected()
            val next = hasTestTag("header.gateway." + options.indexOf(target))
            ui.onNode(next).assertIsNotSelected()
            click(next)
            ui.waitUntil(15_000) { ui.runOnIdle { model.account?.key == target.key && model.online && !model.switching } }
            waitFor(hasText("Maple"))
            click(hasText("Maple"))
            waitFor(hasTestTag("composer") and hasText(draft))
        }
        choose("sessions", first, "North gallery notes")
        choose("more", second, "South gallery notes")
        assertTrue(submitted.isEmpty())
    }

    @Test fun crossGatewayNotificationRespectsCancelAndKeepsSameNamedChatsSeparate() {
        signIn()
        val original = ui.runOnIdle { model.account!! }
        val ref = ui.runOnIdle { model.selected!! }
        val originalPins = listOf("bots", "jobs", "sessions", "tasks")
        fun attach(label: String): Picked {
            ui.runOnIdle {
                val bytes = label.toByteArray()
                model.attachSources(listOf(AttachmentSource("$label.txt", "text/plain") { bytes.inputStream() }),
                    text = "Note for $label")
            }
            ui.waitUntil(12000) { ui.runOnIdle { model.transfers.isEmpty() && model.draft().files.isNotEmpty() } }
            return ui.runOnIdle { model.draft().files.single() }
        }
        val a = attach("north")
        ui.runOnIdle { model.setVisiblePins(originalPins) }
        val other = addSecondMaple()
        val b = attach("south")
        assertNotEquals(original.key, other.key)
        assertNotEquals(a.id, b.id)
        ui.runOnIdle {
            assertEquals(ref.key, model.selected?.key)
            model.setVisiblePins(listOf("bots", "sessions", "files"))
            model.navigate("gateway")
        }
        click(hasText("All Gateways Together"))
        ui.waitUntil(15000) { ui.runOnIdle { model.pool.sections[original.key]?.state == Standby.READY } }
        ui.runOnIdle { model.markRead(listOf(ref), true) }
        val before = requests.count { it == "session.resume" }
        fun alert(account: Account): AlertTarget {
            val item = disk.issueAlert(account.key, ref)
            ui.runOnIdle { model.entry = "alert/" + item.token }
            waitFor(hasText("Switch and review"))
            return item
        }
        val cancel = alert(original)
        click(hasTestTag("switch.cancel"))
        ui.runOnIdle {
            assertEquals(other, model.account)
            assertEquals("Note for south", model.draft().text)
            assertEquals(b, model.draft().files.single())
            assertTrue(model.threads.single { it.key == ref.key }.unread)
        }
        assertEquals(before, requests.count { it == "session.resume" })
        assertTrue(delivered(original.key).none { it.token == cancel.token })
        val accepted = alert(original)
        click(hasText("Switch and review"))
        waitFor(hasTestTag("composer") and hasText("Note for north"))
        ui.runOnIdle {
            assertEquals(original, model.account)
            assertEquals(ref.key, model.selected?.key)
            assertFalse(model.threads.single { it.key == ref.key }.unread)
            assertEquals(a, model.draft().files.single())
            assertEquals(originalPins + "more", model.pins)
            assertFalse(model.prefs.child("read").optLong(ref.key) == -1L)
        }
        assertNull(disk.read(original.key + "/attachment/" + b.id))
        assertNull(disk.read(other.key + "/attachment/" + a.id))
        assertTrue(delivered(original.key).none { it.token == accepted.token })
        ui.waitUntil(12000) { ui.runOnIdle { model.pool.sections[other.key]?.state == Standby.READY } }
        ui.runOnIdle {
            val standby = model.pool.sections[other.key]!!
            assertEquals(1, standby.unread)
            assertTrue(standby.rows.single().unread)
        }
        alert(other)
        click(hasText("Switch and review"))
        waitFor(hasTestTag("composer") and hasText("Note for south"))
        ui.runOnIdle {
            assertEquals(other, model.account)
            assertEquals(listOf("bots", "sessions", "files", "more"), model.pins)
            assertEquals(b, model.draft().files.single())
            assertFalse(model.threads.single { it.key == ref.key }.unread)
            assertTrue(model.sending.isEmpty() && model.unconfirmed.isEmpty())
        }
        assertTrue(submitted.isEmpty())
        assertEquals(2, logins.get())
    }

    private fun linkedTag(source: Account, kind: String) = "bots.linked." + kind + "." +
        com.hqbot.android.linked.linkedId(source.key) + "." + com.hqbot.android.linked.linkedId("default")

    private fun linkMaple(source: Account, refresh: Boolean = false) {
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        click(hasContentDescription("Back"))
        click(hasContentDescription("Bot actions"))
        click(hasText("Add Bots from gateways"))
        waitFor(hasTestTag("bots.linked.picker"))
        val toggle = hasTestTag(linkedTag(source, "toggle"))
        waitFor(toggle)
        ui.onNode(toggle).assertIsOff()
        if (refresh) {
            val before = requests.count { it == "session.resume" }
            click(hasTestTag("bots.linked.refresh." + com.hqbot.android.linked.linkedId(source.key)))
            ui.waitUntil(15000) {
                ui.runOnIdle { model.linked.source == null && model.linked.sections.singleOrNull()?.state == Standby.READY }
            }
            assertEquals(before, requests.count { it == "session.resume" })
        }
        click(toggle)
        ui.onNode(toggle).assertIsOn()
        click(hasTestTag("bots.linked.close"))
        waitFor(hasTestTag(linkedTag(source, "row")))
    }

    @Test fun linkedWorkspaceKeepsThePrimaryAccountAndBothOrdinaryDrafts() {
        signIn()
        val first = ui.runOnIdle { model.account!! }
        ui.onNodeWithTag("composer").performTextReplacement("Original Maple")
        val second = addSecondMaple()
        ui.onNodeWithTag("composer").performTextReplacement("Another Maple")
        linkMaple(first, refresh = true)
        click(hasTestTag(linkedTag(first, "row")))
        waitFor(hasTestTag("linked.source"))
        waitFor(hasTestTag("composer") and isEnabled())
        ui.runOnIdle {
            assertEquals(second, model.account)
            assertEquals(first, model.linked.child!!.account)
            assertTrue(model.linked.child!!.draft().empty)
            assertEquals("Another Maple", model.drafts.values.single { it.text.isNotBlank() }.text)
        }
        ui.onNodeWithTag("composer").performTextReplacement("Linked Maple")
        ui.runOnIdle { model.linked.child!!.back() }
        waitFor(hasTestTag(linkedTag(first, "row")))
        ui.runOnIdle { model.openBot(model.bots.single()) }
        waitFor(hasTestTag("composer") and hasText("Another Maple"))
        assertEquals(second.key, disk.read("directory")!!.getString("current"))
        restart(2)
        click(hasTestTag("tab-more"))
        click(hasContentDescription("Search pages and settings"))
        val input = hasTestTag("search-Search pages and settings")
        waitFor(input)
        ui.onNode(input).performTextReplacement("Maple")
        click(hasTestTag(linkedTag(first, "row")))
        waitFor(hasTestTag("composer") and hasText("Linked Maple"))
        ui.runOnIdle {
            model.linked.child!!.back()
            model.switch(first)
        }
        waitFor(hasText("Maple"))
        click(hasText("Maple"))
        waitFor(hasTestTag("composer") and hasText("Original Maple"))
        assertTrue(submitted.isEmpty())
    }

    @Test fun linkedInfoPinSearchAndRemovalStayScopedAndDoNotMarkTheChatRead() {
        signIn()
        val north = ui.runOnIdle { model.account!! }
        val south = addSecondMaple()
        val stale = LinkedWorkspace(south, north, "default")
        ui.runOnIdle {
            model.linked.open(stale)
            assertNull(model.linked.child)
        }
        linkMaple(north)
        val item = hasTestTag(linkedTag(north, "row"))
        val menu = hasTestTag(linkedTag(north, "menu"))
        click(menu)
        click(hasTestTag("bots.linked.pin"))
        waitFor(hasText("Pinned"))
        val resumed = requests.count { it == "session.resume" }
        click(menu)
        click(hasTestTag("bots.linked.info"))
        waitFor(hasText("Open Full Bot Info"))
        assertEquals(resumed, requests.count { it == "session.resume" })
        click(hasText("Open Full Bot Info"))
        waitFor(hasText("Switch Gateway"))
        click(hasText("Cancel"))
        ui.runOnIdle { model.linked.child!!.back() }
        waitFor(item)
        ui.runOnIdle {
            assertEquals(south, model.account)
            model.setTogether(true)
        }
        waitFor(hasTestTag("gateway.bot." + north.key + ".default"))
        ui.onNode(item).assertDoesNotExist()
        ui.runOnIdle { model.setTogether(false) }
        waitFor(item)
        click(menu)
        click(hasTestTag("bots.linked.unlink"))
        click(hasTestTag("bots.linked.cancel"))
        waitFor(item)
        click(menu)
        click(hasTestTag("bots.linked.unlink"))
        click(hasTestTag("bots.linked.confirm"))
        ui.waitUntil(6000) { ui.onAllNodes(item).fetchSemanticsNodes().isEmpty() }
        ui.runOnIdle { model.linked.open(stale); assertNull(model.linked.child) }
        restart(2)
        click(hasTestTag("tab-bots"))
        waitFor(hasContentDescription("Bot actions"))
        ui.onNode(item).assertDoesNotExist()
        assertTrue(submitted.isEmpty())
        assertEquals(2, logins.get())
    }

    @Test fun allGatewaysPreservesMatchingBotDraftsAndNeverOpensTheStandbyChat() {
        signIn()
        val original = ui.runOnIdle { model.account!! }
        ui.onNodeWithTag("composer").performTextReplacement("This belongs to the first Maple")
        val other = addSecondMaple()
        assertNotEquals(original.key, other.key)
        ui.onNodeWithTag("composer").performTextReplacement("Second Maple only")
        val conversations = requests.count { it == "session.resume" }
        ui.runOnIdle { model.navigate("gateway") }
        click(hasText("All Gateways Together"))
        ui.waitUntil(15000) { ui.runOnIdle { model.pool.sections[original.key]?.state == Standby.READY } }
        assertEquals(conversations, requests.count { it == "session.resume" })
        ui.runOnIdle { model.selectTab("bots") }
        click(hasTestTag("gateway.bot." + original.key + ".default"))
        waitFor(hasTestTag("composer") and hasText("This belongs to the first Maple"))
        ui.runOnIdle {
            assertEquals(original, model.account)
            assertTrue(model.together)
            model.selectTab("bots")
        }
        ui.waitUntil(15000) { ui.runOnIdle { model.pool.sections[other.key]?.state == Standby.READY } }
        click(hasTestTag("gateway.bot." + other.key + ".default"))
        waitFor(hasTestTag("composer") and hasText("Second Maple only"))
        assertTrue(submitted.isEmpty())
        assertEquals(2, logins.get())
        ui.runOnIdle {
            assertEquals(other, model.account)
            model.foreground(false)
            assertTrue(model.pool.sections.values.none { it.state == Standby.READY })
            model.foreground(true)
        }
        restart(2)
        waitFor(hasTestTag("composer") and hasText("Second Maple only"))
        ui.runOnIdle {
            assertTrue(model.together)
            model.searchSetting(controls.single { it.key == "allGateways" })
        }
        click(hasText("All Gateways Together"))
        ui.waitUntil(5000) { ui.runOnIdle { !model.together && model.pool.sections.isEmpty() } }
        assertTrue(submitted.isEmpty())
    }

    @Test fun compressionPreviewsUseTheReviewedRuntimeInsteadOfChatDelivery() {
        canonical = true
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("/compress here 3 --preview")
        click(hasTestTag("send") and isEnabled())
        waitFor(hasTestTag("commands.run"))
        assertTrue(mutations.isEmpty())
        click(hasTestTag("commands.run"))
        waitFor(hasText("Gallery summary preview", substring = true))
        val command = mutations.single()
        assertEquals("compress", command.text("operation"))
        assertEquals("rt", command.text("session_id"))
        assertEquals(5, command.optInt("expected_revision"))
        assertEquals(2, command.optInt("expected_generation"))
        assertEquals("here 3 --preview", command.child("payload").text("focus"))
        assertTrue(command.text("request_id").isNotBlank())
        assertTrue(ranCommands.isEmpty())
        assertTrue(submitted.isEmpty())
    }

    @Test fun commandRechecksItsOwnerAndPermissionBeforeRunningAndStagesFollowUps() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("/bri")
        click(hasTestTag("commands.row.drawer./brief"))
        ui.onNodeWithTag("composer").performTextReplacement("/brief show")
        click(hasTestTag("send") and isEnabled())
        waitFor(hasTestTag("commands.run"))
        assertTrue(ranCommands.isEmpty())
        click(hasTestTag("commands.run"))
        ui.waitUntil(10000) { ranCommands.isNotEmpty() }
        ui.waitUntil(10000) { ui.runOnIdle { model.draft().text.isEmpty() } }
        waitFor(hasText("The gallery is open.", substring = true))
        val request = ranCommands.single()
        assertEquals("brief show", request.text("command"))
        assertEquals("rt", request.text("session_id"))
        assertTrue(request.text("ask_owner").startsWith("slash:"))
        assertTrue(submitted.isEmpty())
        click(hasText("Add to draft"))
        waitFor(hasTestTag("composer") and hasText("Ask about hours"))
        assertTrue(submitted.isEmpty())
        ui.onNodeWithTag("composer").performTextReplacement("/brief show")
        click(hasTestTag("send") and isEnabled())
        waitFor(hasTestTag("commands.run"))
        offerCommand = false
        click(hasTestTag("commands.run"))
        waitFor(hasText("The gateway changed. Review the command again."))
        assertEquals(1, ranCommands.size)
        assertTrue(submitted.isEmpty())
        ui.onNodeWithTag("composer").assertTextContains("/brief show")
        click(hasTestTag("send") and isEnabled())
        waitFor(hasText("This command isn’t available here. Open Commands to see your options."))
        assertTrue(submitted.isEmpty())
        assertEquals(1, ranCommands.size)
        ui.onNodeWithTag("composer").assertTextContains("/brief show")
    }

    @Test fun reminderOpensTheExactFreshTaskAndPreservesTheComposer() {
        val due = timeNow() - 2000L
        taskRows = JSONArray().put(obj("id" to "sketch", "title" to "Draw sample", "who" to "me", "status" to "open"))
            .put(obj("id" to "gallery", "title" to "Review the gallery plan", "due" to due.toString(),
                "who" to "me", "status" to "open"))
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep my studio draft")
        val owner = ui.runOnIdle { model.account!!.key }
        val target = checkNotNull(disk.claimAlert(owner, ThreadRef("default", "gallery", "Old title"),
            AlertSignal(AlertKind.TASK, id(), proof = due.toString(), deadline = due + 86400000L)))
        ui.runOnIdle {
            model.set("notifications", true)
            model.set("notify-task", true)
            model.entry = "alert/" + target.token
        }
        waitFor(hasContentDescription("Refresh task"))
        waitFor(hasText("Review the gallery plan"))
        ui.onNodeWithText("Old title").assertDoesNotExist()
        assertTrue(delivered(owner).isEmpty())
        assertTrue(com.hqbot.android.work.TASKS in requests)
        assertTrue(submitted.isEmpty())
        ui.runOnIdle { model.set("notify-task", false); model.selectTab("bots") }
        click(hasText("Maple"))
        waitFor(hasTestTag("composer") and hasText("Keep my studio draft"))
    }

    @Test fun authenticatedApprovalNotificationRequiresReviewAndCannotReplay() {
        canonical = true
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Preserve this question")
        val owner = ui.runOnIdle {
            model.set("notifications", true)
            model.set("previews", false)
            model.setMute("default", -1)
            model.selectTab("more")
            model.account!!.key
        }
        val ask = obj("prompt_id" to "sample-request", "kind" to "approval", "execution_generation" to 2,
            "command" to "Read sample hours", "choices" to JSONArray(listOf("once", "deny")))
        prompts += ask
        push("approval.request", ask)
        ui.waitUntil(8000) { delivered(owner).size == 1 }
        val target = delivered(owner).single()
        assertEquals(AlertKind.APPROVAL, target.kind)
        assertFalse(disk.read(owner + "/alerts").toString().contains("Read sample hours"))
        ui.runOnIdle { model.entry = "alert/" + target.token }
        waitFor(hasText("Allow once"))
        assertTrue(choices.isEmpty())
        assertTrue(delivered(owner).isEmpty())
        click(hasText("Deny"))
        ui.waitUntil(8000) { ui.runOnIdle { model.chat?.questions?.isEmpty() == true } }
        assertEquals(listOf("deny"), choices)
        ui.onNodeWithTag("composer").assertTextContains("Preserve this question")
        ui.runOnIdle { model.entry = "alert/" + target.token }
        ui.waitUntil(8000) { ui.runOnIdle { model.entry.isEmpty() && model.activeQuestion == null } }
        assertEquals(1, requests.count { it == "approval.respond" })
        assertTrue(submitted.isEmpty())
    }

    @Test fun approvalThatSettledElsewhereCannotReplaceTheOriginal() {
        canonical = true
        signIn()
        val owner = ui.runOnIdle {
            model.set("notifications", true)
            model.selectTab("more")
            model.account!!.key
        }
        val ask = obj("prompt_id" to "sample-request", "kind" to "approval", "execution_generation" to 2,
            "command" to "Read sample hours", "choices" to JSONArray(listOf("once", "deny")))
        prompts += ask
        push("approval.request", ask)
        ui.waitUntil(8000) { delivered(owner).size == 1 }
        val original = delivered(owner).single()
        prompts.clear()
        push("approval.resolved", obj("prompt_id" to "sample-request"))
        ui.waitUntil(8000) { delivered(owner).isEmpty() }
        val changed = ask.copyObject().put("command", "Read sample menu")
        prompts += changed
        push("approval.request", changed)
        ui.waitUntil(8000) { delivered(owner).size == 1 }
        assertNotEquals(original.token, delivered(owner).single().token)
        ui.runOnIdle { model.incomingChat = original }
        waitFor(hasTestTag("composer"))
        ui.runOnIdle { assertNull(model.activeQuestion) }
        ui.onNodeWithText("Allow once").assertDoesNotExist()
        assertTrue(choices.isEmpty())
    }

    @Test fun toolDetailLoadsPagesAndHandlesExpiryWithoutSwitchingChats() {
        toolHistory = true
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Finish the sample report")
        assertTrue(serverOffsets.isEmpty())
        click(hasTestTag("bubble-tool"))
        waitFor(hasTestTag("step.range") and hasText("Characters 1–20000", substring = true))
        click(hasContentDescription("Next output page"))
        waitFor(hasTestTag("step.range") and hasText("20001–40000", substring = true))
        click(hasContentDescription("Next output page"))
        waitFor(hasTestTag("step.range") and hasText("40001–60000", substring = true))
        click(hasContentDescription("Previous output page"))
        waitFor(hasTestTag("step.range") and hasText("20001–40000", substring = true))
        assertEquals(listOf(0, 20000, 40000, 20000), serverOffsets.toList())
        click(hasText("Changes") and hasAnyAncestor(isDialog()))
        waitFor(hasText("brass", substring = true))
        click(hasText("Output") and hasAnyAncestor(isDialog()))
        val instrument = androidx.test.platform.app.InstrumentationRegistry.getArguments()
        if (instrument.getString("fixtureClipboard") == "true") {
            click(hasTestTag("step.copy"))
            waitFor(hasText("Copied as a text file", substring = true))
            val context = ui.activity
            val clipboard = context.getSystemService(android.content.ClipboardManager::class.java)
            val clip = checkNotNull(clipboard.primaryClip)
            val copy = clip.getItemAt(0).uri
            assertEquals(context.packageName + ".tool-copy", copy.authority)
            assertEquals(sampleOutput, context.contentResolver.openInputStream(copy)!!.bufferedReader().use { it.readText() })
            ToolClipboard.clear()
            assertThrows(java.io.FileNotFoundException::class.java) { ToolClipboard.read(copy) }
            if (android.os.Build.VERSION.SDK_INT >= 28) clipboard.clearPrimaryClip()
        }
        outputGone = true
        click(hasContentDescription("Reload result"))
        waitFor(hasText("no longer stored", substring = true))
        outputGone = false
        click(hasText("Try again") and hasAnyAncestor(isDialog()))
        waitFor(hasTestTag("step.range") and hasText("20001–40000", substring = true))
        click(hasContentDescription("Back") and hasAnyAncestor(isDialog()))
        ui.onNodeWithTag("composer").assertTextContains("Finish the sample report")
        assertTrue(submitted.isEmpty())
    }

    @Test fun reactionCountsAndRemovalPersistAndDoNotAlterOtherAuthors() {
        results += obj("row_id" to 2, "role" to "assistant", "content" to "Fictional opening times",
            "reactions" to JSONArray().put(obj("author" to "agent", "emoji" to "👍"))
                .put(obj("author" to "guest", "emoji" to "👍")))
        signIn()
        waitFor(hasContentDescription("Thumbs up, 2"))
        assertTrue(reactionSettings.isEmpty())
        ui.runOnIdle { model.set("messageReactions", true) }
        ui.waitUntil(8000) { reactionSettings.isNotEmpty() }
        assertEquals("display.message_reactions", reactionSettings.single().text("key"))
        assertEquals("true", reactionSettings.single().text("value"))
        assertEquals("rt", reactionSettings.single().text("session_id"))
        fun react() {
            waitFor(hasTestTag("bubble-assistant"))
            ui.onNodeWithTag("bubble-assistant").performTouchInput { longClick() }
            click(hasTestTag("reaction.send.1"))
        }
        react()
        ui.waitUntil(8000) { ui.runOnIdle { model.chat!!.rows.last().reactions.size == 3 } }
        waitFor(hasContentDescription("Thumbs up, 3, including you"))
        assertEquals("👍", reactions.single().text("emoji"))
        assertEquals(2, reactions.single().getInt("row_id"))
        restart()
        waitFor(hasContentDescription("Thumbs up, 3, including you"))
        react()
        ui.waitUntil(8000) { ui.runOnIdle { model.chat!!.rows.last().reactions.size == 2 } }
        waitFor(hasContentDescription("Thumbs up, 2"))
        assertEquals(2, reactions.size)
        assertTrue(reactions.last().has("emoji") && reactions.last().isNull("emoji"))
        restart()
        waitFor(hasContentDescription("Thumbs up, 2"))
        assertEquals(listOf("agent", "guest"), ui.runOnIdle { model.chat!!.rows.last().reactions.map { it.author } })
        assertEquals(1, reactionSettings.size)
        assertTrue(submitted.isEmpty())
    }

    @Test fun reducedMotionKeepsBotActivityAndOnlyLiveOutcomes() {
        signIn()
        ui.runOnIdle { model.set("reduceMotion", true) }
        fun expect(label: String) {
            val property = androidx.compose.ui.semantics.SemanticsProperties.StateDescription
            waitFor(hasTestTag("chat.title") and SemanticsMatcher.expectValue(property, label))
        }
        push("message.start", obj("run_id" to "tour"))
        push("tool.start", obj("id" to "search", "name" to "web_search", "summary" to "Finding gallery hours"))
        expect("Searching")
        push("tool.complete", obj("id" to "search", "summary" to "Found opening times"))
        push("tool.start", obj("id" to "read", "name" to "read_file", "summary" to "Checking the poster"))
        expect("Reading")
        push("tool.complete", obj("id" to "read", "summary" to "Poster reviewed"))
        push("tool.start", obj("id" to "visit", "name" to "browser_navigate", "summary" to "Checking the studio page"))
        expect("Using the browser or computer")
        val question = obj("prompt_id" to "gallery-question", "kind" to "approval", "execution_generation" to 2,
            "command" to "Check a second poster", "choices" to JSONArray(listOf("once", "deny")))
        prompts += question
        push("approval.request", question)
        expect("Waiting for your answer")
        prompts.remove(question)
        push("approval.resolved", obj("prompt_id" to "gallery-question"))
        push("tool.complete", obj("id" to "visit", "summary" to "Studio page checked"))
        push("message.complete", obj("run_id" to "tour", "text" to "Open Friday."))
        expect("Reply complete")
        push("message.start", obj("run_id" to "second"))
        expect("Thinking")
        push("turn.error", obj("run_id" to "second", "error" to "No sample hours"))
        expect("Reply failed")
        ui.waitUntil(7000) { ui.runOnIdle { model.styled(model.bot!!).activity.isEmpty() } }
        push("message.complete", obj("run_id" to "past", "text" to "A prior note", "replayed" to true))
        ui.waitUntil(6000) { ui.runOnIdle { model.chat?.rows?.any { it.text == "A prior note" } == true } }
        ui.runOnIdle { assertEquals("", model.styled(model.bot!!).activity) }
        assertTrue(submitted.isEmpty())
    }

    @Test fun interimTextAndOverlappingToolsKeepOneCurrentAnswer() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep this note")
        ui.runOnIdle {
            model.set("toolStyle", "line")
            model.set("markdown", false)
        }
        fun frame(type: String, vararg pairs: Pair<String, Any?>) {
            push(type, obj(*pairs).put("run_id", "review"))
        }
        frame("message.start")
        frame("message.delta", "text" to "Checking", "segment" to 0, "offset" to 0)
        frame("message.interim", "text" to "Checking the gallery…", "already_streamed" to true)
        frame("tool.start", "id" to "shelves", "name" to "Reading shelves")
        frame("tool.start", "id" to "labels", "name" to "Reading labels")
        frame("tool.complete", "id" to "labels", "summary" to "Two labels")
        waitFor(hasText("Reading shelves · 2 steps"))
        frame("message.delta", "segment" to 1, "text" to "Found the")
        frame("message.delta", "segment" to 1, "text" to "the picture", "offset" to 6)
        waitFor(hasText("Found the picture"))
        frame("tool.complete", "id" to "shelves", "summary" to "One shelf")
        frame("session.info", "running" to false)
        ui.waitUntil(6000) { ui.runOnIdle { model.chat?.running == false } }
        frame("message.complete", "text" to "Found the painting.", "persisted_turn" to obj("final_assistant_row_id" to 488))
        waitFor(hasText("Found the painting."))
        ui.runOnIdle {
            val chat = requireNotNull(model.chat)
            assertEquals(listOf("Checking the gallery…", "One shelf", "Two labels", "Found the painting."),
                chat.rows.takeLast(4).map { it.text })
            assertEquals(488L, chat.rows.last().rowId)
            assertFalse(chat.rows.any { it.partial })
            assertEquals("Keep this note", model.draft().text)
        }
        assertTrue(submitted.isEmpty())
    }

    @Volatile private var viewerQaWire: ViewerQaLoopback? = null

    private fun viewerQa(scenario: ViewerQaCase) {
        val fixture = ViewerQaLoopback(scenario, server.port)
        viewerQaWire = fixture
        if (scenario == ViewerQaCase.PROFILE) flagsEnabled = true
        if (scenario == ViewerQaCase.HISTORY || scenario == ViewerQaCase.EXPIRY) results.addAll(0, viewerQaHistory())
        signIn()
        ViewerQaFlows(ui, ui.activity, fixture) {
            offlineLaunch = true
            assertTrue(checkNotNull(stream).close(1011, "Fictional gateway stopped"))
        }.exercise()
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && mutations.isEmpty() && choices.isEmpty())
        assertTrue(requests.none { it in setOf("prompt.submit", "session.create", "session.mutate",
            "approval.respond", "file.attach", "image.attach_bytes", "/api/files/upload-stream", "config.set") })
    }

    @Test fun toolNoticesIgnoreReplayAndStayOnTheOriginalTabAndChat() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep this note")
        ui.runOnIdle { model.selectTab("more") }
        push("tool.start", obj("id" to "first", "name" to "computer_use", "replayed" to true))
        push("tool.complete", obj("id" to "first", "result" to "done", "replayed" to true))
        ui.waitUntil(6500) { ui.runOnIdle { model.chat?.rows?.any { it.key == "first" && !it.partial } == true } }
        ui.onNodeWithTag("presence.banner").assertDoesNotExist()
        ui.runOnIdle { assertTrue(model.screens.state.tools.isEmpty()) }
        push("tool.start", obj("id" to "second", "name" to "browser_navigate", "summary" to "Checking the sample"))
        waitFor(hasTestTag("presence.banner"))
        click(hasTestTag("presence.watch"))
        waitFor(hasTestTag("viewer.browser"))
        ui.runOnIdle {
            assertEquals("room", model.screens.origin?.use?.sid)
            assertEquals("default", model.screens.origin?.use?.profile)
            assertEquals("more", model.nav.tab)
        }
        click(hasTestTag("viewer.close"))
        ui.runOnIdle { assertEquals("more", model.nav.page) }
        push("message.complete", obj("run_id" to "first", "text" to "All done"))
        ui.waitUntil(6500) { ui.runOnIdle { model.screens.state.tools.isEmpty() } }
        ui.runOnIdle { model.selectTab("bots") }
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Keep this note")
        assertTrue(submitted.isEmpty())
    }

    @Test fun viewerQaOnlyTheChosenBrowserTabAndEpochPaint() = viewerQa(ViewerQaCase.TABS)
    @Test fun viewerQaSwitchingBotsKeepsTheOriginalQuestionAndDraftLocal() = viewerQa(ViewerQaCase.PROFILE)
    @Test fun viewerQaProtectedFieldsAndCancelledRequestsCannotGrantControl() = viewerQa(ViewerQaCase.CONSENT)
    @Test fun viewerQaBrowserEntryAndPromptStayBoundToTheSelectedTab() = viewerQa(ViewerQaCase.ENTRY)
    @Test fun viewerQaBrowserFocusLossReturnsControlBeforeRefocus() = viewerQa(ViewerQaCase.FOCUS)
    @Test fun viewerQaComputerZoomHandoffAndFocusLossClearLocalModifiers() = viewerQa(ViewerQaCase.HANDOFF)
    @Test fun viewerQaLostDisplayLeaseLeavesTheOtherViewerInControl() = viewerQa(ViewerQaCase.CONTEST)
    @Test fun viewerQaReadOnlyGatewayCanWatchBothWithoutTakingControl() = viewerQa(ViewerQaCase.READ_ONLY)
    @Test fun viewerQaGatewayDisconnectRemovesBothLiveActionsAndKeepsTheDraft() = viewerQa(ViewerQaCase.OFFLINE)
    @Test fun viewerQaOnlyReviewedPublicStepsLoadAndRetry() = viewerQa(ViewerQaCase.HISTORY)
    @Test fun viewerQaGoneStepStaysExpiredAcrossReopening() = viewerQa(ViewerQaCase.EXPIRY)

    @Test fun replyBannerOpensExactChatClearsUnreadAndSuppressesReplay() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep this draft")
        ui.runOnIdle {
            model.set("banners", true)
            model.set("previews", false)
            model.selectTab("more")
        }
        val reply = obj("text" to "Fictional evening event", "run_id" to "note-1")
        push("message.complete", reply)
        waitFor(hasTestTag("reply-banner"))
        ui.onNodeWithText("Fictional evening event").assertDoesNotExist()
        ui.runOnIdle { assertTrue(model.threads.first { it.sid == "room" }.unread) }
        click(hasText("You have a new reply."))
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Keep this draft")
        ui.runOnIdle {
            assertEquals("room", model.selected?.sid)
            assertFalse(model.threads.first { it.sid == "room" }.unread)
            model.selectTab("more")
        }
        push("message.complete", reply)
        push("tool.start", obj("id" to "studio", "name" to "summary"))
        ui.waitUntil(8000) { ui.runOnIdle { model.chat?.rows?.lastOrNull()?.key == "studio" } }
        ui.onNodeWithTag("reply-banner").assertDoesNotExist()
        ui.runOnIdle {
            assertFalse(model.threads.first { it.sid == "room" }.unread)
            assertEquals(1, model.chat!!.rows.count { it.key == "note-1" })
        }
        assertTrue(submitted.isEmpty())
    }

    @Test fun backgroundAndCreditNoticesAreIndependentAndClearByScope() {
        signIn()
        val owner = ui.runOnIdle {
            model.set("notifications", true)
            model.set("notify-turnDone", false)
            model.selectTab("more")
            model.account!!.key
        }
        try {
            push("message.complete", obj("text" to "Here is a description", "run_id" to "quiet"))
            push("notification.show", obj("id" to "credit", "key" to "credits.restored", "text" to "Restored"), "")
            push("terminal.close", obj("process_id" to "press"))
            push("turn.error", obj("error" to "Fictional outage", "run_id" to "failed"))
            ui.waitUntil(8000) { delivered(owner).size >= 3 }
            assertEquals(setOf(AlertKind.BACKGROUND, AlertKind.CREDIT, AlertKind.FAILURE), delivered(owner).map { it.kind }.toSet())
            assertEquals(1, requests.count { it == "process.list" })
            push("notification.clear", obj("key" to "credits.restored"), "")
            ui.waitUntil(8000) { delivered(owner).size == 2 }
            ui.runOnIdle { model.set("notify-turnError", false) }
            ui.waitUntil(8000) { delivered(owner).size == 1 }
            assertEquals(AlertKind.BACKGROUND, delivered(owner).single().kind)
        } finally {
            ui.runOnIdle { model.set("notifications", false) }
            ui.waitUntil(8000) { delivered(owner).isEmpty() }
        }
    }

    @Test fun sessionInfoUsesLiveReadingsAndCopiesOnlyDisplayedFields() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep private draft")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        click(hasContentDescription("Chat Actions"))
        click(hasText("Session Info"))
        waitFor(hasTestTag("session.info"))
        waitFor(hasText("15.1K"))
        waitFor(hasText("25%", substring = true))
        assertEquals(1, usageRequests.size)
        assertEquals("rt", usageRequests.single().text("session_id"))
        assertEquals(1, requests.count { it == "session.context_breakdown" })
        push("session.info", obj("model" to "Studio", "provider" to "Canvas",
            "reasoning_effort" to "high", "fast" to true, "cwd" to "/studio/show", "git_branch" to "spring"))
        push("session.usage", obj("usage" to obj("context_used" to 500, "context_max" to 1000, "total" to 16700)))
        waitFor(hasText("16.7K"))
        waitFor(hasText("50%", substring = true))
        waitFor(hasText("Studio"))
        val clipboard = ui.activity.getSystemService(android.content.ClipboardManager::class.java)
        if (androidx.test.platform.app.InstrumentationRegistry.getArguments().getString("fixtureClipboard") == "true") {
            try {
                click(hasTestTag("session.info.copy") and isEnabled())
                waitFor(hasText("Copied"))
                val copied = ui.runOnIdle { clipboard.primaryClip?.getItemAt(0)?.text?.toString().orEmpty() }
                assertTrue(copied.contains("Chat ID: room"))
                assertTrue(copied.contains("16.7K") && copied.contains("spring"))
                assertFalse(copied.contains("fictional") || copied.contains("Keep private draft") || copied.contains("/api/"))
                ui.onNodeWithTag("session.info.id").performScrollTo().performClick()
                assertEquals("room", ui.runOnIdle { clipboard.primaryClip?.getItemAt(0)?.text.toString() })
            } finally {
                if (android.os.Build.VERSION.SDK_INT >= 28) clipboard.clearPrimaryClip()
            }
        }
        click(hasTestTag("session.info.back"))
        waitFor(hasTestTag("composer") and hasText("Keep private draft"))
        assertEquals(1, usageRequests.size)
        assertTrue(submitted.isEmpty())
    }

    @Test fun historicSessionInfoNeverResumesOrBorrowsTheCurrentChat() {
        includeSavedSession = true
        signIn()
        val before = requests.count { it == "session.resume" }
        click(hasTestTag("tab-sessions"))
        val menu = hasText("Winter sketches") and hasClickAction()
        waitFor(menu)
        ui.onNode(menu).performSemanticsAction(SemanticsActions.OnLongClick)
        click(hasText("Session Info"))
        waitFor(hasText("Sketch"))
        waitFor(hasText("Telegram"))
        waitFor(hasText("earlier"))
        ui.onNodeWithText("Cost").assertDoesNotExist()
        ui.onNodeWithText("room").assertDoesNotExist()
        click(hasTestTag("session.info.back"))
        assertEquals(before, requests.count { it == "session.resume" })
        assertTrue(usageRequests.isEmpty())
        assertEquals("room", ui.runOnIdle { model.selected?.sid })
    }

    @Volatile private var quickQaGateway: QuickQaGateway? = null

    private fun quickQaCase(workflow: QuickQaFlows.() -> Unit) {
        val wire = QuickQaGateway(server.port, bot, room)
        quickQaGateway = wire
        canonical = true
        signIn()
        QuickQaFlows(ui, wire, { model }, disk, { restart() }, ::findWorkspace).exercise(workflow)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && mutations.isEmpty() && choices.isEmpty())
        assertEquals(if (wire.submission.isEmpty()) 0 else 1, requests.count { it == "prompt.submit" })
    }

    @Test fun m23QuickQaLegacyLayout() = quickQaCase(QuickQaFlows::legacyLayout)
    @Test fun m23QuickQaPersonalPage() = quickQaCase(QuickQaFlows::personalPage)
    @Test fun m23QuickQaRepairAfterConflict() = quickQaCase(QuickQaFlows::repairAfterConflict)

    @Test fun m24QuickQaLinkedPrompt() = quickQaCase(QuickQaFlows::linkedPrompt)
    @Test fun m24QuickQaEditRoutine() = quickQaCase(QuickQaFlows::editRoutine)
    @Test fun m24QuickQaReadOnlySchedule() = quickQaCase(QuickQaFlows::readOnlySchedule)
    @Test fun m24QuickQaAmbiguousRoutine() = quickQaCase(QuickQaFlows::ambiguousRoutine)

    @Test fun m25QuickQaChangedTask() = quickQaCase(QuickQaFlows::changedTask)
    @Test fun m25QuickQaUncertainJob() = quickQaCase(QuickQaFlows::uncertainJob)
    @Test fun m25QuickQaCardRecovery() = quickQaCase(QuickQaFlows::cardRecovery)
    @Test fun m25QuickQaOwningRequest() = quickQaCase(QuickQaFlows::owningRequest)

    @Test fun m26QuickQaInlineAnswer() = quickQaCase(QuickQaFlows::inlineAnswer)
    @Test fun m26QuickQaUnconfirmedAsk() = quickQaCase(QuickQaFlows::unconfirmedAsk)

    private fun prepareFavoriteQuestion() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep this for later")
        ui.runOnIdle {
            val scope = com.hqbot.android.quick.QuickScope.from(model.api!!)
            val tile = com.hqbot.android.quick.makeTile("inline-ask", scope, id = "tour").change(
                "bot" to "default", "name" to "Ask Maple", "gatewayId" to scope.account).resize("wide")
            model.saveFavorites(obj("tiles" to JSONArray().put(tile.data), "seeded" to true))
        }
        findWorkspace("Favorites", "quick actions")
        waitFor(hasTestTag("quick.ask.tour"))
        ui.onNodeWithTag("quick.ask.tour").performTextReplacement("When does it open?")
        click(hasTestTag("quick.ask.review") and isEnabled())
        waitFor(hasTestTag("quick.ask.send") and isEnabled())
        assertTrue(submitted.isEmpty())
    }

    @Test fun favoriteInlineQuestionReturnsToItsCardAndKeepsTheComposerDraft() {
        prepareFavoriteQuestion()
        val prior = ui.runOnIdle { model.draft() }
        click(hasTestTag("quick.ask.send") and isEnabled())
        waitFor(hasText("The gallery opens on Friday."))
        assertEquals(listOf("When does it open?"), submitted.toList())
        ui.runOnIdle {
            assertEquals("quick-actions", model.nav.page)
            assertEquals(prior, model.draft())
            assertTrue(model.unconfirmed.isEmpty())
            assertEquals(model.selected!!.key, model.favoriteQuestions["tour"]!!.thread)
        }
        click(hasText("Open chat") and hasClickAction())
        waitFor(hasTestTag("composer") and hasText("Keep this for later"))
        verifyGalleryReply()
        assertEquals("room", ui.runOnIdle { model.selected?.sid })
        assertEquals(1, submitted.size)
    }

    @Test fun favoriteQuestionRejectsAStaleReviewAndKeepsTheDraft() {
        prepareFavoriteQuestion()
        val request = ui.runOnIdle {
            val source = model.api!!
            val tile = com.hqbot.android.quick.QuickTile(model.prefs.child("quickBoard").rows("tiles").single())
            FavoriteRowHost(model, source).question(tile, "When does it open?")!!
        }
        ui.runOnIdle {
            val ref = model.selected!!
            model.chats[ref.key] = model.chats.getValue(ref.key).copy(running = true)
            assertFalse(model.askHere(request))
        }
        ui.waitForIdle()
        ui.onNodeWithTag("quick.ask.send").assertDoesNotExist()
        assertTrue(submitted.isEmpty())
        ui.runOnIdle {
            assertTrue(model.favoriteQuestions.isEmpty())
            assertEquals("Keep this for later", model.draft().text)
        }
    }

    private fun hermesJobCase(scenario: HermesJobCase, workflow: HermesJobWorkflows.() -> Unit) {
        flagsEnabled = true // Maple and Ivy share a gateway. Maple's chat stays selected.
        val gateway = HermesJobGateway(scenario, address)
        hermesJobChecks = gateway
        signIn()
        HermesJobWorkflows(ui, gateway, { model }, ::findWorkspace, { restart() }) {
            push("cron.changed", obj("profile" to "ivy"), session = "")
        }.exercise(workflow)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && ranCommands.isEmpty() && sessionEdits.isEmpty())
        assertTrue(requests.none { it in setOf("prompt.submit", "session.mutate", "config.set", "slash.exec") })
        assertEquals(listOf("Saved studio note"), results.map { it.text("content") })
    }

    @Test fun w01HermesSearchPauseResumeAndDeleteOnlyTheChosenBotsJob() =
        hermesJobCase(HermesJobCase.LIFECYCLE, HermesJobWorkflows::lifecycle)

    @Test fun w01HermesFallbackListsKeepTheReadOnlyBotLocked() =
        hermesJobCase(HermesJobCase.RESTRICTED, HermesJobWorkflows::restricted)

    @Test fun w02HermesWeeklyEditKeepsTheGatewayClockOwnerModelAndFirstRun() =
        hermesJobCase(HermesJobCase.WEEKLY, HermesJobWorkflows::weekly)

    @Test fun w02HermesScriptRenameRechecksAConcurrentEditAndPreservesTheNewInterval() =
        hermesJobCase(HermesJobCase.SCRIPT, HermesJobWorkflows::scriptConflict)

    @Test fun w02HermesQuickScheduleRequiresReviewAndUndoRestoresTheCapture() =
        hermesJobCase(HermesJobCase.QUICK) { quickCapture(uncertain = false) }

    @Test fun w04HermesQuickScheduleStartsOnlyAfterSeparateFirstRunReview() =
        hermesJobCase(HermesJobCase.FIRST) { quickCapture(uncertain = false, immediate = true) }

    @Test fun w02HermesMissingCreateReceiptShowsTheSavedJobBeforeAnyRetry() =
        hermesJobCase(HermesJobCase.UNCERTAIN) { quickCapture(uncertain = true) }

    @Test fun w03HermesTemplateRequiresItsFieldsAndReloadsTheGeneratedPromptAndSchedule() =
        hermesJobCase(HermesJobCase.TEMPLATE) { template(stale = false) }

    @Test fun w03HermesChangedTemplateKeepsTheDraftAndPreventsInstantiation() =
        hermesJobCase(HermesJobCase.STALE_TEMPLATE) { template(stale = true) }

    @Test fun w04HermesRunOnceLeavesTheSameJobPausedWithoutResumingTheWholeSchedule() =
        hermesJobCase(HermesJobCase.ONCE, HermesJobWorkflows::runPaused)

    @Test fun w04HermesResumeRunAndPauseKeepTheLiveTranscriptAndFiledOutputSeparate() =
        hermesJobCase(HermesJobCase.HISTORY, HermesJobWorkflows::history)

    @Test fun w05HermesIvyRunDismissalSurvivesRestartWithoutHidingOverdueOrLaterFailures() =
        hermesJobCase(HermesJobCase.OVERDUE, HermesJobWorkflows::overdue)

    @Test fun w05HermesCombinedReviewDismissesOnlyVisibleFailuresAndSupportsUndo() =
        hermesJobCase(HermesJobCase.FAILURES, HermesJobWorkflows::combinedFailures)

    @Test fun w06HermesExplicitReadAndUnreadSurviveReopeningBothInboxRoutes() =
        hermesJobCase(HermesJobCase.INBOX, HermesJobWorkflows::inboxReadback)

    @Test fun w06HermesWrongReadReceiptKeepsTheResultAndRefreshReconcilesOnlyIvy() =
        hermesJobCase(HermesJobCase.RECEIPT, HermesJobWorkflows::inboxReceipt)

    private fun saveGalleryRoutine(job: String = "brief") {
        val steps = JSONArray().put(obj("id" to "intro", "kind" to "send", "bot" to "default",
            "message" to "When does the gallery open?"))
            .put(obj("id" to "follow", "kind" to "run-job", "job" to "default|$job", "jobName" to "Studio summary"))
        ui.runOnIdle {
            val tile = obj("kind" to "routine", "id" to "visit", "name" to "Plan the tour",
                "gatewayId" to model.account!!.key, "steps" to steps, "wide" to true)
            model.saveFavorites(obj("tiles" to JSONArray().put(tile), "seeded" to true))
        }
    }

    private fun openGalleryRoutine() {
        findWorkspace("Favorites", "quick actions")
        waitFor(hasTestTag("quick.tile.visit"))
        click(hasText("Plan the tour"))
        waitFor(hasText("Review routine"))
    }

    @Test fun favoriteRoutineChecksTheLastJobBeforeOfferingTheFirstMessage() {
        showFavoriteJob = true
        signIn()
        saveGalleryRoutine("missing")
        openGalleryRoutine()
        waitFor(hasText("Step 2 · The schedule could not be verified", substring = true))
        ui.onNodeWithTag("quick.ask.send").assertDoesNotExist()
        ui.onNodeWithTag("quick.review.open").assertDoesNotExist()
        click(hasTestTag("quick.review.retry"))
        waitFor(hasText("Step 2 · The schedule could not be verified", substring = true))
        assertTrue(submitted.isEmpty())
        assertEquals(0, favoriteRuns.get())
    }

    @Test fun favoriteRoutineSurvivesRestartAndDoesNotReplayAcceptedSteps() {
        showFavoriteJob = true
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep this studio note")
        saveGalleryRoutine()
        restart()
        openGalleryRoutine()
        waitFor(hasTestTag("quick.ask.send") and isEnabled())
        assertTrue(submitted.isEmpty())
        ui.onNodeWithTag("quick.ask.send").performScrollTo().performClick()
        waitFor(hasText("1. Message · Message accepted"))
        assertEquals(listOf("When does the gallery open?"), submitted.toList())
        assertEquals("Keep this studio note", ui.runOnIdle { model.draft().text })
        restart()
        openGalleryRoutine()
        waitFor(hasText("1. Message · Message accepted"))
        ui.onNodeWithTag("quick.ask.send").assertDoesNotExist()
        waitFor(hasTestTag("quick.review.job") and isEnabled())
        ui.onNodeWithTag("quick.review.job").performScrollTo().performClick()
        waitFor(hasText("Run job now?"))
        click(hasText("Cancel") and hasAnyAncestor(isDialog()))
        assertEquals(0, favoriteRuns.get())
        ui.onNodeWithTag("quick.review.job").performScrollTo().performClick()
        click(hasTestTag("quick.confirm") and isEnabled())
        waitFor(hasText("2. Review a job · Run requested"))
        assertEquals(1, favoriteRuns.get())
        assertEquals(1, submitted.size)
        assertEquals("Keep this studio note", ui.runOnIdle { model.draft().text })
    }

    @Test fun favoriteCardsRecheckTaskAndJobAndOpenTheirExactDetails() {
        taskRows = JSONArray().put(obj("id" to "finish", "title" to "Check the lamps", "who" to "me",
            "status" to "open", "rev" to 2))
        showFavoriteJob = true
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Keep the gallery draft")
        val original = ui.runOnIdle {
            val owner = model.account!!.key
            val scope = com.hqbot.android.quick.QuickScope.from(model.api!!)
            val list = com.hqbot.android.quick.makeTile("tasks", scope, id = "lamps").change(
                "gatewayId" to owner, "taskView" to "inbox", "name" to "Studio tasks").resize("wide")
            val job = com.hqbot.android.quick.makeTile("job-card", scope, id = "brief").change(
                "gatewayId" to owner, "job" to "default|brief", "name" to "Daily summary").resize("wide")
            model.saveFavorites(obj("tiles" to JSONArray().put(list.data).put(job.data), "seeded" to true))
            model.selected!!.key
        }
        findWorkspace("Favorites", "quick actions")
        waitFor(hasTestTag("quick.task.0") and isEnabled())
        click(hasTestTag("quick.task.0"))
        waitFor(hasText("Mark task done?"))
        click(hasText("Cancel") and hasAnyAncestor(isDialog()))
        assertEquals(0, favoriteTaskWrites.get())
        click(hasTestTag("quick.task.0"))
        click(hasTestTag("quick.confirm") and isEnabled())
        ui.waitUntil(8000) { favoriteTaskWrites.get() == 1 }
        assertEquals("done", taskRows.getJSONObject(0).text("status"))
        waitFor(hasTestTag("quick.job.0") and isEnabled())
        click(hasTestTag("quick.job.0"))
        waitFor(hasText("Run job now?"))
        assertEquals(0, favoriteRuns.get())
        click(hasTestTag("quick.confirm") and isEnabled())
        ui.waitUntil(8000) { favoriteRuns.get() == 1 }
        waitFor(hasTestTag("quick.job.0") and !isEnabled())
        click(hasTestTag("quick.detail.0") and isEnabled() and hasAnyAncestor(hasTestTag("quick.tile.brief")))
        waitFor(hasText("Check the gallery schedule"))
        ui.onNodeWithTag("work.pin.job").assertExists()
        ui.runOnIdle {
            assertEquals("jobs", model.nav.page)
            assertEquals("Keep the gallery draft", model.drafts[original]?.text)
            assertTrue(model.sending.isEmpty())
        }
        assertEquals(1, favoriteRuns.get())
        assertEquals(1, favoriteTaskWrites.get())
        assertTrue(submitted.isEmpty())
    }

    @Test fun signInResumeStreamAndRestoreEncryptedDraft() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("When does it open?")
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(12000) { ui.runOnIdle {
            model.chat?.rows?.lastOrNull()?.text == "The gallery opens on Friday." && model.draft().text.isEmpty()
        } }
        assertEquals(listOf("When does it open?"), submitted.toList())
        val key = ui.runOnIdle { model.account!!.key }
        assertFalse(disk.read("$key/login").toString().contains("fictional-example"))
        ui.onNodeWithTag("composer").performTextReplacement("Keep this draft until Monday")
        ui.runOnIdle { model.foreground(false) }
        val record = ui.runOnIdle { model.selected!!.key }
        ui.waitUntil(7000) { disk.read("$key/draft/" + record)?.text("text") == "Keep this draft until Monday" }
        restart()
        ui.onNodeWithTag("composer").assertTextContains("Keep this draft until Monday")
        assertEquals(listOf("When does it open?"), submitted.toList())
    }

    private fun reviseFixture(authority: Boolean, loseReply: Boolean = false) {
        canonical = authority
        results += obj("row_id" to 2, "role" to "assistant", "content" to "Previous answer")
        signIn()
        ui.waitUntil(15_000) {
            ui.runOnIdle {
                val chat = model.chat
                chat != null && model.loading[chat.thread.key] != true && chat.runtime == "rt" &&
                    chat.revision >= 0 && chat.generation == 2L && chat.rows.map { it.rowId } == listOf(1L, 2L)
            }
        }
        val words = if (loseReply) "Interrupt this fictional turn" else "When does the studio open?"
        ui.onNodeWithTag("composer").performTextReplacement("Leave this on my phone")
        ui.runOnIdle {
            val chat = requireNotNull(model.chat)
            val plan = requireNotNull(TurnPlan.from(chat, chat.rows.first(), RevisionKind.EDIT,
                requireNotNull(model.api!!.revisionProtocol()))) {
                "Unexpected edit state idle=${chat.idleForRevision}, protected=${chat.rows.first().protectedTurn}, " +
                    "roles=${chat.rows.map { it.role }}, revision=${chat.revision}"
            }
            assertTrue(model.canRevise(plan))
            model.revise(plan, words)
        }
        ui.waitUntil(15000) { ui.runOnIdle { !model.changing && model.sending.isEmpty() && submitted.isNotEmpty() &&
            (loseReply || model.chat?.running == false && model.loading.isEmpty() &&
                model.chat?.rows?.lastOrNull()?.text == "The gallery opens on Friday.") } }
        assertEquals(listOf(words), submitted.toList())
        if (authority) {
            assertEquals(1L, mutations.single().getJSONObject("payload").getLong("target_message_id"))
            assertFalse(payloads.single().has("confirm_truncate"))
        } else {
            assertTrue(mutations.isEmpty())
            assertEquals(1L, payloads.single().getLong("truncate_before_row_id"))
            assertEquals("[1,2]", payloads.single().getJSONArray("rebind_survivor_row_ids").toString())
        }
        restart()
        ui.runOnIdle {
            assertEquals("Leave this on my phone", model.draft().text)
            if (loseReply) {
                assertEquals(words, model.unconfirmed.values.single().draft.text)
                assertTrue(model.chat!!.rows.isEmpty())
            } else {
                assertTrue(model.unconfirmed.isEmpty())
                assertEquals(listOf(words, "The gallery opens on Friday."), model.chat!!.rows.map { it.text })
            }
        }
        assertEquals(1, submitted.size)
        assertEquals(if (authority) 1 else 0, mutations.size)
    }

    @Test fun mobileEditReplacesTheFirstTurnOnceAndSurvivesRestart() = reviseFixture(false)
    @Test fun canonicalEditRewindsBeforeResubmittingAndSurvivesRestart() = reviseFixture(true)
    @Test fun lostResubmitAfterCutKeepsBothDraftsWithoutReplaying() = reviseFixture(true, loseReply = true)

    private val sessionDirection = mutableStateOf<androidx.compose.ui.unit.LayoutDirection?>(null)
    @Volatile private var sessionsQaGateway: SessionsQaGateway? = null

    private fun sessionsQaCase(scenario: SessionsQaCase) {
        val wire = SessionsQaGateway(scenario, server.port, bot)
        sessionsQaGateway = wire
        canonical = true
        signIn()
        val rtl = sessionDirection.value?.let { it == androidx.compose.ui.unit.LayoutDirection.Rtl }
            ?: (ui.activity.resources.configuration.layoutDirection == android.view.View.LAYOUT_DIRECTION_RTL)
        SessionsQaUi(ui, wire, { model }, disk, { restart() }, ::findWorkspace, rtl).exercise()
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && payloads.isEmpty() && mutations.isEmpty() && sessionEdits.isEmpty())
        assertTrue(ranCommands.isEmpty() && choices.isEmpty())
    }

    @Test fun c02MirroredEdgeGestureKeepsTheSelectedBotAndProject() {
        ui.runOnIdle { sessionDirection.value = androidx.compose.ui.unit.LayoutDirection.Rtl }
        sessionsQaCase(SessionsQaCase.BROWSE)
    }

    @Test fun c01c02c08ScopedHistoryAndProjects() = sessionsQaCase(SessionsQaCase.BROWSE)
    @Test fun c03LiveTriage() = sessionsQaCase(SessionsQaCase.TRIAGE)
    @Test fun c04OfflinePinAndReadMarkers() = sessionsQaCase(SessionsQaCase.FLAGS)
    @Test fun c05ReviewedRenameConflict() = sessionsQaCase(SessionsQaCase.RENAME)
    @Test fun c06ArchiveUndoAndRestore() = sessionsQaCase(SessionsQaCase.ARCHIVE)
    @Test fun c07DeleteBatchWithStaleRevision() = sessionsQaCase(SessionsQaCase.DELETE)
    @Test fun c09BranchAndFork() = sessionsQaCase(SessionsQaCase.BRANCH)
    @Test fun c10ThreadDuringParentTurn() = sessionsQaCase(SessionsQaCase.THREAD)
    @Test fun c11ReviewedEdit() = sessionsQaCase(SessionsQaCase.EDIT)
    @Test fun c12RegenerateLastReply() = sessionsQaCase(SessionsQaCase.REGENERATE)
    @Test fun c13StaleAndConfirmedRewind() = sessionsQaCase(SessionsQaCase.REWIND)
    @Test fun c14c15ExactQuoteAndShare() = sessionsQaCase(SessionsQaCase.EXCERPT)
    @Test fun c16ExportAndShareHistory() = sessionsQaCase(SessionsQaCase.EXPORT)
    @Test fun c32PagedFindOccurrences() = sessionsQaCase(SessionsQaCase.FIND)

    @Test fun recordedMemoHasOneReviewedTranscriptAndResumesInTheOriginalChat() {
        memoMode = true
        signIn()
        val session = ui.runOnIdle {
            val session = MemoSession(model.account!!.key, model.selected!!.key) {}
            model.beginMemo(session)
            model.attachSources(listOf(AttachmentSource(uploadName, "audio/wav") { silentWave.inputStream() }),
                text = "The lighting plan", recording = session)
            session
        }
        waitFor(hasTestTag("memo.transcript"))
        val file = ui.runOnIdle {
            model.endMemo(session)
            model.draft().files.single()
        }
        click(hasTestTag("memo.chip.play"))
        waitFor(hasContentDescription("Pause Voice Memo"))
        click(hasTestTag("memo.chip.play"))
        waitFor(hasContentDescription("Play Voice Memo"))
        click(hasTestTag("memo.chip.speed"))
        assertFalse(requests.contains("/api/fs/download"))
        click(hasTestTag("draft-preview-" + file.id))
        click(hasTestTag("viewer.media.speed") and isEnabled())
        click(hasText("1.5×"))
        waitFor(hasText("Playback speed · 1.5×"))
        click(hasTestTag("viewer.close"))
        assertFalse(received)
        assertFalse(requests.contains("/api/audio/transcribe"))
        click(hasTestTag("memo.transcript"))
        click(hasTestTag("memo.transcript.request"))
        waitFor(hasTestTag("memo.transcript.words") and hasText("Copper samples") and isEnabled())
        ui.onNodeWithTag("memo.transcript.words").performTextReplacement("Brass samples")
        click(hasTestTag("memo.transcript.apply") and isEnabled())
        waitFor(hasText("Edit transcript"))
        assertTrue(submitted.isEmpty())
        assertFalse(received)
        restart()
        waitFor(hasText("Edit transcript"))
        ui.runOnIdle {
            assertEquals(DraftMemo(file.id, "Brass samples"), model.draft().recording)
            assertEquals("The lighting plan", model.draft().text)
        }
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(18000) { ui.runOnIdle {
            model.sending.isEmpty() && model.chat?.rows?.lastOrNull()?.text == "The gallery opens on Friday."
        } }
        assertEquals(listOf("MEDIA:\"$storedFile\"\n\nVoice memo transcript: Brass samples\n\nThe lighting plan"), submitted.toList())
        assertEquals(1, requests.count { it == "/api/audio/transcribe" })
        assertEquals(1, requests.count { it == "/api/files/upload-stream" })
        assertEquals(1, requests.count { it == "file.attach" })
        assertEquals(staged.substringBeforeLast('/'), deleteRequest!!.getString("path"))
        ui.runOnIdle {
            val sent = model.chat!!.rows.last { it.role == "user" }
            assertEquals("Voice Memo: Brass samples\nThe lighting plan", sent.text)
            assertEquals(storedFile, sent.media.single().path)
            assertTrue(sent.media.single().recorded)
            assertNull(model.draft().recording)
        }
        waitFor(hasText("Brass samples"))
        waitFor(hasText("The lighting plan"))
        ui.onAllNodesWithText(storedFile, substring = true).assertCountEquals(0)
        assertFalse(requests.contains("/api/fs/download"))
        click(hasText("Brass samples") and hasClickAction())
        click(hasText("Play Voice Memo"))
        waitFor(hasTestTag("memo.play") and hasContentDescription("Pause Voice Memo"))
        click(hasTestTag("memo.play"))
        waitFor(hasTestTag("memo.play") and hasContentDescription("Play Voice Memo"))
        ui.onNodeWithTag("memo.seek").performSemanticsAction(SemanticsActions.SetProgress) { it(.25f) }
        click(hasTestTag("memo.speed"))
        click(hasTestTag("memo.play"))
        waitFor(hasTestTag("memo.play") and hasContentDescription("Pause Voice Memo"))
        click(hasTestTag("memo.close"))
        ui.waitUntil(5000) { ui.onAllNodesWithTag("memo.play").fetchSemanticsNodes().isEmpty() }
        assertEquals(1, requests.count { it == "/api/fs/download" })
        assertEquals(1, submitted.size)
        assertEquals(1, requests.count { it == "/api/audio/transcribe" })
    }

    @Volatile private var smallFileRecovery = false
    private val smallFileRequests = CopyOnWriteArrayList<String>()

    private fun twoSmallFiles(): List<Picked> {
        smallFileRecovery = true
        signIn()
        ui.runOnIdle {
            model.attachSources(listOf("first.txt", "second.txt").map { name ->
                AttachmentSource(name, "text/plain") { name.byteInputStream() }
            }, text = "Keep the two notes")
        }
        ui.waitUntil(15000) { ui.runOnIdle { model.transfers.isEmpty() && model.draft().files.size == 2 } }
        return ui.runOnIdle { model.draft().files }
    }

    @Test fun openingADraftWithAMissingPartKeepsTheOtherFileAfterRestart() {
        val files = twoSmallFiles()
        val owner = ui.runOnIdle { model.account!!.key }
        val path = owner + "/attachment/" + files.last().id + "/0"
        ui.waitUntil(5000) { disk.hasAttachmentPart(path) }
        disk.remove(path)
        restart()
        waitFor(hasTestTag("attachment.unavailable-" + files.last().id))
        ui.onNodeWithTag("composer").assertTextContains("Keep the two notes")
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(5000) { ui.runOnIdle { model.sending.isEmpty() } }
        assertTrue(smallFileRequests.isEmpty())
        assertTrue(submitted.isEmpty())
        click(hasContentDescription("Remove second.txt"))
        ui.runOnIdle {
            assertEquals(files.take(1), model.draft().files)
            assertEquals("Keep the two notes", model.draft().text)
        }
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(10000) { submitted.size == 1 }
        assertEquals(listOf("first.txt"), smallFileRequests.toList())
        assertTrue(submitted.single().contains("first.txt"))
        assertFalse(submitted.single().contains("second.txt"))
    }

    @Test fun retryOnlyTheFailedFileBeforeExplicitlySendingTheDraft() {
        val files = twoSmallFiles()
        val original = ui.runOnIdle { model.draft() }
        click(hasTestTag("send") and isEnabled())
        waitFor(hasTestTag("attachment.retry") and isEnabled())
        assertEquals(listOf("first.txt", "second.txt"), smallFileRequests.toList())
        assertTrue(submitted.isEmpty())
        assertEquals(original, ui.runOnIdle { model.draft() })
        click(hasTestTag("attachment.retry") and isEnabled())
        waitFor(hasTestTag("draft-preview-" + files.last().id) and hasText("Uploaded"))
        val pending = listOf("first.txt", "second.txt", "second.txt")
        assertEquals(pending, smallFileRequests.toList())
        assertTrue(submitted.isEmpty())
        assertEquals(original, ui.runOnIdle { model.draft() })
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(10000) { submitted.size == 1 && ui.runOnIdle { model.sending.isEmpty() } }
        assertEquals(pending, smallFileRequests.toList())
        val body = submitted.single()
        assertTrue(body.endsWith("Keep the two notes"))
        assertTrue(body.indexOf("first.txt") >= 0 && body.indexOf("first.txt") < body.indexOf("second.txt"))
        assertEquals(body.indexOf("first.txt"), body.lastIndexOf("first.txt"))
        assertEquals(body.indexOf("second.txt"), body.lastIndexOf("second.txt"))
    }

    @Test fun attachmentSurvivesRestartStreamsInChunksAndCleansOnlyItsStagingFolder() {
        signIn()
        val id = ui.runOnIdle { model.account!!.key }
        ui.runOnIdle {
            model.attachSources(listOf(AttachmentSource("brief.txt", "text/plain") { uploadBytes.inputStream() }),
                text = "Review the brief")
        }
        ui.waitUntil(15000) { ui.runOnIdle { model.transfers.isEmpty() && model.draft().files.isNotEmpty() } }
        val file = ui.runOnIdle { model.draft().files.single() }
        val path = "$id/attachment/" + file.id
        assertEquals(3, disk.read(path)?.optInt("parts"))
        assertFalse(received)
        restart()
        ui.runOnIdle { assertEquals(file, model.draft().files.single()) }
        ui.onNodeWithTag("composer").assertTextContains("Review the brief")
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(18000) { ui.runOnIdle {
            model.sending.isEmpty() && model.chat?.rows?.lastOrNull()?.text == "The gallery opens on Friday."
        } }
        assertTrue(received)
        assertEquals(listOf("@file:$storedFile\n\nReview the brief"), submitted.toList())
        assertEquals(1, requests.count { it == "file.attach" })
        assertEquals(1, requests.count { it == "/api/files/upload-stream" })
        val removed = requireNotNull(deleteRequest)
        assertEquals(staged.substringBeforeLast('/'), removed.getString("path"))
        assertTrue(removed.getBoolean("recursive"))
        ui.waitUntil(7000) { disk.read(path) == null }
        for (part in 0..2) assertNull(disk.readBinary("$path/$part"))
        val gateway = ui.runOnIdle { model.api as HermesGateway }
        val chat = ui.runOnIdle { requireNotNull(model.chat) }
        val link = chat.rows.last { it.role == "user" }.media.single()
        assertEquals(storedFile, link.path)
        val copy = java.io.ByteArrayOutputStream()
        kotlinx.coroutines.runBlocking { gateway.saveAttachment(chat.thread, link, 2 * FILE_MB, copy) }
        assertArrayEquals(uploadBytes, copy.toByteArray())
        assertEquals(1, requests.count { it == "/api/fs/download" })
    }

    @Test fun encryptedBrowserStateRestoresPausedWithoutQueryOrCrossAccountTabs() {
        signIn()
        val workspaceName = BrowserProfiles.freshName()
        val (account, chat) = ui.runOnIdle { model.account!! to model.selected!!.key }
        ui.runOnIdle {
            val tabs = model.webTabs(chat)
            val loaded = tabs.update(tabs.active.id, "https://studio.example.test/guide?title=oak#samples", "Oak")
            model.updateWebTabs(chat, loaded.pin().copy(rememberTabs = true))
            model.set("webProfile", workspaceName)
            model.updateWebTabs("other", BrowserTabs(listOf(BrowserTab(address = "https://elsewhere.example.test/"))))
        }
        restart()
        val prefs = disk.read(account.key + "/prefs")!!
        assertEquals(workspaceName, prefs.text("webProfile"))
        val stored = prefs.child("browserWorkspaces")
        assertFalse(stored.has("other"))
        assertFalse(stored.toString().contains("oak", ignoreCase = true))
        assertFalse(stored.toString().contains("samples"))
        ui.runOnIdle {
            val group = model.webTabs(chat)
            assertTrue(group.active.resume)
            assertEquals("https://studio.example.test/guide", group.active.address)
            assertTrue(group.pinned)
            assertTrue(model.webTabs("other").active.address.isEmpty())
            model.demo()
        }
        ui.waitUntil(10000) { ui.runOnIdle { model.engine == Engine.DEMO } }
        ui.runOnIdle {
            assertFalse(model.prefs.has("webProfile"))
            assertTrue(model.webTabs(chat).active.address.isEmpty())
            assertTrue(model.webTabs(chat).pins.isEmpty())
        }
        assertTrue(submitted.isEmpty())
    }

    @Test fun attachedLinkRestoresAfterRestartAndSendsExactlyOneReference() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Which paint?")
        ui.runOnIdle {
            model.attachLink("studio.example.test/paint(v2)")
            model.attachLink("https://studio.example.test/paint(v2)")
            assertEquals(1, model.draft().links.size)
        }
        restart()
        waitFor(hasTestTag("draft-link-0"))
        ui.onNodeWithTag("composer").assertTextContains("Which paint?")
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(12000) { ui.runOnIdle { model.chat?.rows?.lastOrNull()?.text == "The gallery opens on Friday." &&
            model.draft().empty && model.unconfirmed.isEmpty() } }
        val reference = "@url:\u0060https://studio.example.test/paint(v2)\u0060\n\nWhich paint?"
        assertEquals(listOf(reference), submitted.toList())
        assertFalse(requests.any { it.startsWith("file.attach") || it.startsWith("image.attach") })
        restart()
        ui.runOnIdle {
            val user = model.chat!!.rows.last { it.role == "user" }
            assertEquals("Which paint?", user.text)
            assertEquals("https://studio.example.test/paint(v2)", user.media.single().website)
        }
    }

    @Test fun disconnectedSubmitIsRecoveredWithoutAnAutomaticRetry() {
        signIn()
        ui.onNodeWithTag("composer").performTextReplacement("Interrupt this fictional turn")
        click(hasTestTag("send") and isEnabled())
        ui.waitUntil(12000) { ui.runOnIdle { model.unconfirmed.size == 1 && model.sending.isEmpty() } }
        restart()
        ui.runOnIdle {
            assertEquals(1, model.unconfirmed.size)
            assertTrue(model.chat!!.rows.none { it.text == "Interrupt this fictional turn" })
        }
        assertEquals(listOf("Interrupt this fictional turn"), submitted.toList())
    }

    @Volatile private var deliverQaGateway: DeliverQaGateway? = null

    private fun deliverQaCase(workflow: DeliverQaUi.() -> Unit) {
        val wire = DeliverQaGateway(server.port, bot, room)
        deliverQaGateway = wire
        canonical = true
        signIn()
        DeliverQaUi(ui, wire, disk, { model }, ::reopenAccount, ::findWorkspace).exercise(workflow)
        assertEquals(1, logins.get())
        assertTrue(submitted.isEmpty() && payloads.isEmpty() && choices.isEmpty() && corrections.isEmpty())
        assertTrue(mutations.isEmpty() && sessionEdits.isEmpty() && ranCommands.isEmpty())
    }

    @Test fun c37DeliverQaEditSteerPauseResumeAndRemoveInOrder() = deliverQaCase { queueAndResume() }
    @Test fun c37DeliverQaPeerReplacedQueuedInputNeedsNewReview() = deliverQaCase { replacedWhileCancelling() }
    @Test fun c38DeliverQaStoredSubmissionSettlesOnceAfterReopen() = deliverQaCase { deliveredAfterDrop() }
    @Test fun c38DeliverQaIdenticalPriorTextAndRefusedRetryKeepTheSameId() = deliverQaCase { retryAfterDrop() }
    @Test fun c38DeliverQaForeignReceiptRestoreAndDismissKeepTheNewDraft() = deliverQaCase { restoreAndDismiss() }
    @Test fun c39DeliverQaChangedReasonAfterReconnectNeedsNewReviewBeforeDeny() = deliverQaCase { changedApproval() }
    @Test fun c39DirectAccessDenialSendsOnlyTheReviewedReason() = deliverQaCase { directDenial() }
    @Test fun c39DeliverQaExpiredReviewCannotApproveAfterReopen() = deliverQaCase { expiredApproval() }
    @Test fun c40DeliverQaSkipClearsOnlyOneBotsPartialAnswers() = deliverQaCase { partialAnswersByBot() }
    @Test fun c40DeliverQaReconnectLocksPeerAnswerAndPreservesLocalChoices() = deliverQaCase { lockedAfterReconnect() }
    @Test fun c40DeliverQaRevisedSecondQuestionDropsStaleChoices() = deliverQaCase { changedQuestion() }
    @Test fun m65DeliverQaSecretAndSudoAnswersStayWithTheirRequests() = deliverQaCase { sidecarInputs() }
    @Test fun m65DeliverQaVerificationStaysOutOfAlertsDraftsAndHistory() = deliverQaCase { verificationInput() }

    @Test fun accessChallengeReturnsToTheSameGatewayWithoutFollowingTheRedirect() {
        requireAccess = true
        click(hasText("I have an address"))
        fill("Gateway address", address)
        click(hasText("Continue") and isEnabled())
        waitFor(hasText("Cloudflare Access protects this gateway. Enter its service token."))
        waitFor(hasText("Access client ID") and hasSetTextAction())
        fill("Access client ID", "fixture-id")
        fill("Access client secret", "incorrect")
        click(hasText("Continue") and isEnabled())
        waitFor(hasText("Cloudflare Access declined this service token.", substring = true))
        assertEquals(2, accessAttempts.get())
        assertEquals(0, logins.get())
        ui.onNode(hasText("Gateway address") and hasSetTextAction()).assertTextContains(address)
        fill("Access client secret", "fixture-value")
        click(hasText("Continue") and isEnabled())
        fill("Username", "gallery")
        fill("Password", "fictional-example")
        click(hasText("Sign in") and isEnabled())
        click(hasText("Maple"))
        waitFor(hasText("Saved studio note"))
        assertEquals(1, logins.get())
        assertEquals(1, connections.get())
        assertTrue(requests.none { it.startsWith("/cdn-cgi/") })
        assertTrue(submitted.isEmpty())
    }
}
