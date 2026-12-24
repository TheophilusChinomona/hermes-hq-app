package com.hqbot.android

import android.app.Activity
import android.app.KeyguardManager
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.*
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.encodeUtf8
import java.util.concurrent.atomic.AtomicBoolean

internal const val TERMINAL_PATH = "/api/plugins/hermes-hq-push/terminal"
internal fun terminalId() = id().replace("-", "")
internal fun terminalQuery(session: String, cols: Int, rows: Int, since: Long): Map<String, String> {
    require(session.matches(Regex("[a-f0-9]{32}")) && cols in 12..240 && rows in 4..120 && since >= 0)
    return mapOf("session" to session, "cols" to cols.toString(), "rows" to rows.toString(), "since" to since.toString())
}

private class TerminalStream(private val gateway: HermesGateway, private val session: String,
                             private val scope: CoroutineScope) {
    val buffer = TerminalBuffer(48, 30)
    var rendered by mutableStateOf("")
        private set
    var status by mutableStateOf("Connecting…")
        private set
    var connection by mutableLongStateOf(0L)
        private set
    var connected by mutableStateOf(false)
        private set
    var ended by mutableStateOf(false)
        private set
    private var queued: Job? = null
    private var socket: WebSocket? = null
    private var run: Job? = null
    private var generation = 0L

    private fun repaint() {
        if (queued?.isActive == true) return
        queued = scope.launch {
            delay(28)
            rendered = buffer.visible(connected)
        }
    }

    fun start() {
        stop()
        ended = false
        val expected = generation
        run = scope.launch {
            var failures = 0
            while (isActive && expected == generation) {
                val closed = CompletableDeferred<Int>()
                val ready = CompletableDeferred<Unit>()
                status = if (failures > 0) "Reconnecting…" else "Connecting…"
                val listener = object : WebSocketListener() {
                    private val open = AtomicBoolean(false)
                    override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                        if (!open.get() || bytes.size > 4 * 1024 * 1024) {
                            closed.complete(4400)
                            return
                        }
                        scope.launch {
                            if (webSocket === socket && generation == expected && connected) {
                                buffer.receive(bytes.toByteArray())
                                repaint()
                            }
                        }
                    }
                    override fun onMessage(webSocket: WebSocket, text: String) {
                        if (text.length > 65536) { closed.complete(4400); return }
                        val frame = runCatching { parseObject(text) }.getOrNull() ?: return
                        when (frame.text("type")) {
                            "ready" -> {
                                if (!open.compareAndSet(false, true)) return
                                scope.launch {
                                    if (webSocket !== socket || generation != expected) return@launch
                                    val offset = frame.optLong("offset", 0)
                                    if (offset < 0) { closed.complete(4400); return@launch }
                                    buffer.resume(offset, frame.optBoolean("resumed"))
                                    failures = 0
                                    connection++
                                    connected = true
                                    status = if (frame.optBoolean("resumed")) "Resumed" else "Connected"
                                    repaint()
                                    sendSize()
                                    ready.complete(Unit)
                                }
                            }
                            "ping" -> webSocket.send("""{"type":"ping"}""")
                            "exit" -> closed.complete(1000)
                        }
                    }
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                        closed.complete(when (response?.code) { 401, 403 -> 4403; 404 -> 404; else -> 0 })
                    }
                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { closed.complete(code) }
                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { closed.complete(code) }
                }
                val code = try {
                    val candidate = gateway.pluginStream(TERMINAL_PATH,
                        terminalQuery(session, buffer.cols, buffer.rows, buffer.offset), listener)
                    if (expected != generation || !isActive) { candidate.cancel(); return@launch }
                    socket = candidate
                    val watchdog = launch { delay(15000); if (!ready.isCompleted) closed.complete(0) }
                    val code = closed.await()
                    watchdog.cancel()
                    code
                } catch (e: CancellationException) { throw e }
                catch (e: GatewayError) { if (e.code in listOf(401, 403)) 4403 else 0 }
                catch (_: Exception) { 0 }
                if (generation != expected) return@launch
                connected = false
                socket?.close(1000, "Leaving")
                socket = null
                repaint()
                val issue = when (code) {
                    1000 -> "Shell ended"
                    4409 -> "This shell is open elsewhere."
                    4403 -> "Terminal access is off on the gateway."
                    4501 -> "This gateway doesn’t support a terminal."
                    4429 -> "End another shell before opening a new one."
                    404 -> "Check the Hermes HQ plugin and gateway routing."
                    4400, 4500 -> "The gateway refused this shell."
                    else -> null
                }
                if (issue != null || ++failures > 4) {
                    ended = true
                    status = issue ?: "Disconnected. Reopen the shell to retry."
                    break
                }
                status = "Connection interrupted"
                delay((1L shl failures.coerceAtMost(3)) * 500)
            }
        }
    }
    private fun sendSize() {
        if (connected) socket?.send(obj("type" to "resize", "rows" to buffer.rows, "cols" to buffer.cols).toString())
    }
    fun resize(cols: Int, rows: Int) {
        if (buffer.cols == cols && buffer.rows == rows) return
        buffer.resize(cols, rows)
        sendSize()
        repaint()
    }
    fun type(input: String) = connected && input.isNotEmpty() && input.length <= 8192 &&
        socket?.send(input.encodeUtf8()) == true
    fun stop(finish: Boolean = false) {
        generation++
        run?.cancel()
        queued?.cancel()
        if (finish && connected) socket?.send("""{"type":"end"}""")
        socket?.close(1000, "Leaving")
        socket = null
        connected = false
        if (finish) { buffer.reset(); rendered = ""; status = "Shell ended"; ended = true }
    }
}

@Composable internal fun TerminalPage(m: HqModel, api: HqApi) {
    val account = m.account ?: return
    if (api !is HermesGateway) {
        EmptyState("Connect to a computer", "Terminal uses a Hermes gateway with the HQ plugin. The sample workspace has no shell.",
            "Gateways") { m.navigate("gateway") }
        return
    }
    val owner = remember(account) { account.terminalOwner() }
    key(api, owner) { TerminalAccess(m, api, account, owner) }
}

@Suppress("DEPRECATION")
@Composable private fun TerminalAccess(m: HqModel, api: HermesGateway, account: Account, owner: String) {
    val context = LocalContext.current
    val keyguard = context.getSystemService(KeyguardManager::class.java)
    val book = remember(m.prefs, owner) { TerminalBook.read(m.prefs, owner) }
    val secure = keyguard.isDeviceSecure
    var active by remember { mutableStateOf(false) }
    var challenge by remember { mutableStateOf(false) }
    var forget by remember { mutableStateOf(false) }
    fun onGateway() = m.account == account && m.api === api && m.currentGateway(api) &&
        !m.switching && !m.credentialsForm && m.nav.page == "terminal"
    fun enabled() = onGateway() && !api.readOnly && !m.readOnly
    fun save(value: TerminalBook) {
        if (enabled() && m.inForeground && value.owner == owner) m.set(TERMINAL_PREFS, value.json())
    }
    val unlock = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        active = challenge && enabled() && result.resultCode == Activity.RESULT_OK &&
            TerminalBook.read(m.prefs, owner) != null
        challenge = false
    }
    LifecycleResumeEffect(api) {
        onPauseOrDispose { active = false; forget = false }
    }
    if (book == null) {
        if (!enabled()) {
            EmptyState("Terminal isn’t available", "Use a connected, writable Hermes gateway.")
            return
        }
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
            EmptyState("Turn on Terminal for " + account.name + "?",
                "Terminal can run commands and change files on this computer as the user running Hermes. " +
                    "All Bots on this gateway share its shells. This choice stays on this device.",
                "Turn on") {
                if (enabled() && m.inForeground) {
                    val legacy = if (!m.prefs.has(TERMINAL_PREFS)) m.prefs.namesOf("terminalTabs") else emptyList()
                    save(TerminalBook.enable(owner, legacy))
                    if (m.prefs.has("terminalTabs")) m.set("terminalTabs", null)
                }
            }
            TextButton({ m.back() }) { Text("Not now") }
        }
        return
    }
    if (!active || !enabled() || !m.inForeground) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
            val action = if (!enabled()) "" else if (secure) "Unlock and connect" else "Connect to terminal"
            EmptyState("Open a terminal on " + account.name + "?",
                if (!enabled()) "Terminal needs a writable connection to this computer."
                else "Closing Terminal disconnects it here. Shells can keep running on the computer for 15 minutes.", action) {
                if (!enabled() || !m.inForeground || challenge) return@EmptyState
                if (!secure) active = true
                else {
                    val intent = keyguard.createConfirmDeviceCredentialIntent("Unlock Terminal", account.name)
                    try {
                        if (intent == null) m.notice = "Device unlock is unavailable."
                        else { challenge = true; unlock.launch(intent) }
                    } catch (_: Exception) {
                        challenge = false
                        m.notice = "Device unlock is unavailable."
                    }
                }
            }
            TextButton({ forget = true }) { Text("Remove Terminal access") }
        }
        if (forget) Confirm("Remove Terminal access for " + account.name + "?",
            "Forget all shell tabs on this device. Disconnected shells may remain on the computer for 15 minutes.",
            "Remove access", { forget = false }, true) {
            forget = false
            if (m.account == account && m.inForeground) {
                challenge = false
                m.set(TERMINAL_PREFS, null)
                m.set("terminalTabs", null)
            }
        }
        return
    }
    if (book.tabs.isEmpty()) {
        LaunchedEffect(book) { if (active) save(book.add()) }
        return
    }
    val index = book.tabs.indexOfFirst { it.id == book.selected }
    val tabs = book.tabs
    val current = tabs.getOrNull(index)?.id ?: return
    fun authorized() = active && enabled() && m.inForeground &&
        TerminalBook.read(m.prefs, owner)?.selected == current
    var request by remember(current) { mutableStateOf(false) }
    var options by remember(current) { mutableStateOf(false) }
    val window = (context as? Activity)?.window
    DisposableEffect(window) {
        val hadFlag = (window?.attributes?.flags ?: 0) and WindowManager.LayoutParams.FLAG_SECURE != 0
        window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { if (!hadFlag) window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
    if (options) TerminalOptions(book, index, { options = false }) {
        if (authorized()) save(it)
        options = false
    }
    key(current) {
        val scope = rememberCoroutineScope()
        val stream = remember { TerminalStream(api, current, scope) }
        var input by remember { mutableStateOf("") }
        var hidden by remember { mutableStateOf(false) }
        var review by remember(stream.connection, stream.connected) { mutableStateOf<TerminalLines?>(null) }
        DisposableEffect(stream) { if (authorized()) stream.start(); onDispose { stream.stop() } }
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
                tabs.indices.forEach { i ->
                    FilterChip(i == index, { if (authorized()) save(book.choose(tabs[i].id)) },
                        { Text(tabs[i].title(i), maxLines = 1) }, Modifier.padding(horizontal = 4.dp)
                            .testTag("terminal.tab." + i))
                }
                if (tabs.size < TERMINAL_LIMIT) ActionIcon("New shell", Icons.Rounded.Add) { if (authorized()) save(book.add()) }
                ActionIcon("Shell options", Icons.Rounded.Tune) { options = true }
                ActionIcon("Close shell", Icons.Rounded.Close) { request = true }
            }
            Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stream.status, Modifier.weight(1f), color = muted)
                if (stream.ended) TextButton({ if (authorized()) stream.start() }) { Text("Connect") }
                else TextButton({ active = false }) { Text("Disconnect") }
            }
            val scroll = rememberScrollState()
            val density = LocalDensity.current
            LaunchedEffect(stream.rendered) { scroll.scrollTo(scroll.maxValue) }
            var viewport by remember { mutableStateOf(androidx.compose.ui.unit.IntSize.Zero) }
            val height = (book.size + 5).sp
            LaunchedEffect(viewport, book.size, density) {
                if (viewport.width > 0 && viewport.height > 0) with(density) {
                    stream.resize((viewport.width / (book.size * .604f).sp.toPx()).toInt(),
                        (viewport.height / height.toPx()).toInt())
                }
            }
            Box(Modifier.fillMaxWidth().weight(1f).background(Color(0xff15171d)).padding(10.dp)
                .onSizeChanged { viewport = it }.verticalScroll(scroll).horizontalScroll(rememberScrollState())) {
                SelectionContainer {
                    Text(stream.rendered, color = Color(0xffe1e8ed), fontFamily = FontFamily.Monospace, fontSize = book.size.sp,
                        lineHeight = height, softWrap = false)
                }
            }
            Row(Modifier.horizontalScroll(rememberScrollState())) {
                listOf("Esc" to "\u001b", "Tab" to "\t", "Ctrl-C" to "\u0003", "Ctrl-D" to "\u0004",
                    "↑" to "\u001b[A", "↓" to "\u001b[B", "←" to "\u001b[D", "→" to "\u001b[C",
                    "⌫" to "\u007f").forEach { (title, code) ->
                    TextButton({ if (authorized()) stream.type(code) }, enabled = stream.connected) { Text(title) }
                }
            }
            fun submit(enter: Boolean) {
                if (!authorized() || review != null || !stream.connected) return
                val lines = TerminalLines(input, enter, stream.connection)
                if ('\n' in input) {
                    if (input.isBlank() || hidden) m.notice = "Review multiple lines with masking off."
                    else review = lines
                } else if (stream.type(lines.bytes)) input = ""
                else m.notice = "Check the terminal connection. Review the line before retrying."
            }
            review?.let { lines ->
                ReviewTerminalLines(lines, tabs[index].title(index), { review = null }) {
                    if (review == lines && authorized() && stream.connected && !hidden &&
                        lines.matches(input, stream.connection) && stream.type(lines.bytes)) input = ""
                    else m.notice = "The connection changed. Review the input again."
                    review = null
                }
            }
            Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(input, { value ->
                    val next = terminalInput(value)
                    if (next == null) m.notice = "Use up to 128 lines without control characters."
                    else if (hidden && '\n' in next) m.notice = "Turn off masking before pasting multiple lines."
                    else input = next
                }, Modifier.weight(1f).testTag("terminal.input"), enabled = stream.connected, maxLines = 4,
                    visualTransformation = if (hidden) PasswordVisualTransformation() else VisualTransformation.None,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send,
                        keyboardType = if (hidden) KeyboardType.Password else KeyboardType.Ascii),
                    keyboardActions = KeyboardActions(onSend = { submit(true) }),
                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, color = ink),
                    label = { Text("Input") }, trailingIcon = {
                        ActionIcon("Mask input", if (hidden) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility) { hidden = !hidden }
                    })
                TextButton({ submit(false) }, enabled = stream.connected && input.isNotEmpty()) { Text("Type") }
                IconButton({ submit(true) }, enabled = stream.connected) { Icon(Icons.Rounded.KeyboardReturn, "Enter") }
            }
        }
        if (request) {
            val end = stream.connected
            Confirm(if (end) "End this shell?" else "Forget this shell?", if (end) "This stops its running work."
                else "The disconnected shell may stay on the gateway for 15 minutes.", if (end) "End shell" else "Forget",
                { request = false }, true) {
                request = false
                if (authorized()) {
                    stream.stop(end)
                    save(book.remove())
                    if (tabs.size == 1) active = false
                }
            }
        }
    }
}
