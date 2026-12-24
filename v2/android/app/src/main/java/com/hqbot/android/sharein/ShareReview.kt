package com.hqbot.android.sharein

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Shared only by views of a single incoming intent. Never put these edits in the saved-state bundle. */
internal class ReviewMemory(text: String, fileCount: Int) {
    val display = mutableStateOf(ReviewState(text, fileCount))
    val session = ReviewSession(display.value) { display.value = it }
    val working = mutableStateOf(false)
    val identities = mutableMapOf<Pair<String, String>, String>()
}

/**
 * Host in a bounded MaterialTheme surface keyed to the opening, account, work and authorization.
 * Supply only visible destinations for this account. Revalidate and atomically append in onInsert.
 * Return true only for a committed local draft and dismiss the review in the host.
 */
@Composable
internal fun ShareReview(
    account: String,
    memory: ReviewMemory,
    files: List<SharedFile>,
    recipients: List<Recipient>,
    current: () -> Boolean,
    onInsert: suspend (ShareSelection) -> Boolean,
    onCancel: () -> Unit,
) {
    // Disable descendant state restoration too. Shared text and search terms belong to this opening.
    val attachments = files.toList()
    CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
        key(account, memory, attachments) {
            val display = memory.display
            val session = memory.session

            val directory = remember(recipients.toList()) { Destinations(recipients) }
            val latestRoster = rememberUpdatedState(recipients)
            val latestCurrent = rememberUpdatedState(current)
            val latestInsert = rememberUpdatedState(onInsert)
            val latestCancel = rememberUpdatedState(onCancel)
            SideEffect { session.refresh(directory) }

            val shown = display.value
            val cancel = { session.cancel(latestCancel.value) }
            BackHandler(onBack = cancel)
            val scope = rememberCoroutineScope()
            val working = memory.working
            if (working.value) {
                Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text("Saving draft on this device…", Modifier.testTag("share.saving"))
                    androidx.compose.material3.LinearProgressIndicator(Modifier.fillMaxWidth())
                }
            } else ReviewLayout(account, attachments, directory, shown, session, cancel) {
                val selection = session.begin(shown.revision, { latestRoster.value }, { latestCurrent.value() })
                    ?: return@ReviewLayout
                working.value = true
                scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
                    // insertShare rolls back staging before cancellation reaches here. Once it
                    // commits, the model removes this opening even when the Activity was replaced.
                    var accepted: Boolean? = false
                    try {
                        accepted = latestInsert.value(selection)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        accepted = null
                    } finally {
                        session.complete(shown.revision, accepted)
                        working.value = false
                    }
                }
            }
        }
    }
}

@Composable
private fun ReviewLayout(
    account: String,
    files: List<SharedFile>,
    directory: Destinations,
    shown: ReviewState,
    session: ReviewSession,
    cancel: () -> Unit,
    insert: () -> Unit,
) {
    val focus = LocalFocusManager.current
    val selected = remember(directory, shown.recipient) { directory.find(shown.recipient) }
    val matches = remember(directory, shown.query) { directory.search(shown.query) }
    val search: (String) -> Unit = { session.search(it, directory) }
    val keyboard = Modifier.onPreviewKeyEvent { event ->
        when (event.key) {
            Key.Escape -> {
                if (event.type == KeyEventType.KeyDown && event.nativeKeyEvent.repeatCount == 0) {
                    if (!shown.blocked && shown.query.isNotEmpty()) search("") else cancel()
                }
                true
            }
            Key.Tab -> {
                if (event.type == KeyEventType.KeyDown) {
                    focus.moveFocus(if (event.isShiftPressed) FocusDirection.Previous else FocusDirection.Next)
                }
                true
            }
            else -> false
        }
    }

    Surface(
        modifier = Modifier.fillMaxSize().testTag("share.review").semantics { paneTitle = "Review share" },
        color = MaterialTheme.colorScheme.surface,
    ) {
        BoxWithConstraints(
            Modifier.fillMaxSize().safeDrawingPadding().then(keyboard),
            contentAlignment = Alignment.TopCenter,
        ) {
            val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
            val wide = maxWidth >= 720.dp * scale
            val fixedTitle = maxHeight >= 480.dp * scale
            val fixedAction = maxHeight >= 320.dp * scale
            val actionHeight = maxHeight * 0.48f
            val inset = if (wide) 24.dp else 16.dp
            val list = rememberLazyListState()
            val searchIndex = if (wide) 0 else 1
            val actionError = shown.error != null && shown.error != ReviewError.TextLimit
            val alertBySearch = !fixedAction && actionError && selected == null
            // Keep filtered results in view above the IME, without moving keyboard focus.
            LaunchedEffect(shown.query, wide) {
                if (shown.query.isNotEmpty()) list.scrollToItem(searchIndex)
            }
            // A change of viewport alone (for example, editing the message) must not jump to a row.
            LaunchedEffect(shown.error) {
                if (!fixedAction && actionError) {
                    if (selected == null) {
                        list.scrollToItem(searchIndex)
                    } else {
                        val index = matches.indexOf(selected)
                        if (index >= 0) list.scrollToItem(searchIndex + 1 + index)
                    }
                }
            }
            val title: @Composable () -> Unit = { ReviewTitle(account, cancel) }
            val content: @Composable () -> Unit = {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    if (!fixedTitle) title()
                    SharedItems(shown, files, session)
                }
            }
            val action: @Composable () -> Unit = {
                ReviewAction(shown, selected, account.takeUnless { fixedTitle }, wide && fixedAction) {
                    focus.clearFocus()
                    insert()
                }
            }

            Column(
                Modifier.widthIn(max = if (wide) 1080.dp else 640.dp)
                    .fillMaxSize().padding(horizontal = inset),
            ) {
                if (fixedTitle) title()
                Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(inset)) {
                    if (wide) {
                        Column(
                            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
                        ) { content() }
                        VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                    LazyColumn(
                        modifier = Modifier.weight(1f).selectableGroup().testTag("share.list"),
                        state = list,
                        contentPadding = PaddingValues(vertical = 12.dp),
                    ) {
                        if (!wide) {
                            item(key = "contents") {
                                Column(Modifier.padding(bottom = 20.dp)) { content() }
                            }
                        }
                        item(key = "search") {
                            DestinationSearch(shown.query, !shown.blocked, search)
                            if (alertBySearch) action()
                        }
                        if (matches.isEmpty()) {
                            item(key = "empty") { EmptyDestinations(shown.query.isNotBlank()) }
                        }
                        items(matches, key = { it.index }) { row ->
                            DestinationRow(row, row == selected, !shown.blocked) {
                                focus.clearFocus()
                                session.choose(row.recipient, directory)
                            }
                            // In very short windows keep the action next to the chosen row,
                            // even if there are hundreds of other chats below it.
                            if (!fixedAction && row == selected) action()
                        }
                        if (!fixedAction && selected == null && !alertBySearch) {
                            item(key = "action") { action() }
                        }
                    }
                }
                if (fixedAction) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    Column(Modifier.heightIn(max = actionHeight).verticalScroll(rememberScrollState())) {
                        action()
                    }
                }
            }
        }
    }
}

@Composable
private fun ReviewTitle(account: String, onCancel: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text("Review share", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            Text(
                account,
                Modifier.testTag("share.account"),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        TextButton(onClick = onCancel, modifier = Modifier.testTag("share.cancel")) { Text("Cancel") }
    }
}
