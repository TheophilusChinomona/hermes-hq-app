package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException

/** Use the same paged archive and review sheet as Sessions. Never infer ownership from the title. */
@Composable
internal fun DrawerArchive(m: HqModel, bots: List<Bot>, close: () -> Unit) {
    val gateway = m.api
    val owners = bots.mapTo(linkedSetOf(), Bot::key)
    key(gateway, owners, m.online) {
        var query by remember { mutableStateOf("") }
        var menu by remember { mutableStateOf<ThreadRef?>(null) }
        var remote by remember { mutableStateOf(emptyList<ThreadRef>()) }
        var next by remember { mutableStateOf(emptyMap<String, Int>()) }
        var failure by remember { mutableStateOf("") }
        val live = gateway != null && !gateway.demo && m.online
        var loading by remember { mutableStateOf(live) }
        var revision by remember { mutableIntStateOf(0) }
        LaunchedEffect(revision) {
            if (gateway == null || !live) return@LaunchedEffect
            loading = true
            failure = ""
            try {
                val (page, offsets) = gateway.archivedPage(next)
                if (m.api === gateway && m.currentGateway(gateway)) {
                    remote = (remote + page).distinctBy { it.key }
                    next = offsets
                }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                failure = e.notice()
            } finally {
                loading = false
            }
        }
        val local = m.ordinaryThreads.associateBy { it.key }
        val visible = (local.values + remote).distinctBy { it.key }.filter {
            it.archived && !it.fresh && !it.hidden && it.profile in owners &&
                it.key !in m.taskLinks.excluded && it.key !in m.deletingKeys &&
                drawerMatch(it, "All", query.trim(), emptySet(), m.chats[it.key], m.drafts[it.key])
        }.sortedByDescending { it.updated }
        Column(Modifier.fillMaxSize().imePadding()) {
            Header("Archived", bots.singleOrNull()?.name ?: "All Bots", close)
            SearchField(query, "Search archived chats", { query = it })
            LazyColumn(Modifier.fillMaxWidth().weight(1f).testTag("drawer.archive.list"),
                contentPadding = PaddingValues(bottom = 20.dp)) {
                items(visible, key = { it.key }) { row ->
                    ChatRow(m, row, { menu = row }, { menu = row })
                }
                when {
                    loading -> item {
                        Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(Modifier.size(24.dp))
                        }
                    }
                    failure.isNotBlank() -> item { EmptyState("Couldn’t load the archive", failure, "Retry") { revision++ } }
                    next.isNotEmpty() -> item {
                        LinkRow("Load more archived chats", "sessions", onClick = { if (!loading) revision++ })
                    }
                    visible.isEmpty() -> item {
                        EmptyState(if (query.isBlank()) "No archived chats" else "No matches",
                            if (m.online) "Archived conversations for the selected Bots appear here."
                            else "Reconnect to load the full archive.")
                    }
                }
            }
        }
        menu?.let { selected ->
            val row = visible.singleOrNull { it.key == selected.key }
            if (row != null) ChatOptions(m, row) { menu = null }
            else LaunchedEffect(selected) { menu = null }
        }
    }
}
