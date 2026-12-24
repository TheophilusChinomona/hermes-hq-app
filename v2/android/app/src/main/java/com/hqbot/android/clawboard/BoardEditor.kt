package com.hqbot.android.clawboard

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp

private fun statusLabel(id: String) = if (id in boardStatuses) boardLabel(id) else "${boardLabel(id)} · $id"
private fun agentLabel(id: String) = if (id.isBlank()) "Unassigned" else "@$id"

@Composable
private fun BoardCaption(text: String) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun BoardPicker(
    label: String,
    selectedId: String,
    choices: List<Pair<String, String>>,
    onPick: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val value = choices.firstOrNull { it.first == selectedId }?.second ?: "Choose again"
    Box {
        OutlinedButton(
            onClick = { focus.clearFocus(); open = true },
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
            shape = MaterialTheme.shapes.medium,
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Column(Modifier.weight(1f)) {
                BoardCaption(label)
                Text(value, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
            }
            Icon(Icons.Default.ArrowDropDown, contentDescription = null)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            choices.forEach { (id, text) ->
                DropdownMenuItem(
                    modifier = Modifier.heightIn(min = 48.dp).semantics { selected = selectedId == id },
                    text = { Text(text) },
                    trailingIcon = { if (selectedId == id) Icon(Icons.Default.Check, contentDescription = null) },
                    onClick = { open = false; onPick(id) },
                )
            }
        }
    }
}

@Composable
private fun BoardPair(first: @Composable () -> Unit, second: @Composable () -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if (maxWidth >= 420.dp && LocalDensity.current.fontScale <= 1.3f) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.weight(1f)) { first() }
                Box(Modifier.weight(1f)) { second() }
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { first(); second() }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BoardEditor(form: BoardForm, owner: BoardOwner, edit: (BoardDraft) -> Unit) {
    val draft = form.draft
    val data = form.snapshot
    val create = form.operation == BoardOperation.Create
    val focus = LocalFocusManager.current
    val title = remember { FocusRequester() }
    if (!create) {
        val card = checkNotNull(data.card)
        BoardCaption("${data.board(card.boardId)?.label ?: card.boardId} · ${statusLabel(card.status)}" +
            if (card.archived) " · Archived" else "")
        if (form.operation == BoardOperation.Move) {
            Text(card.title, style = MaterialTheme.typography.titleMedium)
            BoardCaption("Move to")
            if (form.destinations.isEmpty()) Text("There are no other statuses on this board.")
            Column(Modifier.fillMaxWidth().selectableGroup()) {
                form.destinations.forEach { status ->
                    val chosen = draft.status == status
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            .selectable(chosen, role = Role.RadioButton, onClick = { edit(draft.copy(status = status)) }),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        RadioButton(selected = chosen, onClick = null)
                        Text(statusLabel(status), style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
            return
        }
    } else {
        Column {
            BoardCaption("Card templates")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                BoardTemplate.entries.forEach { template ->
                    val selected = template == draft.template
                    FilterChip(
                        selected = selected, onClick = { edit(draft.pick(if (selected) null else template)) },
                        label = { Text(template.nameLabel) },
                        modifier = Modifier.heightIn(min = 48.dp),
                        leadingIcon = { if (selected) Icon(Icons.Default.Check, contentDescription = null) },
                    )
                }
            }
        }
    }
    OutlinedTextField(
        value = draft.title, onValueChange = { edit(draft.copy(title = it)) },
        label = { Text("Title") }, modifier = Modifier.fillMaxWidth().focusRequester(title).testTag("workboard.title"),
        singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
        keyboardActions = KeyboardActions(onNext = { focus.moveFocus(FocusDirection.Down) }),
    )
    LaunchedEffect(Unit) { if (!form.dirty) title.requestFocus() }
    OutlinedTextField(
        value = draft.notes, onValueChange = { edit(draft.copy(notes = it)) },
        label = { Text("Notes") }, placeholder = { Text("Description, acceptance criteria or links") },
        minLines = 3, maxLines = 8, modifier = Modifier.fillMaxWidth().testTag("workboard.notes"),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
    )
    if (create) {
        BoardPair(
            first = {
                BoardPicker("Board", draft.boardId, data.boards.map { it.id to it.label }) { edit(draft.copy(boardId = it)) }
            },
            second = {
                BoardPicker("Status", draft.status, data.statuses.map { it to statusLabel(it) }) { edit(draft.copy(status = it)) }
            },
        )
    }
    BoardPair(
        first = {
            BoardPicker("Priority", draft.priority, boardPriorities.map { it to boardLabel(it) }) {
                edit(draft.copy(priority = it))
            }
        },
        second = {
            val agents = (owner.profiles.filter(::validAgent) + listOfNotNull(data.card?.agent))
                .filter { it.isNotEmpty() }.distinct().sorted()
            BoardPicker("Assigned Bot", draft.agent, (listOf("") + agents).map { it to agentLabel(it) }) {
                edit(draft.copy(agent = it))
            }
        },
    )
    if (draft.agent.isNotBlank()) {
        Text("Assigning a Bot may start work automatically and use paid resources.",
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (create && (data.chats.isNotEmpty() || draft.chatKey.isNotEmpty())) {
        BoardPicker("Link a chat with @${owner.profile}", draft.chatKey,
            listOf("" to "No chat") + data.chats.map { it.key to it.title }) { edit(draft.copy(chatKey = it)) }
        if (draft.chatKey.isNotEmpty() && draft.agent.isNotBlank() && draft.agent != owner.profile) {
            Text("Choose @${owner.profile} or remove the chat link.", color = MaterialTheme.colorScheme.error)
        }
    }
    if (create && data.chatsUnavailable) BoardCaption("Chats couldn’t be loaded. You can still create an unlinked card.")
    OutlinedTextField(
        value = draft.labels, onValueChange = { edit(draft.copy(labels = it)) },
        label = { Text("Labels") }, supportingText = { Text("Separate labels with commas.") },
        singleLine = true, modifier = Modifier.fillMaxWidth().testTag("workboard.labels"),
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
    )
    val suggestions = remember(data.suggestions, draft.labels) {
        val selected = draft.labelList.map { it.lowercase() }.toSet()
        data.suggestions.filterNot { it.lowercase() in selected }.take(8)
    }
    if (suggestions.isNotEmpty()) {
        Column {
            BoardCaption("Suggested labels")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                suggestions.forEach { label ->
                    AssistChip(
                        onClick = { edit(draft.copy(labels = (draft.labelList + label).joinToString(", "))) },
                        label = { Text(label) }, modifier = Modifier.heightIn(min = 48.dp)
                            .semantics { contentDescription = "Add label $label" },
                    )
                }
            }
        }
    }
}

@Composable
private fun ReviewField(name: String, value: String, old: String? = null) {
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        BoardCaption(name)
        if (old != null && old != value) {
            Text("Previously · ${old.ifEmpty { "Empty" }}", style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(value.ifEmpty { "Empty" }, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
internal fun BoardSummary(change: BoardChange, profile: String) {
    val before = change.before
    val draft = change.draft
    Text(change.verb, style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
    Text(change.effect, style = MaterialTheme.typography.bodyMedium)
    if (before != null && before.updatedAt == null) {
        BoardCaption("This gateway provides no card version. Changes made just after the final check may overlap.")
    }
    HorizontalDivider()
    ReviewField("Board", change.board.label)
    ReviewField("Current Bot", "@$profile")
    before?.let { ReviewField("Card ID", it.id) }
    ReviewField("Title", draft.title, before?.title)
    ReviewField("Status", statusLabel(draft.status), before?.let { statusLabel(it.status) })
    if (change.operation == BoardOperation.Archive) {
        ReviewField("Visibility", if (change.restore) "Active" else "Archived",
            if (change.restore) "Archived" else "Active")
    } else if (before?.archived == true) ReviewField("Visibility", "Archived")
    ReviewField("Assigned Bot", agentLabel(draft.agent), before?.let { agentLabel(it.agent) })
    if (change.operation == BoardOperation.Create || change.operation == BoardOperation.Edit) {
        ReviewField("Priority", boardLabel(draft.priority), before?.let { boardLabel(it.priority) })
        draft.template?.let { ReviewField("Template", it.nameLabel) }
        change.chat?.let { ReviewField("Link chat with @$profile", it.title) }
        ReviewField("Labels", draft.labels, before?.labels?.joinToString(", "))
        ReviewField("Notes", draft.notes, before?.notes)
    }
}
