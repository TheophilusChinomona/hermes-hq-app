@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.suggestions

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/** Standalone fixture for a bounded host. No device connectivity or account is needed. */
@Composable
fun SuggestionDemoPanel(modifier: Modifier = Modifier) {
    var demo by remember { mutableStateOf(SuggestionDemo()) }
    key(demo) {
        val model by demo.state.collectAsState()
        val connection = remember(demo, model.generation) { demo.connection() }
        val session = rememberSuggestionSession(connection, listOf(demo.deck), demo.store,
            announceCards = true, current = demo::connection)
        var draft by remember { mutableStateOf("Keep the afternoon free.") }
        Column(
            modifier.widthIn(max = 560.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("Otto · Morning check-in", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
            SuggestionCard(
                session, demo.deck, botName = "Otto",
                onDraft = { question ->
                    if (question.scope != demo.scope) false else {
                        draft = question.appendTo(draft)
                        true
                    }
                },
            )
            for (title in model.sentTitles) {
                Text("You · $title", style = MaterialTheme.typography.bodyMedium)
            }
            OutlinedTextField(
                value = draft, onValueChange = { draft = it }, label = { Text("Unsent draft") },
                readOnly = model.readOnly, minLines = 2, maxLines = 5,
                modifier = Modifier.fillMaxWidth().testTag("suggestions.demo.draft"),
            )
            HorizontalDivider()
            SuggestionDemoControls(demo, session)
            TextButton(
                onClick = { demo = SuggestionDemo() },
                modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.demo.reset"),
            ) { Text("Reset demo") }
        }
    }
}

/** Optional controls when the fictional reply is hosted by the parent's own chat. */
@Composable
fun SuggestionDemoControls(demo: SuggestionDemo, session: SuggestionSession, modifier: Modifier = Modifier) {
    val model by demo.state.collectAsState()
    val jobs = rememberCoroutineScope()
    val target = demo.deck.tasks.firstOrNull { it.id !in model.shared }
    val hidden = demo.deck.tasks.firstOrNull { model.shared[it.id] == SuggestionStatus.HIDDEN }
    var notice by remember(demo) { mutableStateOf<String?>(null) }
    fun simulate(task: SuggestedTask, status: SuggestionStatus) {
        demo.changeElsewhere(task.id, status)
        notice = when (status) {
            SuggestionStatus.PENDING -> "Restored on the other device"
            SuggestionStatus.HIDDEN -> "Hidden on the other device"
            else -> "Started on the other device"
        }
        if (model.connected) jobs.launch { session.refresh() }
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("Offline demo", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
        Text(
            if (model.connected) "Connected to the fictional studio" else "Disconnected from the fictional studio",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(
                onClick = { demo.setConnected(!model.connected) },
                modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.demo.connection"),
            ) { Text(if (model.connected) "Go offline" else "Reconnect") }
            TextButton(onClick = { demo.setReadOnly(!model.readOnly) }, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(if (model.readOnly) "Allow changes" else "Make read-only")
            }
        }
        if (target != null) {
            Text("Other device · ${target.title}", style = MaterialTheme.typography.bodyMedium)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(
                    onClick = { simulate(target, SuggestionStatus.STARTED) },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.demo.remoteStart"),
                ) { Text("Start there") }
                TextButton(onClick = { simulate(target, SuggestionStatus.HIDDEN) }, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text("Hide there")
                }
            }
        }
        if (hidden != null) {
            TextButton(
                onClick = { simulate(hidden, SuggestionStatus.PENDING) },
                modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.demo.remoteUndo"),
            ) { Text("Undo on other device · ${hidden.title}") }
        }
        notice?.let { Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodySmall) }
    }
}
