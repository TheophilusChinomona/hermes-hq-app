package com.hqbot.android.groups

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

@Composable
internal fun SendReview(h: GroupHub, view: GroupView, delivery: Delivery, retry: Boolean) {
    val r = view.room
    val holds = if (r.hosted) emptySet() else holdsAfter(r, view.holds, delivery.routing)
    val targets = addressed(if (r.hosted) delivery.text else delivery.routing, r.members).filter {
        if (r.hosted) it.available else it.canDrive && it.id !in holds
    }
    val names = targets.joinToString(", ") { it.caption }
    val issue = runCatching { verifyDelivery(view, delivery) }.exceptionOrNull()?.groupWords()
    val reply = view.entries.firstOrNull { it.key == delivery.reply }
    GroupForm(h, if (retry) "Retry this message?" else "Review message", if (retry) "Retry" else "Send",
        enabled = issue == null && h.writable && if (retry) h.book.outbox == delivery else h.book.outbox == null,
        tag = "groups.send", onSubmit = { h.send(view, delivery) }) {
        Text(r.name, style = MaterialTheme.typography.titleMedium)
        Detail("${r.source} · ${r.members.size} Bots")
        Detail("Everyone in the group can read this message. Mentions guide who replies.")
        if (retry) Detail("This uses the original message ID. Check the group first. A reply may already be on its way.", danger = true)
        if (reply != null) Detail("Reply to ${reply.speaker(r)} · ${reply.displayText}", 3)
        else Detail("New thread")
        if (!r.hosted && com.hqbot.android.ChatMemo.read(delivery.text) != null) {
            Detail("The recording stays in this gateway’s Files. Each Bot receives the transcript and your typed message. Only typed mentions guide replies.")
        }
        SelectionContainer { Text(delivery.preview) }
        HorizontalDivider()
        Caption(if (r.hosted) "Eligible Bots" else "Asked this round")
        Text(names.ifEmpty { "None · Post without asking a Bot to reply" })
        if (r.hosted) {
            Detail("Hermes manages the discussion. ${routingLabel(view.context.routing)}" +
                if (view.context.routing == "lead") " · " + r.titleFor(view.context.lead) else "")
        } else {
            Detail("This device asks each listed Bot once, in order, while this group stays open. Further rounds need review.")
            if (holds.isNotEmpty()) Detail("Paused · " + holds.joinToString(", ") { r.titleFor(it) })
        }
        if (issue != null) Detail(issue, danger = true)
    }
}

@Composable
private fun StatusRow(title: String, action: String = "", enabled: Boolean = true, tag: String = "", click: () -> Unit = {}) {
    Surface(Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 6.dp).heightIn(min = 42.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Detail(title, 3, modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }.padding(vertical = 5.dp))
            if (action.isNotEmpty()) TextButton(onClick = click, enabled = enabled, modifier = Modifier
                .widthIn(max = 142.dp).then(if (tag.isBlank()) Modifier else Modifier.testTag(tag))) { Text(action) }
        }
    }
}

@Composable
internal fun DiscussionStatus(h: GroupHub, view: GroupView) {
    val r = view.room
    val book = h.book
    val plan = book.plan
    val turn = book.waiting
    val delivery = book.outbox
    val live = view.live.joinToString(" · ") { (who, what) -> "${r.titleFor(who)} $what" }
    when {
        h.busy -> StatusRow(live.ifBlank { if (h.interruptible) "Preparing replies…" else "Working…" })
        h.stale -> if (h.issue.isBlank()) StatusRow(if (h.reading) "Checking group…" else "Refresh to review this group.",
            if (h.reading) "" else "Refresh") { h.refresh() }
        !h.stored -> StatusRow("This device couldn’t open the local draft.", "Refresh") { h.refresh() }
        delivery != null -> StatusRow("Message delivery is unconfirmed.", "Check delivery", h.usable, "groups.receipt") {
            h.open { DeliveryReview(h, view, book, delivery) }
        }
        view.requests.isNotEmpty() -> {
            val first = view.requests.first()
            val summary = if (view.requests.size == 1) "${r.titleFor(first.member)} · ${requestName(first)}"
                else "${view.requests.size} requests need review"
            StatusRow(summary, "Review", h.usable, "groups.requests") {
                h.open { RequestReview(h, view) }
            }
        }
        turn != null -> StatusRow(view.error.ifBlank {
            if (view.unknownRequests) "This request needs a different client." else "Check ${r.titleFor(turn.member)}’s reply."
        }, "Check reply", h.usable, "groups.check") { h.open { TurnReview(h, view, book, turn) } }
        plan != null -> StatusRow("Round ${plan.round + 1} · ${plan.queue.size} Bots ready", "Review round",
            h.usable, "groups.round") { h.open { RoundReview(h, view, book, plan) } }
        view.unknownRequests -> StatusRow("A request can’t be verified here. Check the original gateway.", "Refresh") { h.refresh() }
        view.working || view.blocked -> StatusRow(live.ifBlank {
            if (view.blocked) view.error.ifBlank { "Waiting for Hermes" } else "Bots are replying…"
        }, "Activity") { h.pane = GroupPane.Activity }
        view.paused.isNotEmpty() -> StatusRow("The discussion reached its round limit.",
            if (view.allows("groups.continue")) "Continue" else "Activity", h.usable, "groups.continue") {
            if (!view.allows("groups.continue")) h.pane = GroupPane.Activity
            else h.open {
                GroupForm(h, "Continue discussion?", "Continue", enabled = h.writable, onSubmit = { h.resume(view) }) {
                    Text(r.name)
                    Detail("Ask Hermes to continue the paused discussion with the current group.")
                    Detail(r.members.joinToString(", ") { it.caption })
                }
            }
        }
        !view.writable -> StatusRow(if (r.revision == null) NO_REVISION else READ_ONLY)
        !view.maySend -> StatusRow(view.error.ifEmpty { "Sending isn’t available on this connection." })
        view.holds.isNotEmpty() -> StatusRow("Paused · " + view.holds.joinToString(", ") { r.titleFor(it) },
            "Resume", h.usable, "groups.resume") {
            h.open { ResumeDraft(h, view, book) }
        }
        view.error.isNotBlank() -> StatusRow(view.error, "Activity") { h.pane = GroupPane.Activity }
    }
}

@Composable
private fun ResumeDraft(h: GroupHub, view: GroupView, book: RoomBook) {
    val held = view.room.members.filter { it.id in view.holds && it.canDrive }
    val latest = view.entries.lastOrNull { it.threadKey == book.holdThread }
    val prompt = held.joinToString(" ") { it.tag } + " resume"
    GroupForm(h, "Resume paused Bots", "Add to draft",
        enabled = h.writable && held.isNotEmpty() && h.field.text.length + prompt.length + 2 <= 64_000,
        onSubmit = {
            if (latest != null && !h.draft.present) h.replyTo(latest)
            h.insert(prompt)
            h.dismiss()
        }) {
        Detail("Mentioning a paused Bot releases its pause when you send. Review the message in your draft first.")
        Text(prompt)
    }
}

@Composable
private fun ForgetReview(h: GroupHub, view: GroupView, book: RoomBook) {
    GroupForm(h, "Stop tracking here?", "Stop tracking", danger = true, onSubmit = { h.endTracking(view, book) }) {
        Text(view.room.name)
        Detail("This clears the local receipt and ends the remaining round on this device. It won’t undo a message or stop a Bot on the gateway. Check the group before sending again.")
        if (book.outbox != null) SelectionContainer { Text(book.outbox.preview) }
    }
}

@Composable
private fun DeliveryReview(h: GroupHub, view: GroupView, book: RoomBook, posted: Delivery) {
    val valid = runCatching { verifyDelivery(view, posted) }.isSuccess
    GroupForm(h, "Check delivery", "Check history", enabled = h.stored, onSubmit = { h.checkDelivery(view, posted) }) {
        Text(view.room.name, style = MaterialTheme.typography.titleMedium)
        Detail("Look for the original receipt in the group history. Checking won’t resend the message.")
        SelectionContainer { Text(posted.preview) }
        if (valid && h.writable) OutlinedButton(onClick = { h.open { SendReview(h, view, posted, retry = true) } }) {
            Text("Review retry")
        } else Detail("This message can’t be retried after the group or thread changed.")
        TextButton(onClick = { h.open { ForgetReview(h, view, book) } }) { Text("Stop tracking here…") }
    }
}

@Composable
private fun TurnReview(h: GroupHub, view: GroupView, book: RoomBook, turn: MemberTurn) {
    val stable = view.room.identity == turn.identity
    GroupForm(h, "Check reply", "Check reply", enabled = stable && h.writable, tag = "groups.check.confirm",
        onSubmit = { h.checkTurn(view) }) {
        Text(view.room.titleFor(turn.member), style = MaterialTheme.typography.titleMedium)
        Detail(if (!stable) TURN_CHANGED else if (turn.stopped) "Check whether the original turn has stopped."
            else "Check the exact member session. If the reply is ready, share it in this group. No other Bot will be asked.")
        if (view.unknownRequests) Detail("The request can’t be answered here. Open the original gateway to review it.")
        TextButton(onClick = { h.open { ForgetReview(h, view, book) } }) { Text("Stop tracking here…") }
    }
}

@Composable
private fun RoundReview(h: GroupHub, view: GroupView, book: RoomBook, plan: RoundPlan) {
    val valid = view.room.identity == plan.identity && plan.queue.isNotEmpty() && plan.posted < 10 &&
        view.entries.lastOrNull { it.threadKey == plan.thread && it.user }?.id == plan.entry
    GroupForm(h, "Review round ${plan.round + 1}", "Ask Bots", enabled = h.writable && valid,
        tag = "groups.round.confirm", onSubmit = { h.continuePlan(view, plan) }) {
        Text(view.room.name, style = MaterialTheme.typography.titleMedium)
        Detail("Ask these Bots once, in order, while this group stays open. This discussion ends after three rounds or ten replies.")
        Text(plan.queue.joinToString(", ") { view.room.titleFor(it) })
        val latest = view.entries.lastOrNull { it.threadKey == plan.thread }
        if (latest != null) {
            Caption(latest.speaker(view.room))
            SelectionContainer { Text(latest.displayText) }
        }
        if (!valid) Detail(CHANGED, danger = true)
        OutlinedButton(onClick = { h.endTracking(view, book) }, enabled = h.usable) { Text("Finish discussion") }
    }
}

private fun requestName(item: Decision) = when (item.kind) {
    "approval" -> "Approval required"
    "clarify" -> "Question"
    "retry" -> "Retry a failed reply"
    "discard" -> "Discard a failed reply"
    else -> "Request"
}

@Composable
private fun RequestReview(h: GroupHub, view: GroupView) {
    var index by remember { mutableIntStateOf(0) }
    val item = view.requests[index]
    key(index, item.fingerprint) {
        var answer by remember { mutableStateOf("") }
        val allowed = h.writable && !view.unknownRequests && view.allows(item.method) &&
            (view.room.member(item.member) != null || item.kind == "retry" && item.task == "prepare:${view.room.id}")
        val expired by produceState(false, item.expires) {
            item.expires?.let { deadline ->
                delay((deadline - System.currentTimeMillis()).coerceAtLeast(0L))
                value = true
            }
        }
        val approval = item.kind == "approval"
        val choices = if (approval) listOf("deny", "once").filter { item.permits(it) } else item.choices
        val choice = if (item.kind in setOf("retry", "discard")) item.kind else answer
        val submit = when (choice) {
            "retry" -> "Retry reply"
            "discard" -> "Discard reply"
            "once" -> if (approval) "Allow once" else "Send answer"
            "deny" -> if (approval) "Deny" else "Send answer"
            else -> if (approval) "Confirm" else "Send answer"
        }
        GroupForm(h, requestName(item), submit, enabled = allowed && !expired && item.permits(choice),
            danger = item.kind == "discard", dirty = answer.isNotEmpty() && item.kind == "clarify",
            tag = "groups.decision", secure = true, onSubmit = { h.decide(view, item, choice) }) {
            Text(view.room.titleFor(item.member), style = MaterialTheme.typography.titleMedium)
            Detail(view.room.name)
            if (view.requests.size > 1) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(onClick = { index-- }, enabled = index > 0 && !h.busy && answer.isEmpty()) { Text("Previous") }
                    Detail("${index + 1} / ${view.requests.size}")
                    TextButton(onClick = { index++ }, enabled = index < view.requests.lastIndex && !h.busy && answer.isEmpty()) { Text("Next") }
                }
            }
            SelectionContainer {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (item.title.isNotBlank()) Text(item.title)
                    if (item.description.isNotBlank()) Text(item.description)
                    if (item.command.isNotBlank()) Text(item.command, style = MaterialTheme.typography.bodyMedium,
                        fontFamily = FontFamily.Monospace)
                    if (item.proposedEdit.isNotBlank()) {
                        Caption("Proposed edit")
                        if (item.proposedEdit.length > 32_000) Detail("This change is too large to approve here. Review it on the original gateway.")
                        else Text(item.proposedEdit, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            if (item.expires != null) Detail("Expires ${groupTime(item.expires, true)}")
            val book = h.book
            val waiting = book.waiting
            if (!view.room.hosted && waiting != null) {
                TextButton(onClick = { h.open { TurnReview(h, view, book, waiting) } },
                    enabled = !h.busy && answer.isEmpty()) { Text("Check current reply…") }
            }
            if (answer.isNotEmpty() && (view.requests.size > 1 || waiting != null)) {
                TextButton(onClick = { answer = "" }, enabled = !h.busy) { Text("Clear choice") }
            }
            when {
                expired -> Detail("This request expired. Refresh the group.", danger = true)
                !allowed -> Detail("This request can’t be verified for a response here. Check the original gateway.")
                item.kind == "retry" -> Detail("Ask Hermes to retry this Bot’s failed turn. Check any work it already completed first.")
                item.kind == "discard" -> Detail("Drop this failed turn and leave the existing messages in place.")
                choices.isNotEmpty() -> Column(Modifier.selectableGroup()) {
                    for (value in choices) Choice(if (approval) (if (value == "deny") "Deny" else "Allow once") else value,
                        answer == value, !h.busy) { answer = value }
                }
                item.kind == "clarify" -> OutlinedTextField(answer, { answer = it }, modifier = Modifier.fillMaxWidth(),
                    label = { Text("Your answer") }, maxLines = 6, isError = answer.length > MAX_MESSAGE)
                else -> Detail("There isn’t a supported choice for this request.")
            }
        }
    }
}
