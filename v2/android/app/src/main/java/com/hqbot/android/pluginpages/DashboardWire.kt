package com.hqbot.android.pluginpages

import com.hqbot.android.HqApi
import java.net.URI
import java.net.URLDecoder
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

private const val REQUEST_LIMIT = 24 * 1024
private const val RESPONSE_LIMIT = 2 * 1024 * 1024
private val identifier = Regex("[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}")
private val fields = Regex("[a-zA-Z0-9_.-]{1,80}")
private val selectors = setOf("profile", "profileid", "profilename", "botid", "accountid", "gatewayid")
private fun String.field() = lowercase(Locale.ROOT).replace("-", "").replace("_", "")
private fun String.unsafe() = any { it.isISOControl() || it == '\\' || it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' }
private fun String.unescape() = URLDecoder.decode(this, "UTF-8")

/** The Android client supplies profile itself via endpoint(). No URL, headers or access
 * token from the plugin can select a different service, account or Bot. */
internal fun PageManifest.apiTarget(raw: String): String? = runCatching {
    require(hasApi && identifier.matches(link.plugin) && raw.length in 1..8191 && !raw.unsafe())
    val input = URI(raw)
    require(!input.isAbsolute && input.rawAuthority == null && input.rawFragment == null && !raw.startsWith("//"))
    val prefix = "/api/plugins/${link.plugin}"
    val path = input.rawPath
    require(path == prefix || path.startsWith("$prefix/"))
    val components = path.removeSuffix("/").removePrefix("/").split("/")
    for (component in components) {
        val decoded = component.unescape()
        require(decoded.isNotEmpty() && decoded !in setOf(".", "..") && !decoded.unsafe())
        require(decoded.none { it in "/%?#;" })
    }
    val parameters = input.rawQuery.orEmpty().split('&').filter(String::isNotEmpty).mapNotNull { part ->
        val name = part.substringBefore('=').unescape()
        require(fields.matches(name) && ';' !in part && !part.unescape().unsafe())
        when (name.field()) {
            "profile" -> null
            in selectors -> error("The page cannot change its owner")
            else -> part
        }
    }
    path + if (parameters.isEmpty()) "" else parameters.joinToString("&", prefix = "?")
}.getOrNull()

private fun validateFields(value: Any?, depth: Int = 0) {
    require(depth <= 16)
    when (value) {
        is JSONArray -> for (i in 0 until value.length()) validateFields(value.get(i), depth + 1)
        is JSONObject -> for (key in value.keys()) {
            require(!key.unsafe() && key.trim().field() !in selectors)
            validateFields(value.get(key), depth + 1)
        }
        is String -> require(value.none { it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' })
    }
}

internal class DashboardRequest private constructor(
    val manifest: PageManifest, val method: String, val path: String, val body: String?,
) {
    val changes get() = method != "GET" && method != "HEAD"
    private val used = AtomicBoolean(false)
    fun claim() = used.compareAndSet(false, true)

    companion object {
        fun parse(manifest: PageManifest, message: JSONObject, readOnly: Boolean): DashboardRequest? = runCatching {
            require(message.stringField("kind") == "fetch")
            val method = message.stringField("method")?.uppercase(Locale.ROOT) ?: "GET"
            val target = requireNotNull(manifest.apiTarget(message.stringField("path").orEmpty()))
            val reading = method in setOf("GET", "HEAD")
            require(reading || !readOnly && method in setOf("POST", "PATCH", "PUT", "DELETE"))
            val body = if (message.isNull("body")) null else {
                val raw = requireNotNull(message.stringField("body"))
                require(!reading && raw.toByteArray().size <= REQUEST_LIMIT)
                checkPageJson(raw)
                val parser = JSONTokener(raw)
                val data = parser.nextValue() as JSONObject
                require(parser.nextClean() == '\u0000')
                validateFields(data)
                // The review and the operation use the same canonical object, including duplicate-key resolution.
                data.toString().also { require(it.toByteArray().size <= REQUEST_LIMIT) }
            }
            DashboardRequest(manifest, method, target, body)
        }.getOrNull()
    }
}

internal data class DashboardBundle(val page: PageManifest, val code: ByteArray, val stylesheet: ByteArray?)

/** Each instance belongs to one visible page and one connection. The host runs calls
 * from its main scope and cancellation retires outstanding reads on dismissal. */
internal class DashboardSession(
    private val api: HqApi,
    val page: PageManifest,
    private val current: () -> Boolean,
) {
    private val scope = api.pageScope()
    private val owner = page.link.profile
    val readOnly get() = api.readOnly

    private suspend fun checkPage() {
        currentCoroutineContext().ensureActive()
        if (!current() || scope != api.pageScope() || scope.demo || owner !in scope.profiles ||
            !page.dashboard) throw PageProblem(PluginPageIssue.CHANGED)
    }

    private suspend fun preflight() {
        checkPage()
        val manifests = api.downloadBounded(DIRECTORY_PATH, owner, 2 * 1024 * 1024)
        checkPage()
        val fresh = readManifest(manifests, scope, owner).singleOrNull { it.link.destination == page.link.destination }
        if (fresh != page) throw PageProblem(PluginPageIssue.CHANGED)
    }

    suspend fun load(): DashboardBundle {
        preflight()
        suspend fun asset(file: String, maxBytes: Int): ByteArray {
            val bytes = api.downloadBounded(page.folder + file, owner, maxBytes)
            checkPage()
            if (bytes.isEmpty() || bytes.size > maxBytes) invalid()
            return bytes
        }
        val script = asset(page.entry, 5 * 1024 * 1024)
        val css = page.css.takeIf(String::isNotEmpty)?.let { asset(it, 512 * 1024) }
        return DashboardBundle(page, script, css)
    }

    suspend fun answer(request: DashboardRequest, confirmed: Boolean = false): String {
        checkPage()
        if (request.manifest != page || !request.claim()) invalid()
        val result: String
        if (request.changes) {
            if (!confirmed || readOnly) invalid()
            preflight()
            if (readOnly) invalid()
            result = api.request(request.path, request.method, request.body?.let(::JSONObject), owner).toString()
        } else {
            val bytes = api.downloadBounded(request.path, owner, RESPONSE_LIMIT)
            result = if (request.method == "HEAD") "" else decodeText(bytes, RESPONSE_LIMIT)
        }
        checkPage()
        if (result.toByteArray().size > RESPONSE_LIMIT) throw PageProblem(PluginPageIssue.TOO_LARGE)
        fun checkOwner(row: JSONObject) = row.checkScope(scope, owner, page.link.plugin, page.link.pageKey)
        if (result.isNotBlank()) {
            checkPageJson(result)
            val parser = JSONTokener(result)
            when (val data = parser.nextValue()) {
                is JSONObject -> checkOwner(data)
                is JSONArray -> for (i in 0 until data.length()) data.optJSONObject(i)?.let(::checkOwner)
                else -> invalid()
            }
            if (parser.nextClean() != '\u0000') invalid()
        }
        return result
    }
}
