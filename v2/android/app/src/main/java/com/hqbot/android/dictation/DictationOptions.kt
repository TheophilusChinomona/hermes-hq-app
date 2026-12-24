package com.hqbot.android.dictation

import android.os.Build
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
internal fun DictationOptions(
    host: DictationHost, asking: Boolean, requestPermission: () -> Unit, openSettings: (Boolean) -> Unit
) {
    val support = host.support
    val selected = host.source
    val note = host.state.note
    var diagnostics by remember { mutableStateOf(false) }
    if (host.demo) {
        val samples = DictationSample.entries
        DictationMenu("Demo scenario", Icons.Outlined.AutoAwesome, host.sample.label, "scenario",
            samples.map { it.label }) { host.chooseSample(samples[it]) }
    }
    if (host.state.words != null) {
        TextButton(onClick = host::returnToReview) { Text("Back to reviewed words") }
        DictationHint("Your next take will follow the words you’ve already edited.")
    }
    Text("Transcription", style = MaterialTheme.typography.titleSmall, modifier = Modifier.semantics { heading() })
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = MaterialTheme.shapes.large) {
        Column(Modifier.selectableGroup()) {
            SourceRow(host, DictationInput.Device, Icons.Outlined.PhoneAndroid, "On this device", when {
                support.device -> "Works offline with an installed language."
                !host.demo && Build.VERSION.SDK_INT < 31 -> "Requires Android 12 or later."
                else -> "No on-device recognizer found."
            })
            SourceRow(host, DictationInput.Android, Icons.Outlined.RecordVoiceOver, "Android speech service",
                if (support.android) "Your speech service may send audio over the network." else "No speech service found.")
            if (support.hermes || selected == DictationInput.Hermes) {
                SourceRow(host, DictationInput.Hermes, Icons.Outlined.Cloud, "Hermes",
                    if (support.hermes) "Record here, then confirm before sharing audio."
                    else "Unavailable for this connection.")
            }
        }
    }
    if (selected.recognizes) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp)
                .toggleable(host.preferences.liveWords, role = Role.Switch, onValueChange = host::liveWords)
                .testTag("dictation.liveWords"),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Column(Modifier.weight(1f)) {
                Text("Live words", style = MaterialTheme.typography.titleSmall)
                DictationHint("Preview words as you speak when supported.")
            }
            Switch(checked = host.preferences.liveWords, onCheckedChange = null)
        }
        if (!host.demo) DictationHint("Android chooses the microphone and may play its own tones.")
    } else {
        MicrophoneChoice(host)
        DictationHint("Hermes transcribes once after you stop. Its provider may charge for transcription.")
    }
    when {
        !support.available(selected) && (support.permission || !diagnostics) -> {
            DictationHint(if (support.device || support.android || support.hermes) "Choose an available source above."
                else "You can keep typing in the chat while speech recognition is unavailable.")
            if (host.demo) {
                DictationAction("Reset demo", Icons.Outlined.Refresh, "reset") { host.chooseSample(DictationSample.Phrase) }
            } else {
                DictationAction("Check again", Icons.Outlined.Refresh, "refresh") { host.refresh() }
                if (selected.recognizes || !support.device && !support.android) {
                    TextButton(onClick = { openSettings(false) }) { Text("Android speech settings") }
                }
            }
        }
        !support.permission -> {
            if (host.demo) {
                DictationAction("Restore demo access", Icons.Outlined.Mic, "reset") { host.chooseSample(DictationSample.Phrase) }
            } else {
                if (note != DictationNote.Denied) DictationHint("Allow microphone access to dictate or test your input.")
                DictationAction("Allow microphone", Icons.Outlined.Mic, "permission", !asking, requestPermission)
                if (note == DictationNote.Denied) {
                    TextButton(onClick = { openSettings(true) }) { Text("Open app settings") }
                }
            }
        }
        support.muted -> {
            if (note != DictationNote.Muted) DictationHint(DictationNote.Muted.detail)
            DictationAction("Check microphone again", Icons.Outlined.Refresh, "refresh") { host.refresh() }
        }
        else -> {
            val label = when (selected) {
                DictationInput.Android -> "Start with Android"
                DictationInput.Hermes -> "Record for Hermes"
                else -> "Start dictation"
            }
            DictationAction(label, Icons.Outlined.Mic, "start", selected.recognizes || !host.microphoneMissing) {
                host.begin()
            }
            if (!host.demo && note in listOf(DictationNote.Language, DictationNote.Failure, DictationNote.ServiceAccess,
                    DictationNote.MissingLocal, DictationNote.MissingService)) {
                TextButton(onClick = { openSettings(false) }) { Text("Android speech settings") }
            }
        }
    }
    if (!support.muted) {
        TextButton(onClick = { diagnostics = !diagnostics }, modifier = Modifier.testTag("dictation.diagnostics")) {
            Icon(Icons.Outlined.GraphicEq, null)
            Spacer(Modifier.width(8.dp))
            Text(if (diagnostics) "Hide microphone check" else "Microphone check")
            Icon(if (diagnostics) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null)
        }
        if (diagnostics) {
            if (selected.recognizes) MicrophoneChoice(host)
            DictationHint("Test a microphone for eight seconds. Audio stays on this device and is discarded immediately.")
            OutlinedButton(onClick = { host.begin(test = true) }, enabled = support.permission && !host.microphoneMissing,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("dictation.test")) {
                Text("Test microphone")
            }
        }
    }
}

@Composable
private fun SourceRow(
    host: DictationHost, input: DictationInput, icon: ImageVector, title: String, detail: String
) {
    val selected = host.source == input
    val available = host.support.available(input)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp)
            .selectable(selected, enabled = available, role = Role.RadioButton) { host.choose(input) }
            .testTag("dictation.source." + input.name).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Icon(icon, null, tint = if (selected && available) MaterialTheme.colorScheme.primary
            else MaterialTheme.colorScheme.onSurfaceVariant)
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            DictationHint(detail)
        }
        RadioButton(selected = selected, onClick = null, enabled = available)
    }
}

@Composable
private fun MicrophoneChoice(host: DictationHost) {
    val inputs = host.devices
    val label = if (host.microphone == null) "Android default"
        else inputs.firstOrNull { it.id == host.microphone }?.label ?: "Disconnected"
    DictationMenu("Microphone", Icons.Outlined.Mic, label, "microphone",
        listOf("Android default") + inputs.map { it.label }) { index ->
        host.selectMic(if (index == 0) null else inputs[index - 1].id)
    }
    if (host.microphoneMissing) DictationHint("Choose an available input to continue.")
    else if (host.source.recognizes) DictationHint("This choice applies to the test and Hermes recordings.")
}

@Composable
private fun DictationMenu(
    title: String, icon: ImageVector, value: String, tag: String,
    choices: List<String>, choose: (Int) -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { expanded = true },
            modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp).testTag("dictation.$tag"),
            shape = MaterialTheme.shapes.medium, contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)) {
            Icon(icon, null)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(value, style = MaterialTheme.typography.titleSmall)
            }
            Icon(Icons.Outlined.ExpandMore, null)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEachIndexed { index, label ->
                DropdownMenuItem(text = { Text(label) }, onClick = {
                    expanded = false
                    choose(index)
                }, trailingIcon = { if (label == value) Icon(Icons.Outlined.Check, "Selected") })
            }
        }
    }
}
