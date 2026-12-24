package com.hqbot.android.tileschedule

import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import com.hqbot.android.library.*
import kotlinx.coroutines.delay

/** Optional drop-in for an item in Tile updates, or a LibMenu item in Page options. */
@Composable
internal fun TileSchedulingEntry(
    tiles: TileWorkspace, board: TileBoard, pin: TilePin?, page: String,
    dismiss: () -> Unit = {}, onReturn: (() -> Unit)? = null
) {
    val host = tiles.host
    val title = when {
        pin == null -> "Page updates"
        pin.jobId.isBlank() -> "Schedule updates"
        else -> "Manage schedule"
    }
    val open = {
        val parent = host.panels.lastOrNull()
        host.push(title) {
            val close: () -> Unit = {
                host.pop()
                // The existing Tile updates panel captures its original pin and caches its job list.
                // Reopen just that panel with the confirmed link, preserving the dashboard underneath.
                if (onReturn != null) onReturn()
                else if (pin != null && parent?.title == "Tile updates" && host.panels.lastOrNull() === parent) {
                    val latest = tiles.load.result ?: board
                    val current = latest.pins.singleOrNull { it.id == pin.id && it.source == pin.source }
                    if (current != null) {
                        host.pop()
                        host.updates(tiles, latest, current)
                    }
                }
            }
            GuardEdits(host, dirty = { false }, cancel = close)
            TileScheduling(tiles, board, pin, page, close)
        }
    }
    val enabled = !host.busy && !tiles.load.loading
    if (pin == null) LibItem(title, dismiss, Icons.Outlined.Schedule, enabled = enabled, action = open)
    else LibLine(title, icon = Icons.Outlined.Schedule, enabled = enabled, click = open)
}

private class ScheduleScreen(
    val tiles: TileWorkspace, var board: TileBoard, var pin: TilePin?, val page: String,
    val api: HqApi, val scheduler: TileScheduler
) {
    val host = tiles.host
    val load = LibraryLoad<ScheduleView>()
    var foreground by mutableStateOf(false)
    var review by mutableStateOf<ScheduleReview?>(null)
    var detail by mutableStateOf<Pair<ScheduleRow, FailedRun>?>(null)
    var report by mutableStateOf<ScheduleReport?>(null)
    var notice by mutableStateOf<String?>(null)
    var frequency by mutableStateOf<Frequency?>(null)
    var reveal by mutableIntStateOf(0)
    private var session = 0
    private val refreshed = mutableSetOf<Pair<JobKey, Long>>()

    val ready get() = foreground && !host.busy && !load.loading && !tiles.load.loading && load.failure == null
    val editable get() = ready && !api.readOnly && load.result?.readOnly == false

    fun visible(value: Boolean) {
        if (foreground == value) return
        foreground = value
        scheduler.foreground(value)
        if (!value) {
            session++
            review = null
            detail = null
        } else if (load.result != null || load.failure != null) load.refresh()
    }

    fun refresh() {
        if (!foreground || host.busy || load.loading || review != null || detail != null) return
        notice = null
        if (load.failure == STALE) {
            host.submit(request = { scheduler.refreshBoard(board, pin, page) }, failed = ::problem) { next ->
                adopt(next)
                report = null
                frequency = null
                load.refresh(clear = true)
            }
        } else load.refresh()
    }

    private fun adopt(next: TileBoard) {
        val id = pin?.id
        board = next
        pin = next.pins.singleOrNull { it.id == id }
        tiles.undo = null
        tiles.load.result = next
    }

    private fun problem(error: Exception) {
        notice = (error as? ScheduleProblem)?.note ?: UNAVAILABLE
        reveal++
    }

    fun inspect(row: ScheduleRow) {
        val view = load.result ?: return
        if (!ready) return
        val current = session
        notice = null
        host.submit(request = { scheduler.inspectFailure(view, row) }, failed = ::problem) {
            if (current == session && foreground) detail = row to it
        }
    }

    fun prepare(
        action: ScheduleAction, targets: List<ScheduleRow>? = null,
        choice: Frequency? = null, failed: FailedRun? = null
    ) {
        val view = load.result ?: return
        if (!editable || review != null) return
        val current = session
        notice = null
        detail = null
        host.submit(request = {
            scheduler.review(view, action, targets ?: view.targets(action), choice, failed)
        }, failed = ::problem) { plan ->
            if (current == session && foreground) review = plan
        }
    }

    fun confirm(plan: ScheduleReview, simulate: Boolean) {
        if (review !== plan || !editable) return
        review = null
        report = null
        host.submit(request = {
            if (simulate && api is TileScheduleDemo) api.applyWithOneSkippedCheck { scheduler.apply(plan) }
            else scheduler.apply(plan)
        }, failed = { failure -> problem(failure); load.refresh() }) { result ->
            report = result
            result.board?.let(::adopt)
            if (result.affected.isNotEmpty()) {
                frequency = null
                val owners = result.affected.map { it.row.pin.profile }.toSet()
                board.pins.filter { it.profile in owners && it.live == "jobs" }.forEach {
                    tiles.preview(it).takeIf { preview -> preview.approved }?.retry()
                }
            }
            // Force a fresh read before exposing any action, including retry.
            load.refresh(clear = true)
            reveal++
        }
    }

    fun completed(view: ScheduleView) {
        val last = report ?: return
        report = last.reconciled(view)
        if (!last.action.startsRun) return
        for (result in last.results) {
            val job = view.rows.firstOrNull { it.key == result.row.key }?.job ?: continue
            if (result.effect != Effect.Skipped && job.failure == null && job.settledAfter(result.row.job?.lastRun ?: 0) &&
                refreshed.add(job.key to job.lastRun)) {
                view.board.pins.filter { it.profile == job.key.owner && it.jobId == job.key.id }.forEach {
                    tiles.preview(it).takeIf { state -> state.approved }?.retry()
                }
            }
        }
    }
}

/** Full content under LibraryHost's existing app bar. No route, chat, selected Bot or preview changes. */
@Composable
internal fun TileScheduling(
    tiles: TileWorkspace, board: TileBoard, pin: TilePin?, page: String, onClose: () -> Unit
) {
    val client = tiles.host.client
    val context = LocalContext.current.applicationContext
    val screen = remember(tiles, board, pin, page) {
        val api = tileScheduleApi(client.api)
        val writes = if (api is TileScheduleDemo) api.writes else {
            val prefs = context.getSharedPreferences("hq.tile.schedule.receipts", Context.MODE_PRIVATE)
            ScheduleWrites({ prefs.getString(it, null) }) { key, value ->
                // Off the main thread. A receipt must be durable before a POST or PUT starts.
                prefs.edit().putString(key, value).commit()
            }
        }
        ScheduleScreen(tiles, board, pin, page, api, TileScheduler(api, writes, client::checkScope))
    }
    LibraryKeys(tiles.host, reload = screen::refresh)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(screen, lifecycle) {
        val observer = LifecycleEventObserver { _, _ ->
            screen.visible(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        }
        lifecycle.addObserver(observer)
        screen.visible(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        onDispose {
            lifecycle.removeObserver(observer)
            screen.visible(false)
        }
    }
    val load = screen.load
    if (screen.foreground) load.read {
        screen.scheduler.load(screen.board, screen.pin, screen.page)
    }
    val view = load.result
    val report = screen.report
    LaunchedEffect(screen, view) { if (view != null) screen.completed(view) }
    // Recheck an acknowledged run only while this screen is visible. No write is ever launched by an effect.
    LaunchedEffect(screen, report, screen.foreground) {
        if (!screen.foreground || report == null || !report.action.startsRun) return@LaunchedEffect
        for (wait in listOf(4L, 8L, 15L, 30L, 60L)) {
            delay(wait * 1000)
            val rows = load.result?.rows ?: break
            if (rows.none { row -> (row.job?.running == true || row.waiting) &&
                    report.results.any { it.row.key == row.key } }) break
            if (screen.ready) screen.refresh()
        }
    }
    val list = rememberLazyListState()
    LaunchedEffect(screen.reveal) { if (screen.reveal > 0) list.requestScrollToItem(0) }
    LazyColumn(
        Modifier.fillMaxSize().testTag(if (pin == null) "tile.schedule.page" else "tile.schedule"),
        state = list, contentPadding = PaddingValues(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        item {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                val title = if (pin != null) joinDetails((view?.pin ?: pin).displayName(), ownerLabel(pin.profile))
                    else (view?.pageName ?: scheduleLabel(board.page(page).name, "Tiles"))
                LibTitle(title, Modifier.weight(1f))
                LibIcon(Icons.Outlined.Refresh, "Refresh schedules", !load.loading && !tiles.host.busy,
                    Modifier.testTag("tile.schedule.refresh"), action = screen::refresh)
            }
            if (load.loading || view == null && load.failure == null) LoadingLine("Checking schedules…")
            load.failure?.let { LibNotice(LibraryNotice(it, true, if (it == STALE) "Refresh Tiles" else "Refresh", screen::refresh)) }
            screen.notice?.let { LibNotice(LibraryNotice(it, true, "Refresh", screen::refresh)) }
            if (view?.readOnly == true || screen.api.readOnly) LibDetail(LOCKED, Modifier.padding(8.dp))
        }
        if (report != null) item { Results(screen, report, view) }
        if (view != null) {
            if (view.isPage) item { PageControl(screen, view) }
            if (view.rows.isEmpty()) item {
                LibEmpty("No linked schedules", "Open a tile’s actions and choose Tile updates to schedule it.")
            }
            items(view.rows, key = { it.tag }) { row ->
                if (!row.linked) NewSchedule(screen, row) else LinkedSchedule(screen, row, view.isPage)
            }
        }
        item {
            TextButton(onClick = onClose, enabled = !tiles.host.busy,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tile.schedule.done")) { Text("Done") }
        }
    }
    screen.detail?.let { (row, run) ->
        FailedRunDialog(row, run, screen.editable && row.supports(ScheduleAction.Retry) && run.canRetry,
            dismiss = { screen.detail = null }) {
            screen.prepare(ScheduleAction.Retry, listOf(row), failed = run)
        }
    }
    screen.review?.let { plan ->
        ScheduleReviewDialog(plan, screen.api.demo, screen.editable,
            dismiss = { screen.review = null }) { simulate -> screen.confirm(plan, simulate) }
    }
}

@Composable
private fun Results(screen: ScheduleScreen, report: ScheduleReport, view: ScheduleView?) {
    val retry = view?.let(report::retryRows).orEmpty()
    LibSurface(Modifier.testTag("tile.schedule.results").semantics { liveRegion = LiveRegionMode.Polite }) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            if (report.results.size > 1) {
                val word = if (report.action.startsRun) "requested" else "updated"
                Text("${report.affected.size} of ${report.results.size} $word", style = MaterialTheme.typography.titleSmall)
            }
            report.results.filter { report.results.size == 1 || it.effect != Effect.Confirmed }.forEach { result ->
                val label = if (report.results.size == 1) "" else
                    joinDetails(result.row.name, ownerLabel(result.row.pin.profile)) + " · "
                LibDetail(label + result.message, error = result.effect in setOf(Effect.Unknown, Effect.Skipped, Effect.RunFailed))
            }
            if (retry.isNotEmpty()) TextButton(
                onClick = { screen.prepare(report.action, retry) }, enabled = screen.editable,
                modifier = Modifier.testTag("tile.schedule.retrySkipped")
            ) { Text("Review skipped jobs (${retry.size})") }
        }
    }
}

@Composable
private fun PageControl(screen: ScheduleScreen, view: ScheduleView) {
    if (view.rows.isEmpty()) return
    val eligible = view.rows.count { row ->
        listOf(ScheduleAction.Pause, ScheduleAction.Resume, ScheduleAction.Run, ScheduleAction.Retry).any(row::supports)
    }
    LibSurface {
        LibLine("Page updates", "$eligible of ${view.rows.size} linked jobs available · All Bots on this page",
            Icons.Outlined.Schedule)
        if (!view.readOnly && !screen.api.readOnly) {
            listOf(ScheduleAction.Pause to "Pause page", ScheduleAction.Resume to "Resume page",
                ScheduleAction.Run to "Update all now").forEach { (action, label) ->
                val count = view.targets(action).size
                TextButton(onClick = { screen.prepare(action) }, enabled = screen.editable && count > 0,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tile.schedule.page.${action.name.lowercase()}")) {
                    Text("$label ($count)")
                }
            }
            LibDetail("Shared jobs count once. Update all skips paused jobs and failed runs.",
                Modifier.padding(start = 12.dp, end = 12.dp, bottom = 12.dp))
        }
    }
}

@Composable
private fun NewSchedule(screen: ScheduleScreen, row: ScheduleRow) {
    val existing = row.job
    LibSurface {
        if (row.issue != null) {
            LibLine("Schedule unavailable", row.issue)
        } else if (existing != null) {
            LibLine("Existing schedule", joinDetails(existing.title, existing.timing, existing.status))
            LibDetail("Link this job without creating a second schedule.", Modifier.padding(horizontal = 12.dp))
            ScheduleButton("Link schedule", "tile.schedule.link", screen.editable && row.supports(ScheduleAction.Link)) {
                screen.prepare(ScheduleAction.Link)
            }
        } else {
            LibLine("Keep this tile up to date", "The Bot refreshes the same file on the gateway.", Icons.Outlined.Schedule)
            FrequencyPicker(screen, row)
        }
    }
}

@Composable
private fun LinkedSchedule(screen: ScheduleScreen, row: ScheduleRow, page: Boolean) {
    val job = row.job
    val suffix = if (page) ".${row.tag}" else ""
    LibSurface(Modifier.testTag("tile.schedule.job$suffix")) {
        if (page) LibLine(row.name, joinDetails(ownerLabel(row.pin.profile),
            if (row.linkCount > 1) "${row.linkCount} links" else ""))
        if (job != null) {
            LibLine(job.title, joinDetails(job.timing, job.timeZone, job.status), Icons.Outlined.Schedule)
            Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                LibDetail(joinDetails(job.model, job.delivery))
                if (job.lastRun > 0) LibDetail("Last run · ${dateLabel(job.lastRun)}")
                if (job.link.next > 0 && !job.paused && !job.completed) LibDetail("Next run · ${dateLabel(job.link.next)}")
                if (job.failure != null) LibDetail(job.failure.title, error = true)
                if (job.paused && !job.completed) LibDetail("Resume the schedule before running an update.")
            }
            if (job.failure != null) TextButton(onClick = { screen.inspect(row) }, enabled = screen.ready,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tile.schedule.failure$suffix")) {
                Text("View failed run")
            }
        }
        if (row.issue != null) LibDetail(row.issue, Modifier.padding(12.dp), error = !row.waiting && row.issue != LOCKED)
        if (!screen.api.readOnly && row.supports(ScheduleAction.Run)) {
            ScheduleButton("Update now", "tile.schedule.run$suffix", screen.editable, primary = !page) {
                screen.prepare(ScheduleAction.Run, listOf(row))
            }
        }
        if (!page && !screen.api.readOnly && row.supports(ScheduleAction.Resume)) {
            ScheduleButton("Resume updates", "tile.schedule.resume", screen.editable) { screen.prepare(ScheduleAction.Resume) }
        }
    }
    if (!page && !screen.api.readOnly && row.supports(ScheduleAction.Change)) {
        LibTitle("Frequency")
        LibSurface { FrequencyPicker(screen, row) }
    }
}

@Composable
private fun FrequencyPicker(screen: ScheduleScreen, row: ScheduleRow) {
    val new = row.job == null
    val frequency = screen.frequency ?: row.job?.frequency ?: Frequency.Daily.takeIf { new }
    val options = Frequency.entries.associate { it.name to it.label }
    Box(Modifier.testTag("tile.schedule.frequency")) {
        LibChoice("How often", frequency?.name ?: row.job?.timing.orEmpty(), options) { name ->
            if (screen.editable) screen.frequency = Frequency.valueOf(name)
        }
    }
    val zone = row.job?.timeZone ?: "Gateway time"
    LibDetail(joinDetails(zone, frequency?.estimate), Modifier.padding(horizontal = 12.dp))
    if (new && screen.api.demo) LibDetail("In this demo the first update fails so you can try recovery.",
        Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
    ScheduleButton(if (new) "Review schedule" else "Review frequency", if (new) "tile.schedule.create" else "tile.schedule.change",
        screen.editable && frequency != null && (new || frequency != row.job?.frequency), primary = new) {
        screen.prepare(if (new) ScheduleAction.Create else ScheduleAction.Change, choice = frequency)
    }
}

@Composable
private fun ScheduleButton(label: String, tag: String, enabled: Boolean, primary: Boolean = true, click: () -> Unit) {
    val modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp).fillMaxWidth().heightIn(min = 48.dp).testTag(tag)
    if (primary) Button(onClick = click, modifier = modifier, enabled = enabled) { Text(label) }
    else FilledTonalButton(onClick = click, modifier = modifier, enabled = enabled) { Text(label) }
}
