package com.hqbot.android.teammates

import com.hqbot.android.HqApi
import org.json.JSONObject

enum class TeammateGateway { Hermes, OpenClaw }

/** Only enable methods the current transport and grants actually support. */
enum class TeammateMethod(val wire: String) {
    Helpers("subagent.list"),
    Output("subagent.tail"),
    Steer("subagent.steer"),
    Interrupt("subagent.interrupt"),
    Waits("bot_delivery.list"),
    Progress("progressCard.get"),
}

/**
 * sessionId is the stored conversation or exact OpenClaw sessionKey. runtimeId is the
 * attached Hermes session_id. Rotate connectionKey on every reconnect or new sign-in.
 * A changed field requires a new controller, even if the Bot has the same display name.
 */
data class TeammateScope(
    val accountId: String,
    val profile: String,
    val sessionId: String,
    val runtimeId: String,
    val generation: Long,
    val connectionKey: String,
    val mainChat: Boolean = false,
    val gateway: TeammateGateway = TeammateGateway.Hermes,
    val demo: Boolean = false,
    val group: Boolean = false,
) {
    internal fun valid(): Boolean {
        if (group || generation < 0 || !accountId.usable() || !connectionKey.usable() ||
            !profile.routeId(256) || !sessionId.routeId() || profile.startsWith("room:", true)) return false
        return when (gateway) {
            TeammateGateway.Hermes -> runtimeId.routeId()
            TeammateGateway.OpenClaw -> !sessionId.startsWith("agent:") ||
                sessionId.startsWith("agent:$profile:")
        }
    }
}

/** A parent-declared Bot Chat on this gateway. A receipt is never a route. */
data class TeammateTarget(val accountId: String, val profile: String, val sessionId: String)

data class TeammateAccess(
    val scope: TeammateScope,
    val api: HqApi,
    val authenticated: Boolean,
    val connected: Boolean,
    val foreground: Boolean,
    val readOnly: Boolean = true,
    val methods: Set<TeammateMethod> = emptySet(),
    val targets: List<TeammateTarget> = emptyList(),
) {
    internal fun owns(owner: TeammateScope, bound: HqApi): Boolean =
        scope == owner && scope.valid() && authenticated && api === bound &&
            api.accountId == scope.accountId && api.profile == scope.profile &&
            api.demo == scope.demo && (api.profiles.isEmpty() || scope.profile in api.profiles)

    internal fun allows(method: TeammateMethod): Boolean {
        if (!connected || !foreground || method !in methods) return false
        if (scope.gateway == TeammateGateway.OpenClaw) return method == TeammateMethod.Progress
        return when (method) {
            TeammateMethod.Waits -> scope.mainChat
            TeammateMethod.Progress -> false
            TeammateMethod.Steer, TeammateMethod.Interrupt -> !readOnly && TeammateMethod.Helpers in methods
            else -> true
        }
    }

    internal fun target(profile: String): TeammateTarget? {
        if (!foreground || !scope.mainChat || scope.gateway != TeammateGateway.Hermes ||
            !profile.routeId(256) || profile.equals(scope.profile, ignoreCase = true) ||
            profile.startsWith("room:", true) || profile !in api.profiles) return null
        return targets.distinct().singleOrNull {
            it.accountId == scope.accountId && it.profile == profile && it.sessionId.routeId() &&
                !it.sessionId.startsWith("room:", true)
        }
    }
}

/**
 * Pass the authenticated snapshot's own scope, never the scope of whichever chat is
 * visible when a response returns. display_messages must be the full loaded window in
 * transcript order, including older pages. messages and pending prompts are ignored.
 * Use protectedRows for parent-only boundaries such as failed sends and reply actions.
 */
class TeammateSnapshot(
    val scope: TeammateScope,
    val value: JSONObject,
    val todoRun: String? = null,
    val activeRun: String? = null,
    val protectedRows: Set<String> = emptySet(),
)

/** The parent decodes and authenticates the event envelope before calling event(). */
class TeammateEvent(
    val scope: TeammateScope,
    val type: String,
    val payload: JSONObject,
    val sequence: Long? = null,
    val runId: String? = null,
    val atMillis: Long? = null,
)

enum class HelperStatus(val label: String) {
    Queued("Queued"), Running("Running"), Dispatched("Dispatched"), Done("Done"),
    Stopped("Stopped"), Failed("Failed"), Timeout("Timed out"), Inactive("No longer active"),
    Unknown("Status unavailable");

    val live: Boolean get() = this == Queued || this == Running
    val terminal: Boolean get() = this == Done || this == Stopped || this == Failed || this == Timeout
}

data class HelperStep(val title: String, val detail: String, val atMillis: Long?, val failed: Boolean = false)
data class HelperFile(val name: String, val written: Boolean)
enum class HelperAction { Steer, Stop }

/** The id is local for reconstructed reports. A local id is never sent to Hermes. */
@ConsistentCopyVisibility
data class HelperRun internal constructor(
    val id: String,
    val assignment: String,
    val status: HelperStatus,
    val startedMillis: Long?,
    val endedMillis: Long? = null,
    val model: String = "",
    val route: String = "",
    val requestedRoute: String = "",
    val refused: Boolean = false,
    val fallback: Boolean = false,
    val tools: Int = 0,
    val steps: List<HelperStep> = emptyList(),
    val files: List<HelperFile> = emptyList(),
    val report: String = "",
    val output: String = "",
    val shortened: Boolean = false,
    val acceptsGuidance: Boolean = false,
    val verified: Boolean = false,
    val runId: String? = null,
    val requestKey: String? = null,
    internal val identity: HelperIdentity? = null,
    internal val observed: HelperIdentity? = null,
    internal val delegation: String? = null,
    internal val taskIndex: Int? = null,
    internal val missing: Int = 0,
    internal val settled: Boolean = false,
    internal val callId: String? = null,
    /** Stable, device-local number for distinguishing helpers that have the same assignment. */
    val number: Int? = null,
) {
    fun elapsedMillis(now: Long): Long? {
        val start = startedMillis ?: return null
        val end = endedMillis ?: if (status.live) now else return null
        return (end - start).coerceAtLeast(0)
    }
}

internal data class HelperIdentity(
    val id: String,
    val start: Long?,
    val delegation: String?,
    val childSession: String?,
    val parent: String?,
    val goal: String,
    val model: String,
)

enum class WaitStatus(val wire: String) {
    Queued("queued"), Claimed("claimed"), Working("working"), Waiting("waiting_on_you"), Failed("failed")
}

@ConsistentCopyVisibility
data class TeammateWait internal constructor(
    val id: String,
    val profile: String,
    val name: String,
    val status: WaitStatus,
    val detail: String,
    val preview: String,
    val sinceMillis: Long?,
    val cancelled: Boolean,
    val unknownOutcome: Boolean,
) {
    val attention: Boolean get() = status == WaitStatus.Waiting || status == WaitStatus.Failed && !cancelled
}

enum class PlanStatus(val label: String) {
    Pending("Not started"), Active("In progress"), Completed("Done"), Cancelled("Cancelled"), Unknown("Status unavailable")
}

data class PlanStep(val title: String, val status: PlanStatus, val note: String, val depth: Int = 0)
@ConsistentCopyVisibility
data class TaskProgress internal constructor(
    val revision: Long,
    val runId: String?,
    val summary: String,
    val steps: List<PlanStep>,
    val notes: String,
    val updatedMillis: Long?,
    val timeline: List<SavedUpdate> = emptyList(),
) {
    val done: Int get() = steps.count { it.status == PlanStatus.Completed }
    val active: PlanStep? get() = steps.firstOrNull { it.status == PlanStatus.Active }
    val completed: Boolean get() = steps.isNotEmpty() && done == steps.size
}

/** Persist only this small value locally, under the given scope. No drafts or output. */
data class ActivityOwner(
    val accountId: String, val gateway: TeammateGateway, val profile: String,
    val sessionId: String, val demo: Boolean,
)
data class DismissedWait(val id: String, val state: WaitStatus)
data class DismissedPlan(val runId: String?, val revision: Long)
data class TeammateLocal(
    val owner: ActivityOwner,
    val waits: List<DismissedWait> = emptyList(),
    val progress: DismissedPlan? = null,
)

fun TeammateScope.localOwner() = ActivityOwner(accountId, gateway, profile, sessionId, demo)

enum class UpdateKind { Helper, Background, Incoming, Outgoing, Scheduled, Tool, Note, Interim, Files }

/** An opaque locator for a projected, public tool row. Resolve only in the same chat. */
data class TeammateStep(
    val scope: TeammateScope, val rowKey: String, val callId: String?, val runId: String?,
)

@ConsistentCopyVisibility
data class SavedUpdate internal constructor(
    val key: String,
    val kind: UpdateKind,
    val title: String,
    val body: String,
    val atMillis: Long?,
    val runId: String?,
    val step: TeammateStep? = null,
    val durationMillis: Long? = null,
    val failed: Boolean = false,
    val shortened: Boolean = false,
)

@ConsistentCopyVisibility
data class SavedGroup internal constructor(
    val anchor: String,
    val title: String,
    val members: List<SavedUpdate>,
    /** Only suppress original rows when this flag is true and the disclosure is mounted. */
    val canReplace: Boolean,
) {
    val stepCount: Int get() = members.count { it.step != null }
}

@ConsistentCopyVisibility
data class TeammateState internal constructor(
    val helpers: List<HelperRun> = emptyList(),
    val waits: List<TeammateWait> = emptyList(),
    val progress: TaskProgress? = null,
    val showProgress: Boolean = false,
    val updates: List<SavedGroup> = emptyList(),
    val loading: Set<TeammateMethod> = emptySet(),
    val unavailable: Set<TeammateMethod> = emptySet(),
    val stale: Set<TeammateMethod> = emptySet(),
    val readingProgress: Boolean = false,
    val progressError: Boolean = false,
    val busyChild: String? = null,
    val feedback: Map<String, String> = emptyMap(),
    val blockedChildren: Set<String> = emptySet(),
    internal val completionUntil: Long? = null,
) {
    private val byMember by lazy(LazyThreadSafetyMode.PUBLICATION) {
        buildMap { for (group in updates) for (member in group.members) put(member.key, group) }
    }

    fun groupFor(rowKey: String): SavedGroup? = byMember[rowKey]
    fun helpersFor(requestKey: String): List<HelperRun> = helpers.filter { it.requestKey == requestKey }
}
