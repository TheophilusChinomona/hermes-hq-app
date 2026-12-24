package com.hqbot.android.browserprefs

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Science
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
internal fun BrowserToolbar(
    bot: String?, demo: Boolean, searching: Boolean, query: String,
    searchFocus: FocusRequester, matches: Int?,
    canPick: Boolean, canRefresh: Boolean, onBack: () -> Unit, onPick: () -> Unit,
    onSearch: () -> Unit, onQuery: (String) -> Unit, onRefresh: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val focus = LocalFocusManager.current
    val backFocus = remember { FocusRequester() }
    val target = (if (demo) "Demo · " else "") + (bot ?: "Choose Bot")
    // This toolbar is subcomposed by BoxWithConstraints. Request focus only once it is attached.
    LaunchedEffect(searching) {
        if (searching) searchFocus.requestFocus() else backFocus.requestFocus()
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack, modifier = Modifier.focusRequester(backFocus)) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, when {
                searching && query.isNotEmpty() -> "Clear search"
                searching -> "Close search"
                else -> "Back"
            })
        }
        if (searching) {
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                OutlinedTextField(
                    value = query, onValueChange = { onQuery(it.take(120)) },
                    modifier = Modifier.fillMaxWidth().focusRequester(searchFocus),
                    singleLine = true, label = { Text("Search browser settings", maxLines = 1) },
                    trailingIcon = {
                        if (query.isNotEmpty()) IconButton(onClick = { onQuery("") }) {
                            Icon(Icons.Filled.Close, "Clear search text")
                        }
                    },
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                    shape = RoundedCornerShape(14.dp),
                )
                val caption = when (matches) {
                    null -> target
                    1 -> "$target · 1 result"
                    else -> "$target · $matches results"
                }
                Text(caption, style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant,
                    modifier = Modifier.padding(start = 8.dp, top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        } else {
            val pick = if (canPick) Modifier.clickable(onClickLabel = "Choose Bot", role = Role.Button, onClick = onPick)
                else Modifier
            Row(
                modifier = Modifier.weight(1f).then(pick).heightIn(min = 48.dp)
                    .semantics(mergeDescendants = true) { heading() },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f, fill = false).padding(horizontal = 4.dp)) {
                    Text("Browser settings", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                    Text(target, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        color = if (canPick) colors.primary else colors.onSurfaceVariant)
                }
                if (canPick) Icon(Icons.Filled.KeyboardArrowDown, null, tint = colors.primary)
            }
            IconButton(onClick = onSearch) { Icon(Icons.Filled.Search, "Search browser settings") }
            IconButton(onClick = onRefresh, enabled = canRefresh) {
                Icon(Icons.Filled.Refresh, "Refresh browser settings")
            }
        }
    }
}

@Composable
internal fun BotList(
    bots: List<String>, current: String?, demo: Boolean, enabled: Boolean,
    select: (String) -> Unit, inDialog: Boolean = false,
) {
    var query by remember { mutableStateOf("") }
    val visible = remember(query, bots) { bots.filter { it.contains(query.trim().removePrefix("@"), true) } }
    val first = current?.let { bots.indexOf(it).coerceAtLeast(0) } ?: 0
    val list = rememberLazyListState(initialFirstVisibleItemIndex = first)
    LaunchedEffect(query) { if (query.isNotEmpty()) list.requestScrollToItem(0) }
    Column(if (inDialog) Modifier.heightIn(max = 400.dp) else Modifier.fillMaxHeight().padding(12.dp)) {
        if (!inDialog) Text("Bots", modifier = Modifier.padding(12.dp).semantics { heading() },
            style = MaterialTheme.typography.titleMedium)
        if (bots.size > 7) {
            OutlinedTextField(
                value = query, onValueChange = { query = it.take(128) }, label = { Text("Find a Bot") },
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp), singleLine = true,
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
            )
        }
        if (visible.isEmpty()) Text("No matching Bots", modifier = Modifier.padding(12.dp))
        LazyColumn(Modifier.weight(1f, fill = !inDialog).selectableGroup(), state = list) {
            items(visible, key = { it }) { id ->
                val selected = current == id
                val colors = MaterialTheme.colorScheme
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = if (selected) colors.secondaryContainer else Color.Transparent,
                    contentColor = if (selected) colors.onSecondaryContainer else colors.onSurface,
                ) {
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 56.dp)
                            .selectable(selected, enabled = enabled, role = Role.RadioButton) { select(id) }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Box(Modifier.size(32.dp).background(colors.primaryContainer, CircleShape),
                            contentAlignment = Alignment.Center) {
                            Text(id.take(1).uppercase(), color = colors.onPrimaryContainer,
                                style = MaterialTheme.typography.titleSmall, modifier = Modifier.clearAndSetSemantics {})
                        }
                        Text(if (demo) id else "@$id", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                        if (selected) Icon(Icons.Filled.Check, null, Modifier.size(20.dp))
                    }
                }
            }
        }
    }
}

@Composable
internal fun BrowserSettingsGroup(
    section: BrowserSection, dark: Boolean, compact: Boolean, enabled: Boolean, review: (BrowserEdit) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val symbol = when (section.group) {
        BrowserGroup.PROFILE -> Icons.Outlined.Language
        BrowserGroup.NETWORK -> Icons.Outlined.Shield
        BrowserGroup.CLOUD -> Icons.Outlined.Cloud
        BrowserGroup.DEMO -> Icons.Outlined.Science
    }
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Row(
            Modifier.padding(horizontal = 12.dp).semantics(mergeDescendants = true) { heading() },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(symbol, null, Modifier.size(18.dp), tint = colors.primary)
            Text(section.group.title, style = MaterialTheme.typography.titleSmall, color = colors.onSurfaceVariant)
        }
        Surface(
            modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
            color = if (dark) colors.surfaceContainer else colors.surface,
            border = if (dark) null else BorderStroke(Dp.Hairline, colors.outlineVariant),
        ) {
            Column {
                section.rows.forEachIndexed { index, row ->
                    if (index > 0) HorizontalDivider(
                        modifier = Modifier.padding(start = 16.dp), thickness = Dp.Hairline,
                        color = colors.outlineVariant.copy(alpha = 0.65f),
                    )
                    BrowserSettingLine(row, compact, enabled, review)
                }
            }
        }
        section.footer?.let { footer ->
            Text(footer, Modifier.padding(horizontal = 14.dp), style = MaterialTheme.typography.bodySmall,
                color = colors.onSurfaceVariant)
        }
    }
}

@Composable
private fun BrowserSettingLine(row: BrowserRow, compact: Boolean, enabled: Boolean, review: (BrowserEdit) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val edit = row.edit
    val click = if (edit != null) Modifier.clickable(
        enabled = enabled, onClickLabel = "Review change", role = Role.Button,
    ) { review(edit) } else Modifier
    val titleColor = when {
        row.warning -> colors.error
        edit != null && enabled -> colors.primary
        else -> colors.onSurface
    }
    Row(
        Modifier.fillMaxWidth().then(click).heightIn(min = 52.dp)
            .semantics(mergeDescendants = true) {}.padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (row.warning) Icon(Icons.Outlined.Warning, null, Modifier.size(19.dp), tint = colors.error)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(row.title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge,
                    fontWeight = if (row.warning) FontWeight.Medium else FontWeight.Normal, color = titleColor)
                if (row.value != null && !compact) Text(row.value, Modifier.widthIn(max = 140.dp),
                    textAlign = TextAlign.End, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
            }
            if (row.value != null && compact) Text(row.value, style = MaterialTheme.typography.bodyMedium,
                color = colors.onSurfaceVariant, fontWeight = FontWeight.Medium)
            row.detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant) }
        }
        if (edit != null) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null,
            modifier = Modifier.size(20.dp), tint = colors.onSurfaceVariant)
    }
}

@Composable
internal fun BrowserNotice(text: String, warning: Boolean = false, onDismiss: (() -> Unit)? = null) {
    val colors = MaterialTheme.colorScheme
    Surface(color = if (warning) colors.errorContainer else colors.secondaryContainer) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 16.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text, Modifier.weight(1f).padding(vertical = 10.dp).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium,
            )
            if (onDismiss != null) IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, "Dismiss update") }
        }
    }
}

@Composable
internal fun BrowserEmpty(title: String, message: String, action: String?, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 24.dp, horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        Text(message, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        if (action != null) TextButton(onClick = onClick) { Text(action) }
    }
}
