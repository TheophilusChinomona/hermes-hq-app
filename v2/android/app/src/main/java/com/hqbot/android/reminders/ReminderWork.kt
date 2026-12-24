package com.hqbot.android.reminders

import com.hqbot.android.work.PlanKind
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.PlanSnapshot
import com.hqbot.android.work.TaskForm
import com.hqbot.android.work.dayOf
import com.hqbot.android.work.hasPrep
import com.hqbot.android.work.id
import com.hqbot.android.work.obj
import com.hqbot.android.work.pick
import com.hqbot.android.work.status
import com.hqbot.android.work.str
import com.hqbot.android.work.timeOf
import com.hqbot.android.work.title
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal fun PlanSnapshot.reminderList(sectionId: String): ReminderList? {
    if (!canWrite) return null
    if (sectionId.isEmpty()) return ReminderList("", "Inbox")
    if (!hasLists || sectionId.isBlank()) return null
    val name = section(sectionId)?.str("name")?.takeIf { it.isNotBlank() } ?: return null
    return ReminderList(sectionId, name)
}

internal fun PlanSnapshot.reminderIndex(sectionId: String): ReminderIndex {
    val known = mutableSetOf<String>()
    if (tasks.size != raw.optJSONArray("tasks")?.length() || tasks.any { it.title.isBlank() }) {
        return ReminderIndex(null, emptySet())
    }
    for (task in tasks) {
        val source = task.optJSONObject("source")
        val uid = source?.takeIf { it.str("kind") == "reminders" }?.str("reminder_id")
        val due = task.str("due").takeIf { it.isNotBlank() }?.let { ReminderDeadline(it) }
        known.addAll(reminderKeys(task.title, due, uid?.takeIf { it.isNotBlank() }?.let(::reminderUidKey)))
    }
    return ReminderIndex(reminderList(sectionId), known)
}

/** Only a receipt for a new, matching, personally owned task can produce a revision-bound completion. */
internal class PlanReminderTasks(
    private val repository: PlanRepository,
    private val destination: ReminderList,
    private val current: () -> Boolean
) : ReminderTasks {
    private lateinit var plan: PlanSnapshot
    private val ids = mutableSetOf<String>()

    override suspend fun refresh(): ReminderIndex = withContext(Dispatchers.IO) {
        check(current())
        plan = repository.fetch()
        ids.addAll(plan.tasks.map { it.id })
        plan.reminderIndex(destination.section)
    }

    override suspend fun create(item: CalendarReminder): ReminderCreation = withContext(Dispatchers.IO) {
        check(plan.reminderList(destination.section) == destination)
        val due = item.deadline?.wire.orEmpty()
        val form = TaskForm(title = item.title, who = "me", section = destination.section,
            day = dayOf(due), time = timeOf(due))
        check(form.validate() == null)
        val fields = form.wire(plan).pick(setOf("title", "who", "section", "due"))
        // The manual editor rounds to local minutes. Import preserves the reviewed seconds and offset.
        if (due.isNotEmpty()) fields.put("due", due)
        ensureActive()
        check(current())
        // PlanRepository adds source.kind=app and prep=false. File data cannot set any other fields.
        val receipt = repository.save(PlanKind.TASK, null, fields)
        val task = receipt.item
        when {
            !ids.add(task.id) || receipt.warning != null || !matches(task, item) -> ReminderCreation.Unexpected
            task.status == "done" -> ReminderCreation.Completed
            task.status != "open" -> ReminderCreation.Unexpected
            else -> ReminderCreation.Open {
                withContext(Dispatchers.IO) {
                    ensureActive()
                    check(current() && item.completed)
                    val saved = repository.patch(task, obj("status" to "done"))
                    saved.id == task.id && saved.status == "done" && matches(saved, item)
                }
            }
        }
    }

    private fun matches(task: JSONObject, item: CalendarReminder) =
        task.title == item.title && task.str("who") == "me" && task.str("bot").isBlank() &&
            !task.hasPrep && task.str("repeat").isBlank() && task.str("section") == destination.section &&
            deadlineIdentity(task.str("due")) == deadlineIdentity(item.deadline?.wire)
}
