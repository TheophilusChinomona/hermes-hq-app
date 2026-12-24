package com.hqbot.android.clawlive

import com.hqbot.android.claw.ClawClient
import com.hqbot.android.obj
import com.hqbot.android.viewer.ViewerProblem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import org.json.JSONObject

/** The only non-list methods available through this view are an explicit detached-terminal
 * selection, tab viewing and a read-only desktop observer. All calls stay on one socket epoch. */
internal class LiveConnection(
    private val client: ClawClient,
    private val epoch: Long,
    val agent: String,
    private val selected: () -> Boolean,
    private val terminals: TerminalRelay,
    private val endpoint: String,
    private val network: OkHttpClient?,
    private val pin: String?,
) {
    fun current() = selected() && client.ready && runCatching { client.epoch == epoch }.getOrDefault(false)
    fun allowed(method: String) = current() && client.advertises(method) && client.can(method)
    private suspend fun read(method: String, params: JSONObject = JSONObject()): JSONObject {
        check(allowed(method))
        val data = client.request(epoch, method, params, checkCurrent = { check(current()) })
        check(allowed(method))
        return data.verifyLive(agent)
    }

    suspend fun sessions() = terminals(agent, read("terminal.list"))

    suspend fun follow(shell: LiveShell, show: suspend (String) -> Unit): String {
        check(allowed(ATTACH) && shell.stillSame(sessions().single { it.id == shell.id }))
        val subscription = terminals.open(epoch, shell.id, agent)
        try {
            val result = read(ATTACH, obj("sessionId" to shell.id))
            val screen = withContext(Dispatchers.Default) { TerminalTape(result, shell.id) }
            try {
                var pending = withContext(Dispatchers.Default) { screen.screen() }
                while (allowed(ATTACH)) {
                    if (subscription.lost.get()) error("Terminal paused")
                    show(pending)
                    val first = subscription.packets.receiveCatching().getOrNull() ?: error("Terminal stopped")
                    delay(35)
                    val batch = ArrayList<ShellChunk>()
                    batch += first
                    while (batch.size < 24) batch.add(subscription.packets.tryReceive().getOrNull() ?: break)
                    val ended = batch.filterIsInstance<ShellChunk.Exit>().firstOrNull()
                    if (ended != null) return if (ended.detached) "This terminal detached." else "This terminal ended."
                    pending = withContext(Dispatchers.Default) {
                        for (data in batch) screen.append(data as ShellChunk.Bytes)
                        screen.screen()
                    }
                }
                return "The terminal selection changed."
            } finally { screen.clear() }
        } finally { subscription.close() }
    }

    private suspend fun browserGet(profile: String, path: String): JSONObject {
        require(path in setOf("/", "/profiles", "/tabs"))
        require(profile.isEmpty() || liveKey(profile) == profile)
        return read(BROWSER, obj("method" to "GET", "path" to path, "profile" to profile.ifEmpty { null }))
    }

    suspend fun browser(profile: String): LiveBrowser {
        val choices = browserProfiles(browserGet("", "/profiles").list("profiles"))
        if (profile.isNotEmpty()) check(profile in choices)
        val status = browserGet(profile, "/")
        val active = profile.ifEmpty { liveKey(status.opt("profile"))?.takeIf { it in choices } ?: choices.firstOrNull().orEmpty() }
        if (profile.isNotEmpty()) check(status.isNull("profile") || status.opt("profile") == active)
        val running = status.opt("running") == true
        val tabs = if (running) liveTabs(agent, active, browserGet(active, "/tabs")) else emptyList()
        return LiveBrowser(active, choices, running, tabs)
    }

    suspend fun desktops(): List<LiveDisplay> {
        check(allowed(DESKTOP) && allowed(RELEASE))
        val targets = mutableListOf(LiveDisplay("host", "", "Gateway host"))
        for ((kind, method) in listOf("node" to "node.list", "environment" to "environments.list")) {
            if (!allowed(method)) continue
            try { targets += displays(agent, kind, read(method)) }
            catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { check(current()) }
        }
        return targets
    }

    suspend fun watch(target: LiveTarget, receive: suspend (LiveFeed) -> Unit) {
        val http = network ?: throw ViewerProblem("This connection doesn’t support live viewing.")
        val response = when (target) {
            is LiveTab -> {
                check(browser(target.profile).tabs.singleOrNull { it.id == target.id } == target)
                read(BROWSER, obj("method" to "POST", "path" to "/screencast",
                    "profile" to target.profile.ifEmpty { null },
                    "body" to obj("targetId" to target.id, "maxWidth" to 1280, "maxHeight" to 800, "quality" to 72)))
            }
            is LiveDisplay -> {
                check(target in desktops() && allowed(DESKTOP) && allowed(RELEASE))
                // Capture the allocation even when the page disappears during the response.
                withContext(NonCancellable) {
                    client.request(epoch, DESKTOP, target.request(), checkCurrent = { check(current()) })
                }
            }
            else -> error("Select a display")
        }
        val link = streamPath(response, target is LiveTab)
        try {
            currentCoroutineContext().ensureActive()
            check(current())
            response.verifyLive(agent)
            if (target is LiveDisplay) {
                check(response.opt("transport") == "rfb" && response.opt("control") != true)
            } else if (target is LiveTab) {
                check(response.isNull("targetId") || response.opt("targetId") == target.id)
            }
            val method = if (target is LiveDisplay) DESKTOP else BROWSER
            val feed = LiveFeed(http, endpoint, pin, link, target is LiveTab, { allowed(method) })
            try { receive(feed) } finally { feed.close() }
        } finally {
            if (target is LiveDisplay) withContext(NonCancellable) {
                // Never release a different viewer or use the handle on another connection.
                withTimeoutOrNull(4000) {
                    try { client.request(epoch, RELEASE, obj("wsPath" to link)) }
                    catch (_: Exception) { /* Local stream is always closed. */ }
                }
            }
        }
    }
}
