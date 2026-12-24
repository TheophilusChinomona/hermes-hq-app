package com.hqbot.android.clawcron

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.text.format.DateFormat
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

@Composable
internal fun SelectionDialog(
    title: String, options: List<String>, close: () -> Unit, pick: (String) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    val filtered = remember(query, options) { options.filter { it.contains(query.trim(), ignoreCase = true) } }
    AlertDialog(
        onDismissRequest = close, title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(query, { query = it.take(128) }, singleLine = true, label = { Text("Search") },
                    modifier = Modifier.fillMaxWidth())
                if (filtered.isEmpty()) Hint("No matches.")
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 320.dp)) {
                    items(filtered, key = { it }) { item ->
                        TextButton(onClick = { pick(item); close() }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                            Text(item, modifier = Modifier.fillMaxWidth())
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = close) { Text("Cancel") } },
    )
}

@Composable
internal fun CronInput(
    label: String, value: String, enabled: Boolean, tag: String, limit: Int = 2048,
    lines: Int = 1, number: Boolean = false, change: (String) -> Unit,
) {
    var tooLong by remember(tag) { mutableStateOf(false) }
    OutlinedTextField(
        value = value, onValueChange = {
            tooLong = it.length > limit
            if (!tooLong) change(it)
        },
        enabled = enabled, modifier = Modifier.fillMaxWidth().testTag(tag), label = { Text(label) },
        singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else maxOf(10, lines),
        isError = tooLong, supportingText = if (tooLong) ({
            Text("This field accepts up to $limit characters. The previous value was kept.")
        }) else null,
        keyboardOptions = KeyboardOptions(keyboardType = if (number) KeyboardType.Number else KeyboardType.Text),
    )
}

private fun Timing.frequency() = when {
    expression.trim().startsWith("every ", true) -> Frequency.Interval
    expression.trim().matches(Regex("""\d{4}-\d\d-\d\dT.*""")) -> Frequency.Once
    else -> Preset.read(expression)?.frequency ?: Frequency.Custom
}

private fun defaultOnce(now: Long): OffsetDateTime = Instant.ofEpochMilli(now).atOffset(ZoneOffset.UTC)
    .plusDays(1).withHour(9).withMinute(0).withSecond(0).withNano(0)

@Composable
internal fun TimingEditor(timing: Timing, enabled: Boolean, now: Long, change: (Timing) -> Unit) {
    var frequency by remember { mutableStateOf(timing.frequency()) }
    var preset by remember { mutableStateOf(Preset.read(timing.expression) ?: Preset()) }
    var showTime by remember { mutableStateOf(false) }
    var showDate by remember { mutableStateOf(false) }
    var showZones by remember { mutableStateOf(false) }
    val (parsed, problem) = remember(timing) {
        try { timing.parse() to null } catch (error: CronProblem) { null to error.words }
    }
    val context = LocalContext.current
    val currentZone = ZoneId.systemDefault()
    val once = (parsed as? Rule.Once)?.let { OffsetDateTime.parse(it.at) } ?: defaultOnce(now)

    fun presetChanged(next: Preset) {
        preset = next
        change(timing.copy(expression = next.expression, anchor = ""))
    }
    fun onceChanged(value: OffsetDateTime) {
        change(Timing(DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(value)))
    }
    fun expressionChanged(value: String) {
        val next = timing.copy(expression = value)
        // Pasting a complete schedule into a different free-text field updates the visible options.
        // Keep incompatible options visible until the user clears them or picks a different type.
        val rule = try { next.parse() } catch (_: CronProblem) { null }
        when (rule) {
            is Rule.Once -> frequency = Frequency.Once
            is Rule.Interval -> frequency = Frequency.Interval
            is Rule.Cron -> frequency = Frequency.Custom
            null -> Unit
        }
        change(next)
    }
    fun select(next: Frequency) {
        if (frequency == next) return
        frequency = next
        when (next) {
            Frequency.Interval -> change(Timing("every 2h"))
            Frequency.Once -> onceChanged(defaultOnce(now))
            Frequency.Custom -> if (parsed !is Rule.Cron) change(Timing(preset.expression))
            else -> presetChanged(preset.copy(frequency = next))
        }
    }

    JobCard("Schedule") {
        Actions {
            Frequency.entries.forEach { pick ->
                FilterChip(selected = frequency == pick, onClick = { select(pick) }, enabled = enabled,
                    label = { Text(pick.label) }, modifier = Modifier.heightIn(min = 48.dp))
            }
        }
        if (frequency == Frequency.Weekly) {
            Text("Repeat on", style = MaterialTheme.typography.labelLarge)
            Actions {
                for (day in listOf(1, 2, 3, 4, 5, 6, 0)) {
                    val selected = day in preset.weekdays
                    FilterChip(
                        selected = selected, enabled = enabled && (!selected || preset.weekdays.size > 1),
                        label = { Text(weekdayWord(day, short = true)) },
                        modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = weekdayWord(day) },
                        onClick = {
                            val days = if (selected) preset.weekdays - day else preset.weekdays + day
                            if (days.isNotEmpty()) presetChanged(preset.copy(weekdays = days))
                        },
                    )
                }
            }
        }
        if (frequency == Frequency.Monthly) {
            Choice("Day of the month", preset.day, (1..31).toList(), { "Day $it" },
                { presetChanged(preset.copy(day = it)) }, enabled)
            if (preset.day >= 29) Hint("Months without day ${preset.day} skip this run.")
        }
        when (frequency) {
            Frequency.Hourly -> Choice("Minutes past the hour", preset.minute, (0..59).toList(),
                { "$it minutes past the hour" }, { presetChanged(preset.copy(minute = it)) }, enabled)
            Frequency.Interval -> {
                CronInput("Interval", timing.expression, enabled, "cron.interval", 512) { expressionChanged(it) }
                Hint("Use seconds, minutes, hours or days. For example, every 1.5h.")
                CronInput("Anchor in Unix milliseconds (optional)", timing.anchor, enabled, "cron.anchor", 16,
                    number = true) { change(timing.copy(anchor = it)) }
                (parsed as? Rule.Interval)?.anchorMs?.let { Hint(instantLabel(it)) }
            }
            Frequency.Once -> {
                CronInput("Date and time with offset", timing.expression, enabled, "cron.once", 512) {
                    expressionChanged(it)
                }
                Hint("Use an ISO time with Z for UTC or an explicit offset, such as 2032-06-04T09:00:00+02:00.")
                Actions {
                    OutlinedButton(onClick = { showDate = true }, enabled = enabled) { Text("Choose date") }
                    OutlinedButton(onClick = { showTime = true }, enabled = enabled) { Text("Time · ${once.offset}") }
                }
            }
            Frequency.Custom -> {
                CronInput("Cron expression", timing.expression, enabled, "cron.expression", 512) {
                    expressionChanged(it)
                }
                Hint("Minute, hour, day, month and weekday. Add seconds at the beginning if needed.")
            }
            Frequency.Quarter -> Unit
            else -> OutlinedButton(onClick = { showTime = true }, enabled = enabled) { Text("Time · ${preset.clock}") }
        }
        if (frequency.cron) {
            CronInput("IANA time zone (optional)", timing.zone, enabled, "cron.zone", 100) {
                change(timing.copy(zone = it))
            }
            Actions {
                TextButton(onClick = { showZones = true }, enabled = enabled) { Text("Choose zone") }
                if (currentZone.id in cronZones) {
                    TextButton(onClick = { change(timing.copy(zone = currentZone.id)) }, enabled = enabled) { Text("Device zone") }
                }
                TextButton(onClick = { change(timing.copy(zone = "UTC")) }, enabled = enabled) { Text("UTC") }
                if (timing.zone.isNotBlank()) {
                    TextButton(onClick = { change(timing.copy(zone = "")) }, enabled = enabled) { Text("Use gateway time") }
                }
            }
            if (timing.zone.isBlank()) Hint("Times follow the gateway clock. Its time zone can differ from this device.")
            CronInput("Stagger in milliseconds (optional)", timing.stagger, enabled, "cron.stagger", 16,
                number = true) { change(timing.copy(stagger = it)) }
            Hint("Leave blank for the gateway default. Zero requests no stagger.")
        }
        if (parsed != null) {
            Text(parsed.summary, style = MaterialTheme.typography.titleSmall)
            val preview = remember(parsed, now) { parsed.estimate(now) }
            if (parsed is Rule.Cron && frequency != Frequency.Custom) Fact("Cron expression", parsed.expr, mono = true)
            if (preview != null && parsed !is Rule.Once) {
                Hint("Estimated next time on this device · ${instantLabel(preview)}. OpenClaw sets the actual run time.")
            }
        } else if (problem != null) Hint(problem, warn = true)
    }
    if (showZones && enabled) SelectionDialog("Choose a time zone", cronZones, { showZones = false }) {
        change(timing.copy(zone = it))
    }
    // Use the system pickers so touch, keyboard, TalkBack and 12/24-hour preferences stay native.
    if (showTime && enabled) DisposableEffect(Unit) {
        val oneTime = frequency == Frequency.Once
        val picker = TimePickerDialog(context, { _, hour, minute ->
            if (oneTime) onceChanged(once.withHour(hour).withMinute(minute).withSecond(0).withNano(0))
            else presetChanged(preset.copy(hour = hour, minute = minute))
        }, if (oneTime) once.hour else preset.hour, if (oneTime) once.minute else preset.minute,
            DateFormat.is24HourFormat(context))
        picker.setOnDismissListener { showTime = false }
        picker.show()
        onDispose { picker.dismiss() }
    }
    if (showDate && enabled) DisposableEffect(Unit) {
        val picker = DatePickerDialog(context, { _, year, month, day ->
            onceChanged(once.withDayOfMonth(1).withYear(year).withMonth(month + 1).withDayOfMonth(day))
        }, once.year, once.monthValue - 1, once.dayOfMonth)
        picker.setOnDismissListener { showDate = false }
        picker.show()
        onDispose { picker.dismiss() }
    }
}
