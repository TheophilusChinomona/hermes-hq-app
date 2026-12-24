package com.hqbot.android.compare

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.delay

internal fun comparisonTitle(route: String): String = when (route) {
    ComparisonRoutes.SHOPPING -> "Products"
    ComparisonRoutes.FLIGHTS -> "Flights"
    ComparisonRoutes.HOTELS -> "Hotels"
    ComparisonRoutes.ORDERS -> "Order review"
    ComparisonRoutes.PAYMENTS -> "Shopping & Payments"
    else -> error("Unexpected comparison route")
}

@Composable
internal fun Heading(title: String, large: Boolean = false) {
    Text(
        title, Modifier.semantics { heading() },
        style = if (large) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.titleMedium,
    )
}

@Composable
internal fun Secondary(words: String, announce: Boolean = false) {
    if (words.isNotBlank()) {
        Text(
            words,
            if (announce) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
internal fun Group(title: String, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Heading(title)
            content()
        }
    }
}

@Composable
internal fun ComparisonOverlay(
    title: String,
    close: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            modifier = Modifier
                .widthIn(max = 760.dp).fillMaxWidth(0.95f).fillMaxHeight(0.93f)
                .semantics { paneTitle = title }
                .onKeyEvent { event ->
                    if (event.key == Key.Escape && event.type == KeyEventType.KeyUp) {
                        close()
                        true
                    } else false
                },
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surface,
        ) {
            Column(Modifier.imePadding()) {
                Row(
                    Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                    IconButton(onClick = close, modifier = Modifier.testTag("comparison.close")) {
                        Icon(Icons.Outlined.Close, "Close $title")
                    }
                }
                HorizontalDivider()
                content()
            }
        }
    }
}

@Composable
internal fun DraftReviewDialog(
    title: String,
    text: String,
    demo: Boolean,
    dismiss: () -> Unit,
    context: String = "",
    switch: Boolean = false,
    direct: DirectReview? = null,
    confirm: () -> Boolean,
) {
    var consumed by remember { mutableStateOf(false) }
    var stale by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<DirectReview?>(null) }
    val request = selected
    if (request != null) {
        ConfirmComparison(request, dismiss)
        return
    }
    AlertDialog(
        onDismissRequest = dismiss,
        modifier = Modifier.testTag("comparison.review"),
        title = { Heading(if (stale) "Review again" else title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (stale) {
                    Secondary("Nothing was added. Check your draft and reopen the latest card to review the choice.", announce = true)
                } else {
                    Secondary(context)
                    Text(localDraft(demo, text))
                    Secondary("Only the draft changes. You decide whether to send it.")
                    if (direct != null) {
                        HorizontalDivider()
                        Secondary(if (direct.demo) "Try the action without changing your draft."
                            else "You can also review a separate message to send now.")
                        OutlinedButton({ selected = direct }, Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("comparison.direct")) {
                            Text(direct.reviewLabel)
                        }
                    }
                }
            }
        },
        confirmButton = {
            if (!stale) {
                Button(
                    modifier = Modifier.testTag("comparison.addDraft"),
                    enabled = !consumed,
                    onClick = {
                        if (!consumed) {
                            consumed = true
                            if (confirm()) dismiss() else stale = true
                        }
                    },
                ) { Text(if (switch) "Draft switch request" else "Add to draft") }
            }
        },
        dismissButton = {
            TextButton(onClick = dismiss) { Text(if (stale) "Close" else "Cancel") }
        },
    )
}

@Composable
internal fun comparisonNow(card: ComparisonCard, reviewDeadline: Long? = null): Long {
    val deadline = listOfNotNull(card.expiresAtMillis, reviewDeadline).minOrNull()
    var now by remember(card, deadline) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(card, deadline) {
        if (deadline != null && deadline > now) {
            delay((deadline - System.currentTimeMillis()).coerceAtLeast(1L))
            now = System.currentTimeMillis()
        }
    }
    return now
}

@Composable
internal fun CardActions(
    session: ComparisonSession,
    card: ComparisonCard,
    item: Choice,
    onDraft: (String) -> Boolean,
    primaryOnly: Boolean = false,
) {
    val now = comparisonNow(card)
    val book = session.read()
    val actions = book.actions(card, item, now)
    val previous = book.previous(card)
    if (item.kind is Kind.Order) {
        val status = book.orderStatus(card, now)
        Text(
            book.orderWords(card, now, session.practiced(card)),
            Modifier.testTag("orders.status").semantics { liveRegion = LiveRegionMode.Polite },
            color = if (status == OrderStatus.INCONSISTENT) MaterialTheme.colorScheme.error
                else MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium,
        )
    } else if (card.running) {
        Secondary("Waiting for the comparison to finish.")
    } else if (card.expiresAtMillis?.let { now >= it } == true) {
        Secondary("This quote expired. Ask for updated options in chat.")
    } else if (item.kind is Kind.Product && item.kind.stock == Stock.UNKNOWN) {
        Secondary("Check availability with the Bot before starting a request.")
    }
    Secondary(book.receipt(card, item, now, session.demo), announce = true)
    if (session.practiced(card)) {
        Secondary("Sample decision only. Nothing was sent or opened.", announce = true)
        TextButton(session::resetPractice, Modifier.heightIn(min = 48.dp).testTag("comparison.resetSample")) {
            Text("Reset sample decisions")
        }
    }
    for ((index, ask) in actions.withIndex()) {
        if (primaryOnly && index > 0) break
        val switch = ask == Ask.BOOK && previous != null
        val label = if (switch) {
            if (item.kind is Kind.Flight) "Request this flight instead" else "Request this hotel instead"
        } else ask.label
        RequestButton(session, card, item, ask, label, onDraft, primary = index == 0)
    }
}

@Composable
internal fun Suggestions(session: ComparisonSession, card: ComparisonCard, onDraft: (String) -> Boolean) {
    val book = session.read()
    if (session.practicedFollowUp(card)) {
        Secondary("Sample question reviewed. Nothing was sent.", announce = true)
        TextButton(session::resetPractice, Modifier.heightIn(min = 48.dp).testTag("comparison.resetSample")) {
            Text("Reset sample decisions")
        }
    }
    if (!book.showSuggestions(card) || card.running) return
    val now = comparisonNow(card)
    val item = card.content.items.first()
    card.content.followUps.forEachIndexed { index, text ->
        if (book.propose(card, item.id, Ask.FOLLOW_UP, now, index) != null) {
            RequestButton(session, card, item, Ask.FOLLOW_UP, text, onDraft, primary = false, followUp = index)
        }
    }
}

@Composable
private fun RequestButton(
    session: ComparisonSession,
    card: ComparisonCard,
    item: Choice,
    ask: Ask,
    label: String,
    onDraft: (String) -> Boolean,
    primary: Boolean,
    followUp: Int = -1,
) {
    var pending by remember(session, card, item.id, ask, followUp) { mutableStateOf<Proposal?>(null) }
    var stale by remember(session, card, item.id, ask, followUp) { mutableStateOf(false) }
    val onClick: () -> Unit = {
        pending = session.read().propose(card, item.id, ask, System.currentTimeMillis(), followUp)
        stale = pending == null
    }
    val id = if (ask == Ask.FOLLOW_UP) "suggestion.$followUp" else ask.name.lowercase()
    val modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("${card.route}.$id")
    if (primary) Button(onClick = onClick, modifier = modifier) { Text(label) }
    else OutlinedButton(onClick = onClick, modifier = modifier) { Text(label) }
    if (stale) Secondary("This request is no longer available. Review the latest card.", announce = true)

    pending?.let { proposal ->
        val previous = proposal.previous
        val context = when {
            previous != null -> "Earlier choice\n${previous.title} · ${previous.description}\n\n" +
                "New choice\n${item.title} · ${item.description}"
            ask == Ask.FOLLOW_UP -> label
            else -> joined(item.title, item.priceLabel)
        }
        val sender = LocalComparisonSender.current
        val review = remember(sender, session, proposal) {
            val eligible = session.demo && sender == null || sender != null && !session.demo &&
                (ask == Ask.FOLLOW_UP || item.kind is Kind.Order || item.listing?.messageLine(sender.excludedHosts) != null)
            if (!eligible || !session.canAct || !session.read().canConfirm(proposal, System.currentTimeMillis())) null
            else proposal.action()?.let { DirectReview(proposal, it, sender, session) }
        }
        DraftReviewDialog(
            direct = review,
            title = proposal.heading, text = proposal.text, demo = session.demo,
            dismiss = { pending = null }, context = context, switch = previous != null,
        ) { session.accept(proposal, System.currentTimeMillis(), onDraft) }
    }
}
