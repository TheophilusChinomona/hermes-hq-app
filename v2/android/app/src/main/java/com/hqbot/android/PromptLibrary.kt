@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject

/** The shared library uses Apple's reference date. Keep favorites local. */
internal data class Snippet(val key: String = "", val title: String = "", val text: String = "", val updated: Double = 0.0) {
    val label get() = title.ifBlank { text.trim().lineSequence().firstOrNull().orEmpty().take(100) }
    fun record() = obj("id" to key, "title" to title, "text" to text, "updated" to updated)
    fun matches(query: String) = query.trim().split(Regex("\\s+")).all { "$title $text".contains(it, true) }
}

internal fun JSONObject.prompts() = rows("snippets").mapNotNull {
    val key = it.text("id")
    val text = it.opt("text") as? String
    if (key.isBlank() || text.isNullOrBlank() || text.length > 50000) null
    else Snippet(key, it.text("title"), text, it.optDouble("updated", 0.0))
}.distinctBy(Snippet::key)

internal fun JSONObject.updatePrompt(before: Snippet, next: Snippet?, now: Long = timeNow()): JSONArray {
    val prompts = prompts()
    if (before.key.isNotEmpty() && prompts.singleOrNull { it.key == before.key } != before)
        throw GatewayError("This prompt changed on another device. Close the editor and review the new copy.")
    val rest = prompts.filterNot { it.key == before.key }
    if (next == null) return JSONArray(rest.map(Snippet::record))
    if (next.text.isBlank() || next.text.length > 50000 || next.title.length > 256)
        throw GatewayError("Use a title up to 256 characters and a prompt up to 50,000.")
    if (rest.size >= 500) throw GatewayError("The prompt library is full. Remove a prompt before adding another.")
    val edited = next.copy(key = before.key.ifBlank { id().lowercase() }, title = next.title.trim(),
        updated = maxOf(now / 1000.0 - 978307200.0, before.updated + .001))
    return JSONArray((listOf(edited) + rest).map(Snippet::record))
}

@Composable internal fun PromptLibrary(m: HqModel, initial: String? = null, close: () -> Unit) {
    var query by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf(initial?.let { Snippet(text = it) }) }
    var preview by remember { mutableStateOf<Snippet?>(null) }
    var remove by remember { mutableStateOf<Snippet?>(null) }
    var failure by remember { mutableStateOf("") }
    val prompts = m.prefs.prompts()
    val shown = prompts.filter { it.matches(query) }.sortedByDescending { it.updated }
    fun change(before: Snippet, after: Snippet?) {
        try {
            m.set("snippets", m.prefs.updatePrompt(before, after))
            editing = null
            failure = ""
        } catch (e: GatewayError) { failure = e.notice() }
    }
    WorkspaceSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().imePadding()) {
            Header("Prompt library", if (SharedDoc.LIBRARY.enabled(m.prefs)) "Shared with " + m.account?.name else "On this device", close) {
                ActionIcon("New prompt", Icons.Rounded.Add) { editing = Snippet(); failure = "" }
            }
            if (prompts.isNotEmpty()) SearchField(query, "Search prompts", { query = it })
            if (failure.isNotEmpty() && editing == null) Text(failure, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp))
            LazyColumn(Modifier.fillMaxWidth().weight(1f, false), contentPadding = PaddingValues(bottom = 16.dp)) {
                if (shown.isEmpty()) item {
                    EmptyState(if (query.isBlank()) "No prompts yet" else "No matching prompts",
                        "Save instructions you use often. You can review and edit them in the composer.", "Create prompt") { editing = Snippet() }
                }
                items(shown, key = Snippet::key) { prompt ->
                    LinkRow(prompt.label, "favorites", if (prompt.title.isBlank()) "" else prompt.text.take(110),
                        onClick = { preview = prompt }, trailing = {
                            MenuButton("Options for " + prompt.label) { done ->
                                Choice("Edit", done) { failure = ""; editing = prompt }
                                Choice("Duplicate", done) { editing = prompt.copy(key = "", updated = 0.0) }
                                Choice("Delete", done) { remove = prompt }
                            }
                        })
                }
            }
        }
    }
    preview?.let { prompt ->
        AlertDialog(onDismissRequest = { preview = null }, title = { Text(prompt.label, maxLines = 2) },
            text = { Text(prompt.text, Modifier.verticalScroll(rememberScrollState())) },
            confirmButton = { TextButton({
                if (prompt !in m.prefs.prompts()) { failure = "Prompt changed. Select the new version."; preview = null }
                else { close(); m.append(prompt.text) }
            }) { Text("Insert in draft") } }, dismissButton = { TextButton({ preview = null }) { Text("Cancel") } })
    }
    editing?.let { before ->
        var text by remember(before) { mutableStateOf(before.text) }
        var title by remember(before) { mutableStateOf(before.title) }
        AlertDialog(onDismissRequest = { editing = null; failure = "" },
            title = { Text(if (before.key.isEmpty()) "New prompt" else "Edit prompt") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    OutlinedTextField(title, { title = it.take(256) }, label = { Text("Title") },
                        singleLine = true, modifier = Modifier.testTag("prompt-title"))
                    OutlinedTextField(text, { text = it }, label = { Text("Prompt") }, minLines = 3, maxLines = 9,
                        modifier = Modifier.testTag("prompt-text"), isError = text.length > 50000)
                    if (SharedDoc.LIBRARY.enabled(m.prefs)) Text("Saving shares this prompt with the connected gateway.", color = muted)
                    if (failure.isNotEmpty()) Text(failure, color = MaterialTheme.colorScheme.error)
                }
            }, confirmButton = { TextButton({ change(before, before.copy(title = title, text = text)) },
                enabled = text.isNotBlank() && text.length <= 50000) { Text("Save prompt") } },
            dismissButton = { TextButton({ editing = null; failure = "" }) { Text("Cancel") } })
    }
    remove?.let { prompt ->
        Confirm("Delete prompt?", prompt.label +
            if (SharedDoc.LIBRARY.enabled(m.prefs)) "\nThis change will sync to other devices." else "",
            "Delete", { remove = null }, true) { change(prompt, null) }
    }
}
