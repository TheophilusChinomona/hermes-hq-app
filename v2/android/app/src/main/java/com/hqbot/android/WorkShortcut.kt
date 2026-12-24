package com.hqbot.android

import com.hqbot.android.library.fingerprint
import com.hqbot.android.work.validJobId
import com.hqbot.android.work.validOwner
import org.json.JSONObject

internal const val ADD_TASK = "new-task"
internal const val WORK_SALT = "workShortcutSalt"
private val workToken = Regex("""(tasks|goals|jobs)\.[0-9a-f]{64}\.[0-9a-f]{64}""")
private val workSalt = Regex("""[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}""")

/**
 * Only two opaque labels leave the encrypted account store. Resolve the owner against the
 * current roster before reading a schedule, then match exactly one item on the fresh list.
 * Each opening is a distinct visit, even when the same shortcut is tapped twice.
 */
internal class WorkShortcut private constructor(
    val account: String,
    val route: String,
    val owner: String,
    private val secret: String,
    private val item: String,
    val preset: WorkPreset? = null
) {
    val addTask get() = route == "tasks" && item.isEmpty() && preset?.view.isNullOrEmpty()
    fun matches(id: String) = !addTask && validId(route, id) && item == fingerprint(secret, id)
    fun stillValid(active: String?, prefs: JSONObject) =
        active == account && (route != "tasks" || prefs.tasksVisible()) &&
            (preset != null || addTask || secret == key(prefs.text(WORK_SALT), account, route, owner))

    companion object {
        fun fromFavorite(account: String, preset: WorkPreset): WorkShortcut {
            val salt = id()
            return WorkShortcut(account, preset.route, preset.owner, salt,
                preset.id.takeIf { it.isNotEmpty() }?.let { fingerprint(salt, it) }.orEmpty(), preset)
        }
        fun newTask(account: String) = WorkShortcut(account, "tasks", "", "", "")
        fun wellFormed(link: String) = link.length <= 136 && workToken.matches(link)
        private fun key(salt: String, account: String, route: String, owner: String) =
            fingerprint("work-v1", salt, account, route, owner)
        private fun validId(route: String, value: String): Boolean =
            if (route == "jobs") validJobId(value)
            else value.isNotBlank() && value.length <= 1024 && value.none { it.isISOControl() }

        fun create(account: String, salt: String, route: String, owner: String, id: String): String? {
            if (!workSalt.matches(salt) || account.isBlank() || !validId(route, id)) return null
            when (route) {
                "jobs" -> if (!validOwner(owner)) return null
                "tasks", "goals" -> if (owner.isNotEmpty()) return null
                else -> return null
            }
            val secret = key(salt, account, route, owner)
            return route + "." + fingerprint(secret, "owner", "work") + "." + fingerprint(secret, id)
        }

        fun resolve(link: String, account: String, prefs: JSONObject, roster: List<String>): WorkShortcut? {
            val salt = prefs.text(WORK_SALT)
            if (!wellFormed(link) || !workSalt.matches(salt) || account.isBlank()) return null
            val (route, target, item) = link.split('.')
            if (route == "tasks" && !prefs.tasksVisible()) return null
            val owners = if (route == "jobs") roster.filter(::validOwner) else listOf("")
            val owner = owners.singleOrNull {
                target == fingerprint(key(salt, account, route, it), "owner", "work")
            } ?: return null
            return WorkShortcut(account, route, owner, key(salt, account, route, owner), item)
        }
    }
}
