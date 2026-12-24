package com.hqbot.android.library

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.runtime.*
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable
internal fun TileEmailRows(card: TileCard, chosen: Set<String>, toggle: ((String) -> Unit)?) {
    LibDetail(card.mailbox)
    if (card.items.isEmpty()) Text("No emails to review.")
    else if (toggle != null) LibDetail("Select messages to prepare a draft in chat.")
    card.items.forEachIndexed { index, item ->
        val checked = item.messageId in chosen
        val row = if (toggle == null) Modifier else Modifier.testTag("tile.mail.row.$index")
            .toggleable(checked, role = Role.Checkbox) { toggle(item.messageId) }
        Row(row.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (toggle != null) {
                Checkbox(checked, onCheckedChange = null)
                Spacer(Modifier.width(12.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(item.label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(item.value, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** Keep actions available above the keyboard in landscape and with large text. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TileEmailActions(
    selection: TileEmail, document: TileDocument, canReview: Boolean, update: (TileEmail) -> Unit, review: () -> Unit
) {
    val error = selection.folderError
    val folder = remember { FocusRequester() }
    val focus = LocalFocusManager.current
    var focusFolder by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().heightIn(max = 284.dp).verticalScroll(rememberScrollState())
        .padding(horizontal = 8.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        HorizontalDivider()
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("${selection.ids.size} selected", Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                fontWeight = FontWeight.SemiBold)
            TextButton(onClick = { update(TileEmail()) }) { Text("Clear selection") }
        }
        if (selection.action == MailAction.File) {
            OutlinedTextField(value = selection.folder, onValueChange = { update(selection.copy(folder = it.take(512))) },
                label = { Text("Existing folder or label") }, isError = error != null,
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                singleLine = true, modifier = Modifier.fillMaxWidth().focusRequester(folder).testTag("tile.mail.folder"))
            if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
            LaunchedEffect(focusFolder) {
                if (focusFolder) {
                    withFrameNanos { }
                    folder.requestFocus()
                    focusFolder = false
                }
            }
        }
        if (!canReview) LibDetail("Reopen the tile when the original chat is available.")
        else if (selection.action == MailAction.Trash) LibDetail("Review the request before sending. Nothing moves now.")
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (item in MailAction.entries) {
                val chosen = selection.action == item
                FilterChip(selected = chosen, onClick = {
                    focusFolder = item == MailAction.File
                    if (!focusFolder) focus.clearFocus()
                    update(selection.copy(action = item))
                }, leadingIcon = {
                    val icon = when {
                        chosen -> Icons.Outlined.Check
                        item == MailAction.Trash -> Icons.Outlined.DeleteOutline
                        else -> Icons.Outlined.FolderOpen
                    }
                    Icon(icon, null, Modifier.size(18.dp))
                }, label = { Text(item.name) }, shape = MaterialTheme.shapes.large,
                    modifier = Modifier.heightIn(min = 48.dp).testTag("tile.mail.action." + item.name))
            }
            Button(onClick = review, enabled = canReview && selection.draft(document) != null,
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
                modifier = Modifier.heightIn(min = 48.dp).testTag("tile.mail.review")) {
                Text("Review in chat")
            }
        }
    }
}
