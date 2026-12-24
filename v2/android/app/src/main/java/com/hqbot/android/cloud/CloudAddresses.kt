package com.hqbot.android.cloud

import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONObject

private val hostedName = Regex("""[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.agents\.nousresearch\.com""")
private val hostedPath = Regex("""(?:/[A-Za-z0-9._~-]+)*/?""")
private val redirect = Regex("""http://127\.0\.0\.1:([1-9][0-9]{3,4})/callback""")

/** Parse before normalization so dot segments, credentials and encoded separators fail closed. */
internal fun dashboard(raw: String?): String? {
    if (raw == null || raw.length !in 1..1024 || raw.any { it.code !in 33..126 }) return null
    val uri = try { URI(raw) } catch (_: Exception) { return null }
    val host = uri.host?.lowercase() ?: return null
    if (!uri.scheme.equals("https", true) || !hostedName.matches(host)) return null
    if (uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null) return null
    if (uri.rawAuthority.lowercase() !in setOf(host, "$host:443")) return null
    val path = uri.rawPath.orEmpty()
    if (!hostedPath.matches(path) || path.split('/').any { it == "." || it == ".." }) return null
    if (path.startsWith("/auth/", true) || path.startsWith("/api/", true)) return null
    return "https://$host" + path.trimEnd('/')
}

internal fun desktopAddress(base: String, status: JSONObject): String {
    val verified = dashboard(base) ?: fail(Issue.DesktopUnavailable)
    val host = URI(verified).host
    when (status.opt("webapp_state").takeUnless { status.isNull("webapp_state") }) {
        null, "ready" -> Unit
        "starting" -> fail(Issue.DesktopStarting)
        "down" -> fail(Issue.DesktopDown)
        else -> fail(Issue.DesktopUnavailable)
    }
    if (status.isNull("webapp_url")) return "https://$host/"
    val target = dashboard(status.opt("webapp_url") as? String) ?: fail(Issue.DesktopUnavailable)
    // Even a different Nous agent can be somebody else's workspace.
    checkCloud(URI(target).host == host, Issue.DesktopUnavailable)
    return if (URI(target).rawPath.isNullOrEmpty()) "$target/" else target
}

internal fun portalLink(kind: CloudLink.Kind): CloudLink {
    val path = when (kind) {
        CloudLink.Kind.Agents -> "/agents"
        CloudLink.Kind.Billing -> "/billing"
        CloudLink.Kind.Prices -> "/agents/new"
        else -> fail(Issue.Browser)
    }
    return CloudLink(PORTAL + path, kind)
}

internal fun validateRedirect(value: String): String {
    val port = redirect.matchEntire(value)?.groupValues?.get(1)?.toIntOrNull() ?: fail(Issue.Callback)
    checkCloud(port in 1024..65535, Issue.Callback)
    return value
}

internal fun printable(input: Any?, max: Int = 65536): String? =
    (input as? String)?.takeIf { it.length in 1..max && it.all { c -> c.code in 33..126 } }

private val random = SecureRandom()
private fun randomString(bytes: Int): String = Base64.getUrlEncoder().withoutPadding()
    .encodeToString(ByteArray(bytes).also { random.nextBytes(it) })

internal fun challenge(verifier: String): String = Base64.getUrlEncoder().withoutPadding().encodeToString(
    MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)),
)

/** Only the registered redirect, one state, and one unambiguous code can be redeemed. */
internal class PortalAttempt(redirectUri: String) {
    val redirectUri = validateRedirect(redirectUri)
    val verifier = randomString(64)
    private val state = randomString(32)
    private var consumed = false

    fun link(client: String, other: Boolean): CloudLink {
        checkCloud(printable(client, 1024) != null)
        val url = "$PORTAL/oauth/authorize".toHttpUrl().newBuilder()
            .addQueryParameter("response_type", "code")
            .addQueryParameter("client_id", client)
            .addQueryParameter("redirect_uri", redirectUri)
            .addQueryParameter("code_challenge", challenge(verifier))
            .addQueryParameter("code_challenge_method", "S256")
            .addQueryParameter("state", state)
            .addQueryParameter("scope", SCOPE)
            .addQueryParameter("resource", RESOURCE)
            .build()
        return CloudLink(url.toString(), CloudLink.Kind.SignIn, other)
    }

    @Synchronized
    fun accept(raw: String): String {
        checkCloud(!consumed, Issue.Callback)
        consumed = true
        checkCloud(raw.length <= 8192 && raw.startsWith("$redirectUri?") &&
            raw.all { it.code in 33..126 } && '#' !in raw && '\\' !in raw, Issue.Callback)
        val values = mutableMapOf<String, String>()
        try {
            for (part in raw.substringAfter('?').split('&')) {
                val key = part.substringBefore('=')
                checkCloud('=' in part && key in setOf("state", "code", "iss", "error", "error_description", "error_uri")
                    && key !in values, Issue.Callback)
                val value = URLDecoder.decode(part.substringAfter('='), "UTF-8")
                checkCloud(value.none { it.isISOControl() }, Issue.Callback)
                values[key] = value
            }
        } catch (_: Exception) {
            fail(Issue.Callback)
        }
        val received = values["state"] ?: fail(Issue.Callback)
        checkCloud(MessageDigest.isEqual(state.toByteArray(), received.toByteArray()), Issue.Callback)
        checkCloud("iss" !in values || values["iss"] == PORTAL, Issue.Callback)
        if (values["error"] == "access_denied" && "code" !in values) fail(Issue.Cancelled)
        checkCloud(values.keys.none { it.startsWith("error") }, Issue.Callback)
        return printable(values["code"], 4096) ?: fail(Issue.Callback)
    }

    override fun toString() = "PortalAttempt"
}
