package com.hqbot.android.livetiles

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import kotlinx.coroutines.launch

/**
 * Call at the report or panel root, outside scrolling items. binding must track
 * the current board pin and this device's approval on every recomposition. For
 * mutable hosts also pass a thread-safe lookup to check immediately after IO.
 * Use LiveTileDemo for a demo gateway. No real endpoint is touched in demo mode.
 */
@Composable
internal fun rememberLiveTileSession(
    api: HqApi,
    binding: LiveTileAccess,
    currentAccess: () -> LiveTileAccess = { binding }
): LiveTileSession? {
    val latest by rememberUpdatedState(binding)
    val lookup by rememberUpdatedState(currentAccess)
    val currentApi by rememberUpdatedState(api)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val pin = (binding as? LiveTileAccess.Approved)?.pin
    val session = remember(api, pin, api.accountId, api.profile, api.profiles.toList(), api.demo, lifecycle) {
        LiveTileSession.open(api, binding) {
            val shown = latest as? LiveTileAccess.Approved
            val active = if (api === currentApi) lookup() as? LiveTileAccess.Approved else null
            if (shown == null || active == null || shown.pin != active.pin) LiveTileAccess.Unavailable
            else active.copy(readOnly = shown.readOnly || active.readOnly, botBusy = shown.botBusy || active.botBusy)
        }
    }
    DisposableEffect(session, lifecycle) {
        val observer = LifecycleEventObserver { _, _ ->
            session?.foreground(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        }
        lifecycle.addObserver(observer)
        session?.foreground(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        onDispose {
            lifecycle.removeObserver(observer)
            session?.close()
        }
    }
    return session
}

internal fun LiveTileSession?.approvedOrNull(): LiveTileAccess.Approved? =
    try { this?.access() } catch (_: TileProblem) { null }

@Composable
internal fun TileOwnerLabel(access: LiveTileAccess.Approved, compact: Boolean = false) {
    val pin = access.pin
    Text(displayWords(access.title), style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() },
        maxLines = if (compact) 2 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
    Text(displayWords(access.gatewayName, fallback = "Gateway") + " · " + pin.profile,
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = if (compact) 2 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
}

@Composable
internal fun TileNotice(words: String, error: Boolean = false) {
    Text(words, style = MaterialTheme.typography.bodyMedium,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
}

@Composable
internal fun TileReviewDialog(
    title: String,
    confirmText: String,
    danger: Boolean,
    dismiss: () -> Unit,
    confirm: () -> Unit,
    body: @Composable ColumnScope.() -> Unit
) {
    val cancelFocus = remember { FocusRequester() }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val currentDismiss by rememberUpdatedState(dismiss)
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) currentDismiss()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                body()
            }
        },
        dismissButton = {
            TextButton(onClick = dismiss, modifier = Modifier.focusRequester(cancelFocus).heightIn(min = 48.dp)) { Text("Cancel") }
            LaunchedEffect(cancelFocus) { cancelFocus.requestFocus() }
        },
        confirmButton = {
            Button(onClick = confirm, modifier = Modifier.heightIn(min = 48.dp).testTag("tile.review.confirm"),
                colors = if (danger) ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,
                    contentColor = MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors()) { Text(confirmText) }
        }
    )
}

/**
 * Mount only beside the approved static preview. Pass null for stale readings.
 * Pause the host's periodic refresh in onReviewing. The explicit refresh action
 * remains a read of this pin. Neither callback is invoked from composition.
 */
@Composable
internal fun LiveTileControls(
    session: LiveTileSession?,
    page: LiveTilePage?,
    onRefresh: (LiveTilePin) -> Unit,
    onDraft: (ReviewedTileRequest) -> Boolean,
    modifier: Modifier = Modifier,
    onReviewing: (Boolean) -> Unit = {}
) {
    val access = session.approvedOrNull()
    val latestPage by rememberUpdatedState(page)
    val refresh by rememberUpdatedState(onRefresh)
    val draft by rememberUpdatedState(onDraft)
    val reviewing by rememberUpdatedState(onReviewing)
    if (access == null || session == null || page == null || page.pin != access.pin) return
    val allowed = page.controls.withIndex().filter {
        it.value.intent === TileIntent.Refresh || !access.readOnly && page.pin.sessionId.isNotEmpty()
    }
    if (allowed.isEmpty()) return
    key(session, page) {
        val scope = rememberCoroutineScope()
        var enabled by remember { mutableStateOf(false) }
        var review by remember { mutableStateOf<TileActionReview?>(null) }
        var busy by remember { mutableStateOf(false) }
        var problem by remember { mutableStateOf<String?>(null) }
        val paused = review != null || busy
        DisposableEffect(paused) {
            if (paused) reviewing(true)
            onDispose { if (paused) reviewing(false) }
        }
        Column(modifier.fillMaxWidth().testTag("tile.controls"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton(
                onClick = { enabled = !enabled; problem = null },
                enabled = !paused,
                modifier = Modifier.heightIn(min = 48.dp).testTag("tile.controls.toggle")
            ) { Text(if (enabled) "Disable tile controls" else "Use tile controls") }
            if (enabled) {
                val hasDraft = allowed.any { it.value.intent is TileIntent.Draft }
                TileNotice(if (hasDraft) "Review each request before opening a draft for ${page.pin.profile}."
                    else "Refresh reads the file again without running a Bot.")
                for ((index, control) in allowed) {
                    val reload = control.intent === TileIntent.Refresh
                    TextButton(onClick = {
                        if (!busy && review == null) {
                            problem = null
                            review = TileActionReview(session, page, index)
                        }
                    }, enabled = !paused && (reload || !access.botBusy),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tile.control.$index")) {
                        Icon(if (reload) Icons.Outlined.Refresh else Icons.Outlined.ChatBubbleOutline,
                            if (reload) "Refresh file" else "Review draft", Modifier.size(20.dp))
                        Spacer(Modifier.width(10.dp))
                        Text(control.label, Modifier.weight(1f))
                    }
                }
                if (access.botBusy && hasDraft) TileNotice("Wait for this Bot to finish before requesting a draft.")
            }
            if (busy) TileNotice("Checking the tile…")
            problem?.let { TileNotice(it, error = true) }
        }

        review?.let { candidate ->
            val intent = candidate.control.intent
            val reload = intent === TileIntent.Refresh
            fun cancel() {
                if (review === candidate) {
                    candidate.cancel()
                    review = null
                }
            }
            TileReviewDialog(
                title = if (reload) "Refresh this tile?" else "Review tile request",
                confirmText = if (reload) "Refresh preview" else "Review in chat",
                danger = false,
                dismiss = { cancel() },
                confirm = {
                    if (!busy && review === candidate) {
                        busy = true
                        review = null
                        scope.launch(kotlinx.coroutines.Dispatchers.Main.immediate) {
                            try {
                                candidate.confirm({ latestPage }, { refresh(it) }, { draft(it) })
                            } catch (failure: Exception) {
                                problem = failure.tileMessage()
                                enabled = false
                            } finally {
                                busy = false
                            }
                        }
                    }
                }
            ) {
                TileOwnerLabel(access)
                Text(page.pin.path, style = MaterialTheme.typography.bodySmall)
                if (intent is TileIntent.Draft) {
                    Text("Source chat · ${page.pin.sessionId}", style = MaterialTheme.typography.bodySmall)
                    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = MaterialTheme.shapes.medium) {
                        SelectionContainer { Text(intent.text, Modifier.fillMaxWidth().padding(12.dp)) }
                    }
                    Text("This opens a draft in the original chat. You decide whether to send it.")
                } else Text("Read the file again without running a Bot or a scheduled job.")
            }
        }
    }
}
