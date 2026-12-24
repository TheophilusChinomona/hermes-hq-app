package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** Turn changes always name a durable user row. A visible index or the previous
 * assistant message is never a valid deletion boundary. */
internal enum class RevisionKind(val label: String) {
    EDIT("Edit message"), REGENERATE("Regenerate reply"), REWIND("Rewind to here"), RERUN("Rewind and rerun")
}

internal enum class RevisionProtocol { CANONICAL, MOBILE, SAMPLE }

internal fun MobileGateway.revisionProtocol(): RevisionProtocol? = when (this) {
    is HermesGateway -> if (authority) RevisionProtocol.CANONICAL else RevisionProtocol.MOBILE
    is DemoGateway -> RevisionProtocol.SAMPLE
    else -> null
}

internal fun JSONObject.projectedTurn() =
    listOf("protected_turn", "truncated", "content_truncated", "summarized", "redacted", "compacted",
        "interrupted", "voice_turn", "partial", "pending", "is_command").any { optBoolean(it) } ||
        text("row_kind", "display_kind") in setOf("command", "compaction", "summary", "truncation", "voice_memo") ||
        !isNull("display_content") || (optJSONArray("attachment_refs")?.length() ?: 0) > 0 ||
        (optJSONArray("attachments")?.length() ?: 0) > 0 ||
        optJSONArray("content")?.objects()?.any { it.text("type") !in setOf("", "text", "input_text", "output_text") } == true

internal val ChatSnapshot.idleForRevision: Boolean get() =
    !thread.fresh && runtime.isNotBlank() && !thread.archived && !thread.protected && !thread.hidden &&
        thread.origin == null && !running && !held && questions.isEmpty() && queue.isEmpty() && rows.none { it.partial }

private const val CHANGED_TURN = "The conversation changed. Refresh it and review the message again."

internal data class TurnPlan(
    val chat: ChatSnapshot, val kind: RevisionKind, val protocol: RevisionProtocol, val start: Int
) {
    val prompt get() = chat.rows[start]
    val removed get() = chat.rows.drop(start).count { it.role == "user" || it.role == "assistant" }
    val replaces get() = kind != RevisionKind.REWIND
    fun words(edited: String): String = when (kind) {
        RevisionKind.EDIT -> edited.trim().takeIf { it.isNotEmpty() && it != prompt.text.trim() && it.length <= 64_000 }
            ?: throw GatewayError("Change the message before sending.")
        RevisionKind.REGENERATE, RevisionKind.RERUN -> prompt.text
        RevisionKind.REWIND -> ""
    }.also(::ensureOrdinaryMessage)

    fun validFor(active: ChatSnapshot): Boolean = active.idleForRevision &&
        active.thread.key == chat.thread.key && active.runtime == chat.runtime &&
        active.generation == chat.generation && active.revision == chat.revision &&
        active.rows == chat.rows && active.older == chat.older

    fun cut(): ChatSnapshot {
        val kept = chat.rows.take(start)
        return chat.copy(thread = chat.thread.copy(preview = kept.lastOrNull { it.role in listOf("user", "assistant") }?.text.orEmpty()),
            rows = kept, revision = -1, activeAdmission = "")
    }

    companion object {
        fun from(chat: ChatSnapshot, selected: Bubble, kind: RevisionKind, protocol: RevisionProtocol): TurnPlan? {
            val sample = protocol == RevisionProtocol.SAMPLE
            if (!chat.idleForRevision || selected.failed || selected.partial || selected.protectedTurn ||
                kind == RevisionKind.REWIND && protocol == RevisionProtocol.MOBILE ||
                kind == RevisionKind.RERUN && protocol != RevisionProtocol.MOBILE ||
                protocol == RevisionProtocol.CANONICAL && (chat.revision < 0 || chat.generation < 0)) return null
            val index = chat.rows.indexOf(selected)
            if (index < 0 || chat.rows.count { it.key == selected.key } != 1) return null
            val start = if (kind == RevisionKind.REGENERATE) {
                if (selected.role != "assistant" || chat.rows.drop(index + 1).any { it.role in listOf("assistant", "user") }) return null
                chat.rows.take(index).indexOfLast { it.role == "user" }
            } else index
            val target = chat.rows.getOrNull(start) ?: return null
            if (target.role != "user" || target.failed || target.partial || target.protectedTurn ||
                !sample && (target.rowId == null || target.rowId <= 0 || chat.rows.count { it.rowId == target.rowId } != 1)) return null
            if (kind != RevisionKind.REWIND && (target.text.isBlank() || target.media.isNotEmpty() ||
                target.quote.isNotBlank() || target.text.trimStart().startsWith("/") || target.text.length > 64_000)) return null
            return TurnPlan(chat, kind, protocol, start)
        }
    }
}

internal data class ChangedHead(val runtime: String, val revision: Long, val generation: Long) {
    fun matches(plan: TurnPlan, fresh: ChatSnapshot): Boolean =
        fresh.thread.key == plan.chat.thread.key && fresh.runtime == runtime && fresh.revision == revision &&
            fresh.generation == generation && fresh.idleForRevision &&
            fresh.rows.none { it.rowId == plan.prompt.rowId } &&
            fresh.rows.lastOrNull { it.role == "user" || it.role == "assistant" }?.let { tail ->
                val before = plan.chat.rows.take(plan.start).lastOrNull { it.role == "user" || it.role == "assistant" }
                if (before != null) tail.role == before.role && tail.text == before.text
                else plan.chat.older != null
            } != false && (fresh.rows.isNotEmpty() || plan.start == 0)
}

/** A confirmed cut can succeed even if the replacement later fails. Check both the
 * mutation receipt and a new snapshot before permitting the separate prompt. */
internal suspend fun HqApi.cutReviewedTurn(plan: TurnPlan, valid: () -> Boolean): ChangedHead {
    if (plan.protocol != RevisionProtocol.CANONICAL || profile != plan.chat.thread.profile || !valid())
        throw GatewayError(CHANGED_TURN)
    val before = plan.chat
    val current = rpc("session.resume", obj("session_id" to before.thread.sid, "omit_messages" to true))
    val fence = Revision(id(), before.revision, before.generation)
    val params = historyChange(before, current, HistoryAction.REWIND, plan.prompt, fence)
    if (!valid()) throw GatewayError(CHANGED_TURN)
    val result = rpc("session.mutate", params)
    val revision = result.optLong("revision", -1)
    val generation = result.optLong("execution_generation", before.generation)
    if (result.text("session_id") != before.runtime || result.text("operation") !in setOf("", "rewind") ||
        result.opt("ok") == false || result.has("error") && !result.isNull("error") ||
        revision <= before.revision || generation < before.generation) throw GatewayError(CHANGED_TURN)
    return ChangedHead(before.runtime, revision, generation)
}

internal fun TurnPlan.truncateParams(fresh: ChatSnapshot, replacement: Draft): JSONObject {
    val id = prompt.rowId ?: throw GatewayError(CHANGED_TURN)
    if (protocol != RevisionProtocol.MOBILE || !replaces || !fresh.idleForRevision ||
        fresh.thread.key != chat.thread.key || fresh.runtime != chat.runtime ||
        chat.generation >= 0 && fresh.generation != chat.generation || chat.revision >= 0 && fresh.revision != chat.revision ||
        replacement.text != words(replacement.text) || replacement.files.isNotEmpty() || replacement.links.isNotEmpty() || replacement.quote.isNotEmpty())
        throw GatewayError(CHANGED_TURN)
    val at = fresh.rows.indexOfFirst { it.rowId == id }
    // Mobile gateways can omit older rows. Only issue a destructive submit when every
    // public message from the reviewed boundary to the live tail is accounted for.
    fun List<Bubble>.turns() = filter { it.role == "assistant" || it.role == "user" }.map { Triple(it.rowId, it.role, it.text) }
    if (at < 0 || fresh.rows[at].protectedTurn || fresh.rows[at].media.isNotEmpty() ||
        fresh.rows.count { it.rowId == id } != 1 || fresh.rows.drop(at).turns() != chat.rows.drop(start).turns())
        throw GatewayError(CHANGED_TURN)
    return obj("session_id" to chat.runtime, "text" to replacement.text, "truncate_before_row_id" to id,
        "confirm_truncate" to true, "confirm_empty_truncate" to true,
        "rebind_survivor_row_ids" to JSONArray(chat.rows.mapNotNull(Bubble::rowId).distinct()))
}

internal fun TurnPlan.afterTruncation(response: JSONObject): Pair<ChatSnapshot, Receipt> {
    if (protocol != RevisionProtocol.MOBILE || response.text("status") !in setOf("streaming", "started") ||
        response.text("session_id").let { it.isNotBlank() && it != chat.runtime } ||
        response.opt("ok") == false || response.optBoolean("error"))
        throw GatewayError("The gateway didn’t confirm the replacement. Check the chat before trying again.")
    val map = response.child("survivor_row_id_map")
    val kept = cut()
    val rows = kept.rows.map { row ->
        val key = row.rowId?.toString()
        if (key == null || !map.has(key)) row else row.copy(rowId = map.optLong(key).takeIf { it > 0 })
    }
    return kept.copy(rows = rows) to Receipt("streaming", response.text("admission_id"),
        response.optLong("execution_generation", chat.generation), response.optLong("user_row_id").takeIf { it > 0 })
}
