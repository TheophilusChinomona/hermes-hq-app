package com.hqbot.android.clawchannels

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/** Only a confirmed foreground review can produce this object. The host consumes it inside submit. */
internal class ReviewedChannelCheck private constructor(
    private val target: ChannelRow?,
    private val authorized: () -> Boolean,
) {
    val method: String get() = CHANNEL_STATUS
    private val available = AtomicBoolean(true)
    private val consumed = AtomicBoolean(false)

    fun consume(): JSONObject {
        check(available.compareAndSet(true, false) && authorized()) { "Channel review is no longer valid." }
        val params = JSONObject().put("probe", true).put("timeoutMs", 30_000)
        if (target != null) params.put("channel", target.id)
        consumed.set(true)
        return params
    }

    /** Events run on the page dispatcher. The host may consume its request on a different dispatcher. */
    internal class Session(
        private val link: ChannelLink,
        private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    ) {
        val owner = link.owner
        private val mutable = MutableStateFlow(ChannelView())
        val state = mutable.asStateFlow()
        private var view: ChannelView
            get() = mutable.value
            set(value) { mutable.value = value }

        @Volatile private var resumed = false
        @Volatile private var closed = false
        @Volatile private var epoch = 0L
        private var task: Job? = null

        private fun attached(ticket: Long) = !closed && resumed && ticket == epoch
        private fun allowed(ticket: Long) = attached(ticket) && owner.available && link.current()
        private fun active(ticket: Long): Boolean {
            if (!attached(ticket)) return false
            if (allowed(ticket)) return true
            view = ChannelView(notice = ChannelNotice.Access)
            return false
        }

        fun resume() {
            if (!closed) resumed = true
        }

        private fun invalidate() {
            epoch++
            task?.cancel()
            task = null
        }

        fun pause() {
            if (!resumed || closed) return
            resumed = false
            invalidate()
            view = view.copy(
                review = null, work = null, inspecting = false, settings = null, stale = true,
                notice = if (view.work == ChannelWork.Check) ChannelNotice.Unconfirmed else null,
            )
        }

        fun close() {
            closed = true
            resumed = false
            invalidate()
            view = ChannelView()
        }

        fun openChannel(row: ChannelRow) {
            if (!active(epoch) || !view.interactive || view.snapshot?.get(row.id) !== row) return
            view = view.copy(selection = ChannelSelection(row.id), inspecting = false, settings = null,
                notice = view.notice?.takeIf { view.stale })
        }

        fun openAccount(account: ChannelAccount) {
            if (!active(epoch) || !view.interactive || view.inspecting ||
                view.channel?.accounts?.none { it === account } != false) return
            view = view.copy(selection = ChannelSelection(account.channelId, account.id),
                notice = view.notice?.takeIf { view.stale })
        }

        fun back(): Boolean {
            val selected = view.selection
            when {
                view.review != null -> dismiss()
                view.inspecting -> {
                    invalidate()
                    view = view.copy(settings = null, inspecting = false, work = null, notice = null)
                }
                view.work == ChannelWork.Verify || view.work == ChannelWork.Check -> {
                    val notice = if (view.work == ChannelWork.Check) ChannelNotice.Unconfirmed else ChannelNotice.NotSent
                    invalidate()
                    view = view.copy(work = null, notice = notice, stale = true)
                }
                selected != null -> {
                    val next = if (selected.accountId == null) null else selected.copy(accountId = null)
                    view = view.copy(selection = next, notice = view.notice?.takeUnless {
                        it == ChannelNotice.MissingAccount || it == ChannelNotice.Expired
                    })
                }
                else -> return false
            }
            return true
        }

        private suspend fun readStatus(ticket: Long): ChannelSnapshot {
            val reply = link.read(ChannelRead.Status) { attached(ticket) }
            return withContext(Dispatchers.Default) { owner.status(reply) }
        }

        // Serialize page operations and fence late completions, even for a non-cooperative transport.
        private suspend fun run(work: ChannelWork, block: suspend (Long) -> Unit) = coroutineScope {
            currentCoroutineContext().ensureActive()
            val ticket = ++epoch
            task = currentCoroutineContext().job
            view = view.copy(work = work, review = null, notice = null, settings = null,
                inspecting = work == ChannelWork.Settings)
            try {
                block(ticket)
            } catch (error: Exception) {
                if (active(ticket)) {
                    val problem = when {
                        error is ChannelAccessChanged -> ChannelNotice.Access
                        view.work == ChannelWork.Check -> ChannelNotice.Unconfirmed
                        work == ChannelWork.Verify -> ChannelNotice.NotSent
                        work == ChannelWork.Settings -> ChannelNotice.Settings
                        error is TimeoutCancellationException -> ChannelNotice.TimedOut
                        error is BadChannelReply -> ChannelNotice.Incomplete
                        else -> ChannelNotice.Offline
                    }
                    view = if (problem == ChannelNotice.Access) ChannelView(notice = problem)
                    else view.copy(notice = problem, work = null, stale = work != ChannelWork.Settings)
                }
                if (error is CancellationException) currentCoroutineContext().ensureActive()
            } finally {
                if (ticket == epoch) task = null
            }
        }

        suspend fun refresh() {
            if (!active(epoch) || !view.interactive || view.inspecting) return
            run(ChannelWork.Status) { ticket ->
                val snapshot = readStatus(ticket)
                if (active(ticket)) view = view.refreshed(snapshot)
            }
        }

        // Only an explicit request from channel/account details can read configuration.
        suspend fun inspect(selection: ChannelSelection) {
            if (!active(epoch) || !owner.mayInspect || !view.mayInspect || view.selection !== selection) return
            run(ChannelWork.Settings) { ticket ->
                val id = selection.channelId
                val schema = if (ChannelRead.Schema !in owner.reads) ChannelSchema() else try {
                    val reply = link.read(ChannelRead.Schema, id) { attached(ticket) }
                    owner.schema(reply, id)
                } catch (error: Exception) {
                    if (error is ChannelAccessChanged || error is BadChannelReply) throw error
                    currentCoroutineContext().ensureActive()
                    ChannelSchema(unavailable = true)
                }
                val config = link.read(ChannelRead.Config) { attached(ticket) }
                val settings = owner.configuration(config, id, selection.accountId, schema)
                if (active(ticket) && view.selection === selection) view = view.copy(settings = settings, work = null)
            }
        }

        fun review(snapshot: ChannelSnapshot, row: ChannelRow?) {
            if (!active(epoch) || view.snapshot !== snapshot || !view.mayReview(owner, row)) return
            view = view.copy(review = ChannelReview(snapshot, row, now()), notice = null)
        }

        fun dismiss() {
            if (view.review != null) view = view.copy(review = null)
        }

        fun expire(review: ChannelReview) {
            if (view.review === review) view = view.copy(review = null, notice = ChannelNotice.Expired)
        }

        private fun fresh(review: ChannelReview) = now() - review.openedAt in 0L until REVIEW_MS

        suspend fun confirm(review: ChannelReview) {
            if (!active(epoch) || view.review !== review || view.snapshot !== review.snapshot ||
                !view.copy(review = null).mayReview(owner, review.target)) return
            if (!fresh(review)) {
                expire(review)
                return
            }
            // Remove the review before the first suspension. A repeated tap cannot start a second check.
            run(ChannelWork.Verify) { ticket ->
                val latest = readStatus(ticket)
                if (!active(ticket)) return@run
                if (!fresh(review) || !review.snapshot.matchesScope(latest, review.target)) {
                    view = view.refreshed(latest, if (fresh(review)) ChannelNotice.Changed else ChannelNotice.Expired)
                    return@run
                }
                view = view.copy(work = ChannelWork.Check)
                val result = withTimeout(40_000L) {
                    val sending = currentCoroutineContext().job
                    val request = ReviewedChannelCheck(review.target) {
                        sending.isActive && allowed(ticket) && owner.mayCheck && fresh(review)
                    }
                    val reply = try {
                        currentCoroutineContext().ensureActive()
                        if (!allowed(ticket) || !fresh(review)) throw BadChannelReply()
                        link.submit(request)
                    } finally {
                        request.available.set(false)
                    }
                    validReply(request.consumed.get() && allowed(ticket))
                    review.target?.let { validReply(reply.agrees("channel", it.id) && reply.agrees("channelId", it.id)) }
                    withContext(Dispatchers.Default) { owner.status(reply) }
                }
                if (!active(ticket)) return@run
                val target = review.target
                val snapshot = if (target == null) {
                    validReply(review.rows.any { result[it.id] != null })
                    result
                } else latest.updateChannel(result, target.id)
                view = view.refreshed(snapshot, result.outcome(review))
            }
        }

        companion object {
            const val REVIEW_MS = 120_000L
        }
    }
}
