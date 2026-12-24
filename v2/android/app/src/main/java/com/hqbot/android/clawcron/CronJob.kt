package com.hqbot.android.clawcron

import org.json.JSONObject

internal enum class JobSection(val label: String) {
    Attention("Needs attention"), Running("Running"), Scheduled("Scheduled"), Paused("Paused"), Completed("Completed")
}

internal data class JobActivity(
    val next: Long? = null,
    val last: Long? = null,
    val runningSince: Long? = null,
    val status: String? = null,
    val error: String? = null,
    val duration: Long? = null,
    val delivery: String? = null,
    val failures: Long? = null,
    val disabledReason: String? = null,
    val currentStatus: String? = null,
    val hasRunRecord: Boolean = false,
) {
    val running get() = runningSince != null || currentStatus in activeWords || status?.lowercase() in activeWords
    val failed get() = error != null || status?.lowercase() in failureWords || currentStatus in failureWords
    override fun toString() = "JobActivity"
}

internal val failureWords = setOf("error", "failed", "failure", "timeout")
internal val successWords = setOf("ok", "success", "succeeded", "completed", "done")
private val activeWords = setOf("running", "claimed", "queued")
internal val thinkingOptions = listOf("", "off", "low", "medium", "high")

internal fun deliveryLabel(value: String?): String = when (value?.lowercase()) {
    "delivered" -> "Delivered"
    "not-delivered", "not_delivered", "failed" -> "Not delivered"
    "not-requested", "not_requested" -> "Not requested"
    else -> "Unknown"
}

internal fun resultLabel(value: String?): String = when (value?.lowercase()) {
    "ok" -> "OK"
    null, "" -> "Unknown"
    else -> value.replaceFirstChar { it.uppercase() }
}

internal class CronJob(
    val id: String?,
    val owner: String,
    val title: String,
    val description: String?,
    val enabled: Boolean,
    val completed: Boolean,
    val activity: JobActivity,
    val rule: Rule?,
    val scheduleLabel: String,
    val target: String?,
    val kind: String?,
    val prompt: String?,
    val model: String?,
    val thinking: String?,
    val timeout: Long?,
    val wake: String?,
    val removeAfterRun: Boolean,
    val delivery: String,
    val bestEffort: Boolean?,
    val revision: String?,
    val stamp: String,
    val restriction: String?,
    val draft: CronDraft?,
) {
    fun overdue(now: Long) = enabled && !completed && !activity.running &&
        activity.next?.let { now - it > 15 * 60_000L } == true

    fun section(now: Long) = when {
        completed -> JobSection.Completed
        !enabled -> JobSection.Paused
        activity.running -> JobSection.Running
        activity.failed || overdue(now) -> JobSection.Attention
        else -> JobSection.Scheduled
    }

    fun matches(query: String) = query.isBlank() || listOf(
        title, description, prompt, model, scheduleLabel, rule?.timing?.expression, delivery, activity.status,
    ).any { it?.contains(query.trim(), ignoreCase = true) == true }

    fun sameConfig(other: CronJob): Boolean =
        id != null && id == other.id && owner == other.owner && stamp == other.stamp

    fun permits(action: CronAction): Boolean {
        if (id == null || restriction != null || draft == null) return false
        return when (action) {
            CronAction.Create -> false
            CronAction.Pause -> enabled && !completed
            CronAction.Resume -> !enabled && !completed && !activity.running
            CronAction.Run -> !activity.running
            CronAction.Undo -> !activity.running && !completed && !activity.failed && !activity.hasRunRecord
            CronAction.Delete, CronAction.Copy, CronAction.Edit, CronAction.SaveNotes, CronAction.ClearNotes -> true
        }
    }
}

private fun revision(job: JSONObject): String? =
    safeId(job.raw("configRevision")) ?: job.number("configRevision")?.toString()

private fun JSONObject?.validOptionalText(key: String, limit: Int = 2048): Boolean =
    !hasValue(key) || raw(key)?.let { shareable(it, limit) && it != PROTECTED } == true

private fun JobActivity.isComplete(job: JSONObject, rule: Rule?) = !running && (
    job.raw("state") == "completed" || job.optJSONObject("state").raw("status") == "completed" ||
        rule is Rule.Once && job.flag("enabled") == false && next == null && last != null &&
        status?.lowercase() in successWords
    )

/** Only a local, fully understood prompt can produce an editable draft. No opaque RPC fields are copied. */
internal fun readJob(raw: JSONObject, owner: String): CronJob {
    val id = raw.jobId()
    val state = raw.optJSONObject("state")
    val payload = raw.optJSONObject("payload")
    val delivery = raw.optJSONObject("delivery")
    val timing = raw.optJSONObject("schedule")
    val rule = storedRule(timing)
    val scheduleLabel = rule?.summary ?: when (timing.raw("kind")) {
        "stream" -> "Stream trigger"
        "on-exit" -> "On process exit"
        "cron" -> timing.words("expr", limit = 512) ?: "Custom schedule"
        else -> raw.words("schedule", limit = 512) ?: "Gateway schedule"
    }
    val kind = payload.words("kind", limit = 64)
    val target = raw.words("sessionTarget", limit = 64)
    val wake = raw.words("wakeMode", limit = 64)
    val prompt = when (kind) {
        "agentTurn" -> payload.words("message")
        "systemEvent" -> payload.words("text")
        else -> null
    }
    val name = raw.words("name", limit = 2048)
    val title = name ?: raw.words("displayName", limit = 2048) ?: prompt?.take(60) ?: id ?: "Scheduled job"
    val description = raw.words("description")
    val model = payload.words("model", limit = 512)
    val thinking = payload.words("thinking", limit = 32)
    val timeout = payload.number("timeoutSeconds", Int.MAX_VALUE.toLong())
    val revision = revision(raw)
    val enabled = raw.flag("enabled") ?: true
    val removeAfterRun = raw.flag("deleteAfterRun") == true
    val mode = delivery.raw("mode")
    val result = when (mode) {
        "none" -> "Run history only"
        "announce" -> "Channel announcement"
        "webhook" -> "Webhook"
        else -> "Gateway default"
    }
    val activity = JobActivity(
        next = state.time("nextRunAtMs") ?: raw.time("nextRunAtMs"),
        last = state.time("lastRunAtMs") ?: raw.time("lastRunAtMs"),
        runningSince = state.time("runningAtMs") ?: raw.time("runningAtMs"),
        status = state.words("lastRunStatus", "lastStatus", limit = 64) ?: raw.words("lastRunStatus", limit = 64),
        error = state.words("lastError") ?: raw.words("lastRunError"),
        duration = state.number("lastDurationMs"),
        delivery = state.words("lastDeliveryStatus", limit = 64) ?: raw.words("lastDeliveryStatus", limit = 64),
        failures = state.number("consecutiveErrors"),
        disabledReason = state.words("autoDisabledReason"),
        currentStatus = (state.raw("status") ?: raw.raw("status") ?: raw.raw("state"))?.trim()?.lowercase(),
        hasRunRecord = listOf("lastRunAtMs", "lastRunStatus", "lastStatus", "lastError", "lastRunError",
            "lastDurationMs", "lastDeliveryStatus", "lastRunId").any { state.hasValue(it) || raw.hasValue(it) } ||
            state.hasValue("consecutiveErrors") && state.number("consecutiveErrors") != 0L,
    )
    val knownPrompt = when (target) {
        "main" -> kind == "systemEvent" && payload?.containsOnly("kind", "text") == true
        "isolated" -> kind == "agentTurn" && payload?.containsOnly(
            "kind", "message", "model", "thinking", "timeoutSeconds",
        ) == true
        else -> false
    }
    val protectedFields = listOf(title, name, prompt, model, description, thinking).contains(PROTECTED) ||
        !raw.validOptionalText("name") || !raw.validOptionalText("displayName") ||
        !raw.validOptionalText("description", MAX_TEXT) || !payload.validOptionalText("model", 512) ||
        !payload.validOptionalText("thinking", 32)
    val invalidFlags = listOf("enabled", "deleteAfterRun").any { raw.hasValue(it) && raw.flag(it) == null } ||
        delivery.hasValue("bestEffort") && delivery.flag("bestEffort") == null
    val unsafeDelivery = mode != "none" || delivery?.containsOnly("mode", "bestEffort") != true ||
        raw.hasValue("failureAlert") && raw.flag("failureAlert") != false ||
        raw.hasValue("failureDestination") || raw.hasValue("deliver") || raw.hasValue("webhook")
    val managed = listOf("command", "script", "argv", "trigger", "exec", "tools", "scheduledToolPolicy").any { raw.hasValue(it) }
    val restriction = when {
        id == null -> "This summary has no verified job ID."
        !raw.belongsTo(owner, id) -> "The agent or session needs verification on the gateway."
        protectedFields -> "Some fields are protected. Manage this job on the gateway."
        !knownPrompt || managed || prompt.isNullOrBlank() -> "This action is managed by the gateway."
        unsafeDelivery -> "Only jobs verified to keep results on the gateway can be changed or run here."
        rule == null -> "This schedule needs the gateway editor."
        invalidFlags || wake !in listOf("now", "next-heartbeat") || raw.hasValue("configRevision") && revision == null ||
            raw.hasValue("state") && state == null ||
            state.hasValue("runningAtMs") && state.number("runningAtMs", MAX_INSTANT_MS) == null ||
            raw.hasValue("runningAtMs") && raw.number("runningAtMs", MAX_INSTANT_MS) == null ||
            payload.hasValue("timeoutSeconds") && (timeout == null || timeout == 0L) ||
            thinking.orEmpty() !in thinkingOptions || !validModel(model.orEmpty()) ->
            "Some execution settings need the gateway editor."
        else -> null
    }
    val draft = if (restriction == null && rule != null) CronDraft(
        name = name ?: title, prompt = prompt.orEmpty(), description = description.orEmpty(),
        timing = rule.timing, target = target.orEmpty(), wake = wake.orEmpty(),
        model = model.orEmpty(), thinking = thinking.orEmpty(), timeout = timeout?.toString().orEmpty(),
        deleteAfterRun = removeAfterRun, enabled = enabled,
    ) else null
    return CronJob(
        id, owner, title, description, enabled, activity.isComplete(raw, rule), activity, rule, scheduleLabel,
        target, kind, prompt, model, thinking, timeout, wake, removeAfterRun, result, delivery.flag("bestEffort"),
        revision, configStamp(raw), restriction, draft,
    )
}
