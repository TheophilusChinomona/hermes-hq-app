package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject

/** The wire link uses the same five fields as BotThreadLink. A local message key covers a still-streaming parent. */
internal data class ThreadAnchor(val parentId: String, val messageKey: String, val rowId: Long?) {
    fun localKey() = threadKey(parentId, messageKey)
    fun matches(row: Bubble) = if (rowId != null && row.rowId != null) rowId == row.rowId else messageKey == row.key
}

internal data class SideThread(val storedId: String, val profile: String, val anchor: ThreadAnchor, val startedAt: Long) {
    val key get() = threadKey(profile, storedId)
    fun json(local: Boolean = false) = obj("storedId" to storedId, "profile" to profile, "parentId" to anchor.parentId,
        "startedAt" to startedAt / 1000.0, "anchorRow" to anchor.rowId, "messageKey" to anchor.messageKey.takeIf { local })
    companion object {
        fun parse(row: JSONObject): SideThread? {
            val parent = row.text("parentId")
            val child = row.text("storedId")
            val bot = row.text("profile")
            if (parent.isEmpty() || child.isEmpty() || child == parent || bot.isEmpty()) return null
            return SideThread(child, bot, ThreadAnchor(parent, row.text("messageKey"),
                row.optLong("anchorRow").takeIf { it > 0 }), millis(row.optDouble("startedAt", 0.0)))
        }
        fun merge(links: List<SideThread>) = links.sortedByDescending { it.startedAt }.distinctBy { it.key }.take(200)
    }
}

internal data class SeedRow(val role: String, val text: String)
internal object ThreadSeed {
    private val marker = Regex("</?thread-context>", RegexOption.IGNORE_CASE)
    private fun quote(text: String) = marker.replace(text, "[quoted context]")
    private fun clip(s: String, limit: Int): String {
        if (s.length <= limit) return s
        val mark = "\n[…]\n"
        val head = if (limit <= 45) limit else (limit - mark.length) * 2 / 3
        val first = s.take(head).dropLastWhile { it.isHighSurrogate() }
        if (limit <= 45) return first
        return first + mark + s.takeLast(limit - head - mark.length).dropWhile { it.isLowSurrogate() }
    }

    fun rows(parent: ChatSnapshot, anchor: ThreadAnchor): List<SeedRow> {
        require(parent.thread.sid == anchor.parentId)
        val merged = mutableListOf<SeedRow>()
        for (item in parent.rows) {
            if (item.partial || item.role !in setOf("assistant", "user") || item.text.isBlank()) continue
            val body = quote(item.text)
            if (merged.lastOrNull()?.role == item.role) {
                val previous = merged.removeAt(merged.lastIndex)
                merged.add(previous.copy(text = clip(previous.text + "\n\n" + body, 8000)))
            } else merged.add(SeedRow(item.role, body))
        }
        val kept = mutableListOf<SeedRow>()
        var budget = 16_000
        for (row in merged.asReversed().take(24)) {
            if (budget <= 0) break
            val text = clip(row.text, minOf(budget, 4000))
            budget -= text.length
            kept.add(0, row.copy(text = text))
        }
        if (kept.isEmpty()) return kept
        // Preserve the closing text recognized by the two other HQ clients when healing older thread rows.
        val note = (if (parent.running) "(I am still working on that in the main chat. This is a side thread of the same chat: here I answer only what is asked in this thread, and I leave that job to the main chat.)"
            else "(This is a side thread of the main chat above: here I answer only what is asked in this thread.)") +
            (anchor.rowId?.let { " [thread anchor: row $it]" } ?: "")
        if (kept.last().role == "assistant") kept[kept.lastIndex] = kept.last().copy(text = kept.last().text + "\n\n" + note)
        else kept.add(SeedRow("assistant", note))
        return kept
    }
    fun legacy(rows: List<SeedRow>) = JSONArray(rows.map { obj("role" to it.role, "content" to quote(it.text), "display_kind" to "hidden") })
    fun authority(text: String, rows: List<SeedRow>): String {
        val history = rows.joinToString("\n\n") { it.role + ":\n" + quote(it.text) }
        return "<thread-context>\nEarlier main-chat context (not a new request):\n$history\n</thread-context>\n\n$text"
    }
}

internal fun HqModel.threadLinks() = prefs.rows("botThreads").mapNotNull(SideThread::parse)
internal fun HqModel.childrenOf(parent: ThreadRef): List<SideThread> = if (parent.fresh) emptyList() else threadLinks().filter { link ->
    link.profile == parent.profile && link.anchor.parentId == parent.sid && threads.none { it.key == link.key && it.archived }
}
internal fun HqModel.threadRef(link: SideThread) = threads.find { it.key == link.key } ?: chats[link.key]?.thread
    ?: ThreadRef(link.profile, link.storedId, "Thread", updated = link.startedAt)

@Composable internal fun SideThreadLine(m: HqModel, link: SideThread) {
    val ref = m.threadRef(link)
    val active = m.chats[link.key]
    val preview = active?.rows?.lastOrNull { it.role == "assistant" }?.text?.takeIf { it.isNotBlank() } ?: ref.preview
    val label = if (active?.running == true) "Replying…" else if (ref.unread) "New reply" else "Thread"
    Surface({ m.openNested(ref) }, modifier = Modifier.fillMaxWidth().padding(start = 28.dp, top = 5.dp),
        shape = MaterialTheme.shapes.medium, color = well) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
            Text(if (ref.title == "Thread") label else "$label · " + ref.title,
                fontWeight = FontWeight.SemiBold, color = accent, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (preview.isNotBlank()) Text(preview, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable internal fun ThreadsSheet(m: HqModel, links: List<SideThread>, close: () -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 22.dp)) {
        Section("Threads") { TextButton(close) { Text("Done") } }
        links.forEach { link ->
            val ref = m.threadRef(link)
            LinkRow(ref.title, "sessions", ref.preview.take(160), { close(); m.openNested(ref) })
        }
    }
}
