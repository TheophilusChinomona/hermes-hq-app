@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

internal enum class RosterActivity(val title: String) {
    ALL("Any Time"), ACTIVE("Active Now"), RECENT("Recently Active"), OLDER("Older");

    fun matches(working: Boolean, updated: Long?, now: Long): Boolean {
        val recent = updated != null && updated > 0L && updated >= now - 7L * 24 * 60 * 60 * 1000
        return when (this) {
            ALL -> true
            ACTIVE -> working
            RECENT -> recent
            OLDER -> !recent
        }
    }
}

internal enum class RosterShow(val title: String) {
    ALL("All"), BOTS("Bots"), ROOMS("Group Chats")
}

@Composable
internal fun RosterFilters(
    m: HqModel, show: RosterShow, activity: RosterActivity, hidden: Boolean,
    setShow: (RosterShow) -> Unit, setActivity: (RosterActivity) -> Unit,
    order: () -> Unit, options: (RosterOption) -> Unit, toggleHidden: () -> Unit, close: () -> Unit,
) {
    var expanded by remember { mutableStateOf("") }
    val scroll = rememberScrollState()
    val count = hiddenBots(m.bots, m.prefs).count { key -> m.bots.any { it.key == key } }
    val sort = when {
        m.prefs.optBoolean("alphabetical") -> "Name"
        m.prefs.namesOf("rowOrder").isNotEmpty() -> "Manual"
        else -> "Recent Activity"
    }
    @Composable fun group(label: String, current: String, names: List<String>, select: (String) -> Unit) {
        val open = expanded == label
        LinkRow(label, detail = current, onClick = { expanded = if (open) "" else label }) {
            Icon(if (open) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                if (open) "Collapse" else "Expand", tint = muted)
        }
        if (open) for (name in names) Row(Modifier.fillMaxWidth().clickable(role = Role.RadioButton) {
            select(name)
            close()
        }.semantics { selected = name == current }.padding(start = 32.dp, end = 20.dp)
            .heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(name, Modifier.weight(1f))
            if (name == current) Icon(Icons.Rounded.Check, "Selected", tint = accent)
        }
    }
    WorkspaceSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().testTag("bots.filters").verticalScroll(scroll).padding(bottom = 20.dp)) {
            Section("Filter and Sort")
            if (m.pages.any { it.id == "groups" }) group("Show", show.title, RosterShow.entries.map { it.title }) { title ->
                setShow(RosterShow.entries.single { it.title == title })
            }
            group("Activity", activity.title, RosterActivity.entries.map { it.title }) { title ->
                setActivity(RosterActivity.entries.single { it.title == title })
            }
            group("Sort By", sort, listOf("Recent Activity", "Manual", "Name")) {
                when (it) {
                    "Manual" -> order()
                    "Name" -> m.set("alphabetical", true)
                    else -> { m.set("alphabetical", false); m.set("rowOrder", null) }
                }
            }
            group("Group By", if (m.flatBots) "None" else "Sections", listOf("Sections", "None")) {
                m.saveFlatBots(it == "None")
            }
            HorizontalDivider()
            LinkRow("Pinned Bots", "pin", if (m.prefs.text("pinnedLook") == "rows") "Rows" else "Faces", {
                close(); options(RosterOption.PINS)
            })
            LinkRow("Chats Under Bots", "sessions", ChatsUnder.all(m.prefs).title, {
                close(); options(RosterOption.CHATS)
            })
            if (count > 0) LinkRow((if (hidden) "Hide " else "Show ") + count +
                if (count == 1) " Hidden Bot" else " Hidden Bots", "bots", onClick = { close(); toggleHidden() })
        }
    }
}
