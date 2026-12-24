package com.hqbot.android.clawcron

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.hqbot.android.HqApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject

private class CronConnection(private val api: HqApi) {
    override fun equals(other: Any?) = other is CronConnection && other.api === api
    override fun hashCode() = System.identityHashCode(api)
}

/** Mount below the host's existing Jobs app bar. All entry routes use openclaw:jobs. */
@Composable
internal fun ClawCronPage(
    api: HqApi,
    can: (String) -> Boolean,
    current: () -> Boolean,
    submit: suspend (ReviewedCron) -> JSONObject,
    onClose: () -> Unit,
) {
    val connection = CronConnection(api)
    val active = current()
    val grants = if (active && !api.demo) (cronReadScopes.keys + cronWriteScopes.keys).filterTo(mutableSetOf(), can)
        else emptySet()
    val owner = CronOwner(api.accountId, api.profile, api.profiles.toSet(), api.readOnly, api.demo, grants)
    val latestConnection by rememberUpdatedState(connection)
    val latestOwner by rememberUpdatedState(owner)
    val latestCan by rememberUpdatedState(can)
    val latestCurrent by rememberUpdatedState(current)
    val latestSubmit by rememberUpdatedState(submit)
    if (!active || !api.demo && !owner.available) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = cronSpace) {
            CronHeading("Jobs unavailable")
            Hint("Check the current gateway, agent and permission to list jobs.")
            TextButton(onClick = onClose) { Text("Close") }
        }
        return
    }
    key(connection, owner) {
        val valid = remember {
            {
                connection == latestConnection && owner == latestOwner && latestCurrent() &&
                    api.accountId == owner.account && api.profile == owner.profile &&
                    api.profiles.toSet() == owner.profiles && api.readOnly == owner.readOnly && api.demo == owner.demo &&
                    owner.grants.all { latestCan(it) }
            }
        }
        if (owner.demo) {
            var sample by remember { mutableStateOf(CronDemo(current = valid)) }
            key(sample) { CronContent(sample.link, onClose) { sample = CronDemo(current = valid) } }
        } else {
            val link = remember {
                CronLink(
                    owner = owner, current = valid,
                    read = { read, params ->
                        check(valid() && !api.demo && owner.allows(read) && latestCan(read.method))
                        api.rpc(read.method, params)
                    },
                    submit = { change ->
                        check(valid() && !api.readOnly && !api.demo && change.method in cronWriteScopes &&
                            change.method in owner.grants && latestCan(change.method))
                        latestSubmit(change)
                    },
                )
            }
            CronContent(link, onClose, null)
        }
    }
}

/** Optional standalone preview for an offline host. It has no HqApi or live transport. */
@Composable
internal fun ClawCronDemo(onClose: () -> Unit = {}) {
    var sample by remember { mutableStateOf(CronDemo()) }
    key(sample) { CronContent(sample.link, onClose) { sample = CronDemo() } }
}

internal class CronEvents(
    val session: ReviewedCron.Session,
    private val scope: CoroutineScope,
    val back: () -> Unit,
    val refresh: () -> Unit,
    private val leaveField: () -> Unit,
) {
    fun launch(block: suspend ReviewedCron.Session.() -> Unit) {
        leaveField()
        scope.launch { session.block() }
    }

    fun review(action: CronAction, source: CronView) {
        leaveField()
        session.review(action, source)
    }
}

@Composable
private fun CronContent(link: CronLink, onClose: () -> Unit, reset: (() -> Unit)?) {
    val session = remember(link) { ReviewedCron.Session(link) }
    val view by session.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val keyboard = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    val rootFocus = remember { FocusRequester() }
    val directory = remember { CronListState() }
    val history = remember(view.selected?.id, view.agentHistory) { CronListState() }
    val transcript = remember(view.run) { LazyListState() }
    val detailScroll = remember(view.selected?.id) { ScrollState(0) }
    val editorScroll = remember(view.form?.initial) { ScrollState(0) }
    val notesScroll = remember(view.notes?.original) { ScrollState(0) }
    val review = view.review
    var discard by remember(view.screen) { mutableStateOf(false) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }

    DisposableEffect(session) { onDispose { session.close() } }
    LifecycleResumeEffect(session) {
        session.resume()
        now = System.currentTimeMillis()
        val old = session.state.value
        if (!old.dirty && !old.uncertain && !old.stale && old.review == null) scope.launch { session.refresh() }
        // Keep overdue labels and schedule previews current without polling the gateway.
        scope.launch {
            while (isActive) {
                delay(60_000L)
                now = System.currentTimeMillis()
            }
        }
        onPauseOrDispose {
            session.pause()
            scope.coroutineContext.cancelChildren()
        }
    }
    LaunchedEffect(review) {
        if (review != null) {
            delay(CronSession.REVIEW_MS)
            session.expire(review)
        }
    }
    LaunchedEffect(view.directory, view.selected) { now = System.currentTimeMillis() }
    LaunchedEffect(view.screen, review, keyboard) {
        if (!keyboard) return@LaunchedEffect
        val waiting = when (view.screen) {
            CronScreen.Jobs -> directory
            CronScreen.Runs -> history
            else -> null
        }
        if (waiting != null && waiting.returning != null) {
            withFrameNanos { }
            if (waiting.returning == null) return@LaunchedEffect
            waiting.returning = null
        }
        rootFocus.requestFocus()
    }
    LaunchedEffect(view.notice, view.screen) {
        if (view.notice != null) when (view.screen) {
            CronScreen.Jobs -> directory.list.scrollToItem(0)
            CronScreen.Detail -> detailScroll.scrollTo(0)
            CronScreen.Editor -> editorScroll.scrollTo(0)
            CronScreen.Notes -> notesScroll.scrollTo(0)
            CronScreen.Runs -> history.list.scrollToItem(0)
            CronScreen.Transcript -> transcript.scrollToItem(0)
        }
    }
    val activeList = if (review != null) null else when (view.screen) {
        CronScreen.Jobs -> directory
        CronScreen.Runs -> history
        else -> null
    }
    val canSearch = when (view.screen) {
        CronScreen.Jobs -> !view.directory?.jobs.isNullOrEmpty()
        CronScreen.Runs -> !view.runs.isNullOrEmpty()
        else -> false
    }
    val back: () -> Unit = {
        val searchFocused = activeList?.focused == true
        focus.clearFocus()
        when {
            discard -> discard = false
            review != null || view.busy -> session.back()
            view.screen == CronScreen.Jobs && directory.focusSearch -> {
                directory.focusSearch = false
                directory.query = ""
            }
            view.screen == CronScreen.Jobs && view.quickOpen -> session.back()
            activeList != null && activeList.query.isNotEmpty() -> activeList.query = ""
            searchFocused -> Unit
            view.dirty -> discard = true
            else -> {
                if (keyboard) when (view.screen) {
                    CronScreen.Detail -> directory.returning = view.selected?.id
                    CronScreen.Transcript -> history.returning = view.run?.key
                    else -> Unit
                }
                if (!session.back()) onClose()
            }
        }
    }
    val refresh: () -> Unit = {
        focus.clearFocus()
        scope.launch { session.refresh() }
    }
    val events = CronEvents(session, scope, back, refresh) { focus.clearFocus() }
    BackHandler(enabled = review != null || view.screen != CronScreen.Jobs || view.busy || view.quickOpen ||
        directory.query.isNotEmpty() || directory.focused || directory.focusSearch, onBack = back)

    val title = when {
        review != null -> "Review changes"
        view.screen == CronScreen.Detail -> "Job details"
        view.screen == CronScreen.Editor -> if (view.form?.action == CronAction.Edit) "Edit job" else "New job"
        view.screen == CronScreen.Runs -> "Run history"
        view.screen == CronScreen.Transcript -> "Run details"
        view.screen == CronScreen.Notes -> "Job scratchpad"
        else -> "Jobs"
    }
    Column(
        Modifier.fillMaxSize().imePadding().testTag("openclaw:jobs").semantics { paneTitle = title }
            .onPreviewKeyEvent { e ->
                val command = e.isCtrlPressed || e.isMetaPressed
                when {
                    e.type != KeyEventType.KeyDown -> false
                    e.key == Key.Escape -> { if (e.nativeKeyEvent.repeatCount == 0) back(); true }
                    !command || review != null || view.busy || discard -> false
                    e.key == Key.F && activeList != null && canSearch -> {
                        scope.launch {
                            activeList.list.scrollToItem(0)
                            activeList.focusSearch = true
                        }
                        true
                    }
                    e.key == Key.R && (!view.dirty || view.stale) &&
                        (!view.uncertain || view.screen == CronScreen.Jobs) -> { refresh(); true }
                    e.key == Key.N && view.screen == CronScreen.Jobs && view.allows(link.owner, CronAction.Create) -> {
                        session.edit(CronAction.Create, null)
                        true
                    }
                    e.key == Key.Enter && view.form != null -> { view.form?.let { events.review(it.action, view) }; true }
                    e.key == Key.Enter && view.screen == CronScreen.Jobs && view.quickOpen -> {
                        session.edit(CronAction.Create, null, fromQuick = true)
                        true
                    }
                    else -> false
                }
            }.focusRequester(rootFocus).focusable(enabled = keyboard),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        view.work?.let { work ->
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                Text(work.label, style = MaterialTheme.typography.bodyMedium)
            }
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            val split = maxWidth >= 900.dp && LocalDensity.current.fontScale <= 1.4f
            val width = if (split && view.screen == CronScreen.Detail && review == null) 1180.dp else 780.dp
            Box(Modifier.widthIn(max = width).fillMaxSize()) {
                when {
                    review != null -> key(review) { CronReviewPage(view, review, events) }
                    view.screen == CronScreen.Editor -> CronEditor(view, events, editorScroll, now)
                    view.screen == CronScreen.Notes -> CronNotesPage(view, events, notesScroll)
                    view.screen == CronScreen.Transcript -> CronTranscriptPage(view, events, transcript)
                    view.screen == CronScreen.Runs -> CronRunsPage(view, events, history)
                    view.screen == CronScreen.Detail && split -> Row(Modifier.fillMaxSize()) {
                        Box(Modifier.weight(0.42f)) { CronDirectoryPage(view, events, directory, now, reset) }
                        VerticalDivider()
                        Box(Modifier.weight(0.58f)) { CronDetailPage(view, events, detailScroll, now) }
                    }
                    view.screen == CronScreen.Detail -> CronDetailPage(view, events, detailScroll, now)
                    else -> CronDirectoryPage(view, events, directory, now, reset)
                }
            }
        }
    }
    if (discard) AlertDialog(
        onDismissRequest = { discard = false },
        title = { Text("Discard your changes?") },
        text = { Text("This local draft for @${link.owner.profile} will be lost.") },
        confirmButton = {
            TextButton(onClick = { discard = false; session.back(discard = true) }) {
                Text("Discard changes", color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = { TextButton(onClick = { discard = false }) { Text("Keep editing") } },
    )
}
