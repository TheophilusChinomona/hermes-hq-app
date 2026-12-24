package com.hqbot.android

import android.os.SystemClock
import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val TOOL_BREAK = Regex("[^\\p{L}]+")

/** Match BotMood's named tools before looking at individual connector verbs. */
internal fun toolExpression(raw: String): String? {
    val name = raw.trim().removePrefix("functions.").lowercase()
    when (name) {
        "" -> return null
        "terminal", "execute_code", "process_manage", "close_terminal" -> return "running"
        "read_terminal", "read_file", "web_extract", "skill_view", "vision_analyze", "video_analyze" -> return "reading"
        "web_search", "search_files", "session_search", "x_search", "skills_list" -> return "searching"
        "write_file", "patch", "memory", "todo", "todo_list", "cronjob_manage", "skill_manage" -> return "writing"
        "message_agent", "send_message", "delegate_task" -> return "messaging"
        "image_generate", "video_generate", "text_to_speech" -> return "creating"
        "clarify" -> return "asking"
    }
    if (WatchKind.tool(name) != null) return "browsing"
    val words = name.split(TOOL_BREAK).toSet()
    fun has(vararg terms: String) = terms.any { it in words }
    return when {
        has("search", "find", "query", "lookup", "list") -> "searching"
        has("send", "reply", "post", "message", "email", "mail", "notify", "invite", "share", "forward", "comment") -> "messaging"
        has("image", "video", "audio", "speech", "generate", "render", "draw") -> "creating"
        has("create", "update", "write", "edit", "add", "insert", "patch", "upload", "delete", "remove", "set", "save", "move") -> "writing"
        has("get", "read", "fetch", "view", "open", "download", "retrieve", "describe", "show") -> "reading"
        has("browser", "browse", "navigate", "click", "scroll", "screenshot", "screen", "computer") -> "browsing"
        else -> "running"
    }
}

internal val String.faceLabel: String get() = when (this) {
    "success" -> "Reply complete"
    "failure" -> "Reply failed"
    "asking" -> "Waiting for your answer"
    "running" -> "Running a tool"
    "browsing" -> "Using the browser or computer"
    else -> replaceFirstChar { it.uppercase() }
}

private const val DWELL = 2_200L
private const val STALE = 20 * 60_000L

private data class FaceSignal(val name: String, val since: Long, val heard: Long = since, val next: String? = null) {
    val once get() = name == "success" || name == "failure"
    val due get() = when {
        once -> since + if (name == "success") 2_400L else 1_900L
        next != null -> since + DWELL
        else -> heard + STALE
    }

    fun advance(step: String, now: Long): FaceSignal = when {
        step == name && !once -> copy(heard = now, next = null)
        step == "success" || step == "failure" || name == "thinking" || once || now >= since + DWELL ->
            FaceSignal(step, now)
        else -> copy(heard = now, next = step)
    }
}

/** Lives for one account. Only a displayed change invalidates Compose, even during rapid deltas. */
internal class FaceSignals(
    private val scope: () -> CoroutineScope,
    private val clock: () -> Long = { SystemClock.elapsedRealtime() },
) {
    private val visible = mutableStateMapOf<String, String>()
    private val signals = mutableMapOf<String, FaceSignal>()
    private val timers = mutableMapOf<String, Job>()

    fun reset() {
        timers.values.forEach(Job::cancel)
        timers.clear()
        signals.clear()
        visible.clear()
    }

    fun drop(key: String) {
        timers.remove(key)?.cancel()
        signals.remove(key)
        visible.remove(key)
    }

    private fun put(key: String, signal: FaceSignal) {
        val former = signals.put(key, signal)
        visible[key] = signal.name
        // A stream can extend the deadline many times a second. The existing timer can recheck it.
        if (former != null && former.due <= signal.due && timers[key]?.isActive == true) return
        timers.remove(key)?.cancel()
        timers[key] = scope().launch {
            while (true) {
                val current = signals[key] ?: break
                val now = clock()
                if (now < current.due) {
                    delay(current.due - now)
                } else if (current.next != null && now < current.heard + STALE) {
                    signals[key] = FaceSignal(current.next, now, current.heard)
                    visible[key] = current.next
                } else {
                    signals.remove(key)
                    // Remember an expired step until the next verified event. Reading an old
                    // running snapshot must never restart a motion after a missed ending.
                    if (current.once) visible.remove(key) else visible[key] = ""
                    break
                }
            }
            timers.remove(key)
        }
    }

    fun restored(chat: ChatSnapshot) {
        val key = chat.thread.key
        if (chat.running) {
            if (key !in visible || signals[key]?.once == true)
                put(key, FaceSignal(chat.faceActivity(includeQuestions = false), clock()))
        } else if (signals[key]?.once != true) drop(key)
    }

    /** Called only after account, subscription, replay and duplicate admission checks. */
    fun accept(before: ChatSnapshot, after: ChatSnapshot, event: GatewayEvent) {
        val key = after.thread.key
        val payload = event.payload
        val now = clock()
        if (event.replayed) {
            if (event.name in setOf("message.complete", "turn.complete", "turn.error", "turn.interrupted", "error"))
                drop(key)
            else if (after.running && key !in visible) visible[key] = ""
            return
        }
        val step = when (event.name) {
            "message.complete", "turn.error", "error", "turn.complete", "turn.interrupted", "session.interrupt" -> {
                if (after.running) return
                if (event.name in setOf("turn.interrupted", "session.interrupt") ||
                    payload.text("status") in setOf("interrupted", "cancelled", "canceled")) return drop(key)
                if (event.name == "turn.complete" && !before.running) return
                val failed = event.name in setOf("error", "turn.error") ||
                    payload.text("status").let { "error" in it || it == "failed" }
                if (!failed && !before.running && before.rows === after.rows) return drop(key)
                if (failed) "failure" else "success"
            }
            "turn.started", "message.start", "thinking.delta", "reasoning.delta", "reasoning.available",
            "tool.complete", "tool.end" -> "thinking"
            "tool.start", "tool.started", "tool.generating" ->
                if (payload.publicBlock()) toolExpression(payload.text("name", "tool_name")) ?: return else return
            "message.delta", "message.replace", "message.interim" -> "replying"
            "session.info" -> return restored(after)
            else -> return
        }
        if (!after.running && step != "success" && step != "failure") return
        val previous = signals[key]?.takeIf { before.generation == after.generation }
        put(key, previous?.advance(step, now) ?: FaceSignal(step, now))
    }

    fun forBot(profile: String, selected: String?, chats: Collection<ChatSnapshot>): String {
        var result = ""
        var priority = 0
        for (chat in chats) {
            if (chat.thread.profile != profile) continue
            val expression = expression(chat)
            if (expression.isEmpty()) continue
            if (expression == "asking") return expression
            val rank = (if (chat.running) 3 else 1) + if (chat.thread.key == selected) 1 else 0
            if (rank > priority) {
                result = expression
                priority = rank
            }
        }
        return result
    }

    fun expression(chat: ChatSnapshot): String {
        if (chat.questions.any { !it.expired() }) return "asking"
        val name = visible[chat.thread.key]
        if (chat.running) return name ?: chat.faceActivity(includeQuestions = false)
        return name?.takeIf { it == "success" || it == "failure" }.orEmpty()
    }
}
