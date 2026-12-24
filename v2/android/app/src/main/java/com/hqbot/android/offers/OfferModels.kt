package com.hqbot.android.offers

import com.hqbot.android.HqApi

/** The owning chat. Tasks is shared across Bots, but a decision belongs to one reply here. */
data class OfferScope(
    val accountId: String,
    val profile: String,
    val sessionId: String,
    val demo: Boolean,
    val runtimeSessionId: String? = null,
) {
    fun ownsSession(id: String): Boolean =
        id.isNotBlank() && (id == sessionId || id == runtimeSessionId)

    internal fun owns(api: HqApi): Boolean = accountId.isNotBlank() && sessionId.isNotBlank() &&
        validBot(profile) && accountId == api.accountId && profile == api.profile && demo == api.demo

    companion object {
        fun forChat(api: HqApi, sessionId: String, runtimeSessionId: String? = null) =
            OfferScope(api.accountId, api.profile, sessionId, api.demo, runtimeSessionId)
    }
}

/**
 * Pass the current chat and connection, including after a reconnect. Set active=false for
 * background, loading, cached or unsettled conversations. Advance generation on reconnect
 * even if the connection object is reused. A read-only session can still show receipts.
 */
data class OfferConnection(
    val api: HqApi,
    val scope: OfferScope,
    val connected: Boolean,
    val writable: Boolean,
    val active: Boolean = true,
    val generation: Long = 0L,
)

enum class OfferKind(val heading: String) {
    LIST("Proposed list"), GOAL("Proposed goal"), PLAN("Goal plan"),
    CHECK_IN("Goal check-in"), GOAL_TASKS("Tasks for a goal"), CLOSE("Task completion"),
}

enum class OfferAction(val label: String) {
    ACCEPT("Accept proposal"), WITHOUT_LIST("Add without a list"),
    GOAL_ONLY("Keep goal only"), JUST_TASKS("Add without a goal"),
    DECLINE("Decline"), MOVE("Move tasks"), LEAVE("Leave in place"),
    UNDO_ACCEPTANCE("Undo acceptance"), MARK_DONE("Mark done"), KEEP_OPEN("Keep open"),
    UNDO_COMPLETION("Undo completion"),
}

enum class OfferStatus {
    UNCHECKED, PROPOSED, ACCEPTED, DECLINED, UNDONE, DONE, KEPT_OPEN, REOPENED,
    CHANGED, MISSING, UNAVAILABLE, UNCONFIRMED,
}

/**
 * A normalized, completed tool result. Keep this on the assistant bubble, outside its
 * display text. The parser retains neither the row nor the full tool input or output.
 */
sealed class ReplyOffer {
    abstract val scope: OfferScope
    abstract val id: String
    abstract val kind: OfferKind
    abstract val callId: String?
    abstract val title: String?
    internal abstract val locked: Boolean

    /** Identical live/history results share one key. A later close request has a new revision. */
    val key: String get() = when (this) {
        is Proposed -> "proposal:$id"
        is Closure -> "closure:$id:${task.rev}"
    }
}

internal data class Proposed(
    override val scope: OfferScope,
    override val id: String,
    override val kind: OfferKind,
    override val callId: String?,
    override val locked: Boolean,
    val original: Proposal?,
    val goalHint: String?,
) : ReplyOffer() {
    override val title get() = original?.details?.title
}

internal data class Closure(
    override val scope: OfferScope,
    override val callId: String?,
    override val locked: Boolean,
    val task: TaskStamp,
    val askedDone: Boolean,
) : ReplyOffer() {
    override val id get() = task.id
    override val title get() = task.title
    override val kind get() = OfferKind.CLOSE
}

internal data class CloseReason(val by: String, val text: String, val at: String?, val kept: Boolean)
internal data class TaskStamp(
    val id: String,
    val rev: Long,
    val title: String,
    val who: String,
    val bot: String?,
    val status: String,
    val reason: CloseReason?,
    val chatProfile: String?,
    val chatSession: String?,
    val due: String?,
    val section: String?,
    val goal: String?,
    val milestone: String?,
    val edited: Boolean,
    val repeat: String?,
    val writable: Boolean,
) {
    fun belongsTo(scope: OfferScope): Boolean =
        (bot == null || bot == scope.profile) && (reason == null || reason.by == scope.profile) &&
            (chatProfile == null && chatSession == null ||
                chatProfile == scope.profile && chatSession != null && scope.ownsSession(chatSession))
}

internal data class Measure(val start: Double, val target: Double, val unit: String?)
internal data class Setup(val name: String?, val why: String?, val due: String?, val measure: Measure?)
internal data class PlannedTask(
    val title: String, val due: String?, val notes: String?, val who: String,
    val bot: String?, val milestone: String?,
)
internal data class Milestone(val title: String, val due: String?)
internal data class Move(val id: String, val title: String)

/** All the fields that determine what a user is being asked to approve. */
internal data class ProposalDetails(
    val id: String,
    val kind: OfferKind,
    val title: String,
    val bot: String?,
    val session: String?,
    val at: String?,
    val goal: String?,
    val section: String?,
    val newList: Boolean,
    val why: String?,
    val summary: String?,
    val tasks: List<PlannedTask>,
    val milestones: List<Milestone>,
    val move: List<Move>,
    val setup: Setup?,
    val builtOn: List<String>,
    val due: String?,
    val measure: Measure?,
)

internal data class Proposal(
    val details: ProposalDetails,
    val state: String,
    val rev: Long?,
    val answeredAt: String?,
    val added: List<String>,
    val madeGoal: String?,
    val madeMilestones: List<String>,
    val listed: Boolean?,
    val plan: Boolean?,
    val inGoal: Boolean?,
    val moveState: String?,
    val kept: List<String>,
    val writable: Boolean,
)

internal data class GoalStamp(
    val id: String, val title: String, val rev: Long, val lead: String?, val status: String,
    val milestones: Map<String, Milestone>, val why: String?, val due: String?, val measure: Measure?,
)
internal data class SectionStamp(val id: String, val name: String, val bot: String?)

/** Only the relevant slice of GET /tasks survives a read. Never retain a shared Tasks response. */
internal data class ReviewedItem(
    val proposal: Proposal? = null,
    val task: TaskStamp? = null,
    val goal: GoalStamp? = null,
    val section: SectionStamp? = null,
    val added: List<TaskStamp> = emptyList(),
    val moving: List<TaskStamp> = emptyList(),
)

data class OfferDestination(
    val scope: OfferScope, val taskId: String? = null, val goalId: String? = null, val sectionId: String? = null,
)

/** Apply this to the latest local composer text. Leave files, quotes, selection context and send to the host. */
class OfferDraft internal constructor(val scope: OfferScope, val key: String, val text: String) {
    fun appendTo(latest: String): String {
        if (latest.contains(text)) return latest
        val gap = when {
            latest.isEmpty() || latest.endsWith("\n\n") -> ""
            latest.endsWith('\n') -> "\n"
            else -> "\n\n"
        }
        return latest + gap + text
    }
}

class OfferCardState internal constructor(
    val source: ReplyOffer,
    val status: OfferStatus,
    val actions: List<OfferAction> = emptyList(),
    val notice: String? = null,
    internal val item: ReviewedItem? = null,
    val changeInserted: Boolean = false,
) {
    val title: String get() = item?.proposal?.details?.title ?: source.title ?: source.kind.heading
    val canRequestChange: Boolean get() = OfferAction.ACCEPT in actions && !changeInserted
    val destination: OfferDestination get() = OfferDestination(
        source.scope, taskId = (source as? Closure)?.id, goalId = item?.goal?.id, sectionId = item?.section?.id,
    )

    internal fun withNotice(message: String?, inserted: Boolean = changeInserted) =
        OfferCardState(source, status, actions, message, item, inserted)
}

/** Identity is significant. A review can be confirmed at most once, and only by its issuing session. */
class OfferReview internal constructor(
    val card: OfferCardState,
    val action: OfferAction,
    internal val connection: OfferConnection,
)

data class OfferSessionState(
    val cards: Map<String, OfferCardState> = emptyMap(),
    val checking: Boolean = false,
    val savingKey: String? = null,
    val review: OfferReview? = null,
) {
    val busy: Boolean get() = checking || savingKey != null
}
