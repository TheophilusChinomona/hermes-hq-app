package com.hqbot.android.work

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.*
import com.hqbot.android.LocalWidgetVisit
import com.hqbot.android.LocalWorkShortcuts
import java.time.LocalDate
import org.json.JSONObject

/** Account and Bot scoped, owned by WorkDrafts. A tab keeps identifiers and
 * unfinished forms only. Never retain an Activity, callback, API or approval. */
internal sealed interface PlanPlace {
    data class Task(val id: String) : PlanPlace
    data class Goal(val id: String, var section: String = "Details") : PlanPlace

    sealed interface Edit : PlanPlace {
        var base: JSONObject?
        var conflict: JSONObject?
        val dirty: Boolean
        val label: String
    }
    class EditTask(original: JSONObject?, val initial: TaskForm, val capture: TaskCapture?) : Edit {
        override var base by mutableStateOf(original)
        override var conflict by mutableStateOf<JSONObject?>(null)
        var draft by mutableStateOf(initial)
        override val dirty get() = draft != (base?.let { TaskForm.read(it) } ?: initial)
        override val label get() = "task"
    }
    class EditGoal(original: JSONObject?) : Edit {
        override var base by mutableStateOf(original)
        override var conflict by mutableStateOf<JSONObject?>(null)
        var draft by mutableStateOf(original?.let { GoalForm.read(it) } ?: GoalForm())
        override val dirty get() = draft != (base?.let { GoalForm.read(it) } ?: GoalForm())
        override val label get() = "goal"
    }
}

internal class PlanTrail(goalsOnly: Boolean) {
    var view = if (goalsOnly) "goals" else "today"
    var goalFilter = "all"
    var filter = TaskFilter()
    var selectedDay: LocalDate? = null
    var week = 0
    var waiting = false
    var search = ""
    var searching = false
    var places = emptyList<PlanPlace>()
    val parked = mutableStateListOf<PlanPlace.Edit>()
    val hasDraft get() = parked.isNotEmpty() || places.filterIsInstance<PlanPlace.Edit>().any { it.dirty }
    var scrollView = ""
    var index = 0
    var offset = 0

    fun save(state: Planner) {
        view = state.view
        goalFilter = state.goalFilter
        filter = state.filter
        selectedDay = state.selectedDay
        week = state.week
        waiting = state.waitingOnly
        search = state.finder.query
        searching = state.finder.open
        if (state.resumed) places = state.host.stack.mapNotNull { it.planPlace }
    }

    fun park(place: PlanPlace) {
        if (place is PlanPlace.Edit && place.dirty && place !in parked) parked.add(place)
    }

    /** A saved revision stays attached to the original form, even if someone
     * else updated the item while this tab was away. Never silently rebase. */
    fun available(place: PlanPlace, plan: PlanSnapshot): Boolean {
        if (!plan.enabled) return false
        return when (place) {
            is PlanPlace.Task -> plan.task(place.id) != null
            is PlanPlace.Goal -> plan.goal(place.id) != null
            is PlanPlace.Edit -> {
                val goal = place is PlanPlace.EditGoal
                if (!plan.canWrite || (goal && !plan.hasGoals)) return false
                val base = place.base ?: return true
                val row = (if (goal) plan.goal(base.id) else plan.task(base.id)) ?: return false
                if (row.rev < base.rev || row.rev < 0) return false
                place.conflict = row.takeIf { it.rev != base.rev }
                true
            }
        }
    }
}

internal fun Planner.visit(place: PlanPlace) {
    if (host.busy) return
    host.push(place) {
        when (place) {
            is PlanPlace.Task -> TaskDetails(this, place.id)
            is PlanPlace.Goal -> GoalDetails(this, place)
            is PlanPlace.EditTask -> TaskEditor(this, place)
            is PlanPlace.EditGoal -> GoalEditor(this, place)
        }
    }
    if (place is PlanPlace.Edit) trail.parked.remove(place)
}

@Composable
internal fun KeepPlanPosition(state: Planner, incoming: Boolean) {
    val trail = state.trail
    val direct = incoming || LocalWidgetVisit.current != null || LocalWorkShortcuts.current?.visit != null ||
        LocalPlanChats.current?.returning != null
    val explicit = remember(state) { direct }
    val plan = state.load.data
    DisposableEffect(state) { onDispose { trail.save(state) } }
    LaunchedEffect(plan) {
        if (plan == null || state.resumed) return@LaunchedEffect
        state.resumed = true
        val prior = trail.places
        trail.places = emptyList()
        if (explicit || direct || state.host.stack.isNotEmpty()) {
            prior.forEach(trail::park)
            return@LaunchedEffect
        }
        if (state.view.startsWith("list:") && plan.section(state.view.removePrefix("list:")) == null) {
            state.show("today")
            state.host.info("That list is no longer available.")
        }
        for (place in prior) {
            if (trail.available(place, plan)) state.visit(place)
            else {
                trail.park(place)
                state.host.info("The previous item is unavailable. Check the current list.")
            }
        }
    }
}

@Composable
internal fun ParkedEdits(state: Planner, plan: PlanSnapshot) {
    val trail = state.trail
    val place = trail.parked.firstOrNull() ?: return
    NoticeBox(Notice("Unfinished " + place.label + " on this device.", label = "Resume") {
        if (trail.available(place, plan)) state.visit(place)
        else state.host.problem("The original item is unavailable. Your draft is still on this device.")
    }, dismiss = {
        state.host.ask("Discard this draft?", "This removes only your unfinished " + place.label + " edits.",
            "Discard", true, "Keep editing") { trail.parked.remove(place) }
    })
}

@Composable
internal fun Planner.rootList(): LazyListState = key(view) {
    val same = trail.scrollView == view
    val list = rememberLazyListState(if (same) trail.index else 0, if (same) trail.offset else 0)
    val shown = view
    DisposableEffect(list) {
        onDispose {
            trail.scrollView = shown
            trail.index = list.firstVisibleItemIndex
            trail.offset = list.firstVisibleItemScrollOffset
        }
    }
    list
}
