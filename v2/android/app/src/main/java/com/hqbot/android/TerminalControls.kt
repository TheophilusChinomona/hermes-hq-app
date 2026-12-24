package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy

@Composable internal fun TerminalOptions(book: TerminalBook, index: Int, close: () -> Unit, save: (TerminalBook) -> Unit) {
    var name by remember(book) { mutableStateOf(book.tabs[index].name) }
    var size by remember(book) { mutableIntStateOf(book.size) }
    AlertDialog(onDismissRequest = close, title = { Text("Shell options") },
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(name, { if (TerminalBook.validTitle(it)) name = it },
                    Modifier.fillMaxWidth().testTag("terminal.name"), singleLine = true,
                    label = { Text("Tab name") }, placeholder = { Text("Shell " + (index + 1)) })
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("Text size", Modifier.weight(1f))
                    TextButton({ size-- }, enabled = size > 8) { Text("Smaller") }
                    Text(size.toString(), fontFamily = FontFamily.Monospace)
                    TextButton({ size++ }, enabled = size < 32) { Text("Larger") }
                }
                Text("The name stays on this device. Text size applies to all shells on this computer.",
                    style = MaterialTheme.typography.bodySmall)
            }
        }, confirmButton = { Button({ save(book.options(name, size)) }) { Text("Save") } },
        dismissButton = { TextButton(close) { Text("Cancel") } })
}

@Composable internal fun ReviewTerminalLines(lines: TerminalLines, shell: String, close: () -> Unit, approve: () -> Unit) {
    AlertDialog(onDismissRequest = close, title = { Text("Review input for " + shell) },
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(if (lines.sendsReturn) "Every line, including the last, can run immediately."
                    else "All but the last line can run immediately. The last line stays at the prompt.")
                Text(lines.text.removeSuffix("\n"), fontFamily = FontFamily.Monospace,
                    modifier = Modifier.testTag("terminal.review"))
            }
        }, confirmButton = {
            Button(approve, Modifier.testTag("terminal.confirm")) {
                Text(if (lines.count == 1) "Send 1 line" else "Send " + lines.count + " lines")
            }
        }, dismissButton = { TextButton(close) { Text("Cancel") } })
}
