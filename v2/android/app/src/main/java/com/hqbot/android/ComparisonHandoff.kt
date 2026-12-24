package com.hqbot.android

import com.hqbot.android.compare.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** A provider page is eligible once, only for the original admitted approval.
 * Neither a queue entry nor a local optimistic bubble proves delivery. */
internal fun approvedComparisonPage(
    chat: ChatSnapshot,
    account: String,
    callId: String,
    proposal: Proposal,
    action: ComparisonAction,
    input: String,
    receipt: Receipt,
    response: JSONObject,
    now: Long,
): ApprovalPage? {
    val page = action.approval ?: return null
    if (receipt.status != "started" || receipt.admission.isBlank() || input.isBlank() || account.isBlank() ||
        proposal.ask != Ask.ORDER || proposal.action() != action || proposal.card.route != ComparisonRoutes.ORDERS ||
        input != comparisonInput(account, chat, callId, proposal, action) ||
        !response.comparisonScopeMatches(chat, account) ||
        chat.generation < 0 || receipt.generation < chat.generation ||
        !response.comparisonReceiptMatches(chat, account, receipt) ||
        proposal.card.shownAtMillis?.let { it <= now } != true ||
        proposal.card.expiresAtMillis?.let { now < it } != true) return null
    val records = response.comparisonWindow(chat, callId, proposal.card, account) ?: return null
    val source = records.indexOfFirst { row ->
        row.text("role") == "assistant" && (row.rows("tool_calls") + row.rows("toolCalls")).any { it.callIdentity() == callId }
    }
    if (source < 0) return null
    val history = Bubble.history(obj("messages" to JSONArray(records)))
    val orders = history.flatMap { it.comparisons }.filter { it.card.route == ComparisonRoutes.ORDERS }
    val current = orders.singleOrNull { it.callId == callId } ?: return null
    if (orders.last() !== current || !proposal.card.sameAs(current.card) || current.card.running) return null
    val later = records.drop(source + 1)
    if (later.any { it.comparisonVeto() }) return null
    val answer = later.singleOrNull { it.text("role", "type") == "user" } ?: return null
    if (answer.text("role") != "user" || answer.publicMessage() != action.message ||
        listOf("text", "content").any { answer.has(it) && answer.opt(it) != action.message } ||
        listOf("attachments", "images").any { answer.has(it) && answer.optJSONArray(it)?.length() != 0 }) return null
    // The row must belong to our submission. Another device's identical words are insufficient.
    val rowId = answer.comparisonNumber("row_id") ?: return null
    val ids = listOf("submission_id", "input_id").filter { answer.has(it) }.map { answer.text(it) }
    if (rowId <= 0 || receipt.userRowId != null && rowId != receipt.userRowId ||
        ids.any { it !in setOf(input, "hq-$input") } ||
        answer.has("admission_id") && answer.opt("admission_id") != receipt.admission ||
        receipt.userRowId == null && ids.isEmpty() && answer.opt("admission_id") != receipt.admission) return null
    return page.takeIf { it.checkedAddress() != null }
}

private fun JSONObject.comparisonReceiptMatches(chat: ChatSnapshot, account: String, receipt: Receipt): Boolean {
    var revision: Long? = null
    for (source in comparisonSources()) {
        if (source.has("revision")) {
            val value = source.comparisonNumber("revision") ?: return false
            if (value < chat.revision || revision != null && revision != value) return false
            revision = value
        }
        if (source.has("execution_generation") && source.comparisonNumber("execution_generation") != receipt.generation)
            return false
        if (listOf("prompts", "open_requests", "queue", "queued").any {
                source.has(it) && source.optJSONArray(it)?.length() != 0
            }) return false
        if (!source.has("pending")) continue
        val pending = source.optJSONArray("pending") ?: return false
        if (pending.length() > 1) return false
        if (pending.length() == 1) {
            val entry = pending.optJSONObject(0) ?: return false
            if (!entry.belongsToComparison(chat, account) || entry.comparisonVeto() ||
                entry.opt("status") != "started" || entry.opt("admission_id") != receipt.admission ||
                entry.optBoolean("automation") || entry.optBoolean("steering")) return false
        }
    }
    return true
}

/** Claim the user gesture before suspending. A mismatched verification, lifecycle
 * change or rejected browser launch consumes it too. Only the reviewed page can open. */
internal class ComparisonHandoff(private val openPage: (String) -> Boolean) {
    private var consumed = false

    suspend fun attempt(
        reviewed: ApprovalPage,
        current: () -> Boolean,
        verify: suspend () -> ApprovalPage?,
    ): Boolean {
        if (consumed) return false
        consumed = true
        if (!current() || verify() != reviewed || !current()) return false
        val url = reviewed.checkedAddress() ?: return false
        return openPage(url)
    }
}

/** Always re-read the same stored call and its own admitted answer before leaving HQ.
 * A failed read leaves the request in chat. It never repeats the write or the intent. */
internal suspend fun HermesGateway.comparisonHandoff(
    chat: ChatSnapshot, callId: String, proposal: Proposal, action: ComparisonAction, input: String, receipt: Receipt,
): ApprovalPage? {
    if (!authority || readOnly || profile != chat.thread.profile || receipt.status != "started") return null
    return try {
        val response = rpc("session.transcript", obj("session_id" to chat.runtime, "order" to "latest", "limit" to 120))
        withContext(Dispatchers.Default) {
            approvedComparisonPage(chat, accountId, callId, proposal, action, input, receipt, response, timeNow())
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }
}
