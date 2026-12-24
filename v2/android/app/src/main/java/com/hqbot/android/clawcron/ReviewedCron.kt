package com.hqbot.android.clawcron

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.job
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/**
 * The only value passed to the host write path. A ticket has no public factory, raw parameter
 * accessor or retry. The host consumes it once, immediately before its single gateway request.
 */
internal class ReviewedCron private constructor(
    val method: String,
    private val frozen: String,
    private val authorized: () -> Boolean,
) {
    private val available = AtomicBoolean(true)
    private val consumed = AtomicBoolean(false)

    fun consume(): JSONObject {
        check(available.compareAndSet(true, false) && authorized()) { "This Jobs review is no longer valid." }
        val params = JSONObject(frozen)
        check(authorized()) { "This Jobs review is no longer valid." }
        consumed.set(true)
        return params
    }

    internal class Session(
        link: CronLink,
        monotonic: () -> Long = { System.nanoTime() / 1_000_000L },
        wallTime: () -> Long = { System.currentTimeMillis() },
    ) : CronSession(link, monotonic, wallTime) {

        suspend fun confirm(review: CronReview) {
            currentCoroutineContext().ensureActive()
            if (!active() || view.review !== review || !view.acknowledged || view.busy) return
            if (!validTime(review)) {
                expire(review)
                return
            }
            val before = view.copy(review = null, acknowledged = false)
            val action = review.action
            if (!before.allows(owner, action) || before.target(action) !== review.job) {
                view = before.copy(stale = true, notice = JOB_CHANGED, error = true)
                return
            }
            // Retire the review before any suspension. A second tap cannot join this confirmation.
            val ticket = ++epoch
            view = before.copy(work = CronWork.Checking)
            val reader = reader(ticket)
            val started = monotonic()
            var operation: ReviewedCron? = null
            try {
                val fresh = withTimeout(15_000L) {
                    val id = review.job?.id
                    if (id == null) {
                        verifyCron(action == CronAction.Create)
                        reader.verifyAgent()
                        null
                    } else {
                        val latest = reader.job(id, writing = true)
                        verifyCron(review.appliesTo(latest, wallTime()), JOB_CHANGED)
                        if (action.notes) {
                            val notes = reader.scratch(latest)
                            verifyCron(review.notes?.original?.sameAs(notes) == true, NOTES_CHANGED)
                        }
                        latest
                    }
                }
                if (!active(ticket)) return
                val checked = CronReview.from(before, owner, action, review.started, wallTime())
                verifyCron(checked.draft == review.draft && checked.notes === review.notes, JOB_CHANGED)
                val body = checked.parameters(owner.profile).toString()
                val sending = before.copy(work = CronWork.Sending)
                view = sending
                val submittedAt = monotonic()
                val response = withTimeout(if (action == CronAction.Run) 60_000L else 25_000L) {
                    val worker = currentCoroutineContext().job
                    val ready = {
                        worker.isActive && current(ticket) && owner.allows(action) && view === sending &&
                            validTime(review) && monotonic() - started in 0L..15_000L &&
                            monotonic() - submittedAt in 0L..10_000L &&
                            (if (fresh == null) action == CronAction.Create
                            else fresh.owner == owner.profile && review.appliesTo(fresh, wallTime())) &&
                            (review.draft?.timing?.parse() as? Rule.Once)?.let {
                                !action.creating && it == fresh?.rule || it.ms > wallTime()
                            } != false
                    }
                    verifyCron(ready(), EXPIRED)
                    val request = ReviewedCron(action.method, body, ready)
                    operation = request
                    try {
                        link.submit(request)
                    } finally {
                        request.available.set(false)
                    }
                }
                if (!active(ticket)) return
                if (operation?.consumed?.get() != true) {
                    view = before.copy(notice = "The request was not submitted. Review again to continue.", error = true)
                    return
                }
                if (action.notes && response.flag("ok") == false && response.raw("reason") == "revision-conflict") {
                    view = before.copy(stale = true, notice = NOTES_CHANGED, error = true)
                    return
                }
                val id = review.receipt(response, owner.profile)
                if (id == null) {
                    view = uncertain()
                    return
                }
                view = before.copy(work = CronWork.Verifying)
                val next = withTimeout(45_000L) { reconcile(reader, before, review, id) }
                if (active(ticket)) view = next
            } catch (error: Exception) {
                if (active(ticket)) {
                    val submitted = operation?.consumed?.get() == true
                    val reason = (error as? CronProblem)?.words
                    view = when {
                        reason == JOB_GONE -> lostJob(before, submitted)
                        submitted -> uncertain()
                        else -> before.copy(stale = true, error = true,
                            notice = reason ?: "Couldn’t recheck the job. Nothing was sent. Refresh and review again.")
                    }
                }
                if (error is CancellationException) currentCoroutineContext().ensureActive()
            } finally {
                operation?.available?.set(false)
            }
        }

        private suspend fun reconcile(reader: CronReader, before: CronView, review: CronReview, id: String): CronView {
            val action = review.action
            if (action.removal || action.creating) {
                val directory = reader.directory()
                if (action.removal) {
                    verifyCron(directory.find(id) == null && !directory.skipped)
                    val restore = before.recent?.original?.takeIf { action == CronAction.Undo && before.quick.text.isBlank() }
                    return CronView(directory = directory, scheduler = scheduler(reader), notice = "Job deleted.",
                        quick = restore ?: before.quick, quickOpen = restore != null || before.quickOpen)
                }
                verifyCron(before.directory?.find(id) == null && directory.find(id) != null)
                val created = reader.job(id)
                verifyCron(review.matchesResult(created))
                val original = before.quick.takeIf { before.form?.fromQuick == true }
                return CronView(
                    directory = directory.replacing(created), scheduler = scheduler(reader),
                    notice = if (action == CronAction.Copy) "Copy created." else "Job created.",
                    quick = if (original != null) QuickDraft() else before.quick,
                    recent = if (created.permits(CronAction.Undo)) RecentJob(created, original) else null,
                )
            }
            val latest = reader.job(id)
            val directory = checkNotNull(before.directory).replacing(latest)
            if (action.notes) {
                val notes = reader.scratch(latest)
                val content = if (action == CronAction.ClearNotes) "" else review.notes?.text
                val previous = checkNotNull(review.notes?.original?.revision)
                verifyCron(notes.safe && notes.content == content && notes.revision != null && notes.revision > previous)
                return before.copy(
                    directory = directory, selected = latest, notes = NoteForm(notes),
                    notice = if (action == CronAction.ClearNotes) "Scratchpad cleared." else "Scratchpad saved.",
                )
            }
            verifyCron(review.matchesResult(latest))
            val message = when (action) {
                CronAction.Pause -> "Automatic runs paused."
                CronAction.Resume -> "Automatic runs resumed."
                CronAction.Run -> if (owner.demo) "Sample run added to history." else "Run requested. Check run history for the result."
                else -> "Job saved."
            }
            return CronView(directory, before.scheduler, screen = CronScreen.Detail, selected = latest,
                notice = message, quick = before.quick)
        }
    }
}
