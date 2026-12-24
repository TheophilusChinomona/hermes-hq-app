package com.hqbot.android.tileschedule

import com.hqbot.android.HqApi
import com.hqbot.android.library.BoardEdit
import com.hqbot.android.library.PINS_KEY
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TilePin
import com.hqbot.android.library.changed
import com.hqbot.android.library.encoded
import com.hqbot.android.library.fingerprint
import com.hqbot.android.library.items
import com.hqbot.android.library.jobOwnerMatches
import com.hqbot.android.library.json
import com.hqbot.android.library.text
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

internal class ScheduleReview(
    val view: ScheduleView, val action: ScheduleAction, val rows: List<ScheduleRow>,
    val frequency: Frequency?, val failure: FailedRun?, val fileStamp: String?,
    private val engine: TileScheduler, private val generation: Long, private val time: Long
) {
    private val used = AtomicBoolean(false)
    fun take(scheduler: TileScheduler, token: Long, now: Long) {
        verify(engine === scheduler && generation == token && now - time in 0L..300_000L &&
            used.compareAndSet(false, true), "This review expired. Refresh and review the change again.")
    }
}

internal enum class Effect { Confirmed, Accepted, RunFailed, Skipped, Unknown }

internal data class ScheduleResult(
    val row: ScheduleRow, val effect: Effect, val message: String, val board: TileBoard? = null
)

internal data class ScheduleReport(val action: ScheduleAction, val results: List<ScheduleResult>) {
    val board get() = results.singleOrNull()?.board
    val affected get() = results.filter { it.effect != Effect.Skipped && it.effect != Effect.Unknown }
    val partial get() = results.any { it.effect != Effect.Confirmed && it.effect != Effect.Accepted }

    /** Restrict a retry to an unchanged, never-sent subset. No create, run or unconfirmed POST enters it. */
    fun retryRows(current: ScheduleView): List<ScheduleRow> {
        if (action !in setOf(ScheduleAction.Pause, ScheduleAction.Resume)) return emptyList()
        val skipped = results.filter { it.effect == Effect.Skipped }.associateBy { it.row.key }
        return current.targets(action).filter { row ->
            val before = skipped[row.key]?.row
            before != null && before.pin == row.pin && before.job?.signature == row.job?.signature
        }
    }

    fun reconciled(view: ScheduleView): ScheduleReport = copy(results = results.map { result ->
        if (result.effect != Effect.Accepted && result.effect != Effect.Unknown) return@map result
        val row = view.rows.singleOrNull { it.key == result.row.key && it.pin.source == result.row.pin.source }
            ?: return@map result
        val job = row.job ?: return@map result
        if (row.waiting || row.issue != null) return@map result
        val update = when {
            action.startsRun && job.settledAfter(result.row.job?.lastRun ?: 0L) ->
                if (job.failure != null) "The latest update failed. View the failed run." else "The latest run finished."
            action == ScheduleAction.Pause && job.paused -> "Updates are paused."
            action == ScheduleAction.Resume && !job.paused -> "Updates are scheduled."
            action == ScheduleAction.Change && result.row.job?.frequency != job.frequency -> "Frequency changed."
            else -> return@map result
        }
        result.copy(effect = if (action.startsRun && job.failure != null) Effect.RunFailed else Effect.Confirmed, message = update)
    })
}

private data class BoardState(val board: TileBoard, val blocked: Map<String, String>, val readOnly: Boolean)
private data class Verified(val board: TileBoard, val catalog: ScheduleCatalog, val row: ScheduleRow)
private class LinkConflict : Exception()

private suspend fun <T> safeRead(block: suspend () -> T): T = try {
    block()
} catch (cancel: CancellationException) {
    throw cancel
} catch (known: ScheduleProblem) {
    throw known
} catch (_: Exception) {
    throw ScheduleProblem(UNAVAILABLE)
}

/** Every HTTP request supplies the tile's owner, even for default. Only the shared board uses RPC. */
internal class TileScheduler(
    private val api: HqApi, private val writes: ScheduleWrites,
    private val checkHost: () -> Unit = {}, private val now: () -> Long = System::currentTimeMillis
) {
    private val account = api.accountId
    private val primary = api.profile
    private val demo = api.demo
    private val roster = (listOf(primary) + api.profiles).filter(::supportedOwner).distinct()
    private val generation = AtomicLong()
    private val busy = AtomicBoolean(false)
    @Volatile private var active = true

    fun foreground(value: Boolean) {
        active = value
        if (!value) generation.incrementAndGet()
    }

    private suspend fun guard(owner: String? = null, write: Boolean = false, token: Long? = null) {
        currentCoroutineContext().ensureActive()
        checkHost()
        verify(active && (token == null || generation.get() == token) &&
            account.isNotBlank() && account == api.accountId && primary == api.profile && demo == api.demo &&
            (!demo || api is TileScheduleDemo) && supportedOwner(primary) &&
            (owner == null || owner in roster && (owner == primary || owner in api.profiles)),
            "This account or Bot changed. Reopen Tiles.")
        if (write) verify(!api.readOnly, LOCKED)
    }

    private suspend fun read(path: String, owner: String): JSONObject {
        guard(owner)
        val reply = api.request(path, profile = owner)
        guard(owner)
        verify(reply.successful() && reply.jobOwnerMatches(owner), UNAVAILABLE)
        return reply
    }

    private suspend fun board(expected: TileBoard? = null): BoardState {
        guard()
        val answer = api.rpc("profiles.list", json("include_sessions" to false))
        guard()
        val profiles = answer.items("profiles")
        verify(answer.successful() && answer.ready() && profiles.size == answer.optJSONArray("profiles")?.length() &&
            profiles.map { it.text("name") }.distinct().size == profiles.size, UNAVAILABLE)
        val live = TileBoard.parse(answer, roster)
        val owner = profiles.single { it.text("name") == live.owner }
        verify(live.owner in roster && owner.ready() && supportedOwner(live.owner), UNAVAILABLE)
        if (expected != null) {
            verify(expected.owner == live.owner && expected.revision == live.revision &&
                expected.pins == live.pins && expected.pages == live.pages &&
                wireStamp(expected.envelope) == wireStamp(live.envelope))
        }
        val blocked = mutableMapOf<String, String>()
        for (profile in profiles) {
            val id = profile.text("name")
            if (!profile.ready() || !profile.permits("enabled") || profile.opt("is_group") == true ||
                profile.optJSONArray("members")?.length()?.let { it > 0 } == true ||
                id !in live.owners || id !in roster || id != primary && id !in api.profiles)
                blocked[id] = "This Bot isn’t available for scheduling."
            else if (!profile.writable()) blocked[id] = LOCKED
        }
        return BoardState(live, blocked, api.readOnly || live.readOnly || expected?.readOnly == true ||
            !answer.writable() || !owner.writable())
    }

    private fun groups(board: TileBoard, pin: TilePin?, page: String): List<List<TilePin>> {
        verify(board.pages.singleOrNull { it.id == page } != null)
        if (pin != null) {
            verify(pin.page == page && board.pins.singleOrNull { it.id == pin.id } == pin)
            return listOf(listOf(pin))
        }
        return board.pins.filter { it.page == page && it.jobId.isNotEmpty() }
            .groupBy { JobKey(it.profile, it.jobId) }.values.toList()
    }

    private suspend fun catalog(owner: String) = ScheduleCatalog(owner, read(JOBS, owner))

    /** Explicit recovery after a stale board. A changed link can be inspected, a replacement file cannot. */
    suspend fun refreshBoard(expected: TileBoard, pin: TilePin?, page: String): TileBoard = safeRead {
        val current = board().board
        val moved = "This tile or page moved. Return to Tiles and open it again."
        verify(current.owner == expected.owner && expected.pages.any { it.id == page } &&
            current.pages.any { it.id == page }, moved)
        if (pin != null) {
            val fresh = current.pins.singleOrNull { it.id == pin.id }
            verify(fresh != null && fresh.source == pin.source && fresh.page == page && current.supports(fresh), moved)
        }
        current
    }

    private fun validate(state: BoardState, pins: List<TilePin>) {
        val pin = pins.first()
        verify(pins.all { state.board.supports(it) }, "This tile or its Bot isn’t available for scheduling.")
        state.blocked[pin.profile]?.let { if (it != LOCKED) throw ScheduleProblem(it) }
        if (pin.jobId.isEmpty()) {
            val revision = state.board.revision
            verify(revision != null && revision in 0L..9_007_199_254_740_991L,
                "This gateway can’t safely link a new schedule. Update Hermes first.")
        }
    }

    private fun resolve(state: BoardState, pins: List<TilePin>, catalog: ScheduleCatalog): ScheduleRow {
        val result = catalog.resolve(pins)
        val pin = result.pin
        val row = if (state.readOnly || state.blocked[pin.profile] == LOCKED) result.copy(issue = LOCKED) else result
        val link = writes.reconcile(pin.writeKey(account, true), row)
        return if (row.linked && !link.waiting) writes.reconcile(pin.writeKey(account, false), link) else link
    }

    suspend fun load(expected: TileBoard, pin: TilePin?, page: String): ScheduleView = safeRead {
        val state = board(expected)
        val cache = mutableMapOf<String, ScheduleCatalog?>()
        val rows = groups(state.board, pin, page).map { pins ->
            val first = pins.first()
            try {
                validate(state, pins)
                if (first.profile !in cache) {
                    cache[first.profile] = try { safeRead { catalog(first.profile) } }
                    catch (_: ScheduleProblem) { null }
                }
                val jobs = cache[first.profile] ?: throw ScheduleProblem(UNAVAILABLE)
                resolve(state, pins, jobs)
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                ScheduleRow(first, issue = (error as? ScheduleProblem)?.note ?: UNAVAILABLE)
            }
        }
        guard()
        ScheduleView(state.board, page, pin, rows, state.readOnly || api.readOnly)
    }

    private suspend fun verifyRow(view: ScheduleView, expected: ScheduleRow, action: ScheduleAction? = null): Verified {
        val fresh = board(view.board)
        if (action != null) verify(!fresh.readOnly, LOCKED)
        val pins = groups(fresh.board, view.pin, view.page).singleOrNull { expected.pin in it } ?: throw ScheduleProblem(STALE)
        validate(fresh, pins)
        val jobs = catalog(expected.pin.profile)
        val row = resolve(fresh, pins, jobs)
        verify(row.pin == expected.pin && row.job?.signature == expected.job?.signature)
        if (action != null) verify(row.supports(action), row.issue ?: STALE)
        return Verified(fresh.board, jobs, row)
    }

    private suspend fun fetchRun(job: ScheduledJob): FailedRun {
        val reply = read("$JOBS/${encoded(job.key.id)}/runs?limit=20", job.key.owner)
        return failedRun(job, reply)
    }

    suspend fun inspectFailure(view: ScheduleView, row: ScheduleRow): FailedRun = safeRead {
        verify(row.linked && row in view.rows)
        val fresh = verifyRow(view, row).row
        fetchRun(fresh.job ?: throw ScheduleProblem(STALE))
    }

    // Metadata only, on a deliberate review. Never change preview consent or load the tile's contents.
    private suspend fun fileStamp(pin: TilePin): String {
        val file = pin.file ?: throw ScheduleProblem(CHECK_FILE)
        val data = read("/api/fs/stat" + file.query(), pin.profile)
        val path = data.text("path")
        val home = if (pin.value.startsWith("~/") && path.endsWith(pin.value.drop(1)))
            path.removeSuffix(pin.value.drop(1)) else ""
        val size = (data.opt("size") as? Number)?.toDouble() ?: 0.0
        val stamp = data.text("stamp")
        verify(supportedPath(path) && (path == pin.value || Regex("/(?:Users|home)/[^/]+").matches(home)) &&
            size in 1.0..512_000.0 && size.toLong().toDouble() == size && stamp.length in 1..1024 &&
            listOf("isDirectory", "is_directory", "isSymlink", "is_symlink", "isLink", "is_link", "binary", "truncated")
                .all { data.isNull(it) || data.opt(it) == false } && data.permits("isFile") && data.permits("is_file") &&
            listOf("session_id", "stored_session_id").all { data.isNull(it) || data.opt(it) == pin.session } &&
            data.writable() && data.ready(), CHECK_FILE)
        return fingerprint(path, size.toString(), stamp)
    }

    suspend fun review(
        view: ScheduleView, action: ScheduleAction, rows: List<ScheduleRow> = view.targets(action),
        frequency: Frequency? = null, failure: FailedRun? = null
    ): ScheduleReview = safeRead {
        val token = generation.get()
        guard(write = true, token = token)
        verify(!view.readOnly && rows.isNotEmpty() && rows.all { it in view.rows && it.supports(action) } &&
            rows.distinctBy { it.key }.size == rows.size)
        verify(rows.size == 1 || view.isPage && action in setOf(ScheduleAction.Run, ScheduleAction.Pause, ScheduleAction.Resume))
        verify(!view.isPage || !action.editsBoard && action != ScheduleAction.Change)
        verify((action == ScheduleAction.Create || action == ScheduleAction.Change) == (frequency != null))
        if (action == ScheduleAction.Change) verify(rows.single().job?.frequency != frequency)
        if (action == ScheduleAction.Retry) {
            val job = requireNotNull(rows.single().job)
            verify(failure != null && failure.canRetry && failure.kind == job.failure && failure.job == job.key &&
                failure.jobStamp == job.signature)
        }
        val stamp = if (rows.size == 1 && action.needsFile)
            fileStamp(rows.single().pin) else null
        if (action == ScheduleAction.Create) {
            // Catch dashboard-size failures before creating an active schedule.
            val pin = rows.single().pin
            val probe = view.board.envelope.toString().toByteArray().size
            verify(probe + 200 <= 60_000 && pin.jobId.isEmpty(), "Make room on the dashboard before scheduling this tile.")
        }
        guard(write = true, token = token)
        ScheduleReview(view, action, rows.toList(), frequency, failure, stamp, this, token, now())
    }

    private suspend fun send(
        owner: String, token: Long, path: String, id: String?, method: String = "POST", body: JSONObject? = null
    ): String {
        guard(owner, write = true, token = token)
        val result = api.request(path, method, body, owner)
        guard(owner, write = true, token = token)
        val job = result.optJSONObject("job") ?: result
        val saved = job.text("id")
        verify(supportedJob(saved) && (id == null || saved == id) && listOf(result, job).all {
            it.successful() && it.jobOwnerMatches(owner) && (it.isNull("id") || it.text("id") == saved) &&
                (it.isNull("job_id") || it.text("job_id") == saved)
        }, PENDING)
        return saved
    }

    private suspend fun link(board: TileBoard, pin: TilePin, job: ScheduledJob, token: Long): TileBoard {
        val revision = board.revision ?: throw ScheduleProblem(STALE)
        verify(pin.jobId.isEmpty() && pin.profile == job.key.owner && board.supports(pin))
        val next = board.changed(BoardEdit.Job(pin.id, job.link))
        val payload = json("name" to board.owner, "ui_meta" to json(PINS_KEY to next),
            "ui_meta_expected_revisions" to json(PINS_KEY to revision))
        guard(pin.profile, write = true, token = token)
        val answer = api.rpc("profiles.configure", payload)
        guard(pin.profile, write = true, token = token)
        val applied = answer.optJSONObject("applied")
        val conflict = applied?.optJSONObject("ui_meta_conflicts")?.optJSONObject(PINS_KEY)
        if (applied != null && conflict != null && answer.opt("ok") == false && answer.isNull("error") &&
            answer.opt("confirm_required") != true && applied.opt("ui_meta") == false &&
            applied.optJSONObject("ui_meta_revisions")?.has(PINS_KEY) != true &&
            conflict.optLong("expected", -1L) == revision &&
            conflict.optLong("actual", -1L).let { it >= 0 && it != revision }) throw LinkConflict()
        verify(answer.successful() && answer.opt("ok") == true && applied != null && applied.opt("ui_meta") == true &&
            applied.optJSONObject("ui_meta_conflicts")?.has(PINS_KEY) != true, NOT_LINKED)
        val saved = this.board().board
        verify(saved.owner == board.owner && (saved.revision ?: -1) > revision &&
            saved.pins.singleOrNull { it.id == pin.id } == pin.copy(jobId = job.key.id) &&
            wireStamp(saved.envelope) == wireStamp(next), NOT_LINKED)
        return saved
    }

    suspend fun apply(review: ScheduleReview): ScheduleReport = safeRead {
        val token = generation.get()
        review.take(this, token, now())
        verify(busy.compareAndSet(false, true), "A schedule change is already in progress.")
        try {
            guard(write = true, token = token)
            val results = review.rows.map { row -> applyOne(review, row, token) }
            ScheduleReport(review.action, results)
        } finally {
            busy.set(false)
        }
    }

    private suspend fun applyOne(plan: ScheduleReview, expected: ScheduleRow, token: Long): ScheduleResult {
        val action = plan.action
        val pin = expected.pin
        val key = pin.writeKey(account, action.editsBoard)
        var sent = false
        try {
            guard(pin.profile, write = true, token = token)
            if (plan.fileStamp != null) verify(fileStamp(pin) == plan.fileStamp, CHECK_FILE)
            else if (action.needsFile) fileStamp(pin)
            val verified = verifyRow(plan.view, expected, action)
            val job = verified.row.job
            if (action == ScheduleAction.Retry) verify(fetchRun(requireNotNull(job)) == plan.failure)
            guard(pin.profile, write = true, token = token)
            val receipt = writes.reserve(key, action, job, plan.frequency)
            sent = true
            if (action.editsBoard) {
                val (board, selected, linking) = if (action == ScheduleAction.Create) {
                    val frequency = requireNotNull(plan.frequency)
                    val id = send(pin.profile, token, JOBS, null, body = pin.createBody(frequency))
                    verify(id !in verified.catalog.ids, NOT_LINKED)
                    val state = board(verified.board)
                    validate(state, listOf(pin))
                    val current = catalog(pin.profile)
                    val candidate = resolve(state, listOf(pin), current)
                    verify(candidate.supports(ScheduleAction.Link) && candidate.job?.key == JobKey(pin.profile, id) &&
                        current.confirmsNew(pin, frequency, id), NOT_LINKED)
                    val created = requireNotNull(candidate.job)
                    val linkReceipt = writes.reserve(key, ScheduleAction.Link, created, frequency)
                    Triple(state.board, created, linkReceipt)
                } else Triple(verified.board, requireNotNull(job), receipt)
                val saved = try {
                    link(board, pin, selected, token)
                } catch (_: LinkConflict) {
                    // Only a definite rejected compare-and-set releases the link receipt.
                    writes.clear(key, linking)
                    return ScheduleResult(expected, Effect.Skipped,
                        "The job exists, but Tiles changed before linking. Refresh Tiles and review the existing schedule.")
                }
                writes.clear(key, linking)
                return ScheduleResult(expected, Effect.Confirmed,
                    if (action == ScheduleAction.Create) "Schedule created and linked." else "Schedule linked.", saved)
            }

            val current = requireNotNull(job)
            val path = "$JOBS/${encoded(current.key.id)}"
            when (action) {
                ScheduleAction.Change -> send(pin.profile, token, path, current.key.id, "PUT",
                    json("updates" to json("schedule" to requireNotNull(plan.frequency).cron)))
                ScheduleAction.Pause -> send(pin.profile, token, "$path/pause", current.key.id)
                ScheduleAction.Resume -> send(pin.profile, token, "$path/resume", current.key.id)
                ScheduleAction.Run, ScheduleAction.Retry -> send(pin.profile, token, "$path/trigger", current.key.id)
                else -> throw ScheduleProblem(STALE)
            }
            // A trigger response acknowledges dispatch, not a successful refresh.
            val updated = catalog(pin.profile).resolve(listOf(pin)).job ?: throw ScheduleProblem(PENDING)
            val message = when (action) {
                ScheduleAction.Pause -> { verify(updated.paused, PENDING); "Updates paused." }
                ScheduleAction.Resume -> { verify(!updated.paused, PENDING); "Updates resumed." }
                ScheduleAction.Change -> { verify(updated.frequency == plan.frequency, PENDING); "Frequency changed." }
                else -> {
                    if (!updated.settledAfter(current.lastRun)) {
                        return ScheduleResult(expected, Effect.Accepted, "Update requested. Refresh to check the result.")
                    }
                    if (updated.failure == null) "The latest run finished." else "The update failed. View the failed run."
                }
            }
            writes.clear(key, receipt)
            val effect = if (action.startsRun && updated.failure != null) Effect.RunFailed else Effect.Confirmed
            return ScheduleResult(expected, effect, message)
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            if (sent) return ScheduleResult(expected, Effect.Unknown, if (action.editsBoard) NOT_LINKED else PENDING)
            return ScheduleResult(expected, Effect.Skipped, (error as? ScheduleProblem)?.note ?: UNAVAILABLE)
        }
    }
}
