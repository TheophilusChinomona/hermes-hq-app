package com.hqbot.android.work

import androidx.compose.foundation.layout.Box
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal fun stepOrder(steps: List<PlanStep>, id: String, delta: Int): List<PlanStep> {
    require(delta == -1 || delta == 1)
    require(id.isNotBlank() && steps.distinctBy { it.id }.size == steps.size)
    val (done, open) = steps.partition { it.done }
    val at = open.indexOfFirst { it.id == id }
    require(at >= 0 && at + delta in open.indices) { "This step moved. Check the current order." }
    return open.toMutableList().apply { add(at + delta, removeAt(at)) } + done
}

internal fun promotedForm(parent: TaskForm, id: String): TaskForm {
    val step = parent.steps.single { it.id == id && !it.done }
    require(step.title.isNotBlank() && id.isNotBlank())
    val helper = step.who == "bot" && parent.who in setOf("bot", "together") && parent.bot.isNotBlank()
    return TaskForm(title = step.title, who = if (helper) "bot" else "me",
        bot = if (helper) parent.bot else "", section = parent.section, tags = parent.tags,
        goal = parent.goal, milestone = parent.milestone)
}

internal data class StepPromotion(val newTask: JSONObject, val parent: JSONObject?)

/** The two mutations have separate receipts. A failed PATCH cannot replay the creation. */
internal suspend fun PlanRepository.promote(base: JSONObject, stepId: String): StepPromotion {
    val plan = fetch()
    val fresh = plan.task(base.id)
    if (!plan.canWrite || fresh == null || fresh.rev != base.rev || fresh.done || !sameValue(fresh, base))
        throw WorkConflict("This task changed. Review the step before continuing.")
    val form = TaskForm.read(fresh)
    val target = promotedForm(form, stepId)
    require(target.validate() == null) { target.validate().orEmpty() }
    val made = save(PlanKind.TASK, null, target.wire(plan)).item
    if (made.id == base.id || plan.task(made.id) != null || made.title != target.title.trim() ||
        made.str("who") != target.who || target.who == "bot" && made.str("bot") != target.bot)
        unconfirmed("the new task")
    val remaining = form.steps.filterNot { it.id == stepId }
    val updated = try {
        patch(fresh, obj("steps" to array(remaining.map { it.wire() }))).takeIf { task ->
            task.optJSONArray("steps") != null && task.rows("steps").map { it.id } == remaining.map { it.id }
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) { null }
    return StepPromotion(made, updated)
}

@Composable
internal fun StepMenu(state: Planner, task: JSONObject, step: JSONObject) {
    val host = state.host
    val steps = TaskForm.read(task).steps
    val open = steps.filterNot { it.done }
    val index = open.indexOfFirst { it.id == step.id }
    if (index < 0 || task.done || step.id.isBlank() || steps.distinctBy { it.id }.size != steps.size) return
    var expanded by remember(task.id, step.id) { mutableStateOf(false) }
    val key = task.id to step.id
    val pending = host.drafts.promotedSteps[key]
    fun move(delta: Int) {
        expanded = false
        val moved = stepOrder(steps, step.id, delta)
        state.patch(task, obj("steps" to array(moved.map { it.wire() })), "Step moved.")
    }
    Box {
        WorkIcon(Icons.Outlined.MoreVert, "Actions for " + step.title, !state.load.loading,
            "task.step.menu." + step.id) { expanded = true }
        DropdownMenu(expanded, { expanded = false }) {
            if (index > 0) MenuChoice("Move up") { move(-1) }
            if (index < open.lastIndex) MenuChoice("Move down") { move(1) }
            when {
                pending == null -> MenuChoice("Turn into task") {
                    expanded = false
                    host.ask("Turn this step into a task?", "“" + step.title +
                        "” becomes a separate task. Its list, tags, goal and assignee carry over. The original step is removed after the new task is saved.",
                        "Create task") {
                        if (key in host.drafts.promotedSteps) return@ask
                        host.drafts.promotedSteps[key] = ""
                        host.submit({ state.repository.promote(task, step.id) }, { error ->
                            if (error is WorkConflict || error is IllegalArgumentException) host.drafts.promotedSteps.remove(key)
                            state.refresh()
                            host.problem("Check Tasks before trying again. " + error.workReason())
                        }) { receipt ->
                            val parent = receipt.parent
                            host.drafts.promotedSteps[key] = receipt.newTask.id
                            if (parent != null) state.load.update { it.withSavedTask(parent) }
                            state.refresh()
                            val label = if (parent != null) "Turned step into a task."
                                else "New task saved. Check the original step before removing it."
                            host.info(label, "Open task") { state.openTask(receipt.newTask.id) }
                        }
                    }
                }
                pending.isNotEmpty() -> MenuChoice("Open new task") { expanded = false; state.openTask(pending) }
                else -> MenuChoice("Review task list") {
                    expanded = false
                    host.ask("Check for the new task", "HQ couldn’t confirm this change. Check the list for “" +
                        step.title + "” before trying again.", "Review tasks") {
                        host.pop()
                        state.refresh()
                        host.drafts.promotedSteps.remove(key)
                    }
                }
            }
        }
    }
}
