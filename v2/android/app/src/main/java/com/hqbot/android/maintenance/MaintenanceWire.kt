package com.hqbot.android.maintenance

import org.json.JSONArray
import org.json.JSONObject

internal const val LOG_LIMIT = 30

// The two POSTs have no parameters or body. Only the update *check* bypasses its cache.
internal enum class MaintenanceRoute(
    private val path: String,
    val gatewayWide: Boolean,
    val method: String = "GET",
    val timeoutMs: Long = 10_000,
) {
    Check("/api/hermes/update/check?force=true", true, timeoutMs = 45_000),
    ActiveWork("/api/hermes/update/active-work", true, timeoutMs = 15_000),
    Update("/api/hermes/update", true, "POST", 30_000),
    Restart("/api/gateway/restart", false, "POST", 30_000),
    UpdateStatus("/api/actions/hermes-update/status?lines=$LOG_LIMIT", true),
    RestartStatus("/api/actions/gateway-restart/status?lines=$LOG_LIMIT", false),
    Receipt("/api/hermes/update/receipt", true),
    Version("/api/status", true),
    ProfileStatus("/api/status", false),
    Logs("/api/logs?file=agent&lines=$LOG_LIMIT", false);

    fun requestPath(actionId: String? = null): String {
        if (actionId == null) return path
        require(this == UpdateStatus && validActionId(actionId))
        return "$path&action_id=$actionId"
    }
}

internal enum class MaintenanceAction(
    val wireName: String,
    val start: MaintenanceRoute,
    val status: MaintenanceRoute,
) {
    Update("hermes-update", MaintenanceRoute.Update, MaintenanceRoute.UpdateStatus),
    Restart("gateway-restart", MaintenanceRoute.Restart, MaintenanceRoute.RestartStatus);

    val health: MaintenanceRoute
        get() = if (this == Update) MaintenanceRoute.Version else MaintenanceRoute.ProfileStatus
}

internal fun interface MaintenanceGateway {
    suspend fun request(route: MaintenanceRoute, profile: String, actionId: String?): JSONObject
}

private val profilePattern = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
private val actionPattern = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,95}")
private val versionPattern = Regex(
    """(?:hermes )?v?([0-9]{1,5}(?:\.[0-9]{1,5}){0,3}(?:[-.]?(?:alpha|beta|rc|dev|pre)[.-]?[0-9]{1,5})?)"""
)
private val shaPattern = Regex("[a-fA-F0-9]{7,64}")
private val branchPattern = Regex("[A-Za-z0-9_./-]{1,96}")

internal fun validProfile(profile: String): Boolean = profilePattern.matches(profile)
private fun validActionId(id: String): Boolean = actionPattern.matches(id)

private fun JSONObject.value(key: String): Any? = opt(key)?.takeUnless { it === JSONObject.NULL }
private fun JSONObject.bool(key: String): Boolean? = value(key) as? Boolean
private fun JSONObject.int(key: String): Int? = when (val n = value(key)) {
    is Int -> n
    is Long -> n.takeIf { it in Int.MIN_VALUE.toLong()..Int.MAX_VALUE.toLong() }?.toInt()
    else -> null
}
private fun JSONObject.version(key: String): String? {
    val text = (value(key) as? String)?.takeIf { it.length <= 48 } ?: return null
    return versionPattern.matchEntire(text.trim().lowercase())?.groupValues?.get(1)
}
private fun JSONObject.hasError(): Boolean =
    (has("ok") && bool("ok") != true) || value("error") != null && value("error") != ""
private fun JSONObject.flagged(key: String): Boolean = when (value(key)) {
    null, false, "" -> false
    else -> true
}

internal data class UpdateCheck(
    val available: Boolean?,
    val canApply: Boolean,
    val current: String?,
    val source: String?,
    val behind: Int?,
    val channel: String?,
    val git: Boolean,
    val held: Boolean,
    val rollback: Boolean,
    private val branch: String?,
    private val commits: List<String>,
) {
    val reviewable: Boolean
        get() = available == true && canApply && !held && !rollback && current != null &&
            (source != null && source != current || commits.isNotEmpty())

    companion object {
        fun parse(json: JSONObject): UpdateCheck? {
            if (json.hasError()) return null
            val behind = json.int("behind")?.takeIf { it in -1..1_000_000 }
            if (json.value("behind") != null && behind == null) return null
            val available = when {
                json.has("behind") && behind == null && json.bool("update_available") != true -> null
                json.has("update_available") -> json.bool("update_available") ?: return null
                else -> behind?.let { it != 0 }
            }
            val source = json.version("source_version")
            val channel = json.value("channel")
            val branch = json.value("branch")
            val method = json.value("install_method")
            val commits = json.optJSONArray("commits")
            val revisions = buildList {
                if (commits != null && commits.length() <= 100) {
                    for (index in 0 until commits.length()) {
                        val sha = commits.optJSONObject(index)?.value("sha") as? String
                        if (sha == null || !shaPattern.matches(sha)) break
                        add(sha)
                    }
                }
            }
            // In-place updates need a stable, reviewable destination. Older git installs
            // sometimes report only the commits. Never retain commit messages or commands.
            val rawSource = json.value("source_version")
            val knownSource = rawSource == null || rawSource == "" || source != null
            val knownCommits = json.value("commits") == null || commits?.length() == revisions.size
            val supported = (method == null || method == "git") &&
                (channel == null || channel == "stable" || channel == "canary" || channel == "main") &&
                (branch == null || branch is String && branchPattern.matches(branch)) &&
                knownCommits && knownSource
            return UpdateCheck(
                available = available,
                canApply = json.bool("can_apply") == true && supported,
                current = json.version("current_version"),
                source = source,
                behind = behind,
                channel = if (supported) channel as? String else null,
                git = method == "git",
                held = json.flagged("held"),
                rollback = json.flagged("rollback_to"),
                branch = if (supported) branch as? String else null,
                commits = if (knownCommits) revisions else emptyList(),
            )
        }
    }
}

internal data class GatewayHealth(val running: Boolean, val version: String?, val allowsUpdate: Boolean) {
    companion object {
        // Sign-in and older gateways may expose the version without service health.
        fun versionOf(json: JSONObject): String? =
            if (json.hasError()) null else json.version("version")

        fun parse(json: JSONObject): GatewayHealth? {
            if (json.hasError()) return null
            val running = json.bool("gateway_running") ?: return null
            val state = json.value("gateway_state")
            return GatewayHealth(
                running && (state == null || state == "running"),
                json.version("version"),
                !json.has("can_update_hermes") || json.bool("can_update_hermes") == true,
            )
        }
    }
}

// An absent, contradictory or malformed work report must never become permission to restart.
internal fun idleReport(json: JSONObject): Boolean? {
    if (json.hasError()) return null
    val count = json.int("count")
    val items = json.optJSONArray("active_work")
    if (json.has("count") && (count == null || count < 0)) return null
    if (json.has("active_work") && items == null) return null
    if (count == null && items == null) return null
    return (count ?: 0) == 0 && (items?.length() ?: 0) == 0
}

internal data class LogSummary(val sampled: Int, val errors: Int, val warnings: Int) {
    companion object {
        private val separator = Regex("\\s+")

        fun parse(json: JSONObject): LogSummary? {
            if (json.hasError() || json.has("file") && json.value("file") != "agent") return null
            return summarize(json.optJSONArray("lines") ?: return null)
        }

        fun summarize(lines: JSONArray): LogSummary {
            var sampled = 0
            var errors = 0
            var warnings = 0
            // Limit both the number of entries and the inspected header, even on older
            // gateways that ignore lines=. Nothing from the line reaches the view state.
            for (index in (lines.length() - LOG_LIMIT).coerceAtLeast(0) until lines.length()) {
                val header = (lines.opt(index) as? String)?.take(60)?.trim() ?: continue
                if (header.isBlank()) continue
                sampled++
                for (word in header.split(separator, limit = 5).take(4)) {
                    when (word.removeSurrounding("[", "]")) {
                        "ERROR", "CRITICAL" -> { errors++; break }
                        "WARNING", "WARN" -> { warnings++; break }
                        "DEBUG", "INFO" -> break
                    }
                }
            }
            return LogSummary(sampled, errors, warnings)
        }
    }
}

internal enum class ReceiptOutcome { Running, Success, Partial, Failed, Refused, Interrupted }

internal data class UpdateReceipt(
    val outcome: ReceiptOutcome,
    val version: String?,
    val attention: Boolean,
    val id: String?,
) {
    companion object {
        fun parse(json: JSONObject?): UpdateReceipt? {
            if (json == null || json.hasError()) return null
            val word = (json.value("outcome") as? String)?.takeIf { it.length <= 16 } ?: return null
            val outcome = ReceiptOutcome.entries.firstOrNull { it.name.equals(word, ignoreCase = true) }
                ?: return null
            val id = json.actionId()
            if (json.value("action_id") != null && id == null) return null
            return UpdateReceipt(
                outcome,
                json.version("post_version") ?: json.optJSONObject("post_update")?.version("version"),
                json.value("user_action") != null || (json.optJSONArray("followups")?.length() ?: 0) > 0,
                id,
            )
        }

        fun latest(json: JSONObject): UpdateReceipt? = if (json.hasError()) null
            else parse(json.optJSONObject("summary") ?: json.optJSONObject("receipt"))
    }
}

private fun JSONObject.actionId(): String? = (value("action_id") as? String)?.takeIf(::validActionId)

internal data class RunIdentity(val id: String? = null, val pid: Int? = null) {
    val known: Boolean get() = id != null || pid != null

    fun matches(other: RunIdentity): Boolean = when {
        id != null -> other.id == id
        pid != null -> other.pid == pid
        else -> false
    }

    companion object {
        fun parse(json: JSONObject): RunIdentity? {
            val id = json.actionId()
            val pid = json.int("pid")?.takeIf { it > 0 }
            if (json.value("action_id") != null && id == null) return null
            if (json.value("pid") != null && pid == null) return null
            return RunIdentity(id, pid)
        }
    }
}

internal data class StartResult(val identity: RunIdentity, val alreadyRunning: Boolean) {
    companion object {
        fun refused(json: JSONObject): Boolean = json.bool("ok") == false

        fun parse(action: MaintenanceAction, json: JSONObject): StartResult? {
            if (json.hasError()) return null
            if (json.has("name")) {
                if (json.value("name") != action.wireName) return null
            } else if (json.bool("ok") != true) return null
            if (json.has("already_running") && json.bool("already_running") == null) return null
            return StartResult(RunIdentity.parse(json) ?: return null, json.bool("already_running") == true)
        }
    }
}

internal data class ActionReport(
    val identity: RunIdentity,
    val running: Boolean,
    val code: Int?,
    val waiting: Boolean,
    val cancelled: Boolean,
    val receipt: UpdateReceipt?,
    val summary: LogSummary?,
) {
    val finished: Boolean
        get() = !running && (code != null || cancelled || receipt != null && receipt.outcome != ReceiptOutcome.Running)

    companion object {
        fun parse(action: MaintenanceAction, json: JSONObject): ActionReport? {
            if (json.hasError() || json.has("name") && json.value("name") != action.wireName) return null
            val identity = RunIdentity.parse(json) ?: return null
            val code = json.int("exit_code")
            if (json.value("exit_code") != null && code == null) return null
            val running = json.bool("running") ?: if (!json.has("running") && code != null) false else return null
            for (field in listOf("waiting_for_idle", "cancelling", "cancelled")) {
                if (json.has(field) && json.bool(field) == null) return null
            }
            val work = json.optJSONArray("active_work")
            if (json.value("active_work") != null && work == null) return null
            val waiting = json.bool("waiting_for_idle") == true || (work?.length() ?: 0) > 0
            val receipt = if (action == MaintenanceAction.Update) {
                UpdateReceipt.parse(json.optJSONObject("receipt"))
            } else null
            if (action == MaintenanceAction.Update && json.value("receipt") != null && receipt == null) return null
            if (receipt?.id != null && identity.id != null && receipt.id != identity.id) return null
            return ActionReport(
                identity.copy(id = identity.id ?: receipt?.id),
                running || waiting || json.bool("cancelling") == true || receipt?.outcome == ReceiptOutcome.Running,
                code,
                waiting,
                json.bool("cancelled") == true,
                receipt,
                json.optJSONArray("lines")?.let(LogSummary::summarize),
            )
        }
    }
}
