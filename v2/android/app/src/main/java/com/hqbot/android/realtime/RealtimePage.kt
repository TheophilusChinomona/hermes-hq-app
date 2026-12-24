package com.hqbot.android.realtime

import android.Manifest
import android.os.SystemClock
import android.view.ViewTreeObserver
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.VolumeOff
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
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
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import java.util.Locale
import kotlinx.coroutines.delay

/**
 * Keep the original call mounted while its own turn runs. Explicit, in-call
 * sends use openChat. A post-call draft is always a separate local action.
 */
@Composable
internal fun RealtimePage(
    api: HqApi,
    sessionId: String,
    botName: String,
    openChat: () -> RealtimeChat?,
    openConversation: () -> Unit,
    onDraft: (String) -> Unit,
    onClose: () -> Unit
) {
    val owner = RealtimeOwner(api.accountId, api.profile, sessionId, api.demo)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val view = LocalView.current
    val app = LocalContext.current.applicationContext
    key(api, owner, lifecycle, view) {
        val currentApi by rememberUpdatedState(api)
        val draft by rememberUpdatedState(onDraft)
        val close by rememberUpdatedState(onClose)
        val chat by rememberUpdatedState(openChat)
        val scope = rememberCoroutineScope()
        val host = remember {
            RealtimeController(
                owner, scope, { currentApi },
                foreground = {
                    lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
                        view.isAttachedToWindow && view.isShown && view.hasWindowFocus()
                },
                permission = { app.hasRealtimeMic() },
                newPeer = { lost -> RealtimeWebRtc(app, lost) },
                draft = { draft(it) }, close = { close() }, openChat = { chat() }
            )
        }
        val state by host.state.collectAsState()
        val grant = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
            host.permissionResult(it)
        }
        DisposableEffect(host) {
            val observer = LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP, Lifecycle.Event.ON_DESTROY -> host.away()
                    else -> Unit
                }
            }
            val focus = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
                if (!focused) host.away()
            }
            val tree = view.viewTreeObserver
            lifecycle.addObserver(observer)
            tree.addOnWindowFocusChangeListener(focus)
            onDispose {
                lifecycle.removeObserver(observer)
                if (tree.isAlive) tree.removeOnWindowFocusChangeListener(focus)
                host.dispose()
            }
        }
        LaunchedEffect(host, state.active) {
            while (host.state.value.active) {
                host.checkForeground()
                delay(750)
            }
        }
        val back: () -> Unit = {
            when {
                state.phase == RealtimePhase.Review -> host.cancelReview()
                state.request != null && !state.changingMic -> host.decline(requireNotNull(state.request))
                state.active -> host.end()
                else -> host.leave()
            }
        }
        BackHandler(onBack = back)
        val returnToChat: () -> Unit = {
            host.dispose()
            openConversation()
        }
        val name = botName.ifBlank { owner.profile.ifBlank { "Bot" } }
        Box(
            Modifier.fillMaxSize().imePadding().onPreviewKeyEvent {
                if (it.key == Key.Escape && it.type == KeyEventType.KeyUp) {
                    back()
                    true
                } else false
            },
            contentAlignment = Alignment.TopCenter
        ) {
            Column(
                Modifier.widthIn(max = 680.dp).fillMaxSize().padding(horizontal = 16.dp)
                    .testTag("realtime.page")
            ) {
                RealtimeHeader(state, name, owner.demo, if (state.active) host::end else back)
                HorizontalDivider()
                when (state.phase) {
                    RealtimePhase.Ready, RealtimePhase.Permission -> Setup(state, owner, host::reviewRequests, start = { sample ->
                        host.start(sample) { grant.launch(Manifest.permission.RECORD_AUDIO) }
                    })
                    RealtimePhase.Checking, RealtimePhase.Connecting -> Starting(state)
                    RealtimePhase.Live -> if (state.request != null) {
                        RealtimeRequestReview(state, host, name)
                    } else LiveCall(state, host, name, returnToChat)
                    RealtimePhase.Ended -> RealtimeSummary(state, host, returnToChat) {
                        host.reconnect(state.attempt) { grant.launch(Manifest.permission.RECORD_AUDIO) }
                    }
                    RealtimePhase.Review -> RealtimeEditor(state, host, name)
                }
            }
        }
    }
}

@Composable
private fun RealtimeHeader(state: RealtimeState, name: String, demo: Boolean, back: () -> Unit) {
    val review = state.phase == RealtimePhase.Review
    Row(Modifier.fillMaxWidth().heightIn(min = 64.dp), verticalAlignment = Alignment.CenterVertically) {
        if (review) IconButton(onClick = back) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to transcript")
        }
        Column(Modifier.weight(1f).padding(vertical = 6.dp, horizontal = 2.dp)) {
            Text(if (review) "Review phrase" else "GPT-Live",
                style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() })
            Text(name + if (demo || state.sample) " · Sample" else "",
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (state.active) {
            Button(
                onClick = back,
                modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.end"),
                colors = ButtonDefaults.buttonColors(
                    containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError
                ),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
            ) {
                Icon(Icons.Outlined.CallEnd, null)
                Spacer(Modifier.width(6.dp))
                Text(if (state.phase == RealtimePhase.Live) "End call" else "Cancel")
            }
        } else if (!review) IconButton(onClick = back, modifier = Modifier.testTag("realtime.close")) {
            Icon(Icons.Outlined.Close, "Close GPT-Live")
        }
    }
}

@Composable
private fun Setup(
    state: RealtimeState, owner: RealtimeOwner, reviewRequests: (Boolean) -> Unit, start: (Boolean) -> Unit
) {
    val pending = state.phase == RealtimePhase.Permission
    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            if (owner.demo) {
                VoiceDetail(Icons.Outlined.GraphicEq, "Try a sample call",
                    "Step through a fictional conversation about a rooftop garden. The microphone stays off and no service is contacted.")
            } else {
                VoiceDetail(Icons.Outlined.GraphicEq, "Talk with OpenAI",
                    "Your HQ gateway sets up the call. Your microphone audio goes directly to OpenAI. Charges may apply, even while muted.")
                VoiceDetail(Icons.Outlined.MicOff, "Only while this screen is open",
                    "Leaving this screen ends the call. HQ sends no chat history and keeps the transcript here only until you close it.")
            }
            Row(
                Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("realtime.delegation")
                    .toggleable(state.reviewRequests, enabled = !pending, role = Role.Switch, onValueChange = reviewRequests),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Review Bot requests during the call", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                Switch(state.reviewRequests, onCheckedChange = null, enabled = !pending)
            }
            RealtimeNote(when {
                !state.reviewRequests -> "If GPT-Live asks for help, the call ends. Review your words before adding them to a draft."
                owner.demo -> "Choose whether to send each phrase to this sample chat. See the Bot’s reply here without audio."
                else -> "Review each phrase before sending it to this chat. OpenAI receives the Bot’s spoken reply. Approvals stay in Chat."
            })
            if (state.reviewRequests) RealtimeNote("After the call you can still edit a phrase and add it to your draft.")
            state.issue?.let { RealtimeNote(it.explanation, error = true, live = true) }
            if (!owner.demo) {
                if (!owner.valid) RealtimeNote(RealtimeIssue.Chat.explanation, error = true)
                if (state.permissionGranted) RealtimeNote("Microphone access allowed. Start when you’re ready.", live = true)
                TextButton(
                    enabled = !pending, onClick = { start(true) },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.sample")
                ) { Text("Try a sample without audio") }
            }
        }
        Button(
            onClick = { start(owner.demo) },
            enabled = !pending && (owner.demo || owner.valid),
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).heightIn(min = 52.dp)
                .testTag("realtime.start")
        ) {
            Icon(if (owner.demo) Icons.Outlined.GraphicEq else Icons.Outlined.Call, null)
            Spacer(Modifier.width(8.dp))
            Text(when {
                owner.demo -> "Start sample"
                pending -> "Waiting for permission"
                else -> "Start GPT-Live"
            })
        }
    }
}

@Composable
private fun VoiceDetail(icon: ImageVector, title: String, text: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Surface(shape = CircleShape, color = MaterialTheme.colorScheme.secondaryContainer) {
            Icon(icon, null, modifier = Modifier.padding(10.dp).size(22.dp))
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            RealtimeNote(text)
        }
    }
}

@Composable
private fun Starting(state: RealtimeState) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(if (state.phase == RealtimePhase.Checking) "Checking GPT-Live availability…" else "Connecting to OpenAI…",
            style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        RealtimeNote("Wait for the microphone to turn on before speaking.")
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LiveCall(state: RealtimeState, host: RealtimeController, name: String, returnToChat: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(when {
                state.sample -> Icons.Outlined.GraphicEq
                state.muted -> Icons.Outlined.MicOff
                else -> Icons.Outlined.Mic
            }, null, tint = MaterialTheme.colorScheme.primary)
            Text(when {
                state.working -> "Waiting for $name"
                state.changingMic -> "Changing microphone…"
                state.sample && state.muted -> "Sample muted"
                state.sample -> "Sample call"
                state.muted -> "Microphone muted"
                else -> "Microphone on"
            }, modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.titleMedium)
            if (!state.sample) ElapsedCall(state.attempt)
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton(
                onClick = host::toggleMic, enabled = !state.changingMic && !state.working,
                modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.mic"),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
            ) {
                Icon(if (state.muted) Icons.Outlined.MicOff else Icons.Outlined.Mic, null, Modifier.size(20.dp))
                Spacer(Modifier.width(6.dp))
                Text(if (state.muted) "Unmute" else "Mute")
            }
            if (state.sample) {
                Button(onClick = host::nextSample, enabled = !state.muted,
                    modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.next"),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
                    Text("Next phrase")
                }
                if (state.reviewRequests) {
                    TextButton(onClick = host::disconnectSample,
                        modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.disconnect")) {
                        Text("Simulate disconnect")
                    }
                }
            } else {
                OutlinedButton(onClick = host::interrupt, enabled = !state.interrupting && !state.working,
                    modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.interrupt"),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
                    Icon(Icons.Outlined.Stop, null, Modifier.size(20.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Interrupt")
                }
                OutlinedButton(onClick = host::toggleSound,
                    modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.sound"),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
                    Icon(if (state.silent) Icons.AutoMirrored.Outlined.VolumeOff else Icons.AutoMirrored.Outlined.VolumeUp,
                        null, Modifier.size(20.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(if (state.silent) "Hear replies" else "Silence replies")
                }
            }
        }
        RealtimeNote(when {
            state.working -> "The microphone is off while you wait. Ending the call won’t cancel a sent request."
            state.sample -> "Fictional transcript. The microphone is off. End the sample to review your words."
            state.muted -> "OpenAI is still connected. End the call to disconnect."
            else -> "OpenAI receives your voice. Say “stop listening” or tap End call to review your words."
        })
        state.notice?.let { RealtimeNote(it, live = true) }
        if (state.working && (!state.sample || host.owner.demo)) {
            TextButton(onClick = returnToChat, modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.chat")) {
                Text("End call and open Chat")
            }
        }
        HorizontalDivider()
        if (state.lines.isEmpty()) RealtimeNote("Your live transcript will appear here.")
        else RealtimeLines(state, review = null)
    }
}

@Composable
private fun ElapsedCall(attempt: Long) {
    var seconds by remember(attempt) { mutableLongStateOf(0L) }
    LaunchedEffect(attempt) {
        val start = SystemClock.elapsedRealtime()
        while (true) {
            delay(1_000)
            seconds = (SystemClock.elapsedRealtime() - start) / 1_000
        }
    }
    Text(String.format(Locale.ROOT, "%02d:%02d", seconds / 60, seconds % 60),
        style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun RealtimeNote(text: String, error: Boolean = false, live: Boolean = false) {
    Text(text, style = MaterialTheme.typography.bodyMedium,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = if (live) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier)
}
