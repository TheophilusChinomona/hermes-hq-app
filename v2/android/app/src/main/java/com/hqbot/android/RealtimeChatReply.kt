package com.hqbot.android

import com.hqbot.android.realtime.RealtimeIssue
import com.hqbot.android.realtime.RealtimeResult
import com.hqbot.android.realtime.spokenResult

/**
 * Join a submission receipt with the live chat reducer's completion, in either
 * order. A snapshot alone cannot distinguish history, an interrupted partial
 * answer, a failed turn and a successful reply. Never use raw event text.
 */
internal class RealtimeChatReply(
    private val original: ChatSnapshot,
    private val draft: Draft,
    private val demo: Boolean
) {
    private val input = "hq-" + draft.input
    private var receipt: Receipt? = null
    private var admission = ""
    private var generation = -1L
    private var run = ""
    private var matchingInput = false
    private var afterReceiptStream = false
    private var completed = false
    private var answer: Bubble? = null
    var problem: RealtimeIssue? = null
        private set

    private fun stop(issue: RealtimeIssue = RealtimeIssue.Changed) {
        if (problem == null) problem = issue
        answer = null
    }

    fun gap(chat: ChatSnapshot) {
        if (chat.thread.key == original.thread.key) stop()
    }

    fun admitted(value: Receipt) {
        if (receipt != null || value.status !in setOf("started", "terminal", "streaming", "") ||
            !demo && value.admission.isBlank() && value.userRowId == null && value.runId.isBlank()) {
            return stop(RealtimeIssue.Delivery)
        }
        receipt = value
        checkBinding()
    }

    private fun checkBinding() {
        val accepted = receipt ?: return
        if (accepted.generation >= 0 && (accepted.generation < original.generation ||
                generation >= 0 && accepted.generation != generation) ||
            accepted.runId.isNotEmpty() && run.isNotEmpty() && accepted.runId != run ||
            accepted.admission.isNotEmpty() && admission.isNotEmpty() && accepted.admission != admission) stop()
    }

    fun event(before: ChatSnapshot, after: ChatSnapshot, event: GatewayEvent) {
        if (problem != null || before.thread.key != original.thread.key || before === after) return
        if (!before.sameRealtimeSession(original) || !after.sameRealtimeSession(original) ||
            event.session != original.runtime && event.session != original.thread.sid ||
            event.replayed || event.name == "session.replay_gap") return stop()
        if (after.questions.isNotEmpty() || before.questions.isNotEmpty() ||
            event.name in promptEvents) return stop(RealtimeIssue.ReviewChat)
        if (after.held || after.queue.isNotEmpty()) return stop()
        if (event.name in failedEvents) return stop(RealtimeIssue.NoReply)
        if (event.name !in replyEvents) return
        val data = event.payload
        if (completed && event.name != "turn.complete" || event.sequence > 0 && event.sequence <= original.sequence ||
            listOf("profile", "profile_id", "profile_name").any { !data.isNull(it) && data.opt(it) != original.thread.profile } ||
            !data.isNull("stored_session_id") && data.opt("stored_session_id") != original.thread.sid ||
            !data.isNull("session_id") && data.opt("session_id") != event.session ||
            !data.isNull("subscription_id") && data.opt("subscription_id") != original.subscription ||
            !data.isNull("replay_epoch") && data.opt("replay_epoch") != original.replayEpoch) return stop()
        if (!data.isNull("execution_generation")) {
            val number = data.opt("execution_generation")
            if (number !is Int && number !is Long || (number as Number).toLong() != after.generation ||
                after.generation < original.generation || generation >= 0 && generation != after.generation) return stop()
            generation = after.generation
        }
        for (field in listOf("input_id", "submission_id")) {
            if (data.isNull(field)) continue
            if (data.opt(field) != input && data.opt(field) != draft.input) return stop()
            matchingInput = true
        }
        if (!data.isNull("admission_id")) {
            val id = data.opt("admission_id")
            if (id !is String || id.isBlank() || admission.isNotEmpty() && id != admission) return stop()
            admission = id
        }
        if (!data.isNull("run_id")) {
            val id = data.opt("run_id")
            if (id !is String || id.isBlank() || run.isNotEmpty() && id != run) return stop()
            run = id
        }
        checkBinding()
        if (problem != null) return
        val owner = receipt?.admission.orEmpty().ifEmpty { admission }
        if (owner.isNotEmpty() && (before.running && before.activeAdmission.isNotEmpty() && before.activeAdmission != owner ||
                after.activeAdmission.isNotEmpty() && after.activeAdmission != owner)) return stop()
        if (data.failedTool() || data.text("status").lowercase() in realtimeNonDelivery ||
            data.text("outcome").lowercase() in realtimeNonDelivery || data.optBoolean("is_error") ||
            listOf("ok", "success").any { data.has(it) && data.opt(it) != true }) return stop(RealtimeIssue.NoReply)
        if (event.name == "turn.complete") {
            // The reducer can settle a partial row here. That does not make it speakable.
            completed = true
            return
        }
        if (event.name != "message.complete") {
            // Older gateways send no identity on individual deltas. Require a new
            // sequenced stream *after* the receipt and its exact local user row.
            if (event.name in streamEvents && event.sequence > original.sequence && data.publicBlock() &&
                after.stream?.let { it !== before.stream && !it.incomplete && !it.sealed && it.source.isNotBlank() } == true &&
                receipt?.userRowId != null && before.rows.lastOrNull { it.role == "user" }?.inputId == input) {
                afterReceiptStream = true
            }
            return
        }
        if (after.running || before.alreadyCompleted(data)) return stop()
        completed = true
        if (!data.publicBlock() || !data.isNull("role") && data.opt("role") != "assistant" ||
            nonSpokenFlags.any { data.optBoolean(it) } || !data.isNull("function_call") ||
            listOf("tool_calls", "attachments", "attachment_refs").any {
                !data.isNull(it) && data.optJSONArray(it)?.length() != 0
            } ||
            listOf("display_kind", "row_kind", "phase", "channel").any {
                data.text(it).trim().lowercase() in nonSpokenKinds
            }) return
        val row = completedRunVisible(before, after, event) ?: return
        if (original.rows.any { it.key == row.key || row.rowId != null && it.rowId == row.rowId }) return stop()
        if (!row.readableAloud || row.decisionDemo != null || row.suggestionDemo || row.outputClipped ||
            row.screenshot != null || row.media.isNotEmpty()) return
        answer = row
    }

    fun result(chat: ChatSnapshot, bot: Bot? = null): RealtimeResult {
        problem?.let { return RealtimeResult.Stopped(it) }
        val accepted = receipt ?: return RealtimeResult.Stopped(RealtimeIssue.Delivery)
        if (chat.questions.isNotEmpty()) return RealtimeResult.Stopped(RealtimeIssue.ReviewChat)
        if (!chat.sameRealtimeSession(original) || chat.voiceBlocked(bot) ||
            accepted.generation >= 0 && accepted.generation != chat.generation ||
            generation >= 0 && generation != chat.generation ||
            chat.activeAdmission.isNotBlank() && accepted.admission.isNotBlank() &&
                chat.activeAdmission != accepted.admission) return RealtimeResult.Stopped(RealtimeIssue.Changed)
        val user = chat.rows.lastOrNull { it.role == "user" }
        if (user == null || user.inputId != input || user.text != draft.text || user.failed ||
            user.partial || accepted.admission.isNotBlank() && user.admission != accepted.admission ||
            accepted.userRowId != null && user.rowId != accepted.userRowId) {
            return RealtimeResult.Stopped(RealtimeIssue.Changed)
        }
        if (!completed) return if (accepted.status == "terminal" && !chat.running) RealtimeResult.NoSpeech
            else RealtimeResult.Waiting
        if (chat.running) return RealtimeResult.Stopped(RealtimeIssue.Changed)
        val row = answer ?: return RealtimeResult.NoSpeech
        val bound = demo || matchingInput || admission.isNotBlank() && admission == accepted.admission ||
            run.isNotBlank() && run == accepted.runId ||
            generation > original.generation && generation == accepted.generation ||
            afterReceiptStream && accepted.admission.isBlank() && accepted.runId.isBlank() &&
                admission.isBlank() && chat.sequence > original.sequence
        if (!bound || chat.rows.lastOrNull { it.role == "assistant" && !it.commentary } !== row ||
            chat.rows.indexOfLast { it === user } >= chat.rows.indexOfLast { it === row } ||
            accepted.userRowId != null && row.rowId != null && row.rowId <= accepted.userRowId) {
            return RealtimeResult.Stopped(RealtimeIssue.Changed)
        }
        return spokenResult(row.text)
    }

    private companion object {
        val promptEvents = setOf("approval.request", "approval.pending", "clarify.request", "secret.request", "sudo.request")
        val failedEvents = setOf("turn.interrupted", "turn.error", "error")
        val nonSpokenKinds = setOf("commentary", "internal", "hidden", "analysis", "reasoning", "thinking",
            "compaction", "summary", "tool", "tool_result", "plugin_card", "approval", "system", "error",
            "command", "truncation", "voice_memo")
        val nonSpokenFlags = setOf("protected_turn", "truncated", "redacted", "content_truncated", "summarized",
            "compacted", "interrupted", "partial", "pending", "is_command")
        val streamEvents = setOf("message.delta", "message.replace")
        val replyEvents = streamEvents + setOf("turn.started", "message.start", "message.interim", "message.complete", "turn.complete")
    }
}
