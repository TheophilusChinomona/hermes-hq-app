package com.hqbot.android.clawboard

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject

internal enum class BoardProgress(val message: String) {
    Loading("Loading Workboard…"),
    Comparing("Checking for changes…"),
    Sending("Saving to Workboard…"),
    Verifying("Checking the saved card…"),
}

internal class BoardReview(val change: BoardChange, val openedAt: Long)

internal data class BoardView(
    val operation: BoardOperation? = null,
    val form: BoardForm? = null,
    val review: BoardReview? = null,
    val work: BoardProgress? = null,
    val notice: String? = null,
    val needsRefresh: Boolean = false,
    val uncertain: Boolean = false,
    val discarding: Boolean = false,
) {
    val editable get() = form != null && review == null && work == null && !uncertain && !discarding
}

/** An in-memory request for the host's checked transport. There is no generic method or JSON entry point. */
internal class ReviewedBoardAction private constructor(
    private val change: BoardChange,
    private val current: () -> Boolean,
) {
    val method: String = change.operation.method
    private var available = true
    @Volatile private var consumed = false

    @Synchronized
    fun consume(): JSONObject {
        check(available) { "This review has ended." }
        available = false
        check(current()) { "Workboard changed." }
        val draft = change.draft
        val params = JSONObject()
        if (change.operation == BoardOperation.Create) {
            params.put("boardId", change.board.id).put("title", draft.title)
                .put("status", draft.status).put("priority", draft.priority)
            if (draft.notes.isNotBlank()) params.put("notes", draft.notes)
            if (draft.agent.isNotEmpty()) params.put("agentId", draft.agent)
            if (draft.labelList.isNotEmpty()) params.put("labels", JSONArray(draft.labelList))
            change.chat?.let { params.put("sessionKey", it.key) }
            draft.template?.let { params.put("templateId", it.id) }
        } else {
            val card = checkNotNull(change.before)
            params.put("id", card.id)
            card.updatedAt?.let { params.put("expectedUpdatedAt", it) }
            when (change.operation) {
                BoardOperation.Edit -> params.put("patch", JSONObject()
                    .put("title", draft.title).put("notes", draft.notes).put("priority", draft.priority)
                    .put("agentId", draft.agent.ifEmpty { null } ?: JSONObject.NULL)
                    .put("labels", JSONArray(draft.labelList)))
                BoardOperation.Move -> params.put("status", draft.status)
                BoardOperation.Archive -> params.put("archived", !card.archived)
                BoardOperation.Create -> error("Invalid card operation.")
            }
        }
        check(current()) { "Workboard changed." }
        consumed = true
        return params
    }

    @Synchronized
    private fun revoke() { available = false }

    /** UI events are serialized on the page dispatcher. The transport can consume on its own dispatcher. */
    internal class Session(
        private val link: BoardLink,
        val cardId: String?,
        private val boardId: String?,
        private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    ) {
        val owner = link.owner
        private val mutable = MutableStateFlow(BoardView())
        val state = mutable.asStateFlow()
        private var view: BoardView
            get() = mutable.value
            set(value) { mutable.value = value }

        @Volatile private var generation = 0L
        @Volatile private var foreground = false
        @Volatile private var closed = false
        private var task: Job? = null
        @Volatile private var sending: ReviewedBoardAction? = null
        private var refreshOnResume = false

        fun supports(operation: BoardOperation): Boolean = (cardId == null) == (operation == BoardOperation.Create) &&
            (cardId == null || validCardId(cardId)) && (boardId == null || boardId == "__all__" || validBoardId(boardId)) &&
            owner.permits(operation)

        private fun current(token: Long, operation: BoardOperation) =
            !closed && foreground && generation == token && supports(operation) && link.current()

        private fun attached(token: Long, operation: BoardOperation): Boolean {
            if (closed || !foreground || token != generation) return false
            if (current(token, operation)) return true
            view = BoardView(notice = BoardProblem.Access.explanation)
            return false
        }

        fun resume() {
            if (closed) return
            foreground = true
            if (refreshOnResume) {
                refreshOnResume = false
                if (link.current()) link.onChanged()
            }
        }

        private fun invalidate() {
            generation++
            sending?.revoke()
            sending = null
            task?.cancel()
            task = null
        }

        fun pause() {
            if (!foreground || closed) return
            foreground = false
            val request = sending
            invalidate()
            refreshOnResume = request?.consumed == true
            if (view.operation != null) {
                view = if (refreshOnResume || view.uncertain) view.unknown() else view.copy(
                    review = null, work = null, discarding = false, needsRefresh = true,
                    notice = "Refresh Workboard to continue with this draft.",
                )
            }
        }

        fun close() {
            closed = true
            foreground = false
            invalidate()
            view = BoardView()
        }

        fun back() {
            when {
                view.work == BoardProgress.Sending || view.work == BoardProgress.Verifying -> return
                view.discarding -> view = view.copy(discarding = false)
                view.uncertain -> view = BoardView(notice = UNKNOWN)
                view.review != null && view.operation != BoardOperation.Archive -> view = view.copy(review = null)
                view.work != null -> {
                    invalidate()
                    view = if (view.form == null || view.operation == BoardOperation.Archive) BoardView()
                    else view.copy(work = null, review = null)
                }
                view.form?.dirty == true -> view = view.copy(discarding = true)
                else -> view = BoardView()
            }
        }

        fun discard() {
            if (view.discarding) view = BoardView()
        }

        fun edit(next: BoardDraft) {
            val form = view.form ?: return
            if (!view.editable || !attached(generation, form.operation)) return
            view = view.copy(form = form.copy(draft = next), notice = view.notice.takeIf { view.needsRefresh })
        }

        private suspend fun read(
            token: Long,
            operation: BoardOperation,
            previousIds: Set<String>? = null,
            includeChats: Boolean = false,
        ): BoardSnapshot {
            suspend fun verify() {
                currentCoroutineContext().ensureActive()
                if (!current(token, operation)) throw BoardProblem.Access
            }
            verify()
            val raw = withTimeout(15_000L) { link.read(CARD_LIST, JSONObject()) }
            verify()
            val board = withContext(Dispatchers.Default) { readBoard(raw, cardId, previousIds) }
            verify()
            if (!includeChats || CHAT_LIST !in owner.grants) return board
            val params = JSONObject().put("rowMode", "compact").put("limit", 30)
                .put("includeDerivedTitles", true).put("agentId", owner.profile)
            return try {
                val reply = withTimeout(10_000L) { link.read(CHAT_LIST, params) }
                verify()
                val chats = withContext(Dispatchers.Default) { readChats(reply, owner.profile) }
                verify()
                board.copy(chats = chats)
            } catch (_: Exception) {
                verify()
                board.copy(chatsUnavailable = true)
            }
        }

        suspend fun open(operation: BoardOperation) {
            if (view.operation != null || !supports(operation) || !attached(generation, operation)) return
            load(operation, null)
        }

        suspend fun refresh() {
            val operation = view.operation ?: return
            if (!view.needsRefresh || view.uncertain || view.work != null || view.discarding ||
                !attached(generation, operation)) return
            load(operation, view.form)
        }

        private suspend fun load(operation: BoardOperation, old: BoardForm?) = coroutineScope {
            currentCoroutineContext().ensureActive()
            val token = ++generation
            task = currentCoroutineContext().job
            view = BoardView(operation, old, work = BoardProgress.Loading, needsRefresh = old != null)
            try {
                val fresh = read(token, operation, includeChats = operation == BoardOperation.Create)
                if (!attached(token, operation)) return@coroutineScope
                val initial = fresh.initial(operation, boardId)
                if (old != null && old.snapshot.card?.boardId != fresh.card?.boardId) throw BoardProblem.Target
                val draft = if (old != null && old.dirty) old.draft.rebase(old.initial, initial) else initial
                val form = BoardForm(operation, fresh, initial, draft)
                view = BoardView(operation, form, notice = if (old?.dirty == true)
                    "The latest version is loaded. Review your draft again before saving." else null)
                if (operation == BoardOperation.Archive) review()
            } catch (error: Exception) {
                currentCoroutineContext().ensureActive()
                if (attached(token, operation)) view = BoardView(
                    operation, old, needsRefresh = true, notice = (error as? BoardProblem)?.explanation
                        ?: "Couldn’t load Workboard. Check the connection and try again.",
                )
            } finally {
                if (generation == token) task = null
            }
        }

        fun review() {
            val form = view.form ?: return
            if (!view.editable || view.needsRefresh || !attached(generation, form.operation)) return
            val issue = form.validationError(owner)
            view = if (issue != null) view.copy(notice = issue)
            else view.copy(review = BoardReview(form.proposal(), now()), notice = null)
        }

        fun expire(review: BoardReview) {
            if (view.review === review) view = view.copy(
                review = null, needsRefresh = true, notice = BoardProblem.Expired.explanation,
            )
        }

        private fun fresh(review: BoardReview) = now() - review.openedAt in 0L until REVIEW_MS

        suspend fun confirm(review: BoardReview) = coroutineScope {
            currentCoroutineContext().ensureActive()
            val change = review.change
            val operation = change.operation
            val opened = view
            val form = opened.form ?: return@coroutineScope
            if (opened.review !== review || opened.work != null || opened.operation != operation ||
                !attached(generation, operation)) return@coroutineScope
            if (!fresh(review)) {
                expire(review)
                return@coroutineScope
            }
            // Take the exact visible review once, before any read or suspension.
            if (!mutable.compareAndSet(opened, opened.copy(review = null, work = BoardProgress.Comparing)))
                return@coroutineScope
            val token = ++generation
            task = currentCoroutineContext().job
            val checkedAt = now()
            var action: ReviewedBoardAction? = null
            try {
                val latest = read(token, operation,
                    previousIds = form.snapshot.ids.takeIf { operation == BoardOperation.Create },
                    includeChats = change.chat != null)
                if (!attached(token, operation)) return@coroutineScope
                if (!change.stillMatches(latest)) throw BoardProblem.Changed
                if (!fresh(review) || now() - checkedAt !in 0L..20_000L) throw BoardProblem.Expired
                view = view.copy(work = BoardProgress.Sending)
                val reply = try {
                    withTimeout(25_000L) {
                        val job = currentCoroutineContext().job
                        val sentAt = now()
                        val valid = {
                            job.isActive && current(token, operation) && fresh(review) &&
                                now() - checkedAt in 0L..20_000L && now() - sentAt in 0L..10_000L
                        }
                        if (!valid()) throw BoardProblem.Expired
                        val request = ReviewedBoardAction(change, valid)
                        action = request
                        sending = request
                        try {
                            link.submit(request)
                        } finally {
                            request.revoke()
                        }
                    }
                } catch (_: Exception) {
                    currentCoroutineContext().ensureActive()
                    null
                }
                if (!attached(token, operation)) return@coroutineScope
                if (action?.consumed != true) throw BoardProblem.Expired
                view = view.copy(work = BoardProgress.Verifying)
                // Even if the response was lost, do one independent read. Never replay a write.
                val after = read(token, operation, previousIds = latest.ids.takeIf { operation == BoardOperation.Create })
                if (!attached(token, operation)) return@coroutineScope
                if (reply?.cardConflict() == true && operation != BoardOperation.Create) {
                    view = view.copy(work = null, needsRefresh = true, notice = BoardProblem.Changed.explanation)
                    return@coroutineScope
                }
                view = if (change.confirmed(reply, after)) BoardView(notice = when (operation) {
                    BoardOperation.Create -> "Card created."
                    BoardOperation.Edit -> "Card saved."
                    BoardOperation.Move -> "Card moved."
                    BoardOperation.Archive -> if (change.restore) "Card restored." else "Card archived."
                }) else view.unknown()
            } catch (error: Exception) {
                if (attached(token, operation)) {
                    view = if (action?.consumed == true) view.unknown() else view.copy(
                        work = null, review = null, needsRefresh = true,
                        notice = (error as? BoardProblem)?.explanation
                            ?: "Couldn’t check the latest card. Refresh and review again.",
                    )
                }
                if (error is CancellationException) currentCoroutineContext().ensureActive()
            } finally {
                action?.revoke()
                if (generation == token) {
                    sending = null
                    task = null
                    if (action?.consumed == true && current(token, operation)) link.onChanged()
                }
            }
        }

        private fun BoardView.unknown() = copy(
            work = null, review = null, uncertain = true, needsRefresh = false, discarding = false, notice = UNKNOWN,
        )

        companion object {
            const val REVIEW_MS = 120_000L
            private const val UNKNOWN = "Couldn’t confirm the change. Check Workboard before trying again."
        }
    }
}
