package com.hqbot.android.clawmcp

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/** The host consumes this once, during the submit callback, after its own final connection check. */
internal class ReviewedMcp private constructor(
    private val change: McpChange,
    private val authorized: () -> Boolean,
) {
    val method: String = MCP_PATCH
    private val open = AtomicBoolean(true)
    private val consumed = AtomicBoolean(false)

    fun consume(): JSONObject {
        check(open.compareAndSet(true, false) && authorized()) { "MCP review expired." }
        val body = JSONObject().put("baseHash", requireNotNull(change.before.hash))
            .put("raw", change.patch().toString()).put("note", "HQ Bot · MCP settings")
        check(authorized()) { "MCP review expired." }
        consumed.set(true)
        return body
    }

    /** UI events run on the main dispatcher. A delayed transport may consume on another thread. */
    internal class Session(
        private val link: McpLink,
        private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    ) {
        val owner = link.owner
        private val sample = if (owner.demo) McpSample(owner) else null
        private var lastConversation: McpChat? = null
        private val mutable = MutableStateFlow(McpView())
        val state = mutable.asStateFlow()
        private var view: McpView
            get() = mutable.value
            set(next) { mutable.value = next }

        @Volatile private var generation = 0L
        @Volatile private var resumed = false
        @Volatile private var closed = false

        private fun attached(id: Long) = resumed && !closed && generation == id
        private fun current(id: Long) = attached(id) && owner.available && link.current()
        private fun reader(id: Long) = McpReader(link, sample) { attached(id) }
        private fun timely(review: McpReview) = now() - review.started in 0L until REVIEW_MS

        private fun active(id: Long = generation): Boolean {
            if (!attached(id)) return false
            if (current(id)) return true
            revoke()
            return false
        }

        private fun revoke() {
            generation++
            lastConversation = null
            view = McpView(stale = true, notice = McpNotice.Access)
        }

        fun resume() {
            if (!closed) resumed = true
        }

        fun pause() {
            if (closed || !resumed) return
            resumed = false
            generation++
            view = if (view.pending != null) view.uncertain()
                else view.copy(work = null, review = null, acknowledged = false, browser = null)
        }

        fun close() {
            closed = true
            resumed = false
            generation++
            lastConversation = null
            view = McpView()
        }

        private suspend fun failed(id: Long, failure: Exception, fallback: () -> McpView) {
            if (active(id)) {
                if (failure is McpAccessChanged) revoke() else view = fallback()
            }
            if (failure is CancellationException) currentCoroutineContext().ensureActive()
        }

        suspend fun refresh() {
            if (!active() || view.busy || view.review != null) return
            val start = view
            val id = ++generation
            view = start.copy(work = McpWork.Loading, browser = null, notice = null)
            try {
                val fresh = if (owner.reads(McpRead.Config)) reader(id).config() else null
                if (!active(id)) return
                val target = start.target?.takeIf { it !is McpTarget.Server || fresh?.server(it.name) != null }
                val notice = when {
                    start.pending == null -> null
                    fresh != null && start.pending.matches(fresh, start.pendingRevision) -> McpNotice.Saved
                    else -> McpNotice.Rechecked
                }
                view = McpView(fresh, target, notice = notice)
                if (target == McpTarget.Apps && view.canBrowse(owner)) browse(view, null)
            } catch (failure: Exception) {
                failed(id, failure) {
                    if (start.pending != null) start.uncertain()
                    else start.copy(work = null, stale = true, notice = McpNotice.Load, browser = null)
                }
            }
        }

        suspend fun select(shown: McpView, target: McpTarget) {
            if (!active() || view !== shown || !shown.ready) return
            if (target is McpTarget.Server && shown.config?.server(target.name) == null) return
            if (shown.target != target) lastConversation = null
            val next = McpView(shown.config, target)
            view = next
            if (target == McpTarget.Apps && next.canBrowse(owner)) browse(view, null)
        }

        /** A hidden or replaced conversation always requires a fresh choice before discovery. */
        suspend fun browse(shown: McpView, selected: McpChat?) {
            if (!active() || view !== shown || !shown.ready || shown.target != McpTarget.Apps ||
                !shown.canBrowse(owner) || shown.browser?.group != null) return
            val previous = shown.browser
            if (selected != null && previous?.chats?.none { it === selected } != false) return
            val id = ++generation
            view = shown.copy(work = McpWork.Discovering, browser = null, notice = shown.notice?.takeIf {
                it == McpNotice.Saved || it == McpNotice.Sample || it == McpNotice.Rechecked
            })
            var directory: McpBrowser? = null
            try {
                val reader = reader(id)
                val chats = if (selected == null) reader.chats() else requireNotNull(previous).chats
                if (!active(id)) return
                val last = lastConversation
                val chat = selected ?: if (last != null) chats.singleOrNull { it.sameConversation(last) }
                    else chats.singleOrNull { it.primary }
                if (chat != null) lastConversation = chat
                directory = McpBrowser(chats, chat, null)
                val catalog = chat?.let { reader.discover(it) }
                if (active(id)) view = view.copy(work = null, browser = McpBrowser(chats, chat, catalog))
            } catch (failure: Exception) {
                failed(id, failure) { view.copy(work = null, browser = directory, notice = McpNotice.Discovery) }
            }
        }

        fun group(shown: McpView, group: McpGroup) {
            val browser = shown.browser ?: return
            if (!active() || view !== shown || !shown.ready || browser.group != null ||
                browser.catalog?.groups?.none { it === group } != false) return
            view = shown.copy(browser = browser.copy(group = group), notice = null)
        }

        suspend fun appSettings(shown: McpView) = appRead(shown, null)
        suspend fun findResources(shown: McpView, query: String) {
            if (mcpLabel(query) != null) appRead(shown, query)
        }

        private suspend fun appRead(shown: McpView, query: String?) {
            val browser = shown.browser ?: return
            val group = browser.group ?: return
            val chat = browser.chat ?: return
            val method = if (query == null) McpRead.Settings else McpRead.Mentions
            if (!active() || view !== shown || !shown.ready || !shown.canBrowse(owner) ||
                !owner.reads(method) || !group.grouped || query == null && !group.settings) return
            val id = ++generation
            val pending = if (query == null) browser.copy(settings = null)
                else browser.copy(resources = null, searched = query)
            view = shown.copy(browser = pending, notice = null,
                work = if (query == null) McpWork.Settings else McpWork.Searching)
            try {
                val next = if (query == null) pending.copy(settings = reader(id).settings(chat, group))
                    else pending.copy(resources = reader(id).mentions(chat, group, query))
                if (active(id)) view = view.copy(work = null, browser = next)
            } catch (failure: Exception) {
                failed(id, failure) {
                    view.copy(work = null, notice = if (query == null) McpNotice.Details else McpNotice.Search)
                }
            }
        }

        /** Return true when the page handled Back. Pending writes are never cancelled by retrying. */
        fun back(): Boolean {
            val start = view
            if (start.review != null) {
                view = start.copy(review = null, acknowledged = false)
                return true
            }
            if (start.target == null) return false
            generation++
            val browser = start.browser
            if (browser?.group == null && start.pending == null) lastConversation = null
            view = when {
                start.busy && start.pending != null -> start.uncertain()
                browser?.group != null -> start.copy(work = null, notice = null,
                    browser = browser.copy(group = null, settings = null, resources = null, searched = null))
                else -> start.copy(work = null, target = null, browser = null,
                    notice = start.notice?.takeIf { start.stale || !it.problem })
            }
            return true
        }

        fun review(shown: McpView, edit: McpEdit) {
            if (!active() || view !== shown) return
            val change = shown.offer(owner, edit) ?: return
            view = shown.copy(review = McpReview(change, now()), acknowledged = false, notice = null)
        }

        fun acknowledge(review: McpReview, checked: Boolean) {
            if (!active() || view.review !== review) return
            if (!timely(review)) expire(review) else view = view.copy(acknowledged = checked)
        }

        fun expire(review: McpReview) {
            if (view.review === review) view = view.copy(
                review = null, acknowledged = false, notice = McpNotice.Expired,
            )
        }

        private suspend fun send(review: McpReview, id: Long, checkedAt: Long): JSONObject {
            val job = currentCoroutineContext().job
            val change = review.change
            val authorized = {
                job.isActive && current(id) && owner.writable && timely(review) &&
                    now() - checkedAt in 0L..CHECK_MS && view.work == McpWork.Sending &&
                    view.pending === change && view.config === change.before && view.target == change.target
            }
            check(authorized())
            if (sample != null) return sample.apply(change)
            check(!owner.demo && !owner.readOnly && MCP_PATCH in owner.grants)
            val request = ReviewedMcp(change, authorized)
            val reply = try {
                link.submit(request)
            } finally {
                request.open.set(false)
            }
            check(request.consumed.get() && current(id))
            return reply
        }

        private fun acknowledgement(reply: JSONObject, change: McpChange): String? {
            reply.checkMcpReply(owner)
            val hash = reply.mcpHash()
            validMcp(!reply.has("baseHash") || reply.opt("baseHash") == change.before.hash)
            validMcp(!reply.has("hash") || hash != null && hash != change.before.hash)
            validMcp(hash != null || reply.opt("ok") == true || reply.opt("applied") == true ||
                reply.opt("success") == true)
            return hash
        }

        suspend fun confirm(review: McpReview) {
            currentCoroutineContext().ensureActive()
            val start = view
            val change = review.change
            if (!active() || start.review !== review || !start.acknowledged || start.busy || start.stale ||
                start.pending != null || start.config !== change.before || start.target != change.target ||
                !owner.writable) return
            if (!timely(review)) {
                expire(review)
                return
            }
            val checking = start.copy(review = null, acknowledged = false, work = McpWork.Checking)
            if (!mutable.compareAndSet(start, checking)) return
            val id = ++generation
            try {
                val checkedAt = now()
                val fresh = withTimeout(CHECK_MS) { reader(id).config() }
                if (!active(id)) return
                if (fresh != change.before || !timely(review) || now() - checkedAt !in 0L..CHECK_MS ||
                    McpChange.offer(owner, fresh, change.target, change.edit) == null) {
                    view = checking.copy(work = null, stale = true, notice = McpNotice.Changed)
                    return
                }
                view = checking.copy(work = McpWork.Sending, pending = change)
                val echoed = withTimeout(35_000L) { acknowledgement(send(review, id, checkedAt), change) }
                if (!active(id)) return
                view = view.copy(work = McpWork.Verifying, pendingRevision = echoed)
                val saved = reader(id).config()
                if (!active(id)) return
                if (!change.matches(saved, echoed)) {
                    view = view.uncertain()
                    return
                }
                view = McpView(saved, change.target, notice = if (owner.demo) McpNotice.Sample else McpNotice.Saved)
                if (change.target == McpTarget.Apps && view.canBrowse(owner)) browse(view, null)
            } catch (failure: Exception) {
                failed(id, failure) {
                    if (view.pending != null) view.uncertain()
                    else checking.copy(work = null, stale = true, notice = McpNotice.Changed)
                }
            }
        }

        companion object {
            const val REVIEW_MS = 120_000L
            const val CHECK_MS = 15_000L
        }
    }
}
