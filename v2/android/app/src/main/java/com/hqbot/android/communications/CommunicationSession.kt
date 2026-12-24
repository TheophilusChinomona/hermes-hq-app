package com.hqbot.android.communications

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import org.json.JSONObject

class CommunicationCardState internal constructor(
    val card: CommunicationCard,
    val status: CommunicationStatus,
    val choices: List<CommunicationChoice>,
    val selection: CommunicationChoice?,
    val entry: String,
    val receipt: CommunicationReceipt?,
    val notice: String?,
    val inputError: Boolean,
    val canDismiss: Boolean,
    internal val localAmendment: String? = null,
) {
    val canReview: Boolean get() = selection != null && selection in choices && !inputError &&
        (selection.field == null || entry.validEntry())
}

/** A review is an opaque, one-use object. A choice, token, or saved text alone cannot authorize a write. */
class CommunicationReview internal constructor(
    val card: CommunicationCard,
    val choice: CommunicationChoice,
    val words: String,
    internal val owner: CommunicationConnection,
)

class CommunicationState internal constructor(
    val cards: List<CommunicationCardState> = emptyList(),
    val review: CommunicationReview? = null,
    val busy: Boolean = false,
) {
    operator fun get(card: CommunicationCard): CommunicationCardState? = cards.find { it.card === card }
}

private const val CHANGED = "This request changed. Refresh the chat and review the latest card."
private const val VERIFY = "Couldn’t verify this request. Nothing was submitted."
private const val REFUSED = "The gateway declined this request. Review it again to retry."

/**
 * Keep one owner for the full chat, outside lazy rows. current must read the live authenticated owner,
 * never the previously captured API. Call setTranscript on new history, recheck on gate changes,
 * and deactivate before leaving the foreground. None of those paths sends anything.
 */
class CommunicationSession(
    val scope: CommunicationScope,
    private val memory: CommunicationMemory,
    private val current: () -> CommunicationConnection?,
    private val onOutcome: (CommunicationOutcome) -> Unit = {},
    private val now: () -> Long = System::currentTimeMillis,
    private val durableReserve: suspend (CommunicationCard, String) -> Boolean = { _, _ -> true },
) {
    private val mutable = MutableStateFlow(CommunicationState())
    val state: StateFlow<CommunicationState> = mutable.asStateFlow()
    private val memoryEpoch = memory.generation()
    private var transcript = CommunicationTranscript(scope, emptyList(), true)
    private var review: CommunicationReview? = null
    private var operation: CommunicationReview? = null
    private var owner: CommunicationConnection? = null
    private val notices = mutableMapOf<String, String>()
    private var active = true
    private var closed = false
    private var version = 0L

    @Synchronized
    fun setTranscript(value: CommunicationTranscript) {
        if (closed || memoryEpoch != memory.generation()) {
            close()
            return
        }
        transcript = if (scope == value.scope) value else CommunicationTranscript(scope, emptyList(), true)
        transcript.rows.forEach { row ->
            row.receipt?.let { if (row.status != CommunicationStatus.AMBIGUOUS) memory.observe(row.card, it, memoryEpoch) }
        }
        notices.clear()
        changed()
    }

    @Synchronized
    fun deactivate() {
        active = false
        changed()
    }

    @Synchronized
    fun activate() {
        if (!closed && !active) {
            active = true
            changed()
        }
    }

    @Synchronized
    fun close() {
        closed = true
        active = false
        transcript = CommunicationTranscript(scope, emptyList(), true)
        notices.clear()
        changed()
    }

    @Synchronized
    fun recheck() {
        if (!same(owner, connection()) || review?.let { !valid(it, version) } == true) changed() else publish()
    }

    private fun changed() {
        version++
        review = null
        owner = connection()
        publish()
    }

    private fun connection(): CommunicationConnection? {
        if (!active || closed || memoryEpoch != memory.generation()) return null
        return try { current()?.takeIf { it.owns(scope) } } catch (_: Exception) { null }
    }

    private fun same(a: CommunicationConnection?, b: CommunicationConnection?) =
        a != null && b != null && a.api === b.api && a == b

    private fun expired(card: CommunicationCard) = card.expiresAtMillis?.let { it <= now() } == true

    private fun publish() {
        val gate = owner
        if (gate == null || closed || memoryEpoch != memory.generation()) {
            mutable.value = CommunicationState()
            return
        }
        val cards = transcript.rows.map { row ->
            val card = row.card
            val receipt = if (row.status == CommunicationStatus.AMBIGUOUS) null else memory.receipt(card) ?: row.receipt
            val notice = notices[card.key]
            val waiting = operation?.card === card
            val status = when {
                receipt != null -> receipt.status
                waiting -> CommunicationStatus.CHECKING
                expired(card) -> CommunicationStatus.EXPIRED
                memory.dismissed(card) -> CommunicationStatus.DISMISSED
                notice == CHANGED -> CommunicationStatus.READ_ONLY
                row.status != CommunicationStatus.OPEN -> row.status
                memory.refused(card) -> CommunicationStatus.REFUSED
                else -> CommunicationStatus.OPEN
            }
            val barrier = gate.barrier(card.kind) ?: if (transcript.blocked) "Wait for the latest chat history." else null
            val available = barrier == null && card.restriction == null
            val canAnswer = available && status in setOf(CommunicationStatus.OPEN, CommunicationStatus.REFUSED)
            val canDismiss = available && (card.kind == CommunicationKind.ASK && canAnswer ||
                card.kind == CommunicationKind.DRAFT && status == CommunicationStatus.REPLACED)
            val staged = memory.saved(card)
            val selected = card.options.firstOrNull { it.verb == staged?.selected }
            val entry = selected?.let { staged?.entries?.get(it.verb) ?: it.initial }.orEmpty()
            val hint = when (status) {
                CommunicationStatus.OPEN -> barrier ?: notice
                CommunicationStatus.REFUSED -> barrier ?: REFUSED
                CommunicationStatus.READ_ONLY -> notice ?: card.restriction
                else -> null
            }
            CommunicationCardState(card, status, if (canAnswer) card.options else emptyList(), selected,
                entry, receipt, hint, staged?.invalid == true, canDismiss,
                staged?.entries?.get("send")?.takeIf { card.kind == CommunicationKind.DRAFT &&
                    status in setOf(CommunicationStatus.OPEN, CommunicationStatus.REFUSED, CommunicationStatus.REPLACED) &&
                    it.isNotBlank() && it != card.content.body })
        }
        mutable.value = CommunicationState(cards, review, operation != null)
    }

    private fun ready(card: CommunicationCard): CommunicationCardState? {
        val live = connection()
        if (!same(live, owner) || expired(card) || memory.receipt(card) != null || memory.dismissed(card)) {
            changed()
            return null
        }
        if (live?.barrier(card.kind) != null || transcript.blocked || review != null || operation != null) return null
        return state.value[card]
    }

    /** Selecting a prepared reply and switching to a custom answer are local, reversible edits. */
    @Synchronized
    fun select(card: CommunicationCard, choice: CommunicationChoice): Boolean {
        val row = ready(card) ?: return false
        if (choice !in row.choices) return false
        if (!memory.update(card, memoryEpoch) {
                if (it.selected == choice.verb) it else it.copy(selected = choice.verb, invalid = false)
            }) return false
        notices.remove(card.key)
        publish()
        return true
    }

    @Synchronized
    fun edit(card: CommunicationCard, choice: CommunicationChoice, value: String) {
        val row = ready(card) ?: return
        if (choice !== row.selection || choice !in row.choices || choice.field == null) return
        val invalid = value.length > MAX_WORDS * 2 || value.isNotBlank() && !value.validEntry()
        memory.update(card, memoryEpoch) { draft ->
            when {
                draft.selected != choice.verb -> draft
                invalid -> draft.copy(invalid = true)
                else -> draft.copy(invalid = false, entries = draft.entries + (choice.verb to value))
            }
        }
        publish()
    }

    @Synchronized
    fun back(card: CommunicationCard) {
        val row = ready(card) ?: return
        if (row.selection == null) return
        memory.update(card, memoryEpoch) { it.copy(selected = null, invalid = false) }
        publish()
    }

    /** A dismissed ask or a discarded superseded draft never posts to the chat. */
    @Synchronized
    fun dismiss(card: CommunicationCard) {
        if (ready(card)?.canDismiss != true) return
        memory.dismiss(card, memoryEpoch)
        publish()
    }

    @Synchronized
    fun review(card: CommunicationCard): CommunicationReview? {
        val row = ready(card) ?: return null
        val choice = row.selection ?: return null
        val gate = owner ?: return null
        if (!row.canReview || !unchanged(card, choice, row.entry.trim())) return null
        val words = row.entry.trim()
        try { card.message(choice, words) } catch (_: Exception) {
            memory.update(card, memoryEpoch) { it.copy(invalid = true) }
            publish()
            return null
        }
        return CommunicationReview(card, choice, words, gate).also {
            review = it
            publish()
        }
    }

    @Synchronized
    fun cancel(ticket: CommunicationReview) {
        if (review !== ticket) return
        review = null
        publish()
    }

    private fun unchanged(card: CommunicationCard, choice: CommunicationChoice, words: String) =
        memory.saved(card)?.matches(choice, words) == true

    private fun valid(ticket: CommunicationReview, expected: Long): Boolean {
        val card = ticket.card
        return version == expected && same(ticket.owner, connection()) && ticket.owner.barrier(card.kind) == null &&
            !transcript.blocked && !expired(card) && !memory.dismissed(card) && memory.receipt(card) == null &&
            transcript.rows.any { it.card === card && it.status == CommunicationStatus.OPEN } &&
            unchanged(card, ticket.choice, ticket.words)
    }

    /** Consume before suspending. No delayed write, retry loop, generic composer or alternate transport. */
    suspend fun confirm(ticket: CommunicationReview) {
        val card = ticket.card
        val start = synchronized(this) {
            if (review !== ticket || operation != null) return
            review = null
            if (!valid(ticket, version)) {
                changed()
                return
            }
            operation = ticket
            publish()
            version
        }
        var issued: Submission? = null
        var reserved: CommunicationReceipt? = null
        var result = CommunicationStatus.UNCONFIRMED
        var failure: String? = null
        try {
            currentCoroutineContext().ensureActive()
            val latest = ticket.owner.latest()
            currentCoroutineContext().ensureActive()
            val checked = latest?.rows?.singleOrNull { it.card.source == card.source }
            if (latest == null || latest.blocked || checked == null || !checked.card.matches(card) ||
                checked.status != CommunicationStatus.OPEN) {
                failure = CHANGED
                if (checked != null && checked.card.matches(card) && checked.status != CommunicationStatus.AMBIGUOUS) {
                    checked.receipt?.let { memory.observe(card, it, memoryEpoch) }
                }
                return
            }
            val choice = checked.card.options.singleOrNull { it.verb == ticket.choice.verb } ?: return
            val submission = checked.card.submission(choice, ticket.words)
            if (submission.text != card.message(ticket.choice, ticket.words)) {
                failure = CHANGED
                return
            }
            val sending = requireNotNull(communicationReceipt(submission.text, CommunicationStatus.SENDING))
            currentCoroutineContext().ensureActive()
            synchronized(this) {
                if (!valid(ticket, start) || !memory.reserve(ticket, sending, memoryEpoch)) return
                issued = submission
                reserved = sending
            }
            // The reservation survives a killed process. Do not submit through a changed
            // connection, paused screen or stale transcript after waiting for storage.
            if (!durableReserve(card, submission.inputId)) return
            currentCoroutineContext().ensureActive()
            synchronized(this) {
                if (start != version || !same(ticket.owner, connection()) || expired(card) ||
                    ticket.owner.barrier(card.kind) != null || memoryEpoch != memory.generation()) {
                    result = CommunicationStatus.REFUSED
                    return
                }
            }
            val reply = ticket.owner.api.rpc("prompt.submit", submission.params())
            result = ticket.owner.admission(reply, submission.inputId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // A transport exception after submission may hide an accepted request.
            if (issued == null) failure = VERIFY
        } finally {
            val attempt = issued
            val started = reserved
            val outcome = if (attempt != null && started != null) {
                val receipt = requireNotNull(communicationReceipt(attempt.text, result))
                memory.complete(card, started, receipt, memoryEpoch)
                CommunicationOutcome(scope, card.key, attempt.inputId, receipt.status, receipt.label)
            } else null
            synchronized(this) {
                operation = null
                if (version == start) failure?.let { notices[card.key] = it }
                owner = connection()
                publish()
            }
            if (outcome != null && memoryEpoch == memory.generation()) {
                try { onOutcome(outcome) } catch (_: Exception) { /* The local receipt is already locked. */ }
            }
        }
    }
}

/** Read the same latest page as Electron. Never resume a session or replace the parent's subscription. */
private suspend fun CommunicationConnection.latest(): CommunicationTranscript? {
    val page = api.rpc("session.transcript", JSONObject().put("session_id", scope.runtimeSessionId)
        .put("order", "latest").put("limit", 90))
    // As in Electron's readTranscriptPage, reset is normal for the first page without a cursor.
    if (page.item("session_id") != scope.runtimeSessionId || !scope.accepts(page) || !page.visible() ||
        page.flag("available") == false || page.flag("running") == true || page.locked() ||
        page.item("child_session_id") != null || page.item("subagent_id") != null ||
        !page.isNull("execution_generation") && page.longOrNull("execution_generation") != scope.generation ||
        listOf("pending", "prompts", "open_requests").any { !page.isNull(it) && page.optJSONArray(it)?.length() != 0 }
    ) return null
    val rows = page.optJSONArray("rows") ?: return null
    // The protocol allows 64 extra tool results at the edge of the requested page.
    if (rows.length() !in 1..154) return null
    return withContext(Dispatchers.Default) { CommunicationFeed(scope).history(rows) }
}
