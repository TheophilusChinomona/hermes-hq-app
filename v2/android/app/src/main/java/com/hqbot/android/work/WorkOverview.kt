package com.hqbot.android.work

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hqbot.android.Face
import com.hqbot.android.LocalBotPortraits
import com.hqbot.android.darkMode
import java.time.LocalDate
import java.time.ZoneId

/** Each item stays lazy, including very long lists. Draw just the outer corners of the group. */
@Composable
internal fun OverviewItem(
    first: Boolean, last: Boolean, indent: Dp, onOpen: () -> Unit,
    modifier: Modifier = Modifier, content: @Composable () -> Unit
) {
    val colors = MaterialTheme.colorScheme
    val top = if (first) 23.dp else 0.dp
    val bottom = if (last) 23.dp else 0.dp
    Surface(
        modifier.fillMaxWidth(), shape = RoundedCornerShape(top, top, bottom, bottom),
        color = if (darkMode) colors.surfaceContainerHigh else colors.surface,
        contentColor = colors.onSurface
    ) {
        Column(Modifier.clickable(role = Role.Button, onClick = onOpen)) {
            content()
            if (!last) HorizontalDivider(Modifier.padding(start = indent, end = 16.dp),
                thickness = .7.dp, color = colors.outlineVariant.copy(alpha = .7f))
        }
    }
}

@Composable
internal fun MiniPortrait(id: String) {
    LocalBotPortraits.current[id]?.let {
        Face(it, 16.dp)
        Spacer(Modifier.width(5.dp))
    }
}

/** With the helper portrait present the note can use the Bot's own words. */
internal fun org.json.JSONObject.taskLine(assigned: Boolean, byBot: Boolean): String {
    val note = str("status_note").trim()
    return when {
        done -> ""
        status == "ready" -> note.ifBlank { if (assigned) "Finished its part" else "Ready to review" }
        status == "needs_you" -> note.ifBlank { if (assigned) "Needs you" else "Needs your input" }
        status == "working" -> if (byBot && note.isNotEmpty()) note else "Working on it"
        assigned -> "Not started yet"
        else -> ""
    }
}

/** On today's list a day-only date is implicit. Keep other days, including overdue times. */
internal fun overviewDate(
    value: String, today: LocalDate = LocalDate.now(), zone: ZoneId = ZoneId.systemDefault(),
    dayImplicit: Boolean = false
): String {
    val day = dayOf(value, zone) ?: return ""
    val time = timeOf(value, zone)?.let(::clockLabel)
    if (day == today) return time ?: if (dayImplicit) "" else "Today"
    return parts(localDay(day, today), time)
}
