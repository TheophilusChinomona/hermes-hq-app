package com.hqbot.android.offers

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * One in-memory owner per open conversation, shared by all its bubbles. Supply a live
 * connection lookup so the final preflight cannot use a captured, superseded account.
 * No queued mutations, retry job, disk cache, prompt RPC or durable approvals.
 */
class OfferSession(
    val scope: OfferScope,
    private val current: () -> OfferConnection?,
    private val onTasksChanged: (OfferScope) -> Unit = {},
) {
    private val mutable = MutableStateFlow(OfferSessionState())
    val state: StateFlow<OfferSessionState> = mutable.asStateFlow()
    private val operations = Mutex()
    private var version = 0L
    private var closed = false
    private var lastRevision = -1L
    private var checked: OfferConnection? = null
    private var replies = emptyMap<String, ReplyOffer>()
    private var earlier = emptyMap<String, List<ReplyOffer>>()
    private var newestClose = emptyMap<String, Long>()
    private val inserted = mutableSetOf<String>()
    private val completed = mutableMapOf<String, TaskStamp>()
    private val answered = mutableMapOf<String, OfferStatus>()
    private val uncertain = mutableMapOf<String, Attempt>()

    /** Replace with the current complete set of results, including offscreen bubbles. */
    @Synchronized
    fun setReplies(results: List<ReplyOffer>) {
        if (closed) return
        val groups = results.filter { it.scope == scope }.groupBy { it.key }
        val next = groups.mapValues { it.value.last() }
        val otherResults = groups.mapValues { (_, values) ->
            values.asReversed().map {
                when (it) {
                    is Closure -> it.copy(callId = null)
                    is Proposed -> it.copy(callId = null)
                }
            }.distinct().drop(1)
        }.filterValues { it.isNotEmpty() }
        if (next == replies && otherResults == earlier) return
        replies = next
        earlier = otherResults
        newestClose = next.values.filterIsInstance<Closure>().groupBy { it.id }
            .mapValues { (_, cards) -> cards.maxOf { it.task.rev } }
        invalidate()
    }

    /** Call when the foreground owner or transport changes, before a fresh read. */
    @Synchronized
    fun invalidate() {
        if (closed) return
        version++
        checked = null
        mutable.value = OfferSessionState(cards = replies.mapValues { (key, source) ->
            if (key in uncertain) unconfirmed(source)
            else OfferCardState(source, OfferStatus.UNCHECKED)
        })
    }

    @Synchronized
    fun close() {
        closed = true
        version++
        checked = null
        replies = emptyMap()
        earlier = emptyMap()
        newestClose = emptyMap()
        inserted.clear()
        completed.clear()
        answered.clear()
        uncertain.clear()
        mutable.value = OfferSessionState()
    }

    private fun connection(write: Boolean = false): OfferConnection? {
        val live = current() ?: return null
        if (closed || !live.active || !live.connected || write && !live.writable || live.scope != scope ||
            !scope.owns(live.api) || scope.demo && live.api !is OfferDemo && live.api !is com.hqbot.android.work.WorkDemo) return null
        return live
    }

    private fun same(live: OfferConnection?, original: OfferConnection?): Boolean =
        live != null && original != null && live.api === original.api && live.scope == original.scope &&
            live.generation == original.generation && live.writable == original.writable

    @Synchronized
    private fun usable(epoch: Long, expected: OfferConnection, write: Boolean = false): Boolean =
        !closed && version == epoch && same(connection(write), expected)

    private fun failedRead(message: String) {
        checked = null
        mutable.value = OfferSessionState(cards = replies.mapValues { (key, source) ->
            if (key in uncertain) unconfirmed(source) else unavailable(source, message)
        })
    }

    /** Reading is safe on reconnect. It never dispatches a pending decision. */
    suspend fun refresh(): Unit = operations.withLock {
        val start = synchronized(this) {
            if (closed || replies.isEmpty()) return@withLock
            val live = connection()
            if (live == null) {
                failedRead("Return to this chat and reconnect to check Tasks.")
                return@withLock
            }
            checked = null
            mutable.value = mutable.value.copy(checking = true, review = null)
            version to live
        }
        val (epoch, live) = start
        try {
            currentCoroutineContext().ensureActive()
            if (!usable(epoch, live)) return@withLock
            val board = live.api.readOffers()
            currentCoroutineContext().ensureActive()
            synchronized<Unit>(this) {
                if (usable(epoch, live)) publish(board, live, checkingAgain = true)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            synchronized<Unit>(this) {
                if (!closed && version == epoch) failedRead("Couldn’t check Tasks. Reconnect and try again.")
            }
        } finally {
            synchronized(this) {
                if (!closed && version == epoch && mutable.value.checking) {
                    failedRead("The connection changed. Check Tasks again.")
                }
            }
        }
    }

    private fun eligible(card: OfferCardState): OfferConnection? {
        val now = state.value
        if (now.busy || now.review != null || now.cards[card.source.key] !== card) return null
        val live = connection(write = true)
        if (!same(live, checked)) {
            failedRead("This chat or connection changed. Check Tasks again.")
            return null
        }
        return live
    }

    @Synchronized
    fun review(card: OfferCardState, action: OfferAction): OfferReview? {
        if (action !in card.actions) return null
        val live = eligible(card) ?: return null
        val review = OfferReview(card, action, live)
        mutable.value = mutable.value.copy(review = review)
        return review
    }

    @Synchronized
    fun cancel(review: OfferReview) {
        if (state.value.review === review) mutable.value = state.value.copy(review = null)
    }

    /**
     * Synchronous local handoff. Use draft.appendTo(currentText) inside the parent's latest
     * composer update. Return false if the parent can no longer target this conversation.
     */
    @Synchronized
    fun insertChange(card: OfferCardState, text: String, append: (OfferDraft) -> Boolean): Boolean {
        if (!card.canRequestChange || text.isBlank() || text.length > 4096 || eligible(card) == null) return false
        val key = card.source.key
        if (!inserted.add(key)) return false
        val accepted = try {
            append(OfferDraft(scope, key, text))
        } catch (_: Exception) {
            false
        }
        if (!accepted) inserted.remove(key)
        if (state.value.cards[key] === card) {
            replace(key, card.withNotice(
                if (accepted) "Added to your draft. Review it before sending."
                else "Couldn’t add to this draft. Return to the original chat.", accepted,
            ))
        }
        return accepted
    }

    /** Consume a live review once. A double tap never queues behind another write. */
    suspend fun confirm(review: OfferReview) {
        if (!operations.tryLock()) return
        val key = review.card.source.key
        var epoch: Long? = null
        var dispatched = false
        try {
            val started = synchronized(this) {
                val now = state.value
                if (closed || now.busy || now.review !== review || now.cards[key] !== review.card) return
                if (!same(connection(write = true), review.connection) || !same(checked, review.connection)) {
                    failedRead("The connection changed. Review the latest version before saving.")
                    return
                }
                mutable.value = now.copy(review = null, savingKey = key)
                version
            }
            epoch = started
            val live = review.connection
            currentCoroutineContext().ensureActive()
            if (!usable(started, live, write = true)) return
            val before = live.api.readOffers()
            currentCoroutineContext().ensureActive()
            val attempt = synchronized(this) {
                if (!usable(started, live, write = true)) return
                require(before.revision >= lastRevision)
                val latest = resolve(before, review.card.source, live)
                if (review.action !in latest.actions || latest.item != review.card.item ||
                    latest.status != review.card.status || key in uncertain) {
                    publish(before, live, checkingAgain = false)
                    val actual = state.value.cards.getValue(key)
                    if (actual.notice == null) replace(key, actual.withNotice("This changed during review. Check the latest details."))
                    return
                }
                lastRevision = before.revision
                Attempt(review, before.revision)
            }
            currentCoroutineContext().ensureActive()
            synchronized(this) {
                if (!usable(started, live, write = true)) return
                // Register BEFORE the suspend point. Cancellation may follow a committed write.
                uncertain[key] = attempt
                dispatched = true
            }
            try {
                attempt.received(live.api.writeDecision(review))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // The transport may have lost a successful answer. Only read from here on.
            }
            currentCoroutineContext().ensureActive()
            if (!usable(started, live)) return
            val after = live.api.readOffers()
            currentCoroutineContext().ensureActive()
            synchronized(this) {
                if (usable(started, live)) publish(after, live, checkingAgain = false)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            synchronized(this) {
                if (!closed && epoch != null && epoch == version) {
                    failedRead(if (dispatched) "Couldn’t verify the update. Check Tasks."
                        else "Couldn’t check the latest version. No change was sent.")
                }
            }
        } finally {
            synchronized(this) {
                if (!closed && epoch != null && epoch == version && state.value.savingKey == key) {
                    failedRead("The connection changed. Check the current status in Tasks.")
                }
            }
            operations.unlock()
            if (dispatched && !closed && same(connection(), review.connection)) {
                // Invalidate the parent's Tasks view even if the acknowledgement was lost.
                try { onTasksChanged(scope) } catch (_: Exception) { /* The card already reflects the read. */ }
            }
        }
    }

    private fun replace(key: String, card: OfferCardState) {
        mutable.value = state.value.copy(cards = state.value.cards + (key to card))
    }

    private fun resolve(board: OfferBoard, source: ReplyOffer, live: OfferConnection): OfferCardState {
        val key = source.key
        val card = board.card(source, live.writable, completed[key])
        // Live and stored results can differ in optional hints. Every projection has to
        // resolve to the same reviewed state. Never discard a conflicting older target.
        if (earlier[key].orEmpty().any { other ->
            val prior = board.card(other, live.writable, completed[key])
            prior.status != card.status || prior.actions != card.actions || prior.item != card.item
        }) return changed(source)
        if (source is Closure && newestClose[source.id] != source.task.rev && card.actions.isNotEmpty()) {
            return changed(source, card.item)
        }
        val previous = answered[key]
        if (previous != null && (card.status == OfferStatus.PROPOSED ||
                card.status == OfferStatus.ACCEPTED && previous != OfferStatus.ACCEPTED)) return changed(source, card.item)
        return if (key in inserted && card.status == OfferStatus.PROPOSED) card.withNotice(card.notice, true) else card
    }

    private fun publish(board: OfferBoard, live: OfferConnection, checkingAgain: Boolean) {
        require(board.revision >= lastRevision)
        lastRevision = board.revision
        val cards = replies.mapValues { (key, source) ->
            var card = resolve(board, source, live)
            val attempt = uncertain[key]
            if (attempt != null) {
                val answer = attempt.answer
                when {
                    answer == Answer.Rejected -> {
                        uncertain.remove(key)
                        card = card.withNotice(when {
                            card.item?.task?.status == "open" -> "HQ declined the change. The task is still open."
                            card.status == OfferStatus.PROPOSED -> "HQ declined the change. The proposal is still waiting."
                            else -> "HQ declined the change. Showing the latest status from Tasks."
                        })
                    }
                    (answer != Answer.Invalid || checkingAgain) &&
                        runCatching { attempt.verified(board, card) }.getOrDefault(false) -> {
                        uncertain.remove(key)
                        if (attempt.action == OfferAction.MARK_DONE && answer is Answer.SavedTask) {
                            completed[key] = answer.task
                            card = resolve(board, source, live)
                        }
                        if (answer == Answer.Lost || answer == Answer.Invalid) {
                            card = card.withNotice("HQ didn’t confirm the request. Showing the current status from Tasks.")
                        }
                    }
                    else -> card = unconfirmed(source, card)
                }
            }
            if (card.status in setOf(OfferStatus.ACCEPTED, OfferStatus.DECLINED, OfferStatus.UNDONE, OfferStatus.KEPT_OPEN,
                    OfferStatus.REOPENED, OfferStatus.DONE)) answered[key] = card.status
            card
        }
        checked = live
        mutable.value = OfferSessionState(cards = cards)
    }

    private fun unconfirmed(source: ReplyOffer, current: OfferCardState? = null): OfferCardState {
        val last = when {
            current?.item?.task?.status == "open" -> "Tasks still shows this open."
            current?.status == OfferStatus.DONE -> "Tasks shows this done."
            current?.status == OfferStatus.PROPOSED -> "Tasks still shows this proposal waiting."
            current?.status == OfferStatus.ACCEPTED -> "Tasks shows this proposal as accepted."
            else -> "Check the current status in Tasks."
        }
        return OfferCardState(source, OfferStatus.UNCONFIRMED, notice = "Couldn’t confirm the change. $last Nothing will be resent.",
            item = current?.item)
    }
}
