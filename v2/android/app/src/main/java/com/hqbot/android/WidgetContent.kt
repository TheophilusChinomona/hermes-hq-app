package com.hqbot.android

import androidx.compose.runtime.staticCompositionLocalOf
import com.hqbot.android.library.LibraryClient
import com.hqbot.android.library.LibraryPrefs
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TilePin
import com.hqbot.android.library.TileReading
import com.hqbot.android.library.board
import com.hqbot.android.library.fingerprint
import com.hqbot.android.library.readTile
import com.hqbot.android.library.safeLabel
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.PlanSnapshot
import com.hqbot.android.work.WorkClient
import com.hqbot.android.work.done
import com.hqbot.android.work.groups
import org.json.JSONObject
import java.time.LocalDate

internal const val WIDGET_SETTINGS = "homeWidgets"
internal val widgetTaskViews = linkedMapOf("today" to "Today", "upcoming" to "Upcoming", "inbox" to "Inbox", "all" to "All tasks")
internal enum class WidgetKind(val route: String, val nameOnHome: String, val pref: String) {
    Tasks("tasks", "Tasks", "homeTasks"), Tile("pinned", "Tile", "homeTile")
}

private val digestLabel = Regex("[a-f0-9]{64}")

/** The launcher receives opaque labels. The selection and the routing salt stay in the account vault. */
internal data class WidgetChoice(val kind: WidgetKind, val selection: String, val salt: String = id()) {
    fun token(account: String) = fingerprint(account, kind.route, salt, selection)
    fun link(account: String, task: String? = null): String {
        val token = token(account)
        return if (task == null) token else token + "." + fingerprint(token, task)
    }
    fun json() = obj("selection" to selection, "salt" to salt)
    companion object {
        fun from(prefs: JSONObject, kind: WidgetKind): WidgetChoice? {
            val value = prefs.child(kind.pref)
            val salt = value.text("salt").takeIf { it.matches(Regex("[a-fA-F0-9-]{36}")) } ?: return null
            val selection = value.text("selection")
            if (kind == WidgetKind.Tasks && selection !in widgetTaskViews ||
                kind == WidgetKind.Tile && !selection.matches(digestLabel)) return null
            return WidgetChoice(kind, selection, salt)
        }
    }
}

internal data class WidgetJump(val choice: WidgetChoice, val token: String, val task: String?) {
    val kind get() = choice.kind
    fun matches(id: String) = task != null && fingerprint(token, id) == task
    companion object {
        fun resolve(address: String, account: String, prefs: JSONObject): WidgetJump? {
            if (address.length != 64 && address.length != 129) return null
            val token = address.substringBefore('.')
            if (!token.matches(digestLabel)) return null
            val task = if (address.length == 129) address.substringAfter('.').takeIf { it.matches(digestLabel) } ?: return null else null
            val found = WidgetKind.entries.mapNotNull { WidgetChoice.from(prefs, it) }.singleOrNull { it.token(account) == token }
                ?: return null
            if (found.kind == WidgetKind.Tasks && !prefs.tasksVisible() || found.kind == WidgetKind.Tile && task != null) return null
            return WidgetJump(found, token, task)
        }
    }
}

internal class WidgetVisit(val jump: WidgetJump, val consume: () -> Unit)
internal val LocalWidgetVisit = staticCompositionLocalOf<WidgetVisit?> { null }

internal data class WidgetLine(val label: String, val link: String)
internal data class WidgetFrame(
    val kind: WidgetKind,
    val title: String,
    val detail: String,
    val link: String,
    val lines: List<WidgetLine>,
    val image: ByteArray? = null,
    val chart: List<Double> = emptyList(),
    val checked: Long = System.currentTimeMillis()
)

private fun widgetWords(text: String) = safeLabel(text.take(512)).replace(Regex("""[\p{Cf}\s]+"""), " ").trim().take(124)

internal fun PlanSnapshot.taskFrame(account: String, choice: WidgetChoice, today: LocalDate = LocalDate.now()): WidgetFrame {
    check(enabled && choice.kind == WidgetKind.Tasks)
    val title = widgetTaskViews.getValue(choice.selection)
    val open = groups(choice.selection, today = today).flatMap { it.tasks }.distinctBy { it.text("id") }
        .filterNot { it.done }
    val rows = open.take(3).map {
        WidgetLine(widgetWords(it.text("title")).ifBlank { "Task" }, choice.link(account, it.text("id")))
    }
    val count = when (open.size) { 0 -> "All clear"; 1 -> "1 open task"; else -> open.size.toString() + " open tasks" }
    return WidgetFrame(choice.kind, title, count, choice.link(account), rows)
}

internal fun TileBoard.homePins(prefs: LibraryPrefs): List<TilePin> =
    pins.filter { available(it) && prefs.visible(it) && it.needsApproval && prefs.approved(it) && (it.isDocument || it.kind == "image") }

internal fun TileReading.tileFrame(account: String, choice: WidgetChoice, pin: TilePin): WidgetFrame {
    check(choice.kind == WidgetKind.Tile && choice.selection == pin.source)
    val link = choice.link(account)
    val cards = document?.cards.orEmpty()
    val rows = cards.map { listOf(it.title, it.summary).filter(String::isNotBlank).joinToString("   ") }.ifEmpty {
        page.orEmpty().lineSequence().filter(String::isNotBlank).take(3).toList()
    }
    val data = rows.take(3).map { WidgetLine(widgetWords(it), link) }
    val chart = cards.firstOrNull { it.points.size > 1 }?.points?.filter(Double::isFinite)?.takeLast(64).orEmpty()
    check(data.isNotEmpty() || image != null)
    return WidgetFrame(choice.kind, widgetWords(pin.name).ifBlank { "Tile" }, "Tiles", link, data,
        image = image, chart = chart, checked = checked)
}

internal suspend fun homeTiles(api: HqApi, prefs: JSONObject): List<TilePin> {
    val source = LibraryClient(api)
    return source.board().homePins(LibraryPrefs(prefs, { _, _ -> }, source))
}

internal suspend fun widgetFrame(api: HqApi, library: JSONObject, choice: WidgetChoice): WidgetFrame {
    val account = api.accountId
    return when (choice.kind) {
        WidgetKind.Tasks -> PlanRepository(WorkClient(api)).fetch().taskFrame(account, choice)
        WidgetKind.Tile -> {
            val pin = homeTiles(api, library).singleOrNull { it.source == choice.selection }
                ?: error("Open Tiles and check this preview again.")
            val result = LibraryClient(api).readTile(pin)
            // Don't hand a result to the launcher if it was unpinned or replaced during the read.
            val latest = homeTiles(api, library).singleOrNull { it.source == choice.selection && it.name == pin.name }
                ?: error("This tile changed. Choose it again.")
            result.tileFrame(account, choice, latest)
        }
    }
}
