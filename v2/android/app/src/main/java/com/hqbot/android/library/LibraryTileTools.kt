package com.hqbot.android.library

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

internal fun LibraryHost.versionHistory(pin: TilePin) {
    val file = pin.file ?: return
    val load = LibraryLoad<TileHistory>()
    push("Versions", actions = {
        LibIcon(Icons.Outlined.Refresh, "Refresh versions", !busy && !load.loading) { load.refresh() }
    }) {
        LibraryKeys(this, reload = { load.refresh() })
        load.read { client.versions(file) }
        val list = load.result
        androidx.compose.runtime.LaunchedEffect(list, load.failure) {
            if (load.failure != null) verifiedVersions[pin.source] = -1
            else if (list != null) verifiedVersions[pin.source] = list.current
        }
        LazyColumn(Modifier.fillMaxSize().testTag("tile.versions.sheet"), contentPadding = PaddingValues(bottom = 18.dp)) {
            item {
                LibTitle(joinDetails(pin.name, botName(pin.profile)))
                if (load.loading) LoadingLine("Reading versions…")
                load.failure?.let { LibNotice(LibraryNotice(it, true, "Retry") { load.refresh() }) }
            }
            if (list != null) {
                if (list.versions.isEmpty()) item {
                    LibEmpty("No saved versions", "Versions saved beside this page will appear here.")
                }
                libRows(list.versions, { "version.${it.number}" }) { row ->
                    LibLine(joinDetails("Version ${row.number}", if (row.number == list.current) "Current" else ""),
                        joinDetails(dateLabel(row.at), row.description), Icons.Outlined.History,
                        enabled = !busy && !load.loading && load.failure == null) {
                        submit(request = { client.savedVersion(list, row) },
                            failed = { failure -> problem(failure.reason(), "Refresh") { notice = null; load.refresh() } }) { bytes ->
                            showLocal(LocalSelection(exportName(pin.name + " v${row.number}.html"), bytes,
                                "Version ${row.number} · " + botName(file.profile)))
                        }
                    }
                }
                if (list.versions.isNotEmpty()) item {
                    LibDetail("Open a version to preview or save a copy. The original page stays in place.", Modifier.padding(10.dp))
                }
            }
        }
    }
}

internal fun LibraryHost.updates(tiles: TileWorkspace, board: TileBoard, pin: TilePin) {
    val load = LibraryLoad<List<TileJob>>()
    val search = LibraryFinder()
    push("Tile updates", actions = {
        LibIcon(Icons.Outlined.Refresh, "Refresh updates", !busy && !load.loading) { load.refresh() }
    }) {
        val jobs = load.result
        val linked = jobs?.firstOrNull { it.id == pin.jobId }
        val options = jobs.orEmpty().filter {
            it.id != pin.jobId && (search.query.isBlank() || it.name.contains(search.query, true) ||
                it.schedule.contains(search.query, true) || it.id.contains(search.query, true))
        }
        val editable = !board.readOnly && !busy && !load.loading && load.failure == null
        LibraryKeys(this, if (board.readOnly) null else search) { load.refresh() }
        load.read { client.tileJobs(pin) }
        fun link(job: TileJob?) {
            val action = if (job == null) "Unlink job" else "Link job"
            val title = if (job == null) "Unlink this job from “${pin.name}”?"
                else "Link “${job.name}” to “${pin.name}”?"
            confirm(title, "Only the link in Tiles changes. The job’s instructions and schedule stay the same.", action) {
                tiles.save(board, BoardEdit.Job(pin.id, job), true, if (job == null) "Job unlinked" else "Job linked")
            }
        }
        fun toggle(job: TileJob) {
            val pause = !job.paused
            val action = if (pause) "Pause" else "Resume"
            val detail = if (pause) "This pauses the job everywhere it is used."
                else "Scheduled runs can use model tokens and deliver results to the job’s configured destinations."
            confirm("$action “${job.name}”?", joinDetails(botName(pin.profile), job.schedule) + "\n\n" + detail, action, pause) {
                submit(request = { client.setPaused(pin, job, pause) }, failed = { error ->
                    problem(error.reason(), "Refresh") { notice = null; load.refresh(true) }
                }) {
                    message(if (pause) "Updates paused" else "Updates resumed")
                    load.refresh(true)
                    board.pins.filter { it.profile == job.profile && it.live == "jobs" }.forEach { tiles.preview(it).retry() }
                }
            }
        }
        Column(Modifier.fillMaxSize().testTag("tile.updates")) {
            if (load.loading) LoadingLine("Checking updates…")
            load.failure?.let { LibNotice(LibraryNotice(it, true, "Retry") { load.refresh() }) }
            if (jobs != null) {
                if (!board.readOnly) LibSearch(search, "Find a scheduled job")
                LazyColumn(Modifier.fillMaxWidth().weight(1f), contentPadding = PaddingValues(bottom = 20.dp)) {
                    item { LibTitle(joinDetails(pin.name, botName(pin.profile))) }
                    if (search.query.isBlank() && !board.readOnly) item {
                        LibSurface { com.hqbot.android.tileschedule.TileSchedulingEntry(tiles, board, pin, pin.page) }
                    }
                    if (linked != null && search.query.isBlank()) item {
                        LibSurface {
                            LibLine(linked.name, joinDetails(linked.schedule, linked.model), Icons.Outlined.Schedule)
                            LibLine("Latest status", linked.status)
                            if (!linked.paused && linked.next > 0) LibLine("Next run", dateLabel(linked.next))
                            LibLine("Run history", icon = Icons.Outlined.History) { runHistory(linked) }
                            if (!board.readOnly && linked.editable) LibLine(if (linked.paused) "Resume updates" else "Pause updates",
                                icon = if (linked.paused) Icons.Outlined.PlayArrow else Icons.Outlined.Pause, enabled = editable) {
                                toggle(linked)
                            }
                            if (!board.readOnly) LibLine("Unlink job", icon = Icons.Outlined.LinkOff, enabled = editable) { link(null) }
                        }
                        if (linked.status.startsWith("Failed") || linked.status.startsWith("Late")) {
                            TextButton(onClick = {
                                draft("Investigate the latest run of job “${linked.name}” (${linked.id}) for this tile.\n" +
                                    pin.value + "\nExplain what happened and propose a fix before making any changes.", pin.profile)
                            }) { Text(if (pin.profile == client.profile) "Ask about this run" else "Review with ${botName(pin.profile)}") }
                        }
                    }
                    if (linked == null && search.query.isBlank()) item {
                        LibSurface {
                            if (pin.jobId.isBlank()) LibLine("No linked job", "Refreshing a preview rereads the file without running a Bot.")
                            else {
                                LibLine("Linked job unavailable", "It may have moved or been removed from this Bot.")
                                if (!board.readOnly) LibLine("Unlink job", icon = Icons.Outlined.LinkOff, enabled = editable) { link(null) }
                            }
                        }
                    }
                    if (!board.readOnly) {
                        item {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                LibTitle(if (linked == null) "Link an existing job" else "Choose another job", Modifier.weight(1f))
                                LibIcon(Icons.Outlined.Search, "Search jobs") { search.focus() }
                            }
                        }
                        libRows(options, { "job:" + it.id }, search.query.isNotBlank()) { job ->
                            LibLine(job.name, joinDetails(if (job.suggested) "Suggested" else "", job.schedule, job.status),
                                Icons.Outlined.Link, enabled = editable) { link(job) }
                        }
                        if (options.isEmpty()) item {
                            LibDetail(if (search.query.isBlank()) "No other jobs for this Bot." else "No matching jobs.", Modifier.padding(10.dp))
                        }
                        item {
                            TextButton(onClick = {
                                draft("Propose a schedule to keep my tile “${pin.name}” up to date.\n" +
                                    pin.value + "\nExplain what it will read, how often it will run and what it will cost. Wait for approval before creating a job.",
                                    pin.profile)
                            }) { Text(if (pin.profile == client.profile) "Discuss a new schedule in chat" else "Review schedule draft") }
                        }
                    }
                }
            }
        }
    }
}

private fun LibraryHost.runHistory(job: TileJob) {
    val load = LibraryLoad<List<TileRun>>()
    push("Run history", actions = {
        LibIcon(Icons.Outlined.Refresh, "Refresh run history", !busy && !load.loading) { load.refresh() }
    }) {
        LibraryKeys(this, reload = { load.refresh() })
        load.read { client.jobRuns(job) }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
            item {
                LibTitle(joinDetails(job.name, botName(job.profile)))
                if (load.loading) LoadingLine("Reading history…")
                load.failure?.let { LibNotice(LibraryNotice(it, true, "Retry") { load.refresh() }) }
                if (load.result?.isEmpty() == true) LibEmpty("No runs yet", "This job doesn’t have a recorded run.")
            }
            libRows(load.result.orEmpty().withIndex().toList(), { "run:" + it.index }) { (_, run) ->
                LibLine(run.title, joinDetails(run.status, dateLabel(run.time)), Icons.Outlined.History)
            }
        }
    }
}
