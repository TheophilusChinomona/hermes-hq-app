package com.hqbot.android

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.communications.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

private fun HqModel.decisionAccess(
    gateway: HermesGateway, current: ChatDecisions, caps: CommunicationCapabilities, loaded: Boolean,
): CommunicationConnection? {
    val active = chat ?: return null
    val thread = active.thread
    val scope = current.scope
    if (api !== gateway || selected?.key != thread.key || active.decisions?.scope != scope ||
        active.runtime != scope.runtimeSessionId || active.generation != scope.generation ||
        thread.sid != scope.sessionId || thread.profile != scope.profile || account?.key != scope.accountId)
        return null
    return CommunicationConnection(gateway, scope, workEpoch, focused && nav.page == "conversation",
        currentGateway(gateway), gateway.authority, !readOnly && loaded && !thread.archived && !thread.protected && !thread.fresh,
        !active.running && !active.held && active.queue.isEmpty() && active.rows.none { it.partial } &&
            !changing && sending[thread.key] != true && loading[thread.key] != true && thread.key !in transfers &&
            unconfirmed.values.none { it.thread.key == thread.key } && !draft().uncertain &&
            active.activeAdmission.isEmpty(),
        active.questions.isNotEmpty(), caps, current.profileId, current.authorityEpoch)
}

@Composable internal fun chatCommunicationCards(m: HqModel, snapshot: ChatSnapshot?): CommunicationSession? {
    val api = m.api as? HermesGateway ?: return null
    val log = snapshot?.decisions ?: return null
    if (log.transcript.cards.isEmpty() || api.profile != log.scope.profile || api.accountId != log.scope.accountId) return null
    val scope = log.scope
    val memory = m.cardMemory
    var capabilities by remember(api, scope, log.tools) { mutableStateOf(log.tools) }
    var restored by remember(api, scope, log.transcript) { mutableStateOf(false) }
    val token = m.workEpoch
    val subscription = snapshot.subscription
    val latest by rememberUpdatedState(log)
    val recovered by rememberUpdatedState(restored)
    val grants by rememberUpdatedState(capabilities)
    val state = remember(api, scope, subscription, memory, token) {
        CommunicationSession(scope, memory, current = {
            if (m.chat?.subscription != subscription || m.workEpoch != token) null
            else m.decisionAccess(api, latest, grants, recovered)
        }, onOutcome = { m.cardOutcome(api, it) }, durableReserve = { card, input ->
            m.cardJournal.reserve(card, input) { m.workEpoch == token }
        })
    }

    DisposableEffect(state) { onDispose { state.close() } }
    LaunchedEffect(api, scope, log.tools) {
        if (!m.currentGateway(api) || !api.authority || !m.inForeground) return@LaunchedEffect
        val status = try { api.request("/api/plugins/hermes-hq-push/status", profile = "default") }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { return@LaunchedEffect }
        if (m.api === api && m.currentGateway(api) && latest.scope == scope)
            capabilities = log.tools.mergedWith(status)
    }
    LaunchedEffect(state, log.transcript) {
        try {
            m.cardJournal.restore(log.transcript.cards, memory)
            restored = true
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { m.notice = "Delivery records couldn’t be checked. Card responses are paused." }
        state.setTranscript(log.transcript)
    }
    val access = m.decisionAccess(api, log, capabilities, restored)
    LaunchedEffect(state, access) { state.recheck() }
    CommunicationReviewHost(state)
    return state
}

internal fun CommunicationCapabilities.mergedWith(status: JSONObject): CommunicationCapabilities {
    fun enabled(key: String, prior: Boolean) = if (status.has(key)) status.opt(key) == true else prior
    return CommunicationCapabilities(enabled("draftCards", drafts), enabled("actCards", asks), enabled("alertCards", alerts))
}

@Composable internal fun ChatDecisionLine(m: HqModel, row: Bubble, state: CommunicationSession?) {
    val modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)
    val sample = row.decisionDemo
    if (sample != null && m.engine == Engine.DEMO) {
        val demo = remember(row.key, sample) { CommunicationDemo(sample) }
        CommunicationDemoCards(demo, modifier.testTag("sample.decisions"))
    } else if (state != null && row.key in m.chat?.decisions?.keys.orEmpty()) {
        CommunicationCards(state, row.key, modifier.testTag("decision." + row.key))
    }
}
