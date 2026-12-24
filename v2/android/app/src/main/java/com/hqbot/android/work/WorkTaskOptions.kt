package com.hqbot.android.work

import androidx.compose.material3.*
import androidx.compose.runtime.*
import java.time.LocalTime
import org.json.JSONObject

@Composable
internal fun ListEditor(state: Planner, original: JSONObject?) {
    val host = state.host
    val initial = state.load.data ?: return
    var plan by remember { mutableStateOf(initial) }
    var conflict by remember { mutableStateOf<PlanSnapshot?>(null) }
    val base = original?.let { plan.section(it.id) }
    val index = plan.sections.indexOfFirst { it.id == base?.id }.takeIf { it >= 0 } ?: plan.sections.size
    var position by remember { mutableIntStateOf(index) }
    var name by remember { mutableStateOf(base?.str("name").orEmpty()) }
    var color by remember { mutableStateOf(base?.str("color").orEmpty()) }
    var today by remember { mutableStateOf(base?.optBoolean("today", true) ?: true) }
    fun row(item: JSONObject?, at: Int) = obj("name" to item?.str("name").orEmpty(),
        "color" to item?.str("color").orEmpty(), "today" to (item?.optBoolean("today", true) ?: true), "position" to at + 1)
    val before = row(base, index)
    val fields = obj("name" to name, "color" to color, "today" to today, "position" to position + 1).delta(before)
    val changed = fields.length() > 0
    fun save(delete: Boolean) {
        val result = plan.sections.filterNot { it.id == base?.id }.toMutableList()
        if (!delete) {
            val item = base?.copyJson() ?: obj("id" to "")
            item.put("name", name.trim())
            if (plan.extendedLists) item.put("today", today).put("color", color)
            result.add(position.coerceAtMost(result.size), item)
        }
        val reviewed = plan
        host.submit({ state.repository.saveSections(reviewed, result) }, { error ->
            if (error is WorkConflict) conflict = error.latest?.let { PlanSnapshot(it) }
            state.failed(error)
        }) {
            host.pop()
            if (delete && state.view == "list:${base?.id}") state.show("lists")
            state.refresh()
            host.info(if (delete) "List removed. Its tasks are still available." else "List saved.")
        }
    }
    WorkEditor(if (base == null) "New list" else "Edit list", "Save", changed,
        changed && name.trim().length in 1..60 && plan.supportsListsEdit() && conflict == null, { save(false) }) {
        conflict?.let { latest ->
            val fresh = base?.let { latest.section(it.id) }
            val at = latest.sections.indexOfFirst { it.id == fresh?.id }.takeIf { it >= 0 } ?: latest.sections.size
            val current = row(fresh, at)
            fun review(next: JSONObject) {
                plan = latest
                conflict = null
                host.notice = null
                position = (next.optInt("position") - 1).coerceIn(0, latest.sections.size - if (fresh == null) 0 else 1)
                name = next.str("name")
                color = next.str("color")
                today = next.optBoolean("today", true)
            }
            when {
                !latest.supportsListsEdit() -> Hint("These lists are no longer editable. Your draft is still here.")
                base != null && fresh == null -> WorkGroup {
                    Hint("The original list was removed. You can keep your edits as a new list.")
                    Action("Review as new list") { review(before.withChanges(fields)) }
                }
                else -> ConflictBox(before, current, fields, useLatest = { review(current) },
                    combine = { review(current.withChanges(fields)) })
            }
        }
        Field("List name", name, { name = it }, error = if (name.length > 60) "Use up to 60 characters." else null)
        if (plan.extendedLists) WorkGroup {
            Choice("Color", color, listOf("" to "Automatic") + taskColors.map { it to it.human() }) { color = it }
            ToggleRow("Show next tasks in Today", today) { today = it }
            Hint("Dated tasks still appear on their due day.")
        }
        val places = plan.sections.size + if (base == null) 1 else 0
        if (places > 1) Choice("Position", position.toString(), (0 until places).map { it.toString() to (it + 1).toString() }) {
            position = it.toInt()
        }
        if (base != null && conflict == null) Action("Delete list", danger = true) {
            host.ask("Delete “${base.str("name")}”?", "This removes the shared list. Its tasks will be unfiled.",
                "Delete list", true) { save(true) }
        }
    }
}

@Composable
internal fun TaskSettings(state: Planner, plan: PlanSnapshot) {
    val host = state.host
    var before by remember { mutableStateOf(plan.settings) }
    var conflict by remember { mutableStateOf<JSONObject?>(null) }
    var draft by remember { mutableStateOf(before.copyJson()) }
    fun update(key: String, value: Any) { draft = draft.copyJson().put(key, value) }
    val fields = draft.delta(before)
    val changed = fields.length() > 0
    fun save() {
        val names = fields.namesList().joinToString(", ") { it.human() }
        host.ask("Save shared task settings?", "This updates $names for every Bot on this gateway. Scheduled suggestions and preparation may use model credits.",
            "Save to HQ") {
            val reviewed = before
            host.submit({ state.repository.settings(reviewed, fields) }, { error ->
                if (error is WorkConflict) conflict = error.latest
                state.failed(error)
            }) {
                host.pop()
                state.refresh()
                host.info("Shared settings saved.")
            }
        }
    }
    WorkEditor("Task settings", "Save", changed, changed && !plan.raw.readOnly() && conflict == null, ::save) {
        conflict?.let { latest ->
            fun review(values: JSONObject) {
                before = latest
                draft = values
                conflict = null
                host.notice = null
            }
            ConflictBox(before, latest, fields, useLatest = { review(latest.copyJson()) },
                combine = { review(latest.withChanges(fields)) })
        }
        Hint("These preferences are shared by all Bots. List filters and unsent drafts stay on this device.")
        WorkGroup {
            if (before.has("enabled")) ToggleRow("Tasks", draft.optBoolean("enabled", true)) { update("enabled", it) }
            if (before.has("goals")) ToggleRow("Goals", draft.optBoolean("goals", true)) { update("goals", it) }
            if (before.has("capture")) Choice("Tasks from chat", draft.str("capture"),
                listOf("ask" to "Ask first", "auto" to "Add automatically", "off" to "Off")) { update("capture", it) }
        }
        if (before.has("ideas")) WorkGroup {
            ToggleRow("Task suggestions", draft.optBoolean("ideas")) { update("ideas", it) }
            if (draft.optBoolean("ideas")) {
                if (before.has("ideas_bot")) Choice("Bot", draft.str("ideas_bot"), host.client.profiles.map { it to it }) { update("ideas_bot", it) }
                if (before.has("ideas_at")) SettingTime("Look for suggestions", draft, "ideas_at", ::update)
                if (before.has("ideas_max")) SettingNumber("Suggestions per day", draft, "ideas_max", 1..5, ::update)
            }
        }
        if (before.has("prep_per_day") || before.has("quiet_start")) WorkGroup {
            Text("Bot preparation", style = MaterialTheme.typography.titleSmall)
            if (before.has("prep_per_day")) SettingNumber("Daily limit", draft, "prep_per_day", 0..100, ::update)
            if (before.has("prep_every_hours")) SettingNumber("Hours between checks", draft, "prep_every_hours", 1..24, ::update)
            if (before.has("quiet_start")) SettingTime("Quiet hours start", draft, "quiet_start", ::update)
            if (before.has("quiet_end")) SettingTime("Quiet hours end", draft, "quiet_end", ::update)
        }
        Hint("Times follow the gateway’s clock.")
        if (before.length() == 0) Hint("This HQ add-on didn’t provide editable settings.")
    }
}

@Composable
private fun SettingTime(label: String, values: JSONObject, key: String, change: (String, Any) -> Unit) {
    val time = runCatching { LocalTime.parse(values.str(key)) }.getOrNull()
    ClockField(label, time) { if (it != null) change(key, it.toString()) }
}

@Composable
private fun SettingNumber(label: String, values: JSONObject, key: String, range: IntRange, change: (String, Any) -> Unit) {
    Choice(label, values.str(key), range.map { it.toString() to it.toString() }) { change(key, it.toInt()) }
}

@Composable
internal fun OfferCard(state: Planner, plan: PlanSnapshot, offer: JSONObject) {
    val host = state.host
    val title = offer.title.orNull() ?: offer.str("list").orNull() ?: plan.goal(offer.str("goal"))?.title ?: "Proposed tasks"
    val kind = offer.str("kind", "list")
    val isNew = offer.str("state") == "new"
    if (!isNew && offer.str("state") != "accepted") return
    val tasks = offer.rows("tasks")
    val milestones = offer.rows("milestones")
    fun resolve(action: String, label: String, addList: Boolean = true, usePlan: Boolean = true, inGoal: Boolean = true) {
        val detail = when (action) {
            "accept" -> "Add this proposal to the shared planner? Check the tasks and Bot assignments first."
            "move" -> "Move the proposed existing tasks into this list?"
            "undo" -> "HQ will try to remove the items added by this proposal. Newer edits may prevent undo."
            "leave" -> "Keep the existing tasks where they are?"
            else -> "This dismisses the proposal for all Bots."
        }
        host.ask("$label · $title", detail, label, action == "undo" || action == "decline") {
            host.submit({ state.repository.offer(offer, action, addList, usePlan, inGoal) }, state::failed) {
                state.refresh()
                host.info("Proposal updated.")
            }
        }
    }
    WorkGroup {
        Hint(parts(offer.str("bot"), if (isNew) "Proposal" else "Accepted"))
        Text(title, style = MaterialTheme.typography.titleMedium)
        if (offer.str("summary").isNotBlank()) Text(offer.str("summary"))
        Hint(offer.str("why"))
        milestones.forEach { Hint("Milestone · ${it.title}") }
        tasks.forEach { Hint(parts(it.title, it.str("bot"), dateLabel(it.str("due")))) }
        if (plan.canWrite && !offer.optBoolean("held")) Actions {
            if (isNew) {
                Action("Accept") { resolve("accept", "Accept") }
                if (kind == "list") Action("Add without list") { resolve("accept", "Add without list", addList = false) }
                if (kind == "goal") Action("Keep goal only") { resolve("accept", "Keep goal only", usePlan = false) }
                if (kind in setOf("goal", "plan", "tasks") && tasks.isNotEmpty()) {
                    Action("Just tasks") { resolve("accept", "Just tasks", inGoal = false) }
                }
                Action("Decline", danger = true) { resolve("decline", "Decline") }
            } else {
                if (offer.str("move_state") == "new") {
                    Action("Move tasks") { resolve("move", "Move tasks") }
                    Action("Leave in place") { resolve("leave", "Leave in place") }
                }
                Action("Undo proposal") { resolve("undo", "Undo proposal") }
            }
        } else if (offer.optBoolean("held")) Hint("This proposal is on hold.")
    }
}

@Composable
internal fun Suggestions(state: Planner, plan: PlanSnapshot) {
    val host = state.host
    val offers = plan.offers.filter { it.str("state") in setOf("new", "accepted") }
    offers.forEach { OfferCard(state, plan, it) }
    if (plan.hasIdeas) LoadStatus(state.ideas, "suggestions")
    val page = state.ideas.data
    val ideas = page?.rows("ideas") ?: plan.raw.rows("suggestions")
    if (page != null && !page.optBoolean("on", true)) Hint("Scheduled suggestions are off in Task settings.")
    if (offers.isEmpty() && ideas.isEmpty() && !state.ideas.loading) {
        EmptyGroup("No suggestions", "New task and goal proposals will appear here.")
    }
    ideas.forEach { idea ->
        WorkGroup {
            Text(idea.title, style = MaterialTheme.typography.titleMedium)
            Hint(parts(idea.str("bot"), idea.str("source")))
            if (idea.str("why").isNotBlank()) Text(idea.str("why"))
            Hint(idea.str("help"))
            if (plan.canWrite) Actions {
                Action("Add task") {
                    host.submit({ state.repository.idea(idea.id, "add") }, state::failed) {
                        state.refresh()
                        host.info("Task added.")
                    }
                }
                val helper = idea.taskHelper(host.client.profiles)
                if (helper != null && page != null && !page.readOnly() && idea.str("state", "new") == "new") {
                    Action("Add and let @" + helper + " start", !state.ideas.loading) {
                        host.ask("Start this task with @" + helper + "?", "Add “" + idea.title +
                            "” and ask @" + helper + " to begin now, even during quiet hours. Model and tool charges may apply. " +
                            "The gateway still applies its daily limit.", "Add and start") {
                            host.submit({ state.repository.startIdea(idea) }, state::failed) { outcome ->
                                state.refresh()
                                host.info(outcome.label)
                            }
                        }
                    }
                }
                Action("Dismiss") {
                    host.submit({ state.repository.idea(idea.id, "dismiss") }, state::failed) {
                        state.refresh()
                        host.info("Suggestion dismissed.", "Undo") {
                            host.submit({ state.repository.idea(idea.id, "restore") }, state::failed) {
                                state.refresh()
                                host.info("Suggestion restored.")
                            }
                        }
                    }
                }
            }
        }
    }
}
