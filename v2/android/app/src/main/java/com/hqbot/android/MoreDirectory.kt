package com.hqbot.android

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.work.PlanSnapshot
import com.hqbot.android.work.dayOf
import com.hqbot.android.work.done
import java.time.LocalDate

private val catalogs = setOf("connect-apps", "marketplace", "openclaw:skills", "openclaw:plugins")
private val workOrder = listOf("tasks", "kanban", "jobs", "terminal", "files", "artifacts", "pinned", "quick-actions", "review")

/** Only change the presentation. Pin editing, search and deep links all use Directory. */
internal fun moreSections(pages: List<Place>, compact: Boolean): Map<String, List<Place>> {
    val groups = pages.filterNot { it.id == "settings" || it.setting }.distinctBy { it.id }.groupBy {
        when {
            it.id == "unconfirmed" -> "Needs attention"
            it.id in catalogs -> "Marketplace"
            it.section == "Marketplace" -> "Extensions"
            compact && it.section == "Files & tools" -> "Workspace"
            else -> it.section
        }
    }
    return buildMap {
        listOf("Needs attention", "Marketplace", "Workspace", "Files & tools").forEach { name ->
            val rows = groups[name] ?: return@forEach
            put(name, if (name == "Workspace" || name == "Files & tools") rows.sortedBy {
                workOrder.indexOf(it.id).takeIf { rank -> rank >= 0 } ?: Int.MAX_VALUE
            } else rows)
        }
        groups.forEach { (name, rows) -> if (name !in this) put(name, rows) }
    }
}

internal fun PlanSnapshot.moreCount(today: LocalDate): String {
    if (!enabled) return ""
    val outstanding = tasks.filterNot { it.done }
    val due = outstanding.count { dayOf(it.text("due")) == today }
    return when {
        due > 0 -> "$due due today"
        outstanding.isNotEmpty() -> "${outstanding.size} open"
        else -> ""
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun MoreLink(m: HqModel, page: Place, tabs: MorePins, value: String = "", separate: Boolean = false) {
    val plugin = m.pluginDetail(page.id, grouped = true)
    val pins = m.pins.dropLast(1)
    val pinned = page.id in pins
    val editable = page.pinnable && Directory.validPin(page.id)
    val action = if (pinned) "Unpin from tab bar" else "Pin to tab bar"
    var menu by remember(m.account?.key, page.id) { mutableStateOf(false) }
    val side = LocalDensity.current.fontScale > 1.24f
    val gap = LocalRowSpacing.current.padding
    val canEdit = editable && (!pinned || pins.size > 1)
    // A local function reference can compare equal across renders even when its
    // captured pin list changed. Bind a fresh callback to each visible layout.
    val toggle = remember(tabs, m, page, pins) { { tabs.toggle(m, page, pins) } }
    MorePinSwipe(tabs, page.id, pinned, canEdit, action, toggle) {
        Row(Modifier.fillMaxWidth().screenCard().testTag("more-row-" + page.id)
            .semantics {
                if (pinned) stateDescription = "Pinned to tab bar"
                if (canEdit) customActions = listOf(CustomAccessibilityAction(action) { toggle(); true })
            }
            .combinedClickable(role = Role.Button, onLongClickLabel = if (editable) "Tab options" else null,
                onLongClick = if (editable) ({ tabs.open = ""; menu = true }) else null,
                onClick = { tabs.open = ""; m.navigate(page.id) })
            .heightIn(min = (34 + gap * 2).coerceAtLeast(48).dp).padding(start = 20.dp, end = 12.dp, top = gap.dp, bottom = gap.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            HqIcon(page.icon, feature = true)
            Column(Modifier.weight(1f).padding(start = 4.dp)) {
                Text(page.label, fontSize = 17.sp, lineHeight = 22.sp, letterSpacing = (-.15).sp)
                if (!plugin.isNullOrBlank()) Text(plugin, color = muted, style = MaterialTheme.typography.bodyMedium)
                if (side && value.isNotEmpty()) Text(value, color = muted, style = MaterialTheme.typography.bodyMedium)
            }
            if (!side && value.isNotEmpty()) Text(value, color = muted, fontSize = 15.sp)
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(20.dp), tint = muted.copy(alpha = .58f))
        }
        if (separate && LocalScreenCard.current == Color.Unspecified) {
            HorizontalDivider(Modifier.align(Alignment.BottomCenter).padding(start = 58.dp, end = 20.dp),
                thickness = .6.dp, color = ink.copy(alpha = if (m.prefs.optBoolean("contrast")) .42f else .15f))
        }
        if (editable) DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            if (canEdit) Choice(action, { menu = false }, toggle)
            Choice("Edit Tabs", { menu = false }) { m.navigate("edit-tabs") }
        }
    }
}
