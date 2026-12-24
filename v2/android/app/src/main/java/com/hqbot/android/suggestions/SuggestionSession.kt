package com.hqbot.android.suggestions

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers

/**
 * One session per open conversation. Use a live lookup (including generation and
 * readiness), not a captured initial connection. Supply every settled reply, including
 * offscreen ones. Local actions and network continuations recheck the same binding.
 */
class SuggestionSession(
    val scope: SuggestionScope,
    store: SuggestionStore,
    private val current: () -> SuggestionConnection?,
    private val onSubmission: (SuggestionSubmission) -> Unit = {},
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val ledger = store.ledger(scope)
    private val mutable = MutableStateFlow(SuggestionState())
    val state: StateFlow<SuggestionState> = mutable.asStateFlow()

    private var closed = false
    private var epoch = 0L
    private var binding: SuggestionConnection? = null
    private var newest: SuggestionDeck? = null
    private val replaced = mutableSetOf<String>()
    private var ambiguous = false
    private var evidence = emptyMap<String, SuggestionStatus>()
    private val accepted = mutableSetOf<String>()
    private var review: SuggestionReview? = null
    private var offer: Undo? = null
    private var operation: Operation? = null
    private var message: String? = null
    private var supportsUnhide: Boolean? = null
    private var remoteLocked = false
    private var remoteView = emptyMap<String, SuggestionStatus>()

    private data class Undo(val id: String, val until: Long)
    private enum class Action { READ, REGISTER, START, HIDE, SHARE_HIDE, UNDO }
    private class Operation(
        val epoch: Long,
        val binding: SuggestionConnection,
        val action: Action,
        val deck: SuggestionDeck?,
    )
    private class Stale : Exception()

    private fun activeConnection(): SuggestionConnection? {
        if (closed) return null
        return current()?.takeIf {
            it.scope == scope && it.active && it.generation >= 0 && scope.matches(it.api) &&
                (!scope.demo || it.api is SuggestionDemo)
        }
    }

    private fun same(a: SuggestionConnection?, b: SuggestionConnection?) = a == b && a?.api === b?.api

    /** Update in transcript order, never just the LazyColumn's visible range. A settled
     * or removed newest deck does not make a previously superseded deck eligible again. */
    @Synchronized
    fun setReplies(replies: List<SuggestionDeck>, decisions: List<SuggestionDecision> = emptyList()) {
        if (closed) return
        // Live completion can be delivered again during history catch-up. Its first
        // position in the transcript owns the card, even if it reappears at the end.
        val owned = replies.filter { it.scope == scope }.distinct().filterNot { it.key in replaced }
        val last = owned.lastOrNull()
        val conflict = last != null && owned.any { it.key == last.key && it != last }
        owned.forEach { if (it.key != last?.key) replaced.add(it.key) }
        val next = last?.takeUnless { it.key in replaced }
        if (next != null && newest?.key != next.key) newest?.key?.let(replaced::add)
        val marks = mutableMapOf<String, SuggestionStatus>()
        for (receipt in decisions) {
            if (receipt.scope != scope || !validCardId(receipt.id)) continue
            when (receipt.status) {
                SuggestionStatus.STARTED, SuggestionStatus.COMPLETED -> accepted.add(receipt.id)
                SuggestionStatus.UNCONFIRMED -> marks[receipt.id] = receipt.status
                SuggestionStatus.QUEUED -> marks.putIfAbsent(receipt.id, receipt.status)
                else -> Unit
            }
        }
        for (id in accepted) marks[id] = SuggestionStatus.STARTED
        val nextBinding = activeConnection()
        val rebound = !same(nextBinding, binding)
        if (next == newest && marks == evidence && !rebound && conflict == ambiguous) {
            if (next != null && binding != null && mutable.value.deck == null) publish()
            return
        }
        if (newest != next || rebound || conflict != ambiguous) {
            review = null
            offer = null
            message = null
            remoteView = emptyMap()
        }
        if (rebound) {
            supportsUnhide = null
            remoteLocked = false
        }
        epoch++
        newest = next
        ambiguous = conflict
        evidence = marks
        binding = nextBinding
        publish()
    }

    @Synchronized
    fun close() {
        closed = true
        epoch++
        newest = null
        binding = null
        operation = null
        review = null
        offer = null
        evidence = emptyMap()
        remoteView = emptyMap()
        replaced.clear()
        accepted.clear()
        mutable.value = SuggestionState()
    }

    private fun connected(live: SuggestionConnection) = live.connected && scope.runtimeSessionId != null
    private fun editable(live: SuggestionConnection) = live.writable && live.ready && !ambiguous &&
        newest?.readOnly == false && !ledger.storageFailed && !remoteLocked

    private fun status(item: SuggestedTask): SuggestionStatus {
        val id = item.id
        val prior = if (binding?.let(::editable) == true) ledger[id] ?: remoteView[id] ?: item.initial
            else remoteView[id] ?: ledger[id] ?: item.initial
        val seen = evidence[id]
        return when {
            prior == SuggestionStatus.COMPLETED || item.initial == SuggestionStatus.COMPLETED -> SuggestionStatus.COMPLETED
            prior == SuggestionStatus.STARTED || seen == SuggestionStatus.STARTED ||
                item.initial == SuggestionStatus.STARTED -> SuggestionStatus.STARTED
            prior == SuggestionStatus.EXPIRED || prior == SuggestionStatus.WITHDRAWN -> prior
            item.initial == SuggestionStatus.EXPIRED || item.initial == SuggestionStatus.WITHDRAWN -> item.initial
            seen != null -> seen
            prior == SuggestionStatus.QUEUED || prior == SuggestionStatus.UNCONFIRMED -> prior
            item.expiresAtMillis?.let { it <= now() } == true -> SuggestionStatus.EXPIRED
            else -> prior
        }
    }

    @Synchronized
    private fun publish() {
        val deck = newest
        val live = binding
        if (deck == null || live == null || !same(live, activeConnection())) {
            review = null
            offer = null
            mutable.value = SuggestionState()
            return
        }
        val items = deck.tasks.map { SuggestionItem(it, status(it)) }
        if (items.none { it.task == review?.task && it.status == SuggestionStatus.PENDING }) review = null
        val time = now()
        val undo = offer?.takeIf { u ->
            time < u.until && items.any { it.task.id == u.id && it.status == SuggestionStatus.HIDDEN }
        }
        offer = undo
        val next = (items.filter { it.status == SuggestionStatus.PENDING || it.status == SuggestionStatus.HIDDEN_HERE ||
            it.task.id == undo?.id }
            .mapNotNull { it.task.expiresAtMillis } + listOfNotNull(undo?.until)).filter { it > time }.minOrNull()
        val canEdit = editable(live)
        val active = operation?.action
        val warning = when {
            ledger.storageFailed -> "Couldn’t save suggestion decisions. Changes are paused."
            ambiguous -> "This reply changed. Refresh the chat to check its suggestions."
            remoteLocked || !live.writable || deck.readOnly -> "These suggestions are read-only."
            !live.ready -> "Finish the current request before changing suggestions."
            else -> message
        }
        mutable.value = SuggestionState(
            deck = deck, items = items, review = review, busy = active != null,
            checking = active == Action.READ || active == Action.REGISTER,
            connected = connected(live), canChange = canEdit, canStart = canEdit && connected(live),
            undoId = undo?.id?.takeIf { canEdit && connected(live) && supportsUnhide == true },
            nextChangeMillis = next, message = warning,
        )
    }

    /** Re-evaluate the expiry and Undo deadline without a network request. */
    @Synchronized
    fun tick() = publish()

    @Synchronized
    fun review(deck: SuggestionDeck, item: SuggestedTask): SuggestionReview? {
        publish()
        val live = activeConnection() ?: return null
        if (operation != null || review != null || !same(live, binding) || deck != newest ||
            item !in deck.tasks || status(item) != SuggestionStatus.PENDING) return null
        return SuggestionReview(deck, item, live).also {
            review = it
            publish()
        }
    }

    @Synchronized
    fun cancel(token: SuggestionReview) {
        if (review !== token) return
        review = null
        publish()
    }

    /** Only a deliberate insertion gets a plain question. No action mark, plan or send. */
    @Synchronized
    fun draft(token: SuggestionReview, onDraft: (SuggestionDraft) -> Boolean): Boolean {
        publish()
        val live = activeConnection() ?: return false
        if (review !== token || !same(live, token.binding) || !same(live, binding) ||
            !editable(live) || status(token.task) != SuggestionStatus.PENDING) return false
        val inserted = try {
            onDraft(SuggestionDraft(scope, token.task.title))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }
        if (inserted) cancel(token)
        return inserted
    }

    @Synchronized
    fun open(deck: SuggestionDeck, onOpen: (SuggestionScope) -> Unit) {
        val live = activeConnection() ?: return
        if (same(live, binding) && newest == deck && operation == null) onOpen(scope)
    }

    /** An explicit, one-time capability announcement, independent of reading states.
     * Call only when the host wants to advertise native support for the active Bot. */
    suspend fun announceCards() = run(Action.REGISTER)
    suspend fun refresh() = run(Action.READ)
    suspend fun confirm(token: SuggestionReview) = run(Action.START, token.deck, token.task, token)

    suspend fun hide(deck: SuggestionDeck, task: SuggestedTask, undoMillis: Long = 5_000L) =
        run(Action.HIDE, deck, task, undoMillis = undoMillis)

    /** Only the "Hide on all devices" tap promotes an offline device-only Hide. */
    suspend fun shareHide(deck: SuggestionDeck, task: SuggestedTask, undoMillis: Long = 5_000L) =
        run(Action.SHARE_HIDE, deck, task, undoMillis = undoMillis)

    suspend fun undo(deck: SuggestionDeck, task: SuggestedTask) = run(Action.UNDO, deck, task)

    /** Only call after the owning gateway confirms removal of this queued start.
     * An absent queue row alone can equally mean that work began. */
    @Synchronized
    fun queueRemoved(id: String, generation: Long) {
        val live = activeConnection() ?: return
        if (!same(live, binding) || generation != live.generation || !connected(live) || !editable(live) ||
            newest?.tasks?.none { it.id == id } != false || ledger[id] != SuggestionStatus.QUEUED ||
            id in accepted || !ledger.operation.tryLock()) return
        try {
            ledger.set(id, SuggestionStatus.PENDING)
            remoteView = remoteView - id
        } catch (_: Exception) {
            message = "Couldn’t confirm the queue change. Refresh the chat."
        } finally {
            ledger.operation.unlock()
            publish()
        }
    }

    @Synchronized
    private fun begin(
        action: Action, deck: SuggestionDeck?, item: SuggestedTask?, token: SuggestionReview?,
    ): Operation? {
        // Another window may have handled the card while this review was open.
        if (token != null) publish()
        val live = activeConnection() ?: return null
        if (operation != null || !same(binding, live) || review !== token || !live.ready) return null
        if (action == Action.REGISTER) {
            if (!connected(live) || !live.writable || ledger.announced || remoteLocked ||
                ambiguous || newest?.readOnly == true) return null
        } else if (action == Action.READ) {
            if (!connected(live) || newest == null) return null
        } else {
            if (deck == null || deck != newest || item == null || item !in deck.tasks || !editable(live)) return null
            val status = status(item)
            when (action) {
                Action.START -> if (token == null || !same(token.binding, live) || !connected(live) ||
                    status != SuggestionStatus.PENDING) return null
                Action.HIDE -> if (status != SuggestionStatus.PENDING) return null
                Action.SHARE_HIDE -> if (!connected(live) || status != SuggestionStatus.HIDDEN_HERE) return null
                Action.UNDO -> if (status != SuggestionStatus.HIDDEN_HERE &&
                    (status != SuggestionStatus.HIDDEN || !connected(live) || supportsUnhide != true ||
                        offer?.id != item.id || (offer?.until ?: 0L) <= now())) return null
                else -> return null
            }
        }
        if (!ledger.operation.tryLock()) {
            if (token != null) review = null
            message = "Another suggestion is being checked. Try again shortly."
            publish()
            return null
        }
        val op = Operation(epoch, live, action, newest)
        operation = op
        review = null
        message = null
        publish()
        return op
    }

    @Synchronized
    private fun valid(op: Operation): Boolean =
        !closed && operation === op && epoch == op.epoch && same(activeConnection(), op.binding) && newest == op.deck

    private suspend fun guard(op: Operation) {
        currentCoroutineContext().ensureActive()
        if (!valid(op)) throw Stale()
    }

    private suspend fun run(
        action: Action, deck: SuggestionDeck? = null, item: SuggestedTask? = null,
        token: SuggestionReview? = null, undoMillis: Long = 5_000L,
    ) {
        val op = begin(action, deck, item, token) ?: return
        try {
            guard(op)
            when (action) {
                Action.REGISTER -> if (!ledger.announced) {
                    readCapabilities(op)
                    if (!remoteLocked) {
                        ledger.announced = true
                        request(op, "$PLUGIN/cards", "PUT")
                    }
                }
                Action.READ -> readRemote(op)
                Action.HIDE, Action.SHARE_HIDE -> hideTask(op, requireNotNull(item), undoMillis)
                Action.UNDO -> undoTask(op, requireNotNull(item))
                Action.START -> start(op, requireNotNull(deck), requireNotNull(item))
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Stale) {
            // A stale continuation has no authority over the newly selected chat.
        } catch (_: Exception) {
            if (valid(op)) message = when (action) {
                Action.REGISTER -> null
                Action.READ -> "Couldn’t refresh suggestions. Check the connection and try again."
                Action.HIDE, Action.SHARE_HIDE -> "Couldn’t confirm Hide on other devices. Refresh to check."
                Action.UNDO -> "Couldn’t confirm Undo. Refresh to check the suggestion."
                Action.START -> if (item != null && ledger[item.id] == SuggestionStatus.UNCONFIRMED)
                    "Delivery unconfirmed. Check this chat for a reply."
                else "Couldn’t verify this suggestion. Refresh and review it again."
            }
        } finally {
            synchronized(this) {
                if (operation === op) operation = null
                ledger.operation.unlock()
                publish()
            }
        }
    }

    private suspend fun request(op: Operation, path: String, method: String = "GET"): JSONObject {
        guard(op)
        check(connected(op.binding) && (method == "GET" || op.binding.writable && !remoteLocked))
        val result = op.binding.api.request(path, method, null, scope.profile)
        guard(op)
        require(result.belongsTo(scope) && !result.failed() && !result.has("display_content"))
        return result
    }

    private suspend fun readCapabilities(op: Operation) {
        if (supportsUnhide == null) {
            val status = request(op, "$PLUGIN/status")
            supportsUnhide = supportsUndo(status.field("version"))
            remoteLocked = status.locked()
        }
    }

    private suspend fun readRemote(op: Operation): RemoteSuggestions {
        readCapabilities(op)
        val remote = readStates(request(op, STATES_PATH))
        if (remote.locked) remoteLocked = true
        val changes = op.deck?.tasks.orEmpty().associate { task ->
            val previous = ledger[task.id] ?: remoteView[task.id] ?: task.initial
            val merged = reconcile(task.id, previous, remote, supportsUnhide == true)
            task.id to if (task.id in accepted && merged != SuggestionStatus.COMPLETED) SuggestionStatus.STARTED else merged
        }
        guard(op)
        if (editable(op.binding)) {
            withContext(Dispatchers.IO) { ledger.update(changes) }
            guard(op)
        }
        remoteView = changes
        publish()
        return remote
    }

    private suspend fun checkPending(op: Operation, item: SuggestedTask, expected: SuggestionStatus): Boolean {
        val remote = readRemote(op)
        if (!editable(op.binding) || status(item) != expected) return false
        check(item.id !in remote.unreadable)
        if (!remote.complete) {
            check(overviewConfirms(request(op, "$PLUGIN/overview"), item, scope, now()))
        } else check(remote.pending(item.id))
        guard(op)
        return editable(op.binding) && status(item) == expected
    }

    private suspend fun record(id: String, state: SuggestionStatus) {
        withContext(Dispatchers.IO) { ledger.set(id, state) }
        remoteView = remoteView + (id to state)
    }

    private suspend fun hideTask(op: Operation, item: SuggestedTask, undoMillis: Long) {
        if (op.action == Action.HIDE) {
            record(item.id, SuggestionStatus.HIDDEN_HERE)
            offer = null
            publish()
        }
        if (!connected(op.binding)) return
        if (!checkPending(op, item, SuggestionStatus.HIDDEN_HERE)) return
        // From this point a lost reply may mean the plugin has the Hide. Local Undo
        // stays unavailable until a read establishes whether it reached the plugin.
        record(item.id, SuggestionStatus.HIDE_UNCONFIRMED)
        val answer = request(op, taskPath(item.id, "hide"), "POST")
        val status = taskStatus(answer, scope, item.id, hiding = true)
        record(item.id, status)
        if (status == SuggestionStatus.HIDDEN && supportsUnhide == true) {
            val time = now()
            val duration = undoMillis.coerceAtLeast(5_000L)
            offer = Undo(item.id, if (duration > Long.MAX_VALUE - time) Long.MAX_VALUE else time + duration)
        }
    }

    private suspend fun undoTask(op: Operation, item: SuggestedTask) {
        if (status(item) == SuggestionStatus.HIDDEN_HERE) {
            record(item.id, SuggestionStatus.PENDING)
            return
        }
        val remote = readRemote(op)
        if (status(item) != SuggestionStatus.HIDDEN) return
        check(editable(op.binding) && supportsUnhide == true && remote.states[item.id] == SuggestionStatus.HIDDEN)
        offer = null
        val answer = request(op, taskPath(item.id, "unhide"), "POST")
        record(item.id, taskStatus(answer, scope, item.id, hiding = false))
    }

    private suspend fun start(op: Operation, deck: SuggestionDeck, item: SuggestedTask) {
        if (!checkPending(op, item, SuggestionStatus.PENDING)) return
        val params = startParams(deck, item, op.binding.running, op.binding.protocol)
        // Write the uncertainty fence before the only send. Losing the process, changing
        // chats or losing the reply leaves an ID to reconcile, never a prompt to replay.
        record(item.id, SuggestionStatus.UNCONFIRMED)
        guard(op)
        if (item.expiresAtMillis?.let { it <= now() } == true) {
            record(item.id, SuggestionStatus.EXPIRED)
            return
        }
        val result = try {
            val response = op.binding.api.rpc("prompt.submit", params)
            guard(op)
            submission(response, op.binding, deck, item)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (stale: Stale) {
            throw stale
        } catch (_: Exception) {
            // Report only the reviewed title to the *same* chat. A missing or
            // contradictory acknowledgement gives the host no resend capability.
            SuggestionSubmission(scope, op.binding.generation, item.id, item.title, SuggestionStatus.UNCONFIRMED, null)
        }
        guard(op)
        if (result.status == SuggestionStatus.STARTED) synchronized(this) {
            if (!valid(op)) throw Stale()
            // A host recomposition replays setReplies as soon as it displays this receipt.
            // Update both views together so replaying unchanged rows doesn't advance epoch
            // and invalidate the pending status read between prompt.submit and /start.
            accepted.add(item.id)
            evidence = evidence + (item.id to SuggestionStatus.STARTED)
        }
        try {
            record(item.id, result.status)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            // The pre-dispatch fence is already durable. A failed receipt save
            // must not lose an accepted turn or turn it into a retry.
            if (!ledger.storageFailed) throw error
            if (result.status != SuggestionStatus.PENDING) remoteView = remoteView + (item.id to result.status)
        }
        if (result.status == SuggestionStatus.PENDING) message = "Couldn’t start this task. Review it before trying again."
        if (result.status == SuggestionStatus.UNCONFIRMED) message = "Check this chat for a reply."
        publish()
        guard(op)
        try {
            onSubmission(result)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            message = "Refresh the chat to see the latest reply."
        }
        if (result.status != SuggestionStatus.STARTED) return
        // An accepted chat is authoritative. Some plugins already recorded it in
        // pre_llm_call. A secondary receipt carries only the ID and is never retried.
        try {
            val remote = readStates(request(op, STATES_PATH))
            if (!remote.locked && remote.pending(item.id)) request(op, taskPath(item.id, "start"), "POST")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (valid(op)) message = "Task started. Refresh to check its status on other devices."
        }
    }
}
