package com.hqbot.android.compare

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

internal class ComparisonSender(
    val bot: String,
    val destination: String,
    val excludedHosts: Set<String>,
    val submit: (Proposal, ComparisonAction, Boolean) -> Boolean,
)

internal val LocalComparisonSender = compositionLocalOf<ComparisonSender?> { null }

// A card can outlive a review. A dialog abandoned in the foreground must be reopened.
internal const val REVIEW_LIFETIME_MS = 5 * 60_000L
internal fun freshComparisonReview(start: Long, now: Long) = start > 0 && now >= start && now - start < REVIEW_LIFETIME_MS

/** A review cannot move to a new composition's gateway, or be restored after backgrounding.
 * Confirmation is consumed even when the host refuses the submission. */
internal class DirectReview(
    val proposal: Proposal,
    val action: ComparisonAction,
    private val sender: ComparisonSender?,
    private val session: ComparisonSession,
    private val openedAt: Long = System.currentTimeMillis(),
) {
    val deadline get() = openedAt + REVIEW_LIFETIME_MS
    private var used = false
    val demo get() = session.demo
    val bot get() = sender?.bot ?: "Sample Bot"
    val destination get() = sender?.destination.orEmpty()
    val reviewLabel get() = when {
        demo -> "Try a sample decision"
        proposal.ask == Ask.ORDER -> "Review payment"
        proposal.ask == Ask.CANCEL -> "Review order decline"
        else -> "Review and send to $bot"
    }

    fun current(active: ComparisonSender?, now: Long): Boolean =
        !used && freshComparisonReview(openedAt, now) && session.canAct && sender === active &&
            (sender == null) == demo && session.read().canConfirm(proposal, now) && proposal.action() == action

    fun confirm(active: ComparisonSender?, openProvider: Boolean, now: Long): Boolean {
        if (!current(active, now) || openProvider != (action.approval != null)) return false
        used = true
        if (demo) return session.practice(proposal, action, now)
        val target = sender ?: return false
        return session.read().send(proposal, action, now) { target.submit(proposal, action, openProvider) }
    }
}

@Composable
internal fun ConfirmComparison(review: DirectReview, dismiss: () -> Unit) {
    val choice = review.proposal
    val action = review.action
    val item = choice.card.content.items.single { it.id == choice.itemId }
    val order = (item.kind as? Kind.Order)?.summary
    val provider = action.approval
    val sender = LocalComparisonSender.current
    var consumed by remember(review) { mutableStateOf(false) }
    var optedIn by remember(review) { mutableStateOf(false) }
    val valid = !consumed && review.current(sender, comparisonNow(choice.card, review.deadline))
    AlertDialog(
        modifier = Modifier.testTag("comparison.confirm").onPreviewKeyEvent {
            if (it.key == Key.Escape && it.type == KeyEventType.KeyUp) { dismiss(); true } else false
        },
        onDismissRequest = dismiss,
        title = { Heading(if (valid) review.reviewLabel else "Review again") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (!valid) {
                    Secondary("Nothing was sent. Reopen the latest card when the chat is ready.", announce = true)
                    return@Column
                }
                if (review.demo) Text("Sample only. Nothing will be sent, charged or opened.")
                else Secondary(joined(review.bot, review.destination))
                val followUp = choice.ask == Ask.FOLLOW_UP
                Text(if (followUp) comparisonTitle(choice.card.route) else item.title, style = MaterialTheme.typography.titleMedium)
                if (followUp) {
                    Secondary(choice.card.content.context)
                } else if (order != null) {
                    for (line in order.lines) {
                        Text(joined("${line.quantity} × ${line.title}", line.amount?.let(item.quote::exact).orEmpty()))
                        Secondary(line.detail)
                        for (option in line.options) FactRow(option.label, option.text)
                    }
                    for (charge in order.charges) FactRow(charge.label, item.quote.exact(charge.amount))
                    Text("Total · " + item.quote.amount?.let(item.quote::exact), style = MaterialTheme.typography.titleLarge)
                    FactRow("Expected arrival", order.arrives)
                } else {
                    Secondary(joined(item.description, item.priceLabel, choice.card.content.context))
                    (item.kind as? Kind.Product)?.options?.forEach { FactRow(it.label, it.text) }
                    choice.confirmedPrevious?.let { Secondary("Replaces ${joined(it.title, it.description)}.") }
                }
                Text(action.detail)
                HorizontalDivider()
                Text(if (review.demo) "Sample message" else "Message to ${review.bot}", style = MaterialTheme.typography.labelLarge)
                Text(action.message, Modifier.testTag("comparison.exactMessage"))
                Secondary("Your draft and attachments stay in the composer.")
                if (provider != null) {
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("comparison.openProvider")
                            .toggleable(optedIn, role = Role.Checkbox, onValueChange = { optedIn = it }),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(optedIn, onCheckedChange = null, modifier = Modifier.padding(end = 12.dp))
                        Text(if (review.demo) "Simulate opening ${provider.provider}"
                            else "Open ${provider.destination} after the Bot accepts this request")
                    }
                }
            }
        },
        confirmButton = {
            if (valid) Button(
                enabled = provider == null || optedIn,
                onClick = {
                    if (!consumed && (provider == null || optedIn)) {
                        consumed = true
                        if (review.confirm(sender, optedIn, System.currentTimeMillis())) dismiss()
                    }
                },
                modifier = Modifier.heightIn(min = 48.dp).testTag("comparison.confirmSend"),
            ) { Text(if (review.demo) "Try it" else action.label) }
        },
        dismissButton = { TextButton(dismiss) { Text(if (valid) "Cancel" else "Close") } },
    )
}
