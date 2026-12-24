package com.hqbot.android

import androidx.compose.foundation.layout.*
import com.hqbot.android.compare.comparisonReceiptLabel
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/** The gateway may store a send's ID on the row or in its display metadata. */
internal fun JSONObject.sendIds(): List<String> {
    val meta = child("display_metadata")
    val joined = meta.optJSONArray("submission_ids")
    return (listOf(text("input_id"), text("submission_id"), meta.text("submission_id"), meta.text("input_id")) +
        (0 until (joined?.length() ?: 0)).map { joined?.opt(it) as? String ?: "" }).filter(String::isNotEmpty).distinct()
}

/** A write-ahead entry is evidence for one submission, never a job to transmit in the background. */
internal data class PendingSend(
    val thread: ThreadRef, val draft: Draft, val created: Long = timeNow(), val admission: String = "",
    val after: Long = 0, val guidanceHash: String = ""
) {
    val id get() = draft.input
    private val inputs get() = setOf(id, "hq-$id")
    fun json() = obj("chat" to thread.copy(preview = "").json(), "draft" to draft.json(),
        "created" to created, "admission" to admission, "after" to after, "guidanceHash" to guidanceHash)

    private fun sameInput(input: String, token: String): Boolean {
        if (input.isNotEmpty() && input !in inputs) return false
        if (admission.isNotEmpty() && token.isNotEmpty() && admission != token) return false
        return input in inputs || (admission.isNotEmpty() && admission == token)
    }

    fun matches(message: JSONObject): Boolean {
        if (message.text("role") != "user" || message.text("display_kind") in setOf("hidden", "internal") ||
            message.text("row_kind") == "compaction" || message.child("display_metadata").optBoolean("model_only") ||
            message.optBoolean("truncated") || message.optBoolean("archived") || message.optLong("row_id") <= 0) return false
        val sent = message.sendIds()
        // One row holds several IDs when the gateway joined queued sends into one turn.
        return sameInput(sent.find { it in inputs } ?: sent.firstOrNull().orEmpty(), message.text("admission_id"))
    }
    fun matches(snapshot: ChatSnapshot): Boolean = snapshot.thread.key == thread.key && (
        snapshot.rows.any { it.role == "user" && !it.partial && sameInput(it.inputId, it.admission) } ||
            snapshot.queue.any { !it.automatic && it.status in setOf("queued", "started") && sameInput(it.inputId, it.key) }
        )

    fun matchesReceipt(receipt: JSONObject): Boolean {
        val ref = receipt.child("ref")
        if (admission.isBlank() || receipt.text("admission_id") != admission || ref.text("session_id") != thread.sid ||
            ref.text("profile_id").let { it.isNotEmpty() && it != thread.profile }) return false
        return when (receipt.text("status")) {
            "queued", "started" -> true
            "terminal" -> receipt.text("outcome") !in nonDelivery
            else -> false
        }
    }
    companion object {
        val nonDelivery = setOf("cancelled", "canceled", "rejected", "expired", "superseded", "replaced")
        fun list(data: JSONObject?): List<PendingSend> = data?.rows("items").orEmpty().mapNotNull { row ->
            val thread = ThreadRef.parse(row.child("chat")) ?: return@mapNotNull null
            val draft = row.child("draft")
            if (draft.text("input").isEmpty() || thread.fresh || !draft.optBoolean("uncertain")) return@mapNotNull null
            PendingSend(thread, Draft.parse(draft), row.optLong("created"), row.text("admission"), row.optLong("after"), row.text("guidanceHash"))
        }.distinctBy(PendingSend::id)
        fun record(items: Collection<PendingSend>) = obj("items" to JSONArray(items.map(PendingSend::json)))
    }
}

/** A valid receipt or a stored input identity can confirm delivery. Text alone cannot disambiguate a second device. */
internal suspend fun HqApi.checkDelivery(pending: PendingSend): Boolean {
    if (pending.thread.profile != profile || pending.thread.fresh) throw statusError(409)
    val sid = pending.thread.sid
    if (pending.admission.isNotEmpty()) {
        try {
            if (pending.matchesReceipt(rpc("prompt.receipt", obj("session_id" to sid, "admission_id" to pending.admission)))) return true
        } catch (e: GatewayError) { if (e.code !in setOf(404, 405, 4000, 4001, -32601)) throw e }
    }
    var cursor: String? = null
    val seen = mutableSetOf<String>()
    repeat(25) {
        val response = rpc("session.transcript", obj("session_id" to sid, "order" to "latest", "limit" to 120, "cursor" to cursor))
        if (response.text("session_id") != sid || response.text("profile", "profile_id").let { it.isNotBlank() && it != profile })
            throw statusError(409)
        if (response.opt("available") == false || cursor != null && response.optBoolean("reset")) return false
        val rows = response.rows("rows")
        if (rows.any(pending::matches)) return true
        if (pending.after > 0 && rows.any { it.optLong("row_id") in 1..pending.after }) return false
        val next = response.text("next_cursor")
        if (next.isEmpty() || !seen.add(next)) return false
        cursor = next
    }
    return false
}

@Composable internal fun DeliveryReview(m: HqModel) {
    val entries = m.unconfirmed.values.sortedByDescending { it.created }
    var forget by remember { mutableStateOf<PendingSend?>(null) }
    var restore by remember { mutableStateOf<PendingSend?>(null) }
    if (entries.isEmpty()) {
        EmptyState("All caught up", "No messages need a delivery check.", "Back", m::back)
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item { LinkRow("Check the original chat before retrying.", detail = "HQ never resends these messages on its own.") }
        items(entries, key = { it.id }) { item ->
            val name = m.bots.find { it.key == item.thread.profile }?.let { m.styled(it).name }
            val live = m.threads.find { it.key == item.thread.key }
            val reviewing = m.reviewing[item.id] == true
            val posting = m.sending[item.thread.key] == true
            Section(listOfNotNull(name, item.thread.title).joinToString(" · "))
            SelectionContainer {
                Text((listOf(item.draft.text.comparisonReceiptLabel()) + item.draft.files.map(Picked::name) + item.draft.links).filter(String::isNotBlank).joinToString("\n"),
                    Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                if (m.engine != Engine.DEMO) TextButton({ m.checkPending(item) },
                    enabled = name != null && !reviewing && !posting && m.online) {
                    Text(if (reviewing) "Checking…" else "Check delivery")
                }
                TextButton({ m.open(live ?: item.thread) }, enabled = name != null && live?.archived != true) { Text("Open chat") }
            }
            Row(Modifier.padding(horizontal = 12.dp)) {
                if (!com.hqbot.android.compare.isComparisonDecision(item.draft.text)) {
                    TextButton({ restore = item }, enabled = name != null && !reviewing && !posting && live?.archived != true) { Text("Restore draft") }
                }
                TextButton({ forget = item }, enabled = !reviewing && !posting) { Text("Dismiss") }
            }
            HorizontalDivider()
        }
    }
    forget?.let { item ->
        Confirm("Dismiss this delivery check?", "Remove the saved recovery copy and matching draft on this device. This won’t cancel a request on the gateway.",
            "Dismiss", { forget = null }, true) { m.finishPending(item) }
    }
    restore?.let { item ->
        Confirm("Restore in the original chat?", "The saved message will open for review. An existing draft will be kept.",
            "Restore", { restore = null }) { m.restorePending(item) }
    }
}
