@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.calls

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import android.view.ViewTreeObserver
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

private enum class CallPanel(val title: String) {
    Talk("Voice call"), History("Call history"), Phone("Phone calls")
}

private val studio = StudioPhone()

/** Foreground content for the selected Bot chat. Neither opening this page nor restoring
 * Android state grants microphone, playback or sending consent. */
@Composable
fun CallPage(
    api: HqApi,
    sessionId: String,
    botName: String,
    running: Boolean,
    latestReply: String,
    latestReplyId: String,
    onPhrase: (String) -> Unit,
    onInterrupt: () -> Unit,
    onClose: () -> Unit
) {
    val owner = CallOwner(api.accountId, api.profile, sessionId, api.demo)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val view = LocalView.current
    key(owner, lifecycle, view, api) {
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val currentApi by rememberUpdatedState(api)
        val send by rememberUpdatedState(onPhrase)
        val interrupt by rememberUpdatedState(onInterrupt)
        val close by rememberUpdatedState(onClose)
        val access = LocalCallChatAccess.current
        val associated = access?.takeIf { it.owner == owner }
        val gated = access != null && (associated == null || access.blocked || access.question != null)
        val update by rememberUpdatedState(ChatUpdate(running, latestReply, latestReplyId, gated))
        val monitor = associated?.monitor
        val host = remember(monitor) {
            CallHost(owner, context, scope, { currentApi }, {
                if (monitor == null) update else monitor() ?: ChatUpdate(blocked = true)
            },
                { lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && view.hasWindowFocus() },
                { send(it) }, { interrupt() }, { close() }, monitor)
        }
        var panel by remember { mutableStateOf(CallPanel.Talk) }
        var revision by remember { mutableIntStateOf(0) }
        var denied by remember { mutableStateOf(false) }
        var asking by remember { mutableStateOf(false) }
        val grant = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
            asking = false
            denied = !it
            revision++
            // Android may return a grant while the activity is paused. Always require Start.
        }
        DisposableEffect(host) {
            val observer = LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP, Lifecycle.Event.ON_DESTROY ->
                        host.away("Call paused while you were away. Resume when you’re ready.")
                    Lifecycle.Event.ON_RESUME -> revision++
                    else -> Unit
                }
            }
            val focus = ViewTreeObserver.OnWindowFocusChangeListener {
                if (!it) host.away("Call paused when this window lost focus.") else revision++
            }
            lifecycle.addObserver(observer)
            view.viewTreeObserver.addOnWindowFocusChangeListener(focus)
            onDispose {
                lifecycle.removeObserver(observer)
                if (view.viewTreeObserver.isAlive) view.viewTreeObserver.removeOnWindowFocusChangeListener(focus)
                host.dispose()
            }
        }
        SideEffect { host.refresh() }
        val state = host.state
        val name = botName.ifBlank { owner.profile.ifBlank { "Bot" } }
        val plan = remember(owner, running, latestReply, latestReplyId) {
            if (owner.demo) studioPlan else if (!running && latestReplyId.isNotBlank()) proposalFrom(latestReply) else null
        }
        val back = {
            if (panel != CallPanel.Talk) panel = CallPanel.Talk else host.end()
        }
        BackHandler { back() }
        Box(Modifier.fillMaxSize().imePadding().onKeyEvent {
            if (it.type == KeyEventType.KeyDown && it.key == Key.Escape) {
                back()
                true
            } else false
        }, contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 680.dp).fillMaxSize().padding(horizontal = 16.dp).testTag("calls.page")) {
                Row(Modifier.fillMaxWidth().heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (panel != CallPanel.Talk) IconButton(onClick = back) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to voice call")
                    }
                    Column(Modifier.weight(1f)) {
                        Text(panel.title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() })
                        Text(name + if (owner.demo) " · Demo" else "", style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    if (state.active) {
                        Button(onClick = host::end, modifier = Modifier.heightIn(min = 48.dp).testTag("calls.end"),
                            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,
                                contentColor = MaterialTheme.colorScheme.onError),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)) {
                            Icon(Icons.Outlined.CallEnd, null)
                            Spacer(Modifier.width(6.dp))
                            Text(if (panel == CallPanel.Phone) "End voice call" else "End call")
                        }
                    } else if (panel == CallPanel.Talk) IconButton(onClick = host::end) {
                        Icon(Icons.Outlined.Close, "Close voice call")
                    }
                }
                HorizontalDivider()
                val isSetup = state.stage == CallStage.Ready || state.stage == CallStage.Held
                when (panel) {
                    CallPanel.History -> CallHistoryPage(host.history, owner, currentApi)
                    CallPanel.Phone -> CallSupervision(owner, plan, if (owner.demo) studio else associated?.phone
                        ?: (api as? CallPhoneTransport), associated?.addToDraft, back, writable = !gated)
                    CallPanel.Talk -> if (isSetup) {
                        CallSetup(host, name, revision, asking, denied,
                            request = {
                                if (!asking && !owner.demo) {
                                    asking = true
                                    try { grant.launch(Manifest.permission.RECORD_AUDIO) }
                                    catch (_: Exception) { asking = false; denied = true }
                                }
                            },
                            history = { panel = CallPanel.History }, phone = {
                                val open = associated?.openPhone
                                if (open != null) open(plan.takeUnless { owner.demo || gated }) else panel = CallPanel.Phone
                            },
                            realtime = associated?.realtime, preferGrok = associated?.preferGrok == true,
                            hasPlan = plan != null, question = associated?.takeUnless { it.blocked }?.question)
                    } else if (state.active) ActiveCall(host, name)
                }
            }
        }
    }
}

@Composable
private fun CallSetup(
    host: CallHost, name: String, revision: Int, asking: Boolean, denied: Boolean,
    request: () -> Unit, history: () -> Unit, phone: () -> Unit, hasPlan: Boolean, question: CallQuestion?,
    preferGrok: Boolean, realtime: (() -> Unit)?
) {
    val context = LocalContext.current
    val state = host.state
    val held = state.stage == CallStage.Held
    val demo = host.owner.demo
    val mic = remember(revision) { demo || context.micAllowed() }
    val local = remember(revision) { demo || context.hasLocalRecognition() }
    var hardware by remember { mutableIntStateOf(0) }
    DisposableEffect(context, demo) {
        val release = if (demo) null else context.observeCallOutputs { hardware++ }
        onDispose { release?.invoke() }
    }
    val routes = remember(revision, hardware) { if (demo) emptyList() else context.callRoutes() }
    var options by remember(state.ticket) {
        mutableStateOf(if (state.ticket == 0L && preferGrok && !demo) state.options.copy(grokLive = true)
            else state.options)
    }
    var keepTalking by remember(state.ticket) { mutableStateOf(false) }
    var notifyProblem by remember { mutableStateOf(false) }
    val notificationRequest = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        keepTalking = allowed && context.voiceAlertsAllowed()
        notifyProblem = !keepTalking
    }
    var settingsProblem by remember { mutableStateOf(false) }
    var available by remember { mutableStateOf<LiveStatus?>(null) }
    var checking by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val missingRoute = options.outputId != null && routes.none { it.id == options.outputId }
    val canStart = host.owner.valid && !state.running && !state.blocked &&
        (local || options.gatewayInput || options.grokLive) &&
        !missingRoute && !asking
    val action = when {
        !mic && asking -> "Waiting for permission"
        !mic -> "Allow microphone"
        options.grokLive -> if (held) "Reconnect Grok Live" else "Start Grok Live"
        held -> "Resume call"
        demo -> "Start demo call"
        else -> "Start call"
    }
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (held) {
                CallHeading("Call on hold")
                CallNote(state.reason, live = true)
            }
            if (host.notice.isNotBlank()) CallNote(host.notice, live = true)
            if (state.blocked || question != null) {
                if (held && question != null && !demo) CallQuestionCard(question, mic, local, host::end)
                else {
                    CallNote("A request needs review. Open Chat to continue.", live = true)
                    OutlinedButton(onClick = host::end) { Text("Return to Chat") }
                }
            } else {
                if (!host.owner.valid) CallNote("Open a saved conversation to start a voice call.", error = true)
                else if (state.running) CallNote("Wait for the current turn to finish in Chat.", live = true)
                if (demo) {
                    if (preferGrok) CallNote("Grok Live is selected. This sample uses Standard and keeps all audio off.")
                    CallNote("Use fictional phrases to try a voice call. The microphone stays off and no messages leave this demo.")
                } else {
                    CallNote(if (options.grokLive)
                        "Grok Live sends microphone audio directly to xAI. Provider charges may apply. No chat history is shared. Review each request before sending it to $name."
                    else if (options.review)
                        "Review each phrase before sending it to $name in this chat. Say “stop listening” to end the call."
                    else "After each pause, HQ sends your words to $name in this chat. Say “stop listening” to end the call.")
                    if (!mic && denied) {
                        CallNote("Microphone access is off. You can allow it in Android settings.", error = true)
                        TextButton(onClick = { settingsProblem = !context.openCallSettings(true) }) { Text("App settings") }
                    }
                    if (!local && !options.gatewayInput && !options.grokLive)
                        CallNote("On-device recognition is unavailable. Choose gateway transcription to talk.", live = true)
                    if (missingRoute) CallNote("Your selected output disconnected. Choose another output.", error = true)
                    if (settingsProblem) CallNote("Open Android settings to change this option.", error = true)
                }
                CallGroup {
                    if (!options.grokLive) CallSwitch("Review before sending", options.review) { options = options.copy(review = it) }
                    CallSwitch("Read replies aloud", options.readReplies) { options = options.copy(readReplies = it) }
                    if (!demo && !options.grokLive) {
                        CallSwitch("Gateway transcription", options.gatewayInput,
                            "Send each spoken phrase as audio to this Bot’s gateway. Provider charges may apply.") {
                            options = options.copy(gatewayInput = it)
                        }
                        if (options.readReplies) CallSwitch("Gateway speech", options.gatewayVoice,
                            "Send final reply text to the gateway for speech. Use the Android voice if unavailable.") {
                            options = options.copy(gatewayVoice = it)
                        }
                    }
                    if (!options.grokLive && host.canContinue) {
                        CallSwitch("Keep talking in the background", keepTalking,
                            "For this call, the microphone stays active when you switch apps or lock the screen. " +
                                "Use the notification to mute or end the call. Pauses after one hour.") { enabled ->
                            notifyProblem = false
                            if (!enabled || context.voiceAlertsAllowed()) keepTalking = enabled
                            else if (android.os.Build.VERSION.SDK_INT >= 33 &&
                                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                                runCatching { notificationRequest.launch(Manifest.permission.POST_NOTIFICATIONS) }
                                    .onFailure { notifyProblem = true }
                            } else notifyProblem = true
                        }
                        if (notifyProblem) {
                            CallNote("Allow voice call notifications so you can mute or end a call.", error = true)
                            TextButton(onClick = { settingsProblem = !context.openCallSettings(true) }) { Text("App settings") }
                        }
                    }
                    CallSwitch("Keep a transcript", options.keepTranscript,
                        if (demo) "Keep fictional text for this demo."
                        else "Keep up to 50 recent lines from now on. HQ saves call summaries on this device and discards the audio.") {
                        options = options.copy(keepTranscript = it)
                        if (held) host.keepTranscript(it)
                    }
                }
                if (!demo) {
                    if (options.grokLive || available?.grok == true) {
                        CallSwitch("Grok Live", options.grokLive,
                            "xAI receives live audio. Hold or mute closes the connection. Resuming opens a new session.") {
                            options = options.copy(grokLive = it)
                            keepTalking = false
                        }
                    }
                    if (available == null && !options.grokLive) {
                        TextButton(enabled = !checking && host.owner.valid, onClick = {
                            if (checking) return@TextButton
                            checking = true
                            failed = false
                            scope.launch {
                                try {
                                    available = host.liveStatus()
                                } catch (_: Exception) {
                                    if (isActive) failed = true
                                } finally {
                                    checking = false
                                }
                            }
                        }) { Text(if (checking) "Checking voice services…" else "Check live voices") }
                    }
                    if (failed) CallNote("Couldn’t check live voices. Standard voice is separate.", error = true)
                    available?.let {
                        if (it.grok != true) CallNote(if (it.grok == false) "Grok Live is unavailable for this Bot."
                            else "This gateway didn’t report Grok Live support.")
                        if (it.gpt == false) CallNote("GPT-Live is unavailable for this Bot.")
                    }
                    if (routes.isEmpty() && !missingRoute) CallLink(Icons.Outlined.Headphones, "Android audio output",
                        "Use Android settings to choose a headset or speaker.") {
                        settingsProblem = !context.openCallSettings(false)
                    } else RoutePicker(routes, options.outputId) { options = options.copy(outputId = it) }
                    CallNote("Leaving HQ puts the call on hold. Resume here when you’re ready.")
                }
            }
            if (held && question != null && !mic && local && !demo) {
                TextButton(onClick = request, enabled = !asking) { Text("Allow microphone") }
            }
            CallGroup {
                if (realtime != null && !held && !state.running && !state.blocked && !asking && available?.gpt != false)
                    CallLink(Icons.Outlined.PhoneInTalk, "GPT-Live",
                        if (demo) "Try a conversation without audio" else "Review voice sharing and start a live conversation",
                        realtime)
                CallLink(Icons.Outlined.History, "Call history", "Voice calls and phone results for this chat", history)
                CallLink(Icons.Outlined.PhoneInTalk, if (hasPlan && !demo) "Review call proposal" else "Phone calls",
                    if (demo) "Review and supervise a fictional call" else "Proposals and provider availability", phone)
            }
        }
        if (!state.blocked && question == null) {
            Button(onClick = {
                when {
                    !mic -> request()
                    held -> host.resume(options, keepTalking)
                    else -> host.start(options, keepTalking)
                }
            }, enabled = canStart, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp)
                .heightIn(min = 52.dp).testTag(if (held) "calls.resume" else "calls.start")) {
                Icon(if (mic) Icons.Outlined.Call else Icons.Outlined.Mic, null)
                Spacer(Modifier.width(8.dp))
                Text(action)
            }
        }
    }
}

private fun Context.openCallSettings(permission: Boolean): Boolean = runCatching {
    val intent = if (permission) Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
        else Intent(Settings.ACTION_SOUND_SETTINGS)
    startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}.isSuccess

@Composable
private fun RoutePicker(routes: List<CallRouteChoice>, selected: Int?, set: (Int?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        CallLink(Icons.Outlined.Headphones, "Audio output", routes.find { it.id == selected }?.label
            ?: if (selected == null) "Android default" else "Disconnected") { open = true }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            (listOf<CallRouteChoice?>(null) + routes).forEach { choice ->
                val current = selected == choice?.id
                DropdownMenuItem(text = { Text(choice?.label ?: "Android default") }, modifier = Modifier.semantics {
                    this.selected = current
                }, onClick = { open = false; set(choice?.id) },
                    trailingIcon = { if (current) Icon(Icons.Outlined.Check, null) })
            }
        }
    }
}

@Composable
private fun ActiveCall(host: CallHost, name: String) {
    val state = host.state
    val id = state.ticket
    val demo = host.owner.demo
    val phase = when (state.stage) {
        CallStage.Listening -> if (!host.ready) "Getting ready…" else if (demo) "Ready for a sample" else "Listening"
        CallStage.Transcribing -> if (state.options.grokLive) "Waiting for Grok Live" else "Transcribing…"
        CallStage.Review -> "Review your words"
        CallStage.Waiting -> "Waiting for $name"
        CallStage.Speaking -> if (demo) "Sample reply" else "Speaking"
        CallStage.Muted -> "Microphone muted"
        else -> "Paused"
    }
    val kind = when (state.stage) {
        CallStage.Listening -> if (demo) Icons.Outlined.GraphicEq else Icons.Outlined.Mic
        CallStage.Speaking -> Icons.AutoMirrored.Outlined.VolumeUp
        CallStage.Muted -> Icons.Outlined.MicOff
        CallStage.Waiting -> Icons.Outlined.MoreHoriz
        else -> Icons.AutoMirrored.Outlined.Notes
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Icon(kind, null, Modifier.size(56.dp).background(MaterialTheme.colorScheme.primaryContainer, CircleShape)
                .padding(13.dp), tint = MaterialTheme.colorScheme.onPrimaryContainer)
            Column(Modifier.weight(1f)) {
                Text(phase, style = MaterialTheme.typography.titleLarge, modifier = Modifier.testTag("calls.phase")
                    .semantics { liveRegion = LiveRegionMode.Polite })
                CallClock(host.began)
            }
        }
        if (host.notice.isNotEmpty()) CallNote(host.notice, live = true)
        if (host.continuing) CallNote("Background call · Mute or end from your notification")
        if (state.muted && state.stage != CallStage.Muted) CallNote("Microphone muted")
        if (state.stage == CallStage.Listening) {
            CallNote(when {
                demo -> "Use a sample phrase to try the next turn. No microphone or network is used."
                state.options.grokLive -> "Grok Live · xAI receives microphone audio. Say “stop listening” to end."
                state.options.review -> "Pause to review. Say “stop listening” to end the call."
                else -> "Pause to send. Say “stop listening” to end the call."
            })
            if (!state.options.grokLive) Button(onClick = { host.finishSpeaking(id) }, enabled = host.ready,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("calls.finish")) {
                Text(if (demo) "Use sample phrase" else "Finish speaking")
            }
        } else if (state.stage == CallStage.Review) {
            if (state.options.grokLive) {
                CallNote("You said “${state.spokenRequest}”")
                CallNote("The microphone is paused. Review the requested work for $name. When spoken replies are on, xAI receives the Bot’s final answer.")
            }
            OutlinedTextField(value = state.draft, onValueChange = host::edit, label = { Text("Your words") },
                modifier = Modifier.fillMaxWidth(), maxLines = 5)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { host.discard(id) }) { Text("Discard") }
                Button(onClick = { host.submit(id) }, enabled = state.draft.isNotBlank() && !containsPrivateText(state.draft)) {
                    Text(if (demo) "Confirm sample" else "Send to $name")
                }
            }
        } else if (state.stage == CallStage.Speaking || state.stage == CallStage.Waiting) {
            OutlinedButton(onClick = { host.stopResponse(id) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Icon(Icons.Outlined.Stop, null)
                Spacer(Modifier.width(8.dp))
                Text(when {
                    state.stage == CallStage.Speaking -> "Stop speaking"
                    state.running || demo -> "Stop response"
                    else -> "Stop waiting"
                })
            }
            if (state.stage == CallStage.Waiting && !demo) CallNote("Review questions and approvals in Chat.")
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Control(if (state.muted) Icons.Outlined.MicOff else Icons.Outlined.Mic,
                when { !state.muted -> "Mute"; state.options.grokLive -> "Reconnect"; else -> "Unmute" }, host::toggleMic)
            Control(Icons.Outlined.Pause, "Hold") { host.hold() }
            Control(if (state.options.readReplies) Icons.AutoMirrored.Outlined.VolumeUp else Icons.AutoMirrored.Outlined.VolumeOff,
                if (state.options.readReplies) "Silence replies" else "Read replies aloud", host::toggleSpeaker)
        }
        if (state.lines.isNotEmpty()) {
            HorizontalDivider()
            CallHeading("This call")
            Transcript(state.lines.takeLast(12), if (state.options.grokLive) "Live voice" else name)
        }
    }
}

@Composable
private fun CallClock(began: Long) {
    var seconds by remember(began) { mutableLongStateOf(0) }
    LaunchedEffect(began) {
        while (true) {
            seconds = (SystemClock.elapsedRealtime() - began) / 1000
            delay(1000)
        }
    }
    Text(durationLabel(seconds), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun Control(icon: ImageVector, name: String, action: () -> Unit) {
    OutlinedButton(onClick = action, modifier = Modifier.heightIn(min = 48.dp),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
        Icon(icon, null, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(6.dp))
        Text(name)
    }
}

@Composable
internal fun Transcript(lines: List<CallLine>, name: String) {
    SelectionContainer {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (line in lines) {
                Column(Modifier.fillMaxWidth(), horizontalAlignment = if (line.mine) Alignment.End else Alignment.Start) {
                    Text(if (line.mine) "You" else name, style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Surface(shape = MaterialTheme.shapes.large, color = if (line.mine)
                        MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainer) {
                        Text(line.text, modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp),
                            style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
        }
    }
}

@Composable
internal fun CallGroup(content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainer) { Column(content = content) }
}

@Composable
internal fun CallHeading(text: String) =
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })

@Composable
internal fun CallNote(text: String, error: Boolean = false, live: Boolean = false) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = if (error) MaterialTheme.colorScheme.error
        else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = if (live) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier)
}

@Composable
internal fun CallSwitch(label: String, checked: Boolean, detail: String = "", set: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).toggleable(checked, role = Role.Switch, onValueChange = set)
        .padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge)
            if (detail.isNotEmpty()) CallNote(detail)
        }
        Switch(checked, onCheckedChange = null)
    }
}

@Composable
internal fun CallLink(icon: ImageVector, title: String, detail: String, action: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button, onClick = action)
        .padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(icon, null, tint = MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (detail.isNotBlank()) CallNote(detail)
        }
        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
