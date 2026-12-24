package com.hqbot.android

import com.hqbot.android.quick.QuickTile
import com.hqbot.android.quick.target
import com.hqbot.android.quick.targetBot
import com.hqbot.android.quick.taskViews
import com.hqbot.android.work.laneOrder
import com.hqbot.android.work.validJobId
import com.hqbot.android.work.validOwner

/** In-app destinations only. These are never read from a launcher intent. */
internal data class WorkPreset(
    val route: String,
    val owner: String = "",
    val id: String = "",
    val view: String = "",
    val column: String = "",
    val jobName: String = ""
)

internal val favoriteWorkKinds = setOf("tasks", "goal", "add-task", "kanban", "job-card", "run-job")

internal fun QuickTile.workPreset(available: List<String>): WorkPreset? {
    val target = target()
    val owner = targetBot()
    if (owner.isNotBlank() && (!validOwner(owner) || available.count { it == owner } != 1)) return null
    if (target.length > 1024 || target.any { it.isISOControl() }) return null
    return when (kind) {
        "goal" -> WorkPreset("goals", id = target).takeIf { target.isNotBlank() }
        "tasks" -> WorkPreset("tasks", owner, view = target).takeIf {
            target in taskViews || target.startsWith("list:") && target.drop(5).isNotBlank()
        }
        "add-task" -> WorkPreset("tasks", owner)
        "kanban" -> {
            val column = this["columnStatus"]
            if (column.isNotEmpty() && column !in laneOrder) return null
            WorkPreset("kanban", owner, view = target, column = column)
        }
        "job-card", "run-job" -> {
            if (target.isEmpty() && kind == "job-card") return WorkPreset("jobs", owner)
            val id = target.substringAfter('|', "")
            if (!validJobId(id) || owner.isEmpty() || target != "$owner|$id" || bot.isNotBlank() && bot != owner) return null
            WorkPreset("jobs", owner, id = id, jobName = this["jobName"])
        }
        else -> null
    }
}

internal fun HqModel.visitFavorite(destination: WorkPreset?) {
    val source = account ?: return
    val route = destination?.route
    val known = destination != null && (destination.owner.isEmpty() ||
        shortcutRoster(bots, prefs).count { it.key == destination.owner } == 1)
    if (!known || destination == null || !online || switching || !inForeground ||
        source.engine == Engine.OPENCLAW || pages.none { it.id == route }) {
        notice = "This favorite is unavailable. Check its Bot and workspace settings."
        return
    }
    navigate(destination.route)
    if (nav.page == route) workShortcut = WorkShortcut.fromFavorite(source.key, destination)
}
