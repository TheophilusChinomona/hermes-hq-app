package com.hqbot.android.clawtheme

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal class ThemeLink(
    val owner: ThemeOwner,
    val current: () -> Boolean,
    val local: () -> ThemeLocal,
    val apply: (String, String, Boolean) -> Unit,
    val list: suspend () -> JSONObject,
    val submit: suspend (ReviewedTheme) -> JSONObject,
)

internal enum class ThemeRead { Open, Pull, Change, Check }
internal enum class ThemeWork(val label: String) {
    Loading("Checking the gateway theme…"),
    Polling(""),
    Checking("Checking your preference…"),
    Saving("Saving your theme…"),
    Verifying("Checking what the gateway saved…"),
}

internal enum class ThemeNotice(val text: String, val problem: Boolean = true) {
    Access("Check the current gateway and its theme permissions."),
    Failed("Couldn’t read the gateway theme. Check the connection and try again."),
    Changed("The theme or access changed. Review the latest selection before saving."),
    Expired("The review expired. Review your theme again."),
    Unconfirmed("Couldn’t confirm the save. Check the gateway before saving again."),
    Kept("HQ kept your newer theme choice.", false),
    Applied("Applied the gateway theme in HQ.", false),
    Saved("Your OpenClaw account now uses this theme.", false),
    SampleSaved("Saved to the sample gateway.", false),
}

internal class ThemeReview(
    val base: ThemeCatalog,
    val local: ThemeLocal,
    val target: ThemeChoice,
    val started: Long,
)

internal data class ThemeView(
    val catalog: ThemeCatalog? = null,
    val review: ThemeReview? = null,
    val work: ThemeWork? = null,
    val notice: ThemeNotice? = null,
) {
    val busy get() = work != null || review != null
    val reading get() = work == ThemeWork.Loading || work == ThemeWork.Polling
    val stale get() = notice == ThemeNotice.Unconfirmed || notice == ThemeNotice.Failed
}

/** Only the confirmed, foreground request can issue a payload, once, during the host's submit call. */
class ReviewedTheme private constructor(
    private val choice: ThemeChoice,
    authorized: () -> Boolean,
) {
    val method: String = THEME_SET
    private var permit: (() -> Boolean)? = authorized
    private var consumed = false

    @Synchronized
    fun consume(): JSONObject {
        val authorized = checkNotNull(permit) { "Theme review is no longer valid." }
        permit = null
        check(authorized()) { "Theme review is no longer valid." }
        val params = JSONObject().put("id", choice.skin.id).put("mode", choice.mode.id)
        check(authorized()) { "Theme review is no longer valid." }
        consumed = true
        return params
    }

    @Synchronized
    private fun close() {
        permit = null
    }

    /** UI actions run on the main dispatcher. The host can consume on its transport dispatcher. */
    internal class Session(
        private val link: ThemeLink,
        private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    ) {
        private val mutable = MutableStateFlow(ThemeView())
        val state = mutable.asStateFlow()
        private var view: ThemeView
            get() = mutable.value
            set(value) { mutable.value = value }

        @Volatile private var generation = 0L
        @Volatile private var resumed = false

        private fun attached(ticket: Long) = resumed && ticket == generation
        private fun valid(ticket: Long) = attached(ticket) && link.owner.readable && link.current()
        private fun timely(review: ThemeReview) = now() - review.started in 0L..REVIEW_MS

        fun resume() {
            resumed = true
        }

        fun pause() {
            resumed = false
            generation++
            val interrupted = view.work == ThemeWork.Saving || view.work == ThemeWork.Verifying
            view = if (interrupted) ThemeView(notice = ThemeNotice.Unconfirmed)
                else view.copy(work = null, review = null)
        }

        private suspend fun read(ticket: Long, local: ThemeLocal): ThemeCatalog {
            val reply = withTimeout(RPC_MS) {
                currentCoroutineContext().ensureActive()
                check(valid(ticket))
                link.list()
            }
            currentCoroutineContext().ensureActive()
            check(valid(ticket))
            return ThemeCatalog.read(reply, link.owner, local.available)
        }

        fun follow(local: ThemeLocal, enabled: Boolean) {
            if (!valid(generation) || local != link.local() || enabled == local.follow ||
                view.review != null || view.work != null && (enabled || !view.reading)) return
            // Turning off Follow invalidates even a non-cancellable read, before recomposition.
            generation++
            view = view.copy(work = null)
            link.apply(local.skin, local.mode, enabled)
        }

        suspend fun refresh(reason: ThemeRead) {
            currentCoroutineContext().ensureActive()
            val local = link.local()
            val before = view
            if (!resumed || before.busy || (reason == ThemeRead.Change && !local.follow)) return
            if (before.notice == ThemeNotice.Unconfirmed && reason != ThemeRead.Check) return
            val ticket = ++generation
            view = if (reason == ThemeRead.Change) before.copy(work = ThemeWork.Polling)
                else before.copy(work = ThemeWork.Loading, notice = null)
            try {
                val fresh = read(ticket, local)
                val unchanged = before.catalog?.skin == fresh.skin && before.catalog?.mode == fresh.mode
                val requested = reason == ThemeRead.Pull || (local.follow && before.notice != ThemeNotice.Unconfirmed &&
                    (reason == ThemeRead.Open || !unchanged))
                val choice = fresh.pull(local)
                var notice = before.notice?.takeIf { reason == ThemeRead.Change && unchanged && !it.problem }
                if (requested && choice != null) {
                    if (local != link.local()) notice = ThemeNotice.Kept
                    else {
                        check(valid(ticket))
                        if (choice != local.selected()) link.apply(choice.skin.localId, choice.mode.id, local.follow)
                        if (reason == ThemeRead.Pull) notice = ThemeNotice.Applied
                    }
                }
                if (attached(ticket)) view = ThemeView(fresh, notice = notice)
            } catch (error: Exception) {
                if (attached(ticket)) view = if (valid(ticket)) before.copy(notice = ThemeNotice.Failed)
                    else ThemeView(notice = ThemeNotice.Access)
                if (error is CancellationException) currentCoroutineContext().ensureActive()
            }
        }

        fun review(base: ThemeCatalog, local: ThemeLocal) {
            if (!valid(generation) || !link.owner.writable || view.busy || view.stale ||
                view.catalog != base || local != link.local()) return
            val target = base.target(local) ?: return
            view = view.copy(review = ThemeReview(base, local, target, now()), notice = null)
        }

        fun dismiss(review: ThemeReview, reason: ThemeNotice? = null) {
            if (view.review === review) view = view.copy(review = null, notice = reason)
        }

        suspend fun confirm(review: ThemeReview) {
            currentCoroutineContext().ensureActive()
            val before = view
            if (before.review !== review || before.catalog != review.base || before.work != null) return
            if (!timely(review)) return dismiss(review, ThemeNotice.Expired)
            if (!valid(generation) || !link.owner.writable || review.local != link.local()) {
                return dismiss(review, ThemeNotice.Changed)
            }
            // Remove the approval before the first suspension. A second tap cannot reuse it.
            if (!mutable.compareAndSet(before, before.copy(review = null, work = ThemeWork.Checking))) return
            val ticket = ++generation
            var submitted = false
            try {
                val started = now()
                val latest = read(ticket, review.local)
                if (!timely(review) || now() - started !in 0L..RPC_MS) {
                    view = ThemeView(latest, notice = ThemeNotice.Expired)
                    return
                }
                if (latest.scope != review.base.scope || latest.current != review.base.current ||
                    latest.target(review.local) != review.target || review.local != link.local()) {
                    view = ThemeView(latest, notice = ThemeNotice.Changed)
                    return
                }
                view = view.copy(work = ThemeWork.Saving)
                val acknowledged = withTimeout(RPC_MS) {
                    val job = currentCoroutineContext().job
                    val allowed = {
                        job.isActive && valid(ticket) && link.owner.writable && timely(review) &&
                            now() - started in 0L..RPC_MS && view.work == ThemeWork.Saving &&
                            link.local() == review.local
                    }
                    check(allowed())
                    val request = ReviewedTheme(review.target, allowed)
                    submitted = true
                    val reply = try {
                        link.submit(request)
                    } finally {
                        request.close()
                    }
                    check(request.consumed && valid(ticket))
                    link.owner.acknowledges(reply, review.target, latest.scope)
                }
                check(valid(ticket))
                view = view.copy(work = ThemeWork.Verifying)
                val after = read(ticket, review.local)
                check(acknowledged && after.scope == latest.scope && after.current == review.target)
                val saved = if (link.owner.demo) ThemeNotice.SampleSaved else ThemeNotice.Saved
                view = ThemeView(after, notice = saved)
            } catch (error: Exception) {
                if (attached(ticket)) view = when {
                    submitted -> ThemeView(notice = ThemeNotice.Unconfirmed)
                    !valid(ticket) -> ThemeView(notice = ThemeNotice.Access)
                    else -> ThemeView(notice = ThemeNotice.Failed)
                }
                if (error is CancellationException) currentCoroutineContext().ensureActive()
            }
        }

        companion object {
            const val REVIEW_MS = 120_000L
            private const val RPC_MS = 15_000L
        }
    }
}
