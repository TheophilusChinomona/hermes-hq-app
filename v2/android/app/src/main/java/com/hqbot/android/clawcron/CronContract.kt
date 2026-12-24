package com.hqbot.android.clawcron

import org.json.JSONObject

// The host intersects these requirements with the connection's advertised methods and live grants.
internal enum class CronRead(val method: String, val scope: String = "operator.read") {
    Jobs("cron.list"),
    Job("cron.get"),
    Status("cron.status"),
    Runs("cron.runs"),
    History("cron.history"),
    Scratch("cron.scratch.get"),
    Agents("agents.list", "operator.sessions.read"),
    Models("models.list", "operator.sessions.read"),
}

internal enum class CronAction(val method: String, val label: String) {
    Create("cron.add", "Create job"),
    Copy("cron.add", "Create copy"),
    Edit("cron.update", "Save changes"),
    Pause("cron.update", "Pause job"),
    Resume("cron.update", "Resume job"),
    Run("cron.run", "Run now"),
    Delete("cron.remove", "Delete job"),
    Undo("cron.remove", "Undo creation"),
    SaveNotes("cron.scratch.set", "Save scratchpad"),
    ClearNotes("cron.scratch.set", "Clear scratchpad");

    val creating get() = this == Create || this == Copy
    val notes get() = this == SaveNotes || this == ClearNotes
    val removal get() = this == Delete || this == Undo
    val destructive get() = removal || this == ClearNotes
}

internal val cronReadScopes: Map<String, String> = buildMap {
    CronRead.entries.forEach { put(it.method, it.scope) }
}

internal val cronWriteScopes: Map<String, String> = buildMap {
    CronAction.entries.forEach { put(it.method, "operator.admin") }
}

internal data class CronOwner(
    val account: String,
    val profile: String,
    val profiles: Set<String>,
    val readOnly: Boolean,
    val demo: Boolean,
    val grants: Set<String>,
) {
    val available: Boolean get() = account.isNotBlank() && agentKey(profile) != null &&
        (profiles.isEmpty() || profile in profiles) && allows(CronRead.Jobs)

    fun allows(read: CronRead) = read.method in grants

    fun allows(action: CronAction): Boolean = available && !readOnly && profile in profiles &&
        action.method in grants && (!action.creating || allows(CronRead.Agents)) &&
        (!action.notes || allows(CronRead.Scratch))

    override fun toString() = "CronOwner"
}

internal class CronLink(
    val owner: CronOwner,
    val current: () -> Boolean,
    val read: suspend (CronRead, JSONObject) -> JSONObject,
    val submit: suspend (ReviewedCron) -> JSONObject,
)

/** Only locally authored messages reach the page. RPC exceptions can contain private data. */
internal class CronProblem(val words: String) : Exception(words)

internal const val ACCESS_CHANGED = "Access changed. Check the selected gateway, agent and permissions."
internal const val JOB_CHANGED = "This job or its owner changed. Refresh and review the latest version."
internal const val JOB_GONE = "This job is no longer verified for the selected agent. Refresh Jobs."
internal const val INVALID_REPLY = "OpenClaw returned incomplete information. Refresh to try again."
internal const val PAGE_CHANGED = "Couldn’t load the next page of jobs. Refresh to try again."
internal const val NOTES_CHANGED = "The shared notes changed. Compare your draft with the latest scratchpad."
internal const val EXPIRED = "This review expired. Check the changes and review again."
internal const val UNCERTAIN = "The result couldn’t be confirmed. Check Jobs and run history before trying again. Nothing will be resent."

internal fun verifyCron(valid: Boolean, words: String = INVALID_REPLY) {
    if (!valid) throw CronProblem(words)
}
