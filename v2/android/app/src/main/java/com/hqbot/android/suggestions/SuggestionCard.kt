@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.suggestions

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.CompareArrows
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Lightbulb
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Mount once beneath the assistant reply owning this call. Older results render nothing.
 * onOpen routes to the host's Check-ins for this scope. onDraft only appends local text.
 * Pass the same Bot display name used by the chat header.
 */
@Composable
fun SuggestionCard(
    session: SuggestionSession,
    reply: SuggestionDeck,
    modifier: Modifier = Modifier,
    onDraft: ((SuggestionDraft) -> Boolean)? = null,
    onOpen: ((SuggestionScope) -> Unit)? = null,
    botName: String = reply.scope.profile,
) {
    val state by session.state.collectAsState()
    var restored by remember(session, reply.key) { mutableStateOf<String?>(null) }
    if (reply != state.deck) return
    val jobs = rememberCoroutineScope()
    val colors = MaterialTheme.colorScheme
    val accessibility = LocalAccessibilityManager.current
    fun undoDuration() = accessibility?.calculateRecommendedTimeoutMillis(
        originalTimeoutMillis = 5_000L, containsIcons = true, containsText = true, containsControls = true,
    ) ?: 5_000L
    DisposableEffect(session, reply) {
        onDispose {
            session.state.value.review?.takeIf { it.deck == reply }?.let(session::cancel)
        }
    }
    LaunchedEffect(session, state.nextChangeMillis) {
        val target = state.nextChangeMillis ?: return@LaunchedEffect
        while (true) {
            val left = target - System.currentTimeMillis()
            if (left <= 0) break
            delay(minOf(left, 60_000L))
        }
        session.tick()
    }
    Surface(
        modifier.widthIn(max = 520.dp).fillMaxWidth().testTag("suggestions.deck"),
        shape = MaterialTheme.shapes.large,
        color = colors.surfaceContainerLow,
        contentColor = colors.onSurface,
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val pending = state.pending
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (pending.isEmpty()) "Suggestions" else reply.intro.removeSuffix(":"),
                    Modifier.weight(1f).semantics { heading() },
                    style = MaterialTheme.typography.titleSmall,
                    color = colors.onSurfaceVariant,
                )
                if (state.connected) {
                    IconButton(
                        onClick = { jobs.launch { session.refresh() } },
                        enabled = !state.busy,
                        modifier = Modifier.size(48.dp).testTag("suggestions.refresh"),
                    ) {
                        Icon(Icons.Outlined.Refresh, "Refresh suggestions", Modifier.size(20.dp))
                    }
                }
            }
            if (pending.isNotEmpty()) {
                // The pager only navigates. No gesture or page transition starts or hides work.
                key(session, reply.key) {
                    PendingSuggestions(
                        items = pending,
                        state = state,
                        restored = restored,
                        onRestored = { restored = null },
                        review = { session.review(reply, it) },
                        hide = { task -> jobs.launch { session.hide(reply, task, undoDuration()) } },
                    )
                }
            }
            val receipts = state.items.filter { it.status != SuggestionStatus.PENDING }
            if (receipts.isNotEmpty() && pending.isNotEmpty()) HorizontalDivider(color = colors.outlineVariant)
            for (item in receipts) {
                key(item.task.id) {
                    SuggestionReceipt(
                        item, state,
                        onUndo = { jobs.launch {
                            session.undo(reply, item.task)
                            if (session.state.value.pending.any { it.task.id == item.task.id }) restored = item.task.id
                        } },
                        onShare = { jobs.launch { session.shareHide(reply, item.task, undoDuration()) } },
                    )
                }
            }
            val notice = when {
                state.busy && !state.checking -> "Checking this suggestion…"
                state.message != null -> state.message
                !state.connected && pending.isNotEmpty() -> "Offline. You can review or hide suggestions here."
                else -> null
            }
            if (notice != null) {
                Text(
                    notice, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                )
            }
            if (onOpen != null) {
                TextButton(
                    onClick = { session.open(reply, onOpen) },
                    enabled = !state.busy,
                    modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.open"),
                ) { Text("Open Check-ins") }
            }
        }
    }
    state.review?.takeIf { it.deck == reply }?.let { token ->
        SuggestionReviewDialog(
            token, state, botName,
            onDraft = onDraft?.let { insert -> { session.draft(token, insert) } },
            onClose = { session.cancel(token) },
            onStart = { jobs.launch { session.confirm(token) } },
        )
    }
}

@Composable
private fun PendingSuggestions(
    items: List<SuggestionItem>,
    state: SuggestionState,
    restored: String?,
    onRestored: () -> Unit,
    review: (SuggestedTask) -> Unit,
    hide: (SuggestedTask) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val jobs = rememberCoroutineScope()
    val pager = rememberPagerState(pageCount = { items.size })
    LaunchedEffect(restored, items) {
        if (restored == null) return@LaunchedEffect
        val target = items.indexOfFirst { it.task.id == restored }
        if (target >= 0) pager.scrollToPage(target)
        onRestored()
    }
    val index = pager.settledPage.coerceIn(items.indices)
    val selected = items[index].task
    val enabled = !state.busy && !pager.isScrollInProgress
    HorizontalPager(
        state = pager,
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Top,
        userScrollEnabled = items.size > 1 && !state.busy,
        key = { items[it].task.id },
    ) { page ->
        val task = items[page].task
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Surface(shape = CircleShape, color = colors.primaryContainer, contentColor = colors.onPrimaryContainer) {
                    Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) {
                        val icon = when (task.icon) {
                            "draft" -> Icons.Outlined.Description
                            "compare" -> Icons.AutoMirrored.Outlined.CompareArrows
                            "research" -> Icons.Outlined.Search
                            "calendar" -> Icons.Outlined.CalendarToday
                            "followup" -> Icons.Outlined.ChatBubbleOutline
                            else -> Icons.Outlined.Lightbulb
                        }
                        Icon(icon, contentDescription = null, modifier = Modifier.size(20.dp))
                    }
                }
                Text(task.title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
            }
            Text(task.pitch, style = MaterialTheme.typography.bodyMedium)
            task.source?.let { Text(it, style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant) }
        }
    }
    if (items.size > 1) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            IconButton(
                onClick = { jobs.launch { pager.scrollToPage(index - 1) } }, enabled = enabled && index > 0,
                modifier = Modifier.size(48.dp).testTag("suggestions.previous"),
            ) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous suggestion") }
            Text(
                "${index + 1} of ${items.size}", Modifier.weight(1f, fill = false).padding(horizontal = 6.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.labelLarge, color = colors.onSurfaceVariant,
            )
            IconButton(
                onClick = { jobs.launch { pager.scrollToPage(index + 1) } }, enabled = enabled && index < items.lastIndex,
                modifier = Modifier.size(48.dp).testTag("suggestions.next"),
            ) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "Next suggestion") }
        }
    }
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (state.canChange) {
            val label = if (state.connected) "Hide" else "Hide here"
            TextButton(
                onClick = { hide(selected) }, enabled = enabled,
                modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.hide")
                    .semantics { contentDescription = "$label · ${selected.title}" },
            ) { Text(label) }
        }
        Button(
            onClick = { review(selected) }, enabled = enabled,
            modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.review")
                .semantics { contentDescription = "Review ${selected.title}" },
        ) { Text("Review") }
    }
}

@Composable
private fun SuggestionReceipt(
    item: SuggestionItem,
    state: SuggestionState,
    onUndo: () -> Unit,
    onShare: () -> Unit,
) {
    val local = item.status == SuggestionStatus.HIDDEN_HERE
    val offer = state.undoId == item.task.id
    val title = item.task.title
    val words = when (item.status) {
        SuggestionStatus.PENDING -> return
        SuggestionStatus.HIDDEN_HERE -> "Hidden on this device"
        SuggestionStatus.HIDE_UNCONFIRMED -> "Hide unconfirmed · $title"
        SuggestionStatus.HIDDEN -> if (offer) "Hidden · Fewer like this" else "Suggestion hidden"
        SuggestionStatus.EXPIRED -> "Expired · $title"
        SuggestionStatus.WITHDRAWN -> "Withdrawn · $title"
        SuggestionStatus.COMPLETED -> "Completed · $title"
        SuggestionStatus.STARTED -> "Started · $title"
        SuggestionStatus.QUEUED -> "Queued · $title"
        SuggestionStatus.UNCONFIRMED -> "Delivery unconfirmed · $title"
    }
    val color = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.fillMaxWidth()) {
        Text(
            words, Modifier.padding(vertical = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.bodyMedium, color = color,
        )
        if ((local || offer) && state.canChange) {
            Text(title, style = MaterialTheme.typography.bodySmall, color = color)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(
                    onClick = onUndo, enabled = !state.busy,
                    modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.undo")
                        .semantics { contentDescription = "Undo hiding $title" },
                ) { Text("Undo") }
                if (local && state.connected) {
                    TextButton(
                        onClick = onShare, enabled = !state.busy,
                        modifier = Modifier.heightIn(min = 48.dp).testTag("suggestions.shareHide")
                            .semantics { contentDescription = "Hide $title on all devices" },
                    ) { Text("Hide on all devices") }
                }
            }
        }
    }
}
