package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

internal fun linkedRoute(route: String) = route in setOf("conversation", "bot-info", "attachment",
    "inspector", "tool-calls", "browser", "watch-browser", "watch-computer", "watch-activity",
    "call", "files", "openclaw:files", "models", "instructions", "model-policies", BackgroundPlace.THREAD.route)

@Composable
internal fun LinkedWaiting(m: HqModel) {
    val origin = m.origin ?: return
    Column(Modifier.fillMaxSize().padding(24.dp).testTag("linked.waiting"),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        when (m.link) {
            LinkState.STARTING, LinkState.CONNECTING -> {
                CircularProgressIndicator()
                Spacer(Modifier.height(16.dp))
                Text("Checking the linked Bot on " + origin.source.name + "…")
            }
            LinkState.ONLINE -> Text("This Bot is no longer available on " + origin.source.name + ".")
            else -> Text("Check the connection to " + origin.source.name + " in Gateways.")
        }
        TextButton(onClick = m::leaveLinked) { Text("Return to Bots") }
    }
}

@Composable
internal fun LinkedSourceLine(m: HqModel) {
    val origin = m.origin ?: return
    val sender = origin.bot(m.bots, m.prefs)?.let(m::styled)?.name ?: origin.profile
    Text(sender + " · Linked from " + origin.source.name, style = MaterialTheme.typography.labelMedium, color = muted,
        maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 18.dp, vertical = 3.dp)
            .testTag("linked.source"))
}
