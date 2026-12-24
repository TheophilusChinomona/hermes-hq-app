@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.offers

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** Optional fictional controls for a host that already has a conversation and composer. */
@Composable
fun OfferDemoControls(demo: OfferDemo, modifier: Modifier = Modifier) {
    val model by demo.state.collectAsState()
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("Studio demo", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        Text("Revisions simulate a new Bot reply without sending your draft.",
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (model.canRevisePlan) {
                TextButton(onClick = { demo.showRevision(OfferKind.PLAN) }, enabled = model.connected,
                    modifier = Modifier.heightIn(min = 48.dp).testTag("offers.demo.revisePlan")) { Text("Show revised plan") }
            }
            if (model.canReviseList) {
                TextButton(onClick = { demo.showRevision(OfferKind.LIST) }, enabled = model.connected,
                    modifier = Modifier.heightIn(min = 48.dp).testTag("offers.demo.reviseList")) { Text("Show revised list") }
            }
            TextButton(onClick = { demo.setConnected(!model.connected) }, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(if (model.connected) "Disconnect" else "Reconnect")
            }
            if (model.fault == OfferDemoFault.NONE) {
                TextButton(onClick = { demo.nextWrite(OfferDemoFault.REJECT) }, enabled = model.connected,
                    modifier = Modifier.heightIn(min = 48.dp)) { Text("Reject next change") }
                TextButton(onClick = { demo.nextWrite(OfferDemoFault.LOSE_ANSWER) }, enabled = model.connected,
                    modifier = Modifier.heightIn(min = 48.dp)) { Text("Lose next reply") }
            } else {
                TextButton(onClick = { demo.nextWrite(OfferDemoFault.NONE) }, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(if (model.fault == OfferDemoFault.REJECT) "Cancel rejection" else "Cancel lost reply")
                }
            }
        }
    }
}

/** Standalone, bounded-height fixture for inspecting the same cards without any parent account. */
@Composable
fun OfferDemoPanel(modifier: Modifier = Modifier) {
    var demo by remember { mutableStateOf(OfferDemo()) }
    val model by demo.state.collectAsState()
    val session = rememberOfferSession(demo.connection(), model.replies)
    var draft by remember { mutableStateOf("Keep the Friday visit in mind.") }
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OfferDemoControls(demo)
        OutlinedTextField(
            value = draft, onValueChange = { draft = it }, label = { Text("Unsent studio draft") },
            minLines = 2, maxLines = 6, modifier = Modifier.fillMaxWidth().testTag("offers.demo.draft"),
        )
        Text("Shared Tasks", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
        model.sharedItems.forEach { Text(it, style = MaterialTheme.typography.bodyMedium) }
        HorizontalDivider()
        model.replies.forEach { reply ->
            OfferCard(session, reply, onAppendDraft = { request ->
                if (request.scope != demo.scope) false
                else {
                    draft = request.appendTo(draft)
                    true
                }
            }, botName = { if (it == "ivy") "Ivy" else it })
        }
        TextButton(onClick = { demo = OfferDemo() }, modifier = Modifier.heightIn(min = 48.dp)) {
            Text("Reset demo tasks")
        }
    }
}
