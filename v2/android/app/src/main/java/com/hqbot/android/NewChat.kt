package com.hqbot.android

import org.json.JSONObject

/** Only Bot Chat and the native per-task and per-goal chats use a fixed hidden title. */
internal fun newChatParams(thread: ThreadRef, draft: Draft, project: ChatLocation?, authority: Boolean,
                           model: ModelChoice = ModelChoice()): JSONObject {
    require(thread.fresh && draft.input.isNotBlank())
    if (!thread.hidden && (draft.title.trim().equals("Bot Chat", true) || draft.title.length > 100))
        throw GatewayError("Choose a different chat title, up to 100 characters.")
    val work = thread.planChat
    if (work != null && (!thread.hidden || work.sid.isNotEmpty() || work.profile != thread.profile ||
        thread.origin != null || thread.projectId.isNotEmpty() || project != null || thread.cwd.isNotEmpty())) throw statusError(409)
    val body = obj("profile" to thread.profile, "source" to if (authority) "gui" else "desktop",
        "follow_profile_config" to true, "title" to (work?.sessionTitle ?: "Bot Chat").takeIf { thread.hidden },
        "hidden" to true.takeIf { thread.hidden })
    if (project != null) {
        if (project.profile != thread.profile || project.id != thread.projectId) throw statusError(409)
        val fields = project.fields()
        for (key in fields.keys()) body.put(key, fields.get(key))
    } else if (thread.cwd.isNotBlank()) {
        body.put("cwd", thread.cwd).put("cwd_explicit", true)
    }
    if (model.model.isNotBlank()) {
        body.put("model", model.model)
        if (model.provider.isNotBlank()) body.put("provider", model.provider)
    }
    if (model.reasoning.isNotBlank()) body.put(if (authority) "reasoning" else "reasoning_effort", model.reasoning)
    if (authority) body.put("request_id", draft.input) else {
        body.put("idempotency_key", draft.input)
        if (draft.seed.isNotEmpty()) body.put("messages", ThreadSeed.legacy(draft.seed))
    }
    return body
}

internal fun verifyNewChat(thread: ThreadRef, chat: ChatSnapshot, reply: JSONObject, draft: Draft, authority: Boolean) {
    fun changed(): Nothing = throw GatewayError("Hermes couldn’t confirm a new chat. Your draft is saved. Check Sessions before sending.")
    val info = reply.child("info")
    if (thread.profile != chat.thread.profile || chat.thread.sid.isBlank() || chat.runtime.isBlank() || info.optBoolean("archived") ||
        reply.optBoolean("archived") || reply.text("profile").let { it.isNotEmpty() && it != thread.profile }) changed()
    if (thread.planChat != null) {
        val expected = thread.planChat.sessionTitle
        val names = listOfNotNull(reply.opt("title") as? String, info.opt("title") as? String)
        if (names.isEmpty() || names.any { it != expected } || chat.thread.title != expected ||
            chat.thread.protected || chat.running || chat.questions.isNotEmpty() || chat.rows.isNotEmpty() ||
            reply.optBoolean("messages_omitted") || reply.optInt("message_count", 0) != 0 ||
            listOf(info, reply).any { it.has("hidden") && it.opt("hidden") != true }) changed()
        return
    }
    if (thread.hidden) {
        if (!chat.thread.title.equals("Bot Chat", true)) changed()
        return
    }
    val seeded = !authority && draft.seed.isNotEmpty()
    val count = reply.optInt("message_count", if (authority) -1 else 0)
    val expected = if (seeded) ThreadSeed.legacy(draft.seed).length() else 0
    if (chat.thread.protected || chat.thread.title.equals("Bot Chat", true) || chat.running ||
        chat.questions.isNotEmpty() || chat.queue.isNotEmpty() || reply.rows("prompts").isNotEmpty() ||
        reply.rows("open_requests").isNotEmpty() || reply.rows("pending").isNotEmpty() ||
        reply.optBoolean("messages_omitted") || count !in 0..expected || chat.rows.size > expected ||
        (reply.optJSONArray("messages")?.length() ?: 0) > expected ||
        (authority && (reply.text("stored_session_id") != chat.runtime || reply.optJSONObject("info") == null))) changed()
    if (thread.cwd.isNotBlank() && info.text("cwd").trimEnd('/') != thread.cwd.trimEnd('/')) changed()
}
