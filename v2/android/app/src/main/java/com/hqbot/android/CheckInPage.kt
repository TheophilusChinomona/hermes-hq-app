package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private data class CheckDecision(val title: String, val detail: String, val action: String, val perform: suspend () -> CheckReport)

@Composable internal fun CheckInPage(m: HqModel, api: HqApi) {
    val client = remember(api) { CheckIns(api) }
    Remote(api, read = { client.read() }) { initial, refresh ->
        var report by remember { mutableStateOf(initial) }
        val scope = rememberCoroutineScope()
        val edits = remember { mutableStateMapOf<String, Any>() }
        var busy by remember { mutableStateOf(false) }
        var decision by remember { mutableStateOf<CheckDecision?>(null) }
        var discard by remember { mutableStateOf(false) }
        var error by remember { mutableStateOf("") }
        var tab by remember { mutableIntStateOf(0) }
        val selected = m.bots.find { it.key == api.profile }
        val bot = selected?.let { m.styled(it).name } ?: api.profile
        val live = report.settings
        val readOnly = api.readOnly || m.readOnly
        fun edit(key: String, value: Any) {
            if (value == live[key]) edits.remove(key) else edits[key] = value
        }
        BackHandler(busy || edits.isNotEmpty()) { if (!busy) discard = true }
        Column(Modifier.fillMaxSize().testTag("checkins")) {
            Row(Modifier.padding(horizontal = 18.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(bot, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                TextButton({ if (edits.isNotEmpty()) discard = true else refresh() }, enabled = !busy) { Text("Refresh") }
            }
            Segments(listOf("Check-ins", "Schedule", "History"), tab) { tab = it }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (error.isNotBlank()) LinkRow("Check the result", detail = error)
            if (readOnly) LinkRow("Viewing check-ins", detail = READ_ONLY_MESSAGE)
            key(tab) {
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 20.dp)) {
                    when (tab) {
                        0 -> {
                            val enabled = live["enabled"] == true
                            val state = when { !enabled -> "Off"; report.paused -> "Paused"; else -> "On" }
                            Section("Automatic check-ins · $state")
                            LinkRow(report.budget, "usage", listOf(report.zone, report.note).filter { it.isNotBlank() }.joinToString(" · "))
                            if (report.summary.isNotEmpty()) LinkRow("Last check", detail = report.summary)
                            if (report.next.isNotBlank()) LinkRow("Next check-in", detail = report.next)
                            if (report.problem.isNotEmpty()) {
                                LinkRow(report.problem)
                                if (report.retry != null) TextButton({
                                    decision = CheckDecision("Retry this schedule?", "Apply the current time again for $bot.", "Retry") {
                                        client.retrySchedule(report)
                                    }
                                }, enabled = !readOnly && !busy && edits.isEmpty(), modifier = Modifier.padding(horizontal = 12.dp)) { Text("Retry schedule") }
                                if (report.retry != null && edits.isNotEmpty()) {
                                    Text("Save or discard your changes before retrying the schedule.",
                                        Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.bodySmall)
                                }
                            }
                            if (enabled) OutlinedButton({
                                decision = CheckDecision("Check now?", "Ask $bot to check now using the current settings. This may use your model allowance.", "Check now") {
                                    client.runNow()
                                }
                            }, enabled = !readOnly && !busy && edits.isEmpty(), modifier = Modifier.padding(horizontal = 20.dp)) { Text("Check now") }
                            Section("Suggestions and follow-ups")
                            if (report.items.isEmpty()) LinkRow("You’re caught up", detail = "No open check-ins for $bot.")
                            for (item in report.items) {
                                LinkRow(item.title, if (item.urgent) "notifications" else "tasks",
                                    listOf(item.detail, item.due).filter { it.isNotEmpty() }.joinToString("\n"))
                                Row(Modifier.padding(horizontal = 14.dp)) {
                                    val enabledActions = !busy && edits.isEmpty()
                                    if (item.draft || item.kind == "task") {
                                        TextButton({ selected?.let(m::openBot) }, enabled = enabledActions) { Text("Review in chat") }
                                    } else {
                                        val text = if (item.kind == "loop") "Mark resolved" else "Accept"
                                        TextButton({
                                            decision = CheckDecision("$text?", item.title + "\n" + item.detail, text) { client.respond(item, true) }
                                        }, enabled = !readOnly && enabledActions) { Text(text) }
                                    }
                                    TextButton({
                                        decision = CheckDecision("Dismiss suggestion?", item.title, "Dismiss") { client.respond(item, false) }
                                    }, enabled = !readOnly && enabledActions) { Text("Dismiss") }
                                }
                                HorizontalDivider()
                            }
                        }
                        1 -> {
                            if (!supportsChecks(report.version)) {
                                LinkRow("Update the check-in plugin", detail = "This version supports status and history.")
                            } else {
                                LinkRow("Times use the gateway’s timezone", "jobs", report.zone)
                                for ((title, options) in checkGroups) {
                                    Section(title)
                                    for (option in options.filter { it.available(report.version, api.profile) }) {
                                        if (option.key == "watch_bots") {
                                            CheckInTeammates(m, api, report, edits, busy || readOnly) { edit(option.key, it) }
                                            continue
                                        }
                                        if (readOnly) {
                                            LinkRow(option.label, detail = option.display(live.getValue(option.key)))
                                            continue
                                        }
                                        if (option.key == "gbrain_enabled" && !report.brain && live[option.key] != true) continue
                                        key(option.key) {
                                            CheckInControl(option, edits[option.key] ?: live.getValue(option.key), api, report, busy) {
                                                edit(option.key, it)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        2 -> {
                            Section("Recent check-ins")
                            if (report.history.isEmpty()) LinkRow("No recent check-ins")
                            for ((label, detail) in report.history) LinkRow(label.replaceFirstChar { it.uppercase() }, "jobs", detail)
                        }
                    }
                }
            }
            if (edits.isNotEmpty()) Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton({ edits.clear() }, enabled = !busy) { Text("Discard") }
                Button({
                    val patch = edits.toMap()
                    val changes = patch.map { (key, value) ->
                        val option = checkOptions.getValue(key)
                        option.label + " · " + option.display(value)
                    }.toMutableList()
                    if ("watch_bots" in patch || "watch_all_bots" in patch) {
                        val selectedTeam = ((patch["watch_bots"] ?: live["watch_bots"]) as? List<*>).orEmpty()
                        changes += checkInTeamNote(api.profile, (patch["watch_all_bots"] ?: live["watch_all_bots"]) == true,
                            selectedTeam.filterIsInstance<String>())
                    }
                    decision = CheckDecision("Save changes for $bot?", changes.joinToString("\n"), "Save") { client.change(report, patch) }
                }, enabled = !readOnly && !busy && edits.all { (key, value) -> checkOptions.getValue(key).valid(value, api.profiles, api.profile) }) {
                    Text("Review changes")
                }
            }
        }
        if (discard) Confirm("Discard these changes?", "Reload the current settings for $bot.", "Discard", { discard = false }, true) {
            edits.clear()
            refresh()
        }
        decision?.let { action ->
            Confirm(action.title, action.detail, action.action, { decision = null }) {
                if (busy || m.readOnly || api.readOnly || !m.currentGateway(api)) return@Confirm
                busy = true
                error = ""
                scope.launch {
                    try {
                        report = action.perform()
                        edits.clear()
                        m.notice = "Check-ins updated."
                    } catch (e: Exception) {
                        if (e is CancellationException && e !is kotlinx.coroutines.TimeoutCancellationException) throw e
                        error = e.notice()
                    } finally { busy = false }
                }
            }
        }
    }
}

@Composable private fun CheckInControl(
    option: CheckOption, value: Any, api: HqApi, report: CheckReport, busy: Boolean, onChange: (Any) -> Unit
) {
    val key = option.key
    when {
        value is Boolean -> Toggle(option.label, value, option.note) { if (!busy) onChange(it) }
        key == "paused_until" -> {
            val paused = if (value == report.settings[key]) report.paused else value == "tomorrow"
            Toggle("Pause until tomorrow", paused, if (report.paused) "Currently paused until " + report.settings[key] else "") {
                if (!busy) onChange(if (it) "tomorrow" else "")
            }
        }
        option.choices.isNotEmpty() || option.range != null -> {
            var open by remember { mutableStateOf(false) }
            Box {
                LinkRow(option.label, detail = option.display(value), onClick = { if (!busy) open = true })
                DropdownMenu(open, { open = false }) {
                    val choices = option.range?.associate { it.toString() to it.toString() } ?: option.choices
                    choices.forEach { (raw, title) ->
                        if (raw != "page" || supportsChecks(report.version, "0.8.0-beta.1")) {
                            Choice(title, { open = false }) { onChange(if (option.initial is Int) raw.toInt() else raw) }
                        }
                    }
                }
            }
        }
        else -> {
            val time = key.endsWith("_time") || key.startsWith("quiet_")
            val valid = option.valid(value, api.profiles)
            OutlinedTextField(value.toString(), { onChange(it.take(if (time) 5 else 2000)) },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 6.dp).testTag("check-$key"),
                label = { Text(option.label) }, isError = !valid, enabled = !busy, singleLine = time, maxLines = if (time) 1 else 7,
                supportingText = if (!valid) ({ Text("Use a time such as 08:30.") }) else null)
        }
    }
}
