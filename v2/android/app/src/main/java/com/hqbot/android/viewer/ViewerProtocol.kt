package com.hqbot.android.viewer

import java.net.URI
import java.util.Base64
import kotlin.math.roundToInt
import org.json.JSONObject

// The only request targets in the viewer. The gateway owns the transport and all credentials.
internal enum class BrowserPlugin(val root: String) {
    HQ("/api/plugins/hermes-hq-browser"),
    Legacy("/api/plugins/dispatch-browser");

    val health get() = "$root/health"
    val activity get() = "$root/activity"

    fun watch(id: String): String {
        require(validBrowserId(id))
        return "$root/sessions/$id/watch"
    }
}

internal const val DISPLAY_PATH = "/api/display/ws"
internal const val SCREEN_HEALTH = "/api/plugins/hermes-hq-screen/health"
internal const val LEGACY_SCREEN_HEALTH = "/api/plugins/dispatch-screen/health"
internal const val ACTIVITY_LIMIT = 256_000
internal const val IMAGE_LIMIT = 4 * 1024 * 1024
internal const val WATCH_LIMIT = IMAGE_LIMIT + 4096

private val profilePattern = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
private val browserPattern = Regex("[a-f0-9]{24}")
private val hashPattern = Regex("[a-f0-9]{12}")
internal fun validProfile(name: String) = profilePattern.matches(name)
internal fun validBrowserId(id: String) = browserPattern.matches(id)
internal fun validViewerHash(hash: String) = hashPattern.matches(hash)

// Avoid optString / optBoolean / optLong coercion on grants, names and version fields.
private fun JSONObject.word(key: String) = opt(key) as? String
private fun JSONObject.number(key: String) = (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() }
private fun JSONObject.integer(key: String): Long? {
    val n = number(key) ?: return null
    return n.takeIf { it >= 0 && it < 9e15 && it % 1.0 == 0.0 }?.toLong()
}

private fun JSONObject.flag(key: String) = opt(key) as? Boolean == true
private fun JSONObject.withValue(key: String) = has(key) && !isNull(key)
private fun JSONObject.listed(key: String): Boolean {
    if (!withValue(key)) return false
    val array = optJSONArray(key)
    return if (array != null) array.length() > 0 else word(key)?.isNotBlank() ?: true
}

internal class ViewerProblem(val detail: String) : Exception(detail)
internal fun invalidFrame(): Nothing = throw ViewerProblem("The gateway sent an unreadable picture. Try viewing again.")

internal enum class BrowserSetup { Ready, Missing, Update, Incompatible }

internal fun browserSetup(health: JSONObject): BrowserSetup = when {
    health.integer("protocol") == 3L && health.flag("installed") &&
        health.optJSONObject("features")?.flag("control") == true -> BrowserSetup.Ready
    health.integer("protocol") == 3L && health.listed("drift") && !health.listed("missing") ->
        BrowserSetup.Incompatible
    !health.withValue("protocol") && !health.flag("installed") -> BrowserSetup.Missing
    else -> BrowserSetup.Update
}

// Show the site only. Never turn a page URL into a request target or include it in a draft.
internal fun siteName(url: String?): String? {
    if (url.isNullOrBlank() || url.length > 4096) return null
    val uri = runCatching { URI(url) }.getOrNull() ?: return null
    val scheme = uri.scheme?.lowercase() ?: return null
    if ((scheme != "http" && scheme != "https") || uri.rawUserInfo != null) return null
    return uri.host?.removePrefix("www.")?.takeIf { it.isNotBlank() && it.length <= 253 }
}

internal data class BrowserRow(
    val id: String,
    val site: String?,
    val thisChat: Boolean,
    val active: Boolean,
    val asking: Boolean = false,
    val lastUsed: Double = 0.0,
)

internal fun browserRows(
    packet: JSONObject,
    profile: String,
    sessionId: String,
    now: Double = System.currentTimeMillis() / 1000.0,
): List<BrowserRow> {
    val entries = packet.optJSONArray("browsers")
    if (entries == null || packet.word("schema") != "dispatch-browser.list.v3") {
        throw ViewerProblem("This browser list needs a compatible version of Hermes HQ Browser.")
    }
    val rows = mutableListOf<BrowserRow>()
    val seen = mutableSetOf<String>()
    for (i in 0 until minOf(64, entries.length())) {
        val item = entries.optJSONObject(i) ?: continue
        val id = item.word("id") ?: continue
        if (item.word("profile") != profile || !validBrowserId(id) || !seen.add(id)) continue
        val history = item.optJSONArray("session_ids")
        val matches = sessionId.isNotBlank() && (
            item.word("session_id") == sessionId || history != null &&
                (maxOf(0, history.length() - 16) until history.length()).any { history.opt(it) == sessionId }
            )
        val at = item.number("agent_at") ?: 0.0
        val active = item.opt("active") as? Boolean
            ?: ((item.number("busy") ?: 0.0) > 0 || at > 0 && now - at < 90)
        rows += BrowserRow(id, siteName(item.word("url")), matches, active, !item.word("ask").isNullOrBlank(), at)
    }
    return rows.sortedWith(compareByDescending<BrowserRow> { it.thisChat }.thenByDescending { it.lastUsed })
}

internal data class BrowserTab(val id: String, val label: String)
internal enum class Holder { Bot, Waiting, Person }

internal data class WatchState(
    val tabs: List<BrowserTab>,
    val tab: String?,
    val follow: Boolean,
    val holder: Holder,
    val mine: Boolean,
    val epoch: Long?,
    val inputBlocked: Boolean,
    val asking: Boolean,
    val focus: String? = null,
    val dialog: WatchPageBox? = null,
) {
    val held get() = mine && holder == Holder.Person && epoch != null
    val usableTab get() = tab != null && tabs.any { it.id == tab }
    val canRequest get() = !mine && holder == Holder.Bot && !inputBlocked && usableTab
}

internal fun watchState(packet: JSONObject): WatchState {
    val grant = packet.optJSONObject("control") ?: invalidFrame()
    val holder = when (grant.word("state")) {
        "bot" -> Holder.Bot
        "waiting" -> Holder.Waiting
        "person" -> Holder.Person
        else -> invalidFrame()
    }
    val epoch = grant.integer("epoch")
    if (grant.withValue("epoch") && epoch == null) invalidFrame()
    val list = packet.optJSONArray("tabs") ?: invalidFrame()
    val tabs = buildList<BrowserTab> {
        for (i in 0 until minOf(64, list.length())) {
            val item = list.optJSONObject(i) ?: continue
            val id = item.word("id")?.takeIf { it.length in 1..256 } ?: continue
            if (any { it.id == id }) continue
            val title = item.word("title")?.trim()?.take(96)?.filterNot { it.isISOControl() }
            add(BrowserTab(id, title?.takeIf { it.isNotBlank() } ?: siteName(item.word("url")) ?: "Untitled tab"))
        }
    }
    val tab = packet.word("tab")?.takeIf { it.isNotBlank() }
    if (tab != null && tab.length > 256) invalidFrame()
    val field = packet.optJSONObject("field")
    val dialog = packet.optJSONObject("dialog")?.let(WatchPageBox::parse)
    val blocked = packet.withValue("dialog") && dialog == null ||
        packet.withValue("field") && field == null ||
        field != null && listOf("focus", "under").any { key ->
            field.withValue(key) && field.word(key) !in editableKinds
        }
    return WatchState(
        tabs, tab, packet.opt("follow") != false, holder, grant.flag("mine"), epoch, blocked,
        !packet.word("ask").isNullOrBlank(), field?.word("focus"), dialog,
    )
}

internal class WatchFrame(
    val seq: Long,
    val tab: String?,
    val epoch: Long?,
    val width: Int,
    val height: Int,
    private val data: String,
) {
    fun matches(state: WatchState) = (tab == null || tab == state.tab) && (epoch == null || epoch == state.epoch)

    fun jpeg(): ByteArray {
        val bytes = Base64.getDecoder().decode(data.substring(IMAGE_PREFIX.length))
        if (bytes.size <= 4) invalidFrame()
        return bytes
    }

    companion object {
        private const val IMAGE_PREFIX = "data:image/jpeg;base64,"
        fun parse(packet: JSONObject): WatchFrame {
            val seq = packet.integer("seq")?.takeIf { it > 0 } ?: invalidFrame()
            fun dimension(name: String) = packet.number(name)?.takeIf { it in 1.0..8192.0 }?.roundToInt() ?: invalidFrame()
            val image = packet.word("image") ?: invalidFrame()
            if (image.length > IMAGE_LIMIT || !image.startsWith("$IMAGE_PREFIX/9j/")) invalidFrame()
            val epoch = packet.integer("epoch")
            if (packet.withValue("epoch") && epoch == null) invalidFrame()
            val tab = packet.word("tab")?.takeIf { it.isNotEmpty() }
            if (tab != null && tab.length > 256 || packet.withValue("tab") && packet.word("tab") == null) invalidFrame()
            return WatchFrame(seq, tab, epoch, dimension("width"), dimension("height"), image)
        }
    }
}

internal data class ViewSize(val width: Int, val height: Int, val scale: Double) {
    fun json(): JSONObject = type("view").put("width", width).put("height", height).put("scale", scale)

    companion object {
        fun forStage(widthPx: Int, heightPx: Int, density: Float, zoom: Float): ViewSize {
            val unit = density.takeIf { it.isFinite() && it > 0 } ?: 1f
            val factor = zoom.takeIf { it.isFinite() }?.coerceIn(1f, 4f) ?: 1f
            fun side(px: Int) = (px / unit * factor).coerceIn(64f, 2048f).roundToInt()
            return ViewSize(side(widthPx), side(heightPx), unit.coerceIn(1f, 3f).toDouble())
        }
    }
}

internal fun type(value: String) = JSONObject().put("type", value)

internal data class ScreenLease(val human: Boolean, val hash: String?, val epoch: Long) {
    fun ours(expected: String?) = human && expected != null && hash == expected && validViewerHash(expected)
}

internal fun screenLease(packet: JSONObject): ScreenLease? {
    val value = packet.optJSONObject("lease") ?: return null
    val human = when (value.word("holder")) {
        "agent" -> false
        "human" -> true
        else -> return null
    }
    val hash = value.word("viewer_hash")?.takeIf(::validViewerHash)
    return ScreenLease(human, hash, value.integer("epoch") ?: return null)
}

internal data class ScreenStatus(
    val mac: Boolean,
    val label: String,
    val lease: ScreenLease?,
    val profileKey: String?,
    val inputNotice: String? = null,
)

internal fun screenStatus(packet: JSONObject, profile: String): ScreenStatus {
    if (packet.withValue("profile") && packet.word("profile") != profile) {
        throw ViewerProblem("The gateway returned a different Bot. Choose the Bot again.")
    }
    if (!packet.flag("supported")) throw ViewerProblem("This gateway doesn’t offer a live screen for this Bot.")
    if (!packet.flag("installed") || packet.listed("missing")) {
        throw ViewerProblem("Screen sharing isn’t set up on this gateway. Finish setup there, then check again.")
    }
    if (packet.listed("blocker")) throw ViewerProblem("Screen sharing is blocked. Check sharing on the gateway computer.")
    if (!packet.flag("running")) throw ViewerProblem("The screen is off. Start sharing on the gateway computer, then check again.")
    val mac = packet.word("display") == "This Mac"
    val geometry = packet.word("geometry")?.takeIf { Regex("[1-9][0-9]{0,4}x[1-9][0-9]{0,4}").matches(it) }
    val label = if (mac) "Shared Mac screen" else "Bot desktop"
    return ScreenStatus(mac, label + (geometry?.let { " · " + it.replace('x', '×') } ?: ""), screenLease(packet), packet.word("profile_key"))
}

// The Mac plugin separately reports sharing permission, input permission and protected entry.
internal fun macInputNotice(health: JSONObject): String? {
    val helper = health.optJSONObject("helper")
    val permission = helper?.optJSONObject("tcc")
    if (!health.flag("installed") || health.word("platform") != "darwin" || !health.flag("enabled") ||
        !health.flag("ok") || health.listed("drift") || health.listed("blocker") ||
        helper == null || !helper.flag("ok") || permission == null || !permission.flag("screen")
    ) throw ViewerProblem("Check Hermes HQ Screen and Screen Recording permission on the Mac.")
    if (helper.withValue("running") && !helper.flag("running")) {
        throw ViewerProblem("Hermes HQ Screen isn’t running on this Mac.")
    }
    if (helper.flag("paused") || helper.flag("locked") || helper.listed("capture_error")) {
        throw ViewerProblem("Sharing is paused or the Mac is locked. Resume sharing on the Mac first.")
    }
    return when {
        helper.flag("secure_input") -> "Protected input is active on the Mac."
        !health.flag("control") -> "The Mac allows viewing only."
        !permission.flag("events") -> "Control needs Accessibility permission on the Mac."
        else -> null
    }
}
