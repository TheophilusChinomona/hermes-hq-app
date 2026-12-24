package com.hqbot.android

import com.hqbot.android.compare.*
import org.json.JSONObject

/** Match the reviewed assistant call on a new authenticated transcript read.
 * The same visible product / order ID can recur on a replacement card. */
internal fun comparisonStillCurrent(
    chat: ChatSnapshot,
    callId: String,
    proposal: Proposal,
    action: ComparisonAction,
    response: JSONObject,
    now: Long,
    account: String? = null,
): Boolean {
    if (!response.comparisonScopeMatches(chat, account) || !response.permitsComparison(chat, proposal, now)) return false
    val records = response.comparisonWindow(chat, callId, proposal.card, account) ?: return false
    val history = Bubble.history(obj("messages" to org.json.JSONArray(records)))
    val card = history.flatMap { it.comparisons }.singleOrNull { it.callId == callId }?.card ?: return false
    if (!proposal.card.sameAs(card) || card.running) return false
    val book = ReviewBook(chat.copy(rows = history).comparisonEvents())
    val fresh = book.propose(card, proposal.itemId, proposal.ask, now, proposal.followUp) ?: return false
    return fresh.confirmedPrevious == proposal.confirmedPrevious && fresh.priorPurchases == proposal.priorPurchases &&
        fresh.action() == action
}

/** Only one foreground submission may consume a confirmed message. The regular
 * composer and recovery screens cannot manufacture or replay this permission. */
internal class ComparisonSend(
    private val gateway: HermesGateway,
    private val reviewed: ChatSnapshot,
    private val row: String,
    private val offer: ComparisonOffer,
    private val proposal: Proposal,
    private val action: ComparisonAction,
    private val active: () -> Boolean,
    private val openApproval: (String) -> Boolean,
) {
    val draft = Draft(text = action.message, input = comparisonInput(gateway.accountId, reviewed, offer.callId, proposal, action))
    val presentation = requireNotNull(proposal.presentation(action))
    val recovery = draft.copy(text = action.message.lineSequence().take(2).joinToString("\n"), uncertain = true)
    private var verified = false
    private var consumed = false
    private val handoff = ComparisonHandoff(openApproval)
    private val thread get() = reviewed.thread

    private fun owns(m: HqModel) = active() && m.api === gateway && m.currentGateway(gateway) && m.focused &&
        m.nav.page == "conversation" && !m.switching && !m.credentialsForm && !m.readOnly &&
        !gateway.readOnly && gateway.authority && m.selected?.key == thread.key &&
        m.chat?.runtime == reviewed.runtime && m.chat?.subscription == reviewed.subscription

    fun allowed(m: HqModel): Boolean =
        !consumed && owns(m) && m.comparisonReady(gateway, reviewed, row, offer, draft.input) &&
            proposal.allowedListing(previewHosts(m.accounts)) && offer.card === proposal.card && action == proposal.action() &&
            offer.card.expiresAtMillis?.let { System.currentTimeMillis() >= it } != true

    suspend fun verify(m: HqModel) {
        if (verified || !allowed(m)) throw GatewayError("Reopen the latest comparison to review it again.")
        val response = gateway.rpc("session.transcript", obj("session_id" to reviewed.runtime, "order" to "latest", "limit" to 120))
        val matches = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
            comparisonStillCurrent(reviewed, offer.callId, proposal, action, response, System.currentTimeMillis(), gateway.accountId)
        }
        if (!matches || !allowed(m)) throw GatewayError("Refresh the chat and review the latest card. Nothing was sent.")
        verified = true
    }

    fun consume(chat: ChatSnapshot, message: String, candidate: Draft) {
        if (!verified || consumed || !active() || chat !== reviewed || message != action.message || candidate != draft ||
            offer.card.expiresAtMillis?.let { System.currentTimeMillis() >= it } == true) {
            throw GatewayError("This confirmation is no longer valid.")
        }
        consumed = true
    }

    suspend fun admitted(m: HqModel, receipt: Receipt) {
        val approval = action.approval ?: return
        if (!consumed || !owns(m)) return
        val opened = handoff.attempt(approval, current = {
            owns(m) && m.holdsComparisonOrder(reviewed, offer, receipt) &&
                offer.card.expiresAtMillis?.let { System.currentTimeMillis() < it } == true
        }) { gateway.comparisonHandoff(reviewed, offer.callId, proposal, action, draft.input, receipt) }
        if (!opened && owns(m)) {
            m.notice = "The Bot received the request. Check the order in ${approval.provider} before continuing."
        }
    }
}
