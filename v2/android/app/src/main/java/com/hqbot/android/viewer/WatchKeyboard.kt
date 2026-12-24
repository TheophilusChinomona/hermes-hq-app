package com.hqbot.android.viewer

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun WatchKeyboard(session: ViewerSession, stamp: InputTarget, watch: WatchState) =
    key(session, stamp, watch.focus, watch.dialog) {
        var expanded by remember { mutableStateOf(false) }
        var refused by remember { mutableStateOf(false) }
        var inserted by remember { mutableStateOf(false) }
        var waiting by remember { mutableStateOf(false) }
        val panel = watch.dialog
        val manager = LocalFocusManager.current
        fun submit(entry: WatchEntry): Boolean {
            if (waiting) return false
            val sent = session.browserEntry(entry, stamp, watch)
            refused = !sent
            if (sent && entry is WatchEntry.Answer) {
                waiting = true
                manager.clearFocus()
            }
            return sent
        }
        if (panel != null) {
            PageQuestion(panel, waiting) { submit(it) }
        } else {
            OutlinedButton({
                manager.clearFocus()
                expanded = !expanded
                refused = false
                inserted = false
            }, Modifier.heightIn(min = 48.dp).testTag("viewer.keyboard")) {
                Text(if (expanded) "Close keyboard" else "Keyboard")
            }
            if (expanded) {
                if (watch.focus in editableKinds) {
                    var draft by remember { mutableStateOf("") }
                    val kind = when (watch.focus) {
                        "tel" -> KeyboardType.Phone
                        "number" -> KeyboardType.Decimal
                        "url" -> KeyboardType.Uri
                        else -> KeyboardType.Text
                    }
                    OutlinedTextField(draft, { if (it.length <= 4096) { draft = it; inserted = false } },
                        modifier = Modifier.fillMaxWidth().testTag("watch.text"),
                        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done,
                            keyboardType = kind),
                        label = { Text("Text for the browser") },
                        supportingText = { Text("The selected tab receives this text. Keep passwords and verification codes private.") },
                        minLines = 1, maxLines = 4, singleLine = watch.focus != "multiline")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button({
                            if (submit(WatchEntry.Insert(draft))) {
                                manager.clearFocus()
                                draft = ""
                                inserted = true
                            }
                        }, enabled = draft.isNotEmpty() && watchTextAllowed(draft),
                            modifier = Modifier.testTag("watch.insert").heightIn(min = 48.dp)) { Text("Insert text") }
                        OutlinedButton({ submit(WatchEntry.SelectAll) }, Modifier.heightIn(min = 48.dp)) {
                            Text("Select all")
                        }
                    }
                    if (inserted && !refused) Caption(if (session.target.demo) "Sample browser input received" else "Sent to this tab")
                } else Caption("Select a regular text field in the browser to enter text.")
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (key in WatchKey.entries) {
                        OutlinedButton({ submit(WatchEntry.Key(key)) },
                            Modifier.testTag("watch.key." + key.name).heightIn(min = 48.dp)
                                .semantics { contentDescription = key.name.replace("Arrow", "Arrow ") }) {
                            Text(key.label)
                        }
                    }
                }
            }
        }
        if (refused) Caption("The tab or control changed. Check the page before trying again.")
    }

@OptIn(ExperimentalLayoutApi::class)
@Composable private fun PageQuestion(box: WatchPageBox, waiting: Boolean, send: (WatchEntry.Answer) -> Unit) {
    var text by remember(box) { mutableStateOf(box.initial) }
    var chosen by remember(box) { mutableStateOf<Int?>(null) }
    Column(Modifier.fillMaxWidth().testTag("watch.question"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("Website message", style = MaterialTheme.typography.titleSmall)
        box.site?.let { Caption(it) }
        if (waiting) {
            Caption("Waiting for the page to continue…")
            return@Column
        }
        if (box.message.isNotBlank()) Text(box.message)
        if (box.kind == PageBoxKind.Prompt) {
            OutlinedTextField(text, { if (it.length <= 4096) text = it },
                Modifier.fillMaxWidth().testTag("watch.reply"),
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false), maxLines = 4,
                label = { Text("Reply to the website") },
                supportingText = { Text("Keep passwords and verification codes private.") })
        }
        if (box.kind == PageBoxKind.Accounts) {
            Caption("Choose an account for this website.")
            box.accounts.forEachIndexed { index, label ->
                FilterChip(selected = chosen == index, onClick = { chosen = index },
                    label = { Text(label) }, modifier = Modifier.heightIn(min = 48.dp))
            }
        }
        val label = when (box.kind) {
            PageBoxKind.Leave -> "Leave"
            PageBoxKind.Accounts, PageBoxKind.SignIn -> "Continue"
            PageBoxKind.Prompt -> "Submit reply"
            else -> "OK"
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (box.kind !in setOf(PageBoxKind.Alert, PageBoxKind.Failure)) {
                OutlinedButton({ send(WatchEntry.Answer(box, false)) },
                    Modifier.heightIn(min = 48.dp).testTag("watch.decline")) {
                    Text(if (box.kind == PageBoxKind.Leave) "Stay" else "Cancel")
                }
            }
            Button({
                send(WatchEntry.Answer(box, true, text.takeIf { box.kind == PageBoxKind.Prompt }, chosen))
            }, enabled = (box.kind != PageBoxKind.Accounts || chosen != null) && watchTextAllowed(text),
                modifier = Modifier.heightIn(min = 48.dp).testTag("watch.accept")) { Text(label) }
        }
    }
}
