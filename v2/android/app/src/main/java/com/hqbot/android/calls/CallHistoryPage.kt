package com.hqbot.android.calls

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Call
import androidx.compose.material.icons.outlined.PhoneInTalk
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal fun callDate(value: Long): String =
    DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(value))

@Composable
internal fun CallHistoryPage(history: CallHistory, owner: CallOwner, api: HqApi) {
    var records by remember { mutableStateOf<List<CallRecord>?>(null) }
    var failure by remember { mutableStateOf("") }
    var revision by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf<CallRecord?>(null) }
    var removing by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var receipts by remember { mutableStateOf<List<PhoneResult>?>(null) }
    var cursor by remember { mutableStateOf<String?>(null) }
    var receipt by remember { mutableStateOf<PhoneResult?>(null) }
    var remoteError by remember { mutableStateOf("") }
    var fetching by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(revision) {
        failure = ""
        try {
            val (list, missed) = history.records()
            records = list
            if (missed) failure = "A recent call could not be saved on this device."
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            failure = "Local history is unavailable. Unlock this device and try again."
        }
    }

    fun readReceipts() {
        if (fetching || owner.demo || !owner.valid || !api.owns(owner)) return
        fetching = true
        remoteError = ""
        scope.launch {
            try {
                val page = CallGateway(owner, api).phoneResults(cursor)
                receipts = (receipts.orEmpty() + page.calls).distinct()
                cursor = page.next
            } catch (error: Exception) {
                if (error is CancellationException && error !is kotlinx.coroutines.TimeoutCancellationException) throw error
                remoteError = "Couldn’t read phone results. This gateway may not support saved transcripts."
            } finally {
                fetching = false
            }
        }
    }
    val item = selected
    val result = receipt
    val detail = item != null || result != null
    fun leave() {
        selected = null
        receipt = null
    }
    BackHandler(enabled = detail, onBack = ::leave)
    LazyColumn(Modifier.fillMaxSize().onPreviewKeyEvent {
        if (it.type == KeyEventType.KeyDown && it.key == Key.Escape && detail) {
            leave()
            true
        } else false
    }, contentPadding = PaddingValues(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (detail) item { TextButton(onClick = ::leave) { Text("All calls") } }
        if (result != null) {
            item { CallHeading("Phone call result") }
            item { PhoneReceipt(result, null) }
        } else if (item != null) {
            item {
                CallHeading(callDate(item.time))
                CallNote(item.description())
            }
            if (item.lines.isNotEmpty()) {
                item { CallHeading("Saved transcript") }
                items(item.lines) { line -> Transcript(listOf(line), "Bot") }
            } else item { CallNote("No transcript was saved on this device. Sent messages remain in Chat.") }
            item {
                TextButton(onClick = { removing = true }, enabled = !busy) {
                    Text("Remove from history", color = MaterialTheme.colorScheme.error)
                }
            }
        } else {
            item {
                CallHeading("Voice calls")
                CallNote(if (owner.demo) "Fictional calls on this device." else
                    "Up to 50 recent calls in this chat on this device. Removing a call leaves Chat unchanged.")
            }
            if (records == null && failure.isEmpty()) item { CallNote("Loading call history…", live = true) }
            if (records?.isEmpty() == true) item { CallNote("No voice calls yet. Start one from this conversation.") }
            items(records.orEmpty(), key = { it.id }) { row ->
                CallGroup { CallLink(Icons.Outlined.Call, callDate(row.time), row.description()) { selected = row } }
            }
            if (!records.isNullOrEmpty() || failure.isNotBlank()) item {
                TextButton(onClick = { removing = true }, enabled = !busy) {
                    Text("Clear local history", color = MaterialTheme.colorScheme.error)
                }
            }
            if (!owner.demo && owner.valid) {
                item {
                    HorizontalDivider()
                    Spacer(Modifier.height(12.dp))
                    CallHeading("Phone results in Chat")
                    CallNote("Look for call results shared in this conversation. Your provider’s private history stays separate.")
                }
                items(receipts.orEmpty()) { row ->
                    CallGroup {
                        CallLink(Icons.Outlined.PhoneInTalk, row.summary.lineSequence().first().removePrefix("Phone call result · "),
                            listOfNotNull(row.time?.let(::callDate), row.summary.lines().getOrNull(2)).joinToString(" · ")) {
                            receipt = row
                        }
                    }
                }
                if (receipts?.isEmpty() == true) item { CallNote("No phone results in the messages checked.") }
                if (remoteError.isNotEmpty()) item { CallNote(remoteError, error = true, live = true) }
                if (receipts == null || cursor != null) item {
                    OutlinedButton(onClick = ::readReceipts, enabled = !fetching) {
                        Text(when {
                            fetching -> "Checking…"
                            cursor != null -> "Check older messages"
                            else -> "Check recent messages"
                        })
                    }
                }
            }
        }
        if (failure.isNotBlank()) item {
            CallNote(failure, error = true, live = true)
            OutlinedButton(onClick = { revision++ }) { Text("Reload history") }
        }
    }
    if (removing) AlertDialog(
        onDismissRequest = { removing = false },
        title = { Text(if (item != null) "Remove this call?" else "Clear call history for this chat?") },
        text = { Text("This removes local call details and any saved transcript. Chat messages stay in place.") },
        dismissButton = { TextButton(onClick = { removing = false }) { Text("Cancel") } },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                if (busy) return@TextButton
                busy = true
                removing = false
                scope.launch {
                    try {
                        records = history.remove(item?.id)
                        failure = ""
                        selected = null
                    } catch (error: Exception) {
                        if (error is CancellationException) throw error
                        failure = "Couldn’t remove local history. Try again."
                    } finally {
                        busy = false
                    }
                }
            }) { Text(if (item == null) "Clear history" else "Remove call", color = MaterialTheme.colorScheme.error) }
        }
    )
}

private fun CallRecord.description(): String {
    val count = if (turns == 1) "1 phrase" else "$turns phrases"
    return "$outcome · ${durationLabel(seconds)} · $count"
}

@Composable
internal fun PhoneReceipt(result: PhoneResult, add: ((String) -> Unit)?) {
    var include by remember(result) { mutableStateOf(false) }
    var added by remember(result) { mutableStateOf(false) }
    var failed by remember(result) { mutableStateOf(false) }
    val text = result.summary + if (include) "\nCall transcript (quoted conversation)\n" + result.transcript else ""
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (result.transcript.isNotBlank()) {
            CallSwitch("Include call transcript", include) { include = it }
        }
        SelectionContainer { Text(text) }
        if (failed) CallNote("Couldn’t confirm your draft. Check Chat before adding it again.", error = true)
        if (add != null) OutlinedButton(enabled = !added && !failed, onClick = {
            if (!added && !failed) {
                added = true
                try { add(text) } catch (_: Exception) {
                    added = false
                    failed = true
                }
            }
        }) { Text(if (added) "Added to draft" else "Add to draft") }
    }
}
