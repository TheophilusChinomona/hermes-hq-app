package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

private fun sampleHelpers(profile: String, opened: Long): SpawnAnswer {
    val active = timeNow() - opened < 15_000
    return SpawnAnswer(profile, when (profile) {
        "default" -> listOf(
            SpawnRecord("notes", "", "weekly", "Collect the review notes", "Sonnet", opened - 68000, 4,
                if (active) HelperPhase.RUNNING else HelperPhase.DONE),
            SpawnRecord("labels", "notes", "weekly", "Match labels to samples", "Sonnet", opened - 32000, 2, HelperPhase.DONE)
        )
        "ivy" -> listOf(SpawnRecord("brass", "", "finish", "Check the brass finishes", "Sonnet", opened - 96000, 3, HelperPhase.DONE))
        else -> emptyList()
    }, false)
}

internal suspend fun readHelpers(
    roster: List<String>,
    read: suspend (String) -> SpawnAnswer
): List<SpawnAnswer> = coroutineScope {
    val permits = Semaphore(4)
    roster.distinct().map { profile ->
        async {
            permits.withPermit {
                try {
                    withTimeoutOrNull(15_000) { read(profile).takeIf { it.profile == profile } }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) { null }
            }
        }
    }.awaitAll().filterNotNull()
}

@Composable internal fun SpawnTree(model: HqModel, api: MobileGateway) = key(api) {
    var saved by rememberSaveable { mutableStateOf(false) }
    val chats = model.workspaceChats(api, "spawn-tree")
    val restore = chats.back as? WorkspaceDetail.Helpers
    var filter by rememberSaveable { mutableStateOf(restore?.filter.orEmpty()) }
    val scroll = rememberLazyListState(restore?.index ?: 0, restore?.offset ?: 0)
    val opened = remember { timeNow() }
    val roster = model.bots.map { it.key }.distinct()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var revision by remember { mutableIntStateOf(0) }
    var snapshot by remember(roster) { mutableStateOf<List<SpawnAnswer>?>(null) }
    var failed by remember(roster) { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    val active = model.inForeground && model.online && model.nav.page == "spawn-tree" && !saved
    LaunchedEffect(Unit) { if (restore != null) chats.consumed() }
    LaunchedEffect(lifecycle, active, roster, revision) {
        if (!active) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (isActive && model.currentGateway(api) && model.api === api) {
                val answers = try {
                    busy = true
                    readHelpers(roster) { profile ->
                        if (api.demo) sampleHelpers(profile, opened)
                        else {
                            val owner = model.profileGateway(api, profile)
                            val response = owner.rpc("delegation.status")
                            if (!model.currentGateway(owner)) throw statusError(409)
                            SpawnAnswer.read(profile, response)
                        }
                    }
                } finally { busy = false }
                ensureActive()
                if (!model.currentGateway(api) || model.api !== api || !model.inForeground ||
                    model.nav.page != "spawn-tree" || roster != model.bots.map { it.key }.distinct()) break
                failed = answers.isEmpty()
                if (!failed) snapshot = answers
                val working = answers.any { bot ->
                    bot.records.any { it.phase == HelperPhase.RUNNING || it.phase == HelperPhase.QUEUED }
                }
                delay(when { failed -> 30_000L; working -> 3_000L; else -> 15_000L })
            }
        }
    }
    BackHandler(!saved && filter.isNotBlank()) { filter = "" }
    Column(Modifier.fillMaxSize()) {
        Segments(listOf("Live helpers", "Saved runs"), if (saved) 1 else 0) { saved = it == 1 }
        if (saved) {
            SavedSpawnRuns(api)
            return@Column
        }
        val values = snapshot
        if (values == null) {
            when {
                failed || !model.online -> EmptyState("Live helpers unavailable",
                    "Check the connection or open Saved runs to review earlier work.", "Retry") { revision++ }
                else -> LinearProgressIndicator(Modifier.fillMaxWidth().padding(20.dp))
            }
            return@Column
        }
        val threads = model.threads + model.chats.values.map { it.thread }
        val report = remember(roster, values, threads) { spawnReport(roster, values, threads) }
        val now = timeNow()
        Section(report.heading) {
            if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            else ActionIcon("Refresh helpers", Icons.Rounded.Refresh, { revision++ })
        }
        val warning = when {
            failed || !model.online -> "Couldn’t refresh. Showing the last update."
            report.missing.isNotEmpty() -> "Some Bots couldn’t report their helpers."
            report.paused -> "New helpers are paused."
            else -> ""
        }
        if (warning.isNotEmpty()) Text(warning, Modifier.padding(horizontal = 20.dp, vertical = 8.dp), color = muted)
        if (notice.isNotBlank()) Text(notice, Modifier.padding(20.dp), color = MaterialTheme.colorScheme.error)
        val visible = report.chats.mapNotNull { chat ->
            val bot = model.bots.firstOrNull { it.key == chat.profile }?.name ?: return@mapNotNull null
            val title = chat.thread?.title.orEmpty().ifBlank { "Chat" }
            val list = if (bot.contains(filter, true) || title.contains(filter, true)) chat.lines
                else chat.lines.filter { line ->
                    val helper = line.record
                    listOf(helper.goal, helper.model, helper.phase.label).any { it.contains(filter, true) }
                }
            if (list.isEmpty()) null else chat.copy(lines = list)
        }
        LazyColumn(Modifier.weight(1f).testTag("spawn.live"), state = scroll) {
            if (visible.isEmpty()) item {
                if (filter.isEmpty()) EmptyState("No active helpers", "When a Bot delegates work, follow it here.")
                else EmptyState("No matching helpers", "Try a different Bot, chat or task.", "Clear search") { filter = "" }
            }
            visible.groupBy { it.profile }.forEach { (profile, rooms) ->
                item {
                    Section(model.bots.firstOrNull { it.key == profile }?.name.orEmpty())
                }
                for (chat in rooms) {
                    val thread = chat.thread
                    item {
                        val open: (() -> Unit)? = if (thread == null || !active || failed) null else ({
                            val detail = WorkspaceDetail.Helpers(filter, scroll.firstVisibleItemIndex,
                                scroll.firstVisibleItemScrollOffset)
                            if (!chats.show(profile, thread.sid, thread.title, detail))
                                notice = "This chat is no longer available. Refresh the helpers."
                        })
                        LinkRow(thread?.title.orEmpty().ifBlank { "Chat" }, "sessions",
                            if (open == null) "Chat unavailable" else "Open chat", open)
                    }
                    items(chat.lines, key = { "spawn:" + it.record.id }) { line ->
                        val helper = line.record
                        Column(Modifier.fillMaxWidth().padding(start = (20 + 16 * line.level.coerceAtMost(4)).dp,
                            end = 20.dp, top = 10.dp, bottom = 10.dp)
                            .semantics(mergeDescendants = true) { stateDescription = "Level " + (line.level + 1) }) {
                            Text(helper.goal, color = ink, style = MaterialTheme.typography.bodyLarge)
                            Text(helper.description(now),
                                color = if (helper.phase == HelperPhase.FAILED) MaterialTheme.colorScheme.error else muted,
                                style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
        SearchField(filter, "Search helpers", { filter = it })
    }
}
