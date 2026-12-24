package com.hqbot.android

import com.hqbot.android.realtime.RealtimeChat
import com.hqbot.android.realtime.RealtimeIssue
import com.hqbot.android.realtime.RealtimeResult
import com.hqbot.android.realtime.delegationWords
import org.json.JSONObject

/** Captured on Start. Reconnect obtains a new scope and never adopts a pending turn. */
internal fun HqModel.realtimeChat(source: MobileGateway, key: String): RealtimeChat? {
    val initial = chat?.takeIf { it.thread.key == key } ?: return null
    return RealtimeChatHost(this, source, initial)
}

internal fun ChatSnapshot.sameRealtimeSession(other: ChatSnapshot): Boolean =
    thread.profile == other.thread.profile && thread.sid == other.thread.sid && runtime.isNotBlank() &&
        runtime == other.runtime && subscription == other.subscription && replayEpoch == other.replayEpoch

internal fun ChatSnapshot.sameRealtimeTurn(other: ChatSnapshot): Boolean =
    sameRealtimeSession(other) && generation == other.generation && revision == other.revision &&
        activeAdmission == other.activeAdmission && model == other.model && rows == other.rows

/** Re-read the model on Main, including after the coordinator journals the send.
 * A background standard-call grant never grants a GPT-Live send. */
private fun HqModel.realtimeIssue(
    source: MobileGateway, original: ChatSnapshot, sendingTurn: RealtimeDelivery? = null
): RealtimeIssue? {
    val key = original.thread.key
    val active = chat ?: return RealtimeIssue.Changed
    val ref = selected ?: return RealtimeIssue.Changed
    if (!focused || nav.page != "call" || switching || credentialsForm || pendingExit != null ||
        pendingPicker != null || share != null || memoFor != null || activeMemo != null || dictating) return RealtimeIssue.Away
    if (api !== source || !currentGateway(source) || bot?.key != source.profile ||
        source.profile != original.thread.profile || source.demo != (engine == Engine.DEMO) ||
        source !is HermesGateway && source !is DemoGateway || source.readOnly || readOnly || ref.key != key ||
        ref.fresh || !ref.supportsVoice(bot) || !active.sameRealtimeSession(original) ||
        loading[key] == true || changing || key in transfers || key in deletingKeys ||
        drafts[key]?.uncertain == true) return RealtimeIssue.Changed
    if (active.questions.isNotEmpty() || activeQuestion != null) return RealtimeIssue.ReviewChat
    if (active.voiceBlocked(bot) || realtimeTurn !== sendingTurn) return RealtimeIssue.Changed
    if (unconfirmed.values.any { it.thread.key == key && (it.id != sendingTurn?.draft?.input ||
            sending[key] != true) }) return RealtimeIssue.Delivery
    if (sendingTurn == null && (active.running || active.rows.any { it.partial } || sending[key] == true ||
            !active.sameRealtimeTurn(original))) return RealtimeIssue.Changed
    return sendingTurn?.reply?.problem
}

private class RealtimeChatHost(
    private val model: HqModel,
    private val source: MobileGateway,
    private var anchor: ChatSnapshot
) : RealtimeChat {
    private var pending: RealtimeDelivery? = null
    private var closed = false

    override fun issue() = if (closed) RealtimeIssue.Away else model.realtimeIssue(source, anchor, pending)

    override fun submit(words: String, stillHere: () -> Boolean) {
        check(pending == null && issue() == null && stillHere() && delegationWords(words) == words)
        val reviewed = requireNotNull(model.chat)
        // A separate input id keeps files, quoted text, uncertainty and follow-up mode
        // in the local composer out of this message and out of its delivery receipt.
        val turn = RealtimeDelivery(source, reviewed, Draft(text = words, voice = true), stillHere)
        pending = turn
        model.realtimeTurn = turn
        model.send(turn.draft)
    }

    override fun result(): RealtimeResult {
        val turn = pending ?: return RealtimeResult.Stopped(RealtimeIssue.Changed)
        issue()?.let { return RealtimeResult.Stopped(it) }
        val current = model.chat ?: return RealtimeResult.Stopped(RealtimeIssue.Changed)
        if (model.sending[current.thread.key] == true) return RealtimeResult.Waiting
        val reply = turn.reply.result(current, model.bot)
        if (reply is RealtimeResult.Answer || reply == RealtimeResult.NoSpeech) {
            anchor = current
            release()
        }
        return reply
    }

    private fun release() {
        val turn = pending ?: return
        turn.cancel()
        if (model.realtimeTurn === turn) model.realtimeTurn = null
        pending = null
    }

    override fun detach() {
        closed = true
        release()
    }
}

/** One foreground approval. A cancelled or replaced call can never authorize
 * a submission still waiting on the store dispatcher, even on the same chat. */
internal class RealtimeDelivery(
    private val source: MobileGateway,
    private val original: ChatSnapshot,
    val draft: Draft,
    private var stillHere: (() -> Boolean)?
) {
    val reply = RealtimeChatReply(original, draft, source.demo)
    private var verified = false
    private var runId = ""

    fun verify(model: HqModel, gateway: MobileGateway, latest: ChatSnapshot, candidate: Draft) {
        if (verified || stillHere?.invoke() != true || gateway !== source || model.chat !== latest ||
            !latest.sameRealtimeTurn(original) || latest.running || candidate != draft ||
            model.sending[original.thread.key] != true || model.unconfirmed[draft.input]?.thread?.key != original.thread.key ||
            model.realtimeIssue(source, original, this) != null) {
            throw GatewayError("The call changed. Nothing was sent.")
        }
        verified = true
    }

    fun bind(params: JSONObject) {
        check(verified && stillHere?.invoke() == true)
        verified = false
        bindRealtimeSurface(params, original, draft)
    }

    fun received(receipt: JSONObject) {
        check(realtimeReceiptMatches(receipt, original, draft))
        runId = receipt.text("run_id")
    }

    fun admitted(value: Receipt) = reply.admitted(value.copy(runId = runId))

    fun cancel() { stillHere = null }
}

internal fun realtimeReceiptMatches(receipt: JSONObject, chat: ChatSnapshot, draft: Draft): Boolean {
    if (listOf("ok", "success", "delivered").any { receipt.has(it) && receipt.opt(it) != true } ||
        receipt.failedTool() || receipt.text("outcome").lowercase() in realtimeNonDelivery ||
        receipt.text("status").lowercase() in realtimeNonDelivery ||
        listOf("run_id", "admission_id").any { !receipt.isNull(it) && receipt.opt(it) !is String } ||
        receipt.has("ref") && receipt.optJSONObject("ref") == null) return false
    for (row in listOf(receipt, receipt.child("ref"))) {
        if (listOf("profile", "profile_id", "profile_name").any { !row.isNull(it) && row.opt(it) != chat.thread.profile } ||
            !row.isNull("stored_session_id") && row.opt("stored_session_id") != chat.thread.sid ||
            !row.isNull("session_id") && row.opt("session_id") != chat.runtime && row.opt("session_id") != chat.thread.sid ||
            listOf("input_id", "submission_id").any {
                !row.isNull(it) && row.opt(it) != draft.input && row.opt(it) != "hq-" + draft.input
            }) return false
    }
    return true
}

internal val realtimeNonDelivery = PendingSend.nonDelivery + setOf(
    "failed", "failure", "error", "invalid", "interrupted", "incomplete", "steered", "aborted", "timeout", "timed_out"
)

private val liveFields = setOf("session_id", "text", "voice_turn", "submission_id", "surface", "model_override")

/** Keep the gateway's normal submission ID, model choice and voice_turn flag.
 * Only the reviewed message is shared. No hidden instructions, provider text,
 * previous chat rows or local composer data are injected into voice_context. */
internal fun bindRealtimeSurface(params: JSONObject, chat: ChatSnapshot, draft: Draft) {
    check(draft.voice && delegationWords(draft.text) == draft.text &&
        params.opt("session_id") == chat.runtime && params.opt("text") == draft.text &&
        params.opt("voice_turn") == true && params.keys().asSequence().all { it in liveFields } &&
        (!params.has("surface") || params.opt("surface") == "voice") &&
        (!params.has("submission_id") || params.opt("submission_id") == "hq-" + draft.input))
    params.put("surface", "voice-live")
    params.put("voice_context", "")
}
