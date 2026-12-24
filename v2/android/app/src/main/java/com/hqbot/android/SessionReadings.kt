package com.hqbot.android

import com.hqbot.android.claw.ClawUsage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal fun ClawUsage.sessionReading() = obj("input" to input, "output" to output,
    "total" to total, "reasoning" to reasoning, "cost_usd" to costUsd)

// Only these fields from the session list are retained in the encrypted sidebar cache.
internal data class SavedSessionInfo(
    val model: String = "", val branch: String = "", val source: String = "", val handoff: String = "",
    val actualCost: Double? = null, val estimatedCost: Double? = null,
    val messages: Long? = null, val input: Long? = null, val output: Long? = null,
) {
    fun writeTo(to: JSONObject) {
        if (model.isNotEmpty()) to.put("model", model)
        if (branch.isNotEmpty()) to.put("git_branch", branch)
        if (source.isNotEmpty()) to.put("source", source)
        if (handoff.isNotEmpty()) to.put("handoff_platform", handoff)
        actualCost?.let { to.put("actual_cost_usd", it) }
        estimatedCost?.let { to.put("estimated_cost_usd", it) }
        messages?.let { to.put("message_count", it) }
        input?.let { to.put("input_tokens", it) }
        output?.let { to.put("output_tokens", it) }
    }

    companion object {
        fun read(row: JSONObject) = SavedSessionInfo(
            row.word("model"), row.word("git_branch"), row.word("source", 80),
            row.word("handoff_platform", 80).takeIf { row.word("handoff_state") in setOf("", "completed") }.orEmpty(),
            row.amount("actual_cost_usd"), row.amount("estimated_cost_usd"),
            row.counter("message_count"), row.counter("input_tokens"), row.counter("output_tokens"),
        )
    }
}

private fun JSONObject.word(key: String, limit: Int = 256) = (opt(key) as? String)?.trim()?.takeIf { value ->
    value.length <= limit && value.none { it.isISOControl() || it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' }
}.orEmpty()
private fun JSONObject.amount(key: String) =
    (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 }
private fun JSONObject.counter(key: String) =
    amount(key)?.takeIf { it < Long.MAX_VALUE.toDouble() }?.toLong()

/** Partial updates must not turn an unknown amount into a zero charge or clear an earlier full tick. */
internal data class ChatUsage(
    val total: Long? = null, val input: Long? = null, val output: Long? = null,
    val prompt: Long? = null, val reasoning: Long? = null, val calls: Long? = null,
    val compressions: Long? = null, val cost: Double? = null, val cacheHit: Double? = null,
    val speed: Double? = null, val latency: Double? = null,
    val used: Long? = null, val max: Long? = null, val percent: Double? = null,
    val estimated: Boolean? = null,
    val warmUntil: Double? = null,
) {
    fun merge(envelope: JSONObject, direct: Boolean = true): ChatUsage {
        val deadline = envelope.amount("cache_warm_until") ?: envelope.amount("prompt_cache_warm_until")
        val u = envelope.optJSONObject("usage") ?: if (direct) envelope
            else return if (deadline != null) copy(warmUntil = deadline) else this
        val limit = u.counter("context_max")?.takeIf { it > 0 }
        val occupied = u.counter("context_used")
        val hasContext = limit != null || occupied != null || u.amount("context_percent") != null
        val replace = estimated == true && hasContext && u.opt("context_estimated") != true
        return ChatUsage(
            u.counter("total") ?: total, u.counter("input") ?: input, u.counter("output") ?: output,
            u.counter("prompt") ?: prompt, u.counter("reasoning") ?: reasoning,
            u.counter("calls") ?: calls, u.counter("compressions") ?: compressions,
            u.amount("cost_usd") ?: cost, u.amount("cache_hit_pct")?.coerceAtMost(100.0) ?: cacheHit,
            u.amount("avg_tps")?.takeIf { it > 0 } ?: speed,
            u.amount("avg_latency_s")?.takeIf { it > 0 } ?: latency,
            occupied ?: used.takeUnless { replace }, limit ?: max.takeUnless { replace },
            u.amount("context_percent") ?: percent.takeUnless { hasContext },
            (u.opt("context_estimated") as? Boolean) ?: estimated.takeUnless { replace },
            u.amount("cache_warm_until") ?: u.amount("prompt_cache_warm_until") ?: deadline
                ?: warmUntil.takeIf { u.counter("calls") == null },
        )
    }

    // A breakdown describes context only. Cost, cache and call totals on this RPC do not describe the chat.
    fun withBreakdown(reading: JSONObject): ChatUsage {
        if (max != null) return this
        val limit = reading.counter("context_max")?.takeIf { it > 0 } ?: return this
        return copy(used = reading.counter("context_used"), max = limit, percent = reading.amount("context_percent"),
            estimated = reading.opt("context_estimated") as? Boolean ?: true)
    }
}

internal data class LiveSessionInfo(
    val usage: ChatUsage = ChatUsage(), val branch: String = "", val cwd: String = "",
    val fast: Boolean? = null, val effort: String = "", val answeredBy: String = "", val via: String = "",
) {
    fun incoming(type: String, data: JSONObject): LiveSessionInfo = when (type) {
        "session.info" -> copy(usage = usage.merge(data, direct = false),
            branch = if (data.has("git_branch")) data.word("git_branch") else if (data.has("branch")) data.word("branch") else branch,
            cwd = data.word("cwd", 2048).ifEmpty { cwd },
            fast = data.opt("fast") as? Boolean ?: fast,
            effort = data.word("reasoning_effort", 64).ifEmpty { data.word("reasoning", 64) }.ifEmpty { effort })
        "session.usage", "message.replace", "message.complete" -> copy(usage = usage.merge(data, direct = type == "session.usage"))
        "status.update" -> status(data.word("text", 2048))
        else -> this
    }

    private fun status(line: String): LiveSessionInfo {
        if ("Primary model restored:" in line) return copy(answeredBy = "", via = "")
        val right = line.substringAfter("; using ", "")
        if (right.isEmpty()) return this
        // Discard error details and reason strings. Retain only the model and provider ids.
        val left = line.substringBefore("; using ")
        if (!fallback.containsMatchIn(left)) return this
        val match = model.find(right.trim()) ?: return this
        return copy(answeredBy = match.groupValues[1].trimEnd('.', ','), via = match.groupValues[2].trimEnd('.', ','))
    }

    companion object {
        private val fallback = Regex("""(?:Model fallback:\s+\S+\s+via\s+\S+|Provider\s+\S+\s+(?:unavailable|could not respond|failed))""", RegexOption.IGNORE_CASE)
        private val model = Regex("""^([a-zA-Z0-9][-a-zA-Z0-9_.:/]{0,180})(?: via ([a-zA-Z0-9][-a-zA-Z0-9_.]{0,96}))?(?:\s|$)""")
    }
}

internal fun ChatSnapshot.acceptsUsage(data: JSONObject) =
    data.text("session_id").let { it.isEmpty() || it == runtime } &&
        data.text("stored_session_id").let { it.isEmpty() || it == thread.sid } &&
        data.text("profile").let { it.isEmpty() || it == thread.profile } &&
        data.text("profile_name").let { it.isEmpty() || it == thread.profile } &&
        data.text("subscription_id").let { it.isEmpty() || it == subscription } &&
        data.text("replay_epoch").let { it.isEmpty() || it == replayEpoch } &&
        data.optLong("execution_generation", generation) == generation

/** One read per opening. Never resume a saved chat in order to populate this sheet. */
internal suspend fun refreshChatUsage(
    api: HqApi, start: ChatSnapshot, current: () -> ChatSnapshot?, update: (ChatSnapshot) -> Unit,
) {
    if (start.runtime.isEmpty() || api.profile != start.thread.profile) return
    fun active() = current()?.takeIf { c ->
        c.thread.key == start.thread.key && c.runtime == start.runtime && c.generation == start.generation &&
            c.subscription == start.subscription && c.replayEpoch == start.replayEpoch
    }
    suspend fun read(method: String, timeout: Long) = try {
        withTimeoutOrNull(timeout) { api.rpc(method, obj("session_id" to start.runtime)) }?.takeIf(start::acceptsUsage)
    } catch (e: CancellationException) { throw e } catch (_: Exception) { null }

    val before = active()?.liveInfo?.usage ?: return
    val usage = read("session.usage", 3_000)
    val latest = active() ?: return
    // A streamed tick or a second sheet may have overtaken this read.
    if (usage != null && latest.liveInfo.usage === before) {
        update(latest.copy(liveInfo = latest.liveInfo.copy(usage = before.merge(usage))))
    }
    if (active()?.liveInfo?.usage?.max != null || active() == null) return
    val breakdown = read("session.context_breakdown", 5_000) ?: return
    val chat = active() ?: return
    val merged = chat.liveInfo.usage.withBreakdown(breakdown)
    if (merged != chat.liveInfo.usage) update(chat.copy(liveInfo = chat.liveInfo.copy(usage = merged)))
}
