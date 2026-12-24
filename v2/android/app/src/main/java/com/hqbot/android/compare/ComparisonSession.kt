package com.hqbot.android.compare

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.neverEqualPolicy
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import com.hqbot.android.HqApi

/**
 * A typed, in-memory navigation target. Keep the session above the chat and
 * detail surfaces. Do not encode this in a URL, saved state or navigation log.
 * A null optionId means compare all. A specific ID opens that choice directly.
 */
class ComparisonDestination internal constructor(
    val route: String,
    val cardKey: String,
    val optionId: String?,
    internal val owner: Any,
)

/** One instance per chat. No persistent storage or shared, process-wide decisions. */
class ComparisonSession internal constructor(
    private val currentApi: () -> HqApi,
    events: List<ComparisonEvent>,
) {
    private val connection = currentApi()
    private val account = connection.accountId
    private val profile = currentApi().profile
    internal val demo = currentApi().demo
    private val owner = Any()
    private var active by mutableStateOf(true)
    private var prior = events
    private val rehearsals = mutableListOf<Pair<String, ComparisonReply>>()
    private var book by mutableStateOf(ReviewBook(events), neverEqualPolicy())

    internal val available: Boolean get() {
        val api = currentApi()
        return active && connection === api && account == api.accountId && profile == api.profile && demo == api.demo &&
            (demo || account.isNotBlank())
    }

    internal val canAct: Boolean get() = available && !connection.readOnly

    internal fun refresh(events: List<ComparisonEvent>) {
        if (events == prior) return
        prior = events
        rehearsals.clear()
        book = book.apply { update(events) }
    }

    internal fun close() {
        active = false
        rehearsals.clear()
    }

    /** The sample exercises the same review and receipt reducer. It has no sender,
     * provider callback, persistence or way to enqueue a real prompt. */
    internal fun practice(proposal: Proposal, action: ComparisonAction, now: Long): Boolean {
        if (!canAct || !demo) return false
        val receipt = proposal.presentation(action) ?: return false
        val current = book
        if (!current.send(proposal, action, now) { true }) return false
        rehearsals += proposal.card.key to receipt.reply
        current.update(prior + rehearsals.map { it.second })
        book = current
        return true
    }

    internal fun practiced(card: ComparisonCard): Boolean =
        demo && rehearsals.any { it.first == card.key && it.second.ask != null }

    internal fun practicedFollowUp(card: ComparisonCard): Boolean =
        demo && rehearsals.any { it.first == card.key && it.second.ask == null }

    internal fun resetPractice() {
        if (!available || !demo) return
        rehearsals.clear()
        book = book.apply { update(prior) }
    }

    internal fun read(): ReviewBook = book

    /** Returns null for a removed, changed, ambiguous or foreign source. */
    fun destination(card: ComparisonCard, optionId: String? = null): ComparisonDestination? {
        if (!available || read().current(card.key)?.sameAs(card) != true) return null
        if (optionId != null && optionId !in card.optionIds) return null
        return ComparisonDestination(card.route, card.key, optionId, owner)
    }

    internal fun resolve(target: ComparisonDestination): ComparisonCard? {
        if (!available || target.owner !== owner) return null
        val card = read().current(target.cardKey) ?: return null
        if (target.route != card.route || target.optionId != null && target.optionId !in card.optionIds) return null
        return card
    }

    internal fun accept(proposal: Proposal, now: Long, onDraft: (String) -> Boolean): Boolean {
        if (!available) return false
        val current = book
        current.take(proposal, now) { onDraft(localDraft(demo, it)) } ?: return false
        book = current
        return true
    }
}

internal fun localDraft(demo: Boolean, text: String): String =
    if (demo) "Fictional example only. Do not contact a service.\n$text" else text

/**
 * Mount once above the current conversation's lazy message list and detail
 * navigation. Supply immutable events in transcript order. Scope them to the
 * selected account, profile and conversation. Never use a global conversation key.
 *
 * 1. Convert each assistant tool call with parseComparisonCard. Skip nulls and
 *    suppress raw arguments even for rejected shopping, travel and order calls.
 * 2. Include comparisonUserEvent for delivered user turns and queued replies,
 *    plus ComparisonTurnFinished after each completed assistant reply.
 * 3. Render ComparisonChatCard for the parsed cards. Its default is an in-place
 *    dialog. A host using onOpen should keep the destination in memory and mount
 *    ComparisonPage(destination, session, onDraft) in its detail pane.
 * 4. onDraft must append only to the owning local composer, preserving the
 *    existing text, attachments and quote. Never wire it to send or approve.
 */
@Composable
fun rememberComparisonSession(
    api: HqApi,
    conversationKey: String,
    events: List<ComparisonEvent>,
): ComparisonSession {
    val current by rememberUpdatedState(api)
    val snapshot = events.toList()
    val session = remember(api, api.accountId, api.profile, api.demo, conversationKey) {
        ComparisonSession({ current }, snapshot)
    }
    SideEffect { session.refresh(snapshot) }
    DisposableEffect(session) {
        onDispose { session.close() }
    }
    return session
}
