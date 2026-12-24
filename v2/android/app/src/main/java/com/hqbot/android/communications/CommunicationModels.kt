package com.hqbot.android.communications

import com.hqbot.android.HqApi
import org.json.JSONObject

/** sessionId is the stored chat. runtimeSessionId is the canonical prompt.submit target. */
data class CommunicationScope(
    val accountId: String,
    val profile: String,
    val sessionId: String,
    val runtimeSessionId: String,
    val generation: Long,
    val demo: Boolean = false,
) {
    internal fun valid() = generation >= 0 && !profile.startsWith("room:") &&
        listOf(accountId, profile, sessionId, runtimeSessionId).all { it.safeId() }

    internal fun accepts(row: JSONObject): Boolean =
        listOf("session_id", "sid").all {
            row.isNull(it) || row.opt(it) == sessionId || row.opt(it) == runtimeSessionId
        } && (row.isNull("stored_session_id") || row.opt("stored_session_id") == sessionId) &&
            (row.isNull("runtime_session_id") || row.opt("runtime_session_id") == runtimeSessionId) &&
            (row.isNull("profile") || row.opt("profile") == profile) &&
            (row.isNull("account_id") || row.opt("account_id") == accountId)

    override fun toString() = "CommunicationScope"
}

enum class CommunicationKind { DRAFT, ASK, ALERT }

/** Only a current, authenticated capability report can enable a family. No handshake is initiated here. */
data class CommunicationCapabilities(
    val drafts: Boolean = false, val asks: Boolean = false, val alerts: Boolean = false,
) {
    internal fun allows(kind: CommunicationKind) = when (kind) {
        CommunicationKind.DRAFT -> drafts
        CommunicationKind.ASK -> asks
        CommunicationKind.ALERT -> alerts
    }

    companion object {
        /** Pass the HQ add-on status and/or the current canonical info.tools map. askCards is for clarify. */
        fun from(status: JSONObject?, tools: JSONObject? = null): CommunicationCapabilities {
            val names = buildSet {
                if (tools != null) for (key in tools.keys()) {
                    val group = tools.optJSONArray(key) ?: continue
                    for (i in 0 until group.length()) (group.opt(i) as? String)?.let { add(it) }
                }
            }
            fun supported(key: String, advertised: Boolean): Boolean =
                if (status != null && status.has(key)) status.opt(key) == true else advertised
            return CommunicationCapabilities(
                supported("draftCards", "draft_message" in names),
                supported("actCards", "ask_to_act" in names),
                supported("alertCards", names.any { it in alertTools }),
            )
        }
    }
}

/**
 * Read this from the live owner on every check. Change epoch on reconnect, on switching
 * foreground owners and on a new subscription. idle excludes streaming, queued, held,
 * loading, submitting and unresolved work. writable excludes archives and cached history.
 */
data class CommunicationConnection(
    val api: HqApi,
    val scope: CommunicationScope,
    val epoch: Long,
    val active: Boolean,
    val authenticated: Boolean,
    val canonical: Boolean,
    val writable: Boolean,
    val idle: Boolean,
    val pendingDecision: Boolean,
    val capabilities: CommunicationCapabilities,
    val profileId: String = scope.profile,
    val authorityEpoch: Long? = null,
) {
    internal fun owns(chat: CommunicationScope): Boolean =
        scope == chat && chat.valid() && epoch >= 0 && active && profileId.safeId() &&
            api.accountId == scope.accountId && api.profile == scope.profile && api.demo == scope.demo &&
            (!scope.demo || api is CommunicationDemo)

    internal fun barrier(kind: CommunicationKind): String? = when {
        !authenticated -> "Reconnect to review this request."
        !canonical || !capabilities.allows(kind) -> "This gateway hasn’t confirmed support for this card."
        !writable -> "This conversation is read-only."
        pendingDecision -> "Finish the open request in this chat first."
        !idle -> "Wait for this chat to finish its current work."
        else -> null
    }

    override fun toString() = "CommunicationConnection"
}

enum class CommunicationStatus {
    OPEN, EARLIER, REPLACED, AMBIGUOUS, EXPIRED, READ_ONLY, DISMISSED,
    CHECKING, SENDING, QUEUED, ACCEPTED, DECLINED, REFUSED, UNCONFIRMED,
}

enum class CommunicationAction {
    SEND, DECLINE, CHOICE, PREPARED_REPLY, OTHER, REPLY, RESPOND, INVESTIGATE, FOLLOW_UP, CUSTOM,
}

class CommunicationChoice internal constructor(
    val action: CommunicationAction,
    val label: String,
    internal val verb: String,
    val field: String? = null,
    internal val initial: String = "",
    val recommended: Boolean = false,
) {
    val external: Boolean get() = action == CommunicationAction.SEND ||
        action == CommunicationAction.PREPARED_REPLY || action == CommunicationAction.REPLY
    val confirmLabel: String get() = when (action) {
        CommunicationAction.DECLINE -> "Skip draft"
        CommunicationAction.CHOICE -> "Confirm choice"
        CommunicationAction.OTHER -> "Send answer"
        CommunicationAction.SEND -> "Approve send"
        CommunicationAction.PREPARED_REPLY, CommunicationAction.REPLY -> "Approve reply"
        else -> "Ask the Bot"
    }
}

private val serviceBreak = Regex("""(?i) — | – | - | \(|, |: | from | via """)

internal class Destination(
    val app: String,
    val to: String,
    val from: String = "",
    val cc: String = "",
    val bcc: String = "",
    val subject: String = "",
    val thread: String = "",
) {
    // The raw app still participates in the wire id and instruction. Split only for display and replacement.
    private val split = serviceBreak.find(app)
    private val suffix = split?.let { app.substring(it.range.last + 1).trim(' ', ')') }.orEmpty()
    private val embeddedFrom = when {
        suffix.startsWith("from ", true) -> suffix.drop(5).trim()
        split?.value?.trim().equals("from", true) -> suffix
        else -> ""
    }
    private val via = when {
        embeddedFrom.isNotEmpty() -> ""
        suffix.startsWith("via ", true) -> suffix.drop(4).trim()
        else -> suffix
    }
    val name = split?.takeIf { suffix.isNotEmpty() }?.let { app.take(it.range.first).trim() }.orEmpty().ifEmpty { app }

    init {
        require(embeddedFrom.isEmpty() || from.isEmpty() || embeddedFrom.equals(from, true))
    }

    val lines get() = listOf("Cc" to cc, "Bcc" to bcc, "Thread" to thread, "Subject" to subject)
        .filter { it.second.isNotEmpty() }
    val fields get() = (listOf("App" to name, "Via" to via, "To" to to, "From" to from.ifEmpty { embeddedFrom }) + lines)
        .filter { it.second.isNotEmpty() }

    // iOS DraftCards.targetKey folds even an account or thread correction on the same app and recipient.
    val target = listOf(name, to.ifEmpty { subject }).map { it.lowercase() }
    val alertLabel get() = "$to on $app" + (if (from.isEmpty()) "" else ", account $from") +
        (if (thread.isEmpty()) "" else ", thread $thread")
}

internal class ThreadLine(val from: String, val whenText: String, val body: String)
class CommunicationLink internal constructor(val host: String, val url: String)

internal class CardContent(
    val service: String = "",
    val from: String = "",
    val place: String = "",
    val workspace: String = "",
    val whenText: String = "",
    val title: String = "",
    val body: String = "",
    val note: String = "",
    val why: String = "",
    val severity: String = "",
    val badge: String = "",
    val facts: List<String> = emptyList(),
    val attachments: List<String> = emptyList(),
    val reactions: List<String> = emptyList(),
    val thread: List<ThreadLine> = emptyList(),
    val link: CommunicationLink? = null,
    val original: String = "",
    val before: String = "",
    val after: String = "",
)

/** Immutable, display-safe result. Attach to the assistant bubble, never the generic approval responder. */
class CommunicationCard internal constructor(
    val scope: CommunicationScope,
    val replyId: String,
    internal val source: String,
    val kind: CommunicationKind,
    val id: String,
    internal val revision: String,
    internal val content: CardContent,
    internal val destination: Destination?,
    internal val options: List<CommunicationChoice>,
    val expiresAtMillis: Long?,
    internal val restriction: String? = null,
    internal val prose: Boolean = false,
) {
    // Stable across a live call changing to its stored row. The eight-digit wire id is never a local key.
    val key: String = sha256(source)
    internal val address = communicationAddress(scope, key)
    internal val editKey = sha256(address + "\n" + scope.runtimeSessionId + "\n" + scope.generation + "\n" + revision)
    internal val dismissalKey = address + revision
    val title: String get() = content.title
    val service: String get() = content.service
    val isTextPreview: Boolean get() = prose

    internal fun matches(other: CommunicationCard) = scope == other.scope && source == other.source &&
        kind == other.kind && id == other.id && revision == other.revision && restriction == other.restriction &&
        expiresAtMillis == other.expiresAtMillis
}

internal class CardRecord(
    val card: CommunicationCard,
    val status: CommunicationStatus,
    val receipt: CommunicationReceipt? = null,
)

/** A whole chronological projection, including offscreen rows and any queue evidence. */
class CommunicationTranscript internal constructor(
    val scope: CommunicationScope,
    internal val rows: List<CardRecord>,
    internal val blocked: Boolean,
) {
    val cards: List<CommunicationCard> = rows.map { it.card }

    fun cardsFor(replyId: String): List<CommunicationCard> = cards.filter { it.replyId == replyId }

    fun status(card: CommunicationCard): CommunicationStatus? = rows.find { it.card === card }?.status
}

class CommunicationReceipt internal constructor(
    val id: String,
    internal val verb: String,
    val status: CommunicationStatus,
    val label: String,
    internal val reviewedBody: String = "",
)

/** The host can refresh this chat or record a redacted recovery marker. No message text is exposed here. */
class CommunicationOutcome internal constructor(
    val scope: CommunicationScope,
    val key: String,
    val inputId: String,
    val status: CommunicationStatus,
    val label: String,
)
