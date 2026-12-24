package com.hqbot.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
import com.hqbot.android.compare.*
import org.json.JSONObject

/** Raw calls are decoded once. Only a typed, display-safe option set remains in memory.
 * A tool result can veto its call, but can never introduce a new option. */
internal data class ComparisonOffer(
    val callId: String, val card: ComparisonCard, val images: ComparisonImages = ComparisonImages(),
)
internal fun JSONObject.comparisonTool() = ComparisonRoutes.forTool(text("name", "tool_name")
    .ifBlank { child("function").text("name") }) != null
internal fun JSONObject.callIdentity() = text("tool_call_id", "tool_id", "id")
internal fun JSONObject.comparisonVeto() = !publicBlock() || failedTool() || optBoolean("is_error") ||
    optBoolean("stopped") || optBoolean("toolFailed") || !isNull("outputRisk") || !isNull("output_risk") ||
    listOf("cancelled", "canceled", "aborted", "interrupted", "redacted", "truncated", "content_truncated",
        "compacted", "summarized", "archived", "partial", "read_only", "readonly").any { optBoolean(it) } ||
    listOf("status", "state").any {
        text(it).lowercase() in setOf("cancelled", "canceled", "aborted", "interrupted", "failed", "error", "rejected")
    } || listOf("display_kind", "row_kind").any { text(it) in setOf("summary", "compaction", "truncation") }

internal fun JSONObject.offer(key: String, created: Long, live: Boolean = false): ComparisonOffer? {
    val id = callIdentity()
    if (id.isEmpty() || comparisonVeto() || has("display_content") ||
        text("role").let { it.isNotEmpty() && it != "assistant" }) return null
    val names = listOf("id", "tool_call_id", "tool_id").mapNotNull { text(it).ifBlank { null } }.distinct()
    if (names.size != 1) return null
    val images = ComparisonImages()
    val card = parseComparisonCard("assistant", key, this, created.takeIf { it > 0 }, if (live) "running" else null, images)
        ?: return null
    return ComparisonOffer(id, card, images)
}

internal fun JSONObject.comparisonOffers(key: String, time: Long): List<ComparisonOffer> {
    if (comparisonVeto() || text("role").let { it.isNotEmpty() && it != "assistant" } ||
        text("display_kind") in setOf("summary", "truncation", "compaction") ||
        optBoolean("truncated") || optBoolean("redacted") || has("display_content")) return emptyList()
    if (!isNull("tool_calls") && !isNull("toolCalls")) return emptyList()
    val calls = rows("tool_calls").ifEmpty { rows("toolCalls") }
    if (calls.size > 24) return emptyList()
    val unique = calls.groupingBy { it.callIdentity() }.eachCount()
    return calls.mapNotNull { call ->
        if (unique[call.callIdentity()] != 1) null else call.offer(key, time)
    }
}

/** While a call is running its arguments are not a usable proposal. */
internal fun List<ComparisonOffer>.completed(): List<ComparisonOffer> = map { offer ->
    val card = offer.card
    if (card.running) offer.copy(card = ComparisonCard(card.key, card.route, card.content, false,
        card.shownAtMillis, card.expiresAtMillis)) else offer
}

internal fun List<Bubble>.comparisonHistory(results: List<JSONObject>): List<Bubble> {
    if (none { it.comparisons.isNotEmpty() }) return this
    val failures = results.filter { it.text("role", "type") in setOf("tool", "function") && it.comparisonVeto() }
        .mapTo(hashSetOf()) { it.callIdentity() }
    val occurrences = results.asSequence().filter { it.text("role", "type") == "assistant" }
        .flatMap { (it.rows("tool_calls") + it.rows("toolCalls")).asSequence() }
        .groupingBy { it.callIdentity() }.eachCount()
    return mapNotNull { row ->
        if (row.comparisons.isEmpty()) return@mapNotNull row
        val valid = row.comparisons.filter { it.callId !in failures && occurrences[it.callId] == 1 }
        if (row.text.isBlank() && row.media.isEmpty() && valid.isEmpty() && row.workOffers.isEmpty()) null
        else row.copy(comparisons = valid)
    }
}

internal fun ChatSnapshot.comparisonEvents(): List<ComparisonEvent> = buildList {
    for (row in rows) {
        if (row.failed || row.partial) continue
        if (row.role == "user") (row.comparisonReply ?: comparisonUserEvent(row.role, row.text))?.let { add(it) }
        if (row.role in setOf("assistant", "tool")) row.comparisons.forEach { add(it.card) }
        if (row.role == "assistant" && !row.commentary) add(ComparisonTurnFinished)
    }
    queue.filter { !it.automatic && it.status !in setOf("cancelled", "failed", "unknown") }
        .forEach { (it.comparisonReply ?: comparisonUserEvent("user", it.text))?.let { event -> add(event) } }
}

@Composable internal fun chatComparisons(m: HqModel, state: ChatSnapshot?): ComparisonSession? {
    val api = m.api ?: return null
    if (state == null || api is ClawGateway || api.profile != state.thread.profile || api.accountId != m.account?.key) return null
    val events = remember(state.rows, state.queue) {
        if (state.rows.none { it.comparisons.isNotEmpty() }) null else state.comparisonEvents()
    } ?: return null
    return key(api, state.runtime, state.subscription, state.replayEpoch, m.focused, m.switching, m.credentialsForm) {
        rememberComparisonSession(api, state.thread.key, events)
    }
}

internal fun Draft.withComparison(request: String): Draft? {
    if (uncertain || request.isBlank() || request.reservedReply() || ("\n\n" + text + "\n\n").contains("\n\n" + request + "\n\n")) return null
    return copy(text = if (text.isBlank()) request else text + "\n\n" + request)
}

@Composable internal fun InlineComparisons(m: HqModel, row: Bubble, owner: String, session: ComparisonSession) {
    val api = m.api ?: return
    for (offer in row.comparisons) key(offer.card.key) {
        val review = remember(offer, api, owner, row.key, m.accounts) {
            if (api.demo || offer.card.running) null else PhotoReview(offer.images, previewHosts(m.accounts)) {
                m.api === api && m.currentGateway(api) && m.online && m.selected?.key == owner &&
                    m.inForeground && m.nav.page == "conversation" && !m.switching && !m.credentialsForm &&
                    m.chat?.rows?.any { !it.partial && !it.failed && it.key == row.key && offer in it.comparisons } == true
            }
        }
        val chat = m.chat
        val append: (String) -> Boolean = { text ->
            val target = m.selected
            val previous = m.draft()
            if (m.api !== api || target == null || target.key != owner || target.profile != api.profile ||
                chat == null || chat.thread.key != owner || m.chat !== chat || target.archived || target.protected ||
                !m.currentGateway(api) || !m.focused || m.nav.page != "conversation" || m.switching ||
                m.credentialsForm || m.loading[owner] == true || m.sending[owner] == true || owner in m.transfers ||
                previous.uncertain || m.chat?.rows?.none {
                    !it.partial && !it.failed && it.key == row.key && offer in it.comparisons
                } != false) false
            else {
                val draft = previous.withComparison(text)
                if (draft == null) false else {
                    m.edit(draft)
                    m.draft() == draft
                }
            }
        }
        val context = androidx.compose.ui.platform.LocalContext.current
        val bot = m.bots.singleOrNull { it.key == api.profile }?.let { gatewayLabel(m.styled(it).name) }
        val account = m.account?.name?.let(::gatewayLabel).orEmpty()
        val excluded = remember(m.accounts) { previewHosts(m.accounts) }
        val ready = api is HermesGateway && chat != null && chat.thread.key == owner &&
            m.comparisonReady(api, chat, row.key, offer) && m.sending[owner] != true
        val sender = remember(ready, context, api, chat, session, row.key, offer, bot, account, excluded) {
            if (!ready || api !is HermesGateway || chat == null || bot.isNullOrBlank()) null
            else ComparisonSender(bot, joined(account, comparisonText(chat.thread.title.comparisonReceiptLabel(), 72)), excluded) { proposal, action, consent ->
                val confirmedAt = timeNow()
                if (consent != (action.approval != null) || !m.comparisonReady(api, chat, row.key, offer) ||
                    !proposal.allowedListing(previewHosts(m.accounts))) false
                else m.sendComparison(ComparisonSend(api, chat, row.key, offer, proposal, action, active = {
                    session.canAct && freshComparisonReview(confirmedAt, timeNow())
                }) { address ->
                    // The only browser exit. The original, revalidated page and explicit opt-in
                    // must survive both the submission and the read of its admitted user turn.
                    if (!consent || action.approval?.checkedAddress() != address) false
                    else runCatching {
                        context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(address))
                            .addCategory(android.content.Intent.CATEGORY_BROWSABLE))
                    }.isSuccess
                })
            }
        }
        CompositionLocalProvider(LocalPhotoReview provides review, LocalComparisonSender provides sender) {
            ComparisonChatCard(offer.card, session, onDraft = append, modifier = Modifier.padding(vertical = 6.dp))
            if (api is HermesGateway && api.authority && !api.readOnly && !m.readOnly &&
                row.needsStoredComparison() && chat != null && !chat.running && m.loading[owner] != true) {
                androidx.compose.material3.TextButton(onClick = {
                    if (m.api === api && m.currentGateway(api) && m.selected?.key == owner && m.chat === chat) m.refreshChat()
                }) { androidx.compose.material3.Text("Refresh to verify this card") }
            }
        }
    }
}

/** Server queue rows must keep their answer for the card but never offer the
 * protocol message to the generic Edit or Steer actions. */
internal fun Queued.withComparisonReceipt(): Queued {
    val receipt = comparisonReceipt(text) ?: return this
    return copy(text = receipt.label, comparisonReply = receipt.reply, controls = emptyList())
}
