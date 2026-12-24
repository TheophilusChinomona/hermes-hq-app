package com.hqbot.android

import android.view.KeyEvent as AndroidKey
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

@Composable
internal fun DictationShortcutSetting(m: HqModel) {
    val key = m.prefs.dictationKey()
    var editing by remember(m.account?.key) { mutableStateOf(false) }
    LinkRow("Dictation shortcut", detail = key?.label ?: "Off", onClick = { editing = true })
    if (!editing) return
    var next by remember { mutableStateOf(key) }
    var issue by remember { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }
    fun choose(candidate: KeyChord?) {
        issue = candidate?.conflict
        if (issue == null) next = candidate
    }
    AlertDialog(onDismissRequest = { editing = false },
        title = { Text("Dictation shortcut") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Press Ctrl, Alt or Meta with a key on a connected keyboard. In chat, this opens dictation for your draft.")
                Surface(shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainerHighest,
                    modifier = Modifier.fillMaxWidth().testTag("dictation.record").focusRequester(focus)
                        .onPreviewKeyEvent { event ->
                            val native = event.nativeKeyEvent
                            if (event.key == Key.Tab || event.key == Key.Enter || event.key == Key.Escape ||
                                event.key == Key.Back || AndroidKey.isModifierKey(native.keyCode)) false
                            else {
                                if (event.type == KeyEventType.KeyDown && native.repeatCount == 0) {
                                    val candidate = KeyChord.from(native)
                                    if (candidate == null) issue = "Choose a letter, number or symbol."
                                    else choose(candidate)
                                }
                                true
                            }
                        }.focusable()) {
                    Text(next?.label ?: "Off", Modifier.padding(16.dp), style = MaterialTheme.typography.titleMedium)
                }
                LaunchedEffect(Unit) { focus.requestFocus() }
                issue?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                Text("Saved on this device. You can always choose Dictate from the + menu.",
                    style = MaterialTheme.typography.bodySmall, color = muted)
                Row {
                    TextButton({ choose(KeyChord.default); focus.requestFocus() }) { Text("Use default") }
                    TextButton({ choose(null); focus.requestFocus() }) { Text("Turn off") }
                }
            }
        },
        confirmButton = { Button({ m.set(DICTATION_KEY, next?.stored.orEmpty()); editing = false },
            modifier = Modifier.testTag("dictation.save"), enabled = issue == null && next != key) { Text("Save") } },
        dismissButton = { TextButton({ editing = false }) { Text("Cancel") } })
}
