package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable internal fun keyboardField(m: HqModel, target: KeyIntent, available: Boolean = true): Modifier {
    val requester = remember(target) { FocusRequester() }
    val pending = m.keyboard.focus
    LaunchedEffect(target, pending, available) {
        if (pending != null && pending.target == target && available) {
            withFrameNanos { }
            if (m.keyboard.focus === pending) {
                m.keyboard.focus = null
                requester.requestFocus()
            }
        }
    }
    return Modifier.focusRequester(requester)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun KeyboardDialogs(m: HqModel) {
    val keys = m.keyboard
    if (keys.newWith) NewChatSheet(m) { keys.newWith = false }
    if (keys.help) WorkspaceSheet({ keys.help = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth().testTag("shortcuts.help"), contentPadding = PaddingValues(18.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Keyboard shortcuts", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                    TextButton({ keys.help = false }) { Text("Done") }
                }
                Text("Use Ctrl or Meta on a hardware keyboard. Shortcuts depend on the current screen.",
                    color = muted, style = MaterialTheme.typography.bodyMedium)
            }
            items(KeyIntent.entries) { shortcut -> ShortcutRow(shortcut.label, shortcut.chord) }
            item { ShortcutRow("Dictate", m.prefs.dictationKey()?.label ?: "Off") }
            item { Section("Your tabs") }
            items(m.pins.take(9).size) { index ->
                val page = m.pins[index]
                ShortcutRow(m.placeFor(page)?.label ?: "More", "Ctrl + " + (index + 1))
            }
        }
    }
}

@Composable private fun ShortcutRow(label: String, keys: String) {
    Row(Modifier.fillMaxWidth().heightIn(min = 42.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f).padding(end = 10.dp))
        Surface(shape = MaterialTheme.shapes.small, color = well) {
            Text(keys, Modifier.padding(vertical = 6.dp, horizontal = 10.dp), style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold)
        }
    }
}
