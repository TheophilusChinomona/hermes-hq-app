package com.hqbot.android.work

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal fun JSONObject.taskHelper(profiles: List<String>): String? =
    str("bot").takeIf { str("who") in setOf("bot", "together") && validOwner(it) && it in profiles }

internal fun JSONObject.preparationSchedule(): String {
    val start = str("quiet_start")
    val end = str("quiet_end")
    val clock = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
    val quiet = when {
        !clock.matches(start) || !clock.matches(end) -> "The gateway sets quiet hours."
        start == end -> "Quiet hours are off."
        else -> "Quiet hours are " + start + "–" + end + " in the gateway’s time zone."
    }
    val limit = optInt("prep_per_day", -1)
    return when (limit) {
        -1 -> quiet
        0 -> quiet + " The daily limit is zero."
        else -> quiet + " The daily limit across all Bots is " + limit + "."
    }
}

internal enum class IdeaOutcome(val label: String) {
    ALREADY("This task was already open. No duplicate was added."),
    STARTED("Task added. The Bot’s preparation is starting."),
    DEFERRED("Task added. The gateway couldn’t start preparation now."),
    ADDED("Task added. Check the new task for preparation status."),
}

internal suspend fun PlanRepository.startIdea(idea: JSONObject): IdeaOutcome {
    val bot = idea.taskHelper(client.profiles)
    require(bot != null && !client.readOnly && idea.id.isNotBlank() && idea.str("state", "new") == "new")
    val page = ideas()
    val fresh = page.rows("ideas").singleOrNull { it.id == idea.id }
    if (page.readOnly() || !sameValue(fresh, idea)) throw WorkConflict("This suggestion changed. Review it again.")
    val reply = client.request("$TASKS/ideas/${segment(idea.id)}/add", "POST", obj("start" to true))
    val receipt = reply.optJSONObject("idea")
    val task = reply.optJSONObject("task")
    if (receipt == null || receipt.id != idea.id || receipt.str("state") != "added" || task == null ||
        task.id.isBlank() || receipt.str("task_id") != task.id) unconfirmed("the suggestion")
    if (reply.opt("already") == true) return IdeaOutcome.ALREADY
    if (task.taskHelper(client.profiles) != bot || task.title != idea.title) unconfirmed("the new task")
    return when {
        !task.optBoolean("prep") -> IdeaOutcome.ADDED
        reply.str("start").startsWith("started:") -> IdeaOutcome.STARTED
        reply.str("start").startsWith("not started:") -> IdeaOutcome.DEFERRED
        else -> IdeaOutcome.ADDED
    }
}

/** Changing prep never requests a start-now run. The gateway enforces its own clock and daily budget. */
internal suspend fun PlanRepository.prepareTask(
    base: JSONObject, settings: JSONObject, enable: Boolean,
): PlanReceipt {
    val bot = base.taskHelper(client.profiles)
    require(!client.readOnly && !base.done && bot != null && base.rev >= 0 && base.optBoolean("prep") != enable)
    val plan = fetch()
    val current = plan.task(base.id)
    if (!plan.canWrite || current == null || !sameValue(current, base) ||
        enable && !sameValue(plan.settings, settings)) throw WorkConflict("This task or its schedule changed. Review it again.")
    val path = "$TASKS/" + segment(base.id)
    val response = client.request(path, "PATCH", obj("rev" to base.rev, "prep" to enable))
    val updated = response.optJSONObject("task") ?: response
    if (updated.id != base.id || updated.rev <= base.rev || updated.opt("prep") != enable ||
        updated.taskHelper(client.profiles) != bot) unconfirmed("the preparation setting")
    // Reconcile the schedule once. A failed job check must never roll back or replay the saved setting.
    val reconciled = try {
        client.request("$TASKS/prep-job/" + segment(bot), "POST", obj()).opt("ok") == true
    } catch (cancelled: CancellationException) { throw cancelled }
    catch (_: Exception) { false }
    val saved = fetch().task(base.id)
    if (saved == null || saved.rev < updated.rev || saved.opt("prep") != enable ||
        saved.taskHelper(client.profiles) != bot) unconfirmed("the preparation setting")
    return PlanReceipt(saved, if (reconciled) null else "Preference saved. Check the Bot’s Task prep schedule in Jobs.")
}

@Composable
internal fun TaskPreparation(state: Planner, plan: PlanSnapshot, task: JSONObject, editable: Boolean) {
    val host = state.host
    val bot = task.taskHelper(host.client.profiles) ?: return
    if (task.done || !(task.has("prep") || plan.settings.has("prep_per_day"))) return
    val enabled = task.optBoolean("prep")
    val schedule = plan.settings.preparationSchedule()
    WorkGroup {
        Text(if (enabled) "Preparation allowed for @" + bot else "Preparation off for @" + bot)
        Hint(schedule)
        if (editable) {
            val action = if (enabled) "Stop preparation" else "Allow preparation"
            Action(action, enabled = !state.load.loading) {
                val description = if (enabled) "Stop scheduling preparation for this task. Work already running may continue."
                    else "@" + bot + " can prepare its part of “" + task.title +
                        "” in the background. Model and tool charges may apply. " + schedule
                host.ask(action + "?", description, action) {
                    host.submit({ state.repository.prepareTask(task, plan.settings, !enabled) }, state::failed) { receipt ->
                        state.load.update { it.withSavedTask(receipt.item) }
                        state.refresh()
                        host.info(receipt.warning ?: if (enabled) "Preparation stopped." else "Preparation allowed.")
                    }
                }
            }
        }
    }
}
