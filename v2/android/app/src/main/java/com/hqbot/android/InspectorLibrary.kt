package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun InspectorLibrary(m: HqModel, ref: ThreadRef, filter: String, prompts: () -> Unit) {
    val owner = m.account?.key
    val thread = ref.key
    val snapshot = m.chat?.takeIf { it.thread.key == thread }
    val rows = snapshot?.rows.orEmpty()
    val saved = remember(m.prefs) { m.prefs.child("saved") }
    val enabled = m.prefs.optBoolean("links", true)
    val current by produceState<ConversationLibrary?>(null, rows, saved, enabled) {
        value = withContext(Dispatchers.Default) { conversationLibrary(thread, rows, saved, enabled) }
    }
    val result = remember(current, filter) { current?.search(filter) }
    var bookmark by remember(owner, thread) { mutableStateOf<Bubble?>(null) }
    var target by remember(owner, thread, enabled) { mutableStateOf<ConversationLink?>(null) }
    fun owns(row: Bubble) = m.inForeground && m.nav.page in setOf("inspector", "tool-calls") && !m.switching &&
        m.account?.key == owner && m.selected?.key == thread && m.chat?.let {
            it.thread.key == thread && row in it.rows
        } == true
    fun stillSaved(row: Bubble) = owns(row) && savedInThread(thread, row, m.prefs.child("saved"))
    fun remove(row: Bubble) {
        if (stillSaved(row)) m.setScoped("saved", thread + "/" + row.key, null)
        bookmark = null
    }
    val state = rememberLazyListState()
    LazyColumn(Modifier.fillMaxSize().testTag("inspector.library"), state,
        contentPadding = PaddingValues(bottom = 20.dp)) {
        if (result == null) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        else {
            item { Section("Bookmarks") }
            if (result.bookmarks.isEmpty()) item {
                LibraryHint(if (filter.isBlank()) "Hold a message and choose Bookmark to save it to Favorites. Bookmarks appear here when their messages are loaded."
                    else "No matching bookmarks.")
            }
            itemsIndexed(result.bookmarks) { index, row ->
                Box(Modifier.testTag("library.bookmark." + index)) {
                    LinkRow(row.libraryText().bookmarkPreview(), "favorites", if (row.time > 0) timeLabel(row.time) else "",
                        { if (stillSaved(row)) bookmark = row }, trailing = {
                            IconButton({ remove(row) }) { Icon(Icons.Rounded.Bookmark, "Remove Bookmark") }
                        })
                }
            }
            item { Section("Links in this chat") }
            if (result.links.isEmpty()) item {
                LibraryHint(when {
                    !enabled -> "Links are turned off in Chat settings."
                    filter.isNotBlank() -> "No matching links."
                    else -> "No HTTPS links in the loaded messages."
                })
            }
            itemsIndexed(result.links) { index, link ->
                Box(Modifier.testTag("library.link." + index)) {
                    LinkRow(link.title, "browser", if (link.title == link.host) "" else link.host, {
                        if (enabled && owns(link.row)) target = link
                    })
                }
            }
            if (result.attachments.isNotEmpty()) {
                item { Section("Chat attachments") }
                items(result.attachments) { file -> Box(Modifier.padding(horizontal = 16.dp)) { MediaLink(m, file) } }
            }
        }
        if (snapshot?.older != null) item {
            TextButton(m::loadOlder, Modifier.padding(horizontal = 12.dp), enabled = m.loading[thread] != true) {
                Text("Load earlier messages")
            }
        }
        if (filter.isBlank()) {
            item { Section("Workspace") }
            for (id in listOf("files", "openclaw:files", "review", "artifacts", "pinned", "quick-actions")) {
                if (m.origin != null && !linkedRoute(id)) continue
                val page = m.pages.firstOrNull { it.id == id } ?: continue
                item { LinkRow(page.label, page.icon, onClick = { m.navigate(id) }) }
            }
            item { LinkRow("Browser", "browser", onClick = { m.navigate("browser") }) }
            item { LinkRow("Prompt library", "edit", onClick = prompts) }
        }
    }
    bookmark?.let { row ->
        if (row in rows && savedInThread(thread, row, saved)) {
            AlertDialog(onDismissRequest = { bookmark = null }, title = { Text("Bookmark") },
                text = {
                    SelectionContainer {
                        Text(row.libraryText(), Modifier.verticalScroll(rememberScrollState()).testTag("library.bookmark.text"))
                    }
                }, confirmButton = {
                    TextButton({
                        if (stillSaved(row)) m.append(row.libraryText())
                        bookmark = null
                    }) { Text("Add to draft") }
                }, dismissButton = { TextButton({ bookmark = null }) { Text("Done") } })
        } else LaunchedEffect(row) { bookmark = null }
    }
    target?.let { link ->
        if (link.row in rows && enabled) ChatLinkReview(m, link.destination, thread, m.engine == Engine.DEMO, {
            owns(link.row) && m.prefs.optBoolean("links", true)
        }) { target = null }
        else LaunchedEffect(link) { target = null }
    }
}

@Composable
private fun LibraryHint(text: String) {
    Surface(Modifier.fillMaxWidth().padding(horizontal = 16.dp), shape = MaterialTheme.shapes.large, color = well) {
        Text(text, Modifier.padding(15.dp), color = muted)
    }
}
