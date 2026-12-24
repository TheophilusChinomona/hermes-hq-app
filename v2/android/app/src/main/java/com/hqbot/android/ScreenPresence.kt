package com.hqbot.android

import com.hqbot.android.viewer.validBrowserId
import org.json.JSONObject

internal enum class WatchKind(val viewer: String, val label: String) {
    BROWSER("browser", "Using its browser"), SCREEN("computer", "Using its computer");

    companion object {
        fun tool(name: String) = when {
            name.startsWith("computer_use") -> SCREEN
            name.startsWith("browser_") -> BROWSER
            else -> null
        }
    }
}

/** Keep only routing information, never a URL, tool arguments, browser question or frame. */
internal data class ScreenUse(
    val profile: String, val sid: String, val kind: WatchKind, val at: Long,
    val browserId: String = "", val ask: String = "", val tool: String = "",
    val shownAfter: Long = at
) {
    val key get() = threadKey(profile, sid)
    val detail get() = if (ask.isNotEmpty()) "Needs you in the browser" else kind.label
    val expires get() = at + 90_000L
}

internal data class WatchContext(
    val foreground: Boolean,
    val visible: String?,
    val viewer: Boolean,
    val enabled: Set<String>
)

internal data class ScreenPresence(
    val tools: List<ScreenUse> = emptyList(), val browsers: List<ScreenUse> = emptyList(),
    val lastNotice: Map<String, Long> = emptyMap(), val notice: ScreenUse? = null,
    val recent: List<String> = emptyList()
) {
    fun active(profile: String, now: Long, sid: String? = null): ScreenUse? =
        (browsers + tools).asSequence().filter {
            it.profile == profile && (sid == null || it.sid == sid) && it.shownAfter <= now && it.expires > now
        }.maxWithOrNull(compareBy<ScreenUse> { it.ask.isNotEmpty() }.thenBy { it.at })

    fun expire(now: Long) = copy(tools = tools.filter { it.expires > now }, browsers = browsers.filter { it.expires > now },
        lastNotice = lastNotice.filterValues { it + 30_000 > now }, notice = notice?.takeIf { it.expires > now })

    fun drop(profile: String) = copy(tools = tools.filterNot { it.profile == profile },
        browsers = browsers.filterNot { it.profile == profile }, lastNotice = lastNotice - profile,
        notice = notice?.takeUnless { it.profile == profile })

    fun clearChat(key: String) = copy(tools = tools.filterNot { it.key == key },
        notice = notice?.takeUnless { it.key == key && it.browserId.isEmpty() })

    fun next(now: Long): Long? = (tools + browsers).minOfOrNull {
        if (it.shownAfter > now) it.shownAfter else it.expires
    }

    private fun offer(use: ScreenUse, context: WatchContext, now: Long): ScreenPresence {
        if (!context.foreground || use.profile !in context.enabled || context.viewer ||
            use.kind == WatchKind.BROWSER && use.profile == context.visible) return this
        if (use.ask.isNotEmpty()) return copy(notice = use)
        if (lastNotice[use.profile]?.let { now - it < 30_000 } == true) return this
        return copy(lastNotice = lastNotice + (use.profile to now), notice = use)
    }

    /** Called only after the owning chat accepted the envelope, generation and sequence. */
    fun accept(chat: ChatSnapshot, frame: GatewayEvent, context: WatchContext, now: Long): ScreenPresence {
        val ref = chat.thread
        if (ref.fresh || ref.archived || ref.profile.isBlank() || chat.runtime.isBlank()) return this
        val event = frame.name
        if (event in setOf("turn.complete", "turn.interrupted", "error", "turn.error") ||
            (event == "message.complete" && !chat.running)) return clearChat(ref.key)
        val data = frame.payload
        val key = data.text("tool_id", "id")
        if (event in setOf("tool.complete", "tool.completed", "tool.error", "tool.end", "tool.result")) {
            val use = tools.find { it.key == ref.key } ?: return this
            return if (key.isNotEmpty() && key == use.tool) clearChat(ref.key) else this
        }
        if (event != "tool.start" && event != "tool.started") return this
        val kind = WatchKind.tool(data.text("name", "tool_name")) ?: return this
        val stamp = if (key.isNotEmpty()) digest(chat.runtime + "/" + chat.generation + "/" + ref.key + "/" + key) else null
        if (stamp in recent) return this
        val use = ScreenUse(ref.profile, ref.sid, kind, now, tool = key,
            shownAfter = if (frame.replayed) now + 250L else now)
        val state = copy(tools = (tools.filterNot { it.key == ref.key } + use).takeLast(128),
            recent = if (stamp != null) (recent + stamp).takeLast(256) else recent)
        return if (frame.replayed) state else state.offer(use, context, now)
    }

    /** The plugin sends complete lists, including empty lists. Repeated asks don't retrigger. */
    fun browserList(value: List<ScreenUse>, context: WatchContext, now: Long): ScreenPresence {
        val ask = value.filter { row ->
            row.ask.isNotEmpty() && browsers.none { it.profile == row.profile && it.browserId == row.browserId && it.ask == row.ask }
        }.maxByOrNull { it.at }
        val state = copy(browsers = value, notice = notice?.takeIf { live ->
            live.browserId.isEmpty() || value.any { it.profile == live.profile && it.browserId == live.browserId && it.ask == live.ask }
        })
        return if (ask == null) state else state.offer(ask, context, now)
    }
}

/** Untrusted browser list. Resolve a unique known session (or Bot-level viewer scope)
 * on the exact named profile. "ask" is a change marker and is never rendered. */
internal fun browserPresence(packet: JSONObject, profiles: Set<String>, threads: List<ThreadRef>, now: Long,
                            wall: Long = timeNow()): List<ScreenUse> {
    require(packet.opt("schema") == "dispatch-browser.list.v3")
    val list = requireNotNull(packet.optJSONArray("browsers"))
    val candidates = (0 until minOf(64, list.length())).mapNotNull { list.optJSONObject(it) }
    val unique = candidates.groupingBy { it.text("id") }.eachCount()
    return candidates.mapNotNull { row ->
        val browser = row.text("id")
        val profile = row.text("profile")
        if (!validBrowserId(browser) || unique[browser] != 1 || profile !in profiles) return@mapNotNull null
        val ask = (row.opt("ask") as? String)?.trim()?.takeIf { it.isNotBlank() && row.opt("control") == "bot" }
            ?.let { digest(it) }.orEmpty()
        val timestamp = (row.opt("agent_at") as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 } ?: 0.0
        val age = (wall - (timestamp * 1000.0).toLong()).coerceAtLeast(0)
        val busy = (row.opt("busy") as? Number)?.toDouble()?.let { it > 0 } == true
        val active = row.opt("active") as? Boolean ?: (busy || age < 90_000)
        if (!active && ask.isEmpty()) return@mapNotNull null
        val sid = row.text("session_id")
        val known = threads.singleOrNull { it.profile == profile && !it.archived && it.sid == sid && sid.isNotBlank() }
        val latest = if (ask.isNotEmpty() || busy || row.opt("active") == true) now else now - age
        ScreenUse(profile, known?.sid.orEmpty(), WatchKind.BROWSER, latest, browser, ask)
    }
}

internal fun screenNoticeChange(row: JSONObject, bot: Bot, enabled: Boolean): JSONObject? {
    val field = "hermes-bots"
    val doc = row.child("ui_meta").child(field).copyObject()
    val current = doc.opt("screenAutoOpen") != false
    if (row.text("name") != bot.key || current != bot.screenNotice ||
        bot.profileRevision != metaRevision(row, field)) throw GatewayError("The Bot changed. Refresh before trying again.", 409)
    if (enabled == current) return null
    return metaChange(row, obj(field to doc.put("screenAutoOpen", enabled)))
}
