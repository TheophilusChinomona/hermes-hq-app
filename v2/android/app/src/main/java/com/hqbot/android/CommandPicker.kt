@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.StarOutline
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable private fun CommandLine(state: ComposerCommands, item: ComposerCommand, placement: String, compact: Boolean = false) {
    val star = item.name in state.favorites
    val tag = placement + "." + item.name
    Row(Modifier.fillMaxWidth().testTag("commands.row." + tag)
        .clickable(onClickLabel = "Insert " + item.name) { state.pick(item) }
        .heightIn(min = 50.dp).padding(start = 18.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(vertical = 5.dp)) {
            Text(item.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
            Text(item.summary, color = muted, style = MaterialTheme.typography.bodySmall,
                maxLines = if (compact) 1 else 3, overflow = TextOverflow.Ellipsis)
        }
        IconButton({ state.favorite(item) }, Modifier.testTag("commands.star." + tag)) {
            if (star) Icon(Icons.Rounded.Star, "Unstar " + item.name, tint = Color(0xFFB8790B))
            else Icon(Icons.Rounded.StarOutline, "Star " + item.name, tint = muted)
        }
    }
}

@Composable internal fun CommandDrawer(state: ComposerCommands, input: String) {
    val prefix = commandPrefix(input) ?: return
    if (state.dismissed == input || state.open || state.working) return
    val pinned = state.catalog.starred(state.favorites)
    val favorites = prefix == "/" && pinned.isNotEmpty()
    val rows = if (favorites) pinned else state.catalog.matches(prefix)
    if (rows.isEmpty() && !state.loading || rows.size == 1 && rows.first().name == prefix) return
    Surface(Modifier.fillMaxWidth().testTag("commands.drawer"), color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column {
            Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(if (favorites) "Favorites" else "Commands", style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.weight(1f).semantics { heading() })
                TextButton({ state.open = true }, Modifier.testTag("commands.all")) { Text("All commands") }
                ActionIcon("Hide commands", Icons.Rounded.Close) { state.dismissed = input }
            }
            if (state.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
            key(prefix, favorites) {
                LazyColumn(Modifier.heightIn(max = 126.dp)) {
                    items(rows, key = { it.name }) { CommandLine(state, it, "drawer", compact = true) }
                }
            }
        }
    }
}

@Composable internal fun CommandDialogs(m: HqModel, state: ComposerCommands) {
    if (state.open) WorkspaceSheet({ state.open = false },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        var query by remember { mutableStateOf("") }
        val scope = rememberCoroutineScope()
        val results = remember(query, state.catalog) { state.catalog.matches(query) }
        val groups = results.groupBy { it.section }
        val favorites = if (query.isBlank()) state.catalog.starred(state.favorites) else emptyList()
        Column(Modifier.fillMaxWidth().fillMaxHeight(.91f).testTag("commands.sheet")) {
            Header("Commands", "Select a command to put it in your draft", { state.open = false })
            SearchField(query, "Search commands", { query = it.take(100) })
            if (state.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (state.error.isNotEmpty()) Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(state.error, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                TextButton({ scope.launch { state.load(true) } }) { Text("Retry") }
            }
            // Keep the first Favorite visible when it is inserted before the current list anchor.
            key(query, favorites.isNotEmpty()) {
                LazyColumn(Modifier.fillMaxWidth().weight(1f), contentPadding = PaddingValues(bottom = 20.dp)) {
                    if (favorites.isNotEmpty()) {
                        item("favorites") { Section("Favorites") }
                        items(favorites, key = { "fav." + it.name }) { CommandLine(state, it, "fav") }
                    }
                    if (results.isEmpty() && !state.loading) item { Text("No matching commands.", Modifier.padding(20.dp), color = muted) }
                    groups.forEach { (section, commands) ->
                        item("group." + section) { Section(section) }
                        items(commands, key = { it.name }) { CommandLine(state, it, "all") }
                    }
                }
            }
        }
    }
    state.replacing?.let { (command, draft) ->
        Confirm("Replace the draft text?", "Use " + command.name + " instead of the text you’ve typed. Attachments stay in place.",
            "Replace", { state.replacing = null }) { state.pick(command, replace = draft) }
    }
    state.review?.let { request ->
        val local = request.command == null
        val target = m.bot?.let(m::styled)?.name.orEmpty() + " · " + m.selected?.title.orEmpty()
        AlertDialog(onDismissRequest = { state.review = null },
            title = { Text(if (local) "Rename chat?" else "Run " + request.name + "?") },
            text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(target, color = muted)
                request.command?.let { Text(it.summary) }
                SelectionContainer { Text(if (local) request.argument else request.draft.text) }
                if (!local) Text(if (request.compress != null)
                    "The gateway may replace older messages in this chat’s active context with a summary. This can use model tokens."
                    else "The gateway will run this command once in the selected chat.", style = MaterialTheme.typography.bodySmall)
            } },
            confirmButton = { Button({ state.run(request) }, Modifier.testTag("commands.run")) { Text(if (local) "Rename" else "Run command") } },
            dismissButton = { TextButton({ state.review = null }) { Text("Cancel") } })
    }
    state.result?.let { response ->
        WorkspaceSheet({ state.result = null }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            Header(response.command, "Gateway response", { state.result = null })
            Box(Modifier.fillMaxWidth().weight(1f, fill = false).padding(16.dp)) {
                SelectionContainer { Text(response.text, Modifier.verticalScroll(rememberScrollState())) }
            }
            if (response.draft.isNotEmpty()) Button({ state.result = null; m.append(response.draft) },
                Modifier.fillMaxWidth().padding(16.dp)) { Text("Add to draft") }
        }
    }
}
