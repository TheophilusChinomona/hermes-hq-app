package com.hqbot.android.clawlive

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.hqbot.android.*
import com.hqbot.android.viewer.*
import kotlinx.coroutines.CancellationException

private enum class Tool(val label: String) { Terminal("Terminal"), Browser("Browser"), Desktop("Desktop") }

@Composable
internal fun LivePage(api: ClawGateway, current: () -> Boolean) {
    if (!current()) {
        EmptyState("Live view paused", "Return to the connected gateway to select a session.")
        return
    }
    val live = remember(api) { api.liveView(current) }
    val tools = buildList {
        if (live.allowed("terminal.list")) add(Tool.Terminal)
        if (live.allowed(BROWSER)) add(Tool.Browser)
        if (live.allowed(DESKTOP) && live.allowed(RELEASE) || live.allowed("computer.status")) add(Tool.Desktop)
    }
    if (tools.isEmpty()) {
        EmptyState("No live sessions", "Check the viewing permissions for this gateway.")
        return
    }
    var selected by remember(tools) { mutableStateOf(tools.first()) }
    var profile by remember { mutableStateOf("") }
    var revision by remember { mutableIntStateOf(0) }
    var confirm by remember { mutableStateOf<LiveShell?>(null) }
    var target by remember { mutableStateOf<LiveTarget?>(null) }
    fun done() {
        target = null
        revision++
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                tools.forEach { tool ->
                    FilterChip(tool == selected, { selected = tool }, { Text(tool.label) })
                }
            }
            ActionIcon("Refresh sessions", Icons.Outlined.Refresh) { revision++ }
        }
        Text("@" + api.profile + " · View only", Modifier.padding(horizontal = 20.dp, vertical = 8.dp), color = muted)
        when (selected) {
            Tool.Terminal -> Remote(live, revision, read = { live.sessions() }) { rows, _ ->
                LazyColumn(Modifier.fillMaxSize()) {
                    if (rows.isEmpty()) item { Text("No terminals are open.", Modifier.padding(20.dp)) }
                    items(rows, key = { it.id }) { row ->
                        val state = when {
                            row.ended -> "Ended"
                            row.attached == true -> "In use"
                            row.owner?.startsWith("agent:") == true -> "Agent session"
                            !row.available -> "Unavailable"
                            !live.allowed(ATTACH) -> "Detached"
                            else -> "View output"
                        }
                        LinkRow(row.label, "terminal", listOfNotNull(row.size, state).joinToString(" · "),
                            if (row.available && live.allowed(ATTACH)) ({ confirm = row }) else null)
                    }
                }
            }
            Tool.Browser -> Remote(live, profile, revision, read = { live.browser(profile) }) { status, _ ->
                LazyColumn(Modifier.fillMaxSize()) {
                    if (status.profiles.isNotEmpty()) item {
                        Section("Browser profile")
                        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            status.profiles.forEach { name ->
                                FilterChip(status.active == name, { profile = name }, { Text(name) })
                            }
                        }
                    }
                    item { Section("Open tabs") }
                    if (status.tabs.isEmpty()) item {
                        Text(if (status.running) "No tabs are open in this profile." else "The browser is stopped.",
                            Modifier.padding(20.dp), color = muted)
                    }
                    items(status.tabs, key = { it.id }) { row ->
                        LinkRow(row.label, "browser", row.site ?: "New tab", { target = row })
                    }
                }
            }
            Tool.Desktop -> if (live.allowed(DESKTOP) && live.allowed(RELEASE)) {
                Remote(live, revision, read = { live.desktops() }) { displays, _ ->
                    LazyColumn(Modifier.fillMaxSize()) {
                        item { Section("Watch a desktop") }
                        items(displays, key = { it.kind + "/" + it.id }) { row ->
                            LinkRow(row.label, "computer", when (row.kind) {
                                "node" -> "Node"
                                "environment" -> "Cloud worker"
                                else -> "Host"
                            }, { target = row })
                        }
                    }
                }
            } else {
                com.hqbot.android.clawpages.ClawWorkspace("openclaw:live", api, { it == "computer.status" && api.can(it) }) {}
            }
        }
    }
    confirm?.let { shell ->
        AlertDialog(onDismissRequest = { confirm = null }, title = { Text("View " + shell.label + "?") },
            text = { Text("OpenClaw will attach this phone to the detached session. You can read the output while this window is open.") },
            dismissButton = { TextButton({ confirm = null }) { Text("Cancel") } },
            confirmButton = { Button({
                if (confirm == shell && live.allowed(ATTACH)) target = shell
                confirm = null
            }) { Text("View output") } })
    }
    target?.let { view ->
        Dialog(::done, properties = DialogProperties(usePlatformDefaultWidth = false, securePolicy = SecureFlagPolicy.SecureOn)) {
            Surface(Modifier.fillMaxSize()) {
                Column(Modifier.fillMaxSize().safeDrawingPadding()) {
                    Header(view.label, "Live Workspace", ::done)
                    if (view is LiveShell) TerminalView(live, view, ::done)
                    else {
                        val screen = remember(live, view) { ClawScreen(api, live, view) }
                        ViewerLifetime(screen)
                        when (screen.state.step) {
                            ViewerStep.Stopped, ViewerStep.Error -> EmptyState("Viewing stopped",
                                screen.state.message ?: "Select another session to continue.", "Sessions", ::done)
                            else -> Watching(screen, ::done)
                        }
                    }
                }
            }
        }
    }
}

@Composable private fun TerminalView(live: LiveConnection, shell: LiveShell, close: () -> Unit) {
    val focused = LocalWindowInfo.current.isWindowFocused
    var started by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    var failure by remember { mutableStateOf("") }
    var size by remember { mutableIntStateOf(14) }
    val scroll = rememberScrollState()
    LaunchedEffect(live, focused) {
        if (!focused) {
            text = ""
            if (started) failure = "Viewing stopped when this window lost focus."
            return@LaunchedEffect
        }
        if (started) return@LaunchedEffect
        started = true
        failure = try {
            live.follow(shell) { update ->
                val following = scroll.maxValue == Int.MAX_VALUE || scroll.value >= scroll.maxValue - 5
                text = update
                if (following) { withFrameNanos { }; scroll.scrollTo(scroll.maxValue) }
            }
        } catch (cancel: CancellationException) { throw cancel }
        catch (_: Exception) { "The terminal changed or stopped sending output. Select the session again." }
        text = ""
    }
    if (failure.isNotEmpty()) {
        EmptyState("Viewing stopped", failure, "Sessions", close)
    } else if (focused) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("View only", modifier = Modifier.weight(1f), color = muted)
                TextButton({ size -= 2 }, enabled = size > 10) { Text("Smaller") }
                TextButton({ size += 2 }, enabled = size < 28) { Text("Larger") }
            }
            Box(Modifier.weight(1f).fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer)
                .horizontalScroll(rememberScrollState()).verticalScroll(scroll).padding(12.dp)) {
                Text(text.ifEmpty { "Waiting for output…" }, Modifier.testTag("claw.terminal.output"),
                    fontFamily = FontFamily.Monospace, fontSize = size.sp, lineHeight = (size + 4).sp, softWrap = false)
            }
            TextButton(close, modifier = Modifier.align(Alignment.End).padding(8.dp)) { Text("Stop viewing") }
        }
    }
}
