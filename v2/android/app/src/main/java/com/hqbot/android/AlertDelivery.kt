package com.hqbot.android

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Review always opens the live, authenticated conversation. Nothing in a system intent is an answer. */
internal fun showAlert(context: Context, thread: ThreadRef, item: AlertTarget, previews: Boolean) {
    if (android.os.Build.VERSION.SDK_INT >= 33 &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val manager = context.getSystemService(NotificationManager::class.java)
    val now = timeNow()
    if (!manager.areNotificationsEnabled() || !item.valid(now) || !item.matches(thread)) return
    val kind = item.kind
    manager.createNotificationChannel(NotificationChannel(kind.channel, kind.label, NotificationManager.IMPORTANCE_DEFAULT))
    val intent = Intent(context, MainActivity::class.java).setAction(ACTION_REVIEW)
        .setData(Uri.parse("hq-local://review/" + item.token)).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val open = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT)
    val (title, text) = kind.copy(thread, previews)
    val hidden = NotificationCompat.Builder(context, kind.channel).setSmallIcon(R.drawable.hq_alert)
        .setContentTitle("HQ Bot").setContentText("Open HQ to review an update.").build()
    val ttl = minOf(item.time + 7 * 86400000L, item.deadline.takeIf { it > 0 } ?: Long.MAX_VALUE) - now
    val builder = NotificationCompat.Builder(context, kind.channel).setSmallIcon(R.drawable.hq_alert)
        .setContentTitle(title).setContentText(text).setTimeoutAfter(ttl)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(hidden).setAutoCancel(true).setContentIntent(open)
    if (kind.request) builder.addAction(NotificationCompat.Action.Builder(R.drawable.hq_alert,
        if (kind == AlertKind.APPROVAL) "Review approval" else "Review question", open).setAuthenticationRequired(true).build())
    manager.notify(item.accountKey, item.systemId, builder.build())
}

internal data class ReplyPeek(val target: AlertTarget, val thread: ThreadRef)

internal class AlertDelivery(
    private val context: Context, private val m: HqModel, private val store: LocalStore,
    private val dispatcher: CoroutineDispatcher, private val scope: () -> CoroutineScope
) {
    var peek by mutableStateOf<ReplyPeek?>(null)
        private set

    private fun cancel(target: AlertTarget) {
        context.getSystemService(NotificationManager::class.java).cancel(target.accountKey, target.systemId)
    }

    fun dismissPeek() { peek = null }

    fun clear(filter: (AlertTarget) -> Boolean) {
        val owner = m.account?.key ?: return
        if (m.engine == Engine.DEMO) return
        if (peek?.target?.let(filter) == true) dismissPeek()
        scope().launch(dispatcher) {
            runCatching { store.dismissAlerts(owner, filter = filter).forEach(::cancel) }
        }
    }

    fun questionsChanged(previous: ChatSnapshot?, next: ChatSnapshot) {
        if (previous?.questions == next.questions) return
        val current = next.questions.filterNot(Question::expired)
        val old = previous?.questions.orEmpty()
        if (previous == null || old.any { it !in current }) {
            clear { it.matches(next.thread) && it.kind.request && current.none { question -> it.matchesCurrent(question) } }
        }
        if (previous != null) for (question in current) if (question !in old) {
            post(next.thread, AlertSignal.request(question))
        }
    }

    private fun allowed(thread: ThreadRef, kind: AlertKind): Boolean {
        if (m.engine == Engine.DEMO || !m.online || thread.archived || m.bots.none { it.key == thread.profile }) return false
        if (kind != AlertKind.CREDIT && (thread.fresh || m.focused && m.selected?.key == thread.key)) return false
        return kind.enabled(m.prefs, thread.profile, m.projectFor(thread)) &&
            (m.prefs.optBoolean("notifications") || wantsBanner(kind))
    }

    private fun wantsBanner(kind: AlertKind) = kind == AlertKind.REPLY && m.inForeground &&
        !m.credentialsForm && m.prefs.optBoolean("banners", true) && m.nav.page != "call" && m.memoFor == null && m.activeMemo == null && !m.dictating

    fun post(thread: ThreadRef, signal: AlertSignal) {
        val owner = m.account ?: return
        fun visible(): Boolean {
            if (signal.room.isEmpty()) return allowed(thread, signal.kind)
            return signal.kind == AlertKind.REPLY && m.roomInbox.mayNotify(thread.profile, signal.room) &&
                m.prefs.optBoolean(AlertKind.REPLY.preference, true) &&
                (m.prefs.optBoolean("notifications") || wantsBanner(signal.kind))
        }
        if (!visible()) return
        scope().launch {
            try {
                val target = withContext(dispatcher) { store.claimAlert(owner.key, thread, signal, evicted = ::cancel) }
                    ?: return@launch
                if (m.account != owner) return@launch
                if (!visible() || signal.kind.request &&
                    m.chats[thread.key]?.questions?.none { it.proof() == signal.proof && !it.expired() } != false) {
                    clear { it.token == target.token }
                    return@launch
                }
                if (wantsBanner(signal.kind)) {
                    peek = ReplyPeek(target, thread)
                    clearExternal(target)
                } else if (m.prefs.optBoolean("notifications")) {
                    showAlert(context, thread, target, m.prefs.optBoolean("previews"))
                }
            } catch (_: Exception) { /* Never post a notification if its route could not be saved. */ }
        }
    }

    private fun clearExternal(target: AlertTarget) {
        cancel(target)
        scope().launch(dispatcher) {
            runCatching { store.dismissAlerts(target.accountKey) { it.token == target.token } }
        }
    }

    fun credit(profile: String, event: GatewayEvent): Boolean {
        if (event.name != "notification.show" && event.name != "notification.clear") return false
        val data = event.payload
        val key = data.text("key")
        if (key !in listOf("credits.depleted", "credits.restored")) return true
        if (event.name == "notification.clear") {
            clear { it.profile == profile && it.kind == AlertKind.CREDIT }
        } else if (m.engine == Engine.HERMES && data.text("text").isNotEmpty()) {
            val marker = data.text("id").ifBlank { digest(data.text("text")) }
            post(ThreadRef(profile, "", "Billing"), AlertSignal(AlertKind.CREDIT, key + "/" + marker))
        }
        return true
    }

    fun processClosed(chat: ChatSnapshot, event: GatewayEvent, api: MobileGateway?) {
        if (event.name != "terminal.close" || api !is HermesGateway || !allowed(chat.thread, AlertKind.BACKGROUND)) return
        val process = event.payload.text("process_id").takeIf { it.isNotEmpty() } ?: return
        scope().launch {
            runCatching {
                val result = api.rpc("process.list", obj("session_id" to chat.runtime, "profile" to chat.thread.profile))
                val item = result.rows("processes").singleOrNull { it.text("session_id") == process } ?: return@runCatching
                if (item.text("status") in setOf("running", "starting") || !m.currentGateway(api) ||
                    m.chats[chat.thread.key]?.runtime != chat.runtime) return@runCatching
                post(chat.thread, AlertSignal(AlertKind.BACKGROUND, digest(chat.runtime + "/" + process)))
            }
        }
    }
}
