package com.hqbot.android.speech

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Bluetooth
import androidx.compose.material.icons.outlined.Headphones
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Speaker
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material.icons.outlined.VolumeUp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** Inline above the composer. No reply body or account details in the strip or announcements. */
@Composable
fun SpeechControls(reader: SpeechReader) {
    if (!reader.speaking) return
    SpeechWindow(reader)
    var chooseOutput by remember(reader) { mutableStateOf(false) }
    val state = reader.status
    val preview = state.kind == ReadingKind.AndroidPreview || state.kind == ReadingKind.GatewayPreview
    val title = when {
        reader.paused -> if (preview) "Preview paused" else "Reading paused"
        state.phase == SpeechPhase.Preparing -> "Preparing audio"
        reader.demo -> if (preview) "Silent preview" else "Silent demo"
        preview -> "Previewing voice"
        else -> "Reading aloud"
    }
    val details = buildList {
        if (state.count > 1) add("Part ${state.part} of ${state.count}")
        if (reader.demo) {
            add(reader.preferences.voice?.name ?: "Lark")
            add(reader.demoOutput)
        } else add(if (state.gateway) "Hermes" else "Android")
        add(rateLabel(reader.speed))
    }.joinToString(" · ")

    Surface(
        modifier = Modifier.fillMaxWidth().testTag("speech.controls"),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainerHigh
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val compact = maxWidth < 300.dp || LocalDensity.current.fontScale > 1.3f
                val summary: @Composable () -> Unit = {
                    Column(Modifier.padding(vertical = 4.dp)) {
                        Text(title, style = MaterialTheme.typography.titleSmall, modifier = Modifier.semantics {
                            if (state.part <= 1 || reader.paused) liveRegion = LiveRegionMode.Polite
                        })
                        Text(details, style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                val actions: @Composable () -> Unit = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = {
                            reader.interrupt("Check the media output before resuming.")
                            chooseOutput = true
                        }, modifier = Modifier.size(48.dp).testTag("speech.output")) {
                            Icon(Icons.Outlined.Headphones, "Audio output")
                        }
                        IconButton(onClick = {
                            if (reader.paused) reader.resume() else reader.pause()
                        }, modifier = Modifier.size(48.dp).testTag("speech.pause")) {
                            val action = if (reader.paused) "Resume" else "Pause"
                            Icon(if (reader.paused) Icons.Outlined.PlayArrow else Icons.Outlined.Pause,
                                if (preview) "$action preview" else "$action reading")
                        }
                        IconButton(onClick = reader::stop, modifier = Modifier.size(48.dp).testTag("speech.stop")) {
                            Icon(Icons.Outlined.Stop, if (preview) "Stop preview" else "Stop reading")
                        }
                    }
                }
                if (compact) {
                    Column(Modifier.fillMaxWidth()) {
                        summary()
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { actions() }
                    }
                } else {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { summary() }
                        actions()
                    }
                }
            }
            state.notice?.let { notice ->
                Text(notice, style = MaterialTheme.typography.bodySmall, modifier = Modifier
                    .padding(bottom = 6.dp).semantics { liveRegion = LiveRegionMode.Polite })
            }
        }
    }
    if (chooseOutput) SpeechOutputDialog(reader) { chooseOutput = false }
}

@Composable
internal fun SpeechOutputDialog(reader: SpeechReader, dismiss: () -> Unit) {
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text("Audio output") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (reader.demo) {
                    Text("Choose a fictional output. This demo stays silent.")
                    for (label in listOf("Headphones", "Device speaker")) {
                        SpeechRow(label, if (label == reader.demoOutput) "Selected" else null,
                            if (label == "Headphones") Icons.Outlined.Headphones else Icons.Outlined.Speaker) {
                            reader.selectDemoOutput(label)
                            dismiss()
                        }
                    }
                } else {
                    Text("Choose your media output in Android. Check your headphones and volume, then resume here.")
                    SpeechRow("Sound settings", "Media volume and output", Icons.Outlined.VolumeUp) {
                        dismiss()
                        openSpeechSettings(context, reader, Settings.ACTION_SOUND_SETTINGS)
                    }
                    SpeechRow("Bluetooth settings", "Connect headphones or a speaker", Icons.Outlined.Bluetooth) {
                        dismiss()
                        openSpeechSettings(context, reader, Settings.ACTION_BLUETOOTH_SETTINGS)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = dismiss) { Text("Close") } }
    )
}

internal fun openSpeechSettings(context: Context, reader: SpeechReader, vararg actions: String) {
    if (reader.demo) return
    reader.leavingForSettings()
    for (action in actions) {
        try {
            val intent = Intent(action)
            if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            return
        } catch (_: Exception) {
            // Android distributions may omit the dedicated text-to-speech activity.
        }
    }
    reader.settingsUnavailable()
}
