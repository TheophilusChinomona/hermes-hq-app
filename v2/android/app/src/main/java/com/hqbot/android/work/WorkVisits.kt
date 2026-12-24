package com.hqbot.android.work

import androidx.compose.runtime.*
import com.hqbot.android.LocalWorkShortcuts
import kotlinx.coroutines.flow.first

/** Shortcut navigation never creates a task, starts a run, or discards an edit. */
@Composable
internal fun GuardWorkChanges(host: WorkHost) {
    val access = LocalWorkShortcuts.current ?: return
    DisposableEffect(host, access) {
        val occupied = { host.occupied() }
        access.guard(occupied)
        onDispose { access.release(occupied) }
    }
}

private fun WorkHost.occupied() = busy || confirm != null || stack.any { it.dirty }

private suspend fun <T : Any> WorkLoad<T>.latest(): T? {
    // Load() is mounted before the visitor. A warm page must discard a cached list.
    if (data != null && !loading) refresh(clear = true)
    snapshotFlow { data != null || error != null }.first { it }
    return data.takeIf { error == null }
}

@Composable
internal fun PlanShortcut(state: Planner) {
    val access = LocalWorkShortcuts.current ?: return
    val request = access.visit ?: return
    val host = state.host
    LaunchedEffect(request, state) {
        if (host.occupied()) {
            access.consume(request)
            host.info("Finish your edits before opening a shortcut.")
            return@LaunchedEffect
        }
        val plan = state.load.latest()
        if (!access.consume(request)) return@LaunchedEffect
        if (host.occupied() || plan?.enabled != true) {
            host.info("Check Tasks and finish your edits before opening this shortcut.")
            return@LaunchedEffect
        }
        val preset = request.preset
        val open: (() -> Unit)? = when {
            request.owner.isNotBlank() && request.owner !in host.client.profiles -> null
            request.addTask -> if (plan.canWrite && !host.client.readOnly) ({
                state.show("inbox")
                state.newTask(state.defaultForm().let { form ->
                    if (request.owner.isBlank()) form else form.copy(who = "together", bot = request.owner)
                })
            }) else null
            preset != null && preset.view.isNotEmpty() -> {
                val view = preset.view
                if (view.startsWith("list:") && plan.section(view.removePrefix("list:")) == null) null else ({
                    state.show(view)
                    state.filter = TaskFilter(owner = request.owner)
                })
            }
            request.route == "goals" -> plan.goals.singleOrNull { request.matches(it.id) }?.let {
                { state.openGoal(it.id) }
            }
            else -> plan.tasks.singleOrNull { request.matches(it.id) }?.let {
                { state.openTask(it.id) }
            }
        }
        if (open == null) host.info("This item is unavailable. Check the current list.") else {
            host.pop(host.stack.size)
            open()
        }
    }
}

@Composable
internal fun JobShortcut(state: Schedules) {
    val access = LocalWorkShortcuts.current ?: return
    val request = access.visit ?: return
    val host = state.host
    LaunchedEffect(request, state) {
        val owner = request.owner.ifBlank { "all" }
        if (host.occupied() || (owner != "all" && owner !in host.client.profiles)) {
            access.consume(request)
            host.info("Check the job’s Bot and finish your edits before opening a shortcut.")
            return@LaunchedEffect
        }
        if (state.owner != owner) {
            if (host.stack.isNotEmpty()) host.pop(host.stack.size)
            state.pick(owner)
        }
        val result = state.jobs.latest()
        if (!access.consume(request)) return@LaunchedEffect
        if (request.preset?.id == "" && result != null && state.owner == owner && !host.occupied()) {
            host.pop(host.stack.size)
            state.filter = "All jobs"
            return@LaunchedEffect
        }
        val job = result?.jobs?.singleOrNull { it.owner == owner && request.matches(it.id) }
        val expectedName = request.preset?.jobName.orEmpty()
        if (job == null || state.owner != owner || host.occupied() || expectedName.isNotBlank() && expectedName != job.jobName) {
            host.info("This job is unavailable. Check the selected Bot and its schedules.")
        } else {
            host.pop(host.stack.size)
            state.details(job)
        }
    }
}
