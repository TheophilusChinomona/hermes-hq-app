package com.hqbot.android

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.SystemClock
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

internal const val LIVE_CHANNEL = "reply-transfers"
internal const val LIVE_ID = 4007

/** No chat, account or provider identifiers cross the Android notification boundary.
 * The token resolves in the current model only and becomes invalid when the transfer ends. */
internal data class ReplyProgress(
    val token: String, val count: Int, val phase: Phase, val done: Int = 0, val total: Int = 0, val route: String = token
) {
    enum class Phase { Sending, Working, Receiving }
    val title get() = if (count > 1) "$count replies in progress" else when (phase) {
        Phase.Sending -> "Sending message"
        Phase.Working -> "Bot is working"
        Phase.Receiving -> "Receiving reply"
    }
    val detail get() = if (total > 0 && count == 1) "$done of $total steps complete" else "Open HQ Bot to follow along."
}

internal fun JSONObject.wantReplyProgress(thread: ThreadRef, demo: Boolean, permitted: Boolean): Boolean =
    !demo && permitted && !thread.fresh && !thread.archived && !thread.protected &&
        optBoolean("notifications") && optBoolean("liveReplies") && AlertKind.REPLY.enabled(this, thread.profile)

internal fun ChatSnapshot.replyProgress(token: String, count: Int, sending: Boolean): ReplyProgress? {
    if ((!running && !sending) || questions.isNotEmpty() || held || thread.archived) return null
    val phase = when {
        !running -> ReplyProgress.Phase.Sending
        rows.lastOrNull()?.let { it.partial && it.role == "assistant" } == true -> ReplyProgress.Phase.Receiving
        else -> ReplyProgress.Phase.Working
    }
    val plain = ReplyProgress(token, count, phase)
    if (count != 1 || !running || activeAdmission.isEmpty()) return plain
    val plan = activity?.frames?.lastOrNull { it.method == "todo.updated" && it.run == activeAdmission } ?: return plain
    val steps = plan.data.rows("todos")
    if (steps.size !in 1..200 || steps.any { it.text("status") !in setOf("pending", "in_progress", "completed") }) return plain
    return plain.copy(done = steps.count { it.text("status") == "completed" }, total = steps.size)
}

/** Owned by the main thread. A service instance can observe only a short-lived progress summary.
 * Starting a new process never reloads a pending send, signs in or opens a socket. */
internal object ReplyTransferStatus {
    var active: ReplyProgress? = null
    fun end(token: String) {
        if (active?.token == token) active = null
    }
}

internal class ReplyTransfer(
    private val app: Context, private val m: HqModel, private val scope: CoroutineScope
) {
    private data class Attached(val owner: String, val key: String, val runtime: String, val started: Long, val route: String = id())
    private val watches = linkedMapOf<String, Attached>()
    private var ticker: Job? = null
    private var token = ""

    private fun permitted(): Boolean {
        val manager = app.getSystemService(NotificationManager::class.java)
        return (android.os.Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED) && manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(LIVE_CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    private fun eligible(ref: ThreadRef) = m.online && !m.credentialsForm &&
        m.prefs.wantReplyProgress(ref, m.engine == Engine.DEMO, m.projectFor(ref)?.allowsNotification("turnDone") != false)

    /** Only invoked from Send while the activity is visible. Never start on a received event,
     * a reopened chat, an alarm or an automatic reconnect. */
    fun begin(chat: ChatSnapshot) {
        val owner = m.account?.key ?: return
        val ref = chat.thread
        if (!m.inForeground || !eligible(ref) || chat.runtime.isBlank() || !permitted()) return
        if (token.isNotEmpty() && token != ReplyTransferStatus.active?.token) end()
        watches.remove(ref.key)
        watches[ref.key] = Attached(owner, ref.key, chat.runtime, SystemClock.elapsedRealtime())
        if (token.isNotEmpty()) {
            refresh()
            return
        }
        token = id()
        val initial = chat.replyProgress(token, 1, true) ?: return end()
        ReplyTransferStatus.active = initial.copy(route = watches.getValue(ref.key).route)
        try {
            ContextCompat.startForegroundService(app, Intent(app, LiveReplyService::class.java).putExtra("token", token))
        } catch (_: RuntimeException) {
            end()
            m.notice = "Android couldn’t start live updates. You can follow the reply in Chat."
            return
        }
        ticker = scope.launch {
            while (token.isNotEmpty()) {
                delay(750)
                refresh()
            }
        }
    }

    fun current(value: String): ThreadRef? {
        if (value.isEmpty() || token.isEmpty() || token != ReplyTransferStatus.active?.token) return null
        val watch = watches.values.singleOrNull { it.route == value } ?: return null
        val chat = m.chats[watch.key] ?: return null
        return chat.thread.takeIf { watch.owner == m.account?.key && watch.runtime == chat.runtime && eligible(it) }
    }

    fun refresh() {
        if (token.isEmpty()) return
        if (ReplyTransferStatus.active?.token != token || !permitted()) return end()
        val now = SystemClock.elapsedRealtime()
        watches.values.removeAll { item ->
            val chat = m.chats[item.key]
            item.owner != m.account?.key || now - item.started >= 6 * 60 * 60_000L ||
                chat == null || item.runtime != chat.runtime || !eligible(chat.thread) ||
                chat.replyProgress(token, watches.size, m.sending[item.key] == true) == null
        }
        val key = watches.keys.lastOrNull() ?: return end()
        val state = m.chats[key]?.replyProgress(token, watches.size, m.sending[key] == true) ?: return end()
        ReplyTransferStatus.active = state.copy(route = watches.getValue(key).route)
    }

    fun end() {
        ReplyTransferStatus.end(token)
        token = ""
        watches.clear()
        ticker?.cancel()
        ticker = null
    }
}
