package com.hqbot.android.work

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import org.json.JSONObject

@Composable
internal fun ConflictBox(
    base: JSONObject, current: JSONObject, mine: JSONObject, canCombine: Boolean = true,
    useLatest: () -> Unit, combine: () -> Unit
) {
    val host = LocalWork.current
    val fields = mine.namesList()
    val overlaps = fields.filter { !sameValue(base.opt(it), current.opt(it)) }
    WorkGroup {
        Text("A newer version is available", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.titleMedium)
        Hint("Your draft stays here until you choose how to continue. Review it again before saving.")
        (current.title.orNull() ?: current.jobName.orNull())?.let { Text(masked(it)) }
        if (overlaps.isEmpty()) Hint("Someone changed other fields.") else {
            overlaps.forEach { key ->
                Text(key.human(), style = MaterialTheme.typography.labelLarge)
                val value = if (key == "schedule") current.jobSchedule else current.opt(key)?.toString() ?: ""
                SelectionContainer { Text("Saved · ${masked(value).take(500)}", style = MaterialTheme.typography.bodyMedium) }
                SelectionContainer { Text("Yours · ${masked(mine.opt(key)?.toString().orEmpty()).take(500)}",
                    style = MaterialTheme.typography.bodyMedium) }
            }
        }
        Actions {
            Action("Use latest") {
                host.ask("Replace your draft?", "This loads the latest saved version and discards your edits.", "Use latest", true,
                    "Keep editing", useLatest)
            }
            Action("Keep my edits", canCombine) {
                if (overlaps.isEmpty()) combine() else host.ask("Keep your edits to these fields?",
                    "Your changes to ${overlaps.joinToString { it.human() }} will replace the newer values if you save.",
                    "Review draft", proceed = combine)
            }
        }
    }
}

@Composable
internal fun PriorityChoice(priority: Int, update: (Int) -> Unit) {
    Choice("Priority", priority.toString(), priorities.mapIndexed { index, title -> index.toString() to title }) { update(it.toInt()) }
}

@Composable
internal fun GoalChoice(
    plan: PlanSnapshot, goal: String, milestone: String, update: (String, String) -> Unit
) {
    Choice("Goal", goal, listOf("" to "No goal") + plan.goals.map { it.id to it.title }) {
        if (goal != it) update(it, "")
    }
    val items = plan.goal(goal)?.rows("milestones").orEmpty()
    if (items.isNotEmpty()) Choice("Milestone", milestone, listOf("" to "No milestone") + items.map { it.id to it.title }) {
        update(goal, it)
    }
}

@Composable
internal fun TaskEditor(state: Planner, place: PlanPlace.EditTask) {
    val original = place.base
    val initial = place.initial
    val capture = place.capture
    val host = state.host
    val plan = state.load.data ?: return
    var base by place::base
    var draft by place::draft
    var conflict by place::conflict
    val before = base?.let { TaskForm.read(it) } ?: initial
    val dirty = draft != before
    val error = draft.validate(before.takeIf { base != null })
    val changes = if (base == null) draft.wire(plan) else draft.wire(plan).delta(before.wire(plan))
    val enabled = plan.canWrite && error == null && changes.length() > 0 && conflict == null
    fun save() {
        val editing = base
        val fields = changes.copyJson()
        fun perform() {
            host.submit({ state.repository.save(PlanKind.TASK, editing, fields) }, { e ->
                if (e is WorkConflict) conflict = e.latest
                if (editing == null) host.problem("Your draft is still here. Check Tasks before retrying. ${e.workReason()}")
                else state.failed(e)
            }) { reply ->
                host.pop()
                if (editing == null) state.created(reply.item, capture) else {
                    state.refresh()
                    if (draft.who != "me" && (draft.bot != before.bot || draft.who != before.who)) {
                        host.info("Task saved with ${draft.bot}.", "Draft request") { state.draftTask(reply.item) }
                    } else host.info("Task saved.")
                }
            }
        }
        val removed = before.steps.any { old -> draft.steps.none { it.id == old.id } }
        val reassign = editing?.hasPrep == true && (fields.has("who") || fields.has("bot"))
        if (removed || reassign) {
            val warnings = buildList {
                if (removed) add("Saving removes the deleted steps from this shared task.")
                if (reassign) add("Bot preparation is on. A new Bot may prepare this task and use model credits. Work underway may continue.")
            }
            host.ask("Save these task changes?", warnings.joinToString("\n\n"), "Save changes", removed, proceed = ::perform)
        } else perform()
    }
    WorkEditor(if (original == null) "New task" else "Edit task", "Save task", dirty, enabled, ::save) {
        conflict?.let { latest ->
            val current = TaskForm.read(latest)
            val merging = changes.has("steps")
            val clean = if (merging) mergeSteps(before.steps, current.steps, draft.steps) else null
            val reviewed = if (clean == null) changes else changes.copyJson().apply { remove("steps") }
            val combined = clean ?: if (merging) mergeSteps(before.steps, current.steps, draft.steps, preferMine = true) else current.steps
            ConflictBox(base ?: latest, latest, reviewed, canCombine = error == null && combined != null, useLatest = {
                base = latest
                draft = current
                conflict = null
            }, combine = {
                val next = TaskForm.read(latest.withChanges(changes)).copy(steps = combined ?: current.steps)
                draft = if (next.who == "me") next.withOwner("me", host.client.primary) else next
                base = latest
                conflict = null
            })
        }
        Field("Task title", draft.title, { draft = draft.copy(title = it) }, tag = "tasks.new.title")
        if (original == null && draft.title.isNotBlank()) {
            val parsed = remember(draft.title) { parseTaskInput(draft.title) }
            if (parsed.day != null && (parsed.repeatRule.isEmpty() || parsed.repeatRule in plan.repeats)) {
                Action(parts("Use ${localDay(parsed.day)}", parsed.time?.let(::clockLabel), parsed.repeatRule.human())) {
                    draft = draft.copy(title = parsed.title, day = parsed.day, time = parsed.time,
                        repeatRule = if (draft.who == "bot") "" else parsed.repeatRule)
                }
            }
        }
        Field("Notes", draft.notes, { draft = draft.copy(notes = it) }, lines = 3)
        WorkGroup {
            Choice("Owner", draft.who, listOf("me" to "Me", "together" to "Me and a Bot", "bot" to "Bot")) { who ->
                draft = draft.withOwner(who, host.client.primary)
            }
            if (draft.who != "me") {
                Choice("Bot", draft.bot, host.client.profiles.map { it to it }) { draft = draft.copy(bot = it) }
                Hint("Saving assigns the task. You can prepare a separate chat request after saving.")
            }
            if (plan.hasLists) Choice("List", draft.section, listOf("" to "Inbox") + plan.sections.map { it.id to it.str("name") }) {
                draft = draft.copy(section = it)
            }
            if (plan.hasGoals) GoalChoice(plan, draft.goal, draft.milestone) { goal, milestone ->
                draft = draft.copy(goal = goal, milestone = milestone)
            }
        }
        WorkGroup {
            if (plan.hasFields) DayField("Starts", draft.starts) { draft = draft.copy(starts = it) }
            DayField("Due", draft.day) {
                draft = if (it == null) draft.copy(day = null, time = null, repeatRule = "", alert = null) else draft.copy(day = it)
            }
            Actions {
                Action("Today") { draft = draft.copy(day = LocalDate.now()) }
                Action("Tomorrow") { draft = draft.copy(day = LocalDate.now().plusDays(1)) }
                Action("Next week") { draft = draft.copy(day = LocalDate.now().plusDays(7)) }
            }
            if (draft.day != null) {
                ClockField("Time", draft.time, true) { draft = draft.copy(time = it) }
                if (draft.who != "bot" && plan.repeats.isNotEmpty()) {
                    Choice("Repeat", draft.repeatRule, listOf("" to "Never") + plan.repeats.map { it to it.human() }) {
                        draft = draft.copy(repeatRule = it)
                    }
                }
                if (plan.hasFields) {
                    val alerts = listOf("" to "None", "0" to "When due", "10" to "10 minutes before", "30" to "30 minutes before",
                        "60" to "1 hour before", "1440" to "1 day before", "10080" to "1 week before")
                    Choice("Reminder", draft.alert?.toString().orEmpty(), alerts) { draft = draft.copy(alert = it.toIntOrNull()) }
                    if (draft.alert != null) Hint("This saves the reminder in HQ. Device notifications depend on the connected app.")
                }
            }
        }
        if (plan.hasFields) WorkGroup {
            PriorityChoice(draft.priority) { draft = draft.copy(priority = it) }
            Field("Tags, separated by commas", draft.tags, { draft = draft.copy(tags = it) })
        }
        WorkGroup {
            Text("Steps", style = MaterialTheme.typography.titleSmall)
            draft.steps.forEachIndexed { index, step ->
                fun replace(next: PlanStep) {
                    draft = draft.copy(steps = draft.steps.toMutableList().apply { this[index] = next })
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(step.done, { replace(step.copy(done = it)) }, Modifier.semantics { contentDescription = "Step ${index + 1} complete" })
                    Field("Step ${index + 1}", step.title, { replace(step.copy(title = it)) }, Modifier.weight(1f))
                    WorkIcon(Icons.Outlined.Close, "Remove step ${index + 1}") {
                        draft = draft.copy(steps = draft.steps.filterIndexed { i, _ -> i != index })
                    }
                }
                if (draft.who != "me") Choice("Who", step.who, listOf("me" to "Me", "bot" to draft.bot)) {
                    replace(step.copy(who = it))
                }
            }
            Action("Add step", draft.steps.size < 50) { draft = draft.copy(steps = draft.steps + PlanStep()) }
        }
        if (error != null && dirty) Text(error, color = MaterialTheme.colorScheme.error)
    }
}

@Composable
internal fun TaskDetails(state: Planner, id: String) {
    val host = state.host
    val plan = state.load.data ?: return
    val t = plan.task(id)
    val editable = plan.canWrite && t != null && t.rev >= 0
    Column {
        DetailTop("Task") {
            if (t != null) com.hqbot.android.PinWorkItem("tasks", t.id)
            WorkIcon(Icons.Outlined.Refresh, "Refresh task", !state.load.loading) { state.refresh() }
            if (editable) WorkIcon(Icons.Outlined.Edit, "Edit task") {
                state.visit(PlanPlace.EditTask(t, TaskForm.read(t), null))
            }
        }
        LoadStatus(state.load, "task")
        if (t == null) {
            EmptyGroup("Task unavailable", "This task may have been removed on another device.", "Back") { host.pop() }
            return@Column
        }
        RefreshRunning(t.status == "working" && state.load.error == null && !state.load.loading) { state.refresh() }
        FormContent {
            Text(t.title, style = MaterialTheme.typography.titleLarge)
            val due = dateLabel(t.str("due"))
            Hint(parts(t.status.human(), when (t.str("who")) {
                "bot" -> t.str("bot")
                "together" -> "With ${t.str("bot")}"
                else -> "Me"
            }, plan.section(t.str("section"))?.str("name"), if (t.hasPrep) "Bot prep on" else null))
            if (!t.done && (t.waiting() || t.str("status_note").isNotBlank())) WorkGroup {
                Text(t.str("status_note").ifBlank { "Ready for your review" }, style = MaterialTheme.typography.titleMedium)
                Actions {
                    if (t.waiting()) t.strings("choices").forEach { answer -> Action(answer) { state.draftTask(t, answer) } }
                    Action("Draft reply") { state.draftTask(t) }
                }
            }
            if ((t.optJSONObject("chat")?.length() ?: 0) > 0 || (!t.has("chat") && !t.optBoolean("chat_known") &&
                            host.planChats?.local?.has("task." + t.id) == true))
                Action("Open task chat") { state.conversation(PlanKind.TASK, t) }
            val offer = t.optJSONObject("offer")
            if (offer != null && offer.str("kind") == "done" && !offer.optBoolean("kept") && !t.done) WorkGroup {
                Text(offer.str("text").ifBlank { "This task looks done. Close it?" })
                if (editable) Actions {
                    Action("Mark done") { state.toggle(t) }
                    Action("Keep open") { state.patch(t, obj("keep_open" to true), "Task kept open.") }
                }
            }
            if (editable) Actions {
                FilledTonalButton(onClick = { state.toggle(t) }) { Text(if (t.done) "Reopen" else "Mark done") }
                if (!t.done && !t.waiting()) Action("Ask for help") { state.draftTask(t) }
                Action("Duplicate") {
                    val copy = TaskForm.read(t).copy(steps = TaskForm.read(t).steps.map { PlanStep(title = it.title, who = it.who) })
                    state.newTask(copy)
                }
            }
            if (t.str("notes").isNotBlank()) WorkGroup {
                Hint("Notes")
                SelectionContainer { Text(t.str("notes")) }
            }
            WorkGroup {
                Text(if (due.isBlank()) "No due date" else "Due $due", style = MaterialTheme.typography.titleSmall)
                Hint(parts(t.str("starts").orNull()?.let { "Starts ${dateLabel(it)}" }, t.str("repeat").human(),
                    if (t.isNull("alert")) null else if (t.optInt("alert") == 0) "Reminder when due" else "Reminder ${t.optInt("alert")} min before"))
                Hint(parts(t.optInt("priority").takeIf { it in 1..3 }?.let { "${priorities[it]} priority" },
                    t.strings("tags").joinToString(" ") { "#$it" }))
                if (!t.done && editable) Actions {
                    listOf(0L, 1L, 7L).forEach { days ->
                        val day = LocalDate.now().plusDays(days)
                        Action(if (days == 7L) "Next week" else localDay(day), day != dayOf(t.str("due"))) {
                            state.patch(t, obj("due" to dueWire(day, timeOf(t.str("due")))), "Rescheduled for ${localDay(day)}.")
                        }
                    }
                }
            }
            plan.goal(t.str("goal"))?.let { goal ->
                WorkRow(goal.title, parts("Goal", goal.rows("milestones").find { it.id == t.str("milestone") }?.title),
                    onClick = { state.openGoal(goal.id) })
            }
            if (t.rows("steps").isNotEmpty()) WorkGroup {
                Text("Steps", style = MaterialTheme.typography.titleSmall)
                t.rows("steps").forEach { step ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(step.optBoolean("done"), { value ->
                            val steps = TaskForm.read(t).steps.map { if (it.id == step.id) it.copy(done = value) else it }
                            state.patch(t, obj("steps" to array(steps.map { it.wire() })), "Step updated.")
                        }, Modifier.semantics { contentDescription = step.title }, enabled = editable)
                        Text(step.title, Modifier.weight(1f))
                        if (step.str("who") == "bot") Hint(t.str("bot", "Bot"))
                        if (editable) StepMenu(state, t, step)
                    }
                }
            }
            TaskPreparation(state, plan, t, editable)
            t.optJSONObject("page")?.let { page ->
                if (page.str("summary").isNotBlank() || page.str("next").isNotBlank()) WorkGroup {
                    Text("Task update", style = MaterialTheme.typography.titleSmall)
                    if (page.str("summary").isNotBlank()) Text(masked(page.str("summary")))
                    if (page.str("next").isNotBlank()) Hint("Next · ${masked(page.str("next"))}")
                }
            }
            TaskAttachments(state, t, editable && plan.hasFiles)
            HistoryRows(t.rows("log"))
            if (editable) Action("Delete task", danger = true) { state.delete(t, PlanKind.TASK) }
        }
    }
}

@Composable
internal fun HistoryRows(history: List<JSONObject>) {
    if (history.isNotEmpty()) WorkGroup {
        Text("Activity", style = MaterialTheme.typography.titleSmall)
        history.asReversed().forEach { item ->
            if (item.str("text").isNotEmpty()) {
                Text(masked(item.str("text")), style = MaterialTheme.typography.bodyMedium)
                Hint(parts(item.str("by"), dateLabel(item.str("at"))))
            }
        }
    }
}
