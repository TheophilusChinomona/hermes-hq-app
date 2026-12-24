package com.hqbot.android.maintenance

internal fun Reading.words(): String = when (this) {
    Reading.Check -> "Checking for Hermes updates…"
    Reading.Review -> "Checking the gateway and active work…"
    Reading.Confirm -> "Verifying the reviewed action…"
    Reading.Progress -> "Checking progress…"
    Reading.Diagnostics -> "Summarizing recent logs…"
}

internal fun MaintenanceNotice.words(): String = when (this) {
    MaintenanceNotice.Changed -> "The gateway or Bot changed. Reopen maintenance."
    MaintenanceNotice.Busy -> "Work is pending. Wait for it to finish before starting maintenance."
    MaintenanceNotice.Locked -> "This gateway is read-only."
    MaintenanceNotice.NotIdle -> "Hermes has active work. Nothing was started. Wait for it to finish."
    MaintenanceNotice.UnknownWork -> "HQ couldn’t verify that Hermes is idle. Maintenance is blocked until the gateway can confirm it."
    MaintenanceNotice.Unavailable -> "HQ couldn’t check this gateway. Check the connection and your access."
    MaintenanceNotice.Outdated -> "The gateway or update changed. Check again and review the new details."
    MaintenanceNotice.Unsupported -> "This gateway hasn’t offered an update that HQ can apply."
    MaintenanceNotice.Expired -> "This review expired. Check the gateway and review the action again."
    MaintenanceNotice.OtherAction -> "Maintenance is already running. HQ is following it without starting another request."
    MaintenanceNotice.NoStatus -> "Action status is unavailable on this connection. HQ can’t verify progress."
    MaintenanceNotice.NoLogs -> "The gateway didn’t provide a log summary. Check your access or reconnect."
}

internal fun UpdateCheck.words(): String = when {
    available == null -> "Hermes couldn’t check for updates."
    !available -> "Hermes is up to date."
    held -> "This release is on hold."
    rollback -> "The gateway proposed a rollback. HQ can’t apply it here."
    !canApply -> "An update is available, but this installation can’t be updated here."
    !reviewable -> "An update is available. HQ couldn’t verify the current and target versions."
    else -> "Update available for every Bot."
}

internal fun UpdateCheck.versionLine(): String? = buildList {
    current?.let { add("Hermes $it") }
    if (available == true) {
        if (source != null && source != current) add("Target $source")
        else if (behind != null && behind > 0) add(if (behind == 1) "1 new commit" else "$behind new commits")
        else if (reviewable) add("New commits")
    }
    when (channel) {
        "stable" -> add("Stable")
        "canary" -> add("Canary")
        "main" -> add("Main")
        else -> Unit
    }
}.joinToString(" · ").ifEmpty { null }

internal fun LogSummary.words(): String {
    if (sampled == 0) return "No recent log entries."
    val entries = if (sampled == 1) "1 entry" else "$sampled entries"
    val errorCount = if (errors == 1) "1 error" else "$errors errors"
    val warningCount = if (warnings == 1) "1 warning" else "$warnings warnings"
    return "$entries · $errorCount · $warningCount"
}

internal fun UpdateReceipt.words(): String {
    val result = when (outcome) {
        ReceiptOutcome.Running -> "in progress"
        ReceiptOutcome.Success -> "completed"
        ReceiptOutcome.Partial -> "partially completed"
        ReceiptOutcome.Failed -> "failed"
        ReceiptOutcome.Refused -> "declined"
        ReceiptOutcome.Interrupted -> "interrupted"
    }
    val release = version?.let { " · Hermes $it" }.orEmpty()
    val note = if (attention) " · Follow-up needed" else ""
    return "Last update receipt · $result$release$note"
}

internal fun MaintenanceProgress.words(): String {
    val label = if (action == MaintenanceAction.Update) "update" else "restart"
    return when (phase) {
        RunPhase.Sending -> "Requesting the $label…"
        RunPhase.Looking -> if (existing) "An earlier $label is running." else "Request accepted. Checking progress…"
        RunPhase.Running -> if (action == MaintenanceAction.Update) "Updating Hermes…" else "Restarting the gateway…"
        RunPhase.Waiting -> "Hermes is waiting for work to finish."
        RunPhase.Interrupted -> "The gateway isn’t responding. The $label may still be in progress."
        RunPhase.Matching -> "HQ can’t match this result to the request yet."
        RunPhase.Verifying -> "The action finished. Checking the running gateway…"
        RunPhase.NoRecord -> "No recent $label reported."
        RunPhase.Declined -> "The gateway declined the $label. Check your permissions and gateway settings."
        RunPhase.Failed -> "The $label failed. Review the log summary or ask the gateway owner for help."
        RunPhase.Cancelled -> "The $label was cancelled."
        RunPhase.FollowUp -> "The update needs follow-up. Ask the gateway owner to review it."
        RunPhase.Restarted -> "Restart completed. The gateway is responding."
        RunPhase.Updated -> "Hermes updated to $version. The gateway is responding."
        RunPhase.Completed -> "The update finished. The gateway now reports Hermes $version."
        RunPhase.Unchanged -> "The update finished, but Hermes still reports version $version."
        RunPhase.Unverified -> "The update finished. HQ couldn’t verify the expected version."
    }
}
