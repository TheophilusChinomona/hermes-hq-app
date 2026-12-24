package com.hqbot.android

import org.json.JSONObject

internal fun managedChat(info: JSONObject): Boolean =
    info.optBoolean("hidden") || restrictedChat(info)

internal fun restrictedChat(info: JSONObject): Boolean =
    listOf("readonly", "read_only", "task_owned", "managed_by_task").any { info.optBoolean(it) } ||
        info.text("task_id", "kanban_task_id").isNotEmpty() || info.text("access") == "read_only" ||
        info.text("source") in listOf("task", "task_chat", "kanban", "kanban_task", "task_session")

internal data class Revision(val requestId: String, val revision: Long, val generation: Long?) {
    fun applyTo(body: JSONObject): JSONObject = body.put("request_id", requestId).put("expected_revision", revision)
        .apply { generation?.let { put("expected_generation", it) } }
    fun query() = "?request_id=" + encode(requestId) + "&expected_revision=" + revision +
        (generation?.let { "&expected_generation=$it" } ?: "")
    fun json() = applyTo(JSONObject())
    companion object {
        fun parse(body: JSONObject): Revision? {
            val requestId = body.text("request_id")
            val revision = body.optLong("expected_revision", -1)
            return if (requestId.isBlank() || revision < 0) null else
                Revision(requestId, revision, body.optLong("expected_generation", -1).takeIf { it >= 0 })
        }
    }
}

/** Uses the same optimistic concurrency fields as SessionWrite.swift. An unsupported snapshot is
 * distinct from a missing conversation. Never retry a mutation as another kind of write. */
internal suspend fun HqApi.readRevision(sid: String, owner: String = profile): Revision? {
    val result = try { request("/api/sessions/" + encode(sid) + "/mutation-snapshot", profile = owner) }
    catch (e: GatewayError) { if (e.code in setOf(404, 405)) return null else throw e }
    if (result.text("profile", "profile_name").let { it.isNotBlank() && it != owner } ||
        result.text("stored_session_id").let { it.isNotBlank() && it != sid }) throw statusError(409)
    if (result.opt("exists") == false) throw GatewayError("This conversation is no longer available.")
    if (result.opt("exists") != true || result.optLong("runtime_revision", -1) < 0)
        throw GatewayError("Refresh the conversation before changing it.")
    return Revision(id(), result.getLong("runtime_revision"), result.optLong("runtime_generation", -1).takeIf { it >= 0 })
}

internal suspend fun HqApi.editThread(thread: ThreadRef, title: String?, archive: Boolean?, remove: Boolean,
                                      keep: (Revision) -> Unit, pending: Revision?,
                                      current: () -> Boolean = { true }): ThreadRef {
    if (thread.profile != profile || thread.fresh || thread.hidden || thread.protected ||
        (listOf(title != null, archive != null, remove).count { it } != 1)) throw GatewayError("This chat is protected.")
    if (title != null && (title.isBlank() || title.length > 100 || title.equals("Bot Chat", true)))
        throw GatewayError("Choose another name, up to 100 characters.")
    val path = "/api/sessions/" + encode(thread.sid)
    val fence = pending ?: readRevision(thread.sid)?.also(keep)
    if (!current()) throw statusError(409)
    val updated = if (remove) request(path + fence?.query().orEmpty(), "DELETE") else {
        val change = obj("title" to title, "archived" to archive, "profile" to profile.takeUnless { it == "default" })
        request(path, "PATCH", fence?.applyTo(change) ?: change)
    }
    if (updated.opt("ok") == false || updated.opt("success") == false || updated.opt("deleted") == false ||
        listOf("session_id", "stored_session_id").any { !updated.isNull(it) && updated.opt(it) != thread.sid } ||
        listOf("profile", "profile_name").any { !updated.isNull(it) && updated.opt(it) != profile } ||
        (title != null && updated.has("title") && updated.opt("title") != title) ||
        (archive != null && updated.has("archived") && updated.opt("archived") != archive)) throw statusError(409)
    return thread.copy(title = title ?: thread.title, archived = archive ?: thread.archived)
}

internal data class BranchReview(val chat: ChatSnapshot, val row: Bubble?) {
    fun matches(current: ChatSnapshot): Boolean =
        current.thread.key == chat.thread.key && current.runtime == chat.runtime &&
            current.revision == chat.revision && current.generation == chat.generation &&
            current.subscription == chat.subscription && current.rows == chat.rows &&
            current.thread.archived == chat.thread.archived && current.thread.protected == chat.thread.protected &&
            !current.running && !current.held && current.questions.isEmpty() && current.queue.isEmpty() &&
            (row == null || row in current.rows)
}

internal enum class HistoryAction { BRANCH, REWIND }

internal fun historyChange(chat: ChatSnapshot, current: JSONObject, action: HistoryAction, row: Bubble?, fence: Revision): JSONObject {
    val verified = snapshot(chat.thread, current)
    if (chat.thread.fresh || verified.runtime != chat.runtime || verified.running || verified.queue.isNotEmpty() ||
        verified.questions.isNotEmpty() || verified.held || !current.isNull("pending_connection") ||
        current.rows("pending").isNotEmpty() || current.rows("prompts").isNotEmpty() || current.rows("open_requests").isNotEmpty() ||
        chat.running || chat.questions.isNotEmpty() || chat.queue.isNotEmpty() || chat.held)
        throw GatewayError("Wait for the reply, pending questions and queue to finish first.")
    if (fence.revision < 0 || fence.generation == null || fence.generation < 0)
        throw GatewayError("Refresh the conversation before changing its history.")
    // Reopening a session for preflight must not substitute a newer revision
    // for the one whose history was displayed in the review.
    if (verified.revision != chat.revision || verified.generation != chat.generation ||
        fence.revision != chat.revision || fence.generation != chat.generation ||
        verified.thread.protected != chat.thread.protected ||
        current.child("info").optBoolean("archived", chat.thread.archived) != chat.thread.archived)
        throw statusError(409)
    if (row != null && (row !in chat.rows || row.partial || row.role !in listOf("user", "assistant") ||
            row.rowId == null || row.rowId <= 0)) throw GatewayError("This message hasn’t been saved by the gateway yet.")
    val payload = when (action) {
        HistoryAction.BRANCH -> obj("through_message_id" to row?.rowId)
        HistoryAction.REWIND -> {
            if (row?.rowId == null || row.role != "user" || row.protectedTurn || verified.thread.protected || verified.thread.hidden || verified.thread.archived ||
                current.child("info").optBoolean("archived"))
                throw statusError(409)
            obj("target_message_id" to row.rowId)
        }
    }
    return fence.applyTo(obj("session_id" to verified.runtime, "operation" to action.name.lowercase(), "payload" to payload))
}

internal suspend fun HermesGateway.historyAction(chat: ChatSnapshot, action: HistoryAction, row: Bubble?,
                                                 pending: Revision?, authorized: () -> Boolean,
                                                 keep: (Revision) -> Unit): String? {
    if (!authorized()) throw statusError(409)
    if (profile != chat.thread.profile || chat.runtime.isBlank() || chat.running) throw GatewayError("Reopen this chat before branching.")
    if (!authority) {
        if (action != HistoryAction.BRANCH) throw statusError(405)
        val fence = pending ?: Revision(id(), 0, null).also(keep)
        val response = if (row == null) rpc("session.branch_stored", obj("parent_session_id" to chat.thread.sid,
            "cols" to 96, "source" to "desktop", "idempotency_key" to fence.requestId))
        else {
            if (row.rowId == null || row.partial || row !in chat.rows) throw GatewayError("Reopen the saved message first.")
            val live = rpc("session.resume", obj("session_id" to chat.thread.sid))
            val ref = snapshot(chat.thread, live)
            if (ref.running || ref.runtime != chat.runtime || ref.held || ref.questions.isNotEmpty() || ref.queue.isNotEmpty() ||
                chat.generation >= 0 && ref.generation != chat.generation || chat.revision >= 0 && ref.revision != chat.revision ||
                live.optBoolean("messages_omitted"))
                throw GatewayError("Load the full conversation to branch at this message.")
            val rows = live.rows("messages")
            val index = rows.indexOfFirst { it.optLong("row_id") == row.rowId }
            if (index < 0 || live.optInt("message_count", rows.size) != rows.size || !authorized()) throw statusError(409)
            rpc("session.branch", obj("session_id" to ref.runtime, "count" to index + 1, "idempotency_key" to fence.requestId))
        }
        return response.text("stored_session_id").takeIf { it.isNotBlank() && it != chat.thread.sid } ?: throw statusError(409)
    }
    val latest = rpc("session.resume", obj("session_id" to chat.thread.sid, "omit_messages" to true))
    val current = snapshot(chat.thread, latest)
    val fence = pending ?: (if (current.revision >= 0 && current.generation >= 0)
        Revision(id(), current.revision, current.generation) else readRevision(chat.thread.sid) ?: throw statusError(409))
    val params = historyChange(chat, latest, action, row, fence)
    if (!authorized()) throw statusError(409)
    keep(fence)
    val receipt = rpc("session.mutate", params)
    if (receipt.text("session_id") != chat.runtime || receipt.text("operation") != action.name.lowercase() ||
        receipt.optLong("revision", -1) < 0) throw GatewayError("Check the conversation before trying again.")
    if (action == HistoryAction.REWIND) return null
    return receipt.text("branched_session_id").takeIf { it.isNotBlank() && it != chat.thread.sid } ?: throw statusError(409)
}

internal enum class QueueAction(val method: String, val label: String) {
    CANCEL("prompt.cancel", "Cancel message"),
    STEER("prompt.steer_queued", "Steer current reply"),
    REPLACE("prompt.replace_queued", "Edit and requeue")
}

internal fun queueChange(chat: ChatSnapshot, selected: Queued, action: QueueAction, updated: String = "",
                         submission: String = id()): JSONObject {
    if (selected !in chat.queue || chat.queue.count { it.key == selected.key } != 1 || selected.key.isEmpty() ||
        selected.status != "queued" || selected.automatic || chat.runtime.isEmpty()) throw statusError(409)
    val body = obj("session_id" to chat.runtime, "admission_id" to selected.key)
    when (action) {
        QueueAction.CANCEL -> Unit
        QueueAction.STEER -> if ("steer" !in selected.controls || !chat.running) throw GatewayError("This message can’t steer the current reply.")
        QueueAction.REPLACE -> {
            if ("replace" !in selected.controls || updated.isBlank() || updated.trim() == selected.text.trim())
                throw GatewayError("Review the edited text first.")
            ensureOrdinaryMessage(updated)
            body.put("submission_id", "hq-$submission").put("text", updated.trim())
        }
    }
    return body
}

internal suspend fun HermesGateway.queueAction(chat: ChatSnapshot, selected: Queued, action: QueueAction, updated: String) {
    if (!authority || profile != chat.thread.profile) throw statusError(405)
    val live = snapshot(chat.thread, rpc("session.resume", obj("session_id" to chat.thread.sid, "omit_messages" to true)))
    val latest = live.queue.singleOrNull { it.key == selected.key }
    if (live.runtime != chat.runtime || selected !in chat.queue || latest == null || latest.text != selected.text ||
        latest.inputId != selected.inputId || latest.suggestionId != selected.suggestionId ||
        live.generation != chat.generation) throw statusError(409)
    val body = queueChange(live, latest, action, updated)
    if (action == QueueAction.REPLACE && replySurface) body.put("surface", "desktop")
    val result = rpc(action.method, body)
    if (result.child("ref").text("session_id") !in setOf(chat.runtime, chat.thread.sid) ||
        result.text("admission_id").isEmpty() || (action != QueueAction.REPLACE && result.text("admission_id") != selected.key) ||
        (action == QueueAction.CANCEL && result.text("status") != "terminal") ||
        result.child("ref").text("profile_id").let { it.isNotEmpty() && it != profile } || result.text("status") !in setOf("queued", "started", "terminal"))
        throw GatewayError("Refresh the queue to check whether it changed.")
}
