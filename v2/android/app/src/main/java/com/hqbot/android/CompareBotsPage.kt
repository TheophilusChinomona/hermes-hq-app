package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

@Composable
internal fun CompareBotsPage(m: HqModel, api: MobileGateway) {
    val hidden = hiddenBots(m.bots, m.prefs)
    val bots = m.bots.map(m::styled)
    val owner = bots.singleOrNull { it.key == api.profile && !it.hidden && it.key !in hidden }
    if (owner == null || m.engine == Engine.OPENCLAW || !m.currentGateway(api)) {
        EmptyState("Bot unavailable", "Choose a visible Bot on this Hermes gateway.", "Back", m::back)
        return
    }
    var query by remember(api) { mutableStateOf("") }
    var target by remember(api) { mutableStateOf<Bot?>(null) }
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    val other = target
    val candidates = comparableBots(bots, owner.key, hidden, "")
    BackHandler(enabled = other != null) { target = null }
    if (other == null) {
        val matches = comparableBots(candidates, owner.key, hidden, query)
        Column(Modifier.fillMaxSize()) {
            Section("Compare with " + owner.name + " · @" + owner.key)
            SearchField(query, "Find another Bot", { query = it })
            when {
                candidates.isEmpty() -> EmptyState("No other Bots", "Add another Bot on this gateway to compare profiles.")
                matches.isEmpty() -> EmptyState("No matches", "Search by name, handle, description or model.")
                else -> LazyColumn(Modifier.fillMaxSize()) {
                    items(matches, key = Bot::key) { bot ->
                        Row(Modifier.testTag("compare.choose." + bot.key).fillMaxWidth()
                            .clickable(role = Role.Button) { focus.clearFocus(); target = bot }
                            .padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Face(bot, 44.dp)
                            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                                Text(bot.name, fontWeight = FontWeight.Medium)
                                Text(listOf("@" + bot.key, bot.model).filter(String::isNotBlank).joinToString(" · "),
                                    color = muted, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
            }
        }
        return
    }
    if (other !in candidates) {
        EmptyState("This Bot changed", "Review the latest list before comparing profiles.",
            "Choose another Bot", { target = null })
        return
    }
    val reader = remember(api) { ProfileTools(api) { m.profileGateway(api, it) } }
    Column(Modifier.fillMaxSize()) {
        TextButton(onClick = { target = null }, modifier = Modifier.padding(horizontal = 12.dp)) {
            Text("Choose another Bot")
        }
        Remote(api, owner, other, read = {
            suspend fun inspect(bot: Bot) = if (api.demo) sampleComparison(bot) else reader.inspectForComparison(bot)
            coroutineScope {
                val first = async { inspect(owner) }
                val second = async { inspect(other) }
                first.await() to second.await()
            }
        }) { (first, second), refresh ->
            ComparisonFacts(owner, other, first, second, refresh)
        }
    }
}

@Composable
private fun ComparisonFacts(left: Bot, right: Bot, a: BotComparison, b: BotComparison, refresh: () -> Unit) {
    fun List<String>?.summary() = when {
        this == null -> "Unavailable"
        isEmpty() -> "None"
        else -> joinToString("\n")
    }
    val facts = listOf(
        Triple("Description", maskFields(left.description).ifBlank { "None" }, maskFields(right.description).ifBlank { "None" }),
        Triple("Model", a.model, b.model),
        Triple("Provider", a.provider.ifBlank { "Default" }, b.provider.ifBlank { "Default" }),
        Triple("Skills", a.skills.summary(), b.skills.summary()),
        Triple("Toolsets", a.tools.summary(), b.tools.summary()),
        Triple("Servers", a.servers.summary(), b.servers.summary()),
        Triple("Project folders", a.folders.summary(), b.folders.summary())
    )
    BoxWithConstraints(Modifier.fillMaxSize().testTag("compare.profiles")) {
        val stacked = maxWidth.value / LocalDensity.current.fontScale < 330
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
            item {
                Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    for (bot in listOf(left, right)) Column(Modifier.weight(1f)) {
                        Face(bot, 40.dp)
                        Text(bot.name, fontWeight = FontWeight.SemiBold)
                        Text("@" + bot.key, style = MaterialTheme.typography.bodyMedium, color = muted)
                    }
                }
            }
            items(facts, key = { it.first }) { (label, first, second) ->
                Section(label)
                if (stacked) {
                    ComparisonValue(left, first, true, Modifier.padding(horizontal = 20.dp, vertical = 6.dp))
                    ComparisonValue(right, second, true, Modifier.padding(horizontal = 20.dp, vertical = 6.dp))
                } else Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    ComparisonValue(left, first, false, Modifier.weight(1f))
                    ComparisonValue(right, second, false, Modifier.weight(1f))
                }
            }
            item {
                Text("Only enabled skills, toolsets and servers are shown.", color = muted,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp), style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = refresh, modifier = Modifier.padding(horizontal = 12.dp)) { Text("Refresh comparison") }
            }
        }
    }
}

@Composable
private fun ComparisonValue(bot: Bot, value: String, stacked: Boolean, modifier: Modifier) {
    Column(modifier.semantics(mergeDescendants = true) {}) {
        if (stacked) Text(bot.name + " · @" + bot.key, color = muted, style = MaterialTheme.typography.labelMedium)
        Text(value, style = MaterialTheme.typography.bodyMedium,
            modifier = if (stacked) Modifier else Modifier.semantics {
                this.contentDescription = "@" + bot.key + ", " + value
            })
    }
}
