package com.hqbot.android.speech

import android.provider.Settings as AndroidSettings
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Headphones
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Speed
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material.icons.outlined.VolumeUp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.util.Locale

private enum class SpeechDialog { Voice, Speed, Output, Consent }

/** A section in the host's scrolling Voice & microphone page. */
@Composable
fun SpeechSettings(reader: SpeechReader) = key(reader) {
    SpeechWindow(reader)
    DisposableEffect(reader) {
        reader.showSettings()
        onDispose { reader.hideSettings() }
    }
    val context = LocalContext.current
    val prefs = reader.preferences
    val voices = reader.voices.orEmpty()
    val loading = reader.checking || reader.voices == null
    val saved = prefs.voice
    val selected = voices.firstOrNull { it.key == saved }
    val automatic = automaticVoice(voices, Locale.getDefault())
    val voiceName = when {
        loading -> "Checking installed voices…"
        saved == null -> automatic?.let { "Automatic · ${it.label}" } ?: "Automatic"
        else -> selected?.label ?: "Saved voice unavailable"
    }
    val missing = when {
        loading -> null
        reader.catalogIssue != null -> reader.catalogIssue
        saved != null && selected == null -> MISSING_VOICE
        saved == null && automatic == null -> NO_VOICE
        else -> null
    }
    var dialog by remember { mutableStateOf<SpeechDialog?>(null) }
    val dismiss = { dialog = null }
    val gateway = reader.connected && prefs.hermes

    Column(Modifier.fillMaxWidth().testTag("speech.settings"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SpeechHeading("Read aloud")
        SpeechDetail(if (reader.demo) "Silent demo with fictional voices and outputs. No account or audio is used."
            else "Voice and speed apply to this Bot on this device. Changing either stops playback.")
        SpeechControls(reader)
        reader.lastIssue?.takeIf { it != reader.status.notice && it != missing }?.let { SpeechWarning(it) }

        SpeechGroup {
            SpeechRow("Android voice", voiceName, Icons.Outlined.VolumeUp, enabled = !loading) {
                dialog = SpeechDialog.Voice
            }
            HorizontalDivider()
            SpeechRow("Speaking speed", rateLabel(reader.speed), Icons.Outlined.Speed) {
                dialog = SpeechDialog.Speed
            }
            HorizontalDivider()
            PreviewRow(reader, ReadingKind.AndroidPreview,
                if (gateway) "Preview Android voice" else "Preview voice")
            HorizontalDivider()
            SpeechRow("Audio output", if (reader.demo) reader.demoOutput else "Android media output",
                Icons.Outlined.Headphones) {
                reader.interrupt("Check the media output before resuming.")
                dialog = SpeechDialog.Output
            }
        }

        if (reader.connected || prefs.hermes) {
            SpeechGroup {
                SpeechSwitch("Gateway speech", when {
                    !reader.connected -> "Unavailable here. Read aloud uses Android until this Bot reconnects."
                    else -> "Send the text you choose to read to this Bot’s Hermes speech provider."
                }, prefs.hermes) { on ->
                    if (on) dialog = SpeechDialog.Consent
                    else reader.edit(prefs.copy(hermes = false, recover = false))
                }
                if (gateway) {
                    HorizontalDivider()
                    SpeechSwitch("Continue with Android voice",
                        "Request one sentence at a time. If a clip can’t start, read the remaining text on this device.",
                        prefs.recover) { reader.edit(prefs.copy(recover = it)) }
                    HorizontalDivider()
                    PreviewRow(reader, ReadingKind.GatewayPreview, "Preview gateway voice")
                }
            }
        }

        if (reader.demo) DemoControls(reader)

        SpeechHeading("Playback diagnostics")
        if (missing != null) SpeechWarning(missing)
        else if (!loading) {
            val count = voices.size
            SpeechDetail(if (reader.demo) "$count fictional voices available."
                else if (count == 1) "1 offline voice installed." else "$count offline voices installed.")
        }
        SpeechGroup {
            SpeechRow("Refresh voices", if (reader.demo) "Check the fictional voice list" else
                "Check installed voices without reading a message", Icons.Outlined.Refresh,
                enabled = !loading, navigate = false) {
                reader.checkVoices()
            }
            if (!reader.demo) {
                HorizontalDivider()
                SpeechRow("Manage Android voices", "Check the speech engine and install offline voice data",
                    Icons.Outlined.Settings) {
                    openSpeechSettings(context, reader, "com.android.settings.TTS_SETTINGS",
                        AndroidSettings.ACTION_ACCESSIBILITY_SETTINGS)
                }
            }
        }
    }

    when (dialog) {
        SpeechDialog.Voice -> VoicePicker(reader, dismiss)
        SpeechDialog.Speed -> SpeedPicker(reader, dismiss)
        SpeechDialog.Output -> SpeechOutputDialog(reader, dismiss)
        SpeechDialog.Consent -> AlertDialog(
            onDismissRequest = dismiss,
            title = { Text("Use gateway speech?") },
            text = {
                Text("Read aloud will send the selected reply to Hermes, which may share it with this Bot’s speech provider. " +
                    "Preview gateway voice sends a sample. This choice stays on this device for this Bot and doesn’t change calls or transcription.",
                    modifier = Modifier.verticalScroll(rememberScrollState()))
            },
            confirmButton = {
                TextButton(enabled = reader.connected, onClick = {
                    reader.edit(reader.preferences.copy(hermes = true, recover = false))
                    dismiss()
                }) { Text("Use gateway speech") }
            },
            dismissButton = { TextButton(onClick = dismiss) { Text("Cancel") } }
        )
        null -> Unit
    }
}

@Composable
private fun DemoControls(reader: SpeechReader) {
    SpeechGroup {
        PreviewRow(reader, ReadingKind.DemoReply, "Try a long reply")
        if (reader.status.kind == ReadingKind.DemoReply) {
            val parts = remember { splitSpeech(readableSpeech(DEMO_REPLY), LOCAL_PART) }
            parts.getOrNull(reader.status.part - 1)?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
            }
        }
        HorizontalDivider()
        SpeechRow("Simulate interruption", "Pause playback until you resume", Icons.Outlined.Pause,
            enabled = reader.speaking && !reader.paused, navigate = false) { reader.interrupt(FOCUS_LOST) }
        HorizontalDivider()
        SpeechRow(if (reader.demoMissing) "Restore demo voices" else "Simulate missing voices",
            null, Icons.Outlined.Refresh, navigate = false) { reader.simulateMissing() }
    }
}

@Composable
private fun PreviewRow(reader: SpeechReader, kind: ReadingKind, label: String) {
    val active = reader.speaking && reader.status.kind == kind
    val stop = if (kind == ReadingKind.DemoReply) "Stop demo reply" else "Stop preview"
    SpeechRow(if (active) stop else label, null,
        if (active) Icons.Outlined.Stop else Icons.Outlined.PlayArrow, navigate = false) {
        if (active) reader.stop() else reader.preview(kind)
    }
}

@Composable
private fun VoicePicker(reader: SpeechReader, dismiss: () -> Unit) {
    val saved = reader.preferences.voice
    val installed = reader.voices.orEmpty()
    var search by remember { mutableStateOf("") }
    val matches = remember(installed, search) {
        val query = search.trim()
        installed.filter { it.label.contains(query, ignoreCase = true) ||
            it.key.language.contains(query, ignoreCase = true) }
    }
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text("Android voice") },
        text = {
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 420.dp).selectableGroup()) {
                if (installed.size > 6) item {
                    OutlinedTextField(value = search, onValueChange = { search = it.take(128) },
                        label = { Text("Find a voice or language") }, singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp))
                }
                if (search.isBlank()) item {
                    SpeechOption("Automatic", saved == null) {
                        reader.edit(reader.preferences.copy(voice = null))
                        dismiss()
                    }
                }
                if (matches.isEmpty()) item {
                    SpeechDetail(if (installed.isEmpty()) reader.catalogIssue ?: NO_VOICE
                        else "No matching voices. Try another name or language.")
                }
                items(matches) { voice ->
                    SpeechOption(voice.label, saved == voice.key) {
                        reader.edit(reader.preferences.copy(voice = voice.key))
                        dismiss()
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = dismiss) { Text("Cancel") } }
    )
}

@Composable
private fun SpeedPicker(reader: SpeechReader, dismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text("Speaking speed") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()).selectableGroup()) {
                for (rate in (speechRates + reader.speed).distinct().sorted()) {
                    SpeechOption(rateLabel(rate) + if (rate == 1f) " · Normal" else "", reader.speed == rate) {
                        reader.edit(reader.preferences.copy(speed = rate))
                        dismiss()
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = dismiss) { Text("Cancel") } }
    )
}

@Composable
private fun SpeechOption(title: String, selected: Boolean, choose: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
        .selectable(selected, onClick = choose, role = Role.RadioButton).padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        RadioButton(selected = selected, onClick = null)
        Text(title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun SpeechSwitch(title: String, detail: String, on: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
        .toggleable(value = on, role = Role.Switch, onValueChange = change).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            SpeechDetail(detail)
        }
        Switch(checked = on, onCheckedChange = null)
    }
}

@Composable
internal fun SpeechRow(
    title: String,
    detail: String?,
    icon: ImageVector,
    enabled: Boolean = true,
    navigate: Boolean = true,
    action: () -> Unit
) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
        .clickable(enabled = enabled, role = Role.Button, onClick = action)
        .padding(horizontal = 12.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        val tint = if (enabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge,
                color = if (enabled) MaterialTheme.colorScheme.onSurface else tint)
            if (detail != null) SpeechDetail(detail)
        }
        if (navigate) Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
    }
}

@Composable
private fun SpeechHeading(title: String) {
    Text(title, style = MaterialTheme.typography.titleMedium,
        modifier = Modifier.padding(top = 8.dp).semantics { heading() })
}

@Composable
private fun SpeechDetail(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun SpeechWarning(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
}

@Composable
private fun SpeechGroup(content: @Composable () -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.fillMaxWidth()) { content() }
    }
}
