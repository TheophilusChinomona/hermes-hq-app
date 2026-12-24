package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject

internal val toolStyles = linkedMapOf("line" to "One line", "rows" to "Rows", "bubbles" to "Bubbles",
    "bottom" to "At the bottom", "header" to "In the header")

internal fun JSONObject.failedTool() = toolMetadata()?.opt("error").let { it == true || it is String && it.isNotBlank() } ||
    opt("failed") == true || opt("is_error") == true ||
    opt("success") == false || opt("error") == true || (opt("error") as? String)?.isNotBlank() == true ||
    optJSONObject("error") != null || text("status").lowercase() in setOf("failed", "error", "failure")

internal data class ToolTimeline(val rows: List<Bubble>, val live: List<Bubble>, val layout: String)

/** Visibility is a projection. Search and the inspector can still reach completed calls. */
internal fun ChatSnapshot.timeline(prefs: JSONObject, search: String): ToolTimeline {
    val runningFrom = if (running) rows.indexOfLast { it.role == "user" } + 1 else rows.size
    val style = prefs.text("toolStyle").takeIf { it in toolStyles } ?: "line"
    val keep = prefs.optBoolean("keepSteps", true)
    val show = prefs.optBoolean("tools", true)
    val query = search.trim()
    val live = mutableListOf<Bubble>()
    val visible = rows.filterIndexed { i, row ->
        when {
            row.role == "reasoning" && !prefs.optBoolean("reasoning") -> false
            query.isNotEmpty() -> row.text.contains(query, true) || row.label.contains(query, true)
            !row.partial && row.comparisons.isNotEmpty() -> true
            row.role != "tool" || row.failed -> true
            !show -> false
            i < runningFrom -> keep
            style in setOf("rows", "bubbles") -> true
            else -> { live += row; false }
        }
    }
    return ToolTimeline(visible, live, style)
}

@Composable internal fun ToolStylePicker(m: HqModel) {
    var open by remember { mutableStateOf(false) }
    val active = m.prefs.text("toolStyle").ifEmpty { "line" }
    LinkRow("Live tool calls", detail = toolStyles[active].orEmpty(), onClick = { open = true },
        trailing = { Icon(Icons.Rounded.UnfoldMore, null, tint = muted) })
    if (open) AlertDialog(onDismissRequest = { open = false }, title = { Text("Live tool calls") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for ((id, label) in toolStyles) LinkRow(label, onClick = { m.set("toolStyle", id); open = false },
                    trailing = { if (id == active) Icon(Icons.Rounded.Check, "Selected", tint = accent) })
            }
        }, confirmButton = { TextButton({ open = false }) { Text("Cancel") } })
}

internal fun List<Bubble>.hasActiveStep(): Boolean {
    for (i in indices.reversed()) {
        if (this[i].role == "user") break
        if (this[i].partial) return true
    }
    return false
}

internal fun List<Bubble>.currentTool() = lastOrNull { it.partial } ?: lastOrNull()

@Composable internal fun ActiveToolLine(rows: List<Bubble>, details: () -> Unit) {
    val last = rows.currentTool() ?: return
    val name = last.label.ifEmpty { "Working" }
    Row(Modifier.fillMaxWidth().clickable(onClick = details).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (last.partial) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
        else HqIcon("activity", 18.dp, tint = muted)
        Text(if (rows.size == 1) name else name + " · " + rows.size + " steps",
            Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = muted,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        Icon(Icons.Rounded.ExpandMore, "Show tool calls", tint = muted)
    }
}
