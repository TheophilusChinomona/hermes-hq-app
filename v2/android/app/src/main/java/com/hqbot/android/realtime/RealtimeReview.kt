package com.hqbot.android.realtime

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
internal fun RealtimeSummary(
    state: RealtimeState, host: RealtimeController, openChat: () -> Unit, reconnect: () -> Unit
) {
    val retry = state.lines.isEmpty() && !state.sample
    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(if (state.sample) "Sample ended" else "Microphone off",
                style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
            state.issue?.let { issue ->
                RealtimeNote(if (state.sample && issue == RealtimeIssue.Connection) "Sample disconnected." else issue.explanation,
                    error = issue !in setOf(RealtimeIssue.Handoff, RealtimeIssue.Away, RealtimeIssue.Idle, RealtimeIssue.Limit),
                    live = true)
            }
            state.notice?.let { RealtimeNote(it) }
            if (state.reconnectable) {
                RealtimeNote(if (state.sample) "Continue the sample without resending anything."
                    else "Reconnect starts a new OpenAI session with the microphone on. Your transcript stays here. Nothing is resent.")
                Button(onClick = reconnect, enabled = !state.finishing,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("realtime.reconnect")) {
                    Text(if (state.sample) "Reconnect sample" else "Reconnect")
                }
            }
            if (state.issue in setOf(RealtimeIssue.Changed, RealtimeIssue.ReviewChat, RealtimeIssue.Delivery,
                    RealtimeIssue.NoReply, RealtimeIssue.ReturnFailed, RealtimeIssue.Chat) || state.notice != null) {
                OutlinedButton(onClick = openChat, modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.chat")) {
                    Text("Open Chat")
                }
            }
            if (state.preview != null) {
                Text("Sample draft", style = MaterialTheme.typography.titleSmall)
                Text(state.preview)
                RealtimeNote("This preview stays here. Your chat draft hasn’t changed.", live = true)
            }
            if (state.lines.any { it.mine && it.words.isNotBlank() }) {
                RealtimeNote("The transcript may be incomplete. Review a phrase to edit it before adding it to a draft.")
            } else if (state.issue == null) {
                RealtimeNote("No words were captured from you.")
            }
            RealtimeLines(state, host::review)
        }
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = host::setup, enabled = !state.finishing,
                modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("realtime.setup"),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)) {
                Text(when {
                    state.finishing -> "Ending…"
                    state.reconnectable || state.sample && !host.owner.demo -> "Back to setup"
                    retry -> "Try again"
                    else -> "New call"
                })
            }
            Button(onClick = host::leave, modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                .testTag("realtime.done")) { Text("Done") }
        }
    }
}

@Composable
internal fun RealtimeLines(state: RealtimeState, review: ((Long, Long) -> Unit)?) {
    // Match Voice call's newest-first transcript. Text stays in this composition
    // and controller only. A provider response never gets a draft action.
    Column(Modifier.fillMaxWidth().testTag("realtime.transcript"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (line in state.lines.asReversed()) key(line.id) {
            if (line.words.isNotBlank()) {
                Column(Modifier.fillMaxWidth(),
                    horizontalAlignment = if (line.mine || line.reviewed) Alignment.End else Alignment.Start) {
                    Text(when {
                        line.mine -> "You"
                        line.reviewed -> "Reviewed request"
                        line.bot -> "Bot reply"
                        else -> "GPT-Live"
                    },
                        style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Surface(
                        modifier = Modifier.widthIn(max = 520.dp),
                        shape = MaterialTheme.shapes.large,
                        color = if (line.mine || line.reviewed) MaterialTheme.colorScheme.primaryContainer
                            else MaterialTheme.colorScheme.surfaceContainer
                    ) {
                        Text(line.words.trim(), modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp)
                            .then(if (line.bot) Modifier.testTag("realtime.result." + line.id) else Modifier),
                            style = MaterialTheme.typography.bodyLarge)
                    }
                    if (line.mine && review != null) {
                        TextButton(onClick = { review(state.attempt, line.id) },
                            modifier = Modifier.heightIn(min = 48.dp).testTag("realtime.review." + line.id)) {
                            Text("Review phrase")
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun RealtimeRequestReview(state: RealtimeState, host: RealtimeController, botName: String) {
    val review = state.request ?: return
    val preview = state.sample && !host.owner.demo
    val eligible = delegationWords(review.text) != null
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Review spoken request", style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.semantics { heading() }.testTag("realtime.request"))
        RealtimeNote(when {
            preview -> "Preview a fictional reply here. Nothing goes to Chat or to a voice service."
            state.sample -> "Send to this sample chat with $botName. Your draft stays unchanged."
            else -> "Send to this chat with $botName. OpenAI will receive the spoken reply. Review any approvals in Chat."
        })
        RealtimeNote(if (state.changingMic) "Pausing the microphone…" else "Microphone off", live = true)
        OutlinedTextField(
            value = review.text, onValueChange = { host.editRequest(review, it) },
            label = { Text("Your request") }, minLines = 2, maxLines = 6,
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
            isError = !eligible && review.text.isNotBlank(),
            supportingText = {
                Text(when {
                    review.text.isBlank() -> "Enter a request."
                    !eligible -> "Use plain words without commands, private information or card responses."
                    else -> review.text.length.toString() + " / " + PHRASE_LIMIT
                })
            },
            modifier = Modifier.fillMaxWidth().testTag("realtime.request.words")
        )
        Button(
            onClick = { host.approve(review) }, enabled = eligible && !state.changingMic,
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("realtime.send")
        ) { Text(when {
            preview -> "Preview sample reply"
            state.sample -> "Send to sample chat"
            else -> "Send to $botName"
        }) }
        OutlinedButton(onClick = { host.decline(review) }, enabled = !state.changingMic,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("realtime.decline")) {
            Text("Decline and continue")
        }
        RealtimeNote(if (state.sample) "End the sample to review a phrase for your draft."
            else "The microphone resumes after you decline or receive the reply. End the call to review a phrase for your draft.")
    }
}

@Composable
internal fun RealtimeEditor(state: RealtimeState, host: RealtimeController, botName: String) {
    val review = state.review ?: return
    val previewOnly = state.sample && (!host.owner.demo || !host.owner.valid)
    val eligible = reviewedPhrase(review.text) != null
    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            RealtimeNote(if (previewOnly) "Try editing this fictional phrase. Your chat draft will stay unchanged."
                else "Check your words before adding them to the draft for $botName. You decide when to send in Chat.")
            OutlinedTextField(
                value = review.text, onValueChange = host::edit, label = { Text("Your words") },
                minLines = 2, maxLines = 7,
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
                isError = !eligible && review.text.isNotBlank(),
                supportingText = {
                    Text(when {
                        review.text.isBlank() -> "Enter a phrase."
                        !eligible -> "Remove private information or unsupported characters."
                        else -> review.text.length.toString() + " / " + PHRASE_LIMIT
                    })
                },
                modifier = Modifier.fillMaxWidth().testTag("realtime.phrase")
            )
        }
        Button(
            onClick = { host.addToDraft(review) }, enabled = eligible,
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).heightIn(min = 52.dp)
                .testTag("realtime.draft")
        ) { Text(if (previewOnly) "Preview sample draft" else "Add to draft") }
    }
}
