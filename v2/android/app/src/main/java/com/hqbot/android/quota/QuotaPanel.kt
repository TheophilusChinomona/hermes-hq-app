package com.hqbot.android.quota

import android.animation.ValueAnimator
import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SwapVert
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

@Composable
internal fun QuotaPanel(state: QuotaState, initial: String?, close: () -> Unit) {
    var choice by remember { mutableStateOf(initial) }
    var lowestFirst by remember { mutableStateOf(false) }
    var reveal by remember { mutableStateOf<String?>(null) }
    val list = rememberLazyListState()
    val focus = remember { FocusRequester() }
    val online = state.online
    val blocks = if (online) orderedBlocks(state.frame.blocks, lowestFirst) else emptyList()
    val selected = blocks.firstOrNull { it.id == choice && it.gauges.isNotEmpty() }
    var exact by remember(selected?.id) { mutableStateOf(emptySet<String>()) }
    val refreshEnabled = online && !state.updating
    val shortScreen = LocalConfiguration.current.screenHeightDp < 320 * LocalDensity.current.fontScale
    val now = state.now
    val next = if (selected == null) nextReset(blocks, now) else null
    val failure = when {
        state.offline -> "Offline"
        !online -> "Usage isn’t available for this connection."
        else -> state.issue
    }

    LaunchedEffect(selected?.id, reveal) {
        if (selected == null) choice = null
        if (reveal != null && selected?.id == reveal) {
            if (ValueAnimator.areAnimatorsEnabled()) list.animateScrollToItem(blocks.size)
            else list.scrollToItem(blocks.size)
        }
        reveal = null
    }
    LaunchedEffect(lowestFirst) {
        if (list.firstVisibleItemIndex > 0) list.scrollToItem(0)
    }

    Column(
        Modifier.fillMaxWidth()
            .testTag("more.usage.sheet")
            .semantics { paneTitle = "Usage remaining" }
            .onPreviewKeyEvent { event ->
                val exit = event.key == Key.Escape
                val reload = event.key == Key.F5 || event.key == Key.R && (event.isCtrlPressed || event.isMetaPressed)
                if (event.type == KeyEventType.KeyUp) {
                    if (exit) close()
                    if (reload && refreshEnabled) state.refresh()
                }
                exit || reload
            }
            .padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        PanelHeader(
            canSort = blocks.size > 1, lowestFirst = lowestFirst, sort = { lowestFirst = !lowestFirst },
            focus = focus, close = close, compact = shortScreen,
            canRefresh = refreshEnabled, refresh = state::refresh,
        )
        val use24Hour = DateFormat.is24HourFormat(LocalContext.current)
        val age = if (state.offline) "Offline" else if (online) freshness(state.updatedAt, now, use24Hour) else null
        LazyColumn(
            modifier = Modifier.fillMaxWidth().weight(1f, fill = false).testTag("more.usage.accounts"),
            state = list,
        ) {
            itemsIndexed(blocks, key = { _, block -> block.id }) { index, block ->
                ProviderSummary(block, index, selected?.id == block.id) {
                    choice = if (selected?.id == block.id) null else block.id
                    reveal = choice
                }
                HorizontalDivider(Modifier.padding(horizontal = 5.dp), color = MaterialTheme.colorScheme.outlineVariant)
            }
            if (selected != null) {
                item(key = "details.${selected.id}") {
                    AccountDetails(selected, now, exact) { id ->
                        exact = if (id in exact) exact - id else exact + id
                    }
                }
            } else if (blocks.isEmpty() && !state.updating && failure == null) {
                item { Text("No usage reported", Modifier.fillMaxWidth().padding(16.dp), textAlign = TextAlign.Center) }
            } else if (next != null) {
                item { ResetSummary(next, now) }
            }
            if (online && state.frame.truncated) {
                item { QuotaNote("Only part of the provider list is available.") }
            }
            if (failure != null && !state.offline && !state.updating) {
                item { QuotaNote(failure) }
            }
            if (shortScreen) {
                item { RefreshRow(age, state.demo, online && state.updating, refreshEnabled, null) }
            }
        }
        if (!shortScreen) RefreshRow(age, state.demo, online && state.updating, refreshEnabled, state::refresh)
    }
}

@Composable
private fun PanelHeader(
    canSort: Boolean,
    lowestFirst: Boolean,
    sort: () -> Unit,
    focus: FocusRequester,
    close: () -> Unit,
    compact: Boolean,
    canRefresh: Boolean,
    refresh: () -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(start = 6.dp)) {
        val scale = LocalDensity.current.fontScale
        val fullLabel = maxWidth.value >= 340f * scale + (if (compact) 48f else 0f)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Usage remaining",
                modifier = Modifier.weight(1f).semantics { heading() },
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
            if (canSort) {
                val color = if (lowestFirst) meterColors(text = true).normal else MaterialTheme.colorScheme.onSurfaceVariant
                Row(
                    Modifier.testTag("more.usage.sort").clip(CircleShape)
                        .clickable(role = Role.Button, onClick = sort)
                        .clearAndSetSemantics {
                            contentDescription = "Lowest first"
                            selected = lowestFirst
                        }
                        .heightIn(min = 48.dp)
                        .padding(horizontal = if (fullLabel) 7.dp else 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(Icons.Filled.SwapVert, null, Modifier.size(20.dp), tint = color)
                    if (fullLabel) {
                        Text("Lowest first", color = color, style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
            if (compact) {
                IconButton(onClick = refresh, enabled = canRefresh, modifier = Modifier.testTag("more.usage.refresh")) {
                    Icon(Icons.Filled.Refresh, "Refresh usage", Modifier.size(21.dp))
                }
            }
            IconButton(onClick = close, modifier = Modifier.focusRequester(focus).testTag("sheet.close")) {
                Box(
                    Modifier.size(30.dp).background(MaterialTheme.colorScheme.onSurface.copy(alpha = .09f), CircleShape),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Filled.Close, "Close", Modifier.size(17.dp)) }
            }
        }
        // Wait for BoxWithConstraints to compose the target before requesting keyboard focus.
        LaunchedEffect(focus) { focus.requestFocus() }
    }
}

@Composable
private fun ResetSummary(next: NextReset, now: Long) {
    val secondary = MaterialTheme.colorScheme.onSurfaceVariant
    val value = "${next.name} ${untilReset(next.at, now)}"
    BoxWithConstraints(
        Modifier.fillMaxWidth().testTag("more.usage.next")
            .padding(start = 6.dp, end = 6.dp, top = 10.dp, bottom = 4.dp)
            .semantics(mergeDescendants = true) {},
    ) {
        val stacked = maxWidth.value < 280f * LocalDensity.current.fontScale
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Schedule, null, Modifier.size(15.dp), tint = secondary)
                Spacer(Modifier.width(5.dp))
                Text("Next reset", style = MaterialTheme.typography.bodySmall, color = secondary)
                if (!stacked) {
                    Text(value, Modifier.weight(1f).padding(start = 8.dp),
                        textAlign = TextAlign.End, style = MaterialTheme.typography.bodySmall)
                }
            }
            if (stacked) Text(value, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun RefreshRow(age: String?, demo: Boolean, busy: Boolean, enabled: Boolean, refresh: (() -> Unit)?) {
    val color = MaterialTheme.colorScheme.onSurfaceVariant
    val stamp = when {
        busy -> "Refreshing usage…"
        demo -> if (age == null) "Demo" else "Demo · $age"
        else -> age
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(start = 6.dp)) {
        val iconOnly = maxWidth.value < 254f * LocalDensity.current.fontScale
        Row(Modifier.fillMaxWidth().heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
            if (busy && ValueAnimator.areAnimatorsEnabled()) {
                CircularProgressIndicator(Modifier.size(15.dp), strokeWidth = 2.dp, color = color)
                Spacer(Modifier.width(6.dp))
            }
            Text(stamp.orEmpty(), Modifier.weight(1f), color = color, style = MaterialTheme.typography.bodySmall)
            if (refresh != null) Row(
                Modifier.testTag("more.usage.refresh").clip(RoundedCornerShape(14.dp))
                    .clickable(enabled = enabled, role = Role.Button, onClick = refresh)
                    .clearAndSetSemantics { contentDescription = "Refresh usage" }
                    .heightIn(min = 48.dp)
                    .padding(horizontal = if (iconOnly) 15.dp else 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                val ink = MaterialTheme.colorScheme.onSurface.copy(alpha = if (enabled) 1f else .38f)
                Icon(Icons.Filled.Refresh, null, Modifier.size(18.dp), tint = ink)
                if (!iconOnly) {
                    Text("Refresh", color = ink, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
