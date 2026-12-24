package com.hqbot.android.memorecorder

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

@Composable
internal fun MemoRecorderContent(
    session: MemoSession,
    state: MemoUi,
    hold: MemoHold?,
    ask: (Long) -> Unit,
    add: () -> Unit
) {
    val id = state.epoch
    val close = { session.discard(id, DiscardAction.Close) }
    val adding = state.phase == MemoPhase.Adding
    val title = if (state.reviewing) "Review voice memo" else "Voice memo"
    val colors = MaterialTheme.colorScheme
    // A take is intentionally transient. Start review and discard prompts at the top.
    val scroll = remember(state.discard) { ScrollState(0) }

    BoxWithConstraints(
        Modifier.fillMaxSize().testTag("memo.recorder").semantics { paneTitle = "Voice memo" }
            .onPreviewKeyEvent {
                if (it.key != Key.Escape) false else {
                    if (it.type == KeyEventType.KeyDown && it.nativeKeyEvent.repeatCount == 0) close()
                    true
                }
            },
        contentAlignment = Alignment.TopCenter
    ) {
        val height = maxHeight
        val width = minOf(520.dp, maxWidth).value - 32f
        Column(
            Modifier.widthIn(max = 520.dp).fillMaxWidth().verticalScroll(scroll)
                .heightIn(min = height).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    title, Modifier.weight(1f).semantics { heading() },
                    style = MaterialTheme.typography.titleLarge
                )
                IconButton(onClick = close, enabled = !adding, modifier = Modifier.testTag("memo.close")) {
                    Icon(Icons.Outlined.Close, if (state.discard == null) "Close voice memo" else "Keep memo")
                }
            }
            if (session.demo) {
                Text(
                    "Demo · Silent sample. The microphone and speaker stay off.",
                    Modifier.fillMaxWidth().testTag("memo.demo"),
                    color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium
                )
            }
            Spacer(Modifier.height(16.dp))
            Spacer(Modifier.weight(1f))
            Surface(
                modifier = Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
                color = colors.surfaceContainerLow, contentColor = colors.onSurface
            ) {
                Column(
                    Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    MemoStatus(state, session.limit)
                    if (state.reviewing) {
                        MemoReview(session, state)
                    } else {
                        MemoLiveWave(state)
                        when (state.phase) {
                            MemoPhase.Locked, MemoPhase.Paused ->
                                CaptureActions(session, state, ask)
                            else -> RecordButton(session, state, ask, width)
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            if (state.discard != null) {
                Text("Discard this recording?", Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = close, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .memoKeyboardFocus().testTag("memo.keep")
                ) { Text("Keep memo") }
                TextButton(
                    onClick = { session.confirmDiscard(id) },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("memo.confirmDiscard")
                ) { Text("Discard memo", color = colors.error) }
            } else {
                state.notice?.let { MemoMessage(it, session.demo) }
                when {
                    state.reviewing -> {
                        Button(
                            onClick = add, enabled = !adding,
                            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("memo.add")
                        ) {
                            Icon(Icons.Outlined.Add, null)
                            Spacer(Modifier.width(8.dp))
                            Text(if (adding) "Adding…" else "Add to draft", textAlign = TextAlign.Center)
                        }
                        TextButton(
                            onClick = { session.discard(id, DiscardAction.Retake) }, enabled = !adding,
                            modifier = Modifier.heightIn(min = 48.dp).testTag("memo.discard")
                        ) { Text("Discard memo", color = if (adding) LocalContentColor.current else colors.error) }
                    }
                    state.capturing || state.phase == MemoPhase.Paused -> {
                        if (state.held) {
                            val recipient = hold?.recipient
                            if (recipient != null && state.drag == MemoDrag.Hold) {
                                Text("Release to send to " + recipient, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold,
                                    modifier = Modifier.testTag("memo.release")
                                        .onGloballyPositioned {
                                            if (it.isAttached && it.boundsInWindow().height >= it.size.height - 1f &&
                                                it.size.height > 0) hold.showedRecipient()
                                        })
                            }
                            MemoHint("Slide up to lock or left to cancel.")
                        }
                        TextButton(
                            onClick = { session.discard(id, DiscardAction.Retake) },
                            modifier = Modifier.heightIn(min = 48.dp).testTag("memo.cancel")
                        ) { Text("Cancel recording", color = colors.error) }
                    }
                    state.phase == MemoPhase.Ready -> {
                        MemoHint("Tap to record hands-free. Hold for a second and release to review.")
                        MemoHint("Slide up to lock or left to cancel.")
                    }
                }
            }
            Spacer(Modifier.weight(1.5f))
        }
    }
}

@Composable
private fun MemoStatus(state: MemoUi, limit: Int) {
    val colors = MaterialTheme.colorScheme
    val label = when {
        state.discard != null -> "Review"
        state.phase == MemoPhase.Asking -> "Waiting for microphone access"
        state.phase == MemoPhase.Starting -> "Starting microphone…"
        state.phase == MemoPhase.Locked -> "Recording hands-free"
        state.phase == MemoPhase.Paused -> "Recording paused"
        state.phase == MemoPhase.Holding -> when (state.drag) {
            MemoDrag.Cancel -> "Release to cancel"
            MemoDrag.NearLock -> "Slide up to lock"
            else -> "Recording"
        }
        state.phase == MemoPhase.Adding -> "Adding to draft…"
        state.playing -> "Playing"
        state.reviewing -> if (state.position == 0) "Ready to play" else "Playback paused"
        else -> "Ready to record"
    }
    val ink = if (state.recording) colors.error else colors.onSurfaceVariant
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (state.recording) {
            Icon(
                if (state.phase == MemoPhase.Locked) Icons.Outlined.Lock else Icons.Outlined.Mic,
                null, Modifier.size(18.dp), tint = ink
            )
        }
        Text(label, Modifier.testTag("memo.status"), textAlign = TextAlign.Center,
            color = ink, style = MaterialTheme.typography.titleSmall)
    }
    val partway = state.reviewing && (state.playing || state.position > 0)
    val clock = memoClock(state.frames - state.position, total = state.reviewing && !partway)
    val warning = !state.reviewing && limit - state.frames <= 10 * MEMO_RATE
    Text(
        clock, Modifier.testTag("memo.time").semantics {
            contentDescription = if (partway) "$clock remaining" else "$clock recorded"
        },
        style = MaterialTheme.typography.headlineLarge.copy(fontFeatureSettings = "tnum"),
        fontWeight = FontWeight.SemiBold, color = if (warning) colors.error else colors.onSurface
    )
    val detail = when {
        partway -> "Remaining · " + memoClock(state.frames, total = true) + " total"
        state.reviewing -> "Total duration"
        warning -> memoClock(limit - state.frames) + " left"
        else -> "Up to " + memoClock(limit)
    }
    Text(detail, color = if (warning) colors.error else colors.onSurfaceVariant,
        style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
}

@Composable
private fun RecordButton(
    session: MemoSession,
    state: MemoUi,
    ask: (Long) -> Unit,
    width: Float
) {
    val latestAsk by rememberUpdatedState(ask)
    val dragWidth by rememberUpdatedState(width)
    val colors = MaterialTheme.colorScheme
    val live = state.recording
    // Keep this node mounted from down through release, even while Android opens the mic.
    // The normal button click remains available to the keyboard and accessibility services.
    Button(
        onClick = { session.begin(state.epoch, false, ask) },
        enabled = state.phase != MemoPhase.Asking,
        modifier = Modifier.size(68.dp)
            .memoKeyboardFocus(state.phase == MemoPhase.Ready).testTag("memo.record")
            .pointerInput(session) {
                awaitEachGesture {
                    val down = awaitFirstDown(pass = PointerEventPass.Initial)
                    if (down.type != PointerType.Touch && down.type != PointerType.Stylus) return@awaitEachGesture
                    if (session.state.phase != MemoPhase.Ready) return@awaitEachGesture
                    down.consume()
                    val token = session.begin(session.state.epoch, true, latestAsk) ?: return@awaitEachGesture
                    var x = 0f
                    var y = 0f
                    try {
                        while (session.state.epoch == token && session.state.held) {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            val change = event.changes.firstOrNull { it.id == down.id } ?: break
                            if (change.isConsumed || event.changes.any { it.id != down.id && it.pressed }) break
                            val delta = change.position - change.previousPosition
                            x += delta.x / density
                            y += delta.y / density
                            change.consume()
                            session.move(token, memoDrag(dragWidth, x, y))
                            if (!change.pressed) {
                                session.release(token)
                                break
                            }
                        }
                    } finally {
                        session.release(token, canceled = true)
                    }
                }
            },
        contentPadding = PaddingValues(0.dp), shape = CircleShape,
        colors = ButtonDefaults.buttonColors(
            containerColor = if (live) colors.error else colors.primary,
            contentColor = if (live) colors.onError else colors.onPrimary
        )
    ) {
        Icon(Icons.Outlined.Mic, "Record voice memo", Modifier.size(30.dp))
    }
}

@Composable
private fun CaptureActions(
    session: MemoSession,
    state: MemoUi,
    ask: (Long) -> Unit
) {
    val pause = state.phase == MemoPhase.Locked
    val id = state.epoch
    val pauseButton: @Composable (Modifier) -> Unit = { mod ->
        OutlinedButton(
            onClick = { if (pause) session.pause(id) else session.begin(id, false, ask) },
            modifier = mod.heightIn(min = 48.dp).testTag(if (pause) "memo.pause" else "memo.resume"),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
        ) {
            Icon(if (pause) Icons.Outlined.Pause else Icons.Outlined.Mic, null, Modifier.size(19.dp))
            Spacer(Modifier.width(6.dp))
            Text(if (pause) "Pause" else "Resume")
        }
    }
    val stopButton: @Composable (Modifier) -> Unit = { mod ->
        Button(
            onClick = { session.stop(id) },
            modifier = mod.heightIn(min = 48.dp).memoKeyboardFocus().testTag("memo.stop"),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
        ) {
            Icon(Icons.Outlined.Stop, null, Modifier.size(20.dp))
            Spacer(Modifier.width(6.dp))
            Text("Stop")
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().testTag(if (pause) "memo.locked" else "memo.paused")) {
        if (maxWidth.value < 235 * LocalDensity.current.fontScale) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                pauseButton(Modifier.fillMaxWidth())
                stopButton(Modifier.fillMaxWidth())
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pauseButton(Modifier.weight(1f))
                stopButton(Modifier.weight(1f))
            }
        }
    }
}

// Attach the requester in the button's own subcomposition. Compact layouts can
// measure and compose their controls after the enclosing dialog has entered.
@Composable
internal fun Modifier.memoKeyboardFocus(enabled: Boolean = true): Modifier {
    val focus = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    LaunchedEffect(enabled) {
        if (enabled && input.inputMode == InputMode.Keyboard) focus.requestFocus()
    }
    return focusRequester(focus)
}

@Composable
private fun MemoHint(message: String) {
    Text(message, textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun MemoMessage(notice: MemoNotice, demo: Boolean) {
    val message = when (notice) {
        MemoNotice.Granted -> "Microphone access allowed. Tap again to record."
        MemoNotice.Denied -> "Microphone access is off. Allow access to record a memo."
        MemoNotice.Busy -> "Audio is unavailable. Check microphone access or finish other audio first."
        MemoNotice.Interrupted -> "Audio was interrupted. Nothing was added to your draft."
        MemoNotice.Empty -> "No audio was captured. Record again when you’re ready."
        MemoNotice.Limit -> if (demo) "The sample has ended." else "The memo reached the 8 MiB limit."
        MemoNotice.Playback -> "Playback stopped. Your recording is still here."
        MemoNotice.Rejected -> "Couldn’t add this memo. You can review it and try again."
    }
    val error = notice != MemoNotice.Granted && notice != MemoNotice.Limit
    Text(
        message, Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag("memo.notice")
            .semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center
    )
}
