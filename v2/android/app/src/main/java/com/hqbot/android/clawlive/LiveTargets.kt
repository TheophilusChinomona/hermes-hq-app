package com.hqbot.android.clawlive

import com.hqbot.android.clawpages.display
import com.hqbot.android.clawpages.markedPrivate
import com.hqbot.android.digest
import com.hqbot.android.obj
import com.hqbot.android.viewer.siteName
import org.json.JSONArray
import org.json.JSONObject

internal const val BROWSER = "browser.request"
internal const val DESKTOP = "desktop.observe"
internal const val RELEASE = "desktop.release"
internal const val ATTACH = "terminal.attach"
internal val liveManagement = setOf(BROWSER, DESKTOP, RELEASE, ATTACH)
private val keyPattern = Regex("""[a-zA-Z0-9_-][a-zA-Z0-9_:.-]{0,190}""")
internal fun liveKey(value: Any?): String? = (value as? String)?.takeIf(keyPattern::matches)
internal fun JSONObject.list(key: String) = optJSONArray(key) ?: optJSONArray("items") ?: error("List unavailable")
internal fun JSONObject.publicLive() = !markedPrivate() &&
    listOf("hidden", "private", "isPrivate", "isHidden", "redacted", "isRedacted").all { isNull(it) || opt(it) == false } &&
    (isNull("visible") || opt("visible") == true)

internal fun JSONObject.verifyLive(agent: String): JSONObject {
    check(publicLive())
    check(isNull("agentId") || opt("agentId") == agent)
    check(opt("ok") != false && opt("success") != false && isNull("error"))
    return this
}

private fun JSONArray.publicRows(agent: String, key: (JSONObject) -> Any?): List<JSONObject> {
    check(length() <= 1000)
    val rows = (0 until length()).mapNotNull { optJSONObject(it) }
    // Disqualify ambiguous IDs before filtering private or other-agent rows.
    val counts = rows.groupingBy(key).eachCount()
    return rows.filter { counts[key(it)] == 1 && runCatching { it.verifyLive(agent) }.isSuccess }
}

internal sealed interface LiveTarget { val label: String }
internal data class LiveTab(
    val profile: String,
    val id: String,
    override val label: String,
    val site: String?,
    val revision: String,
) : LiveTarget

internal data class LiveDisplay(val kind: String, val id: String, override val label: String) : LiveTarget {
    fun request(): JSONObject {
        val source = obj("kind" to kind)
        when (kind) {
            "host" -> require(id.isEmpty())
            "node" -> source.put("nodeId", requireNotNull(liveKey(id)))
            "environment" -> source.put("environmentId", requireNotNull(liveKey(id)))
            else -> error("Unknown display")
        }
        return obj("source" to source, "control" to false)
    }
}

internal data class LiveShell(
    val id: String,
    override val label: String,
    val size: String?,
    val attached: Boolean?,
    val ended: Boolean,
    val owner: String?,
    val agentId: String?,
    val created: Long?,
) : LiveTarget {
    val available get() = !ended && attached == false && owner?.startsWith("agent:") != true
    fun stillSame(other: LiveShell) = available && other.available && id == other.id && owner == other.owner &&
        agentId == other.agentId && created == other.created
}

internal fun terminals(agent: String, data: JSONObject): List<LiveShell> {
    val rows = data.verifyLive(agent).list("sessions").publicRows(agent) { it.opt("sessionId") }
    return rows.mapIndexedNotNull { index, raw ->
        val id = liveKey(raw.opt("sessionId")) ?: return@mapIndexedNotNull null
        val owner = liveKey(raw.opt("owner"))
        if (!raw.isNull("owner") && owner == null) return@mapIndexedNotNull null
        if (owner != null && owner.startsWith("agent:") && owner.split(':').getOrNull(1) != agent) return@mapIndexedNotNull null
        val width = raw.optInt("cols")
        val height = raw.optInt("rows")
        val size = if (width in 1..2048 && height in 1..2048) "$width × $height" else null
        // Terminal titles can include a command or a private working directory.
        LiveShell(id, "Terminal " + (index + 1), size, raw.opt("attached") as? Boolean,
            raw.has("exited") && raw.opt("exited") != false, owner, raw.opt("agentId") as? String,
            (raw.opt("createdAtMs") as? Number)?.toLong())
    }
}

internal data class LiveBrowser(val active: String, val profiles: List<String>, val running: Boolean, val tabs: List<LiveTab>)

internal fun browserProfiles(rows: JSONArray): List<String> {
    check(rows.length() <= 256)
    return (0 until rows.length()).mapNotNull { index ->
        val item = rows.optJSONObject(index)
        val profile = if (item == null) rows.opt(index) else if (!item.publicLive()) null else item.opt("name") ?: item.opt("id")
        liveKey(profile)?.takeIf { it.length <= 128 && ':' !in it && display(it) == it }
    }.distinct()
}

internal fun liveTabs(agent: String, profile: String, data: JSONObject): List<LiveTab> {
    if (profile.isNotEmpty()) check(data.isNull("profile") || data.opt("profile") == profile)
    fun JSONObject.target() = liveKey(opt("targetId") ?: opt("id"))
    val rows = data.verifyLive(agent).list("tabs").publicRows(agent) { it.target() }
    return rows.mapNotNull { raw ->
        val id = raw.target() ?: return@mapNotNull null
        if (!raw.isNull("profile") && raw.opt("profile") != profile) return@mapNotNull null
        val url = raw.opt("url") as? String ?: return@mapNotNull null
        if (url.length !in 1..8192) return@mapNotNull null
        val host = siteName(url)
        if (host == null && url != "about:blank") return@mapNotNull null
        val title = if (raw.opt("title") != url) display(raw.opt("title") as? String, 160) else null
        LiveTab(profile, id, title ?: host ?: "New tab", host, digest(url))
    }
}

internal fun displays(agent: String, kind: String, data: JSONObject): List<LiveDisplay> {
    val workers = kind == "environment"
    require(workers || kind == "node")
    val key = if (workers) "id" else "nodeId"
    val rows = data.verifyLive(agent).list(if (workers) "environments" else "nodes").publicRows(agent) { it.opt(key) }
    return rows.mapIndexedNotNull { index, row ->
        if (workers && row.opt("type") != "worker") return@mapIndexedNotNull null
        val id = liveKey(row.opt(key)) ?: return@mapIndexedNotNull null
        if (row.opt("connected") == false) return@mapIndexedNotNull null
        val title = display(row.opt("displayName") as? String ?: row.opt("label") as? String, 100)
        LiveDisplay(kind, id, title ?: (if (workers) "Worker " else "Node ") + (index + 1))
    }
}
