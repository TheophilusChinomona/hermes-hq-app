package com.hqbot.android.clawvoice

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp

@Composable
private fun VoicePicker(
    label: String,
    selected: String,
    options: List<VoiceChoice>,
    tag: String,
    choose: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val selectedLabel = options.firstOrNull { it.value == selected }?.label ?: "$selected · Not listed"
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = MaterialTheme.typography.labelLarge)
        OutlinedButton(
            onClick = { open = true },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(tag),
            shape = MaterialTheme.shapes.small,
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Text(selectedLabel, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            Icon(Icons.Default.ArrowDropDown, contentDescription = "Choose ${label.lowercase()}")
        }
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            title = { Text(label) },
            text = {
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp).selectableGroup()) {
                    items(options, key = { it.value }) { option ->
                        val current = option.value == selected
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(
                                selected = current, enabled = option.enabled, role = Role.RadioButton,
                                onClick = { open = false; choose(option.value) },
                            ).padding(vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            RadioButton(selected = current, onClick = null, enabled = option.enabled)
                            Text(option.label, Modifier.weight(1f))
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { open = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun VoiceInput(
    label: String,
    value: String,
    hint: String,
    tag: String,
    update: (String) -> Unit,
) {
    val focus = LocalFocusManager.current
    OutlinedTextField(
        value, update, Modifier.fillMaxWidth().testTag(tag),
        singleLine = true, label = { Text(label) }, placeholder = { Text(hint) },
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
    )
}

@Composable
internal fun VoiceDefaults(draft: VoiceDraft, editable: Boolean, set: (VoiceField, String) -> Unit) {
    val config = draft.base.config ?: return
    val speech = draft.area == VoiceArea.Speech
    VoicePanel(if (speech) "Spoken replies" else "Talk defaults") {
        if (editable) VoiceNote("Changes stay on this device until you review and save them.")
        for (field in VoiceField.entries.filter { it.area == draft.area }) {
            key(field) {
                val value = draft.value(field)
                val tag = "voice.field.${field.name}"
                val options = draft.choices(field)
                if (!editable) {
                    VoiceFact(field.label, displayVoiceValue(field, value))
                } else if (options.isNotEmpty()) {
                    val defaults = if (field == VoiceField.Auto && config.fields.containsKey(field)) emptyList()
                        else listOf(VoiceChoice("", field.defaultLabel))
                    VoicePicker(field.label, value, defaults + options, tag) { set(field, it) }
                } else {
                    VoiceInput(field.label, value, field.defaultLabel, tag) { set(field, it) }
                }
                VoiceFieldHelp(field, config, draft, editable)
            }
        }
    }
}

@Composable
private fun VoiceFieldHelp(field: VoiceField, config: SavedVoice, draft: VoiceDraft, editable: Boolean) {
    if (field == VoiceField.Auto && field !in config.fields && config.legacyEnabled != null) {
        VoiceNote("The gateway’s existing switch is ${config.legacyEnabled.voiceStatus()?.lowercase()}.")
    }
    if (field == VoiceField.Speaker && draft.unsupportedSpeaker) {
        VoiceNote("This voice isn’t listed for the selected model.", error = true)
    }
    if (!editable) return
    when (field) {
        VoiceField.Auto -> VoiceNote("Inbound reads replies to voice messages. Tagged reads replies marked for speech.")
        VoiceField.Locale -> VoiceNote("Use a language tag such as en-US. Leave blank for each device’s default.")
        VoiceField.RealtimeProvider -> VoiceNote("Changing providers clears the previous model and speaker voice overrides.")
        VoiceField.Brain -> VoiceNote(
            "Agent consult asks the gateway’s Bot for help. Direct tools permits local tool calls. None disables both.",
        )
        else -> Unit
    }
}

@Composable
internal fun LiveVoiceEditor(draft: VoiceDraft, editable: Boolean, change: (String) -> Unit) {
    val live = draft.base.live ?: return
    VoicePanel("Current session") {
        VoiceFact("Active voice", live.voice)
        VoiceFact("Provider", draft.providerId)
        VoiceFact("Model", draft.model)
        VoiceFact("Supported modes", draft.base.catalog?.modes?.listed())
        if (editable) {
            VoiceNote("This changes the active Talk session. Saved defaults stay the same. Some calls lock the voice when they start.")
            if (draft.voices.isEmpty()) {
                VoiceInput("Live voice", draft.text, "Voice name", "voice.live.input", change)
            } else {
                VoicePicker("Live voice", draft.text, draft.voices.map { VoiceChoice(it) }, "voice.live.pick", change)
            }
        }
    }
}

@Composable
internal fun WakeEditor(draft: VoiceDraft, editable: Boolean, change: (String) -> Unit) {
    val before = draft.base.triggers
    if (before != null) {
        VoicePanel("Wake phrases") {
            if (editable) {
                VoiceNote("One phrase per line, up to 32 phrases of 64 characters each. Clearing the list restores gateway defaults.")
                OutlinedTextField(
                    draft.text, change, Modifier.fillMaxWidth().testTag("voice.wake.input"),
                    label = { Text("Trigger words") }, minLines = 3, maxLines = 8,
                    isError = draft.wake.error != null,
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Default),
                )
                if (draft.wake.restoreDefaults) {
                    VoiceNote(if (before.isEmpty()) "Using gateway defaults." else "Saving this empty list will restore the gateway’s default wake words.")
                } else {
                    VoiceNote("${draft.wake.words.size} of 32 phrases")
                    TextButton(onClick = { change("") }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Restore defaults") }
                }
            } else if (before.isEmpty()) {
                VoiceNote("No custom wake phrases are set.")
            } else {
                Text(before.joinToString("\n"), style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
    draft.base.routing?.let { route ->
        VoicePanel("Routing") {
            VoiceFact("Mode", route.mode)
            VoiceFact("Default Bot", route.agent)
            VoiceFact("Routes", route.routeCount?.toString())
            if (route.agent == null && route.mode == null && route.routeCount == null) {
                VoiceNote("No routing details were reported.")
            }
            VoiceNote("Routing is managed on the gateway.")
        }
    }
    VoiceNote("All connected devices share these settings. Editing wake words here never turns on this device’s microphone.")
}
