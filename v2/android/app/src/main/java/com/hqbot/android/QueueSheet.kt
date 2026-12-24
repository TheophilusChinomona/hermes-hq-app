package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable internal fun QueueSheet(m: HqModel, close: () -> Unit) {
    val state = m.chat ?: return
    val enabled = m.online && (m.api as? HermesGateway)?.authority == true && !m.changing
    var pending by remember { mutableStateOf<Pair<Queued, QueueAction>?>(null) }
    val recovery = QueueRecovery.from(state)
    var reviewing by remember(state) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 18.dp)) {
        Section("Queued messages") { ActionIcon("Refresh queue", Icons.Rounded.Refresh, m::refreshChat) }
        if (recovery != null) {
            Column(Modifier.padding(horizontal = 18.dp, vertical = 6.dp)) {
                Text(when (recovery.action) {
                    Recovery.CHECK -> "Hermes lost contact with the reply. It may still be running."
                    Recovery.END -> "A reply was interrupted. Review it before continuing the queue."
                    Recovery.RESUME -> "The queue is paused. Review the messages below before resuming."
                })
                TextButton({
                    if (recovery.action == Recovery.CHECK) { close(); m.recoverQueue(state, recovery) }
                    else reviewing = true
                }, enabled = enabled && m.sending[state.thread.key] != true) {
                    Text(if (recovery.action == Recovery.END) "Review" else recovery.action.label)
                }
            }
        } else if (state.queue.any { it.status == "unknown" }) {
            Text("Refresh the chat to check the interrupted reply.", Modifier.padding(horizontal = 18.dp), color = muted)
        } else if (state.queue.isEmpty()) EmptyState("The queue is empty", "There are no messages waiting for this Bot.")
        state.queue.filter { it.status != "unknown" }.forEach { item ->
            Column(Modifier.padding(horizontal = 20.dp, vertical = 10.dp)) {
                SelectionContainer { Text(if (item.automatic) "Automated task" else item.text) }
                if (enabled && !item.automatic && item.key.isNotBlank() && item.status == "queued") {
                    Row {
                        TextButton({ pending = item to QueueAction.CANCEL }) { Text("Cancel") }
                        if ("replace" in item.controls) TextButton({ pending = item to QueueAction.REPLACE }) { Text("Edit") }
                        if (state.running && "steer" in item.controls) TextButton({ pending = item to QueueAction.STEER }) { Text("Steer") }
                    }
                }
            }
        }
    }
    if (reviewing && recovery != null) {
        val end = recovery.action == Recovery.END
        Confirm(if (end) "End the interrupted reply?" else "Resume the queue?",
            if (end) "Queued messages can continue. The original won’t be resent." else "The Bot can start the waiting messages.",
            recovery.action.label, { reviewing = false }, end) {
            reviewing = false
            close()
            m.recoverQueue(state, recovery)
        }
    }
    pending?.let { (item, action) ->
        var text by remember(item) { mutableStateOf(item.text) }
        val replace = action == QueueAction.REPLACE
        AlertDialog(onDismissRequest = { pending = null }, title = { Text(action.label + "?") }, text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (replace) {
                    Text("The edited message will go to the end of this Bot’s queue.")
                    OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), minLines = 2, maxLines = 10, label = { Text("Message") })
                } else {
                    if (action == QueueAction.STEER) Text("Ask the Bot to use this message in the current reply.")
                    SelectionContainer { Text(item.text, Modifier.padding(vertical = 10.dp)) }
                }
            }
        }, confirmButton = {
            TextButton(enabled = enabled && item in state.queue && (!replace || (text.isNotBlank() && text.trim() != item.text.trim())),
                onClick = { pending = null; close(); m.changeQueue(item, action, text) }) { Text(action.label) }
        }, dismissButton = { TextButton({ pending = null }) { Text("Go back") } })
    }
}
