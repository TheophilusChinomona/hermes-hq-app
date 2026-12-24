package com.hqbot.android.maintenance

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key as compositionKey
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.hqbot.android.HqApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun MaintenancePage(
    api: HqApi,
    current: () -> Boolean,
    busy: () -> Boolean,
    onReconnect: () -> Unit,
    onClose: () -> Unit,
    onRestarted: () -> Unit = {},
) {
    val target = MaintenanceTarget(api.accountId, api.profile, api.profiles.toList(), api.demo)
    val activeApi by rememberUpdatedState(api)
    val stillCurrent by rememberUpdatedState(current)
    val isBusy by rememberUpdatedState(busy)
    compositionKey(api, target) {
        var selectedScenario by remember { mutableStateOf(DemoScenario.Success) }
        var demoRevision by remember { mutableIntStateOf(0) }
        compositionKey(demoRevision) {
            val demo = remember { if (target.demo) MaintenanceDemo().apply { reset(selectedScenario) } else null }
            val session = remember {
                MaintenanceSession(
                    target,
                    demo ?: MaintenanceGateway { route, profile, actionId ->
                        api.request(route.requestPath(actionId), method = route.method, profile = profile)
                    },
                    current = {
                        activeApi === api && stillCurrent() && api.accountId == target.accountId && api.profile == target.profile &&
                            api.demo == target.demo && api.profiles == target.profiles
                    },
                    busy = { isBusy() },
                    readOnly = { api.readOnly },
                )
            }
            val state by session.state.collectAsStateWithLifecycle()
            val scope = rememberCoroutineScope()
            val valid = session.isCurrent()
            val restarted by rememberUpdatedState(onRestarted)
            LaunchedEffect(session, state.progress?.phase) {
                if (state.progress?.phase == RunPhase.Restarted && session.isCurrent()) restarted()
            }
            val occupied = isBusy()
            val locked = api.readOnly
            val owner = LocalLifecycleOwner.current
            DisposableEffect(session) { onDispose { session.close() } }
            LifecycleResumeEffect(session) {
                session.foreground(true)
                onPauseOrDispose { session.foreground(false) }
            }
            LaunchedEffect(valid, occupied, locked) {
                if (!valid || occupied || locked) session.invalidateReview()
            }

            // Monitoring only ever reads status. Resumption cannot replay a confirmation.
            val auto = state.progress?.automatic == true
            LaunchedEffect(session, owner, valid, auto) {
                if (valid && auto) owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                    while (true) {
                        val progress = session.state.value.progress?.takeIf { it.automatic } ?: break
                        delay(when {
                            demo != null -> 1_100L
                            progress.missed > 0 -> (progress.missed * 3_000L).coerceAtMost(10_000L)
                            progress.phase == RunPhase.Waiting -> 5_000L
                            else -> 2_000L
                        })
                        session.poll()
                    }
                }
            }

            val back: () -> Unit = {
                val review = session.state.value.review
                if (review != null) session.dismiss(review) else {
                    session.close()
                    onClose()
                }
            }
            BackHandler(onBack = back)
            val reconnect: () -> Unit = {
                if (session.isCurrent() && !isBusy() && session.state.value.reading == null) {
                    if (demo != null) demo.reconnect() else onReconnect()
                    if (session.state.value.progress?.pending == true) scope.launch { session.poll(manual = true) }
                }
            }
            val bot = if (demo != null) {
                MaintenanceDemo.bots.getOrElse(target.profiles.indexOf(target.profile)) { MaintenanceDemo.bots.first() }
            } else "@${target.profile}"
            Column(
                Modifier.fillMaxSize().testTag("maintenance.page").escape(back),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Row(
                    Modifier.widthIn(max = 680.dp).fillMaxWidth().padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    TextButton(onClick = back, modifier = Modifier.action("back")) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = null)
                        Text("Back")
                    }
                    Text(
                        "Gateway maintenance", Modifier.weight(1f).semantics { heading() },
                        style = MaterialTheme.typography.titleLarge,
                    )
                }
                if (!valid) {
                    StatusText("The gateway or Bot changed. Go back and reopen maintenance.", error = true)
                } else {
                    val writable = !locked && !occupied
                    val scroll = rememberScrollState()
                    LaunchedEffect(state.notice) {
                        if (state.notice != null) scroll.scrollTo(0)
                    }
                    // The demo may finish a request before Compose renders a loading
                    // frame. Reveal progress on the explicit action, never on each poll.
                    val showProgress: (suspend () -> Unit) -> Unit = { operation ->
                        scope.launch { scroll.scrollTo(0) }
                        scope.launch { operation() }
                    }
                    Column(
                        Modifier.widthIn(max = 680.dp).fillMaxWidth().verticalScroll(scroll)
                            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp)
                            .testTag("maintenance.content"),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        Detail("Current gateway · $bot")
                        if (locked) StatusText("Read-only gateway. You can check versions, progress and logs.", tag = "readOnly")
                        else if (occupied) StatusText("Work is pending. Wait for it to finish before making changes.", tag = "busy")
                        state.reading?.takeUnless { state.progress?.phase == RunPhase.Sending }?.let {
                            StatusText(it.words(), tag = "reading")
                        }
                        state.notice?.let { notice ->
                            StatusText(notice.words(), error = notice != MaintenanceNotice.OtherAction)
                            if (notice == MaintenanceNotice.NoStatus || notice == MaintenanceNotice.Unavailable ||
                                notice == MaintenanceNotice.UnknownWork || notice == MaintenanceNotice.NoLogs
                            ) ReconnectButton(reconnect, enabled = !occupied)
                        }
                        state.progress?.let { progress ->
                            ProgressGroup(
                                progress, state.reading == null, reconnectAllowed = !occupied,
                                refresh = { scope.launch { session.poll(manual = true) } },
                                reconnect = reconnect,
                            )
                        }
                        if (demo != null) DemoGroup(selectedScenario, state.free) { next ->
                            if (session.state.value.free) {
                                selectedScenario = next
                                demoRevision++
                            }
                        }
                        Group("Hermes updates") {
                            val check = state.check
                            if (check == null) Detail("Updates affect every Bot on this gateway.")
                            else {
                                StatusText(check.words(), tag = "version")
                                check.versionLine()?.let { Detail(it) }
                            }
                            if (check?.reviewable == true && !locked) {
                                Button(
                                    onClick = { scope.launch { session.review(MaintenanceAction.Update) } },
                                    enabled = state.free && writable,
                                    modifier = Modifier.action("reviewUpdate"),
                                ) { Text("Review update") }
                            }
                            OutlinedButton(
                                onClick = { scope.launch { session.check() } },
                                enabled = state.free,
                                modifier = Modifier.action("check"),
                            ) { Text("Check for updates") }
                        }
                        Group("Restart gateway") {
                            Detail("Restart the gateway for $bot. The connection may drop briefly.")
                            OutlinedButton(
                                onClick = { scope.launch { session.review(MaintenanceAction.Restart) } },
                                enabled = state.free && writable,
                                modifier = Modifier.action("reviewRestart"),
                            ) { Text("Review restart") }
                        }
                        Group("Progress and diagnostics") {
                            Detail("Follow an earlier request without sending it again.")
                            TextButton(
                                onClick = { showProgress { session.latest(MaintenanceAction.Update) } },
                                enabled = state.free, modifier = Modifier.action("updateProgress"),
                            ) { Text("Check update progress") }
                            TextButton(
                                onClick = { showProgress { session.latest(MaintenanceAction.Restart) } },
                                enabled = state.free, modifier = Modifier.action("restartProgress"),
                            ) { Text("Check restart progress") }
                            HorizontalDivider()
                            Detail("Counts from up to $LOG_LIMIT recent log entries for $bot and the gateway’s last update receipt. Log text stays hidden.")
                            OutlinedButton(
                                onClick = { scope.launch { session.diagnostics() } },
                                enabled = state.free, modifier = Modifier.action("diagnostics"),
                            ) { Text("Summarize logs") }
                            state.logs?.let { StatusText(it.words(), tag = "logs") }
                            if (state.inspected) {
                                Detail(state.lastReceipt?.words() ?: "No update receipt available.")
                            }
                        }
                    }
                    state.review?.takeIf { writable }?.let { review ->
                        ReviewDialog(
                            review, bot, demo != null,
                            cancel = { session.dismiss(review) },
                            confirm = { showProgress { session.confirm(review) } },
                        )
                    }
                }
            }
        }
    }
}

private fun Modifier.action(tag: String) = heightIn(min = 48.dp).testTag("maintenance.$tag")

private fun Modifier.escape(close: () -> Unit) = onPreviewKeyEvent {
    if (it.key == Key.Escape) {
        if (it.type == KeyEventType.KeyUp) close()
        true
    } else false
}

@Composable
private fun ReviewDialog(
    review: MaintenanceReview,
    bot: String,
    demo: Boolean,
    cancel: () -> Unit,
    confirm: () -> Unit,
) {
    val updating = review.action == MaintenanceAction.Update
    val scope = if (demo) "all five Bots on the demo gateway" else "every Bot on this gateway"
    val cancelFocus = remember { FocusRequester() }
    AlertDialog(
        onDismissRequest = cancel,
        modifier = Modifier.testTag("maintenance.review").escape(cancel),
        title = { Text(if (updating) "Update Hermes?" else "Restart gateway for $bot?") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (demo) Text("Offline demo. No live gateway will change.")
                if (updating) {
                    review.check?.versionLine()?.let { Text(it) }
                    Text("This updates Hermes for $scope and may restart their connections. You’re viewing $bot.")
                } else {
                    Text("The gateway for $bot will briefly disconnect. Replies could be interrupted.")
                }
                Text("Hermes reported no active work. HQ will check again and stop if work is pending.")
            }
        },
        confirmButton = {
            Button(onClick = confirm, modifier = Modifier.action("confirm")) {
                Text(if (updating) "Update Hermes" else "Restart gateway")
            }
        },
        dismissButton = {
            TextButton(onClick = cancel, modifier = Modifier.focusRequester(cancelFocus).action("cancel")) {
                Text("Cancel")
            }
            LaunchedEffect(review) { cancelFocus.requestFocus() }
        },
    )
}

@Composable
private fun Group(title: String, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
            content()
        }
    }
}

@Composable
private fun Detail(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun StatusText(text: String, error: Boolean = false, tag: String = "status") {
    Text(
        text, Modifier.testTag("maintenance.$tag").semantics { liveRegion = LiveRegionMode.Polite },
        style = MaterialTheme.typography.bodyLarge,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
    )
}

@Composable
private fun ReconnectButton(reconnect: () -> Unit, enabled: Boolean) {
    OutlinedButton(onClick = reconnect, enabled = enabled, modifier = Modifier.action("reconnect")) { Text("Reconnect") }
}

@Composable
private fun ProgressGroup(
    progress: MaintenanceProgress,
    enabled: Boolean,
    reconnectAllowed: Boolean,
    refresh: () -> Unit,
    reconnect: () -> Unit,
) {
    Group(if (progress.action == MaintenanceAction.Update) "Update progress" else "Restart progress") {
        StatusText(
            progress.words(),
            error = progress.phase in listOf(RunPhase.Failed, RunPhase.Declined, RunPhase.Interrupted, RunPhase.FollowUp),
            tag = "progress",
        )
        progress.summary?.let { Detail(it.words()) }
        if (progress.pending && progress.phase != RunPhase.Sending) {
            Detail(if (progress.automatic) "HQ is checking progress. Leaving this page stops the checks."
                else "Automatic checks paused. Check progress to resume. The request won’t be sent again.")
            if (progress.phase == RunPhase.Interrupted || !progress.automatic) {
                ReconnectButton(reconnect, enabled && reconnectAllowed)
            }
            TextButton(onClick = refresh, enabled = enabled, modifier = Modifier.action("refreshProgress")) {
                Text("Check progress")
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DemoGroup(scenario: DemoScenario, enabled: Boolean, choose: (DemoScenario) -> Unit) {
    Group("Offline demo") {
        Detail(MaintenanceDemo.bots.joinToString(" · "))
        Detail("Choose an outcome to start a fresh demo. No live gateway will change.")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DemoScenario.entries.forEach { option ->
                FilterChip(
                    selected = scenario == option, onClick = { choose(option) },
                    label = { Text(option.label) }, enabled = enabled,
                    modifier = Modifier.action("demo.${option.name}"),
                )
            }
        }
        TextButton(onClick = { choose(scenario) }, enabled = enabled, modifier = Modifier.action("resetDemo")) {
            Text("Reset demo")
        }
    }
}
