package com.hqbot.android.maintenance

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal data class MaintenanceTarget(
    val accountId: String,
    val profile: String,
    val profiles: List<String>,
    val demo: Boolean,
) {
    val valid: Boolean
        get() = (accountId.isNotBlank() || demo) && validProfile(profile) && profile in profiles

    fun owner(route: MaintenanceRoute): String = if (route.gatewayWide) "default" else profile
}

internal enum class MaintenanceNotice {
    Changed, Busy, Locked, NotIdle, UnknownWork, Unavailable, Outdated, Unsupported, Expired,
    OtherAction, NoStatus, NoLogs,
}

internal enum class Reading { Check, Review, Confirm, Progress, Diagnostics }

// Approval belongs to this page instance. Comparing by reference also rejects a second
// callback from a dismissed dialog after a different review has opened.
internal class MaintenanceReview(
    val action: MaintenanceAction,
    val check: UpdateCheck?,
    val health: GatewayHealth,
    val issuedAt: Long,
)

internal data class MaintenanceState(
    val reading: Reading? = null,
    val notice: MaintenanceNotice? = null,
    val check: UpdateCheck? = null,
    val review: MaintenanceReview? = null,
    val progress: MaintenanceProgress? = null,
    val logs: LogSummary? = null,
    val lastReceipt: UpdateReceipt? = null,
    val inspected: Boolean = false,
) {
    val free: Boolean get() = reading == null && review == null && progress?.pending != true
}

/** Owned by one detail composition. All callbacks enter on the main dispatcher. */
internal class MaintenanceSession(
    val target: MaintenanceTarget,
    private val gateway: MaintenanceGateway,
    private val current: () -> Boolean,
    private val busy: () -> Boolean,
    private val readOnly: () -> Boolean,
    private val now: () -> Long = { System.nanoTime() / 1_000_000L },
) {
    private val mutable = MutableStateFlow(MaintenanceState())
    val state = mutable.asStateFlow()
    private var view: MaintenanceState
        get() = mutable.value
        set(value) { mutable.value = value }

    private val lock = Mutex()
    private var attached = true
    private var foreground = true
    private var generation = 0
    private var requestGeneration = 0
    private var approval: MaintenanceReview? = null

    private class Blocked(val reason: MaintenanceNotice) : Exception()

    fun isCurrent(): Boolean = attached && target.valid && current()

    fun foreground(active: Boolean) {
        foreground = active
        if (!active) invalidateReview()
    }

    fun invalidateReview() {
        generation++
        view = view.copy(review = null, check = null)
    }

    fun close() {
        attached = false
        generation++
        view = MaintenanceState()
    }

    fun dismiss(review: MaintenanceReview) {
        if (view.review === review) view = view.copy(review = null)
    }

    private fun guard(write: Boolean) {
        if (!isCurrent()) throw Blocked(MaintenanceNotice.Changed)
        if (!write) return
        if (!foreground || requestGeneration != generation) throw Blocked(MaintenanceNotice.Expired)
        if (readOnly()) throw Blocked(MaintenanceNotice.Locked)
        if (busy()) throw Blocked(MaintenanceNotice.Busy)
        approval?.let {
            if (now() - it.issuedAt !in 0L..120_000L) throw Blocked(MaintenanceNotice.Expired)
        }
    }

    private suspend fun task(
        reading: Reading?,
        review: MaintenanceReview? = null,
        monitor: Boolean = false,
        work: suspend () -> Unit,
    ) {
        if (!lock.tryLock()) return
        try {
            if (!foreground || view.review !== review || !monitor && view.progress?.pending == true) return
            requestGeneration = generation
            approval = review
            view = view.copy(reading = reading, notice = null, review = null)
            guard(write = reading == Reading.Confirm || reading == Reading.Review)
            work()
        } catch (blocked: Blocked) {
            view = if (blocked.reason == MaintenanceNotice.Changed) MaintenanceState(notice = blocked.reason)
                else view.copy(
                    notice = blocked.reason, review = null, check = null,
                    progress = view.progress?.takeUnless { it.phase == RunPhase.Sending },
                )
        } finally {
            approval = null
            // If this coroutine was cancelled in transport while the page survived,
            // the next operation must be a read, never a second submission.
            val progress = view.progress
            view = if (isCurrent()) view.copy(
                reading = null,
                progress = if (progress?.phase == RunPhase.Sending) progress.accepted(null) else progress,
            ) else MaintenanceState()
            lock.unlock()
        }
    }

    private suspend fun call(route: MaintenanceRoute, id: String? = null): JSONObject? {
        val posting = route.method == "POST"
        val preparing = view.reading == Reading.Confirm || view.reading == Reading.Review
        currentCoroutineContext().ensureActive()
        guard(write = preparing || posting)
        if (posting && approval?.action?.start != route) throw Blocked(MaintenanceNotice.Expired)
        val answer = try {
            withTimeoutOrNull(route.timeoutMs) {
                gateway.request(route, target.owner(route), id)
            }
        } catch (_: Exception) {
            // A transport failure after submission is ambiguous. Never replay it or
            // expose exception messages, HTTP payloads or server-supplied instructions.
            currentCoroutineContext().ensureActive()
            null
        }
        currentCoroutineContext().ensureActive()
        guard(write = preparing && !posting)
        return answer
    }

    private suspend fun checkedVersion(): UpdateCheck =
        call(MaintenanceRoute.Check)?.let { UpdateCheck.parse(it) } ?: throw Blocked(MaintenanceNotice.Unavailable)

    suspend fun check() = task(Reading.Check) {
        view = view.copy(check = null)
        val result = checkedVersion()
        if (foreground && generation == requestGeneration) view = view.copy(check = result)
    }

    private suspend fun health(action: MaintenanceAction): GatewayHealth {
        val health = call(action.health)?.let { GatewayHealth.parse(it) }
        if (health?.running != true) throw Blocked(MaintenanceNotice.Unavailable)
        if (action == MaintenanceAction.Update && !health.allowsUpdate) throw Blocked(MaintenanceNotice.Unsupported)
        return health
    }

    private suspend fun requireIdle() {
        when (call(MaintenanceRoute.ActiveWork)?.let(::idleReport)) {
            null -> throw Blocked(MaintenanceNotice.UnknownWork)
            false -> throw Blocked(MaintenanceNotice.NotIdle)
            true -> Unit
        }
    }

    suspend fun review(action: MaintenanceAction) = task(Reading.Review) {
        val check = if (action == MaintenanceAction.Update) {
            view.check?.takeIf { it.reviewable } ?: throw Blocked(MaintenanceNotice.Unsupported)
        } else null
        val health = health(action)
        if (check != null && health.version != check.current) throw Blocked(MaintenanceNotice.Outdated)
        requireIdle()
        view = view.copy(review = MaintenanceReview(action, check, health, now()))
    }

    private suspend fun report(action: MaintenanceAction, id: String? = null): ActionReport? =
        call(action.status, id.takeIf { action == MaintenanceAction.Update })?.let { ActionReport.parse(action, it) }

    suspend fun confirm(review: MaintenanceReview) = task(Reading.Confirm, review) {
        val action = review.action
        view = view.copy(check = null)
        if (review.check != null && checkedVersion() != review.check) throw Blocked(MaintenanceNotice.Outdated)
        if (health(action) != review.health) throw Blocked(MaintenanceNotice.Outdated)

        // Inspect both action slots before starting either one. Missing action status
        // is not proof of idleness. This snapshot also distinguishes an old result.
        var baseline: ActionReport? = null
        for (candidate in MaintenanceAction.entries) {
            val status = report(candidate) ?: throw Blocked(MaintenanceNotice.NoStatus)
            if (status.running) {
                view = view.copy(progress = MaintenanceProgress(candidate, RunPhase.Looking, existing = true).observe(status))
                throw Blocked(MaintenanceNotice.OtherAction)
            }
            if (candidate == action) baseline = status
        }
        requireIdle()
        val pending = MaintenanceProgress(action, RunPhase.Sending, baseline, review.check)
        view = view.copy(progress = pending, logs = null, lastReceipt = null, inspected = false)
        val response = call(action.start)
        val progress = if (response != null && StartResult.refused(response)) {
            pending.copy(phase = RunPhase.Declined)
        } else {
            pending.accepted(response?.let { StartResult.parse(action, it) })
        }
        view = view.copy(progress = progress)
    }

    // Explicit reads can also pick up an action after navigating away or reconnecting.
    suspend fun latest(action: MaintenanceAction) = task(Reading.Progress) {
        val answer = report(action) ?: throw Blocked(MaintenanceNotice.NoStatus)
        val progress = MaintenanceProgress(action, RunPhase.Looking, existing = true).observe(answer)
        view = view.copy(progress = progress, check = null)
        if (progress.verifying) verify(progress)
    }

    private suspend fun verify(progress: MaintenanceProgress) {
        val health = call(progress.action.health)?.let { GatewayHealth.parse(it) }
        view = view.copy(progress = progress.verify(health))
    }

    suspend fun poll(manual: Boolean = false) = task(if (manual) Reading.Progress else null, monitor = true) {
        val prior = view.progress ?: return@task
        if (!prior.pending || !manual && !prior.automatic || prior.phase == RunPhase.Sending) return@task
        val progress = if (manual) prior.copy(polls = 0, missed = 0) else prior.copy(polls = prior.polls + 1)
        if (progress.verifying) {
            verify(progress)
        } else {
            val result = report(progress.action, progress.identity.id)
            val next = if (result == null) progress.unanswered() else progress.observe(result)
            view = view.copy(progress = next)
            if (next.verifying) verify(next)
        }
    }

    suspend fun diagnostics() = task(Reading.Diagnostics) {
        val logs = call(MaintenanceRoute.Logs)?.let { LogSummary.parse(it) }
        val receipt = call(MaintenanceRoute.Receipt)?.let { UpdateReceipt.latest(it) }
        view = view.copy(
            logs = logs, lastReceipt = receipt, inspected = true,
            notice = if (logs == null) MaintenanceNotice.NoLogs else null,
        )
    }
}
