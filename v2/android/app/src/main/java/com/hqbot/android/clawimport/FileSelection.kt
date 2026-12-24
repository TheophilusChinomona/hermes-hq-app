package com.hqbot.android.clawimport

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp

internal class FileFilters {
    var query by mutableStateOf("")
    var status by mutableStateOf<FileStatus?>(null)
    var folded by mutableStateOf(emptySet<String>())

    val filtering: Boolean get() = query.isNotBlank() || status != null
    fun includes(item: ImportFile): Boolean = (status == null || status == item.status) &&
        (query.isBlank() || listOfNotNull(item.label, item.collection, item.source, item.target)
            .any { it.contains(query.trim(), ignoreCase = true) })
}

internal fun LazyListScope.fileSource(
    view: ImportState,
    provider: Provider,
    session: ImportWorkflow,
    filters: FileFilters,
    launch: (suspend () -> Unit) -> Unit,
) {
    val eligible = provider.eligibleIds(view.overwrite)
    val writable = session.allowed(IMPORT) && session.allowed(PLAN)
    val picking = writable && provider.available
    val review = picking && view.editing && view.chosen.isNotEmpty()
    item {
        ImportPanel {
            ImportHeading(provider.displayName())
            TextButton(onClick = { launch { session.changeSource() } }, enabled = view.editing) { Text("Change source") }
            provider.description?.let { ImportNote(it) }
            Text(provider.summary)
            provider.confidence?.let { ImportNote("Detection confidence · $it") }
            provider.source?.let { ImportNote("Source · $it") }
            provider.target?.let { ImportNote("Destination · $it") }
            provider.error?.let { ImportNotice(it, error = true) }
            provider.warnings.forEach { ImportNotice(it) }
            if (provider.found == false) ImportNote("This source wasn’t found on the gateway.")
            if (picking) {
                Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                    .toggleable(value = view.overwrite, enabled = view.editing, role = Role.Switch) {
                        launch { session.refreshPlan(it) }
                    }, verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text("Replace existing imports", style = MaterialTheme.typography.titleSmall)
                        ImportNote("Refreshes the plan and resets file choices. Selected conflicts will be backed up and replaced.")
                    }
                    Switch(checked = view.overwrite, enabled = view.editing, onCheckedChange = null)
                }
            }
            when {
                !writable -> ImportNote("This connection allows previews only.")
                provider.error != null || provider.found == false -> Unit
                provider.fingerprint == null || provider.id == null ->
                    ImportNote("The gateway didn’t identify this plan. Refresh before importing.")
                eligible.isEmpty() -> ImportNote("No eligible files in this plan.")
                eligible.size > MAX_FILES ->
                    ImportNote("Select up to 500 files at a time. The first 500 eligible files start selected.")
            }
            OutlinedButton(onClick = { launch { session.refreshPlan() } }, enabled = view.editing) {
                Text("Refresh plan")
            }
        }
    }
    if (provider.files.isEmpty()) {
        item { ImportNote("No files were listed for this source.") }
        return
    }
    item {
        ImportPanel {
            ImportHeading("Review files")
            if (picking && eligible.isNotEmpty()) {
                Text("${view.chosen.size} of ${eligible.size} eligible files selected")
                if (view.chosen.isNotEmpty()) TextButton(onClick = session::clearFiles, enabled = view.editing) {
                    Text("Clear selection")
                } else if (eligible.size <= MAX_FILES) TextButton(onClick = { session.toggle(provider) }, enabled = view.editing) {
                    Text("Select all eligible files")
                }
            }
            if (provider.files.size > 5) {
                OutlinedTextField(value = filters.query, onValueChange = { filters.query = it.take(256) },
                    label = { Text("Find files") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                val statuses = remember(provider) { provider.files.map { it.status }.distinct() }
                if (statuses.size > 1) LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    item {
                        FilterChip(selected = filters.status == null, onClick = { filters.status = null },
                            label = { Text("All") })
                    }
                    items(statuses) { status ->
                        FilterChip(selected = filters.status == status, onClick = { filters.status = status },
                            label = { Text(status.label) })
                    }
                }
                if (filters.filtering && picking) ImportNote("Filtering keeps selected files, even when they’re hidden.")
            }
            if (picking && provider.files.size > 8)
                ImportAction("Review import (${view.chosen.size})", review, session::reviewFiles)
        }
    }
    var any = false
    for ((key, all) in provider.collections) {
        val files = if (filters.filtering) all.filter(filters::includes) else all
        if (files.isEmpty()) continue
        any = true
        val label = files.first().collection
        val expanded = filters.filtering || key !in filters.folded
        val ids = all.filter { it.eligible(view.overwrite) }.mapNotNull { it.id }
        val count = ids.count { it in view.chosen }
        item {
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                if (picking && !filters.filtering) TriStateCheckbox(
                    state = when {
                        count == 0 -> ToggleableState.Off
                        count == ids.size -> ToggleableState.On
                        else -> ToggleableState.Indeterminate
                    },
                    enabled = view.editing && ids.isNotEmpty() && ids.size <= MAX_FILES,
                    onClick = { session.toggle(provider, collectionId = key) },
                    modifier = Modifier.semantics { contentDescription = "Select eligible files in $label" },
                )
                Column(Modifier.weight(1f)) {
                    Text(label, style = MaterialTheme.typography.titleSmall)
                    ImportNote(if (picking) "$count selected · ${ids.size} eligible · ${all.size} total"
                        else quantity(files.size, "file"))
                }
                if (!filters.filtering) IconButton(onClick = {
                    filters.folded = if (expanded) filters.folded + key else filters.folded - key
                }) {
                    Icon(if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                        if (expanded) "Collapse $label" else "Expand $label")
                }
            }
        }
        if (expanded) items(files) { file ->
            val selectable = picking && file.eligible(view.overwrite)
            val selected = selectable && file.id != null && file.id in view.chosen
            val action = if (selectable) Modifier.toggleable(value = selected, enabled = view.editing, role = Role.Checkbox) {
                session.toggle(provider, item = file)
            } else Modifier
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).then(action).padding(vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (selectable) Checkbox(checked = selected, enabled = view.editing, onCheckedChange = null)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(file.label, style = MaterialTheme.typography.titleSmall)
                    val status = when {
                        file.id == null -> "Missing file ID"
                        file.status == FileStatus.Conflict && selected -> "Will replace the existing file"
                        else -> file.status.label
                    }
                    Text(status, color = when {
                        file.status == FileStatus.Error -> MaterialTheme.colorScheme.error
                        selected -> MaterialTheme.colorScheme.primary
                        else -> MaterialTheme.colorScheme.onSurfaceVariant
                    }, style = MaterialTheme.typography.labelLarge)
                    file.source?.takeUnless { it == file.label }?.let { ImportNote("Source · $it") }
                    file.target?.let { ImportNote("Destination · $it") }
                    file.note?.let { ImportNote(it) }
                }
            }
            HorizontalDivider()
        }
    }
    if (!any) item { ImportNote("No files match these filters.") }
    if (picking && eligible.isNotEmpty()) item {
        ImportAction("Review import (${view.chosen.size})", review, session::reviewFiles)
    }
}
