package com.hqbot.android.linked

import android.animation.ValueAnimator
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hqbot.android.Account
import com.hqbot.android.Bot
import com.hqbot.android.Engine
import com.hqbot.android.Face
import com.hqbot.android.GatewaySection
import com.hqbot.android.LocalBotPortraits
import com.hqbot.android.Standby

private const val managerTitle = "Add Bots from gateways"

@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
@Composable
internal fun LinkedManager(
    owner: Account,
    sources: List<GatewaySection>,
    choices: LinkedChoices,
    sections: List<String>,
    onChange: (LinkedChoices) -> Unit,
    onRefresh: (Account) -> Unit,
    onClose: () -> Unit,
) {
    // A dialog opened in one account must never silently become an editor for the next one.
    val openedFor = remember { owner }
    if (openedFor != owner || !choices.isFor(owner)) {
        LaunchedEffect(owner) { onClose() }
        return
    }
    val available = remember(owner, sources, choices) { choices.eligible(owner, sources) }
    val titles = remember(owner, available) { sourceTitles(owner, available) }
    val selected = remember(owner, available, choices, sections) {
        choices.rows(owner, available, "", sections).associateBy { it.id }
    }
    val current by rememberUpdatedState(choices)
    val roster by rememberUpdatedState(available)
    fun change(source: GatewaySection, next: LinkedChoices): Boolean {
        if (current != choices || source !in roster || next == choices) return false
        onChange(next)
        return true
    }

    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 16.dp)
                .widthIn(max = 600.dp).fillMaxWidth().heightIn(max = 850.dp).fillMaxHeight()
                .testTag("bots.linked.picker").semantics {
                    paneTitle = managerTitle
                    testTagsAsResourceId = true
                }
                .onPreviewKeyEvent {
                    if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                        onClose()
                        true
                    } else false
                },
            color = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(22.dp),
        ) {
            Column {
                Row(
                    Modifier.fillMaxWidth().padding(start = 20.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(managerTitle, Modifier.weight(1f).semantics { heading() },
                        style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold,
                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                    IconButton(onClick = onClose, modifier = Modifier.testTag("bots.linked.close")) {
                        Icon(Icons.Rounded.Close, "Close")
                    }
                }
                LazyColumn(
                    Modifier.fillMaxWidth().weight(1f).testTag("bots.linked.list"),
                    contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 24.dp),
                ) {
                    item("intro") {
                        val message = if (available.isEmpty())
                            "Add another gateway in More → Settings → Gateway to link its Bots here."
                        else "Add Bots to ${owner.linkedName()} on this device. You can chat here while each Bot stays on its original gateway."
                        Text(message, Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    for (source in available) {
                        val account = source.account
                        val id = linkedId(account.key)
                        val title = titles.getValue(account.key)
                        val bots = source.visible()
                        val missing = choices.unavailable(owner, source).size
                        item("source.$id") {
                            Text(title, Modifier.testTag("bots.linked.header.$id")
                                .padding(start = 12.dp, end = 12.dp, top = 20.dp, bottom = 8.dp).semantics { heading() },
                                style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            PickerSurface(first = true, last = bots.isEmpty() && missing == 0) {
                                if (account.engine == Engine.OPENCLAW) {
                                    PickerSwitch("bots.linked.all.$id", "All Bots, including future Bots", title,
                                        choices.all(owner, account)) { enabled ->
                                        val next = choices.setAll(owner, account, enabled)
                                        if (change(source, next) && enabled && bots.isEmpty() && source in roster &&
                                            source.state.canRefreshAutomatically) {
                                            onRefresh(account)
                                        }
                                    }
                                    PickerDivider()
                                }
                                SourceStatus(source.state, title, id, bots.isEmpty()) {
                                    if (source in roster) onRefresh(account)
                                }
                            }
                        }
                        itemsIndexed(bots, key = { _, entry -> "$id." + linkedId(entry.bot.key) }) { index, entry ->
                            val bot = entry.bot
                            val link = selected[LinkedKey(id, bot.key)]
                            PickerSurface(first = false, last = index == bots.lastIndex && missing == 0) {
                                PickerDivider()
                                PickerSwitch("bots.linked.toggle.$id." + linkedId(bot.key), bot.name, title,
                                    link != null, bot, link) { enabled ->
                                    change(source, choices.setLinked(owner, account, bot.key, enabled))
                                }
                            }
                        }
                        if (missing > 0) item("missing.$id") {
                            PickerSurface(first = false, last = true) {
                                PickerDivider()
                                Text("Remove unavailable links ($missing)",
                                    Modifier.fillMaxWidth().testTag("bots.linked.cleanup.$id")
                                        .clickable(role = Role.Button) {
                                            change(source, choices.removeUnavailable(owner, source))
                                        }.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 13.dp),
                                    color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyLarge)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PickerSurface(first: Boolean, last: Boolean, content: @Composable ColumnScope.() -> Unit) {
    val top = if (first) 14.dp else 0.dp
    val bottom = if (last) 14.dp else 0.dp
    Surface(modifier = Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceContainer,
        shape = RoundedCornerShape(topStart = top, topEnd = top, bottomStart = bottom, bottomEnd = bottom)) {
        Column(content = content)
    }
}

@Composable
private fun PickerDivider() {
    HorizontalDivider(Modifier.padding(start = 14.dp), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun SourceStatus(state: Standby, title: String, id: String, empty: Boolean, refresh: () -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    if (state == Standby.CONNECTING) {
        Row(Modifier.fillMaxWidth().testTag("bots.linked.loading.$id")
            .semantics { liveRegion = LiveRegionMode.Polite }.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (ValueAnimator.areAnimatorsEnabled()) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            Text("Checking Bots…", color = muted, style = MaterialTheme.typography.bodyMedium)
        }
        return
    }
    if (state != Standby.SIGN_IN) {
        Row(Modifier.fillMaxWidth().testTag("bots.linked.refresh.$id")
            .clickable(role = Role.Button, onClickLabel = "Refresh Bots on $title", onClick = refresh)
            .heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(Icons.Rounded.Refresh, null, tint = MaterialTheme.colorScheme.primary)
            Text("Refresh Bots", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyLarge)
        }
    }
    val message = when (state) {
        Standby.SIGN_IN -> "Sign in to this gateway again to open its Bots."
        Standby.CACHED -> "Couldn’t refresh Bots. Check the gateway connection and try again."
        Standby.CLOUD -> state.label
        Standby.PAUSED -> if (empty) "Refresh to load the Bots on this gateway." else null
        else -> if (empty) "No visible Bots saved on this device." else null
    }
    if (message != null) Text(message, Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
        .semantics { liveRegion = LiveRegionMode.Polite }, color = muted, style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun PickerSwitch(
    tag: String, label: String, source: String, checked: Boolean, bot: Bot? = null,
    link: LinkedRow? = null, change: (Boolean) -> Unit,
) {
    val scope = when {
        link?.row?.pinned == true -> ", pinned"
        link != null && link.section.isNotEmpty() -> ", in ${link.section}"
        else -> ""
    }
    Row(Modifier.fillMaxWidth().testTag(tag)
        .semantics {
            stateDescription = when {
                bot == null -> if (checked) "On for $source" else "Off for $source"
                checked -> "Linked from $source$scope"
                else -> "Not linked from $source"
            }
        }
        .toggleable(checked, role = Role.Switch, onValueChange = change)
        .heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (bot != null) LinkedFace(bot, 36.dp)
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge)
            if (bot != null && bot.key != label) {
                Text(bot.key, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Switch(checked, onCheckedChange = null, modifier = Modifier.clearAndSetSemantics { })
    }
}

@Composable
internal fun LinkedFace(bot: Bot, size: Dp) {
    // A destination Bot with the same handle must not supply this face.
    val portraits = remember(bot) { mapOf(bot.key to bot) }
    CompositionLocalProvider(LocalBotPortraits provides portraits) { Face(bot, size) }
}
