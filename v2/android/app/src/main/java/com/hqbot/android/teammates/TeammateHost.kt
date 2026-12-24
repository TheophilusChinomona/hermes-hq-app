package com.hqbot.android.teammates

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

internal val LocalActivityScroll = staticCompositionLocalOf<LazyListState> { error("Missing activity panel") }

/**
 * Mount exactly once beside chat, outside the transcript list. With observe=true this
 * performs visible, authenticated reads only. A failed read stops its loop. The host
 * decides whether to mount automatic reads or call the four refresh functions itself.
 */
@Composable
fun TeammateHost(
    controller: TeammateController,
    observe: Boolean = false,
    onOpenChat: ((TeammateTarget) -> Unit)? = null,
    onOpenStep: ((TeammateStep) -> Unit)? = null,
) {
    key(controller) { ActiveTeammateHost(controller, observe, onOpenChat, onOpenStep) }
}

@Composable
private fun ActiveTeammateHost(
    controller: TeammateController, observe: Boolean,
    onOpenChat: ((TeammateTarget) -> Unit)?, onOpenStep: ((TeammateStep) -> Unit)?,
) {
    val state by controller.state.collectAsStateWithLifecycle()
    val nav by controller.navigation.collectAsStateWithLifecycle()
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val access = controller.access()
    val resumed = lifecycle.isAtLeast(Lifecycle.State.RESUMED) && access?.foreground == true
    val page = nav.page
    val review = nav.review
    if (review != null) {
        val selected = state.helpers.singleOrNull { it.id == review.identity.id }
        if (!resumed || selected == null || !controller.eligible(selected, review.action)) {
            SideEffect { controller.cancelReview(review) }
            return
        }
    }
    if (resumed) {
        if (observe && access?.connected == true) ObserveActivity(controller, state, nav)
        LaunchedEffect(state.completionUntil, state.waits) {
            val next = (state.waits.mapNotNull { it.sinceMillis?.plus(86_400_000L) } +
                listOfNotNull(state.completionUntil)).minOrNull()
            if (next != null) {
                delay((next - controller.now()).coerceAtLeast(1L))
                controller.expire()
            }
        }
    }
    if (page == null || access == null || !access.foreground) return
    val jobs = rememberCoroutineScope()
    val request = nav.pages.filterIsInstance<TeamPage.Helpers>().lastOrNull()?.requestKey
    val helpers = if (request == null) state.helpers else state.helpersFor(request)
    val group = (page as? TeamPage.Updates)?.let { state.groupFor(it.member) }
    val paneName = when {
        review != null -> if (review.action == HelperAction.Stop) "Stop this helper?" else "Review guidance"
        page is TeamPage.Helpers || page is TeamPage.Child -> "Helpers"
        page is TeamPage.Reports -> "Reports & Steps"
        page is TeamPage.Waits -> "Waiting on teammates"
        page is TeamPage.Progress -> "Task progress"
        page is TeamPage.Step -> page.item.title
        else -> group?.title ?: "Updates"
    }
    val showBack = nav.pages.size > 1 || review != null
    val positions = remember { mutableMapOf<TeamPage, LazyListState>() }
    val position = remember(page) {
        positions.getOrPut(page) {
            val index = if (page is TeamPage.Updates) group?.members?.indexOfFirst { it.key == page.member } else null
            LazyListState((index ?: 0).coerceAtLeast(0), 0)
        }
    }
    SideEffect { positions.keys.retainAll(nav.pages.toSet()) }
    val backLabel = when {
        review != null -> "Cancel review"
        page is TeamPage.Child && nav.pages.dropLast(1).lastOrNull() is TeamPage.Helpers -> "All helpers"
        else -> "Back"
    }
    Dialog(
        onDismissRequest = { controller.back() },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(12.dp),
            contentAlignment = Alignment.Center) {
            Surface(
                Modifier.widthIn(max = 680.dp).fillMaxWidth().wrapContentHeight()
                    .semantics { paneTitle = paneName }
                    .onPreviewKeyEvent {
                        if (it.key == Key.Escape) {
                            if (it.type == KeyEventType.KeyUp) controller.back()
                            true
                        } else false
                    },
                shape = RoundedCornerShape(22.dp), color = MaterialTheme.colorScheme.surface,
                tonalElevation = 2.dp,
            ) {
                Column(Modifier.fillMaxWidth()) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        if (showBack) IconButton(onClick = { controller.back() }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, backLabel)
                        } else Spacer(Modifier.width(12.dp))
                        Text(paneName, Modifier.weight(1f).semantics { heading() },
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 2, overflow = TextOverflow.Ellipsis)
                        if (review == null) {
                            val refresh: (suspend () -> Boolean)? = when {
                                page is TeamPage.Helpers && controller.permits(TeammateMethod.Helpers) ->
                                    controller::refreshHelpers
                                page is TeamPage.Waits && controller.permits(TeammateMethod.Waits) ->
                                    controller::refreshWaits
                                page is TeamPage.Progress && controller.canRefreshProgress &&
                                    state.progress != null && state.progress?.runId == page.runId -> controller::refreshProgress
                                else -> null
                            }
                            if (refresh != null) IconButton(
                                onClick = { jobs.launch { refresh() } },
                                enabled = resumed && state.loading.isEmpty() && !state.readingProgress,
                            ) {
                                Icon(Icons.Default.Refresh, if (page is TeamPage.Progress) "Refresh progress" else "Refresh $paneName")
                            }
                            IconButton(onClick = { controller.back(all = true) }) {
                                Icon(Icons.Default.Close, "Close activity")
                            }
                        }
                    }
                    if (review == null && (page is TeamPage.Child || page is TeamPage.Helpers) &&
                        helpers.isNotEmpty() && nav.pages.none { it is TeamPage.Reports }) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Text(helpers.summary(), Modifier.weight(1f), style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2,
                                overflow = TextOverflow.Ellipsis)
                            TextButton(onClick = { controller.open(TeamPage.Reports(request)) },
                                modifier = Modifier.widthIn(max = 164.dp), enabled = state.busyChild == null) {
                                Text("Reports & Steps", maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                    HorizontalDivider()
                    Box(Modifier.fillMaxWidth().weight(1f, fill = false)) {
                        CompositionLocalProvider(LocalActivityScroll provides position) {
                          key(page, review) {
                            when {
                                review != null -> ReviewContent(controller, review, resumed) {
                                    jobs.launch { controller.confirm(review) }
                                }
                                page is TeamPage.Helpers -> HelperList(controller, helpers, state, false)
                                page is TeamPage.Reports -> HelperList(controller, helpers, state, true)
                                page is TeamPage.Child -> HelperDetail(controller, state, nav, page.id, resumed)
                                page is TeamPage.Waits -> WaitDetails(controller, state, onOpenChat)
                                page is TeamPage.Progress -> ProgressDetails(controller, state, page.runId)
                                page is TeamPage.Step -> StepDetails(controller, state, page.item, onOpenStep)
                                page is TeamPage.Updates -> UpdateDetails(controller, group, page.member)
                                page is TeamPage.History -> HistoryDetails(controller, state.updates)
                                else -> Unit
                            }
                          }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ObserveActivity(controller: TeammateController, state: TeammateState, nav: TeamNavigation) {
    val canList = controller.permits(TeammateMethod.Helpers)
    val hasLive = state.helpers.any { it.status.live && it.callId == null }
    val canWait = controller.permits(TeammateMethod.Waits)
    val canRead = controller.permits(TeammateMethod.Progress)
    val changed by controller.cardChanges.collectAsStateWithLifecycle()
    val selected = state.helpers.firstOrNull { it.id == nav.selected && it.verified && it.status.live }
    val tail = selected?.id?.takeIf { controller.permits(TeammateMethod.Output) }
    val reviewing = nav.review != null || state.busyChild != null
    LaunchedEffect(canList, hasLive, reviewing) {
        if (!canList || reviewing || TeammateMethod.Helpers in controller.state.value.stale) return@LaunchedEffect
        var wait = 5000L
        if (hasLive && state.helpers.all { !it.status.live || it.verified }) delay(wait)
        while (true) {
            val before = controller.state.value.helpers
            if (!controller.refreshHelpers()) break
            val after = controller.state.value.helpers
            if (after.none { it.status.live && it.callId == null }) break
            delay(wait)
            wait = if (before == after) minOf(30000L, wait * 2) else 5000L
        }
    }
    LaunchedEffect(canWait) {
        if (!canWait || TeammateMethod.Waits in controller.state.value.stale) return@LaunchedEffect
        while (controller.refreshWaits()) delay(if (controller.state.value.waits.isEmpty()) 30000L else 5000L)
    }
    LaunchedEffect(canRead, changed) {
        if (!canRead) return@LaunchedEffect
        // Coalesce changes during a manual read. No retries on a failed transport.
        val settled = controller.state.first { TeammateMethod.Progress !in it.loading }
        if (TeammateMethod.Progress !in settled.stale) controller.refreshProgress()
    }
    LaunchedEffect(tail) {
        if (tail == null || TeammateMethod.Output in controller.state.value.stale) return@LaunchedEffect
        var wait = 2000L
        var last: String? = null
        while (controller.refreshOutput(tail)) {
            val output = controller.state.value.helpers.singleOrNull { it.id == tail }?.output
            wait = if (last == output) minOf(16000L, wait * 2) else 2000L
            last = output
            delay(wait)
        }
    }
}

@Composable
private fun HistoryDetails(controller: TeammateController, groups: List<SavedGroup>) {
    LazyColumn(state = LocalActivityScroll.current, contentPadding = PaddingValues(10.dp)) {
        items(groups.asReversed(), key = { it.anchor }) { group ->
            ActivityRow(Icons.Default.History, group.title, group.subtitle()) {
                controller.open(TeamPage.Updates(group.anchor))
            }
        }
        if (groups.isEmpty()) item { ActivityHint("No saved updates in this chat.") }
    }
}
