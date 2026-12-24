package com.hqbot.android.sharein

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

private val fieldShape = RoundedCornerShape(10.dp)
private val groupShape = RoundedCornerShape(14.dp)

@Composable
internal fun SharedItems(shown: ReviewState, files: List<SharedFile>, session: ReviewSession) {
    val tooLong = shown.error == ReviewError.TextLimit || shown.text.length > MAX_TEXT
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        OutlinedTextField(
            value = shown.text,
            onValueChange = session::edit,
            modifier = Modifier.fillMaxWidth().testTag("share.message"),
            label = { Text("Message or link") },
            minLines = 2,
            maxLines = 6,
            shape = fieldShape,
            enabled = !shown.blocked,
            isError = tooLong,
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
        )
        if (tooLong) {
            Alert(
                if (shown.text.length > MAX_TEXT) "Shorten the message to 200,000 characters."
                else "That edit exceeds 200,000 characters. Your message is unchanged.",
            )
        } else if (shown.text.length >= MAX_TEXT - 1_000) {
            Text(
                "${MAX_TEXT - shown.text.length} characters left",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    if (files.size > MAX_FILES) {
        Alert("Share up to $MAX_FILES files at a time. Cancel and choose fewer files.")
    } else if (files.isNotEmpty()) {
        Column(Modifier.testTag("share.files"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SectionTitle("Files · ${shown.included.size} of ${files.size} selected")
            Surface(shape = groupShape, color = MaterialTheme.colorScheme.surfaceContainerLow) {
                Column {
                    files.forEachIndexed { index, file ->
                        if (index > 0) {
                            HorizontalDivider(
                                Modifier.padding(start = 46.dp),
                                color = MaterialTheme.colorScheme.outlineVariant,
                            )
                        }
                        FileRow(index, file, index in shown.included, !shown.blocked) {
                            session.include(index, it)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FileRow(index: Int, file: SharedFile, checked: Boolean, enabled: Boolean, include: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().testTag("share.file.$index")
            .toggleable(value = checked, enabled = enabled, role = Role.Checkbox, onValueChange = include)
            .heightIn(min = 56.dp).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(
            if (file.mime.startsWith("image/", ignoreCase = true)) Icons.Outlined.Image
            else Icons.AutoMirrored.Outlined.InsertDriveFile,
            contentDescription = null,
            modifier = Modifier.size(24.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Column(Modifier.weight(1f)) {
            Text(file.name.ifBlank { "Unnamed file" }, style = MaterialTheme.typography.bodyLarge)
            Text(
                "File ${index + 1} · ${file.mime.ifBlank { "Unknown type" }}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Checkbox(checked = checked, onCheckedChange = null, enabled = enabled)
    }
}

@Composable
internal fun DestinationSearch(query: String, enabled: Boolean, search: (String) -> Unit) {
    val focus = LocalFocusManager.current
    Column(Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SectionTitle("Choose a Bot or chat")
        OutlinedTextField(
            value = query,
            onValueChange = search,
            enabled = enabled,
            singleLine = true,
            shape = fieldShape,
            modifier = Modifier.fillMaxWidth().testTag("share.search"),
            label = { Text("Search") },
            leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(
                        onClick = { search("") },
                        enabled = enabled,
                        modifier = Modifier.testTag("share.clearSearch"),
                    ) {
                        Icon(Icons.Outlined.Close, contentDescription = "Clear search")
                    }
                }
            },
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
        )
    }
}

@Composable
internal fun DestinationRow(row: Destination, selected: Boolean, enabled: Boolean, choose: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        shape = groupShape,
        color = if (selected) colors.secondaryContainer else colors.surface,
        contentColor = if (selected) colors.onSecondaryContainer else colors.onSurface,
    ) {
        Row(
            Modifier.fillMaxWidth().testTag("share.recipient.${row.index}")
                .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = choose)
                .heightIn(min = 60.dp).padding(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                if (row.recipient.chat.isEmpty()) Icons.Outlined.SmartToy else Icons.Outlined.Forum,
                contentDescription = null,
                modifier = Modifier.size(24.dp),
                tint = if (selected) colors.onSecondaryContainer else colors.onSurfaceVariant,
            )
            Column(Modifier.weight(1f)) {
                Text(row.heading, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                Text(
                    if (row.recipient.hasDraft) "${row.detail} · Unsent draft" else row.detail,
                    color = if (selected) colors.onSecondaryContainer else colors.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            RadioButton(selected = selected, onClick = null, enabled = enabled)
        }
    }
}

@Composable
internal fun EmptyDestinations(filtered: Boolean) {
    Text(
        if (filtered) "No matching Bots or chats. Try a different search."
        else "No chats are available for this account. Cancel and check your Bots in HQ.",
        modifier = Modifier.testTag("share.empty").padding(vertical = 12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium,
    )
}

@Composable
internal fun ReviewAction(
    shown: ReviewState,
    selected: Destination?,
    account: String?,
    wide: Boolean,
    insert: () -> Unit,
) {
    val append = selected?.recipient?.hasDraft == true
    val info: @Composable (Modifier) -> Unit = { modifier ->
        Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (selected != null) {
                Text(
                    listOfNotNull(account, selected.heading, selected.detail).joinToString(" · "),
                    modifier = Modifier.testTag("share.selected"),
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            val failure = when (shown.error) {
                ReviewError.DestinationChanged -> "This chat changed. Choose a destination again."
                ReviewError.Expired -> "This share is no longer active. Cancel and share again."
                ReviewError.Rejected -> "HQ couldn’t update the local draft. Check the destination and try again."
                ReviewError.Unconfirmed -> "HQ couldn’t confirm the change. Close this review and check the draft."
                ReviewError.TextLimit, null -> null
            }
            if (failure != null) Alert(failure)
            if (!shown.blocked) {
                Text(
                    when {
                        !shown.hasContent -> "Enter a message or select a file."
                        append -> "Adds to the end of the draft on this device. Nothing is sent."
                        else -> "Creates a draft on this device. Nothing is sent."
                    },
                    modifier = Modifier.testTag("share.notice"),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
    val button: @Composable (Modifier) -> Unit = { modifier ->
        // A pointer down on one selection must not confirm a different one on pointer up.
        key(shown.revision) {
            Button(
                onClick = insert,
                enabled = shown.ready && selected != null,
                modifier = modifier.heightIn(min = 48.dp).testTag("share.insert"),
                shape = fieldShape,
            ) {
                Text(if (append) "Append to draft" else "Add to draft")
            }
        }
    }
    val padding = Modifier.fillMaxWidth().padding(vertical = 12.dp)
    if (wide) {
        Row(padding, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
            info(Modifier.weight(1f))
            button(Modifier)
        }
    } else {
        Column(padding, Arrangement.spacedBy(8.dp)) {
            info(Modifier.fillMaxWidth())
            button(Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun SectionTitle(text: String) {
    Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
private fun Alert(message: String) {
    Text(
        message,
        Modifier.testTag("share.error").semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        style = MaterialTheme.typography.bodyMedium,
    )
}
