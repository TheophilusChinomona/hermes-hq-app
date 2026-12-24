package com.hqbot.android

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag

/** A permission result, playback and final file read all belong to a single presentation. */
internal class MemoSession(val account: String, val chat: String, private val dispose: () -> Unit) {
    var released by mutableStateOf(false)
        private set

    fun release() {
        if (released) return
        released = true
        dispose()
    }
}

internal class WorkspaceExit(
    val source: String?,
    val page: String,
    val thread: String?,
    val memo: MemoSession?,
    val title: String,
    val detail: String,
    val action: String,
    val continueToDestination: () -> Unit,
)

@Composable internal fun WorkspaceExitDialog(model: HqModel) {
    val exit = model.pendingExit ?: return
    val cancel = { model.reviewExit(exit, false) }
    AlertDialog(onDismissRequest = cancel, title = { Text(exit.title) }, text = { Text(exit.detail) },
        confirmButton = { TextButton({ model.reviewExit(exit, true) }) { Text(exit.action) } },
        dismissButton = { TextButton(cancel, Modifier.testTag("switch.cancel")) { Text("Cancel") } })
}
