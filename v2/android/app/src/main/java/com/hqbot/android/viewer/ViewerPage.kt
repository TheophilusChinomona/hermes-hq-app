package com.hqbot.android.viewer

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.DesktopWindows
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogWindowProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import okhttp3.WebSocket
import okhttp3.WebSocketListener

@Composable
fun ViewerPage(
    api: HqApi,
    sessionId: String,
    mode: String,
    stream: suspend (path: String, params: Map<String, String>, listener: WebSocketListener) -> WebSocket,
    onDraft: (String) -> Unit,
    onClose: () -> Unit,
    history: (@Composable (String) -> Unit)? = null,
    labels: Map<String, String> = emptyMap(),
) {
    if (mode != "browser" && mode != "computer") {
        Column(Modifier.padding(16.dp)) {
            Text("This viewer isn’t available.")
            TextButton(onClick = onClose, modifier = Modifier.testTag("viewer.close")) { Text("Back to chat") }
        }
        return
    }

    // Never start discovery on a different account just because the parent recomposed in place.
    val account = api.accountId to api.demo
    var entered by remember { mutableStateOf(account) }
    if (entered != account) {
        BackHandler(onBack = onClose)
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            StatusText("The gateway changed. Viewing stopped.")
            Button(onClick = { entered = account }, modifier = Modifier.testTag("viewer.checkAccount")) {
                Text("Check this gateway")
            }
            TextButton(onClick = onClose, modifier = Modifier.testTag("viewer.close")) { Text("Back to chat") }
        }
        return
    }

    key(api, api.accountId, api.profile, api.demo, mode, sessionId) {
        val profiles = if (api.demo) studioProfiles else (listOf(api.profile) + api.profiles).filter(::validProfile).distinct()
        val initial = if (api.demo) profiles.first { studioName(it) == studioName(api.profile) } else api.profile
        var choice by remember { mutableStateOf(initial) }
        val profile = choice.takeIf { it in profiles } ?: initial
        var attempt by remember { mutableIntStateOf(0) }
        val target = ViewerTarget(api.accountId, api.profile, profile, sessionId, mode == "browser", api.demo, labels[profile])
        val session = remember(target, attempt) {
            when {
                target.demo -> StudioViewer(api, target)
                target.browser -> WatchBrowser(api, target, stream)
                else -> ComputerViewer(api, target, stream)
            }
        }
        key(session) {
            ViewerLifetime(session)
            val state = session.state
            var drafting by remember { mutableStateOf(false) }
            val close = {
                session.stop()
                onClose()
            }
            val back: () -> Unit = { if (drafting) drafting = false else close() }
            BackHandler(onBack = back)
            val maxHeight = LocalConfiguration.current.screenHeightDp.coerceAtLeast(240).dp
            Surface(
                modifier = Modifier.fillMaxSize().heightIn(max = maxHeight).testTag("viewer.$mode")
                    .onPreviewKeyEvent {
                        if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                            back()
                            true
                        } else false
                    },
                color = MaterialTheme.colorScheme.surface,
            ) {
                if (state.step == ViewerStep.Live || state.step == ViewerStep.Connecting) {
                    Watching(session, onStop = { session.stop("Viewing stopped.") })
                } else {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                        Column(
                            Modifier.widthIn(max = 720.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                                .padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(16.dp),
                        ) {
                            if (drafting) {
                                DraftQuestion(
                                    browser = target.browser,
                                    onCancel = { drafting = false },
                                    onInsert = { text ->
                                        if (target.current(api)) {
                                            session.stop()
                                            drafting = false
                                            onDraft(text)
                                        }
                                    },
                                )
                            } else {
                                val retry = {
                                    session.stop()
                                    attempt += 1
                                }
                                TargetChooser(target, profiles, labels, state, retry) {
                                    if (it != profile) {
                                        session.stop()
                                        choice = it
                                    }
                                }
                                if (!target.browser) history?.invoke(profile)
                                when (state.step) {
                                    ViewerStep.New -> StatusText("The viewer will be ready when this window is active.")
                                    ViewerStep.Checking -> StatusText(
                                        if (target.browser) "Looking for open browsers…" else "Checking screen sharing…"
                                    )
                                    ViewerStep.Ready -> if (target.browser) {
                                        BrowserPicker(state.rows, session::join)
                                    } else {
                                        state.screen?.let { screen -> ScreenPicker(screen) { session.join() } }
                                    }
                                    ViewerStep.Stopped, ViewerStep.Error -> {
                                        StatusText(state.message ?: "Viewing stopped.", state.step == ViewerStep.Error)
                                        Button(onClick = retry, modifier = Modifier.testTag("viewer.retry")) {
                                            Text(if (state.step == ViewerStep.Error) "Try again" else "Check again")
                                        }
                                    }
                                    else -> Unit
                                }
                                if (target.sameChat) {
                                    HorizontalDivider()
                                    TextButton(
                                        onClick = {
                                            session.stop("Viewing stopped.")
                                            drafting = true
                                        },
                                        modifier = Modifier.testTag("viewer.ask"),
                                    ) { Text("Ask in chat") }
                                }
                                TextButton(onClick = close, modifier = Modifier.testTag("viewer.close")) { Text("Back to chat") }
                            }
                        }
                    }
                }
            }
        }
    }
}

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> if (baseContext !== this) baseContext.activity() else null
    else -> null
}

@Composable
internal fun ViewerLifetime(session: ViewerSession) {
    val view = LocalView.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(session, lifecycle, view) {
        val window = (view.parent as? DialogWindowProvider)?.window ?: view.context.activity()?.window
        val secure = WindowManager.LayoutParams.FLAG_SECURE
        val protect = !session.target.demo && window != null && window.attributes.flags and secure == 0
        if (protect) window?.addFlags(secure)

        fun updateFocus(focused: Boolean) {
            session.foreground(focused && view.isAttachedToWindow && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        }
        val focus = ViewTreeObserver.OnWindowFocusChangeListener { updateFocus(it) }
        val attachment = object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = updateFocus(v.hasWindowFocus())
            override fun onViewDetachedFromWindow(v: View) = session.foreground(false)
        }
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP, Lifecycle.Event.ON_DESTROY -> session.foreground(false)
                Lifecycle.Event.ON_RESUME -> updateFocus(view.hasWindowFocus())
                else -> Unit
            }
        }
        val tree = view.viewTreeObserver
        tree.addOnWindowFocusChangeListener(focus)
        view.addOnAttachStateChangeListener(attachment)
        lifecycle.addObserver(observer)
        updateFocus(view.hasWindowFocus())
        onDispose {
            session.stop()
            lifecycle.removeObserver(observer)
            view.removeOnAttachStateChangeListener(attachment)
            (if (tree.isAlive) tree else view.viewTreeObserver).removeOnWindowFocusChangeListener(focus)
            if (protect) window?.clearFlags(secure)
        }
    }
}

@Composable
private fun TargetChooser(
    target: ViewerTarget,
    profiles: List<String>,
    labels: Map<String, String>,
    state: ViewerState,
    refresh: () -> Unit,
    choose: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(
                if (target.browser) Icons.Outlined.Language else Icons.Outlined.DesktopWindows,
                contentDescription = null, tint = MaterialTheme.colorScheme.primary,
            )
            Column(Modifier.weight(1f)) {
                Text(
                    if (target.browser) "${target.name}’s browser" else "${target.name}’s computer",
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.semantics { heading() },
                )
                Caption(if (target.demo) "Studio demo · Offline" else "Starts in view only")
            }
            if (state.step == ViewerStep.Ready) {
                ViewerIcon(Icons.Outlined.Refresh, "Refresh availability", "viewer.refresh", click = refresh)
            }
        }
        if (profiles.size > 1) {
            Caption("Bot for this view")
            Row(
                Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                profiles.forEachIndexed { index, profile ->
                    FilterChip(
                        selected = target.profile == profile,
                        onClick = { choose(profile) },
                        label = { Text(if (target.demo) studioName(profile) else labels[profile] ?: profile) },
                        modifier = Modifier.heightIn(min = 48.dp).testTag("viewer.profile.$index"),
                    )
                }
            }
        }
    }
}

@Composable
private fun BrowserPicker(rows: List<BrowserRow>, choose: (String) -> Unit) {
    if (rows.isEmpty()) {
        StatusText("No browser is open for this Bot. Open browsers will appear here when the Bot starts browsing.")
        return
    }
    Text("Choose a browser to watch", style = MaterialTheme.typography.titleMedium)
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        shape = MaterialTheme.shapes.large,
    ) {
        Column {
            rows.forEachIndexed { index, row ->
                if (index > 0) HorizontalDivider(Modifier.padding(start = 54.dp))
                key(row.id) {
                    Surface(
                        onClick = { choose(row.id) },
                        color = MaterialTheme.colorScheme.surfaceContainerLow,
                        modifier = Modifier.fillMaxWidth().testTag("viewer.browser.$index"),
                    ) {
                        Row(
                            Modifier.padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Icon(Icons.Outlined.Visibility, contentDescription = null)
                            Column(Modifier.weight(1f)) {
                                val label = when {
                                    row.site == null -> "Browser ${index + 1}"
                                    rows.count { it.site == row.site } > 1 -> "${row.site} · Browser ${index + 1}"
                                    else -> row.site
                                }
                                Text(label, style = MaterialTheme.typography.titleMedium)
                                Caption(
                                    listOfNotNull(
                                        if (row.thisChat) "Used by this chat" else null,
                                        if (row.asking) "Needs your attention" else if (row.active) "Active" else "Idle",
                                    ).joinToString(" · ")
                                )
                            }
                            Icon(Icons.Outlined.ChevronRight, contentDescription = null)
                        }
                    }
                }
            }
        }
    }
    Caption("You can watch without taking control. Leaving the viewer ends the connection.")
}

@Composable
private fun ScreenPicker(screen: ScreenStatus, watch: () -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        shape = MaterialTheme.shapes.large,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(screen.label, style = MaterialTheme.typography.titleMedium)
            Text(
                if (screen.mac) "This shows the entire Mac screen, including other open apps."
                else "You’ll see the shared desktop, including its open windows.",
                style = MaterialTheme.typography.bodyMedium,
            )
            if (screen.lease?.human == true) Caption("Another viewer has control.")
            screen.inputNotice?.let { Caption(it) }
            Button(onClick = watch, modifier = Modifier.testTag("viewer.watch")) { Text("View screen") }
        }
    }
    Caption("Leaving ends the connection. If you take control, HQ will ask the gateway to hand it back on exit.")
}

@Composable
private fun DraftQuestion(browser: Boolean, onCancel: () -> Unit, onInsert: (String) -> Unit) {
    val question = if (browser) "What are you working on in your browser?" else "What’s happening on your computer screen?"
    Text("Add this question to your draft?", style = MaterialTheme.typography.titleMedium)
    Text(question, style = MaterialTheme.typography.bodyLarge)
    Caption("Only the question will be added. No screenshot will be attached.")
    Button(onClick = { onInsert(question) }, modifier = Modifier.testTag("viewer.draft.insert")) { Text("Add to draft") }
    OutlinedButton(onClick = onCancel, modifier = Modifier.testTag("viewer.draft.cancel")) { Text("Cancel") }
}

@Composable
internal fun Caption(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun StatusText(message: String, error: Boolean = false) {
    Text(
        message,
        Modifier.testTag(if (error) "viewer.error" else "viewer.status").semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyLarge,
    )
}

@Composable
internal fun ViewerIcon(
    icon: ImageVector,
    label: String,
    tag: String,
    enabled: Boolean = true,
    click: () -> Unit,
) {
    IconButton(onClick = click, enabled = enabled, modifier = Modifier.size(48.dp).testTag(tag)) {
        Icon(icon, contentDescription = label)
    }
}
