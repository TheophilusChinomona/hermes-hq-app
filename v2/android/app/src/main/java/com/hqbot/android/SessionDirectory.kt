package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.projects.ProjectChat

/** Sessions owns the directory search for both segments. A project's own detail has a separate query. */
internal class SessionDirectory(
    val query: String, val profile: String, val filter: String,
    val clear: () -> Unit, val open: () -> Unit,
    val bar: @Composable (() -> Unit) -> Unit,
) {
    fun matches(chat: ProjectChat): Boolean {
        if (profile.isNotEmpty() && chat.profile != profile) return false
        return when (filter) {
            "Working" -> chat.working
            "Unread" -> chat.unread
            "Needs You" -> chat.needsInput
            "Pinned" -> chat.pinned
            "Archived" -> chat.archived
            else -> true
        }
    }
}

internal val LocalSessionDirectory = compositionLocalOf<SessionDirectory?> { null }

@Composable
internal fun SessionFilterStrip(bot: String, filter: String, clear: () -> Unit) {
    val labels = listOfNotNull(bot.takeIf { it.isNotEmpty() }, filter.takeUnless { it == "All" })
    if (labels.isEmpty()) return
    InputChip(selected = true, onClick = clear,
        modifier = Modifier.padding(horizontal = 18.dp).testTag("sessions.filter-strip"),
        label = { Text(labels.joinToString(" · "), maxLines = 1, overflow = TextOverflow.Ellipsis) },
        trailingIcon = { Icon(Icons.Rounded.Close, "Clear filters", Modifier.size(18.dp)) })
}

@Composable
internal fun SessionHeading(name: String, count: Int, collapsed: Boolean, toggle: () -> Unit) {
    Row(Modifier.fillMaxWidth().testTag("sessions.group." + name)
        .semantics { heading(); stateDescription = if (collapsed) "Collapsed" else "Expanded" }
        .clickable(role = Role.Button, onClickLabel = if (collapsed) "Expand" else "Collapse", onClick = toggle)
        .heightIn(min = 48.dp).padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(name, color = muted, fontWeight = FontWeight.Medium, fontSize = 16.sp)
        Text(count.toString(), Modifier.padding(start = 7.dp), color = muted, fontSize = 15.sp)
        Icon(if (collapsed) Icons.Rounded.ChevronRight else Icons.Rounded.ExpandMore, null,
            modifier = Modifier.size(21.dp), tint = muted)
    }
}
