package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.rich.RichDialog
import com.hqbot.android.rich.RichTopBar
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable internal fun FileChangesPicker(m: HqModel) {
    val selected = m.prefs.fileChangeStyle()
    var choose by remember { mutableStateOf(false) }
    LinkRow("File Changes", detail = fileChangeStyles.getValue(selected), onClick = { choose = true },
        trailing = { Icon(Icons.Rounded.UnfoldMore, null, tint = muted) })
    if (choose) AlertDialog(onDismissRequest = { choose = false }, title = { Text("File Changes") },
        text = {
            Column {
                Text("Show edits below each reply. Changes and Tool Calls stay available when the card is off.")
                for ((id, title) in fileChangeStyles) LinkRow(title, onClick = {
                    m.set(FILE_CHANGES, id)
                    choose = false
                }, trailing = { if (selected == id) Icon(Icons.Rounded.Check, "Selected", tint = accent) })
            }
        }, confirmButton = { TextButton({ choose = false }) { Text("Cancel") } })
}

@Composable internal fun FileChangesCard(m: HqModel, patches: List<String>, style: String) {
    if (style == "off") return
    val result by produceState<ChangedSet?>(null, patches) {
        value = null
        value = withContext(Dispatchers.Default) { collectChanges(patches) }
    }
    val set = result?.takeIf { it.files.isNotEmpty() } ?: return
    var expanded by remember(style, patches) { mutableStateOf(style == "open") }
    var limit by remember(patches) { mutableIntStateOf(5) }
    var inspecting by remember(patches) { mutableStateOf<FileEdit?>(null) }
    Surface(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp).testTag("changes.reply"),
        shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainer) {
        Column {
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("changes.expand")
                .semantics { stateDescription = if (expanded) "Expanded" else "Folded" }
                .clickable { expanded = !expanded }.padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Rounded.Difference, null, tint = accent, modifier = Modifier.size(19.dp))
                Text(set.title, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
                Text(set.totals, style = MaterialTheme.typography.labelMedium, color = muted)
                Icon(if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null)
            }
            if (expanded) {
                for (file in set.files.take(limit)) {
                    HorizontalDivider()
                    Column(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { inspecting = file }
                        .padding(horizontal = 12.dp, vertical = 10.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(file.name, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.labelLarge)
                            Text("+" + file.added + "  −" + file.removed, style = MaterialTheme.typography.labelMedium)
                            Icon(Icons.Rounded.OpenInFull, null, tint = muted, modifier = Modifier.size(16.dp))
                        }
                        if (file.edits > 1) Text(file.edits.toString() + " edits", style = MaterialTheme.typography.labelSmall, color = muted)
                        val sample = remember(file) { file.body.lineSequence().filter { line ->
                            (line.startsWith('+') && !line.startsWith("+++ ")) || (line.startsWith('-') && !line.startsWith("--- "))
                        }.take(4).map { it.take(160) }.toList() }
                        for (line in sample) Text(line, fontFamily = FontFamily.Monospace,
                            style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            color = if (line.startsWith('-')) MaterialTheme.colorScheme.error else accent)
                    }
                }
                if (limit < set.files.size) TextButton({ limit += 10 }) { Text("Show more files") }
                if (set.limited) Text("Open Tool Calls to see the remaining changes.",
                    Modifier.padding(12.dp), style = MaterialTheme.typography.bodySmall)
                if (m.pages.any { it.id == "review" })
                    TextButton({ m.navigate("review") }) { Text("Open Changes") }
            }
        }
    }
    inspecting?.let { file ->
        val context = LocalContext.current
        val close = { inspecting = null }
        var notice by remember(file) { mutableStateOf("") }
        RichDialog("File changes", close, 860.dp) {
            RichTopBar(file.name, close, "+" + file.added + "  −" + file.removed)
            HorizontalDivider()
            ToolChanges(file.body, Modifier.weight(1f).testTag("changes.diff"))
            if (notice.isNotEmpty()) Text(notice, Modifier.padding(horizontal = 14.dp))
            TextButton({ notice = ToolClipboard.copy(context, file.body, "Changes") },
                Modifier.padding(horizontal = 8.dp)) { Text("Copy changes") }
        }
    }
}
