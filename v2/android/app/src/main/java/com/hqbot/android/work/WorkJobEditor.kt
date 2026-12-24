package com.hqbot.android.work

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.time.LocalTime
import java.util.Locale
import org.json.JSONObject

@Composable
internal fun JobEditor(state: Schedules, initialOwner: String, original: JSONObject?, capture: JobCapture?) {
    val host = state.host
    var profile by remember { mutableStateOf(initialOwner) }
    var runNow by remember { mutableStateOf(false) }
    val catalog = remember(profile) { WorkLoad<Catalog>() }
    catalog.Load(profile) { state.repo.catalog(profile) }
    val templates = catalog.data?.templates.orEmpty()
    var base by remember { mutableStateOf(original) }
    val initial = remember(base) {
        base?.let { JobForm.read(it) } ?: JobForm(prompt = capture?.prompt.orEmpty(), schedule = capture?.schedule ?: "0 9 * * *")
    }
    var form by remember { mutableStateOf(initial) }
    var conflict by remember { mutableStateOf<JSONObject?>(null) }
    var uncertain by remember { mutableStateOf(false) }
    val editing = base
    val creating = editing == null
    val scriptOnly = editing?.scriptOnly == true
    val dirty = initial != form || profile != initialOwner || runNow
    val error = form.validate(editing)
    val changes = if (error == null) form.fields(editing) else obj()
    val choices = host.client.profiles.filter { it !in state.jobs.data?.readOnly.orEmpty() && it !in state.jobs.data?.failed.orEmpty() }
    val canSave = changes.length() > 0 && conflict == null && !uncertain && profile in choices && !host.client.readOnly
    val action = if (runNow) "Schedule and run" else if (creating) "Schedule" else "Save"
    val zone = editing?.str("timezone")?.orNull() ?: "Gateway time"
    fun save() {
        if (!canSave) return
        val proposed = form
        val chosen = profile
        val immediate = creating && runNow
        val places = proposed.deliver.commaList().joinToString { deliveryName(it) }
        val effect = when {
            immediate -> "The Bot will run once now and again on the saved schedule. Model and tool charges may apply."
            editing?.isPaused == true -> "The job will stay paused."
            editing?.str("state") == "completed" -> "Review the job status after saving."
            else -> "This job may run at the next scheduled time. Model and tool charges may apply."
        }
        val script = if (scriptOnly || editing?.str("script")?.isNotBlank() == true) "\nThe saved script will be retained." else ""
        val modelName = proposed.model.trim().ifBlank { "Bot default" }
        val modelLine = if (scriptOnly) "" else "\nModel · " + parts(modelName, proposed.provider.orNull())
        host.ask(if (immediate) "Schedule and run this job?" else if (creating) "Schedule this job?" else "Save this schedule?",
            masked(parts(profile, proposed.name.orNull()) + "\n" + readSchedule(proposed.schedule).label() +
                " · $zone\nDelivery · $places$modelLine\n\n" + effect + script), action) {
            host.submit({
                if (immediate) state.repo.createAndRun(chosen, proposed)
                else NewSchedule(state.repo.save(chosen, editing, proposed))
            }, { e ->
                if (e is WorkConflict) conflict = e.latest
                if (e is WorkUnconfirmed) uncertain = true
                state.failed(e)
            }) { result ->
                if (state.owner != "all" && state.owner != chosen) state.pick(chosen)
                state.saved(result.job, creating, capture, captureOwner = initialOwner, firstRun = result.firstRun)
            }
        }
    }
    WorkEditor(if (creating) "New job" else "Edit job", action, dirty, canSave, ::save) {
        Hint("Bot · $profile")
        if (creating && choices.size > 1 && !uncertain) {
            Choice("Schedule with", profile, choices.map { it to it }) { owner ->
                if (profile != owner) host.ask("Schedule with @" + owner + "?",
                    "Keep the prompt, name and timing. Delivery, model and skills will reset for this Bot.", "Change Bot") {
                    form = form.copy(deliver = "local", model = "", provider = "", skills = "")
                    profile = owner
                    runNow = false
                }
            }
        }
        if (uncertain) {
            CheckSchedule(state, profile) { uncertain = false }
        }
        val latest = conflict
        if (editing != null && latest != null) {
            if (latest.scriptOnly != editing.scriptOnly || masked(latest.toString()) != latest.toString()) {
                Hint("The job’s type or protected settings changed. Leave this draft and reopen the job to edit the latest version.")
            } else ConflictBox(editing, latest, changes, canCombine = error == null, useLatest = {
                base = latest
                form = JobForm.read(latest)
                conflict = null
            }, combine = {
                if (error != null) host.problem(error) else {
                    base = latest
                    form = JobForm.read(latest.withChanges(changes))
                    conflict = null
                }
            })
        }
        LoadStatus(catalog, "job options")
        catalog.data?.warning?.orNull()?.let { warning ->
            NoticeBox(Notice(warning, false, "Retry") { catalog.refresh() })
        }
        if (creating && !dirty && capture?.text.isNullOrBlank() && templates.isNotEmpty()) {
            MenuButton("Start from a template") { close ->
                templates.forEach { t ->
                    MenuChoice(masked(t.title.ifBlank { t.str("key").human() })) {
                        close()
                        val targets = catalog.data?.targets.orEmpty()
                        host.push { TemplateEditor(state, profile, t, targets) }
                    }
                }
            }
        }
        WorkGroup {
            Field("Name (optional)", form.name, { form = form.copy(name = it) }, tag = "jobs.name")
            if (!scriptOnly) Field("What should the Bot do?", form.prompt, { form = form.copy(prompt = it) },
                lines = 4, tag = "jobs.prompt")
            else Hint("This job runs a saved script. Only the name, schedule and delivery can be edited here.")
        }
        WorkGroup {
            ScheduleControl(form.schedule, zone) { form = form.copy(schedule = it) }
            val current by produceState(java.time.Instant.now()) {
                while (true) {
                    kotlinx.coroutines.delay(60_000L - value.toEpochMilli() % 60_000L)
                    value = java.time.Instant.now()
                }
            }
            val clock = remember(profile, editing, state.jobs.data) {
                jobClock(profile, editing, state.jobs.data?.jobs.orEmpty())
            }
            val preview = remember(form.schedule, clock, current) {
                readSchedule(form.schedule).nextRunLabel(!creating, clock, current)
            }
            if (preview != null) Hint(preview)
        }
        WorkGroup {
            DeliveryControl(form.deliver, catalog.data?.targets.orEmpty(), state.inbox.data != null && state.inboxOwner == profile) {
                form = form.copy(deliver = it)
            }
        }
        if (!scriptOnly) WorkGroup {
            var advanced by remember { mutableStateOf(form.model.isNotEmpty() || form.fallbackModel.isNotEmpty()) }
            Action(if (advanced) "Hide model and skills" else "Model and skills") { advanced = !advanced }
            if (advanced) {
                Hint("Leave the model and provider blank to use the Bot’s default.")
                JobModelPicker(host.client, profile, form.model, form.provider) { model, provider ->
                    form = form.copy(model = model, provider = provider)
                }
                Field("Model", form.model, { form = form.copy(model = it) })
                Field("Provider", form.provider, { form = form.copy(provider = it) })
                if (creating) {
                    Field("Skills, separated by commas", form.skills, { form = form.copy(skills = it) }, lines = 2)
                } else {
                    if (form.skills.isNotEmpty()) Hint(masked("Skills · ${form.skills}"))
                    if (editing?.canFallback == true) {
                        if (editing.rows("fallback_providers").size > 1) {
                            Hint("The saved list of fallback models will be kept.")
                        } else {
                            Hint("An optional fallback can run if the primary model fails.")
                            JobModelPicker(host.client, profile, form.fallbackModel, form.fallbackProvider, true) { model, provider ->
                                form = form.copy(fallbackModel = model, fallbackProvider = provider)
                            }
                            Field("Fallback model", form.fallbackModel, { form = form.copy(fallbackModel = it) })
                            Field("Fallback provider", form.fallbackProvider, { form = form.copy(fallbackProvider = it) })
                        }
                    }
                }
            }
        }
        if (creating) WorkGroup {
            ToggleRow("Run once now", runNow, enabled = !uncertain) { runNow = it }
            Hint("Start the first run as soon as the schedule is saved. You can check the result in Run history.")
        }
        if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
    }
}

@Composable
private fun CheckSchedule(state: Schedules, profile: String, checked: () -> Unit) {
    WorkGroup {
        Text("Check the saved jobs before retrying", style = MaterialTheme.typography.titleSmall)
        Hint("HQ didn’t confirm the change. A second request could create a duplicate.")
        val latest = state.jobs.data
        if (!state.jobs.loading && state.jobs.error == null && latest != null && profile !in latest.failed) {
            latest.jobs.filter { it.owner == profile }.forEach {
                Hint(masked(parts(it.jobName, it.jobSchedule, it.jobSection())))
            }
            Action("I checked the schedules") { checked() }
        } else {
            LoadStatus(state.jobs, "schedules")
            Action("Refresh schedules", !state.jobs.loading) { state.jobs.refresh() }
        }
    }
}

@Composable
private fun ScheduleControl(expression: String, zone: String, update: (String) -> Unit) {
    // Retain Custom while typing, even when a partial expression happens to match a preset.
    var schedule by remember { mutableStateOf(readSchedule(expression)) }
    var last by remember { mutableStateOf(expression) }
    if (expression != last) {
        SideEffect {
            last = expression
            schedule = readSchedule(expression)
        }
    }
    fun change(next: Schedule) {
        schedule = next
        last = next.expression()
        update(last)
    }
    Choice("Repeat", schedule.frequency.name, Frequency.values().map { it.name to it.label }) {
        val frequency = Frequency.valueOf(it)
        change(schedule.copy(frequency = frequency, raw = if (frequency == Frequency.CUSTOM) expression else schedule.raw))
    }
    when (schedule.frequency) {
        Frequency.QUARTER -> Hint("Runs at minutes 00, 15, 30 and 45.")
        Frequency.CUSTOM -> {
            Field("Schedule expression", schedule.raw, { change(schedule.copy(raw = it)) }, tag = "jobs.schedule")
            Hint("Use a gateway schedule, such as 0 9 * * 1-5 for weekdays at 9 AM.")
        }
        Frequency.HOURLY -> {
            Choice("Minute of each hour", schedule.time.minute.toString(),
                (0..59).map { it.toString() to it.toString().padStart(2, '0') }) {
                change(schedule.copy(time = schedule.time.withMinute(it.toInt())))
            }
        }
        else -> {
            if (schedule.frequency == Frequency.WEEKLY) {
                Hint("Days of the week")
                Actions {
                    for (day in listOf(1, 2, 3, 4, 5, 6, 0)) {
                        val selected = day in schedule.weekdays
                        FilterChip(selected = selected, enabled = !selected || schedule.weekdays.size > 1,
                            onClick = { change(schedule.copy(weekdays = if (selected) schedule.weekdays - day else schedule.weekdays + day)) },
                            label = { Text(cronDayName(day)) })
                    }
                }
            } else if (schedule.frequency == Frequency.MONTHLY) {
                Choice("Day of month", schedule.day.toString(), (1..31).map { it.toString() to it.toString() }) {
                    change(schedule.copy(day = it.toInt()))
                }
                if (schedule.day > 28) Hint("Months without this day will be skipped.")
            }
            ClockField("Run at", schedule.time) { if (it != null) change(schedule.copy(time = it)) }
        }
    }
    Hint(masked(parts(zone, schedule.label())))
}

@Composable
private fun DeliveryControl(value: String, targets: List<JSONObject>, inbox: Boolean, change: (String) -> Unit) {
    val selected = value.commaList()
    val routes = targets.associateBy { it.id }
    val names = (listOf("local") + (if (inbox) listOf("inbox") else emptyList()) +
        routes.keys.filterNot { it == "origin" } + selected).distinct()
    Text("Deliver to", style = MaterialTheme.typography.titleSmall)
    names.forEach { id ->
        val target = routes[id]
        val label = when (id) {
            "local", "inbox" -> deliveryName(id)
            else -> target?.str("name")?.orNull() ?: deliveryName(id)
        }
        val ready = target?.opt("home_target_set")?.toString()?.lowercase() !in setOf("false", "0", "no", "")
        ToggleRow(masked(label), id in selected, ready || id in selected) { change(pickDelivery(value, id)) }
        if (!ready) Hint("Set a home channel first.")
    }
    Hint("Every run is kept in Run history. Choosing Run history only clears other destinations.")
}

@Composable
private fun TemplateEditor(state: Schedules, profile: String, template: JSONObject, targets: List<JSONObject>) {
    val host = state.host
    val fields = template.rows("fields")
    val title = masked(template.title.ifBlank { template.str("key").human() })
    val initial = remember { templateDefaults(template) }
    var values by remember { mutableStateOf(initial) }
    var uncertain by remember { mutableStateOf(false) }
    var changed by remember { mutableStateOf(false) }
    val error = runCatching { templateFields(template, values) }.exceptionOrNull()?.workReason()
    val enabled = !uncertain && !changed && error == null
    fun schedule() {
        if (!enabled) return
        val reviewed = values.toMap()
        val choices = fields.mapNotNull { f ->
            val v = reviewed[f.str("name")]?.trim()?.orNull() ?: return@mapNotNull null
            "${f.slotTitle} · $v"
        }.joinToString("\n")
        host.ask("Schedule “$title”?", masked("Bot · $profile\n$choices\n\nThe template sets the schedule. Model and tool charges may apply."),
            "Schedule") {
            host.submit({ state.repo.instantiate(profile, template, reviewed) }, { e ->
                if (e is WorkUnconfirmed) uncertain = true
                if (e is WorkConflict) changed = true
                state.failed(e)
            }) { job -> state.saved(job, true, null, close = 2) }
        }
    }
    WorkEditor("Job template", "Schedule", values != initial, enabled, ::schedule) {
        if (uncertain) CheckSchedule(state, profile) { uncertain = false }
        if (changed) Hint("This template changed. Reopen the template and review the new choices.")
        Text(title, style = MaterialTheme.typography.titleLarge)
        Hint(masked(parts(profile, template.str("description"))))
        fields.forEach { f ->
            val name = f.str("name")
            val optional = f.optBoolean("optional")
            val options = f.strings("options")
            val value = values[name].orEmpty()
            val label = masked(f.slotTitle) + if (optional) " (optional)" else ""
            fun change(v: String) { values = values + (name to v) }
            WorkGroup {
                when {
                    f.str("type") == "time" -> ClockField(label, templateTime(value), optional) {
                        change(if (it == null) "" else String.format(Locale.ROOT, "%02d:%02d", it.hour, it.minute))
                    }
                    options.isNotEmpty() && f.optBoolean("strict", true) -> {
                        val choices = (if (optional || value.isEmpty()) listOf("" to if (optional) "None" else "Choose…") else emptyList()) +
                            options.map { it to masked(if (name == "deliver") deliveryName(it) else it.human()) }
                        Choice(label, value, choices) { change(it) }
                    }
                    name == "deliver" -> DeliveryControl(value, targets, state.inboxOwner == profile && state.inbox.data != null) {
                        change(it)
                    }
                    else -> {
                        Field(label, value, { change(it) }, lines = if (f.str("type") == "textarea") 3 else 1,
                            keyboard = if (f.str("type") == "number") KeyboardType.Decimal else KeyboardType.Text)
                        if (options.isNotEmpty()) MenuButton("Suggestions") { close ->
                            options.forEach { option -> MenuChoice(masked(option), option == value) { close(); change(option) } }
                        }
                    }
                }
                if (f.str("help").isNotBlank()) Hint(masked(f.str("help")))
            }
        }
        if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
    }
}
