package com.hqbot.android.maintenance

internal enum class RunPhase {
    Sending, Looking, Running, Waiting, Interrupted, Matching, Verifying,
    NoRecord, Declined, Failed, Cancelled, FollowUp, Restarted, Updated, Completed, Unchanged, Unverified,
}

internal data class MaintenanceProgress(
    val action: MaintenanceAction,
    val phase: RunPhase,
    val baseline: ActionReport? = null,
    val checked: UpdateCheck? = null,
    val identity: RunIdentity = RunIdentity(),
    val existing: Boolean = false,
    val observedRunning: Boolean = false,
    val summary: LogSummary? = null,
    val receipt: UpdateReceipt? = null,
    val version: String? = null,
    val polls: Int = 0,
    val missed: Int = 0,
    val verifying: Boolean = false,
) {
    val pending: Boolean
        get() = when (phase) {
            RunPhase.Sending, RunPhase.Looking, RunPhase.Running, RunPhase.Waiting,
            RunPhase.Interrupted, RunPhase.Matching, RunPhase.Verifying -> true
            else -> false
        }
    val automatic: Boolean get() = pending && phase != RunPhase.Sending && polls < 45 && missed < 4

    fun accepted(start: StartResult?): MaintenanceProgress = copy(
        phase = if (start == null) RunPhase.Interrupted else RunPhase.Looking,
        identity = start?.identity ?: RunIdentity(),
        existing = start?.alreadyRunning == true,
    )

    fun unanswered(): MaintenanceProgress = copy(phase = RunPhase.Interrupted, missed = missed + 1)

    // The by-name status may still belong to the previous action, even after a 200 POST.
    // Do not attribute a historical exit code to an unacknowledged request.
    private fun matches(report: ActionReport): Boolean {
        if (!existing && baseline?.finished == true && baseline.identity.matches(report.identity)) return false
        if (identity.known) return identity.matches(report.identity)
        if (baseline == null || existing || observedRunning) return true
        if (baseline.identity.known && baseline.identity.matches(report.identity)) return false
        return report.running || !baseline.finished ||
            (baseline.identity.id != null && report.identity.id != null) ||
            (baseline.identity.pid != null && report.identity.pid != null)
    }

    fun observe(report: ActionReport): MaintenanceProgress {
        if (!matches(report) || !report.running && !report.finished && (baseline != null || observedRunning)) {
            return copy(phase = RunPhase.Matching, missed = missed + 1)
        }
        val next = when {
            report.waiting -> RunPhase.Waiting
            report.running -> RunPhase.Running
            !report.finished -> RunPhase.NoRecord
            report.cancelled -> RunPhase.Cancelled
            report.receipt?.outcome == ReceiptOutcome.Refused -> RunPhase.Declined
            report.code != null && report.code != 0 -> RunPhase.Failed
            report.receipt?.outcome == ReceiptOutcome.Failed ||
                report.receipt?.outcome == ReceiptOutcome.Interrupted -> RunPhase.Failed
            report.receipt?.outcome == ReceiptOutcome.Partial || report.receipt?.attention == true -> RunPhase.FollowUp
            else -> RunPhase.Verifying
        }
        return copy(
            phase = next,
            identity = if (report.identity.known) report.identity else identity,
            observedRunning = observedRunning || report.running,
            summary = report.summary?.takeIf { it.sampled > 0 } ?: summary,
            receipt = report.receipt ?: receipt,
            missed = 0,
            verifying = next == RunPhase.Verifying,
        )
    }

    fun verify(health: GatewayHealth?): MaintenanceProgress {
        if (health == null || !health.running) return unanswered()
        val after = health.version
        val next = when {
            action == MaintenanceAction.Restart -> RunPhase.Restarted
            after == null -> RunPhase.Unverified
            checked == null || existing -> RunPhase.Completed
            after == checked.current && missed < 3 -> RunPhase.Verifying
            after == checked.current -> RunPhase.Unchanged
            checked.source != null && after != checked.source -> RunPhase.Unverified
            receipt?.version != null && after != receipt.version -> RunPhase.Unverified
            else -> RunPhase.Updated
        }
        return copy(
            phase = next,
            version = after,
            missed = if (next == RunPhase.Verifying) missed + 1 else 0,
            verifying = next == RunPhase.Verifying,
        )
    }
}
