package com.hqbot.android

import com.hqbot.android.compare.*
import org.json.JSONObject

/** A streaming tool key and a locally assigned time cannot identify a stored order. */
internal fun Bubble.needsStoredComparison() =
    role != "assistant" || rowId == null || rowId <= 0 || key != rowId.toString() || time <= 0

internal fun Proposal.allowedListing(excluded: Set<String>): Boolean {
    val item = card.content.items.singleOrNull { it.id == itemId } ?: return false
    if (ask == Ask.FOLLOW_UP) return action() != null
    return item.kind is Kind.Order || item.listing?.messageLine(excluded) != null
}

/** Use the same scope before presenting a commitment and again after the authenticated read. */
internal fun HqModel.comparisonReady(
    gateway: HermesGateway,
    reviewed: ChatSnapshot,
    rowKey: String,
    offer: ComparisonOffer,
    ownInput: String? = null,
): Boolean {
    val ref = reviewed.thread
    val source = reviewed.rows.singleOrNull { it.key == rowKey } ?: return false
    return api === gateway && gateway.authority && currentGateway(gateway) && !gateway.readOnly && !readOnly &&
        gateway.profile == ref.profile && gateway.accountId.isNotBlank() && selected?.key == ref.key &&
        selected?.let { !it.archived && !it.protected && !it.hidden } == true && chat === reviewed &&
        focused && nav.page == "conversation" && !credentialsForm && !changing && !switching &&
        !ref.fresh && !ref.protected && !ref.hidden && !ref.archived && reviewed.generation >= 0 &&
        reviewed.runtime.isNotBlank() && reviewed.questions.isEmpty() && reviewed.queue.isEmpty() &&
        !reviewed.running && !reviewed.held && reviewed.rows.none { it.partial } &&
        !source.needsStoredComparison() && !source.failed && !source.commentary && !source.missingResult &&
        source.comparisons.singleOrNull { it.callId == offer.callId } === offer &&
        reviewed.rows.sumOf { row -> row.comparisons.count { it.callId == offer.callId } } == 1 &&
        !offer.card.running && !draft().uncertain && loading[ref.key] != true &&
        ref.key !in transfers && ref.key !in deletingKeys &&
        unconfirmed.values.none { it.thread.key == ref.key && it.id != ownInput }
}

/** Stable across a double tap or a repeat on the same stored call. A new order occurrence,
 * another booking selection or an explicitly renewed purchase has its own claim. */
internal fun comparisonInput(
    account: String, chat: ChatSnapshot, callId: String, proposal: Proposal, action: ComparisonAction,
): String {
    val owner = listOf(account, chat.thread.profile, chat.thread.sid, proposal.ask.name, proposal.itemId)
    // The shopping protocol remembers each watch for the product across result cards.
    // Travel choices and reissued orders belong to one particular search or checkout.
    val fields = if (proposal.ask == Ask.PRICE || proposal.ask == Ask.STOCK) owner
        else owner + listOf(callId, proposal.card.key, proposal.confirmedPrevious?.id.orEmpty(),
            proposal.priorPurchases.toString(), action.message)
    return "card-" + digest(fields.joinToString("") { "${it.length}:$it" }).take(32)
}

internal fun JSONObject.comparisonScopeMatches(chat: ChatSnapshot, account: String? = null): Boolean {
    if (opt("session_id") != chat.runtime || chat.runtime.isBlank() || chat.thread.fresh ||
        chat.thread.archived || chat.thread.hidden || chat.thread.protected ||
        has("display_messages") ||
        listOf("info", "ref").any { has(it) && optJSONObject(it) == null }) return false
    return comparisonSources().all { source ->
        !source.comparisonVeto() &&
            listOf("ok", "available").all { !source.has(it) || source.opt(it) == true } &&
            listOf("reset", "archived", "hidden", "read_only", "readonly", "queue_held", "truncated", "redacted")
            .none { source.has(it) && source.opt(it) != false } &&
            source.belongsToComparison(chat, account)
    }
}

/** Gateways may include the same state in the envelope, session info or reference.
 * A stale inner state cannot be made current by a newer outer envelope. */
internal fun JSONObject.comparisonSources() = listOfNotNull(this, optJSONObject("info"), optJSONObject("ref"))

internal fun JSONObject.comparisonNumber(name: String): Long? =
    opt(name)?.toString()?.toLongOrNull()?.takeIf { it in 0..9_007_199_254_740_991L }

internal fun JSONObject.belongsToComparison(chat: ChatSnapshot, account: String?): Boolean =
    (!has("account_id") || account != null && opt("account_id") == account) &&
        listOf("profile", "profile_id", "profile_name").none { has(it) && opt(it) != chat.thread.profile } &&
        (!has("session_id") || opt("session_id") == chat.runtime || opt("session_id") == chat.thread.sid) &&
        (!has("stored_session_id") || opt("stored_session_id") == chat.thread.sid) &&
        (!has("subscription_id") || opt("subscription_id") == chat.subscription) &&
        (!has("replay_epoch") || opt("replay_epoch") == chat.replayEpoch)

/** Treat a malformed or incomplete decision window as unknown, never as an empty queue.
 * Check aliases and raw rows before filtering failed or private content out of the UI. */
internal fun JSONObject.comparisonWindow(
    chat: ChatSnapshot, callId: String, card: ComparisonCard, account: String?,
): List<JSONObject>? {
    val rows = optJSONArray("rows") ?: return null
    if (rows.length() !in 1..120 || callId.isBlank()) return null
    val records = rows.objects()
    if (records.size != rows.length()) return null
    var source = -1
    var last = 0L
    for ((index, row) in records.withIndex()) {
        if (row.has("row_id")) {
            val number = row.comparisonNumber("row_id") ?: return null
            if (number <= last) return null
            last = number
        }
        val role = row.text("role", "type")
        if (role == "assistant") {
            val keys = listOf("tool_calls", "toolCalls").filterNot { row.isNull(it) }
            if (keys.size > 1) return null
            val calls = keys.singleOrNull()?.let { key ->
                val array = row.optJSONArray(key) ?: return null
                array.objects().takeIf { it.size == array.length() && it.size <= 24 } ?: return null
            }.orEmpty()
            for (call in calls) {
                if (listOf("tool_call_id", "tool_id", "id").any { call.text(it) == callId }) {
                    if (source >= 0 || role != row.text("role") || !row.has("row_id") || row.comparisonVeto() ||
                        row.text("phase", "channel") == "commentary" || row.has("display_content") ||
                        !call.belongsToComparison(chat, account) || call.comparisonVeto() ||
                        call.optBoolean("pending") || call.optBoolean("running")) return null
                    source = index
                } else if (source >= 0 && card.route == ComparisonRoutes.ORDERS &&
                    listOf(call.text("name"), call.text("tool_name"), call.child("function").text("name"),
                        call.child("input").text("name")).any { it == "order_card" || it == "tool_call" }) {
                    // Even an unreadable newer checkout invalidates the older amount.
                    return null
                }
            }
        }
        if (source >= 0) {
            if (!row.belongsToComparison(chat, account) ||
                row.optBoolean("truncated") || row.optBoolean("redacted") || row.optBoolean("partial") ||
                row.text("row_kind", "display_kind") in setOf("summary", "truncation", "compaction")) return null
            if (role == "user" && (!row.has("row_id") || row.comparisonVeto() || row.has("display_content") ||
                    row.has("text") && row.has("content") && row.opt("text") != row.opt("content") ||
                    row.optBoolean("pending") || row.optBoolean("automation") ||
                    listOf("status", "delivery").any {
                        row.text(it).lowercase() in setOf("pending", "queued", "unknown", "sending", "failed", "rejected", "cancelled")
                    })) return null
            if (role in setOf("tool", "function") &&
                listOf("tool_call_id", "tool_id", "id").any { row.text(it) == callId } &&
                (row.comparisonVeto() || row.optBoolean("pending") || row.optBoolean("running"))) return null
        }
    }
    return records.takeIf { source >= 0 }
}

internal fun JSONObject.permitsComparison(chat: ChatSnapshot, proposal: Proposal, now: Long): Boolean {
    if (chat.generation < 0 || chat.running || chat.held || chat.questions.isNotEmpty() || chat.queue.isNotEmpty() ||
        proposal.card.shownAtMillis?.let { it <= now } != true || proposal.card.running) return false
    if (comparisonSources().any { source ->
            source.has("running") && source.opt("running") != false ||
                source.has("execution_generation") && source.comparisonNumber("execution_generation") != chat.generation ||
                source.has("revision") && source.comparisonNumber("revision") != chat.revision ||
                listOf("pending", "prompts", "open_requests", "queue", "queued").any {
                    source.has(it) && source.optJSONArray(it)?.length() != 0
                }
        }) return false
    return true
}

internal fun HqModel.holdsComparisonOrder(reviewed: ChatSnapshot, offer: ComparisonOffer, receipt: Receipt): Boolean {
    val latest = chat ?: return false
    if (changing || selected?.let { it.archived || it.protected || it.hidden } != false ||
        latest.thread.key != reviewed.thread.key || latest.replayEpoch != reviewed.replayEpoch ||
        latest.runtime != reviewed.runtime || latest.subscription != reviewed.subscription ||
        latest.activeAdmission.isNotEmpty() && latest.activeAdmission != receipt.admission ||
        latest.thread.protected || latest.thread.hidden || latest.thread.archived ||
        latest.held || latest.queue.isNotEmpty() || latest.questions.isNotEmpty() ||
        receipt.generation >= 0 && receipt.generation != latest.generation) return false
    val orders = latest.rows.filterNot { it.partial || it.failed }.flatMap { it.comparisons }
        .filter { it.card.route == ComparisonRoutes.ORDERS }
    return orders.lastOrNull()?.card?.sameAs(offer.card) == true && orders.count { it.callId == offer.callId } == 1
}
