package com.hqbot.android.support

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

@Composable
internal fun InteractionDetails(log: InteractionLog, review: () -> Unit) {
    val events = log.snapshot()
    SupportHint("This session keeps up to 20 error categories and markers in memory. Switching gateways or closing the session clears them. Nothing uploads automatically.")
    SupportGroup {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("diagnostics.timing")
            .toggleable(log.measuring, role = Role.Switch, onValueChange = log::measure).padding(16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Measure slow updates", style = MaterialTheme.typography.titleMedium)
                SupportHint(if (log.demo) "Add a sample timing event without measuring your device."
                    else "While HQ is open, flag screen updates over a quarter of a second. Records duration ranges only.")
            }
            Switch(checked = log.measuring, onCheckedChange = null)
        }
    }
    OutlinedButton(onClick = log::mark, modifier = Modifier.fillMaxWidth().testTag("diagnostics.flag")) {
        Text("Mark a slow interaction")
    }
    if (log.demo) TextButton(onClick = log::exampleFailure, modifier = Modifier.testTag("diagnostics.error")) {
        Text("Simulate a timeout")
    }
    SupportHeading("Recent events · ${events.size}")
    if (events.isEmpty()) SupportHint("No events in this session.") else {
        Button(onClick = review, modifier = Modifier.fillMaxWidth().testTag("diagnostics.review")) {
            Text("Review diagnostics")
        }
        SupportHint("Most recent first. To include these in your report, choose Recent events during review.")
        SupportGroup {
            events.asReversed().forEachIndexed { index, event ->
                if (index > 0) SupportDivider()
                Text(event.label, modifier = Modifier.fillMaxWidth().padding(16.dp))
            }
        }
        TextButton(onClick = log::clear, modifier = Modifier.testTag("diagnostics.clear")) {
            Text("Clear events and stop measuring")
        }
    }
}
