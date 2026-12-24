package com.hqbot.android.clawcron

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeout

/** All UI events run on the main dispatcher. No drafts, gateway results or approvals enter saved state. */
internal open class CronSession(
    protected val link: CronLink,
    protected val monotonic: () -> Long,
    protected val wallTime: () -> Long,
) {
    val owner = link.owner
    private val mutable = MutableStateFlow(CronView())
    val state = mutable.asStateFlow()
    protected var view: CronView
        get() = mutable.value
        set(value) { mutable.value = value }

    @Volatile protected var epoch = 0L
    @Volatile private var resumed = false
    @Volatile private var closed = false

    protected fun attached(ticket: Long) = !closed && resumed && epoch == ticket
    protected fun current(ticket: Long) = attached(ticket) && link.current() && owner.available
    protected fun active(ticket: Long = epoch): Boolean {
        if (!attached(ticket)) return false
        if (link.current() && owner.available) return true
        epoch++
        view = CronView(notice = ACCESS_CHANGED, error = true, stale = true)
        return false
    }

    protected fun reader(ticket: Long) = CronReader(link) { attached(ticket) }
    private fun ready() = active() && !view.busy && view.review == null

    fun resume() {
        if (!closed) resumed = true
    }

    fun pause() {
        if (closed || !resumed) return
        resumed = false
        epoch++
        val interrupted = view.work == CronWork.Sending || view.work == CronWork.Verifying
        view = when {
            interrupted -> uncertain()
            else -> view.copy(work = null, review = null, acknowledged = false,
                notice = if (view.review != null) "Review again before making changes." else view.notice)
        }
    }

    fun close() {
        closed = true
        resumed = false
        epoch++
        view = CronView()
    }

    protected fun uncertain() = view.copy(
        review = null, acknowledged = false, work = null, stale = true,
        uncertain = true, notice = UNCERTAIN, error = true,
    )

    // Once the gateway contradicts the selected agent, discard data derived from the old job.
    // A separate local Quick Add prompt belongs to this profile and can survive the refresh.
    protected fun lostJob(before: CronView, mayHaveSubmitted: Boolean = before.uncertain) = CronView(
        notice = if (mayHaveSubmitted) UNCERTAIN else JOB_GONE, stale = true, error = true,
        uncertain = mayHaveSubmitted, quick = before.quick,
    )

    protected suspend fun scheduler(reader: CronReader): Scheduler? {
        if (!owner.allows(CronRead.Status)) return null
        return try {
            withTimeout(8_000L) { reader.scheduler() }
        } catch (_: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            null
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun load(
        work: CronWork,
        invalidateOnFailure: Boolean = false,
        block: suspend (CronReader, CronView) -> CronView,
    ) {
        currentCoroutineContext().ensureActive()
        if (!ready()) return
        val ticket = ++epoch
        val snapshot = if (view.uncertain) view else view.copy(notice = null, error = false)
        view = snapshot.copy(work = work)
        try {
            val next = withTimeout(60_000L) { block(reader(ticket), snapshot) }
            if (active(ticket)) view = next.copy(work = null)
        } catch (error: Exception) {
            if (active(ticket)) {
                val words = when {
                    error is CronProblem -> error.words
                    work == CronWork.Models -> "Couldn’t load models. Use the agent default or enter a model ID."
                    else -> "Couldn’t load this information. Check the connection and try again."
                }
                view = if (words == JOB_GONE) lostJob(snapshot) else snapshot.copy(
                    notice = if (snapshot.uncertain) UNCERTAIN else words, error = true,
                    stale = snapshot.stale || invalidateOnFailure || words == JOB_CHANGED,
                )
            }
            if (error is CancellationException) currentCoroutineContext().ensureActive()
        }
    }

    suspend fun refresh() {
        if (!ready() || view.dirty && !view.stale || view.uncertain && view.screen != CronScreen.Jobs) return
        val old = view
        when (old.screen) {
            CronScreen.Jobs -> load(CronWork.Loading, invalidateOnFailure = true) { reader, _ ->
                val directory = reader.directory()
                CronView(directory = directory, scheduler = scheduler(reader), quick = old.quick, quickOpen = old.quickOpen,
                    notice = if (old.uncertain) "Check the list and run history for the previous request before making another change." else null)
            }
            CronScreen.Detail -> old.selected?.let { open(it) }
            CronScreen.Runs -> runs(allJobs = old.agentHistory)
            CronScreen.Transcript -> old.run?.let { inspect(it) }
            CronScreen.Editor, CronScreen.Notes -> reloadDraft()
        }
    }

    suspend fun open(job: CronJob) {
        val id = job.id ?: return
        if (view.screen !in listOf(CronScreen.Jobs, CronScreen.Detail) || job.owner != owner.profile ||
            view.directory?.find(id) !== job || view.uncertain) return
        load(CronWork.Opening, invalidateOnFailure = true) { reader, old ->
            val fresh = reader.job(id)
            old.copy(
                directory = old.directory?.replacing(fresh), selected = fresh, screen = CronScreen.Detail,
                stale = false, runs = null, run = null, transcript = null, recent = null, quickOpen = false,
            )
        }
    }

    suspend fun runs(allJobs: Boolean = view.selected == null) {
        if (!owner.allows(CronRead.Runs) || view.directory == null ||
            view.screen !in listOf(CronScreen.Jobs, CronScreen.Detail, CronScreen.Runs)) return
        load(CronWork.History) { reader, old ->
            val all = allJobs || old.selected == null
            val batch = reader.runs(if (all) null else old.selected)
            val directory = batch.inventory ?: checkNotNull(old.directory)
            val selected = old.selected?.id?.let { id ->
                verifyCron(directory.find(id) != null, JOB_GONE)
                batch.job ?: reader.job(id)
            }
            old.copy(screen = CronScreen.Runs, runs = batch.entries, transcript = null, run = null, agentHistory = all,
                directory = if (selected == null) directory else directory.replacing(selected), selected = selected,
                scheduler = if (all) scheduler(reader) else old.scheduler)
        }
    }

    suspend fun inspect(run: CronRun) {
        if (view.screen !in listOf(CronScreen.Runs, CronScreen.Transcript) ||
            view.runs?.none { it === run } != false || !ready()) return
        view = view.copy(screen = CronScreen.Transcript, run = run, transcript = null,
            notice = view.notice.takeIf { view.uncertain }, error = view.uncertain)
        if (run.canInspect && owner.allows(CronRead.History)) {
            load(CronWork.Reading) { reader, old -> old.copy(transcript = reader.transcript(run, null)) }
        }
    }

    suspend fun moreMessages() {
        val run = view.run ?: return
        val prior = view.transcript ?: return
        if (view.screen != CronScreen.Transcript || prior.cursor == null || !owner.allows(CronRead.History)) return
        load(CronWork.Reading) { reader, old -> old.copy(transcript = reader.transcript(run, prior)) }
    }

    suspend fun openNotes() {
        val job = view.selected ?: return
        val id = job.id ?: return
        if (view.screen != CronScreen.Detail || !owner.allows(CronRead.Scratch)) return
        load(CronWork.Notes) { reader, old ->
            val fresh = reader.job(id)
            old.copy(screen = CronScreen.Notes, selected = fresh, directory = old.directory?.replacing(fresh),
                notes = NoteForm(reader.scratch(fresh)))
        }
    }

    fun quick(open: Boolean, draft: QuickDraft = view.quick) {
        if (!ready() || view.screen != CronScreen.Jobs || !owner.allows(CronAction.Create)) return
        if (open && (!view.allows(owner, CronAction.Create) || draft.text.length > MAX_TEXT)) return
        view = view.copy(quickOpen = open, quick = draft)
    }

    fun edit(action: CronAction, target: CronJob?, fromQuick: Boolean = false) {
        if (!ready() || view.selected !== target || !view.allows(owner, action)) return
        if (fromQuick && (action != CronAction.Create || !view.quickOpen || view.quick.prompt.isBlank())) return
        val initial = when (action) {
            CronAction.Create -> when {
                view.screen != CronScreen.Jobs -> return
                fromQuick -> view.quick.initial()
                else -> CronDraft()
            }
            CronAction.Copy, CronAction.Edit -> {
                if (view.screen != CronScreen.Detail) return
                val source = target?.draft ?: return
                if (action == CronAction.Copy) source.copy(name = "${source.name} (copy)", enabled = false) else source
            }
            else -> return
        }
        view = view.copy(screen = CronScreen.Editor, form = CronForm(action, initial, fromQuick = fromQuick),
            notice = null, error = false, recent = null, quickOpen = fromQuick)
    }

    fun update(form: CronForm, next: CronDraft) {
        if (!ready() || view.form !== form || view.screen != CronScreen.Editor || view.uncertain) return
        view = view.copy(form = form.copy(draft = next),
            notice = view.notice.takeIf { view.stale }, error = view.stale)
    }

    fun updateNotes(form: NoteForm, next: String) {
        if (!ready() || view.notes !== form || view.screen != CronScreen.Notes || view.readOnlyNotes ||
            !owner.allows(CronAction.SaveNotes) || view.selected?.permits(CronAction.SaveNotes) != true ||
            view.uncertain) return
        view = view.copy(notes = form.copy(text = next),
            notice = view.notice.takeIf { view.stale }, error = view.stale)
    }

    suspend fun loadModels() {
        if (view.screen != CronScreen.Editor || view.form?.draft?.target != "isolated" ||
            !owner.allows(CronRead.Models) || view.stale) return
        load(CronWork.Models) { reader, old -> old.copy(models = reader.models()) }
    }

    private suspend fun reloadDraft() {
        load(CronWork.Opening, invalidateOnFailure = true) { reader, old ->
            val directory = reader.directory()
            val previous = old.selected
            val fresh = previous?.id?.let {
                verifyCron(directory.find(it) != null, JOB_GONE)
                reader.job(it)
            }
            val note = old.notes
            val form = old.form
            val updated = old.copy(directory = if (fresh != null) directory.replacing(fresh) else directory,
                selected = fresh, stale = false, notice = "Latest version loaded. Review your draft before saving.")
            when {
                note != null && fresh != null -> {
                    val latest = reader.scratch(fresh)
                    verifyCron(latest.safe && latest.revision != null, NOTES_CHANGED)
                    updated.copy(notes = NoteForm(latest, if (note.dirty) note.text else latest.content))
                }
                form?.action == CronAction.Edit && fresh != null -> {
                    val latest = fresh.draft ?: throw CronProblem(JOB_CHANGED)
                    updated.copy(form = CronForm(form.action, latest, form.draft.rebase(form.initial, latest)))
                }
                form?.action == CronAction.Copy && fresh != null -> {
                    verifyCron(previous?.sameConfig(fresh) == true, "The source changed. Discard the copy and open the latest job.")
                    updated
                }
                form?.action == CronAction.Create -> updated
                else -> throw CronProblem(JOB_CHANGED)
            }
        }
    }

    fun review(action: CronAction, source: CronView) {
        if (!ready() || source !== view) return
        try {
            val review = CronReview.from(source, owner, action, monotonic(), wallTime())
            view = source.copy(review = review, acknowledged = false, notice = null, error = false)
        } catch (error: CronProblem) {
            view = source.copy(notice = error.words, error = true)
        }
    }

    fun acknowledge(review: CronReview, accepted: Boolean) {
        if (active() && view.review === review && !view.busy) {
            if (validTime(review)) view = view.copy(acknowledged = accepted) else expire(review)
        }
    }

    protected fun validTime(review: CronReview) = monotonic() - review.started in 0L..REVIEW_MS

    fun expire(review: CronReview) {
        if (view.review === review) view = view.copy(review = null, acknowledged = false, notice = EXPIRED, error = true)
    }

    fun dismiss(review: CronReview) {
        if (view.review === review) view = view.copy(review = null, acknowledged = false)
    }

    /** The caller offers Discard or Keep editing before passing discard = true. */
    fun back(discard: Boolean = false): Boolean {
        val old = view
        if (old.review != null) {
            dismiss(old.review)
            return true
        }
        if (old.busy) {
            epoch++
            view = if (old.work == CronWork.Sending || old.work == CronWork.Verifying) uncertain()
            else old.copy(work = null)
            return true
        }
        if (old.screen == CronScreen.Jobs && old.quickOpen) {
            view = old.copy(quickOpen = false)
            return true
        }
        if (old.screen == CronScreen.Jobs) return false
        if (old.dirty && !discard) return true
        epoch++
        val parent = if (old.selected == null) CronScreen.Jobs else CronScreen.Detail
        val previous = when (old.screen) {
            CronScreen.Transcript -> old.copy(screen = CronScreen.Runs, run = null, transcript = null)
            CronScreen.Runs -> old.copy(screen = parent, runs = null, agentHistory = false)
            CronScreen.Notes, CronScreen.Editor -> old.copy(screen = parent, notes = null, form = null)
            else -> old.copy(screen = CronScreen.Jobs, selected = null)
        }
        view = previous.copy(notice = previous.notice.takeIf { previous.stale }, error = previous.stale)
        return true
    }

    companion object {
        const val REVIEW_MS = 120_000L
    }
}
