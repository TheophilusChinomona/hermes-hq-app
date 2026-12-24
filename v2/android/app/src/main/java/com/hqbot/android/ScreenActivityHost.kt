package com.hqbot.android

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hqbot.android.viewer.ACTIVITY_LIMIT
import com.hqbot.android.viewer.BrowserPlugin
import com.hqbot.android.viewer.BrowserSetup
import com.hqbot.android.viewer.browserSetup
import com.hqbot.android.viewer.pluginHealth
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString

internal val watchRoutes = setOf("watch-browser", "watch-computer", "watch-activity")
internal data class WatchOrigin(val api: MobileGateway, val use: ScreenUse)

/** A viewer opened from a notice belongs to the exact gateway, Bot and chat that generated it.
 * Its Back destination stays wherever the person was when they tapped Watch. */
internal class ScreenActivityHost(private val m: HqModel) {
    var state by mutableStateOf(ScreenPresence())
        private set
    private var viewers by mutableStateOf<Map<String, WatchOrigin>>(emptyMap())
    private var clock by mutableStateOf(0L)
    private fun now() = SystemClock.elapsedRealtime()
    fun active(profile: String, sid: String? = null) = state.active(profile, maxOf(clock, now()), sid)
    val origin get() = viewers[m.nav.tab]?.takeIf { it.api === m.api && m.currentGateway(it.api) }

    fun reset() { state = ScreenPresence(); viewers = emptyMap() }
    fun disconnected(profile: String) {
        state = state.drop(profile)
        viewers = viewers.filterValues { it.use.profile != profile && it.api.profile != profile }
    }
    fun dismiss() { state = state.copy(notice = null) }
    fun clearChat(key: String) { state = state.clearChat(key) }

    private fun context() = WatchContext(
        m.inForeground && m.online && !m.credentialsForm && m.memoFor == null && m.activeMemo == null && !m.dictating && m.activeQuestion == null &&
            m.nav.page != "call" && m.prefs.optBoolean("banners", true),
        m.selected?.profile?.takeIf { m.focused },
        m.nav.page in watchRoutes,
        m.bots.filter { it.screenNotice }.mapTo(mutableSetOf()) { it.key })

    fun update(chat: ChatSnapshot, frame: GatewayEvent) {
        if (m.engine == Engine.OPENCLAW || !frame.name.startsWith("tool.") && frame.name !in
            setOf("turn.interrupted", "message.complete", "turn.complete", "turn.error", "error")) return
        state = state.accept(chat, frame, context(), now())
    }

    fun watch(use: ScreenUse) {
        val anchor = m.api
        if (anchor == null || !m.currentGateway(anchor) || m.engine == Engine.OPENCLAW ||
            m.bots.none { it.key == use.profile } || use.expires <= now() ||
            (use !in state.tools && state.browsers.none { it.profile == use.profile && it.browserId == use.browserId &&
                it.browserId.isNotEmpty() && it.ask == use.ask })) {
            dismiss()
            m.notice = "This activity ended. Open the viewer from chat to check again."
            return
        }
        dismiss()
        viewers = viewers + (m.nav.tab to WatchOrigin(anchor, use))
        m.navigate("watch-activity")
    }

    suspend fun expire() {
        while (true) {
            val stamp = now()
            clock = stamp
            state = state.expire(stamp)
            val next = state.next(stamp) ?: return
            delay(maxOf(1L, next - stamp))
        }
    }

    /** A foreground subscription receives a bounded list of sessions. It never opens a frame
     * stream, requests a lease or supplies input. Leaving the app closes the socket. */
    suspend fun follow(api: HermesGateway) {
        val channel = Channel<String>(Channel.CONFLATED)
        var socket: WebSocket? = null
        fun valid() = m.api === api && m.currentGateway(api) && m.inForeground && !m.credentialsForm &&
            m.nav.page !in watchRoutes
        try {
            delay(350)
            if (!valid()) return
            val plugin = withContext(Dispatchers.IO) {
                for (candidate in BrowserPlugin.entries) {
                    val health = api.pluginHealth(candidate.health) ?: continue
                    return@withContext candidate.takeIf { browserSetup(health) == BrowserSetup.Ready }
                }
                null
            } ?: return
            if (!valid()) return
            val listener = object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (text.length <= ACTIVITY_LIMIT && text.toByteArray().size <= ACTIVITY_LIMIT) channel.trySend(text)
                    else channel.close()
                }
                override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                    if (bytes.size <= ACTIVITY_LIMIT) channel.trySend(bytes.utf8()) else channel.close()
                }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { channel.close() }
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { channel.close() }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { channel.close() }
            }
            socket = api.pluginStream(plugin.activity, emptyMap(), listener)
            while (valid()) {
                val text = withTimeoutOrNull(60_000) { channel.receiveCatching().getOrNull() } ?: break
                val profiles = m.bots.mapTo(mutableSetOf()) { it.key }
                val threads = m.threads
                val latest = withContext(Dispatchers.Default) { browserPresence(parseObject(text), profiles, threads, now()) }
                if (!valid()) break
                state = state.browserList(latest, context(), now())
            }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { /* An unavailable optional plugin leaves Chat and the manual viewer usable. */ }
        finally {
            channel.cancel()
            // Retire the metadata subscription independently of a selected viewer.
            socket?.let { if (!it.close(1000, null)) it.cancel() }
            if (m.api === api) state = state.browserList(emptyList(), context(), now())
        }
    }
}
