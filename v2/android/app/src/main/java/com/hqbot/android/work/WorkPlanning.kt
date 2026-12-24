package com.hqbot.android.work

import java.net.URI
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import java.util.Base64
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal val taskColors = listOf("blue", "green", "orange", "red", "purple", "pink", "teal", "yellow", "gray")
internal val priorities = listOf("None", "High", "Medium", "Low")
internal val goalStatuses = listOf("active", "paused", "achieved", "let_go")
internal val taskSorts = listOf("Default", "Due date", "Priority", "Date added", "Manual")

internal class PlanSnapshot(val raw: JSONObject) {
    init {
        require(raw.optJSONArray("tasks") != null) { "HQ didn’t return the shared task list. Check the HQ add-on." }
    }
    val settings = raw.optJSONObject("settings") ?: obj()
    val enabled = raw.optBoolean("enabled", true) && settings.optBoolean("enabled", true)
    val canWrite = enabled && !raw.readOnly()
    val hasLists = raw.optJSONArray("sections") != null
    val extendedLists = raw.optBoolean("lists")
    val hasFields = raw.optBoolean("fields")
    val hasFiles = raw.optBoolean("files")
    val hasIdeas = raw.has("ideas") || raw.has("suggestions")
    val hasGoals = raw.optJSONArray("goals") != null && settings.optBoolean("goals", true)
    val teams = raw.optBoolean("goal_bots") && hasGoals
    val tasks = raw.rows("tasks").filter { it.id.isNotBlank() }
    val sections = raw.rows("sections")
    val goals = if (hasGoals) raw.rows("goals").filter { it.id.isNotBlank() }.sortedBy { it.position } else emptyList()
    val offers = raw.rows("offers").filter { it.id.isNotBlank() && (hasGoals || it.str("kind", "list") == "list") }
    val repeats = if (raw.has("repeats")) raw.strings("repeats").filter { it in repeatOptions } else repeatOptions
    fun task(id: String) = tasks.singleOrNull { it.id == id }
    /** Publish the gateway's acknowledged change while loading the rest of the list.
     * A delayed receipt must never replace a later revision. */
    fun withSavedTask(saved: JSONObject): PlanSnapshot {
        val current = task(saved.id) ?: return this
        if (saved.rev <= current.rev) return this
        val rows = raw.getJSONArray("tasks")
        val index = (0 until rows.length()).firstOrNull { rows.optJSONObject(it)?.id == saved.id } ?: return this
        val next = JSONObject()
        raw.namesList().forEach { name -> next.put(name, raw.opt(name)) }
        next.put("tasks", array((0 until rows.length()).map { if (it == index) saved else rows.opt(it) }))
        return PlanSnapshot(next)
    }
    fun goal(id: String) = goals.singleOrNull { it.id == id }
    fun section(id: String) = sections.singleOrNull { it.id == id }
    fun linked(goalId: String) = tasks.filter { it.str("goal") == goalId }.sortedBy { it.position }
    fun supportsListsEdit() = canWrite && hasLists && raw.rev >= 0 &&
        sections.size == raw.optJSONArray("sections")?.length() &&
        sections.all { it.id.isNotBlank() && it.str("name").isNotBlank() } &&
        sections.distinctBy { it.id }.size == sections.size
}

internal val JSONObject.done get() = status == "done"
internal val JSONObject.botOwned get() = str("who") == "bot"
internal val JSONObject.hasPrep get() = optBoolean("prep") || optInt("prep") == 1
internal val JSONObject.position: Double get() = optDouble("position", 0.0).takeUnless { it == 0.0 }
    ?: parseMoment(str("created_at"))?.epochSecond?.toDouble() ?: 0.0

internal fun JSONObject.waiting(today: LocalDate = LocalDate.now(), now: Instant = Instant.now()): Boolean {
    if (status == "needs_you") return true
    if (status != "ready" || dayOf(str("starts"))?.isAfter(today) == true) return false
    if (!botOwned || strings("choices").isNotEmpty()) return true
    return dayOf(str("due"))?.isAfter(today) != true &&
        parseMoment(str("next_check"))?.isAfter(now) != true && dayOf(str("next_check"))?.isAfter(today) != true
}

internal fun JSONObject.planDay(today: LocalDate): LocalDate? {
    if (done || botOwned && !waiting(today)) return null
    val start = dayOf(str("starts"))
    val due = dayOf(str("due"))
    return when {
        start != null && start > today -> start
        due != null && due < today -> null
        start != null -> today
        else -> due
    }
}

internal data class TaskFilter(
    val owner: String = "", val tag: String = "", val priority: Int = -1, val sort: String = "Default"
) {
    val active get() = owner.isNotBlank() || tag.isNotBlank() || priority >= 0 || sort != "Default"
    fun matches(task: JSONObject) = (when (owner) {
        "" -> true
        "@me" -> !task.botOwned
        else -> task.str("bot") == owner
    }) && (tag.isBlank() || tag in task.strings("tags")) && (priority < 0 || task.optInt("priority") == priority)
}

internal data class TaskGroup(val name: String, val tasks: List<JSONObject>, val more: Int = 0, val list: String = "")

internal fun PlanSnapshot.groups(
    view: String, query: String = "", filter: TaskFilter = TaskFilter(), today: LocalDate = LocalDate.now(),
    selected: LocalDate? = null
): List<TaskGroup> {
    val search = query.trim()
    val filtered = tasks.filter { t ->
        filter.matches(t) && (search.isBlank() || listOf(t.title, t.str("notes"), t.str("status_note"), t.str("bot"),
            section(t.str("section"))?.str("name"), goal(t.str("goal"))?.title, t.strings("tags").joinToString(" "),
            t.rows("steps").joinToString(" ") { it.title }).joinToString(" ").contains(search, ignoreCase = true))
    }
    val order = compareBy<JSONObject>({ it.position }, { it.id })
    val byDate = compareBy<JSONObject> { dayOf(it.str("due")) ?: LocalDate.MAX }
        .thenBy { timeOf(it.str("due")) ?: LocalTime.MIN }.then(order)
    val byPriority = compareBy<JSONObject> { it.optInt("priority").takeIf { p -> p in 1..3 } ?: 4 }
    fun sorted(rows: List<JSONObject>, fallback: Comparator<JSONObject> = byDate) = rows.sortedWith(when (filter.sort) {
        "Date added" -> compareByDescending { parseMoment(it.str("created_at")) }
        "Manual" -> order
        "Priority" -> byPriority.then(byDate)
        "Due date" -> byDate
        else -> fallback
    })
    val result = mutableListOf<TaskGroup>()
    fun add(name: String, rows: List<JSONObject>, more: Int = 0, list: String = "") {
        if (rows.isNotEmpty()) result += TaskGroup(name, rows, more, list)
    }
    val open = filtered.filterNot { it.done }
    val completed = filtered.filter { it.done }.sortedByDescending { parseMoment(it.str("done_at")) }
    when {
        search.isNotBlank() || view == "all" -> {
            add(if (search.isBlank()) "Open" else "Matching tasks", sorted(open))
            add("Completed", completed)
        }
        view == "today" -> {
            val available = open.filter { (!it.botOwned || it.waiting(today)) &&
                (it.status == "needs_you" || dayOf(it.str("starts"))?.isAfter(today) != true) }
            val overdue = available.filter { dayOf(it.str("due"))?.isBefore(today) == true &&
                dayOf(it.str("starts"))?.isAfter(today) != true }
            val current = available.filter { it.planDay(today) == today }
            add("Overdue", sorted(overdue))
            add("Today", sorted(current, byPriority.then(byDate)))
            val dated = (overdue + current).mapTo(mutableSetOf()) { it.id }
            add("Waiting on you", available.filter { it.id !in dated && it.waiting(today) }.sortedByDescending { it.str("updated_at") })
            val paused = goals.filter { it.status == "paused" }.mapTo(mutableSetOf()) { it.id }
            for (list in sections.filter { it.optBoolean("today", true) }) {
                val next = sorted(available.filter { it.str("section") == list.id && it.id !in dated &&
                    !it.botOwned && !it.waiting(today) && it.str("due").isBlank() && it.str("goal") !in paused }, order)
                add("Next in ${list.str("name")}", next.take(3), (next.size - 3).coerceAtLeast(0), list.id)
            }
            add("Done today", completed.filter { !it.botOwned &&
                dayOf(it.str("done_at").orNull() ?: it.str("updated_at")) == today })
        }
        view == "upcoming" -> open.mapNotNull { task -> task.planDay(today)?.let { it to task } }
            .filter { (day, _) -> if (selected == null) day > today else day == selected }
            .groupBy({ it.first }, { it.second }).toSortedMap().forEach { (day, items) -> add(localDay(day, today), sorted(items)) }
        view == "bots" -> {
            open.filter { it.botOwned }.groupBy { it.str("bot", "default") }.toSortedMap()
                .forEach { (bot, items) -> add(bot, sorted(items)) }
            add("Completed", completed.filter { it.botOwned })
        }
        view == "logbook" -> completed.groupBy { dayOf(it.str("done_at")) }.forEach { (d, items) ->
            add(d?.let { localDay(it, today) } ?: "Earlier", items)
        }
        view == "inbox" || view.startsWith("list:") -> {
            val id = view.removePrefix("list:")
            fun matches(t: JSONObject) = if (view == "inbox") !t.botOwned && section(t.str("section")) == null
                else t.str("section") == id
            add(if (view == "inbox") "Inbox" else section(id)?.str("name") ?: "Open", sorted(open.filter(::matches), order))
            add("Completed", completed.filter(::matches))
        }
    }
    return result
}

internal data class PlanStep(val id: String = UUID.randomUUID().toString(), val title: String = "",
                             val who: String = "me", val done: Boolean = false) {
    fun wire() = obj("id" to id, "title" to title.trim(), "who" to who, "done" to done)
}

// Merge by stable step ID. Keep the latest ordering and additions, then append our additions.
// An edit vs. deletion or two different changes to the same property require explicit review.
internal fun mergeSteps(
    base: List<PlanStep>, latest: List<PlanStep>, mine: List<PlanStep>, preferMine: Boolean = false
): List<PlanStep>? {
    if (listOf(base, latest, mine).any { rows ->
            rows.any { it.id.isBlank() } || rows.distinctBy { it.id }.size != rows.size
        }) return null
    val old = base.associateBy { it.id }
    val saved = latest.associateBy { it.id }
    val draft = mine.associateBy { it.id }
    val result = mutableListOf<PlanStep>()
    for (id in saved.keys + draft.keys) {
        val before = old[id]
        val current = saved[id]
        val ours = draft[id]
        val next = when {
            ours == before -> current
            current == before || ours == current -> ours
            before == null || current == null || ours == null -> if (preferMine) ours else return null
            else -> {
                fun conflicts(a: Any, b: Any, c: Any) = a != b && a != c && b != c
                if (!preferMine && (conflicts(before.title, current.title, ours.title) ||
                        conflicts(before.who, current.who, ours.who) || conflicts(before.done, current.done, ours.done))) return null
                PlanStep(id, if (ours.title == before.title) current.title else ours.title,
                    if (ours.who == before.who) current.who else ours.who,
                    if (ours.done == before.done) current.done else ours.done)
            }
        }
        if (next != null) result.add(next)
    }
    return result
}

internal data class TaskForm(
    val title: String = "", val notes: String = "", val who: String = "me", val bot: String = "",
    val section: String = "", val day: LocalDate? = null, val time: LocalTime? = null, val starts: LocalDate? = null,
    val repeatRule: String = "", val alert: Int? = null, val priority: Int = 0, val tags: String = "",
    val steps: List<PlanStep> = emptyList(), val goal: String = "", val milestone: String = ""
) {
    fun withOwner(next: String, defaultBot: String) = copy(
        who = next, bot = bot.ifBlank { defaultBot }, repeatRule = if (next == "bot") "" else repeatRule,
        steps = if (next == "me") steps.map { it.copy(who = "me") } else steps
    )

    fun validate(before: TaskForm? = null): String? = when {
        title.isBlank() -> "Enter a task title."
        title.trim().length > 200 && title != before?.title || notes.length > 4000 && notes != before?.notes ->
            "Use up to 200 characters for the title and 4,000 for notes."
        who != "me" && !validOwner(bot) -> "Choose a Bot."
        day == null && (repeatRule.isNotBlank() || alert != null || time != null) -> "Choose a due date first."
        alert != null && alert !in 0..10080 -> "Choose a reminder up to one week before the task."
        tags.commaList().let { it.size > 10 || it.any { tag -> tag.length > 30 } } -> "Use up to 10 tags of 30 characters each."
        steps.size > 50 || steps.any { step ->
            step.id.isBlank() || step.id.length > 64 || step.title.isBlank() ||
                step.title.trim().length > 120 && before?.steps?.singleOrNull { it.id == step.id }?.title != step.title
        } -> "Give each step a name of up to 120 characters. A task holds up to 50 steps."
        steps.distinctBy { it.id }.size != steps.size -> "Two steps have the same ID. Refresh this task."
        else -> null
    }

    fun wire(plan: PlanSnapshot): JSONObject = obj(
        "title" to title.trim(), "notes" to notes, "who" to who, "bot" to bot.takeUnless { who == "me" },
        "due" to dueWire(day, time), "repeat" to repeatRule.orNull()?.takeUnless { who == "bot" },
        "steps" to array(steps.map { it.wire() })
    ).apply {
        if (plan.hasLists) put("section", section.orNull() ?: JSONObject.NULL)
        if (plan.hasFields) {
            put("starts", starts?.toString() ?: JSONObject.NULL)
            put("priority", priority)
            put("tags", array(tags.commaList()))
            put("alert", alert ?: JSONObject.NULL)
        }
        if (plan.hasGoals) {
            put("goal", goal.orNull() ?: JSONObject.NULL)
            put("milestone", milestone.orNull()?.takeIf { goal.isNotBlank() } ?: JSONObject.NULL)
        }
    }

    companion object {
        fun read(t: JSONObject) = TaskForm(t.title, t.str("notes"), t.str("who", "me"), t.str("bot"),
            t.str("section"), dayOf(t.str("due")), timeOf(t.str("due")), dayOf(t.str("starts")), t.str("repeat"),
            if (t.isNull("alert")) null else t.optInt("alert"), t.optInt("priority"), t.strings("tags").joinToString(", "),
            t.rows("steps").map { PlanStep(it.id, it.title, it.str("who", "me"), it.optBoolean("done")) },
            t.str("goal"), t.str("milestone"))
    }
}

internal data class Milestone(val id: String = "", val title: String = "", val due: LocalDate? = null, val done: Boolean = false) {
    fun wire() = obj("title" to title.trim(), "due" to due?.toString(), "done" to done).also {
        if (id.isNotEmpty()) it.put("id", id)
    }
}

internal data class GoalForm(
    val title: String = "", val why: String = "", val due: LocalDate? = null, val color: String = "",
    val milestones: List<Milestone> = emptyList(), val measured: Boolean = false, val unit: String = "",
    val start: String = "0", val target: String = "", val current: String = "0",
    val lead: String = "", val helpers: List<String> = emptyList(), val auto: Boolean = false,
    val review: Boolean = false, val reviewDay: Int = 0, val reviewTime: LocalTime = LocalTime.of(8, 0),
    val known: Boolean = true
) {
    fun validate(): String? = when {
        title.isBlank() -> "Enter a goal title."
        title.trim().length > 200 || why.length > 300 -> "Use up to 200 characters for the title and 300 for the reason."
        milestones.size > 30 || milestones.any { it.title.isBlank() || it.title.trim().length > 120 } ->
            "Give each milestone a name of up to 120 characters. A goal holds up to 30 milestones."
        measured && listOf(start, target, current).any { it.toDoubleOrNull()?.isFinite() != true } ->
            "Enter a start, target and current number."
        measured && start.toDoubleOrNull() == target.toDoubleOrNull() -> "Choose a target different from the starting number."
        measured && unit.trim().length > 20 -> "Use up to 20 characters for the unit."
        helpers.size > 5 || lead in helpers || helpers.distinct().size != helpers.size -> "Choose up to five helpers, separate from the lead."
        else -> null
    }

    private fun number(value: String) = value.toDoubleOrNull()?.takeIf { it.isFinite() }

    fun wire(teams: Boolean, creating: Boolean): JSONObject = obj(
        "title" to title.trim(), "why" to why.trim(), "due" to due?.toString(),
        "milestones" to array(milestones.map { it.wire() }), "measure" to if (measured) obj(
            "unit" to unit.trim(), "start" to number(start), "target" to number(target), "now" to number(current)
        ) else null
    ).apply {
        if (color.isNotBlank()) put("color", color)
        if (teams && (!creating || lead.isNotBlank() || helpers.isNotEmpty())) {
            put("lead", lead.orNull() ?: JSONObject.NULL)
            put("helpers", array(helpers))
            put("adds", if (auto) "auto" else "ask")
            put("review", if (review && lead.isNotEmpty()) obj("day" to reviewDay, "time" to reviewTime.toString()) else JSONObject.NULL)
            if (!creating) put("known_to_all", known)
        }
    }

    companion object {
        fun read(goal: JSONObject): GoalForm {
            val m = goal.optJSONObject("measure")
            val review = goal.optJSONObject("review")
            return GoalForm(goal.title, goal.str("why"), dayOf(goal.str("due")), goal.str("color"),
                goal.rows("milestones").map { Milestone(it.id, it.title, dayOf(it.str("due")), it.optBoolean("done")) },
                m != null, m?.str("unit").orEmpty(), m?.str("start", "0") ?: "0", m?.str("target").orEmpty(),
                m?.str("now", "0") ?: "0", goal.str("lead"), goal.strings("helpers"), goal.str("adds") == "auto",
                review != null, review?.optInt("day") ?: 0,
                runCatching { LocalTime.parse(review?.str("time").orEmpty()) }.getOrDefault(LocalTime.of(8, 0)),
                goal.optBoolean("known_to_all", true))
        }
    }
}

internal data class GoalProgress(val fraction: Double?, val label: String, val pace: String)

internal fun goalProgress(goal: JSONObject, tasks: List<JSONObject>, today: LocalDate = LocalDate.now()): GoalProgress {
    val m = goal.optJSONObject("measure")
    val stones = goal.rows("milestones")
    val count = if (stones.isNotEmpty()) stones.size else tasks.size
    val done = if (stones.isNotEmpty()) stones.count { it.optBoolean("done") } else tasks.count { it.done }
    val ratio: Double?
    val label: String
    if (m != null && listOf("now", "start", "target").all { m.optDouble(it, 0.0).isFinite() }) {
        val now = m.optDouble("now", 0.0)
        val start = m.optDouble("start", 0.0)
        val target = m.optDouble("target", 0.0)
        ratio = if (target == start) (if (now == target) 1.0 else 0.0) else ((now - start) / (target - start)).coerceIn(0.0, 1.0).takeIf { it.isFinite() }
        label = "${m.str("now", "0")} ${if (target < start) "down to" else "of"} ${m.str("target")} ${m.str("unit")}".trim()
    } else if (count > 0) {
        ratio = done.toDouble() / count
        label = "$done of $count ${if (stones.isNotEmpty()) "milestone" else "task"}${if (count == 1) "" else "s"}"
    } else {
        ratio = null
        label = "No plan yet"
    }
    val due = dayOf(goal.str("due"))
    val created = dayOf(goal.str("created_at"))
    var pace = ""
    if (goal.status == "active" && due != null && created != null) {
        val span = ChronoUnit.DAYS.between(created, due).coerceAtLeast(1)
        val late = ChronoUnit.DAYS.between(due, today)
        val gap = (ChronoUnit.DAYS.between(created, today).toDouble() / span).coerceIn(0.0, 1.0) - (ratio ?: 0.0)
        val behind = (gap * span).roundToInt().coerceAtLeast(1)
        pace = when {
            late > 0 -> "$late ${if (late == 1L) "day" else "days"} late"
            ratio == null -> ""
            abs(gap) <= 0.05 -> "On pace"
            gap < 0 -> "Ahead"
            else -> "$behind ${if (behind == 1) "day" else "days"} behind"
        }
    }
    return GoalProgress(ratio, label, pace)
}


internal fun checkedLink(raw: String): String? {
    val value = raw.trim()
    if (value.isEmpty() || value.length > 2000 || value.any { it.isWhitespace() || it.isISOControl() || it == '\\' }) return null
    val uri = runCatching { URI(if (value.contains("://")) value else "https://$value") }.getOrNull() ?: return null
    if (uri.scheme?.lowercase() !in setOf("http", "https") || uri.userInfo != null || uri.host.isNullOrBlank()) return null
    return uri.toASCIIString()
}

internal enum class PlanKind(val path: String, val key: String) {
    TASK(TASKS, "task"), GOAL(GOALS, "goal")
}

internal val taskKeys = setOf("title", "notes", "who", "bot", "section", "due", "starts", "repeat", "alert", "goal",
    "milestone", "position", "priority", "tags", "steps", "status", "keep_open")
internal val goalKeys = setOf("title", "why", "due", "color", "position", "measure", "measure_now", "milestones",
    "lead", "helpers", "adds", "review", "known_to_all", "status", "keep", "offer_answer")

internal data class PlanReceipt(val item: JSONObject, val warning: String? = null)

internal class PlanRepository(internal val client: WorkClient) {
    suspend fun fetch() = PlanSnapshot(client.request(TASKS).apply {
        if (client.readOnly) put("read_only", true)
    })

    private fun decode(response: JSONObject, kind: PlanKind, base: JSONObject? = null): JSONObject {
        val key = kind.key
        response.optJSONObject("detail")?.optJSONObject(key)?.let {
            throw WorkConflict("This $key changed elsewhere. Your draft is still here.", it)
        }
        val row = response.optJSONObject(key) ?: response
        if (row.id.isBlank() || row.rev < 0 || row.title.isBlank() ||
            base != null && (base.id != row.id || row.rev <= base.rev)) unconfirmed("the $key change")
        return row
    }

    suspend fun save(kind: PlanKind, base: JSONObject?, fields: JSONObject): PlanReceipt {
        val keys = if (kind == PlanKind.TASK) taskKeys else goalKeys
        val link = fields.optJSONObject("chat")
        if (link != null) {
            require(base != null && fields.length() == 1 && link.length() == 2 &&
                validOwner(link.str("profile")) && link.str("session_id").isNotBlank()) { "Check the selected chat." }
        } else require(fields.length() > 0 && fields.namesList().all { it in keys }) { "Choose a change to save." }
        if (fields.has("keep_open")) require(fields.length() == 1 && fields.optBoolean("keep_open")) { "Review the close request." }
        if (base == null) {
            require(fields.title.isNotBlank()) { "Enter a title." }
            val body = fields.copyJson()
            if (kind == PlanKind.TASK) {
                body.put("source", obj("kind" to "app")).put("prep", false)
            } else {
                body.remove("known_to_all")
            }
            val made = decode(client.request(kind.path, "POST", body), kind)
            if (kind == PlanKind.GOAL && fields.has("lead")) {
                // Older HQ add-ons ignore team fields on POST. A completed create is never submitted twice.
                val team = fields.pick(setOf("lead", "helpers", "adds", "review"))
                if (team.delta(made).length() > 0) {
                    try {
                        return save(kind, made, team)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        return PlanReceipt(made, "Goal saved. Check its team and check-in settings before continuing.")
                    }
                }
            }
            return PlanReceipt(made)
        }
        require(base.rev >= 0) { "Refresh before editing this ${kind.key}." }
        val response = try {
            client.request("${kind.path}/${segment(base.id)}", "PATCH", fields.copyJson().put("rev", base.rev))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The API exposes sanitized errors, so use the list for a comparison even without a 409 body.
            val fresh = optionalRead { fetch() } ?: throw e
            val row = if (kind == PlanKind.TASK) fresh.task(base.id) else fresh.goal(base.id)
            if (row == null || row.rev != base.rev) {
                throw WorkConflict(if (row == null) "This ${kind.key} is no longer available. Your draft is still here."
                    else "This ${kind.key} changed elsewhere. Check the latest version before saving.", row)
            }
            throw e
        }
        return PlanReceipt(decode(response, kind, base))
    }

    suspend fun patch(task: JSONObject, fields: JSONObject): JSONObject = save(PlanKind.TASK, task, fields).item
    suspend fun patchGoal(goal: JSONObject, fields: JSONObject): JSONObject = save(PlanKind.GOAL, goal, fields).item

    private suspend fun unchanged(kind: PlanKind, base: JSONObject): JSONObject {
        val plan = fetch()
        val current = if (kind == PlanKind.GOAL) plan.goal(base.id) else plan.task(base.id)
        if (!plan.canWrite || current == null || current.rev != base.rev || base.rev < 0 || current.title != base.title) {
            throw WorkConflict("This ${kind.key} changed. Refresh to review it first.", current)
        }
        return current
    }

    suspend fun remove(kind: PlanKind, base: JSONObject, undo: Boolean = false) {
        val current = unchanged(kind, base)
        if (undo && (!sameValue(base, current) || current.status != "open")) {
            throw WorkConflict("The task changed. It’s still saved.", current)
        }
        val reply = client.request("${kind.path}/${segment(base.id)}", "DELETE")
        if (!reply.optBoolean("ok") && !reply.optBoolean("deleted")) {
            val plan = fetch()
            if (if (kind == PlanKind.GOAL) plan.goal(base.id) != null else plan.task(base.id) != null) unconfirmed("the deletion")
        }
    }

    suspend fun saveSections(base: PlanSnapshot, sections: List<JSONObject>) {
        require(base.supportsListsEdit() && sections.all { it.str("name").trim().length in 1..60 }) {
            "Check each list name and refresh before editing."
        }
        val fresh = fetch()
        if (!fresh.supportsListsEdit() || fresh.raw.rev != base.raw.rev || !sameValue(base.raw.opt("sections"), fresh.raw.opt("sections"))) {
            throw WorkConflict("The shared lists changed. Review the current lists before saving.", fresh.raw)
        }
        // This API replaces the entire array. Only checked_at is maintained by the gateway.
        val rows = array(sections.map { it.copyJson().apply { remove("checked_at") } })
        val reply = client.request("$TASKS/sections", "PUT", obj("sections" to rows))
        val saved = reply.rows("sections")
        if (saved.size != sections.size || reply.optJSONArray("sections") == null ||
            sections.indices.any { i -> saved[i].str("name") != sections[i].str("name") ||
                saved[i].id.isBlank() || sections[i].id.isNotEmpty() && saved[i].id != sections[i].id }) unconfirmed("the list change")
    }

    suspend fun settings(before: JSONObject, changes: JSONObject) {
        val allowed = setOf("enabled", "goals", "capture", "ideas", "ideas_bot", "ideas_at", "ideas_max",
            "quiet_start", "quiet_end", "prep_per_day", "prep_every_hours", "sort", "group")
        require(changes.length() > 0 && changes.namesList().all { it in allowed }) { "Choose a setting to change." }
        val fresh = client.request("$TASKS/settings")
        check(!fresh.readOnly()) { "These settings are read-only." }
        if (changes.namesList().any { !sameValue(fresh.opt(it), before.opt(it)) }) {
            throw WorkConflict("Task settings changed. Review the latest settings before saving.", fresh)
        }
        val saved = client.request("$TASKS/settings", "PUT", fresh.withChanges(changes))
        if (changes.delta(saved).length() > 0) unconfirmed("the settings change")
    }

    suspend fun ideas() = client.request("$TASKS/ideas")
    suspend fun idea(id: String, action: String): JSONObject {
        require(action in setOf("add", "dismiss", "restore"))
        val body = if (action == "add") obj("start" to false) else null
        return client.request("$TASKS/ideas/${segment(id)}/$action", "POST", body)
    }

    suspend fun offer(base: JSONObject, action: String, asList: Boolean = true, plan: Boolean = true, inGoal: Boolean = true) {
        require(action in setOf("accept", "decline", "undo", "move", "leave"))
        val latest = fetch().offers.singleOrNull { it.id == base.id }
        if (!sameValue(latest, base)) throw WorkConflict("This proposal changed. Refresh before deciding.")
        val body = obj("action" to action, "list" to asList)
        if (base.str("kind", "list") != "list") body.put("plan", plan).put("in_goal", inGoal)
        client.request("$TASKS/offers/${segment(base.id)}", "POST", body)
    }

    suspend fun link(task: JSONObject, url: String, title: String) {
        val link = requireNotNull(checkedLink(url)) { "Enter an HTTP or HTTPS address without sign-in details." }
        attach(task, obj("kind" to "link", "url" to link, "title" to title.trim()))
    }

    suspend fun file(task: JSONObject, file: WorkFile) {
        require(file.bytes.size in 1..10 * 1024 * 1024) { "Choose a nonempty file up to 10 MB." }
        attach(task, obj("kind" to "file", "name" to file.name, "data" to Base64.getEncoder().encodeToString(file.bytes)))
    }

    private suspend fun attach(task: JSONObject, body: JSONObject) {
        unchanged(PlanKind.TASK, task)
        decode(client.request("$TASKS/${segment(task.id)}/attach", "POST", body), PlanKind.TASK, task)
    }

    suspend fun detach(task: JSONObject, item: JSONObject) {
        val fresh = unchanged(PlanKind.TASK, task)
        require(fresh.rows("made").any { sameValue(it, item) }) { "This attachment changed. Refresh the task." }
        val reply = client.request("$TASKS/${segment(task.id)}/made/${segment(item.id)}", "DELETE")
        decode(reply, PlanKind.TASK, task)
    }
}
