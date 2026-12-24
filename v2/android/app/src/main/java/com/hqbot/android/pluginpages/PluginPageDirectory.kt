package com.hqbot.android.pluginpages

import com.hqbot.android.HqApi
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

enum class PluginPagePreview { DATA, DOCUMENT, UNSUPPORTED }

/** Use destination for an Android pin or a search hit. rowId is the unscoped iOS More alias only. */
@ConsistentCopyVisibility
data class PluginPageLink internal constructor(
    val destination: String,
    val profile: String,
    val bot: String,
    val plugin: String,
    val pageKey: String,
    val title: String,
    val description: String,
    val icon: String,
    val version: String,
    val preview: PluginPagePreview,
) {
    val rowId: String get() = "plugin-page.$plugin"

    internal fun matches(words: List<String>): Boolean {
        val fields = listOf(title, plugin, pageKey, description, bot, "@$profile", "plugin pages dashboard")
        return words.all { word -> fields.any { it.contains(word, ignoreCase = true) } }
    }
}

/** One row per installed dashboard, with only its visible owners in roster order. */
@ConsistentCopyVisibility
data class PluginPageGroup internal constructor(
    val primary: PluginPageLink,
    val owners: List<PluginPageLink>,
)

enum class PluginPageIssue {
    UNAVAILABLE, FAILED, TIMEOUT, INVALID, CONFLICT, CHANGED, UNSUPPORTED, TOO_LARGE,
}

class PluginPageDirectory internal constructor(
    internal val scope: PageScope,
    internal val manifests: List<PageManifest>,
    val issues: Map<String, PluginPageIssue> = emptyMap(),
    val problem: PluginPageIssue? = null,
) {
    val pages: List<PluginPageLink> = manifests.map { it.link }
    val more: List<PluginPageGroup> = groups(pages)

    private fun groups(matches: List<PluginPageLink>): List<PluginPageGroup> =
        matches.groupBy { it.plugin }.values.map { links ->
            PluginPageGroup(links.firstOrNull { it.profile == scope.selected } ?: links.first(), links)
        }.sortedWith(compareBy({ it.primary.title.lowercase(Locale.ROOT) }, { it.primary.plugin }))

    /** Search keeps per-Bot results separate, even when two titles are identical. */
    fun search(query: String): List<PluginPageLink> {
        val words = query.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }
        return pages.filter { it.matches(words) }
            .sortedWith(compareBy({ it.title.lowercase(Locale.ROOT) }, { it.plugin }))
    }

    fun filteredMore(query: String): List<PluginPageGroup> =
        if (query.isBlank()) more else groups(search(query))

    /** Resolve only against a newly discovered directory for the current connection. */
    fun resolve(destination: String): PluginPageLink? = pages.singleOrNull { it.destination == destination }

    /** For an existing More / Favorites alias, the host must also supply the intended Bot. */
    fun forRow(profile: String, rowId: String): PluginPageLink? =
        pages.singleOrNull { it.profile == profile && it.rowId == rowId }

    fun isCurrent(api: HqApi): Boolean = scope == api.pageScope()

    /** Never copy document text, labels or a plugin-supplied prompt into a chat. */
    internal fun questionFor(destination: String): String? {
        val link = resolve(destination) ?: return null
        if (link.profile != scope.selected || link.preview == PluginPagePreview.UNSUPPORTED) return null
        return "What should I know about the ${link.plugin} page for @${link.profile}?"
    }
}

private val namePattern = Regex("[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}")
private val profilePattern = Regex("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}")
private val destinationPattern = Regex("""plugin-page\.v1\.[0-9a-f]{64}\.[0-9a-f]{64}""")

/** Routing predicate only. Never use a destination as a URL or as authorization. */
fun isPluginPageDestination(value: String): Boolean = destinationPattern.matches(value)

private fun fingerprint(vararg fields: String): String {
    val digest = MessageDigest.getInstance("SHA-256")
    for (field in fields) {
        val bytes = field.toByteArray(Charsets.UTF_8)
        digest.update(ByteBuffer.allocate(4).putInt(bytes.size).array())
        digest.update(bytes)
    }
    val hex = "0123456789abcdef"
    return buildString {
        for (b in digest.digest()) {
            append(hex[(b.toInt() and 0xff) ushr 4])
            append(hex[b.toInt() and 15])
        }
    }
}

internal data class PageScope(
    val account: String,
    val selected: String,
    val roster: List<String>,
    val demo: Boolean,
) {
    val profiles: List<String> = (if (demo) roster.filter { it in SamplePages.bots } else roster)
        .filter { profilePattern.matches(it) && it != "all" }
        .distinct().sortedBy { it != "default" }

    fun bot(profile: String): String = if (demo) SamplePages.bots.getValue(profile) else "@$profile"

    // Neither the gateway ID nor a plugin-supplied path or label goes into host navigation storage.
    private val prefixes by lazy {
        profiles.associateWith { profile ->
            "plugin-page.v1." + fingerprint(account, demo.toString(), profile) + "."
        }
    }

    fun destination(profile: String, name: String, pageKey: String): String =
        prefixes.getValue(profile) + fingerprint(name, pageKey)

    fun owns(destination: String): Boolean = isPluginPageDestination(destination) &&
        prefixes.values.any { destination.startsWith(it) }

    fun profileOf(destination: String): String? =
        prefixes.entries.firstOrNull { destination.startsWith(it.value) }?.key
}

internal fun HqApi.pageScope() = PageScope(accountId, profile, profiles.toList(), demo)

internal data class PageManifest(
    val link: PluginPageLink,
    val entry: String,
    val hasApi: Boolean,
    val revision: String,
    val css: String = "",
) {
    val dashboard get() = entry.substringAfterLast('.').lowercase(Locale.ROOT) in setOf("js", "mjs")
    val folder get() = "/dashboard-plugins/" + (if (link.profile == "default") "" else "@${link.profile}/") + link.plugin + "/"
}

internal class PageProblem(val issue: PluginPageIssue) : Exception()
internal fun invalid(): Nothing = throw PageProblem(PluginPageIssue.INVALID)

internal fun decodeText(bytes: ByteArray, limit: Int): String {
    if (bytes.size > limit) throw PageProblem(PluginPageIssue.TOO_LARGE)
    val text = try {
        Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString().removePrefix("\uFEFF")
    } catch (_: java.nio.charset.CharacterCodingException) {
        invalid()
    }
    if ('\u0000' in text) invalid()
    return text
}

internal fun JSONObject.stringField(key: String): String? = opt(key) as? String

/** Optional scope echoes may narrow a response. They may never retarget it. */
internal fun JSONObject.checkScope(scope: PageScope, profile: String, plugin: String? = null, pageKey: String? = null) {
    // "bot" in Field Notes is a display label. Only identifier fields can assert ownership.
    for (key in keys()) {
        val expected = when (key.lowercase(Locale.ROOT)) {
            "profile", "profile_id", "profile_name", "profileid", "profilename", "bot_id", "botid" -> profile
            "account_id", "accountid" -> scope.account
            "plugin", "plugin_name", "pluginname" -> plugin
            "page_key", "pagekey", "tab_path", "tabpath" -> pageKey
            else -> null
        }
        if (expected != null && stringField(key) != expected) invalid()
    }
}

internal fun JSONObject.checkReply() {
    if (opt("supported") == false || opt("available") == false || stringField("detail") == "Not Found") {
        throw PageProblem(PluginPageIssue.UNAVAILABLE)
    }
    if ((has("ok") && opt("ok") != true) || !isNull("error") || !isNull("detail")) invalid()
}

private fun safePath(path: String): Boolean =
    path.length in 1..512 && path.split('/').all(namePattern::matches)

private val documentEntries = setOf("html", "htm", "txt", "md", "markdown")

private fun manifest(row: JSONObject, scope: PageScope, profile: String): PageManifest? {
    row.checkScope(scope, profile)
    if (!row.isNull("error") || (row.has("ok") && row.opt("ok") != true)) invalid()
    val name = row.stringField("name") ?: return null
    // Kanban is native and GBrain has its own permanent W53 route.
    if (!namePattern.matches(name) || name == "kanban" || name == "hermes-hq-gbrain") return null
    if ((row.has("enabled") && row.opt("enabled") != true) ||
        (row.has("status") && row.stringField("status") != "enabled") ||
        (row.has("supported") && row.opt("supported") != true) ||
        (row.has("available") && row.opt("available") != true)
    ) return null
    val tab = row.optJSONObject("tab") ?: return null
    if ((!tab.isNull("hidden") && tab.opt("hidden") != false) ||
        (!tab.isNull("override") && tab.opt("override") != false)
    ) return null
    val path = tab.stringField("path")?.removePrefix("/") ?: return null
    if (!safePath(path)) return null
    val pageKey = "/$path"
    row.checkScope(scope, profile, name, pageKey)
    tab.checkScope(scope, profile, name, pageKey)
    val entry = row.stringField("entry") ?: return null
    val extension = entry.substringAfterLast('.', "").lowercase(Locale.ROOT)
    if (!safePath(entry) || (extension !in documentEntries && extension != "js" && extension != "mjs")) return null
    val css = if (row.isNull("css")) "" else row.stringField("css") ?: return null
    if (css.isNotEmpty() && (!safePath(css) || !css.endsWith(".css"))) return null
    if (!row.isNull("has_api") && row.opt("has_api") !is Boolean) return null
    val api = row.opt("has_api") == true
    val preview = when {
        extension in documentEntries -> PluginPagePreview.DOCUMENT
        api && nativeEndpoint(name, pageKey) != null -> PluginPagePreview.DATA
        else -> PluginPagePreview.UNSUPPORTED
    }
    val source = if (row.isNull("source")) "" else row.stringField("source") ?: return null
    val title = visibleText(row.stringField("label"), 200).ifBlank {
        name.split('-', '_').joinToString(" ") { part -> part.replaceFirstChar { it.titlecase() } }
            .trim().ifBlank { name }
    }
    val link = PluginPageLink(
        scope.destination(profile, name, pageKey), profile, scope.bot(profile), name, pageKey,
        title, visibleText(row.stringField("description"), 500),
        row.stringField("icon")?.takeIf(namePattern::matches).orEmpty(),
        visibleText(row.stringField("version"), 80), preview,
    )
    // Pins survive an in-place update. An already visible row must be refreshed before opening a changed copy.
    return PageManifest(link, entry, api, fingerprint(entry, css, source, api.toString(), tab.getString("path"),
        row.stringField("version").orEmpty(), row.stringField("label").orEmpty(), row.stringField("description").orEmpty()), css)
}

internal fun checkPageJson(text: String) {
    // JSONTokener is recursive on Android. Keep a malformed reply from exhausting the parser's stack.
    var depth = 0
    var quoted = false
    var escape = false
    for (c in text) {
        when {
            escape -> escape = false
            quoted && c == '\\' -> escape = true
            c == '"' -> quoted = !quoted
            !quoted && (c == '[' || c == '{') -> if (++depth > 32) invalid()
            !quoted && (c == ']' || c == '}') -> if (--depth < 0) invalid()
            !quoted && (c == '\'' || c == '/' || c == '#') -> invalid()
        }
    }
    if (quoted || depth != 0) invalid()
}

/** Hermes sends a bare array. The desktop adapter also wraps it as items or plugins. */
internal fun readManifest(bytes: ByteArray, scope: PageScope, profile: String): List<PageManifest> {
    if (profile !in scope.profiles) invalid()
    val text = decodeText(bytes, 2 * 1024 * 1024)
    checkPageJson(text)
    val rows = try {
        val parser = JSONTokener(text)
        val root = parser.nextValue()
        if (parser.nextClean() != '\u0000') invalid()
        when (root) {
            is JSONArray -> root
            is JSONObject -> {
                root.checkScope(scope, profile)
                root.checkReply()
                if (root.has("items") == root.has("plugins")) invalid()
                root.optJSONArray("items") ?: root.optJSONArray("plugins") ?: invalid()
            }
            else -> invalid()
        }
    } catch (_: org.json.JSONException) {
        invalid()
    }
    if (rows.length() > 512) throw PageProblem(PluginPageIssue.TOO_LARGE)
    val seen = mutableSetOf<String>()
    return buildList {
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: invalid()
            val page = manifest(row, scope, profile) ?: continue
            if (!seen.add(page.link.plugin)) throw PageProblem(PluginPageIssue.CONFLICT)
            add(page)
        }
    }
}
