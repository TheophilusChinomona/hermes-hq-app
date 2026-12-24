package com.hqbot.android

import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal const val BUSY_SETTING = "sendWhileBusy"
internal const val COMPOSER_LAYOUT = "composerStyle"
internal const val GUIDANCE_STARTS = "conversationGuidanceV4"
internal const val GUIDE_TAG = "[Hermes HQ Auto]"

internal enum class ReplyMode(val wire: String, val title: String, val help: String) {
    AUTO("auto", "Auto", "Answer short questions here. A supported Hermes Bot can give longer requests to helpers and keep chatting."),
    STEER("steer", "Steer", "Try to guide the current reply with your text. If the Bot can’t take a correction, queue it."),
    QUEUE("queue", "Queue", "Wait until the current reply has finished.");

    fun available(claw: Boolean) = if (this == AUTO && claw) STEER else this
    companion object {
        fun read(raw: String?) = entries.singleOrNull { it.wire == raw }
        fun choices(claw: Boolean) = if (claw) listOf(STEER, QUEUE) else entries
    }
}

internal fun JSONObject.replyMode(claw: Boolean, draft: Draft? = null) =
    (draft?.mode ?: ReplyMode.read(text(BUSY_SETTING)) ?: ReplyMode.AUTO).available(claw)

private val specialText = Regex("""^(?:/|\[(?:card answer|voice chat|Hermes HQ Auto)]|<(?:card[-_]answer|voice[-_]chat)\b)""", RegexOption.IGNORE_CASE)

internal fun Draft.isConversationText() = !uncertain && !voice && quote.isBlank() && seed.isEmpty() &&
    files.isEmpty() && links.isEmpty() && text.isNotBlank() && !specialText.containsMatchIn(text.trim()) && !text.reservedReply()

internal fun ChatSnapshot.canCorrect(draft: Draft) = running && !held && questions.isEmpty() && queue.isEmpty() &&
    !thread.fresh && !thread.archived && runtime.isNotBlank() && draft.isConversationText()

internal data class ReplyTarget(val chat: String, val runtime: String, val profile: String, val generation: Long,
                                val admission: String, val subscription: String, val epoch: String) {
    companion object {
        fun forChat(snapshot: ChatSnapshot?, draft: Draft, mode: ReplyMode): ReplyTarget? {
            if (snapshot == null || mode == ReplyMode.QUEUE || !snapshot.canCorrect(draft) ||
                snapshot.generation <= 0 || !snapshot.modelSession) return null
            return ReplyTarget(snapshot.thread.key, snapshot.runtime, snapshot.thread.profile, snapshot.generation,
                snapshot.activeAdmission, snapshot.subscription, snapshot.replayEpoch)
        }
    }

    fun stillApplies(snapshot: ChatSnapshot?): Boolean = snapshot != null && snapshot.thread.key == chat &&
        snapshot.runtime == runtime && generation == snapshot.generation && snapshot.thread.profile == profile &&
        snapshot.subscription == subscription && snapshot.replayEpoch == epoch && snapshot.activeAdmission == admission &&
        snapshot.running && !snapshot.held && snapshot.questions.isEmpty() && snapshot.queue.isEmpty() &&
        snapshot.modelSession && !snapshot.thread.archived
}

internal enum class Correction { STEERED, SCHEDULED, REFUSED, CHANGED, UNKNOWN }

/** Redirect and steer have no idempotency key. Do not send another request on
 * a missing, malformed, stale, contradictory or lost acknowledgement. */
internal suspend fun correctCurrentReply(
    target: ReplyTarget, draft: Draft, attached: () -> ChatSnapshot?,
    request: suspend (String, JSONObject) -> JSONObject
): Correction {
    if (!draft.isConversationText()) return Correction.CHANGED
    val words = draft.text.trim()
    for (action in listOf("session.redirect", "session.steer")) {
        if (!target.stillApplies(attached())) return Correction.CHANGED
        val response = try {
            request(action, obj("session_id" to target.runtime, "execution_generation" to target.generation, "text" to words))
        } catch (e: CancellationException) {
            throw e
        } catch (e: GatewayError) {
            return if (e.code == -32601 && target.stillApplies(attached())) Correction.REFUSED else Correction.UNKNOWN
        } catch (_: Exception) {
            return Correction.UNKNOWN
        }
        val ref = response.optJSONObject("ref")
        val ack = response.opt("execution_generation")
        if (ack !is Int && ack !is Long || (ack as Number).toLong() != target.generation ||
            response.opt("text") != words || response.has("ref") && ref == null ||
            ref != null && (ref.has("session_id") && ref.opt("session_id") != target.runtime ||
                ref.has("profile_id") && ref.opt("profile_id") != target.profile)) return Correction.UNKNOWN
        val status = response.opt("status")
        if (status == "rejected" && response.opt("delivered") == false) continue
        if (status !in setOf("redirected", "queued") ||
            response.has("delivered") && response.opt("delivered") != true) return Correction.UNKNOWN
        return if (status == "queued" && action == "session.redirect") Correction.SCHEDULED else Correction.STEERED
    }
    return if (target.stillApplies(attached())) Correction.REFUSED else Correction.CHANGED
}

internal fun ChatSnapshot.acceptsGuidance(draft: Draft, mode: ReplyMode): Boolean =
    mode == ReplyMode.AUTO && modelSession && holdSupported && runtime.isNotBlank() && !thread.fresh &&
        !thread.archived && !held && questions.isEmpty() && queue.isEmpty() && draft.isConversationText()

internal fun guidancePrefix(guide: String, text: String, started: Boolean): String? {
    if (!guide.startsWith(GUIDE_TAG + "\n") || guide.isBlank()) return null
    val message = (if (started) GUIDE_TAG else guide.trimEnd()) + "\n\n" + text.trim()
    return message.takeIf { it.toByteArray().size <= 1_000_000 }
}

/** A deliberate retry reuses the same submission ID. Recreate the original
 * model-only text, including the first-turn prefix, or leave the draft alone. */
internal fun PendingSend.retryGuidance(guide: String, current: Draft): String? {
    if (!current.uncertain || guidanceHash.isEmpty() || current.input != id || current.text != draft.text ||
        !current.copy(uncertain = false).isConversationText()) return null
    return sequenceOf(true, false).mapNotNull { guidancePrefix(guide, current.text, it) }
        .firstOrNull { digest(it) == guidanceHash }
}

/** A queued admission can start before its RPC returns. Only a start for this
 * exact chat allows a future request to use the short tag. Neither text nor
 * admission ids are persisted. */
internal class GuidanceStarts {
    private val pending = linkedSetOf<Pair<String, String>>()
    private val starts = linkedSetOf<Pair<String, String>>()
    fun reset() { starts.clear(); pending.clear() }
    fun submit(key: String, receipt: Receipt): Boolean {
        if (receipt.status == "started" || receipt.status.isEmpty() && receipt.userRowId != null) return true
        if (receipt.status != "queued" || receipt.admission.isBlank()) return false
        val token = key to receipt.admission
        if (starts.remove(token)) return true
        pending.add(token)
        if (pending.size > 64) pending.remove(pending.first())
        return false
    }
    fun started(key: String, admission: String): Boolean {
        if (admission.isBlank()) return false
        val token = key to admission
        if (pending.remove(token)) return true
        starts.add(token)
        if (starts.size > 64) starts.remove(starts.first())
        return false
    }
}
