package com.hqbot.android.suggestions

import com.hqbot.android.HqApi

/**
 * Use the stored conversation ID for sessionId. Supply the actual runtime ID separately,
 * even when the two are identical. An offline copy with no runtime cannot send.
 */
data class SuggestionScope(
    val accountId: String,
    val profile: String,
    val sessionId: String,
    val demo: Boolean,
    val runtimeSessionId: String? = null,
    // Hermes may give the live profile an opaque ID distinct from its handle.
    val profileId: String = profile,
) {
    internal fun owns(id: String): Boolean = id.isNotBlank() && (id == sessionId || id == runtimeSessionId)

    internal fun matches(api: HqApi): Boolean =
        accountId.isNotBlank() && accountId == api.accountId && demo == api.demo &&
            profile == api.profile && validProfile.matches(profile) && !profile.equals("all", true) &&
            validSession(profileId) && validSession(sessionId) && (runtimeSessionId == null || validSession(runtimeSessionId))

    companion object {
        private val validProfile = Regex("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}")
        private fun validSession(id: String) = id.isNotBlank() && id.length <= 1024 &&
            id == id.trim() && !id.startsWith("room:") && id.none(Char::isISOControl)

        fun forChat(api: HqApi, sessionId: String, runtimeSessionId: String? = null) =
            SuggestionScope(api.accountId, api.profile, sessionId, api.demo, runtimeSessionId)
    }
}

/** Select from the host's known transport, never by trying alternate sends.
 * Canonical uses input_id, the older authority socket uses submission_id, and
 * the non-authority sidecar accepts neither field. */
enum class SuggestionProtocol { CANONICAL, AUTHORITY, SIDECAR }

/**
 * Re-read this binding at every suspension. Change generation on reconnect, even when
 * the API object is reused. active means the foreground individual chat. Set ready=false
 * during history replacement, send recovery, a held queue or an outstanding prompt.
 * writable must include both gateway and conversation restrictions, including archive.
 */
data class SuggestionConnection(
    val api: HqApi,
    val scope: SuggestionScope,
    val generation: Long,
    val connected: Boolean,
    val writable: Boolean,
    val active: Boolean,
    val ready: Boolean = true,
    val running: Boolean = false,
    val protocol: SuggestionProtocol = SuggestionProtocol.CANONICAL,
)

enum class SuggestionStatus {
    PENDING, HIDDEN_HERE, HIDE_UNCONFIRMED, HIDDEN, EXPIRED, WITHDRAWN, QUEUED, STARTED, COMPLETED, UNCONFIRMED,
}

/** Only the public task fields admitted by this particular call. Never persist the deck. */
@ConsistentCopyVisibility
data class SuggestedTask internal constructor(
    val id: String,
    val title: String,
    val pitch: String,
    val actionPrompt: String,
    val source: String?,
    val icon: String,
    val category: String,
    val expiresAtMillis: Long?,
    internal val initial: SuggestionStatus,
) {
    // The plugin retains the full plan. The chat mark carries its bounded opening.
    val planPreview: String get() = collapse(actionPrompt).scalarPrefix(1200)
    override fun toString(): String = "SuggestedTask(…)"
}

@ConsistentCopyVisibility
data class SuggestionDeck internal constructor(
    val scope: SuggestionScope,
    val replyId: String,
    val callId: String?,
    val intro: String,
    val tasks: List<SuggestedTask>,
    val readOnly: Boolean,
) {
    /** One call is the same result when it moves from a live event to display history. */
    val key: String get() = callId?.let { "call:$it" } ?: replyId
    override fun toString(): String = "SuggestionDeck(${tasks.size} tasks)"
}

/** Bound to one transcript, never a command. Use the real queue snapshot, including removals. */
data class SuggestionDecision(
    val scope: SuggestionScope,
    val id: String,
    val status: SuggestionStatus,
)

@ConsistentCopyVisibility
data class SuggestionItem internal constructor(
    val task: SuggestedTask,
    val status: SuggestionStatus,
)

/** A short-lived capability held only by the review dialog of this exact reply. */
class SuggestionReview internal constructor(
    val deck: SuggestionDeck,
    val task: SuggestedTask,
    internal val binding: SuggestionConnection,
)

/** A title-only notification for the owning chat. Never submit it as another message. */
data class SuggestionSubmission(
    val scope: SuggestionScope,
    val generation: Long,
    val id: String,
    val title: String,
    val status: SuggestionStatus,
    val admissionId: String?,
) {
    override fun toString(): String = "SuggestionSubmission($status)"
}

class SuggestionDraft internal constructor(val scope: SuggestionScope, val title: String) {
    val question: String get() = "What would you do for “$title”?"

    /** Apply to the latest local draft after confirming insertion. Keep files and reply targets. */
    fun appendTo(current: String): String {
        val gap = when {
            current.isEmpty() || current.endsWith("\n\n") -> ""
            current.endsWith('\n') -> "\n"
            else -> "\n\n"
        }
        return current + gap + question
    }
}

@ConsistentCopyVisibility
data class SuggestionState internal constructor(
    val deck: SuggestionDeck? = null,
    val items: List<SuggestionItem> = emptyList(),
    val review: SuggestionReview? = null,
    val busy: Boolean = false,
    val checking: Boolean = false,
    val connected: Boolean = false,
    val canChange: Boolean = false,
    val canStart: Boolean = false,
    val undoId: String? = null,
    val nextChangeMillis: Long? = null,
    val message: String? = null,
) {
    val pending: List<SuggestionItem> get() = items.filter { it.status == SuggestionStatus.PENDING }
}
