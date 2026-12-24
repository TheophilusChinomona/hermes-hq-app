package com.hqbot.android

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hqbot.android.suggestions.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal data class ChatSuggestionCards(val session: SuggestionSession, val deck: SuggestionDeck, val row: String)

// Disconnecting retires the runtime immediately. Only the already admitted, in-memory deck
// may remain on its owning chat for device-only Hide, Undo and draft review. Never treat
// the retired runtime as live, even during the gap between reconnect and transcript reload.
private fun ChatSnapshot.ownsSuggestions(scope: SuggestionScope, online: Boolean): Boolean =
    if (runtime.isNotEmpty()) runtime == scope.runtimeSessionId
    else !online && suggestions?.scope == scope && suggestions.generation == generation

private fun HqModel.suggestionConnection(api: HqApi, scope: SuggestionScope, owner: String,
                                         generation: Long, subscription: String): SuggestionConnection? {
    val state = chat ?: return null
    val ref = state.thread
    val transport = this.api ?: return null
    if (account?.key != scope.accountId || ref.profile != scope.profile || ref.sid != scope.sessionId ||
        !state.ownsSuggestions(scope, online) || selected?.key != ref.key || transport.profile != scope.profile ||
        state.subscription != subscription || state.generation != generation || state.rows.none { it.key == owner } ||
        transport !== api && !(api is SuggestionDemo && transport is DemoGateway && transport.suggestions(state) === api)) return null
    val protocol = when {
        api is SuggestionDemo -> SuggestionProtocol.CANONICAL
        transport is HermesGateway && transport.authority -> SuggestionProtocol.AUTHORITY
        else -> SuggestionProtocol.SIDECAR
    }
    val ready = !changing && !switching && !state.held && state.questions.isEmpty() && activeQuestion == null &&
        loading[ref.key] != true && sending[ref.key] != true && ref.key !in transfers &&
        unconfirmed.values.none { it.thread.key == ref.key } && state.queue.none { it.status == "unknown" }
    return SuggestionConnection(api, scope, workEpoch, state.runtime.isNotEmpty() && currentGateway(transport),
        writable = !readOnly && !ref.protected && !ref.archived && !ref.hidden && !ref.fresh,
        active = inForeground && nav.page == "conversation" && !credentialsForm && pendingExit == null,
        ready = ready, running = state.running, protocol = protocol)
}

@Composable internal fun chatSuggestionCards(m: HqModel, chat: ChatSnapshot?): ChatSuggestionCards? {
    val gateway = m.api ?: return null
    val ref = chat?.thread ?: return null
    if (gateway is ClawGateway || gateway.profile != ref.profile || ref.fresh) return null
    val log = chat.suggestions
    val sample = if (gateway is DemoGateway && chat.rows.any { it.suggestionDemo }) gateway.suggestions(chat) else null
    val deck = sample?.deck ?: log?.newest ?: return null
    val owner = if (sample == null) deck.replyId else chat.rows.last { it.suggestionDemo }.key
    if (chat.rows.none { it.key == owner && it.role == "assistant" && !it.partial && !it.failed }) return null
    val scope = deck.scope
    val generation = chat.generation
    val subscription = chat.subscription
    val api = sample ?: gateway
    val store = sample?.store ?: m.suggestionStore
    val loaded by produceState(false, store, scope) {
        withContext(Dispatchers.IO) { store.ledger(scope) }
        value = true
    }
    if (!loaded) return null
    fun current() = m.suggestionConnection(api, scope, owner, generation, subscription)
    val binding = current() ?: return null
    var reload by remember(gateway, scope, subscription) { mutableStateOf<SuggestionSubmission?>(null) }
    val state = rememberSuggestionSession(binding, log?.replies ?: listOf(deck), store,
        decisions = log?.evidence.orEmpty(), announceCards = true, current = ::current) { result ->
        if (current() == null || result.scope != scope || result.generation != m.workEpoch) return@rememberSuggestionSession
        m.notice = when (result.status) {
            SuggestionStatus.STARTED -> "Started · " + result.title
            SuggestionStatus.QUEUED -> "Queued · " + result.title
            SuggestionStatus.UNCONFIRMED -> "Delivery unconfirmed. Check the chat before starting another task."
            else -> "Couldn’t start this suggestion."
        }
        if (sample == null && result.status in setOf(SuggestionStatus.STARTED, SuggestionStatus.QUEUED)) reload = result
    }
    // Let the session finish recording the receipt before replacing the transcript. In
    // particular, an unknown acknowledgement must stay visible until the user checks it.
    val receipt = reload
    if (receipt != null) {
        val view by state.state.collectAsState()
        LaunchedEffect(receipt, view.busy) {
            if (!view.busy) {
                reload = null
                if (current()?.generation == receipt.generation) m.refreshChat()
            }
        }
    }
    DisposableEffect(state) {
        m.suggestionSession = state
        onDispose { if (m.suggestionSession === state) m.suggestionSession = null }
    }
    return ChatSuggestionCards(state, deck, owner)
}

@Composable internal fun SuggestionLine(m: HqModel, cards: ChatSuggestionCards, bot: Bot) {
    fun owns(scope: SuggestionScope): Boolean {
        val state = m.chat ?: return false
        val ref = state.thread
        return cards.session === m.suggestionSession && cards.deck.scope == scope &&
            m.account?.key == scope.accountId && m.selected?.key == ref.key && ref.profile == scope.profile &&
            ref.sid == scope.sessionId && state.ownsSuggestions(scope, m.online) && m.nav.page == "conversation" &&
            m.inForeground && !m.switching && !m.changing && m.sending[ref.key] != true
    }
    SuggestionCard(cards.session, cards.deck, Modifier.fillMaxWidth().padding(vertical = 6.dp),
        botName = bot.name, onDraft = { request ->
            if (!owns(request.scope)) false else {
                val draft = m.draft().editing()
                m.edit(draft.copy(text = request.appendTo(draft.text)))
                true
            }
        }, onOpen = { scope ->
            if (owns(scope) && m.pages.any { it.id == "proactivity-beta" }) m.navigate("proactivity-beta")
        })
}
