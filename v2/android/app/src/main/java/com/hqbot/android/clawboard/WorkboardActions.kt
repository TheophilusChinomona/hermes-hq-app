package com.hqbot.android.clawboard

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.hqbot.android.HqApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private class BoardConnection(private val api: HqApi) {
    override fun equals(other: Any?) = other is BoardConnection && api === other.api
    override fun hashCode() = System.identityHashCode(api)
}

/** Mount once on the card list and once on the selected card's overview. No reads until a tap. */
@Composable
internal fun WorkboardActions(
    api: HqApi,
    cardId: String?,
    boardId: String?,
    can: (String) -> Boolean,
    current: () -> Boolean,
    submit: suspend (ReviewedBoardAction) -> JSONObject,
    onChanged: (String) -> Unit,
) {
    if (!current() || api.readOnly) return
    val connection = BoardConnection(api)
    if (api.demo) {
        key(connection, api.accountId, api.profile) {
            val demo = remember { WorkboardDemo() }
            if (demo.contains(cardId, boardId)) BoardButtons(demo.link, cardId, boardId)
        }
        return
    }
    val grants = (boardReadScopes.keys + boardWriteScopes.keys).filterTo(mutableSetOf(), can)
    val owner = BoardOwner(api.accountId, api.profile, api.profiles.toSet(), api.readOnly, grants)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val latestCurrent by rememberUpdatedState(current)
    val latestConnection by rememberUpdatedState(connection)
    val latestCan by rememberUpdatedState(can)
    val latestSubmit by rememberUpdatedState(submit)
    val latestChanged by rememberUpdatedState(onChanged)
    val latestOwner by rememberUpdatedState(owner)
    val latestTarget by rememberUpdatedState(cardId to boardId)
    key(connection, owner, cardId, boardId, lifecycle) {
        // Keep the editor mounted through a conflict or an uncertain receipt.
        var dirty by remember { mutableStateOf(false) }
        val link = remember {
            val valid = {
                latestConnection == connection && latestOwner == owner && latestTarget == (cardId to boardId) &&
                    latestCurrent() && !api.demo && !api.readOnly && api.accountId == owner.account &&
                    api.profile == owner.profile && api.profiles.toSet() == owner.profiles &&
                    lifecycle.currentState == Lifecycle.State.RESUMED && grants.all { latestCan(it) }
            }
            BoardLink(owner, valid, read = { method, params ->
                check(method in boardReadScopes && method in grants && valid())
                api.rpc(method, params)
            }, submit = { action ->
                check(action.method in boardWriteScopes && action.method in grants && valid())
                latestSubmit(action)
            }, onChanged = { if (valid()) dirty = true })
        }
        BoardButtons(link, cardId, boardId, dirty) { message ->
            if (dirty && link.current()) {
                dirty = false
                latestChanged(message)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BoardButtons(link: BoardLink, cardId: String?, boardId: String?,
                          dirty: Boolean = false, onSettled: (String) -> Unit = {}) {
    val session = remember(link, cardId, boardId) { ReviewedBoardAction.Session(link, cardId, boardId) }
    val actions = BoardOperation.entries.filter(session::supports)
    if (actions.isEmpty()) return
    val view by session.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    DisposableEffect(session) { onDispose { session.close() } }
    LifecycleResumeEffect(session) {
        session.resume()
        onPauseOrDispose { session.pause() }
    }
    val pending = view.review
    LaunchedEffect(session, pending) {
        if (pending != null) {
            delay(ReviewedBoardAction.Session.REVIEW_MS)
            session.expire(pending)
        }
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            actions.forEach { action ->
                val tap: () -> Unit = { scope.launch { session.open(action) } }
                val modifier = Modifier.heightIn(min = 48.dp).testTag("workboard.${action.name.lowercase()}")
                if (action == BoardOperation.Create) {
                    Button(onClick = tap, modifier = modifier) {
                        Icon(Icons.Default.Add, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text(action.label)
                    }
                } else {
                    OutlinedButton(onClick = tap, modifier = modifier, contentPadding = PaddingValues(horizontal = 12.dp)) {
                        Text(action.label)
                    }
                }
            }
        }
        if (view.operation == null) view.notice?.let { BoardNotice(it) }
    }
    if (view.operation != null) BoardDialog(session, view)
    else if (dirty) LaunchedEffect(session, view.notice) { onSettled(view.notice ?: "Workboard refreshed.") }
}

/** Standalone interactive fixture. The host can mount this in a bounded demo screen. */
@Composable
internal fun WorkboardActionsDemo() {
    var reset by remember { mutableIntStateOf(0) }
    key(reset) {
        var revision by remember { mutableIntStateOf(0) }
        val demo = remember { WorkboardDemo { revision++ } }
        val cards = remember(revision) { demo.samples() }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Workboard demo", style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() })
            Text("Fictional cards on this device. Reset the demo to undo all changes.")
            BoardButtons(demo.link, null, null)
            cards.forEach { card ->
                key(card.id) {
                    HorizontalDivider()
                    Text(card.title, style = MaterialTheme.typography.titleMedium)
                    Text(listOfNotNull(card.boardId, boardLabel(card.status), card.agent.ifEmpty { null },
                        "Archived".takeIf { card.archived }).joinToString(" · "))
                    BoardButtons(demo.link, card.id, card.boardId)
                }
            }
            TextButton(onClick = { reset++ }) { Text("Reset demo") }
        }
    }
}

@Composable
private fun BoardNotice(message: String, error: Boolean = false) {
    Text(
        message, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        style = MaterialTheme.typography.bodyMedium,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun BoardDialog(session: ReviewedBoardAction.Session, view: BoardView) {
    val operation = view.operation ?: return
    val form = view.form
    val review = view.review
    val demo = session.owner.demo
    val headingText = when {
        view.discarding -> "Discard changes?"
        view.uncertain -> "Check Workboard"
        review != null -> "Review changes"
        else -> operation.label
    }
    val scope = rememberCoroutineScope()
    val dismiss: () -> Unit = { session.back() }
    Dialog(
        onDismissRequest = dismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
            securePolicy = if (demo) SecureFlagPolicy.Inherit else SecureFlagPolicy.SecureOn,
        ),
    ) {
        val focus = LocalFocusManager.current
        val stage: () -> Unit = {
            focus.clearFocus()
            session.review()
        }
        BoxWithConstraints(
            Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(8.dp)
                .onPreviewKeyEvent { event ->
                    when {
                        event.type != KeyEventType.KeyDown -> false
                        event.key == Key.Escape -> { dismiss(); true }
                        (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.Enter -> {
                            if (view.editable && !view.needsRefresh && form?.canReview == true) stage()
                            true
                        }
                        else -> false
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            val footerLimit = maxHeight * 0.45f
            val inset = if (maxWidth < 400.dp || maxHeight < 320.dp) 12.dp else 20.dp
            Surface(
                modifier = Modifier.widthIn(max = 600.dp).fillMaxWidth()
                    .semantics { paneTitle = headingText }.testTag("workboard.dialog"),
                color = MaterialTheme.colorScheme.surfaceContainerHigh,
                shape = MaterialTheme.shapes.extraLarge,
            ) {
                Column {
                    val scroll = rememberScrollState()
                    LaunchedEffect(review, view.work, view.discarding, view.notice, view.uncertain) {
                        if (view.notice != null || review != null || view.work != null || view.discarding)
                            scroll.scrollTo(0)
                    }
                    Column(
                        Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(scroll).padding(inset),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(headingText, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                        if (demo) Text("Fictional demo · Changes stay on this screen.", style = MaterialTheme.typography.bodySmall)
                        when {
                            view.discarding -> Text("Your unsaved edits will be lost.")
                            view.work != null -> BoardNotice(view.work.message)
                            view.uncertain -> BoardNotice(view.notice.orEmpty(), error = true)
                            review != null -> BoardSummary(review.change, session.owner.profile)
                            else -> {
                                view.notice?.let { BoardNotice(it, error = true) }
                                if (form != null && operation != BoardOperation.Archive) {
                                    BoardEditor(form, session.owner, session::edit)
                                }
                            }
                        }
                    }
                    HorizontalDivider()
                    BoardFooter(
                        view, Modifier.fillMaxWidth().heightIn(max = footerLimit)
                            .verticalScroll(rememberScrollState()).padding(horizontal = inset, vertical = 8.dp),
                        dismiss = dismiss, discard = session::discard, review = stage,
                        refresh = { focus.clearFocus(); scope.launch { session.refresh() } },
                        confirm = { item -> scope.launch { session.confirm(item) } },
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BoardFooter(
    view: BoardView,
    modifier: Modifier,
    dismiss: () -> Unit,
    discard: () -> Unit,
    review: () -> Unit,
    refresh: () -> Unit,
    confirm: (BoardReview) -> Unit,
) {
    val pending = view.review
    val sending = view.work == BoardProgress.Sending || view.work == BoardProgress.Verifying
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        val exit = when {
            view.discarding -> "Keep editing"
            view.uncertain -> "Close"
            pending != null && view.operation != BoardOperation.Archive -> "Back"
            else -> "Cancel"
        }
        if (!sending) TextButton(onClick = dismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text(exit) }
        val action = Modifier.heightIn(min = 48.dp)
        when {
            view.discarding -> TextButton(onClick = discard, modifier = action) {
                Text("Discard changes", color = MaterialTheme.colorScheme.error)
            }
            view.uncertain -> Unit
            sending -> Text("Please wait", Modifier.padding(12.dp), style = MaterialTheme.typography.labelLarge)
            view.work != null -> Unit
            pending != null -> Button(
                onClick = { confirm(pending) }, modifier = action.testTag("workboard.confirm"),
            ) { Text(pending.change.verb) }
            view.needsRefresh -> Button(onClick = refresh, modifier = action) { Text("Load latest") }
            else -> Button(
                onClick = review, enabled = view.form?.canReview == true, modifier = action.testTag("workboard.review"),
            ) { Text("Review changes") }
        }
    }
}
