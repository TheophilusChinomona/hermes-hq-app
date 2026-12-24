package com.hqbot.android.clawchannels

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.text.DateFormat
import java.util.Date

private fun ConnectionFacts.statusFacts() = buildList<ChannelFact> {
    fun flag(name: String, value: Boolean?) {
        if (value != null) add(ChannelFact(name, if (value) "Yes" else "No"))
    }
    flag("Enabled", enabled)
    flag("Configured", configured)
    flag("Running", running)
    flag("Connected", connected)
    flag("Linked", linked)
    health?.let { add(ChannelFact("Health", it)) }
    mode?.let { add(ChannelFact("Connection mode", it)) }
    dmPolicy?.let { add(ChannelFact("Direct messages", it)) }
    probePassed?.let { add(ChannelFact("Last check", if (it) "Passed" else "Failed")) }
}

private fun ConnectionFacts.activityFacts() = buildList<ChannelFact> {
    val date = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT)
    fun time(name: String, value: Long?) {
        if (value != null) add(ChannelFact(name, date.format(Date(value))))
    }
    time("Last connected", lastConnected)
    time("Last received", lastInbound)
    time("Last sent", lastOutbound)
    time("Last checked", lastProbe)
}

@Composable
private fun Facts(title: String, facts: List<ChannelFact>, empty: String? = null) {
    if (facts.isEmpty() && empty == null) return
    ChannelGroup {
        ChannelHeading(title)
        if (facts.isEmpty() && empty != null) ChannelNote(empty)
        facts.forEach { fact ->
            Row(
                Modifier.fillMaxWidth().semantics(mergeDescendants = true) { },
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                ChannelNote(fact.label, Modifier.weight(1f))
                Text(fact.value, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

@Composable
private fun SettingsDetail(settings: ChannelSettings, account: ChannelAccount?) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ChannelNote("Read-only configuration. Private fields and unrecognized values are hidden.")
        if (settings.valid == false) {
            Text("The gateway reported an invalid configuration. Review it on the gateway before relying on these values.",
                color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
        }
        if (settings.schemaUnavailable) ChannelNote("The list of available settings couldn’t be loaded.")
        if (account != null) {
            Facts("Account overrides · ${account.id}", settings.overrides, "No visible overrides for this account.")
        }
        Facts("Channel settings", settings.channel, "No visible settings for this channel.")
        if (settings.available.isNotEmpty()) ChannelGroup {
            ChannelHeading("Other available settings")
            ChannelNote(settings.available.joinToString(" · "))
        }
    }
}

@Composable
internal fun ChannelDetails(
    session: ReviewedChannelCheck.Session,
    view: ChannelView,
    back: () -> Unit,
    refresh: () -> Unit,
    inspect: (ChannelSelection) -> Unit,
) {
    val selection = view.selection ?: return
    val row = view.channel ?: return
    val account = view.account
    val facts = account?.facts ?: row.facts
    val issues = account?.issues ?: row.issues
    val channelList = remember(row.id) { LazyListState() }
    val accountList = remember(selection) { LazyListState() }
    val settingsList = remember(selection, view.inspecting) { LazyListState() }
    var lastAccount by remember(row.id) { mutableStateOf<String?>(null) }
    val list = when {
        view.inspecting -> settingsList
        account != null -> accountList
        else -> channelList
    }
    val input = LocalInputModeManager.current
    val backFocus = remember { FocusRequester() }
    LaunchedEffect(selection, view.inspecting) {
        if (input.inputMode == InputMode.Keyboard && (account != null || lastAccount == null)) backFocus.requestFocus()
    }
    LaunchedEffect(view.notice, list) {
        if (view.notice != null) list.scrollToItem(0)
    }
    Column(Modifier.fillMaxSize().testTag("channels.details")) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val previous = when {
                view.inspecting && account != null -> "account details"
                view.inspecting || account != null -> "channel details"
                else -> "channels"
            }
            IconButton(onClick = back, modifier = Modifier.size(48.dp).focusRequester(backFocus)) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back to $previous")
            }
            Text(
                when {
                    view.inspecting -> "Configuration"
                    account != null -> "Account details"
                    else -> "Channel details"
                },
                Modifier.weight(1f).padding(horizontal = 8.dp).semantics { heading() },
                style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            if (view.inspecting) {
                ChannelRefresh(view.mayInspect, { inspect(selection) }, settings = true)
            } else {
                ChannelRefresh(view.interactive, refresh)
            }
        }
        LazyColumn(
            modifier = Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (view.notice != null || view.busy || view.snapshot?.let { it.partial || it.warnings > 0 } == true) item("feedback") {
                ChannelFeedback(view) { if (view.inspecting) inspect(selection) else refresh() }
            }
            if (view.inspecting) {
                item("scope") {
                    ChannelHeading(listOfNotNull(row.name, account?.id).joinToString(" · "))
                    ChannelNote("${session.owner.gatewayName} · Agent ${session.owner.agentName}")
                }
                view.settings?.let { settings -> item("settings") { SettingsDetail(settings, account) } }
                return@LazyColumn
            }
            item("identity") {
                ChannelGroup {
                    ChannelHeading(account?.name ?: row.name)
                    Text(if (account == null) row.state else "${row.name} · ${account.state}",
                        style = MaterialTheme.typography.bodyMedium)
                    ChannelNote("${session.owner.gatewayName} · Agent ${session.owner.agentName}")
                    if (account == null) {
                        Text("Channel ID · ${row.id}", style = MaterialTheme.typography.bodyMedium)
                        row.defaultId?.let { ChannelNote("Default account · $it") }
                        CheckConnections(session, view, row)
                    } else {
                        Text("Account ID · ${account.id}", style = MaterialTheme.typography.bodyMedium)
                        if (row.defaultId == account.id) ChannelNote("Default account")
                    }
                }
            }
            if (issues.isNotEmpty()) item("issues") {
                ChannelGroup {
                    ChannelHeading("Connection issues")
                    for (issue in issues) {
                        Text(issue.title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.error)
                        ChannelNote(issue.recovery)
                    }
                }
            }
            if (account == null) {
                item("accounts") {
                    ChannelHeading("Accounts (${row.accounts.size})")
                    if (row.incomplete) ChannelNote("Some accounts couldn’t be verified. Refresh to check again.")
                    else if (row.accounts.isEmpty()) ChannelNote("No individual channel accounts reported.")
                }
                items(row.accounts, key = { "account-" + it.id }) { entry ->
                    val summary = listOfNotNull(
                        entry.id.takeIf { it != entry.name }, "Default".takeIf { entry.id == row.defaultId }, entry.state,
                    ).joinToString(" · ")
                    ChannelChoice(
                        entry.name, summary, Modifier.testTag("channels.account.${entry.id}"),
                        enabled = view.interactive, warning = entry.issues.isNotEmpty(),
                        restore = entry.id == lastAccount, returned = { lastAccount = null },
                    ) {
                        lastAccount = entry.id
                        session.openAccount(entry)
                    }
                }
            }
            item("status") {
                Facts("Overview", facts.statusFacts(), "Connection details are unavailable. Refresh status to check again.")
            }
            val activity = facts.activityFacts()
            if (activity.isNotEmpty()) item("activity") { Facts("Activity", activity) }
            item("configuration") {
                if (session.owner.mayInspect) {
                    ChannelChoice(
                        "View configuration", "Read-only settings for this " + if (account == null) "channel" else "account",
                        Modifier.testTag("channels.configuration"), enabled = view.mayInspect,
                    ) { inspect(selection) }
                } else {
                    ChannelNote("Configuration requires administrator access and support from the gateway.")
                }
            }
        }
    }
}
