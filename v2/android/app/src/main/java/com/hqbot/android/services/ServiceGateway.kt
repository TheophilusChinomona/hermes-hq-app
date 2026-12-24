package com.hqbot.android.services

import com.hqbot.android.HqApi
import java.net.URI
import java.net.URLEncoder
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import org.json.JSONArray
import org.json.JSONObject

/** Every gateway request is bound to both the originating page and the selected Bot.
 * Scope is checked again after every suspension, including between a review and a write. */
internal class ServiceGateway(
    private val current: () -> HqApi,
    val profile: String,
    val fiction: FictionalServices? = null,
) {
    private val opening = current()
    private val account = opening.accountId
    val writable get() = opening === current() && !opening.readOnly
    /** The generic request path deliberately rejects this operation. Only a
     * foreground OS authorization can be exchanged, once, for the selected field. */
    suspend fun showSetting(approval: EnvironmentUnlock, present: () -> Boolean): PrivateSetting {
        currentCoroutineContext().ensureActive()
        checkScope()
        val field = approval.consume(this)
        insist(!demo && writable && present() && field.mayShow, CHANGED)
        val fresh = environmentKeys().singleOrNull { it.key == field.key }
        currentCoroutineContext().ensureActive()
        checkScope()
        insist(fresh == field && writable && present(), CHANGED)
        val result = opening.request("/api/env/reveal", "POST", obj("key" to field.key), profile)
        try {
            currentCoroutineContext().ensureActive()
            checkScope()
            insist(writable && present(), CHANGED)
            return PrivateSetting.take(field, result)
        } finally { result.remove("value") }
    }

    val mayAddItem get() = writable
    suspend fun createItem(record: WebsiteRecord, data: JSONObject?): JSONObject {
        currentCoroutineContext().ensureActive()
        checkScope()
        insist(mayAddItem, CHANGED)
        val params = record.requestBody(data, demo).put("profile", profile)
        return try {
            val result = if (demo) fiction!!.rpc(profile, "vault.add", params)
                else opening.rpc("vault.add", params)
            currentCoroutineContext().ensureActive()
            checkScope()
            insist(mayAddItem, CHANGED)
            result
        } finally {
            params.remove("secret")
        }
    }
    val originalProfile = current().profile
    val demo = current().demo
    val profiles = current().profiles.ifEmpty { listOf(originalProfile) }.filter(::botId).distinct()

    fun forBot(target: String): ServiceGateway {
        checkScope(target)
        return ServiceGateway(current, target, fiction)
    }

    fun checkScope(target: String = profile) {
        val live = current()
        val roster = live.profiles.ifEmpty { listOf(live.profile) }
        insist(live === opening && account == live.accountId && demo == live.demo && originalProfile == live.profile &&
            originalProfile in roster && botId(originalProfile) && target in profiles && target in roster &&
            profile in profiles && profile in roster && (demo || account.isNotBlank()),
            "The gateway or Bot changed. Return to the page and review the current Bot.")
        insist(!demo || fiction != null, "Reopen the demo to restore the sample data.")
    }

    suspend fun request(
        path: String, method: String = "GET", body: JSONObject? = null, target: String = profile,
    ): JSONObject {
        insist(path.startsWith("/api/") && !path.contains('#') && !path.contains('\\') &&
            !Regex("[?&]profile=", RegexOption.IGNORE_CASE).containsMatchIn(path) &&
            path.substringBefore('?').split('/').none { it == ".." || it == "." } &&
            !path.startsWith("/api/env/reveal") && (!body.hasKey("profile") || body?.opt("profile") == target))
        currentCoroutineContext().ensureActive()
        checkScope(target)
        val answer = if (demo) fiction!!.request(target, path, method, body)
        else current().request(path, method, body, target)
        currentCoroutineContext().ensureActive()
        checkScope(target)
        return answer
    }

    suspend fun rpc(
        method: String, params: JSONObject = JSONObject(), target: String = profile,
    ): JSONObject {
        insist(!params.has("profile"))
        if (method.startsWith("vault.")) {
            val allowed = when (method) {
                "vault.sources", "vault.list" -> emptySet()
                "vault.remove" -> setOf("id")
                "vault.update" -> if (params.has("expected_revision")) {
                    insist(vaultRevision(params.opt("expected_revision")) != null)
                    setOf("id", "label", "expected_revision")
                } else setOf("id", "label")
                "vault.source.set" -> setOf("name", "enabled")
                "vault.lock" -> setOf("name")
                "vault.unlock" -> setOf("name", "password")
                else -> problem("This action is unavailable in Passwords.")
            }
            insist(params.namesList().toSet() == allowed)
            if (allowed.isNotEmpty()) insist(mayAddItem, CHANGED)
        }
        currentCoroutineContext().ensureActive()
        checkScope(target)
        // These three methods reject a profile parameter. profiles.configure is only used
        // for the versioned, shared Composio record on the default Bot.
        when (method) {
            "profiles.list" -> insist(params.length() == 1 && params.opt("include_sessions") == false)
            "profiles.configure" -> {
                checkScope("default")
                insist(params.opt("name") == "default" &&
                    params.namesList().all { it in setOf("name", "ui_meta", "ui_meta_expected_revisions") } &&
                    params.optJSONObject("ui_meta")?.namesList() == listOf("dispatch-composio") &&
                    (!params.has("ui_meta_expected_revisions") ||
                        params.optJSONObject("ui_meta_expected_revisions")?.namesList() == listOf("dispatch-composio")))
            }
            "reload.mcp" -> insist(params.length() == 1 && params.opt("confirm") == true)
            else -> params.put("profile", target)
        }
        val client = current()
        val answer = when {
            demo -> fiction!!.rpc(target, method, params)
            client is com.hqbot.android.ProfileTools -> client.rpcAs(if (method == "profiles.configure") "default" else target, method, params)
            else -> client.rpc(method, params)
        }
        currentCoroutineContext().ensureActive()
        checkScope(target)
        if (method == "profiles.configure") checkScope("default")
        return answer
    }

    suspend fun action(path: String, body: JSONObject, catalog: Boolean = false) {
        val start = request(path, "POST", body).accepted()
        if (catalog && !start.flag("background")) return
        val name = start.id(if (catalog) "action" else "name")
        insist(name.isNotEmpty(), "Hermes didn’t return a progress reference. Refresh before retrying.")
        repeat(500) {
            val status = request("/api/actions/${segment(name)}/status?lines=200")
            insist(!status.has("name") || status.id("name") == name)
            if (status.opt("running") == false) {
                val blocked = status.strings("lines").any {
                    it.contains("security scan found", true) || it.contains("installation blocked", true)
                }
                insist(!blocked, "Hermes blocked the installation. Review the scan on the gateway.")
                insist((status.opt("exit_code") as? Number)?.toInt() == 0,
                    "The action didn’t finish successfully. Review it on the gateway before retrying.")
                return
            }
            insist(status.opt("running") == true)
            delay(1200)
        }
        problem("This is taking longer than expected. Hermes may still finish. Refresh to check its status.")
    }
}

internal class ServiceProblem(val words: String) : Exception(words)
internal fun problem(words: String): Nothing = throw ServiceProblem(words)
internal fun insist(ok: Boolean, words: String = "The gateway’s reply was incomplete. Refresh before retrying.") {
    if (!ok) problem(words)
}
internal const val CHANGED = "This changed since you opened it. Refresh and review the latest version."
internal const val UNCONFIRMED = "Hermes didn’t confirm the change. Refresh to check before retrying."
internal fun Throwable.words(fallback: String = "Couldn’t load this from Hermes. Check your connection and try again."): String {
    if (this is CancellationException) throw this
    return (this as? ServiceProblem)?.words ?: fallback
}
internal suspend fun <T> optionalRead(block: suspend () -> T): T? = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    null
}

internal fun JSONObject.accepted(requireOk: Boolean = false): JSONObject = apply {
    insist(if (requireOk) opt("ok") == true else opt("ok") != false &&
        (isNull("error") || opt("error") == "" || opt("error") == false), UNCONFIRMED)
}
internal fun JSONObject?.hasKey(key: String) = this != null && has(key)
internal fun obj(vararg pairs: Pair<String, Any?>): JSONObject = JSONObject().apply {
    for ((name, value) in pairs) if (value != null) put(name, if (value is Collection<*>) JSONArray(value) else value)
}
internal fun JSONObject.flag(key: String, default: Boolean = false) = opt(key) as? Boolean ?: default
internal fun JSONObject.count(key: String) = (opt(key) as? Number)?.toInt()
internal fun JSONObject.raw(key: String) = (opt(key) as? String).orEmpty()
internal fun JSONObject.id(key: String): String {
    val v = opt(key)
    return (if (v is Number) v.toString() else v as? String).orEmpty().takeIf(::safeId).orEmpty()
}
internal fun JSONObject.text(key: String, limit: Int = 600) = publicText(raw(key), limit)
internal fun JSONObject.nested(key: String): JSONObject = optJSONObject(key) ?: JSONObject()
internal fun JSONObject.rows(key: String = "items", required: Boolean = false): List<JSONObject> {
    val rows = optJSONArray(key)
    if (rows == null) {
        insist(!required)
        return emptyList()
    }
    return (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }
}
internal fun JSONObject.strings(key: String): List<String> {
    val rows = optJSONArray(key) ?: return emptyList()
    return (0 until rows.length()).mapNotNull { rows.opt(it) as? String }
}
internal fun JSONObject.namesList() = keys().asSequence().toList()
internal fun JSONObject.labels(key: String) = strings(key).map { publicText(it, 160) }.filter(String::isNotEmpty)
internal fun JSONObject.editable() = !flag("managed") && !flag("locked") && !flag("read_only") && !flag("readonly")
internal fun botId(s: String) = s != "all" && Regex("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}").matches(s)
internal fun safeId(s: String) = s.isNotBlank() && s.length <= 1024 && s == s.trim() && s != "." && s != ".." &&
    !unsafeText.containsMatchIn(s) && !s.contains('\n') && !s.contains('\r') && !s.contains('\t')
internal fun simpleName(s: String) = Regex("[A-Za-z0-9_][A-Za-z0-9_.-]{0,199}").matches(s)
internal fun envName(s: String) = Regex("[A-Z_][A-Z0-9_]{0,159}").matches(s) &&
    !Regex("^(DYLD_|LD_|GIT_|PYTHON|NODE_|HERMES_HOME|PATH$|HOME$|SHELL$|BASH_ENV$|ENV$|ZDOTDIR$)").containsMatchIn(s)
internal fun segment(s: String): String {
    insist(safeId(s), "Choose a valid item and try again.")
    return encoded(s)
}
internal fun encoded(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20").replace("*", "%2A")
internal fun query(vararg pairs: Pair<String, String>): String {
    val included = pairs.filter { it.second.isNotEmpty() }
    return if (included.isEmpty()) "" else included.joinToString("&", "?") { encoded(it.first) + "=" + encoded(it.second) }
}

private val unsafeText = Regex("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f\\u202a-\\u202e\\u2066-\\u2069]")
private val secretPatterns = listOf(
    Regex("(?is)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)"),
    Regex("(?i)\\b(?:authorization|proxy-authorization|cookie|set-cookie)\\s*:[^\\n]*"),
    Regex("(?i)\\b(?:bearer|basic)\\s+[-\\w./+=~]+"),
    Regex("(?i)\\b(?:sk-(?:proj-)?|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza|ak_)[\\w.-]{8,}"),
    Regex("\\beyJ[\\w_-]{3,}\\.[\\w_-]{3,}\\.[\\w_-]{3,}"),
    Regex("""(?i)\b(?:[\w-]{0,40}[_-])?(?:api[_ -]?key|(?:access|refresh)[_ -]?token|token|secret|password|passcode|pwd|otp|verification code|pin)["']?\s*(?:is\s+|[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)"""),
    Regex("""(?i)https?://[^\s/]*@[^\s]+|https?://[^\s?]*\?[^\s]*""")
)
internal fun masked(s: String) = secretPatterns.fold(s) { acc, re -> re.replace(acc, "[private]") }
internal fun publicText(s: String, limit: Int = 600) = masked(unsafeText.replace(s.take(limit + 4096), " ")).trim().take(limit)
internal fun sensitiveName(key: String): Boolean {
    val name = key.replace(Regex("([a-z])([A-Z])"), "$1_$2").lowercase(Locale.ROOT)
    if (name == "security.redact_secrets") return false
    return Regex("""(?:^|[._-])(?:api_?keys?|secret[s]?|credentials?|access_?tokens?|refresh_?tokens?|auth_?tokens?|token|passwords?|passwd|passphrase|passcode|authorization|cookies?|headers?|bearer|private_?key|client_?secret|auth|otp|key|pwd|signing_?key|proxy|env|environment)(?:[._-]|$)""").containsMatchIn(name)
}
internal fun httpsLink(value: String): URI? {
    if (value.length !in 9..8192 || value.any { it.isWhitespace() || it < ' ' || it == '\\' } ||
        unsafeText.containsMatchIn(value)) return null
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    return uri.takeIf { it.scheme.equals("https", true) && !it.host.isNullOrEmpty() && it.rawUserInfo == null &&
        it.rawAuthority?.contains('@') == false && it.port in -1..65535 && it.port != 0 }
}
internal fun websiteOrigin(value: String): String? {
    val u = httpsLink(value) ?: return null
    if (value.length > 2048 || u.host.endsWith(".") || u.rawPath !in listOf("", "/") || u.rawQuery != null || u.rawFragment != null) return null
    return "https://" + u.host.lowercase(Locale.ROOT) + (if (u.port in listOf(-1, 443)) "" else ":${u.port}")
}
internal fun matches(query: String, vararg fields: String): Boolean =
    query.trim().split(Regex("\\s+")).all { word -> fields.any { it.contains(word, true) } }
internal fun human(s: String) = publicText(s, 180).replace('_', ' ').replace('-', ' ')
    .replaceFirstChar { it.titlecase(Locale.ROOT) }
internal fun details(vararg words: String?) = words.filterNotNull().filter { it.isNotBlank() }.joinToString(" · ")
internal fun splitList(input: String) = input.split(',', '\n').map { it.trim() }.filter { it.isNotEmpty() }.distinct()
