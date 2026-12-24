package com.hqbot.android.groups

import org.json.JSONObject

internal const val TURN_CHANGED = "The Bot’s original group turn couldn’t be verified. Check Activity before continuing."

internal data class MemberSnapshot(
    val runtime: String, val stored: String, val title: String, val rows: List<JSONObject>,
    val generation: Long?, val running: Boolean, val raw: JSONObject,
) {
    val requests get() = raw.items("prompts").isNotEmpty() || raw.items("open_requests").isNotEmpty() ||
        !raw.isNull("pending_approval") || !raw.isNull("pending_connection")
    val queued get() = raw.items("pending").isNotEmpty() || !raw.isNull("queued")

    fun confirm(turn: MemberTurn) {
        val pending = raw.items("pending")
        val matching = pending.isEmpty() || pending.singleOrNull()?.let { item ->
            item is JSONObject && item.str("input_id") == turn.id && item.str("status") == "started" &&
                item.obj("ref").str("session_id") == stored && generation != null &&
                item.count("execution_generation") == generation && sha(item.str("text")) == turn.signature
        } == true
        requireGroup(stored == turn.stored && (turn.generation == null || generation == turn.generation) &&
            turn.before in 0 until rows.size && raw.isNull("queued") && matching, TURN_CHANGED)
        val tail = rows.drop(turn.before)
        requireGroup(tail.first().str("role") == "user" && tail.count { it.str("role") == "user" } == 1 &&
            sha(tail.first().publishedText()) == turn.signature, TURN_CHANGED)
    }

    fun reply(turn: MemberTurn): String? {
        confirm(turn)
        requireGroup(!running && !queued && !requests && raw.obj("inflight").str("status") != "error" &&
            raw.obj("inflight").str("error").isBlank(), TURN_CHANGED)
        val replies = rows.drop(turn.before + 1).filter {
            it.str("role") == "assistant" && !it.flag("commentary") && !it.flag("hidden") &&
                it.str("display_kind") in setOf("", "message", "final", "text") &&
                it.str("channel") in setOf("", "final") && it.isNull("tool_call_id") &&
                it.items("tool_calls").isEmpty()
        }.map { it.publishedText().trim() }.filter { it.isNotEmpty() }
        requireGroup(replies.isNotEmpty(), "This Bot hasn’t returned a public reply. Check again later.")
        return replies.lastOrNull { !GroupPrompt.isPass(it) }?.compact(MAX_MESSAGE)
    }

    fun decisions(turn: MemberTurn, canonical: Boolean): List<Decision> {
        confirm(turn)
        val out = mutableListOf<Decision>()
        fun add(kind: String, item: JSONObject, request: String, raw: JSONObject, questionId: String = "") {
            if (kind !in setOf("approval", "clarify") || !request.validKey() || item.flag("multi_select")) return
            val choices = item.strings("choices")
            if (!item.isNull("choices") && (item.optJSONArray("choices") == null ||
                choices.size != item.items("choices").size || choices.any { it.isBlank() } ||
                kind == "approval" && choices.isEmpty())) return
            if (kind == "clarify" && item.str("question").isBlank()) return
            val expiry = listOf("expires_at", "deadline_at").firstNotNullOfOrNull { key ->
                if (item.isNull(key)) null else stamp(item.opt(key)) ?: 0L
            }
            if (!item.isNull("edit") && item.optJSONObject("edit") == null) return
            val preview = if (kind == "clarify") item.str("question") else item.str("title")
            out += Decision(kind, turn.member, turn.id, generation ?: 0, request, preview, item.str("description"),
                item.str("command"), choices, expiry, digest(turn.id, runtime, stableJson(raw)), questionId, runtime,
                item.optJSONObject("edit")?.toString(2).orEmpty())
        }
        if (canonical) {
            for (p in raw.rows("prompts")) {
                if (generation == null || generation != p.count("execution_generation")) continue
                add(p.str("kind"), p, p.str("prompt_id"), p)
            }
        } else {
            for (row in raw.rows("open_requests")) {
                val p = row.obj("params")
                if (p.str("session_id") != runtime) continue
                when (row.str("method").removeSuffix(".request")) {
                    "approval" -> add("approval", p, p.str("request_id"), row)
                    "clarify" -> {
                        // clarify.lock requires BOTH the exact live request and the question ID.
                        val q = p.rows("questions").singleOrNull() ?: continue
                        if (q.str("qid").validKey()) add("clarify", q, row.str("id"), row, q.str("qid"))
                    }
                }
            }
            raw.optJSONObject("pending_approval")?.let { pending ->
                val id = pending.str("request_id")
                if (raw.rows("open_requests").none { it.obj("params").str("request_id") == id } &&
                    (pending.isNull("session_id") || pending.str("session_id") == runtime)) {
                    add("approval", pending, id, pending)
                }
            }
        }
        return out
    }
}

private fun JSONObject.publishedText(): String = when {
    has("text") && !isNull("text") -> str("text")
    opt("content") is String -> str("content")
    else -> items("content").joinToString("") {
        when {
            it is String -> it
            it is JSONObject && it.str("type") in setOf("text", "output_text") -> it.str("text")
            else -> ""
        }
    }
}

internal class MemberSessions(private val gateway: GroupGateway) {
    private val canonical get() = gateway.policy.sessions == GroupSessionProtocol.Canonical

    private fun validate(raw: JSONObject, profile: String, title: String, stored: String? = null): MemberSnapshot {
        val info = raw.obj("info")
        val runtime = raw.str("session_id")
        val saved = raw.str("stored_session_id").ifEmpty {
            raw.str("session_key").ifEmpty { info.str("stored_session_id").ifEmpty { if (canonical) runtime else "" } }
        }
        val actual = info.str("title").ifEmpty { raw.str("title") }
        requireGroup(runtime.validKey() && saved.validKey() && (stored == null || saved == stored) &&
            (actual == title || actual.isEmpty() && stored != null) &&
            (info.isNull("profile_name") || info.str("profile_name") == profile) &&
            (raw.isNull("profile") || raw.str("profile") == profile) &&
            !raw.locked() && raw.opt("hidden") != false && raw.opt("room_plumbing") != false &&
            !raw.flag("messages_omitted") && !raw.flag("hydrating") && raw.opt("running") is Boolean, TURN_CHANGED)
        val rows = raw.strictRows("messages")
        requireGroup((raw.isNull("message_count") || raw.count("message_count") == rows.size.toLong()) &&
            listOf("prompts", "open_requests", "pending").all { raw.isNull(it) || raw.optJSONArray(it) != null },
            TURN_CHANGED)
        val running = raw.flag("running") || raw.items("pending").isNotEmpty() || !raw.isNull("inflight") &&
            raw.obj("inflight").str("status") !in setOf("error", "complete", "completed", "idle")
        return MemberSnapshot(runtime, saved, title, rows, raw.count("execution_generation"), running, raw)
    }

    suspend fun read(binding: MemberSession): MemberSnapshot {
        val params = json("session_id" to binding.stored)
        return validate(gateway.call("session.resume", params, binding.profile), binding.profile, binding.title, binding.stored)
    }

    private suspend fun lookup(profile: String, title: String): MemberSnapshot? {
        val target = if (canonical) {
            val list = gateway.call("session.list", json("title" to title, "include_hidden" to true, "limit" to 20), profile)
            val matches = list.strictRows("sessions").filter { it.str("title") == title || it.str("root_title") == title }
            requireGroup(list.str("next_cursor").isEmpty() && matches.size <= 1, TURN_CHANGED)
            val row = matches.singleOrNull() ?: return null
            requireGroup(row.opt("hidden") != false, TURN_CHANGED)
            row.str("stored_session_id").ifEmpty { row.str("id").ifEmpty { row.str("session_id") } }
        } else title
        requireGroup(target.validKey(296), TURN_CHANGED)
        return try {
            val raw = gateway.call("session.resume", json("session_id" to target), profile)
            validate(raw, profile, title)
        } catch (_: MissingGroupSession) {
            if (canonical) refuse(TURN_CHANGED)
            null
        }
    }

    suspend fun prepare(
        room: GroupRoom, seat: Seat, thread: String, old: MemberSession?,
    ): Pair<MemberSession, MemberSnapshot> {
        requireGroup(!room.hosted && seat.canDrive && seat.binding.isNotEmpty() &&
            gateway.policy.sessions != GroupSessionProtocol.Unavailable, UNAVAILABLE)
        val profile = seat.profile
        val title = "Group: ${room.id.ifEmpty { room.name }} · $thread"
        requireGroup(title.validKey(296), TURN_CHANGED)
        if (old != null) {
            requireGroup(old.binding == seat.binding && old.thread == thread && old.profile == profile, TURN_CHANGED)
            val state = read(old)
            requireGroup(state.rows.size == old.baseline, TURN_CHANGED)
            return old to state
        }

        val prior = lookup(profile, title)
        if (prior != null) {
            // A title match alone is never sufficient authority to use a private session.
            val prompts = prior.rows.filter { it.str("role") == "user" }
            val marker = GroupPrompt.headerPrefix(room, seat)
            requireGroup(prompts.isNotEmpty() && prompts.all {
                val text = it.publishedText()
                text.startsWith(marker) &&
                    text.contains("\n\nNew messages in the room since your last turn (oldest first):\n") &&
                    text.contains("\n\nRules for this room:\n")
            }, TURN_CHANGED)
            return MemberSession(profile, seat.binding, prior.stored, thread, title, baseline = prior.rows.size) to prior
        }

        val requestKey = digest(room.key, seat.binding, thread).take(32)
        val body = json("title" to title, "hidden" to true, "follow_profile_config" to true)
        if (canonical) body.put("request_id", requestKey)
        else body.put("room_plumbing", true).put("idempotency_key", requestKey)
        val made = gateway.call("session.create", body, profile)
        val info = made.obj("info")
        val stored = made.str("stored_session_id").ifBlank { if (canonical) made.str("session_id") else "" }
        requireGroup(stored.validKey() && (info.isNull("profile_name") || info.str("profile_name") == profile) &&
            (made.isNull("profile") || made.str("profile") == profile) && (made.isNull("title") || made.str("title") == title) &&
            (info.isNull("title") || info.str("title") == title) && made.opt("hidden") != false &&
            made.opt("room_plumbing") != false && !made.locked(), TURN_CHANGED)
        val session = MemberSession(profile, seat.binding, stored, thread, title)
        val first = read(session)
        requireGroup(first.rows.isEmpty(), TURN_CHANGED)
        return session to first
    }

    suspend fun submit(turn: MemberTurn, session: MemberSession, state: MemberSnapshot, text: String): Long? {
        requireGroup(!state.running && !state.requests && !state.queued && session.stored == turn.stored &&
            state.rows.size == turn.before && sha(text) == turn.signature, TURN_CHANGED)
        val body = json("session_id" to state.runtime, "text" to text)
        if (canonical) body.put("input_id", turn.id)
        com.hqbot.android.ensureOrdinaryMessage(body.optString("text"))
        val result = gateway.call("prompt.submit", body, session.profile)
        if (canonical) {
            requireGroup(result.obj("ref").str("session_id") == state.runtime &&
                result.str("status") in setOf("started", "queued", "terminal") &&
                (result.isNull("input_id") || result.str("input_id") == turn.id), TURN_CHANGED)
        } else requireGroup(result.str("status") in setOf("streaming", "queued", "accepted"), TURN_CHANGED)
        return result.count("execution_generation")
    }

    suspend fun interrupt(turn: MemberTurn, session: MemberSession): Boolean {
        val state = read(session)
        state.confirm(turn)
        if (!state.running && !state.requests) return false
        val params = json("session_id" to state.runtime)
        if (canonical) params.put("execution_generation", state.generation ?: refuse(TURN_CHANGED)).put("hold_queue", true)
        val result = gateway.call("session.interrupt", params, session.profile)
        if (canonical) {
            requireGroup(result.obj("ref").str("session_id") == state.runtime &&
                result.count("execution_generation") != null, UNCONFIRMED)
        } else requireGroup(result.str("status") in setOf("interrupted", "not_interrupted"), UNCONFIRMED)
        return result.str("status") != "not_interrupted"
    }

    suspend fun answer(turn: MemberTurn, session: MemberSession, item: Decision, answer: String) {
        val state = read(session)
        requireGroup(state.decisions(turn, canonical).count { it == item } == 1 && item.permits(answer) &&
            turn.id == item.task && state.runtime == item.session && !turn.stopped, TURN_CHANGED)
        val approving = item.kind == "approval"
        if (canonical) {
            val body = json("session_id" to state.runtime, "execution_generation" to (state.generation ?: refuse(TURN_CHANGED)),
                "prompt_id" to item.request)
            body.put(if (approving) "choice" else "answer", answer)
            val result = gateway.call(if (approving) "approval.respond" else "clarify.respond", body, session.profile)
            requireGroup(result.str("status") == "resolved" && result.str("prompt_id") == item.request, UNCONFIRMED)
        } else if (approving) {
            val result = gateway.call("approval.respond", json("session_id" to state.runtime,
                "request_id" to item.request, "choice" to answer), session.profile)
            requireGroup(result.count("resolved") == 1L, UNCONFIRMED)
        } else {
            requireGroup(item.questionId.validKey(), TURN_CHANGED)
            val result = gateway.call("clarify.lock", json("request_id" to item.request, "question_id" to item.questionId,
                "answer" to answer), session.profile)
            requireGroup(result.str("status") == "ok", UNCONFIRMED)
        }
    }
}
