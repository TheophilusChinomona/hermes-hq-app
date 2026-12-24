@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.communications

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.Drafts
import androidx.compose.material.icons.outlined.HelpOutline
import androidx.compose.material.icons.outlined.MailOutline
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val touch = Modifier.heightIn(min = 48.dp)
private val spacing = Arrangement.spacedBy(8.dp)

/** Mount exactly once on the chat surface, outside LazyColumn. Pausing revokes every unsubmitted review. */
@Composable
fun CommunicationReviewHost(session: CommunicationSession) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val state by session.state.collectAsState()
    val scope = rememberCoroutineScope()
    DisposableEffect(lifecycle, session) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> session.activate()
                Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP -> session.deactivate()
                else -> Unit
            }
        }
        if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) session.deactivate()
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            session.deactivate()
        }
    }
    val ticket = state.review ?: return
    val cancel = { session.cancel(ticket) }
    val approve = {
        scope.launch {
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) session.confirm(ticket)
            else session.cancel(ticket)
        }
        Unit
    }
    val card = ticket.card
    val choice = ticket.choice
    val skip = choice.action == CommunicationAction.DECLINE
    AlertDialog(
        modifier = Modifier.testTag("communications.review").onPreviewKeyEvent {
            if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) { cancel(); true } else false
        },
        onDismissRequest = cancel,
        title = { Text(when {
            skip -> "Skip this draft?"
            choice.external -> "Approve this message?"
            card.kind == CommunicationKind.ASK -> "Confirm your answer?"
            else -> "Review instructions"
        }) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = spacing) {
                if (card.scope.demo) Caption("Demo only · Nothing leaves this device.")
                if (card.kind == CommunicationKind.ASK) {
                    Text(card.title, style = MaterialTheme.typography.titleSmall)
                    Text(choice.label)
                    if (choice.action == CommunicationAction.CHOICE && card.content.note.isNotEmpty()) {
                        Caption("Next step")
                        Text(card.content.note)
                    }
                }
                if (card.kind == CommunicationKind.ALERT) {
                    Text(choice.label, style = MaterialTheme.typography.titleSmall)
                    Text(card.content.title.ifEmpty { card.content.body })
                }
                if (choice.external || skip || card.kind == CommunicationKind.ALERT) Target(card)
                if (skip) Text(card.content.body)
                if (ticket.words.isNotBlank()) {
                    HorizontalDivider()
                    Text(ticket.words)
                }
                val effect = when {
                    skip -> "Tell the Bot to skip this draft."
                    choice.external -> "The Bot will be asked to send these exact words to the destination shown."
                    card.kind == CommunicationKind.ALERT -> "The Bot will be asked to handle this alert. Sending a message needs your approval."
                    else -> "This answer goes to the Bot in this chat."
                }
                Caption(effect)
            }
        },
        dismissButton = { TextButton(cancel, modifier = touch) { Text("Back") } },
        confirmButton = {
            Button(approve, modifier = touch.testTag("communications.confirm")) { Text(choice.confirmLabel) }
        },
    )
}

/** Place below an assistant bubble. Omit replyId only for a standalone list or the fictional sample. */
@Composable
fun CommunicationCards(
    session: CommunicationSession,
    replyId: String? = null,
    modifier: Modifier = Modifier,
    onOpenSource: ((CommunicationLink) -> Unit)? = null,
) {
    val state by session.state.collectAsState()
    val cards = state.cards.filter { replyId == null || it.card.replyId == replyId }
    if (cards.isEmpty()) return
    Column(modifier.widthIn(max = 560.dp).fillMaxWidth(), verticalArrangement = spacing) {
        for (row in cards) key(session, row.card.key, row.card.revision) {
            CommunicationRow(session, row, state.busy || state.review != null, onOpenSource)
        }
    }
}

@Composable
private fun CommunicationRow(
    session: CommunicationSession, row: CommunicationCardState, busy: Boolean,
    onOpenSource: ((CommunicationLink) -> Unit)?,
) {
    val card = row.card
    val content = card.content
    val colors = MaterialTheme.colorScheme
    val deadline = card.expiresAtMillis
    LaunchedEffect(session, deadline) {
        if (deadline != null) {
            val left = deadline - System.currentTimeMillis()
            if (left > 0) delay(left)
            session.recheck()
        }
    }
    val folded = row.status in setOf(CommunicationStatus.REPLACED, CommunicationStatus.DISMISSED,
        CommunicationStatus.ACCEPTED, CommunicationStatus.DECLINED, CommunicationStatus.EARLIER,
        CommunicationStatus.EXPIRED)
    var expanded by remember(folded) { mutableStateOf(false) }
    val title = when (card.kind) {
        CommunicationKind.DRAFT -> card.title
        CommunicationKind.ASK -> joined("Your choice", card.service)
        CommunicationKind.ALERT -> joined(card.service, content.workspace, content.badge)
    }
    val icon = when {
        row.status == CommunicationStatus.ACCEPTED -> Icons.Outlined.CheckCircle
        card.kind == CommunicationKind.DRAFT -> Icons.Outlined.Drafts
        card.kind == CommunicationKind.ASK -> Icons.Outlined.HelpOutline
        card.service.contains("calendar", true) -> Icons.Outlined.CalendarToday
        card.service.lowercase() in setOf("github", "gitlab", "linear", "jira") -> Icons.Outlined.Code
        card.service.lowercase() in setOf("gmail", "email", "mail", "outlook") -> Icons.Outlined.MailOutline
        card.service.lowercase() in setOf("slack", "discord", "teams", "signal", "imessage", "messages") ->
            Icons.Outlined.ChatBubbleOutline
        content.severity.lowercase() in setOf("critical", "urgent", "warning") -> Icons.Outlined.WarningAmber
        else -> Icons.Outlined.NotificationsNone
    }
    if (content.before.isNotEmpty()) Text(content.before)
    Surface(
        modifier = Modifier.fillMaxWidth().semantics { isTraversalGroup = true }
            .testTag("communications." + card.kind.name.lowercase() + "." + card.key),
        color = colors.surfaceContainerLow, shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = spacing) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = spacing) {
                Icon(icon, null, Modifier.size(21.dp), tint = colors.primary)
                Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
            }
            if (folded) {
                val summary = when (card.kind) {
                    CommunicationKind.DRAFT -> card.destination?.to.orEmpty()
                    else -> card.title.ifEmpty { content.body }
                }
                if (summary.isNotEmpty()) Text(summary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                StatusLine(row)
                Disclosure(if (expanded) "Show less" else "Show details", expanded) { expanded = !expanded }
            }
            if (!folded || expanded) {
                Details(row, onOpenSource)
                if (!folded) StatusLine(row)
                if (row.choices.isNotEmpty() || row.canDismiss) {
                    HorizontalDivider()
                    Controls(session, row, busy)
                }
            }
        }
    }
    if (content.after.isNotEmpty()) Text(content.after)
}

@Composable
private fun Details(row: CommunicationCardState, onOpenSource: ((CommunicationLink) -> Unit)?) {
    val card = row.card
    val content = card.content
    val source = joined(content.from, content.place, content.whenText)
    if (source.isNotEmpty()) Caption(source)
    if (content.severity.isNotBlank()) Text(content.severity, style = MaterialTheme.typography.labelLarge,
        color = if (content.severity.lowercase() in setOf("critical", "warning", "urgent", "failed"))
            MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
    if (card.kind == CommunicationKind.DRAFT) Target(card)
    else if (card.title.isNotEmpty()) Text(card.title, style = MaterialTheme.typography.titleMedium)
    var showOriginal by remember(card.revision) { mutableStateOf(false) }
    val amended = row.localAmendment?.takeIf { row.selection == null && row.status != CommunicationStatus.REPLACED }
    if (amended != null) {
        Caption("Edited on this device")
        Body(amended)
    } else if (content.body.isNotEmpty() && !(showOriginal && content.original == content.body)) Body(content.body)
    if (content.original.isNotEmpty()) {
        Disclosure(if (showOriginal) "Hide original" else "Show original", showOriginal) { showOriginal = !showOriginal }
        if (showOriginal) Text(content.original)
    }
    if (row.status == CommunicationStatus.REPLACED && row.localAmendment != null) {
        Caption("Your unsent changes")
        Body(row.localAmendment)
    }
    if (content.note.isNotEmpty()) {
        Caption(if (card.kind == CommunicationKind.ASK) "Next step" else "Bot note")
        Text(content.note, style = MaterialTheme.typography.bodyMedium)
    }
    content.facts.forEach { Caption(it) }
    content.attachments.forEach { Caption("Attachment · $it") }
    if (content.reactions.isNotEmpty()) Caption("Reactions · " + content.reactions.joinToString("  "))
    if (content.thread.isNotEmpty()) {
        var open by remember { mutableStateOf(false) }
        val count = content.thread.size
        Disclosure(if (open) "Hide conversation" else "Show conversation ($count)", open) { open = !open }
        if (open) for (line in content.thread) {
            val author = joined(line.from, line.whenText)
            if (author.isNotEmpty()) Caption(author)
            Body(line.body)
        }
    }
    content.link?.let { link ->
        if (onOpenSource == null || card.scope.demo) Caption("Source · " + link.host)
        else TextButton({ onOpenSource(link) }, touch) { Text("Open " + link.host) }
    }
    val answer = row.receipt?.reviewedBody.orEmpty()
    if (answer.isNotBlank() && answer != content.body) {
        Caption(if (card.kind == CommunicationKind.DRAFT) "Reviewed message" else "Your response")
        Body(answer)
    }
}

@Composable
private fun Body(text: String) {
    var full by remember(text) { mutableStateOf(false) }
    var clipped by remember(text) { mutableStateOf(false) }
    Text(text, style = MaterialTheme.typography.bodyLarge, maxLines = if (full) Int.MAX_VALUE else 8,
        overflow = TextOverflow.Ellipsis, onTextLayout = { if (!full) clipped = it.hasVisualOverflow })
    if (clipped || full) Disclosure(if (full) "Show less" else "Show all", full) { full = !full }
}

@Composable
private fun Target(card: CommunicationCard) {
    val destination = card.destination ?: return
    if (card.kind == CommunicationKind.ALERT) {
        Text(destination.alertLabel, style = MaterialTheme.typography.titleSmall)
    } else for ((label, value) in destination.fields) {
        Text("$label · $value", style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun Caption(value: String) {
    Text(value, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun Disclosure(label: String, expanded: Boolean, click: () -> Unit) {
    TextButton(click, modifier = touch.semantics { stateDescription = if (expanded) "Expanded" else "Collapsed" }) {
        Text(label)
    }
}

@Composable
private fun StatusLine(row: CommunicationCardState) {
    val chosen = if (row.status == CommunicationStatus.ACCEPTED && row.card.kind == CommunicationKind.ASK) {
        row.card.options.firstOrNull { it.verb == row.receipt?.verb && it.action != CommunicationAction.OTHER }
    } else null
    val label = chosen?.let { "You chose “" + bareChoice(it.label) + "”" } ?: row.receipt?.label ?: row.notice ?: when (row.status) {
        CommunicationStatus.REPLACED -> "Replaced by a newer draft"
        CommunicationStatus.EXPIRED -> "Expired"
        CommunicationStatus.EARLIER -> "Earlier request · Ask the Bot to confirm it’s still current."
        CommunicationStatus.AMBIGUOUS -> "This result isn’t unique. Ask for a fresh card."
        CommunicationStatus.DISMISSED -> if (row.card.kind == CommunicationKind.ASK) "Dismissed" else "Discarded on this device"
        CommunicationStatus.CHECKING -> "Checking the latest request…"
        else -> return
    }
    val warning = row.status == CommunicationStatus.UNCONFIRMED || row.status == CommunicationStatus.REFUSED
    Text(label, Modifier.testTag("communications.status").semantics { liveRegion = LiveRegionMode.Polite },
        color = if (warning) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelLarge)
    if (row.status == CommunicationStatus.UNCONFIRMED) Caption("Check delivery in the original chat before taking another action.")
}

@Composable
private fun Controls(session: CommunicationSession, row: CommunicationCardState, busy: Boolean) {
    val card = row.card
    val selectedChoice = row.selection
    val input = remember { FocusRequester() }
    val triggers = remember(card) { card.options.associateWith { FocusRequester() } }
    var focusInput by remember { mutableStateOf(false) }
    var returnTo by remember { mutableStateOf<CommunicationChoice?>(null) }
    var focused by remember { mutableStateOf(false) }
    fun back() {
        returnTo = selectedChoice
        session.back(card)
    }
    BackHandler(enabled = focused && selectedChoice != null && !busy) { back() }
    LaunchedEffect(focusInput, selectedChoice, returnTo) {
        if (focusInput && selectedChoice?.field != null) {
            input.requestFocus()
            focusInput = false
        }
        if (selectedChoice == null && returnTo != null) {
            returnTo?.let { triggers[it]?.requestFocus() }
            returnTo = null
        }
    }
    Column(Modifier.fillMaxWidth().onFocusChanged { focused = it.hasFocus }.focusGroup().onPreviewKeyEvent {
        if (!busy && selectedChoice != null && it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
            back()
            true
        } else false
    }, verticalArrangement = spacing) {
        FlowRow(horizontalArrangement = spacing, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (option in row.choices) {
                val caption = if (option.recommended) bareChoice(option.label) + " · Recommended" else option.label
                val picked = option === selectedChoice
                OutlinedButton(
                    onClick = {
                        if (session.select(card, option)) {
                            if (option.field == null && option.action == CommunicationAction.DECLINE) session.review(card)
                            else focusInput = option.field != null
                        }
                    },
                    modifier = touch.focusRequester(triggers.getValue(option)).semantics { selected = picked }
                        .testTag("communications.choice." + option.verb.replace(' ', '-')),
                    enabled = !busy,
                    border = BorderStroke(if (picked) 2.dp else 1.dp,
                        if (picked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline),
                ) { Text(caption) }
            }
            if (row.canDismiss) {
                TextButton({ session.dismiss(card) }, modifier = touch, enabled = !busy) {
                    Text(if (card.kind == CommunicationKind.ASK) "Dismiss" else "Discard older draft")
                }
            }
        }
        if (card.content.why.isNotEmpty() && row.choices.any { it.recommended }) Caption(card.content.why)
        if (selectedChoice == null || selectedChoice !in row.choices) return@Column
        if (selectedChoice.action == CommunicationAction.PREPARED_REPLY || card.kind == CommunicationKind.ALERT) Target(card)
        if (selectedChoice.field != null) {
            key(selectedChoice) {
                OutlinedTextField(
                    value = row.entry, onValueChange = { session.edit(card, selectedChoice, it) },
                    label = { Text(selectedChoice.field) }, minLines = 3, maxLines = 8, enabled = !busy,
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Default),
                    modifier = Modifier.fillMaxWidth().focusRequester(input).testTag("communications.entry"),
                    isError = row.inputError,
                )
            }
            if (row.inputError) {
                Text("Remove private or unsupported text and keep the answer within 20,000 characters.",
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = MaterialTheme.colorScheme.error)
            }
            if ((row.inputError || row.entry != selectedChoice.initial) && selectedChoice.initial.isNotBlank()) {
                TextButton({ session.edit(card, selectedChoice, selectedChoice.initial) }, touch, enabled = !busy) {
                    Text("Restore original")
                }
            }
        }
        FlowRow(horizontalArrangement = spacing, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton({ back() }, modifier = touch, enabled = !busy) { Text("Back") }
            Button({ session.review(card) }, modifier = touch.testTag("communications.openReview"),
                enabled = !busy && row.canReview) {
                Text(if (row.status == CommunicationStatus.REFUSED) "Review again" else "Review")
            }
        }
    }
}
