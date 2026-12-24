package com.hqbot.android.services

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.URL
import java.util.Locale
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal const val MARKET_HOST = "hermes-agent.nousresearch.com"
internal const val COMPOSIO_HOST = "backend.composio.dev"
internal const val LOGO_HOST = "logos.composio.dev"

/** Direct calls are restricted to the two publishers used by HQ. Never send the
 * gateway address, search terms, account cookies or gateway bearer to the catalog. */
internal suspend fun <T> publisherRequest(
    host: String, path: String, method: String = "GET", key: String? = null, body: JSONObject? = null,
    read: (InputStream) -> T,
): T = withContext(Dispatchers.IO) {
    insist((host == MARKET_HOST && key == null && method == "GET" && body == null) ||
        (host == LOGO_HOST && key == null && method == "GET" && body == null &&
            path.startsWith("/api/") && simpleName(path.removePrefix("/api/"))) ||
        (host == COMPOSIO_HOST && !key.isNullOrBlank()))
    val url = URL("https://$host$path")
    insist(url.host == host && url.protocol == "https" && url.userInfo == null && url.port == -1 &&
        path.startsWith("/") && !path.startsWith("//") && !path.contains('\\') && url.ref == null)
    val connection = url.openConnection() as HttpsURLConnection
    try {
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.connectTimeout = 15000
        connection.readTimeout = 30000
        connection.requestMethod = method
        connection.setRequestProperty("Accept", when {
            host == LOGO_HOST -> "image/png,image/webp,image/svg+xml,image/jpeg"
            path.startsWith("/marketplace") -> "text/html"
            else -> "application/json"
        })
        connection.setRequestProperty("Cookie", "")
        if (key != null) connection.setRequestProperty("x-api-key", key)
        if (body != null) {
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            val bytes = body.toString().toByteArray(Charsets.UTF_8)
            try { connection.outputStream.use { it.write(bytes) } } finally { bytes.fill(0) }
        }
        val status = connection.responseCode
        if (status !in 200..299) {
            if (host == MARKET_HOST) problem("The public catalog is unavailable. Try again or browse the gateway’s Skills Hub.")
            problem(when (status) {
                401, 403 -> "Check the Composio project key and its permissions."
                404 -> "Composio couldn’t find that session or account."
                429 -> "Composio is busy. Wait a moment before trying again."
                else -> "Composio declined the request. Check your project before retrying."
            })
        }
        currentCoroutineContext().ensureActive()
        if (host == LOGO_HOST) insist(connection.contentType?.startsWith("image/", true) == true &&
            connection.contentLengthLong <= 262144L)
        connection.inputStream.use(read)
    } finally {
        connection.disconnect()
    }
}

internal fun InputStream.limitedBytes(limit: Int): ByteArray {
    val bytes = ByteArrayOutputStream()
    val block = ByteArray(16384)
    while (true) {
        val n = read(block)
        if (n < 0) break
        insist(bytes.size() + n <= limit, "The response was too large to load on this device.")
        bytes.write(block, 0, n)
    }
    return bytes.toByteArray()
}

internal fun InputStream.limitedText(limit: Int) = String(limitedBytes(limit), Charsets.UTF_8)

private val catalogWhitespace = Regex("\\s+")
internal fun catalogWords(query: String) = query.trim().lowercase(Locale.ROOT).split(catalogWhitespace)

internal enum class AddonKind(val title: String) { Skill("Skill"), Plugin("Plugin") }
internal data class Listing(
    val kind: AddonKind, val name: String, val identifier: String, val description: String,
    val category: String, val source: String, val tier: String, val author: String = "",
    val tags: List<String> = emptyList(), val needs: List<String> = emptyList(),
    val featured: Int = 0, val stars: Int = 0, val updated: String = "", val builtIn: Boolean = false,
    val listedInstalled: Boolean = false, val version: String = "",
) {
    fun score(query: String): Int = score(catalogWords(query))
    fun score(words: List<String>): Int {
        var total = 0
        for (word in words) {
            total += when {
                word.isEmpty() -> 1
                name.equals(word, true) -> 100
                name.startsWith(word, true) -> 60
                name.contains(word, true) -> 40
                tags.any { it.equals(word, true) } -> 25
                author.contains(word, true) || source.contains(word, true) -> 20
                category.contains(word, true) || tags.any { it.contains(word, true) } -> 12
                description.contains(word, true) || identifier.contains(word, true) -> 5
                else -> return 0
            }
        }
        return total
    }
}

internal fun pluginOrigin(input: String): String? {
    val path = input.trim().replaceFirst(Regex("^https://github\\.com/", RegexOption.IGNORE_CASE), "").trimEnd('/')
    val parts = path.split('/')
    return path.takeIf { input.length <= 512 && parts.size >= 2 &&
        parts.all { part -> Regex("[a-zA-Z0-9_][\\w.-]{0,120}").matches(part) } }
}

internal object PublicCatalog {
    private val official = setOf("built-in", "bundled", "optional", "official")
    private val sources = official + setOf("NVIDIA", "OpenAI", "HuggingFace", "Anthropic")
    private val cache = mutableMapOf<AddonKind, Pair<Long, List<Listing>>>()
    private val lock = Mutex()

    fun parse(value: JSONObject, kind: AddonKind): Listing? {
        val name = value.id("name").takeIf { it.length in 1..180 && publicText(it) == it } ?: return null
        val plugin = kind == AddonKind.Plugin
        val source = if (plugin) {
            val repo = httpsLink(value.raw("repo")) ?: return null
            if (repo.rawQuery != null || repo.rawFragment != null || !botId(name)) return null
            repo.toASCIIString()
        } else value.id("source").takeIf { it in sources } ?: return null
        val identifier = if (plugin) name else value.id("installIdentifier").ifEmpty { value.id("identifier") }
        if (identifier.isEmpty() || identifier.startsWith("-") || identifier.split('/').any { it == ".." } ||
            masked(identifier) != identifier) return null
        val tier = when {
            !plugin -> if (source in official) "Official" else "Community"
            value.raw("tier") == "official" -> "Official"
            value.raw("tier") in listOf("verified", "certified") -> "Certified"
            else -> "Community"
        }
        val caps = value.nested("capabilities")
        val version = value.text("requiresHermes")
        return Listing(
            kind, name, identifier, value.text("description", 4000),
            value.text("categoryLabel").ifEmpty { human(value.text("category")).ifEmpty { "Other" } },
            source, tier, value.text(if (plugin) "maintainer" else "author"),
            if (plugin) caps.labels("providesTools").take(60) else value.labels("tags").take(60),
            caps.labels("requiresEnv").take(60) + value.labels("platforms").take(20) +
                listOfNotNull(version.takeIf { it.isNotBlank() }?.let { "Hermes $it" }),
            value.count("featured") ?: 0, value.count("stars") ?: 0,
            value.text("updatedAt").ifEmpty { value.text("addedAt") }, source in listOf("built-in", "bundled"),
            version = value.text("version"),
        )
    }

    // Descriptions can contain literal braces and quoted code snippets.
    private fun endOfRecord(text: String, start: Int): Int {
        var depth = 0
        var quoted = false
        var escaped = false
        for (i in start until minOf(start + 64000, text.length)) {
            val c = text[i]
            if (quoted) {
                if (escaped) escaped = false else if (c == '\\') escaped = true else if (c == '"') quoted = false
            } else when (c) {
                '"' -> quoted = true
                '{' -> if (++depth > 32) return -1
                '}' -> if (--depth == 0) return i
            }
        }
        return -1
    }

    /** Parse the serialized string chunks as data. Never evaluate page scripts. */
    fun skillsInPage(html: String): List<Listing> {
        val opener = "self.__next_f.push([1,"
        val stream = StringBuilder()
        var at = 0
        while (at < html.length) {
            val i = html.indexOf(opener, at)
            if (i < 0) break
            val start = i + opener.length
            var end = start + 1
            if (html.getOrNull(start) != '"') { at = start; continue }
            while (end < html.length && html[end] != '"') end += if (html[end] == '\\') 2 else 1
            if (end < html.length && html.startsWith("])", end + 1)) {
                val chunk = runCatching { JSONArray("[" + html.substring(start, end + 1) + "]").getString(0) }.getOrNull()
                if (chunk != null) stream.append(chunk)
            }
            at = end + 1
        }
        val text = if (stream.isEmpty()) html else stream.toString()
        val rows = linkedMapOf<String, Listing>()
        at = 0
        while (at < text.length && rows.size < 20000) {
            val start = text.indexOf("{\"name\":", at)
            if (start < 0) break
            val end = endOfRecord(text, start)
            if (end >= 0) {
                val raw = text.substring(start, end + 1)
                if (raw.contains("\"installIdentifier\"")) {
                    val item = runCatching { parse(JSONObject(raw), AddonKind.Skill) }.getOrNull()
                    if (item != null) {
                        rows.putIfAbsent(item.identifier, item)
                        at = end + 1
                        continue
                    }
                }
            }
            at = start + 8
        }
        return rows.values.toList()
    }

    /** The fallback skills.json can be tens of MB. Consume one object at a time. */
    fun readArray(input: InputStream, kind: AddonKind, ceiling: Long): List<Listing> {
        val reader = input.bufferedReader(Charsets.UTF_8)
        val rows = linkedMapOf<String, Listing>()
        val buf = StringBuilder()
        var depth = 0
        var string = false
        var escaped = false
        var count = 0L
        var array = false
        while (true) {
            val next = reader.read()
            if (next == -1) break
            insist(++count <= ceiling)
            val c = next.toChar()
            if (!array) {
                if (c.isWhitespace()) continue
                insist(c == '[')
                array = true
                continue
            }
            if (!string && depth == 0 && c == ']') return rows.values.toList()
            if (depth > 0 || c == '{') {
                if (buf.length < 262144) buf.append(c)
                if (string) {
                    if (escaped) escaped = false else if (c == '\\') escaped = true else if (c == '"') string = false
                } else when (c) {
                    '"' -> string = true
                    '{' -> depth++
                    '}' -> {
                        depth--
                        if (depth == 0) {
                            if (buf.length < 262144) {
                                runCatching { parse(JSONObject(buf.toString()), kind) }.getOrNull()?.let {
                                    rows.putIfAbsent(it.identifier, it)
                                }
                            }
                            buf.setLength(0)
                            if (rows.size == 20000) return rows.values.toList()
                        }
                    }
                }
            }
        }
        problem("The published catalog was incomplete. Try again.")
    }

    suspend fun catalog(kind: AddonKind, force: Boolean = false): List<Listing> = lock.withLock {
        val previous = cache[kind]
        if (!force && previous != null && System.currentTimeMillis() - previous.first in 0L..21600000L) return previous.second
        val page = if (kind == AddonKind.Skill) optionalRead {
            publisherRequest(MARKET_HOST, "/marketplace?kind=skills") { skillsInPage(it.limitedText(8 * 1024 * 1024)) }
        } else null
        val entries = if (!page.isNullOrEmpty()) page else {
            val plugins = kind == AddonKind.Plugin
            publisherRequest(MARKET_HOST, if (plugins) "/docs/api/plugins.json" else "/docs/api/skills.json") {
                readArray(it, kind, (if (plugins) 16L else 96L) * 1024 * 1024)
            }
        }
        insist(entries.isNotEmpty(), "The public catalog didn’t return any listings.")
        cache[kind] = System.currentTimeMillis() to entries
        entries
    }
}

internal data class PluginReview(
    val sha: String, val hash: String?, val permissions: List<String>, val warnings: List<String>,
) {
    fun install(source: String, catalog: Boolean): JSONObject = obj(
        "action" to "install", (if (catalog) "catalog_name" else "identifier") to source,
        "enable" to true, "inspected_sha" to sha,
        "capability_consent" to hash?.let { obj("sha" to sha, "hash" to it) },
    )

    companion object {
        fun read(value: JSONObject): PluginReview {
            val sha = value.id("sha")
            insist(value.flag("ok") && value.flag("agent") && !value.flag("insecure") &&
                !value.flag("scan_blocked") && Regex("[0-9a-fA-F]{40,64}").matches(sha),
                "Hermes couldn’t verify a Bot plugin at this source. Check the source or update Hermes.")
            val disclosure = value.nested("capabilities")
            val names = disclosure.strings("declared")
            val hash = disclosure.id("hash").ifEmpty { null }
            insist(names.isEmpty() || hash != null, "Hermes didn’t bind these permissions to a revision.")
            val words = disclosure.nested("descriptions")
            return PluginReview(sha, hash, names.map { details(publicText(it), words.text(it)) }, value.labels("warnings"))
        }
    }
}

internal data class Skill(
    val name: String, val description: String, val category: String, val enabled: Boolean, val locked: Boolean?,
    val usage: Int?, val provenance: String, val editable: Boolean,
)
internal suspend fun ServiceGateway.skills(): List<Skill> {
    val result = request("/api/skills")
    return result.rows(if (result.has("items")) "items" else "skills", true).mapNotNull { row ->
        val name = row.id("name").takeIf { it.isNotEmpty() && publicText(it, 1024) == it } ?: return@mapNotNull null
        Skill(name, row.text("description", 2500), row.text("category"), row.flag("enabled", true), row.opt("locked") as? Boolean,
            row.count("usage")?.coerceAtLeast(0), row.text("provenance"),
            result.editable() && !row.flag("managed") && !row.flag("read_only") && !row.flag("readonly"))
    }
}
internal suspend fun ServiceGateway.hubSkills(search: String): List<Listing> {
    val official = search.isBlank()
    val data = request(if (official) "/api/skills/hub/official" else "/api/skills/hub/search?q=${encoded(search.trim())}&limit=20")
    return data.rows(if (official) "skills" else "results", true).mapNotNull { row ->
        val name = row.id("name")
        val identifier = row.id("identifier")
        if (name.isEmpty() || identifier.isEmpty() || identifier.startsWith("-") || masked(identifier) != identifier ||
            publicText(name) != name) return@mapNotNull null
        Listing(AddonKind.Skill, name, identifier, row.text("description", 2500), row.text("category").ifEmpty { "Skills Hub" },
            row.text("repo").ifEmpty { row.text("source").ifEmpty { "Hermes" } },
            if (official) "Official" else human(row.text("trust_level")).ifEmpty { "Community" },
            listedInstalled = row.flag("installed") || data.nested("installed").has(identifier))
    }.distinctBy { it.identifier }
}
