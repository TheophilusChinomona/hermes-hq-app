@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.offers

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key as compositionKey
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.launch

/**
 * Call once at conversation level. Pass a snapshot of all settled, visible results, in
 * chat order, rather than the subset mounted by a LazyColumn. Backgrounding closes a
 * pending review. Returning performs one read for the whole chat.
 */
@Composable
fun rememberOfferSession(
    connection: OfferConnection,
    replies: List<ReplyOffer>,
    onTasksChanged: (OfferScope) -> Unit = {},
): OfferSession {
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val active = connection.active && lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    val latest by rememberUpdatedState(connection.copy(active = active))
    val changed by rememberUpdatedState(onTasksChanged)
    val fixture = if (connection.scope.demo) connection.api else null
    val session = remember(connection.scope, fixture) { OfferSession(connection.scope, { latest }) { changed(it) } }
    DisposableEffect(session) { onDispose { session.close() } }
    LaunchedEffect(session, connection, active, replies) {
        session.setReplies(replies)
        session.invalidate()
        session.refresh()
    }
    return session
}

/**
 * Place directly below the owning assistant text. onAppendDraft returns true only after
 * applying OfferDraft.appendTo to this chat's latest editable draft. It must never send.
 */
@Composable
fun OfferCard(
    session: OfferSession,
    reply: ReplyOffer,
    onAppendDraft: (OfferDraft) -> Boolean,
    modifier: Modifier = Modifier,
    onOpen: ((OfferDestination) -> Unit)? = null,
    botName: (String) -> String = { it },
) {
    val state by session.state.collectAsState()
    val card = state.cards[reply.key] ?: return
    if (card.source != reply) return
    compositionKey(session, reply.key) {
        OfferContent(session, state, card, onAppendDraft, modifier, onOpen, botName)
    }
}

@Composable
private fun OfferContent(
    session: OfferSession,
    state: OfferSessionState,
    card: OfferCardState,
    onAppendDraft: (OfferDraft) -> Boolean,
    modifier: Modifier,
    onOpen: ((OfferDestination) -> Unit)?,
    botName: (String) -> String,
) {
    val colors = MaterialTheme.colorScheme
    val reply = card.source
    val proposal = card.item?.proposal ?: (reply as? Proposed)?.original
    val details = proposal?.details
    val busy = state.busy || state.review != null
    val saving = state.savingKey == reply.key
    val scope = rememberCoroutineScope()
    var change by remember { mutableStateOf<OfferCardState?>(null) }
    var expanded by remember { mutableStateOf(false) }
    val folded = card.status in setOf(OfferStatus.ACCEPTED, OfferStatus.DECLINED, OfferStatus.UNDONE, OfferStatus.MISSING)
    val lineCount = details?.let { it.milestones.size + it.tasks.size + it.move.size } ?: 0
    val hasExtra = details != null && (lineCount > 3 || details.tasks.any { it.notes != null } ||
        details.builtOn.isNotEmpty() || details.setup != null || folded)
    val type = when (reply.kind) {
        OfferKind.LIST -> if (details?.newList == false) "Tasks for a list" else reply.kind.heading
        OfferKind.CLOSE -> if (card.status == OfferStatus.PROPOSED) "Mark done?" else reply.kind.heading
        else -> reply.kind.heading
    }
    Surface(
        modifier.widthIn(max = 560.dp).fillMaxWidth().padding(vertical = 4.dp).testTag("offers.card"),
        color = colors.surfaceContainerLow, contentColor = colors.onSurface,
        shape = RoundedCornerShape(16.dp), border = BorderStroke(0.7.dp, colors.outlineVariant),
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    when (reply.kind) {
                        OfferKind.CLOSE -> Icons.Outlined.TaskAlt
                        OfferKind.LIST -> Icons.Outlined.Checklist
                        else -> Icons.Outlined.Flag
                    }, contentDescription = null, modifier = Modifier.size(19.dp), tint = colors.primary,
                )
                Text(type + " · " + botName(reply.scope.profile), Modifier.weight(1f),
                    style = MaterialTheme.typography.labelLarge, color = colors.primary)
                val secondary = card.actions.filter { it.isOptional() }
                if (secondary.isNotEmpty() || onOpen != null) {
                    MoreOfferActions(card, secondary, busy, onOpen) { session.review(card, it) }
                }
            }
            if (card.title != type) {
                Text(card.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium,
                    maxLines = if (expanded || !hasExtra) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis)
            }
            if (expanded || !folded) {
                Details(card, details, full = expanded || !hasExtra, botName = botName)
            }
            if (hasExtra) {
                TextButton(onClick = { expanded = !expanded }, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(if (expanded) "Show less" else "Show all details")
                }
            }
            val status = when {
                saving -> "Checking the change with Tasks…"
                state.checking -> "Checking Tasks…"
                else -> card.statusLine()
            }
            val notice = card.notice
            if (status != null || notice != null) {
                Column(Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                    verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (status != null) Text(status, style = MaterialTheme.typography.labelLarge, color = colors.primary)
                    if (notice != null) Text(notice, style = MaterialTheme.typography.bodyMedium,
                        color = if (card.status in setOf(OfferStatus.CHANGED, OfferStatus.UNCONFIRMED, OfferStatus.UNAVAILABLE))
                            colors.error else colors.onSurfaceVariant)
                }
            }
            val check = card.status in setOf(OfferStatus.UNCONFIRMED, OfferStatus.CHANGED, OfferStatus.UNAVAILABLE, OfferStatus.MISSING)
            if (card.actions.isNotEmpty() || check) {
                HorizontalDivider(Modifier.padding(top = 4.dp), color = colors.outlineVariant)
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    val actions = card.actions.filterNot { it.isOptional() }
                    actions.forEachIndexed { index, action ->
                        val tag = Modifier.heightIn(min = 48.dp).testTag("offers." + action.name.lowercase())
                        val primary = index == 0 && action in setOf(OfferAction.ACCEPT, OfferAction.MARK_DONE, OfferAction.MOVE)
                        if (primary) {
                            Button(onClick = { session.review(card, action) }, enabled = !busy, modifier = tag) {
                                Text(card.primaryLabel(action))
                            }
                        } else {
                            TextButton(onClick = { session.review(card, action) }, enabled = !busy, modifier = tag) {
                                Text(action.label)
                            }
                        }
                    }
                    if (card.canRequestChange) {
                        TextButton(onClick = { change = card }, enabled = !busy,
                            modifier = Modifier.heightIn(min = 48.dp).testTag("offers.change")) { Text("Request a change") }
                    }
                    if (check) {
                        TextButton(onClick = { scope.launch { session.refresh() } }, enabled = !busy,
                            modifier = Modifier.heightIn(min = 48.dp).testTag("offers.check")) { Text("Check status") }
                    }
                }
            }
        }
    }
    state.review?.takeIf { it.card === card }?.let { review ->
        DisposableEffect(session, review) { onDispose { session.cancel(review) } }
        ReviewDialog(review, botName, { session.cancel(review) }, { scope.launch { session.confirm(review) } })
    }
    change?.let { original ->
        val current = !busy && card.canRequestChange && original.source == card.source && original.item == card.item
        ChangeDialog(original, current = current, dismiss = { change = null }) { text ->
            session.insertChange(card, text, onAppendDraft)
        }
    }
}

private fun OfferAction.isOptional(): Boolean = this in setOf(
    OfferAction.WITHOUT_LIST, OfferAction.GOAL_ONLY, OfferAction.JUST_TASKS, OfferAction.DECLINE,
)

@Composable
private fun MoreOfferActions(
    card: OfferCardState,
    actions: List<OfferAction>,
    busy: Boolean,
    onOpen: ((OfferDestination) -> Unit)?,
    review: (OfferAction) -> Unit,
) {
    var open by remember(card) { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }, enabled = !busy, modifier = Modifier.size(48.dp)) {
            Icon(Icons.Outlined.MoreVert, contentDescription = "More actions for " + card.title)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            if (onOpen != null) {
                DropdownMenuItem(text = { Text(if (card.destination.goalId == null) "Open Tasks" else "Open goal") },
                    onClick = { open = false; onOpen(card.destination) })
            }
            actions.forEach { action ->
                DropdownMenuItem(text = { Text(action.label) }, onClick = { open = false; review(action) })
            }
        }
    }
}

@Composable
private fun Details(
    card: OfferCardState,
    details: ProposalDetails?,
    full: Boolean,
    botName: (String) -> String,
    action: OfferAction? = null,
) {
    val closure = card.source as? Closure
    if (closure != null) {
        if (closure.askedDone) Supporting("Completed at your request.")
        else closure.task.reason?.let { Supporting(it.text, full) }
        closure.task.due?.let { Supporting("Due " + whenDue(it)) }
        return
    }
    val d = details ?: return
    val movingOnly = action == OfferAction.MOVE || action == OfferAction.LEAVE
    if (!movingOnly) {
        d.summary?.let { Supporting(it, full) }
        d.why?.let { Supporting(it, full) }
        d.due?.let { Supporting("Due " + whenDue(it)) }
        d.measure?.let { Supporting("Target · " + it.words()) }
        if (full) {
            if (d.builtOn.isNotEmpty()) {
                Subhead("Built on")
                d.builtOn.forEach { Supporting(it) }
            }
            d.setup?.let { setup ->
                Subhead("Also sets")
                setup.name?.let { Supporting("Name · " + it) }
                // On a rename the gateway uses the old title as the reason when both are blank.
                val why = setup.why ?: d.title.takeIf {
                    setup.name != null && card.item?.goal?.why == null && card.status == OfferStatus.PROPOSED
                }
                why?.let { Supporting("Why · " + it) }
                setup.due?.let { Supporting("Due · " + whenDue(it)) }
                setup.measure?.let { Supporting("Target · " + it.words()) }
            }
        }
    }
    if (action == OfferAction.GOAL_ONLY || card.item?.proposal?.plan == false) return
    var left = if (full) Int.MAX_VALUE else 3
    if (!movingOnly) {
        if (d.milestones.isNotEmpty()) {
            Subhead(countItems(d.milestones.size, "milestone"))
            d.milestones.take(left).forEach {
                DetailLine(it.title, it.due?.let(::whenDue), milestone = true, added = card.status == OfferStatus.ACCEPTED)
                left--
            }
        }
        if (d.tasks.isNotEmpty()) {
            Subhead(countItems(d.tasks.size, "task"))
            d.tasks.take(left).forEach { task ->
                val owner = if (task.who == "bot") botName(task.bot ?: card.source.scope.profile) else "You"
                val milestone = task.milestone?.takeUnless {
                    action == OfferAction.JUST_TASKS || card.item?.proposal?.inGoal == false
                }?.let {
                    card.item?.goal?.milestones?.get(it)?.title ?: it
                }
                val line = listOfNotNull(owner, task.due?.let(::whenDue), milestone).joinToString(" · ")
                DetailLine(task.title, line, added = card.status == OfferStatus.ACCEPTED)
                if (full) task.notes?.let { Supporting(it) }
                left--
            }
        }
    }
    if (d.move.isNotEmpty() && action != OfferAction.WITHOUT_LIST && card.item?.proposal?.listed != false) {
        Subhead(when (card.item?.proposal?.moveState) {
            "moved" -> "Tasks moved"
            "left" -> "Tasks left in place"
            else -> if (movingOnly) "Existing tasks" else "Existing tasks to review separately"
        })
        d.move.take(left).forEach { DetailLine(it.title, null) }
    }
}

@Composable
private fun Subhead(text: String) {
    Text(text, Modifier.padding(top = 4.dp).semantics { heading() }, style = MaterialTheme.typography.labelLarge)
}

@Composable
private fun Supporting(text: String, full: Boolean = true) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = if (full) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis)
}

@Composable
private fun DetailLine(title: String, line: String?, milestone: Boolean = false, added: Boolean = false) {
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(when {
            added -> Icons.Outlined.AddCircleOutline
            milestone -> Icons.Outlined.CheckBoxOutlineBlank
            else -> Icons.Outlined.RadioButtonUnchecked
        }, contentDescription = if (added) "Added" else null,
            modifier = Modifier.padding(top = 3.dp).size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            if (line != null) Text(line, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

private fun Modifier.escape(dismiss: () -> Unit) = onPreviewKeyEvent {
    if (it.type == KeyEventType.KeyDown && it.key == Key.Escape) {
        dismiss()
        true
    } else false
}

@Composable
private fun ReviewDialog(
    review: OfferReview,
    botName: (String) -> String,
    dismiss: () -> Unit,
    confirm: () -> Unit,
) {
    val card = review.card
    val label = card.primaryLabel(review.action, confirmation = true)
    AlertDialog(
        modifier = Modifier.escape(dismiss).testTag("offers.review"),
        onDismissRequest = dismiss,
        title = { Text("$label?") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Supporting(botName(card.source.scope.profile) + " · Shared across Bots")
                Text(card.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                Text(review.effect(botName), style = MaterialTheme.typography.bodyMedium)
                Details(card, card.item?.proposal?.details, true, botName, review.action)
            }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text("Cancel") } },
        confirmButton = {
            Button(onClick = confirm, modifier = Modifier.heightIn(min = 48.dp).testTag("offers.confirm")) { Text(label) }
        },
    )
}

@Composable
private fun ChangeDialog(
    card: OfferCardState,
    current: Boolean,
    dismiss: () -> Unit,
    insert: (String) -> Boolean,
) {
    var value by remember(card) {
        val prompt = card.changePrompt()
        mutableStateOf(TextFieldValue(prompt, TextRange(prompt.length)))
    }
    val focus = remember { FocusRequester() }
    var failed by remember { mutableStateOf(false) }
    AlertDialog(
        modifier = Modifier.escape(dismiss), onDismissRequest = dismiss,
        title = { Text("Request a change") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Supporting("Insert after any text in this chat’s draft. You can edit it there before sending.")
                OutlinedTextField(value = value, onValueChange = { value = it; failed = false },
                    label = { Text("Change request") }, minLines = 3, maxLines = 8,
                    isError = value.text.length > 4096,
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("offers.request"))
                if (!current) Supporting("The chat or proposal changed. Check the latest reply before inserting.")
                else if (failed) Supporting("Couldn’t insert this text. Your edits are still here. Try again.")
                if (value.text.length > 4096) Supporting("Use 4,096 characters or fewer.")
            }
            LaunchedEffect(focus) { focus.requestFocus() }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text("Cancel") } },
        confirmButton = {
            Button(
                onClick = { if (insert(value.text)) dismiss() else failed = true },
                enabled = current && value.text.isNotBlank() && value.text.length <= 4096,
                modifier = Modifier.heightIn(min = 48.dp).testTag("offers.insert"),
            ) { Text("Insert into draft") }
        },
    )
}
