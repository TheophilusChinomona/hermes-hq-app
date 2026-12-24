package com.hqbot.android.agenda

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.automirrored.outlined.ArrowForwardIos
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.format.DateTimeParseException

@Composable
internal fun AgendaContent(
    session: AgendaSession,
    page: AgendaPage,
    demo: Boolean,
    request: ((AgendaPage.Permission) -> Unit)?,
) {
    var editing by remember(page) { mutableStateOf(false) }
    val list = when (page) {
        is AgendaPage.Events -> page
        is AgendaPage.Review -> page.list
        else -> null
    }
    val listScroll = remember(list?.items) { ScrollState(0) }
    var lastRow by remember(list?.items) { mutableStateOf(-1) }
    val title = when (page) {
        is AgendaPage.Choose -> if (editing) "Choose a date" else "Calendar events"
        is AgendaPage.Permission -> "Calendar access"
        is AgendaPage.Reading -> "Calendar events"
        is AgendaPage.Events -> if (page.items.isEmpty()) "Calendar events" else "Choose one event"
        is AgendaPage.Review -> "Review event"
        is AgendaPage.Closed -> return
    }
    val backLabel = when {
        editing || page is AgendaPage.Events -> "Back to date selection"
        page is AgendaPage.Review -> "Choose another event"
        page is AgendaPage.Reading -> "Cancel preview"
        page is AgendaPage.Permission -> "Cancel permission request"
        else -> "Back to personal tools"
    }
    val back: () -> Unit = { if (editing) editing = false else session.back(page) }

    // Preserve the list's scroll position on return, and the review's focus on field changes.
    key(title, page is AgendaPage.Reading, page is AgendaPage.Events) {
        val scroll = if (page is AgendaPage.Events) listScroll else remember { ScrollState(0) }
        AgendaFrame(title, demo, backLabel, back, !editing && (page !is AgendaPage.Events || lastRow < 0), scroll) { wide ->
            when (page) {
                is AgendaPage.Choose -> if (editing) {
                    DateEntry(page, session, back)
                } else {
                    DateChooser(page, session, demo, wide, request) { editing = true }
                }
                is AgendaPage.Permission, is AgendaPage.Reading -> {
                    val asking = page is AgendaPage.Permission
                    AgendaHint(
                        if (asking) "Waiting for Android’s permission choice…" else "Looking for events on " + page.day.label + "…",
                        Modifier.testTag(if (asking) "agenda_waiting" else "agenda_loading")
                            .semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
                is AgendaPage.Events -> EventList(page, lastRow, back) { index ->
                    lastRow = index
                    session.select(page, index)
                }
                is AgendaPage.Review -> Review(page, session, wide)
                is AgendaPage.Closed -> Unit
            }
            if (!editing) AgendaAction("Cancel", "agenda_cancel") { session.cancel(page) }
        }
    }
}

@Composable
private fun DateChooser(
    page: AgendaPage.Choose,
    session: AgendaSession,
    demo: Boolean,
    wide: Boolean,
    request: ((AgendaPage.Permission) -> Unit)?,
    edit: () -> Unit,
) {
    AgendaColumns(wide, first = {
        DateStrip(page.day, session.today, edit) { session.choose(page, it) }
        if (page.day.date != session.today.date) {
            AgendaAction("Today", "agenda_today") { session.choose(page, session.today.date) }
        }
        AgendaHint(
            if (demo) "Try today or tomorrow with fictional studio events. Your calendar and Android permissions stay unchanged."
            else "Preview up to $AGENDA_LIMIT event titles and times from visible calendars for one day. HQ skips notes, locations and guests."
        )
    }, second = {
        when (page.notice) {
            AgendaAccess.Denied -> AgendaProblem(
                if (demo) "Demo access was denied. Allow the sample to try again."
                else "Calendar access is off. Ask again or open Manage permissions in Device Access and allow Calendar.",
                "agenda_denied",
            )
            AgendaAccess.Unavailable -> AgendaProblem(
                if (demo) "The sample calendar was unavailable. Try again."
                else "HQ couldn’t open the calendar. Check that a calendar is available on this device and try again.",
                "agenda_unavailable",
            )
            AgendaAccess.Stopped -> AgendaProblem(
                "The preview stopped. Try again with HQ open and your device unlocked.", "agenda_stopped",
            )
            else -> Unit
        }
        if (page.granted) {
            AgendaHint("Choose one event to review. Only the text you approve goes into this chat’s draft.")
            val label = when {
                page.notice != null -> "Try again"
                demo -> "Show sample events"
                else -> "Show events"
            }
            AgendaAction(label, "agenda_preview", primary = true) { session.preview(page) }
        } else {
            if (!demo) AgendaHint(
                "Android grants read access to your calendars. HQ can’t change events. You’ll choose when to preview the day."
            )
            val label = when {
                demo -> "Allow sample access"
                page.notice == AgendaAccess.Denied -> "Request calendar access again"
                else -> "Request calendar access"
            }
            AgendaAction(label, "agenda_permission", primary = true) {
                session.request(page) { ticket -> request?.invoke(ticket) }
            }
        }
        if (demo && page.granted && page.notice == null) {
            AgendaAction("Simulate denied access", "agenda_demo_deny") { session.fail(page, AgendaAccess.Denied) }
            AgendaAction("Simulate unavailable calendar", "agenda_demo_unavailable") {
                session.fail(page, AgendaAccess.Unavailable)
            }
        }
    })
}

@Composable
private fun DateStrip(day: AgendaDay, today: AgendaDay, edit: () -> Unit, change: (LocalDate) -> Unit) {
    val previous: @Composable () -> Unit = {
        IconButton(
            onClick = { change(day.date.minusDays(1)) },
            enabled = day.date > LocalDate.of(1970, 1, 1),
            modifier = Modifier.testTag("agenda_previous"),
        ) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Previous day") }
    }
    val next: @Composable () -> Unit = {
        IconButton(
            onClick = { change(day.date.plusDays(1)) },
            enabled = day.date < LocalDate.of(9999, 12, 31),
            modifier = Modifier.testTag("agenda_next"),
        ) { Icon(Icons.AutoMirrored.Outlined.ArrowForward, "Next day") }
    }
    val date: @Composable (Modifier) -> Unit = { modifier ->
        TextButton(onClick = edit, modifier = modifier.testTag("agenda_date")) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    day.label, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium,
                )
                Text(if (day == today) "Today · Change date" else "Change date", textAlign = TextAlign.Center)
            }
        }
    }
    AgendaGroup {
        BoxWithConstraints(Modifier.fillMaxWidth().padding(4.dp)) {
            if (maxWidth >= (96 + 164 * LocalDensity.current.fontScale).dp) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    previous()
                    date(Modifier.weight(1f))
                    next()
                }
            } else {
                Column {
                    date(Modifier.fillMaxWidth())
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceAround) {
                        previous()
                        next()
                    }
                }
            }
        }
    }
}

@Composable
private fun DateEntry(page: AgendaPage.Choose, session: AgendaSession, back: () -> Unit) {
    var value by remember { mutableStateOf(page.day.date.toString()) }
    var invalid by remember { mutableStateOf(false) }
    val applyDate: () -> Unit = {
        val date = try { LocalDate.parse(value) } catch (_: DateTimeParseException) { null }
        if (date != null && date.year in 1970..9999) session.choose(page, date)
        else invalid = true
    }
    OutlinedTextField(
        value = value,
        onValueChange = { text ->
            if (text.length <= 10 && text.all { it in '0'..'9' || it == '-' }) {
                value = text
                invalid = false
            }
        },
        label = { Text("Date (YYYY-MM-DD)") },
        modifier = Modifier.fillMaxWidth().then(agendaFocus(true)).testTag("agenda_date_input"),
        singleLine = true,
        isError = invalid,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { applyDate() }),
    )
    if (invalid) AgendaProblem("Enter a valid date from 1970 through 9999, such as 2032-06-14.", "agenda_date_error")
    AgendaAction("Choose date", "agenda_date_apply", primary = true, onClick = applyDate)
    AgendaAction("Cancel", "agenda_date_cancel", onClick = back)
}

@Composable
private fun EventList(page: AgendaPage.Events, lastRow: Int, back: () -> Unit, select: (Int) -> Unit) {
    Text(page.day.label, Modifier.testTag("agenda_day").semantics { heading() }, style = MaterialTheme.typography.titleMedium)
    if (page.items.isEmpty()) {
        AgendaHint(
            "No events to preview for this day. Choose another date.",
            Modifier.testTag("agenda_empty").semantics { liveRegion = LiveRegionMode.Polite },
        )
    } else {
        if (page.items.size == AGENDA_LIMIT) AgendaHint("Showing the first $AGENDA_LIMIT events for this day.")
        AgendaGroup {
            page.items.forEachIndexed { index, item ->
                if (index > 0) HorizontalDivider(Modifier.padding(horizontal = 16.dp))
                Row(
                    Modifier.fillMaxWidth().then(agendaFocus(index == lastRow)).testTag("agenda_event_$index")
                        .clickable(role = Role.Button, onClickLabel = "Review event") { select(index) }
                        .heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(item.title ?: "Event without a visible title", style = MaterialTheme.typography.titleMedium)
                        AgendaHint(item.startLine.removePrefix("Starts · ").removePrefix(page.day.label + " · "))
                        item.endLine?.let { AgendaHint(it.replace(page.day.label + " · ", "")) }
                    }
                    Icon(Icons.AutoMirrored.Outlined.ArrowForwardIos, null, Modifier.size(16.dp),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
    AgendaAction("Change date", "agenda_change_date", primary = page.items.isEmpty(), onClick = back)
}

@Composable
private fun Review(page: AgendaPage.Review, session: AgendaSession, wide: Boolean) {
    val item = page.item
    AgendaColumns(wide, first = {
        if (item.title != null || item.endLine != null) {
            AgendaGroup {
                if (item.title != null) {
                    AgendaField("Include title", item.title, "agenda_title", page.title) {
                        session.fields(page, title = it)
                    }
                }
                if (item.title != null && item.endLine != null) HorizontalDivider(Modifier.padding(horizontal = 16.dp))
                if (item.endLine != null) {
                    AgendaField(
                        if (item.allDay) "Include last day" else "Include end time",
                        item.endLine, "agenda_end", page.end,
                    ) { session.fields(page, end = it) }
                }
            }
        } else {
            AgendaHint(if (item.allDay) "Only the date is available." else "Only the start time is available.")
        }
    }, second = {
        Text("Draft text", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        AgendaGroup {
            Text(page.text, Modifier.padding(16.dp).testTag("agenda_review"), style = MaterialTheme.typography.bodyLarge)
        }
        AgendaHint("You can edit this text in chat. Nothing is sent.")
        if (page.rejected) AgendaProblem(
            "The chat couldn’t accept this draft. Try again or cancel.", "agenda_draft_rejected",
        )
        AgendaAction("Use in draft", "agenda_insert", primary = true) { session.insert(page) }
    })
}
