package com.hqbot.android.tilecreation

import com.hqbot.android.HqApi
import com.hqbot.android.library.fingerprint
import com.hqbot.android.library.json
import com.hqbot.android.library.strictObject
import com.hqbot.android.library.text
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONArray
import org.json.JSONObject

/**
 * Optional host transport. Use the same authenticated connection, send exactly the returned params with
 * prompt.submit, and return its raw canonical result. No logging, outbox, retries, or edits. It is valid
 * only during this callback. Use the ordinary HqApi transport when the host has no custom submit path.
 */
fun interface TilePromptSender {
    suspend fun submit(api: HqApi, review: ReviewedTilePrompt): JSONObject
}

class ReviewedTilePrompt internal constructor(
    private val connection: HqApi, val accountId: String, val profile: String,
    val sessionId: String, val inputId: String, private val body: String,
    private val guard: suspend () -> Unit
) {
    private val available = AtomicBoolean(true)
    suspend fun takeParams(api: HqApi): JSONObject {
        ensureTile(available.get(), STALE)
        guard()
        ensureTile(connection === api && api.accountId == accountId && api.profile == profile &&
            available.compareAndSet(true, false), STALE)
        return json("session_id" to sessionId, "profile" to profile, "input_id" to inputId, "text" to body)
    }

    internal fun expire() { available.set(false) }
    internal fun consumed() = !available.get()
    override fun toString() = "ReviewedTilePrompt"
}

internal sealed interface TileReply {
    data class Status(val message: String, val waiting: Boolean = false) : TileReply
    data object Saved : TileReply
    data class Files(val work: TileWork, val paths: List<String>, val evidence: String) : TileReply {
        override fun toString() = "TileReply.Files(${paths.size})"
    }
}

private data class Receipt(val id: String, val generation: Long?, val status: String, val outcome: String?)

private fun JSONObject.receipt(work: TileWork): Receipt {
    val ref = optJSONObject("ref") ?: throw TileProblem(BAD_REPLY)
    val id = text("admission_id")
    val generation = if (isNull("execution_generation")) null else integer("execution_generation") ?: throw TileProblem(BAD_REPLY)
    val status = text("status")
    ensureTile(ref.opt("session_id") == work.session.id && digest(ref.text("profile_id")) == work.session.profileKey &&
        validChat(id) && (work.admission == null || id == work.admission) &&
        (work.generation == null || generation == work.generation) &&
        (isNull("input_id") || opt("input_id") == work.id) &&
        (isNull("session_id") || opt("session_id") == work.session.id) &&
        status in setOf("queued", "started", "terminal", "unknown") &&
        (isNull("outcome") || status == "terminal" && opt("outcome") is String) &&
        isNull("voice_stopped") && (isNull("forwarded") || opt("forwarded") == false))
    return Receipt(id, generation, status, opt("outcome") as? String)
}

private fun JSONArray.hasString(key: String) = (0 until length()).any { opt(it) == key }

private fun JSONObject.emptyArray(key: String) = optJSONArray(key)?.length() == 0
private fun JSONObject.emptyOrAbsent(key: String) = isNull(key) || emptyArray(key)
private fun JSONObject.unset(key: String) = isNull(key) || opt(key) == false || opt(key) == ""

private fun JSONObject.checkOwner(bot: String) {
    ensureTile(listOf("profile", "profile_name").all { isNull(it) || opt(it) == bot })
}

private fun JSONObject.forSession(work: TileWork) {
    checkOwner(work.target.bot)
    ensureTile((isNull("session_id") || opt("session_id") == work.session.stored) &&
        (isNull("stored_session_id") || opt("stored_session_id") == work.session.stored) &&
        (isNull("profile_id") || digest(text("profile_id")) == work.session.profileKey) &&
        (isNull("input_id") || opt("input_id") == work.id) &&
        (isNull("admission_id") || work.admission == null || opt("admission_id") == work.admission) &&
        (isNull("execution_generation") || work.generation == null || integer("execution_generation") == work.generation) &&
        isNull("subagent_id") && isNull("child_session_id"))
}

/**
 * Canonical Hermes only. HqApi.rpc must be bound to this exact Bot, including for prompt.receipt
 * (which has no profile parameter). An unsupported owner is never probed by sending a prompt.
 */
internal class TileGateway(
    private val api: HqApi,
    private val bot: String,
    private val sender: TilePromptSender?,
    private val guard: suspend () -> Unit
) {
    private suspend fun rpc(method: String, params: JSONObject = JSONObject()): JSONObject {
        guard()
        currentCoroutineContext().ensureActive()
        val reply = api.rpc(method, params)
        guard()
        reply.checkOwner(bot)
        ensureTile(reply.unset("error") && (reply.isNull("ok") || reply.opt("ok") == true))
        return reply
    }

    /** No existing conversation is ever reused. This is the ordinary separate, visible dashboard chat. */
    suspend fun create(request: String): TileSession {
        val descriptor = rpc("runtime.describe")
        val contract = descriptor.optJSONObject("session_create") ?: throw TileProblem(UNSUPPORTED)
        val parameters = contract.optJSONArray("parameters") ?: throw TileProblem(UNSUPPORTED)
        ensureTile(contract.optJSONArray("sources")?.hasString("gui") == true &&
            parameters.hasString("request_id") && parameters.hasString("source") &&
            validReference(descriptor.text("profile_id")), UNSUPPORTED)
        val params = json("source" to "gui", "request_id" to request, "profile" to bot)
        if (parameters.hasString("yolo")) params.put("yolo", false)
        val result = rpc("session.create", params)
        val info = result.optJSONObject("info") ?: throw TileProblem(UNSUPPORTED)
        info.checkOwner(bot)
        val sid = result.text("session_id")
        val stored = result.text("stored_session_id")
        val owner = info.text("profile_id").ifBlank { descriptor.text("profile_id") }
        ensureTile(validChat(sid) && validChat(stored) && owner == descriptor.text("profile_id") &&
            (info.isNull("desktop_protocol") || info.opt("desktop_protocol") == "hermes-gateway-v1") &&
            (info.isNull("edit_approval_policy") || info.opt("edit_approval_policy") == "ask") &&
            info.unset("hidden") && result.unset("hidden") &&
            (info.opt("profile_name") == bot || info.opt("profile_id") == descriptor.opt("profile_id") &&
                info.text("profile_id").isNotBlank()) &&
            (info.isNull("source") || info.opt("source") == "gui") &&
            info.unset("archived") && info.unset("yolo") && info.unset("read_only") &&
            result.unset("read_only") && result.opt("running") == false && result.integer("message_count") == 0L &&
            result.emptyArray("messages") && result.emptyOrAbsent("display_messages") &&
            result.emptyArray("pending") && result.emptyArray("prompts") && result.emptyOrAbsent("open_requests") &&
            result.isNull("pending_connection") && result.unset("queue_held") && result.unset("messages_omitted"),
            "HQ couldn’t confirm a new, empty chat for this Bot. Nothing was sent.")
        return TileSession(sid, stored, digest(owner))
    }

    /** Exactly one invocation from a consumed review, after the unconfirmed session is durable. */
    suspend fun submit(work: TileWork, text: String, authorize: suspend () -> Unit): TileWork {
        ensureTile(work.admission == null && work.saving.isEmpty() && work.promptKey == digest(text) &&
            text.endsWith("\n\nTile request ${work.id}"), STALE)
        guard()
        val review = ReviewedTilePrompt(api, api.accountId, bot, work.session.id, work.id, text, authorize)
        try {
            val response = if (sender == null) rpc("prompt.submit", review.takeParams(api)) else sender.submit(api, review)
            guard()
            ensureTile(review.consumed() && response.unset("error") &&
                (response.isNull("ok") || response.opt("ok") == true))
            response.checkOwner(bot)
            val result = response.receipt(work)
            return work.copy(admission = result.id, generation = result.generation)
        } finally {
            review.expire()
        }
    }

    private suspend fun receiptFor(work: TileWork): Receipt {
        val id = work.admission ?: throw TileProblem(UNCERTAIN)
        return rpc("prompt.receipt", json("session_id" to work.session.id, "admission_id" to id)).receipt(work)
    }

    /** Only stored public rows. A first latest-order page can have reset=true. A continuation never can. */
    private suspend fun transcript(work: TileWork): List<JSONObject> {
        var cursor: String? = null
        val seen = hashSetOf<String>()
        val ids = hashSetOf<Long>()
        val rows = ArrayList<JSONObject>()
        repeat(6) {
            val params = json("session_id" to work.session.stored, "profile" to bot, "order" to "latest", "limit" to 90)
            if (cursor != null) params.put("cursor", cursor)
            val page = rpc("session.transcript", params)
            page.forSession(work)
            ensureTile(page.opt("session_id") == work.session.stored && page.opt("reset") is Boolean &&
                (cursor == null || page.opt("reset") == false) && (page.isNull("available") || page.opt("available") == true) &&
                page.has("next_cursor") && (page.isNull("order") || page.opt("order") == "latest"))
            if (!page.unset("running")) throw TileProblem("The Bot is still working. Check back later.")
            val array = page.optJSONArray("rows") ?: throw TileProblem(BAD_REPLY)
            ensureTile(array.length() <= 154)
            val batch = List(array.length()) { index ->
                val row = array.optJSONObject(index) ?: throw TileProblem(BAD_REPLY)
                row.forSession(work)
                ensureTile(row.opt("row_kind") == "message" && row.unset("truncated") && row.unset("archived") &&
                    (row.isNull("row_id") || row.integer("row_id")?.let { it > 0 && ids.add(it) } == true))
                row
            }
            rows.addAll(0, batch)
            if (page.isNull("next_cursor")) return rows
            val next = page.text("next_cursor")
            ensureTile(next.isNotBlank() && next.length <= 4096 && seen.add(next) && batch.isNotEmpty())
            cursor = next
        }
        throw TileProblem("The chat history is incomplete. Open the original chat.")
    }

    suspend fun check(work: TileWork): TileReply {
        // When the submit response was lost, the server's admission can only come from the exact echoed ask.
        val known = if (work.admission != null) receiptFor(work) else null
        known?.pendingStatus()?.let { return it }
        val rows = transcript(work)
        if (rows.isEmpty()) return TileReply.Status(if (known == null) UNCERTAIN else "The reply hasn’t reached chat yet.", known != null)
        val ask = rows.singleOrNull { it.opt("role") == "user" } ?: throw TileProblem(BAD_REPLY)
        ensureTile(rows.first() === ask)
        val body = ask.publicText(work)
        ensureTile(body.endsWith("\n\nTile request ${work.id}") && digest(body) == work.promptKey)
        val confirmed = known ?: run {
            val id = ask.text("admission_id")
            ensureTile(validChat(id), UNCERTAIN)
            receiptFor(work.copy(admission = id))
        }
        confirmed.pendingStatus()?.let { return it }
        val exact = work.copy(admission = confirmed.id, generation = confirmed.generation)
        rows.forEach { it.forSession(exact) }
        for (tag in listOf("run", "run_id", "turn_id")) {
            val values = rows.filterNot { it.isNull(tag) }.map { it.text(tag) }.distinct()
            ensureTile(values.isEmpty() || values.size == 1 && validChat(values.single()))
        }
        val final = rows.last()
        if (final === ask) return TileReply.Status("The reply hasn’t reached chat yet.", true)
        ensureTile(final.opt("role") == "assistant")
        // Tool output, prior commentary and forwarded messages are never file grants.
        for (row in rows.drop(1).dropLast(1)) {
            ensureTile(row.text("role") in setOf("tool", "function", "assistant") && row.unset("stopped") &&
                row.unset("error") && row.unset("is_error") && row.unset("failed") &&
                row.unset("interrupted") && row.unset("pending") &&
                row.text("display_kind") !in setOf("content_refused", "failed_turn"))
            if (row.opt("role") == "assistant") {
                ensureTile(!row.text("text").contains("MEDIA:", true) && !row.text("content").contains("MEDIA:", true) &&
                    !row.text("display_content").contains("MEDIA:", true))
            }
        }
        val answer = final.publicText(exact)
        val paths = mediaFiles(answer)
        if (paths.isEmpty()) return TileReply.Status("The Bot didn’t attach a tile. Continue in the chat and add a finished file from Artifacts.")
        val evidence = fingerprint(confirmed.id, confirmed.generation.toString(), ask.integer("row_id").toString(),
            final.integer("row_id").toString(), digest(answer))
        return TileReply.Files(work, paths, evidence)
    }
}

private fun Receipt.pendingStatus(): TileReply.Status? = when {
    status == "started" -> TileReply.Status("The Bot is working. Open the chat to check for questions.", true)
    status == "queued" -> TileReply.Status("The request is queued.", true)
    status == "unknown" -> TileReply.Status(UNCERTAIN)
    status == "terminal" && outcome == "completed" -> null
    else -> TileReply.Status("The request stopped or failed. Check the chat before making another request.")
}

private val invalidOrigin = setOf("model_only", "modelOnly", "commentary_withheld", "commentary", "forwarded",
    "author", "author_id", "turn_author", "sender", "sender_id", "sender_name", "delivery", "pending", "is_pending",
    "streaming", "is_streaming", "stopped", "interrupted", "failed", "error", "is_error", "archived", "truncated",
    "protectedTurn", "protected_turn", "hidden", "automation", "update", "cached", "missing", "room_file", "roomFile",
    "display_payload_ref", "model_only_content", "redacted", "partial", "is_partial")

private fun JSONObject.publicProjection(work: TileWork) {
    forSession(work)
    ensureTile(invalidOrigin.all { unset(it) } && emptyOrAbsent("attachments") && emptyOrAbsent("files") &&
        emptyOrAbsent("tool_calls") && isNull("tool_call_id") &&
        (isNull("display_kind") || opt("display_kind") is String &&
            text("display_kind") in setOf("", "normal", "message", "user", "assistant", "reply", "text")) &&
        listOf("channel", "phase").all { isNull(it) || opt(it) is String && text(it) in setOf("", "final", "final_answer") } &&
        (isNull("status") || opt("status") is String && text("status") in setOf("", "completed")) &&
        (isNull("outcome") || opt("outcome") == "completed"))
}

private fun JSONObject.publicText(work: TileWork): String {
    publicProjection(work)
    if (!isNull("display_metadata")) {
        val metadata = when (val value = opt("display_metadata")) {
            is JSONObject -> value
            is String -> strictObject(value, 16_384)
            else -> throw TileProblem(BAD_REPLY)
        }
        metadata.publicProjection(work)
        ensureTile(metadata.isNull("display_metadata") &&
            (metadata.isNull("role") || metadata.opt("role") == opt("role")))
    }
    val value = when {
        has("display_content") -> opt("display_content")
        !isNull("text") -> opt("text")
        else -> opt("content")
    }
    val body = when (value) {
        is String -> value
        is JSONArray -> {
            ensureTile(value.length() in 1..64)
            buildString {
                for (i in 0 until value.length()) {
                    val part = value.optJSONObject(i) ?: throw TileProblem(BAD_REPLY)
                    part.publicProjection(work)
                    ensureTile(part.text("type") in setOf("text", "output_text") && part.isNull("display_metadata") &&
                        (part.isNull("role") || part.opt("role") == this@publicText.opt("role")))
                    val text = part.opt(if (part.has("display_content")) "display_content" else "text") as? String
                        ?: throw TileProblem(BAD_REPLY)
                    ensureTile(text.length + length <= 64_000)
                    if (i > 0) append('\n')
                    append(text)
                }
            }
        }
        else -> throw TileProblem(BAD_REPLY)
    }
    ensureTile(body.isNotBlank() && body.length <= 64_000)
    return body.replace("\r\n", "\n")
}

/** Treat only final, standalone MEDIA lines as attachments. Never extract a link or executable instruction. */
internal fun mediaFiles(answer: String): List<String> {
    ensureTile(answer.length <= 64_000 && plainTileText(answer))
    val paths = mutableListOf<String>()
    for (line in answer.lines()) {
        if (line.isBlank()) continue
        if (!line.startsWith("MEDIA:")) {
            ensureTile(paths.isEmpty() && !line.contains("MEDIA:", true) && !line.contains("```") &&
                !line.contains("~~~") && !line.contains("::preview") && !line.contains("@file:", true) &&
                !line.contains("@folder:", true) && !line.contains("@image:", true) &&
                !line.contains("<script", true) && !line.contains("<think", true) && !line.contains("]("))
            continue
        }
        val raw = line.drop(6).trim()
        val path = if (raw.length > 1 && raw.first() in "\"'`" && raw.first() == raw.last()) raw.drop(1).dropLast(1) else raw
        ensureTile(paths.size < 12 && tilePath(path) && paths.none { sameFile(it, path) })
        paths += path
    }
    return paths.toList()
}
