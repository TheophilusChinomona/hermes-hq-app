package com.hqbot.android.dictation

import android.animation.ValueAnimator
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

private fun clock(seconds: Int) = (seconds / 60).toString() + ":" + (seconds % 60).toString().padStart(2, '0')

@Composable
internal fun DictationProgress(host: DictationHost, state: DictationState, profile: String?) {
    val phase = state.phase
    val test = state.input == DictationInput.Test
    val hermes = state.input == DictationInput.Hermes
    val listening = phase == DictationPhase.Listening
    val motion = ValueAnimator.areAnimatorsEnabled()
    val input = host.devices.firstOrNull { it.id == host.actualInput }?.label ?: "Android default"
    val title = when (phase) {
        DictationPhase.Starting -> "Starting microphone…"
        DictationPhase.Clip -> "Ready to transcribe"
        DictationPhase.Transcribing -> "Transcribing with Hermes…"
        DictationPhase.Finishing -> if (state.input.recognizes) "Finishing dictation…" else "Stopping microphone…"
        else -> when {
            test -> "Checking for sound"
            hermes -> "Recording"
            else -> "Listening"
        }
    }
    val detail = when {
        phase == DictationPhase.Clip -> "Microphone off · " + clock(host.seconds)
        phase == DictationPhase.Transcribing -> "Microphone off"
        state.input == DictationInput.Device -> "On this device"
        state.input == DictationInput.Android -> "Android speech service"
        phase == DictationPhase.Starting -> "Waiting for the microphone"
        else -> input
    }
    Surface(color = MaterialTheme.colorScheme.primaryContainer, contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
        shape = MaterialTheme.shapes.large, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Surface(color = MaterialTheme.colorScheme.primary, contentColor = MaterialTheme.colorScheme.onPrimary,
                    shape = CircleShape, modifier = Modifier.size(48.dp)) {
                    Box(contentAlignment = Alignment.Center) {
                        when {
                            listening -> Icon(Icons.Outlined.Mic, null)
                            phase == DictationPhase.Clip -> Icon(Icons.Outlined.MicOff, null)
                            motion -> CircularProgressIndicator(Modifier.size(24.dp), color = MaterialTheme.colorScheme.onPrimary,
                                strokeWidth = 2.dp)
                            else -> Icon(Icons.Outlined.HourglassEmpty, null)
                        }
                    }
                }
                Column(Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.testTag("dictation.status").semantics { liveRegion = LiveRegionMode.Polite })
                    Text(detail, style = MaterialTheme.typography.bodyMedium)
                }
            }
            if (listening) {
                val limit = if (test) TEST_SECONDS else TAKE_SECONDS
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(clock(host.seconds) + " / " + clock(limit), fontFamily = FontFamily.Monospace,
                        style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f, fill = false))
                    if (motion) LevelBars(host.level)
                }
                if (!test && limit - host.seconds in 1..10) {
                    val left = limit - host.seconds
                    Text(if (left == 1) "Recording ends in one second." else "Recording ends in $left seconds.",
                        style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
    if (state.preview.isNotEmpty()) {
        Text("Live words", style = MaterialTheme.typography.labelLarge)
        Text(state.preview.takeLast(150), style = MaterialTheme.typography.bodyLarge,
            maxLines = 4, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.testTag("dictation.preview"))
    } else if (listening && state.input.recognizes) {
        DictationHint(if (state.liveWords) "Waiting for words from the speech service…"
            else "Your words will appear for review when you finish.")
    }
    when {
        listening -> {
            if (hermes) DictationHint("Audio stays here until you choose Transcribe with Hermes.")
            val label = when {
                test -> "Finish test"
                hermes -> "Stop recording"
                else -> "Stop dictation"
            }
            DictationAction(label, Icons.Outlined.Stop, "stop") { host.finish(state.id) }
            if (host.demo) {
                OutlinedButton(onClick = { host.interrupt(DictationNote.Interrupted) },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("dictation.interrupt")) {
                    Text("Simulate interruption")
                }
            }
        }
        phase == DictationPhase.Clip -> {
            if (host.demo) {
                DictationHint("This demo uses a fictional transcript. No recording leaves this device.")
            } else {
                val bot = profile?.takeIf { it.isNotBlank() }?.take(120) ?: "this Bot"
                DictationHint("Share this recording with the Hermes gateway for $bot and its speech provider. " +
                    "Charges may apply. You can edit the transcript before inserting it.")
            }
            DictationAction("Transcribe with Hermes", Icons.Outlined.CloudUpload, "transcribe") { host.transcribe(state.id) }
        }
        phase == DictationPhase.Transcribing && !host.demo ->
            DictationHint("Cancel stops waiting for the result. Audio already shared can’t be recalled.")
    }
    TextButton(onClick = { host.discard(state.id) },
        modifier = Modifier.heightIn(min = 48.dp).testTag("dictation.discard")) {
        Text(when {
            phase == DictationPhase.Transcribing -> "Cancel transcription"
            test -> "Cancel test"
            else -> "Discard take"
        })
    }
}

@Composable
private fun LevelBars(level: Float) {
    val ink = MaterialTheme.colorScheme.onPrimaryContainer
    Canvas(Modifier.size(width = 52.dp, height = 28.dp)) {
        val weights = floatArrayOf(.5f, .78f, 1f, .78f, .5f)
        val step = size.width / weights.size
        for (i in weights.indices) {
            val half = size.height * (.07f + .33f * level.coerceIn(0f, 1f) * weights[i])
            val x = step * (i + .5f)
            drawLine(ink, Offset(x, center.y - half), Offset(x, center.y + half), strokeWidth = step * .5f,
                cap = StrokeCap.Round)
        }
    }
}
