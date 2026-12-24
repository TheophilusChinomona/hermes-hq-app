package com.hqbot.android.weblinks

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** Keep the tap destination separate from the much smaller set of URLs eligible for a read. */
internal class WebDestination(
    val original: String,
    val url: HttpUrl,
    val host: String,
    val fallback: String,
    val approval: Boolean,
    val privatePath: Boolean,
    val publicName: Boolean,
)

/** Pure checks only. Parsing a message, including a blocked address, never invokes DNS. */
internal object WebLinkPolicy {
    const val maxAddress = 2048
    private val domainLabel = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
    private val tld = Regex("[a-z]{2,63}")
    private val reserved = setOf(
        "localhost", "local", "localdomain", "lan", "home", "internal", "intranet", "corp",
        "private", "ts.net", "arpa", "onion", "i2p", "alt", "invalid", "test", "example",
        "localtest.me", "lvh.me", "nip.io", "sslip.io", "xip.io",
    )
    private val protectedNames = setOf(
        "account", "accounts", "admin", "auth", "authorize", "authorization", "oauth", "oauth2",
        "callback", "sso", "saml", "oidc", "access", "login", "logon", "logout", "signin",
        "signout", "signup", "servicelogin", "magic", "magiclink", "password", "passcode",
        "passwd", "reset", "resetpassword", "recover", "recovery", "activate", "confirm",
        "verify", "verification", "validate", "authenticate", "connect", "pair", "invite",
        "invitation", "accept", "approve", "approval", "checkout", "checkoutnow", "payment",
        "pay", "webscr", "redeem", "unsubscribe", "token", "accesstoken", "refreshtoken",
        "apikey", "accesskey", "key", "keys", "secret", "credential", "credentials", "bearer",
        "session", "sessionid", "sid", "signature", "signed", "ticket", "nonce", "jwt", "otp",
        "code", "state", "pin", "apikeys", "api", "idtoken", "handoff", "redirect", "return",
        "private", "share", "shared", "webhook", "webhooks", "hooks", "out", "track", "pixel",
    )
    private val partSeparator = Regex("[-_. ]+")
    private val encodedControls = Regex("%(?:0[0-9a-f]|1[0-9a-f]|7f)", RegexOption.IGNORE_CASE)
    private val allowedPath = Regex("""/[A-Za-z0-9._~()/\-]*""")
    private val simpleSection = Regex("[A-Za-z][A-Za-z0-9_.-]{0,63}")
    private val resourceExtension = Regex(
        """\.(?:avif|bmp|css|gif|ico|jpe?g|js|json|mp[34]|mov|pdf|png|svg|webm|webp|xml|zip)$""",
        RegexOption.IGNORE_CASE,
    )

    fun belongsTo(host: String, domain: String): Boolean =
        host == domain || host.endsWith(".$domain")

    private fun publicName(host: String): Boolean {
        if (host.length > 253 || '.' !in host || !tld.matches(host.substringAfterLast('.'))) return false
        if (reserved.any { belongsTo(host, it) }) return false
        return host.split('.').all { domainLabel.matches(it) && !it.startsWith("xn--") }
    }

    private fun opaque(part: String): Boolean {
        if (part.length > 48 || (part.length >= 24 && part.all(Char::isLetterOrDigit))) return true
        if (part.length >= 12 && part.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) return true
        return part.length >= 16 && (part.any(Char::isDigit) ||
            (part.any(Char::isUpperCase) && part.any(Char::isLowerCase)))
    }

    private fun protectedPart(part: String): Boolean {
        val lower = part.lowercase(Locale.ROOT)
        if (opaque(part) || lower.filter(Char::isLetterOrDigit) in protectedNames) return true
        return lower.split(partSeparator).any { it in protectedNames || opaque(it) }
    }

    private fun privatePath(url: HttpUrl): Boolean {
        val path = url.pathSegments
        if (path.any { part ->
                protectedPart(part) || part.any { c ->
                    c in "/\\@%;=&#?:+" || c.isISOControl() || c.category == CharCategory.FORMAT
                }
            }) return true
        // Dedicated providers may require authenticated account context. A website preview has none.
        return (belongsTo(url.host, "github.com") && path.getOrNull(2).orEmpty().lowercase() in setOf("pull", "issues")) ||
            (belongsTo(url.host, "linear.app") && path.getOrNull(1).equals("issue", true)) ||
            url.host in setOf("drive.google.com", "docs.google.com") ||
            (path.size >= 2 && path[0] in setOf("s", "t", "r", "i", "d", "c"))
    }

    fun cardHost(target: WebDestination): Boolean {
        val host = target.url.host
        // Fictional fixture names can have local cards even though they can never have live metadata.
        return target.publicName || ('.' in host && host.substringAfterLast('.') in setOf("test", "example", "invalid"))
    }

    private fun uri(raw: String): URI? = try {
        URI(raw)
    } catch (_: URISyntaxException) {
        null
    }

    fun destination(raw: String): WebDestination? {
        if (raw.length !in 1..maxAddress ||
            !(raw.startsWith("https://", true) || raw.startsWith("http://", true)) ||
            raw.any { it.isWhitespace() || it.isISOControl() || it.category == CharCategory.FORMAT || it == '\\' } ||
            encodedControls.containsMatchIn(raw)) return null
        val parsed = uri(raw) ?: return null
        val authority = parsed.rawAuthority ?: return null
        if (parsed.host.isNullOrEmpty() || parsed.rawUserInfo != null || '@' in authority ||
            '%' in authority || authority.endsWith(':')) return null
        val url = raw.toHttpUrlOrNull() ?: return null
        val hostname = parsed.host.removeSurrounding("[", "]").lowercase(Locale.ROOT)
        if (':' !in hostname && hostname != url.host) return null
        if (url.username.isNotEmpty() || url.password.isNotEmpty()) return null

        val display = when {
            ':' in url.host -> "[" + url.host + "]"
            url.host.startsWith("www.") && url.host.count { it == '.' } > 1 -> url.host.drop(4)
            else -> url.host
        }
        val host = display + if (url.port == HttpUrl.defaultPort(url.scheme)) "" else ":" + url.port
        val unsafeSpelling = parsed.rawPath.split('/').any { it == "." || it == ".." } ||
            parsed.rawPath.contains("%2e", ignoreCase = true)
        val approval = url.isHttps && url.port == 443 && url.host == "app.link.com" && !unsafeSpelling &&
            parsed.rawPath.startsWith("/activity/approve/") && '%' !in parsed.rawPath &&
            url.pathSegments.size == 3 && url.pathSegments.last().isNotBlank()
        val hidePath = unsafeSpelling || privatePath(url)
        val path = if (hidePath) "" else ("/" + url.pathSegments.joinToString("/")).removeSuffix("/")
        val omitted = hidePath || url.query != null || url.fragment != null
        val fallback = if (approval) "Approve in Link" else host + path + if (omitted) "…" else ""
        return WebDestination(raw, url, host, fallback, approval, hidePath, publicName(url.host))
    }

    /**
     * Only straightforward public article paths leave the device. An unknown query could carry
     * access just as easily as a field called "token". Never silently rewrite it and fetch another page.
     */
    fun metadataUrl(raw: String, excludedHosts: Set<String> = emptySet()): HttpUrl? =
        publicResource(raw, excludedHosts)?.takeUnless { resourceExtension.containsMatchIn(it.encodedPath) }

    /** Only explicitly reviewed static artwork. Never request an arbitrary product page as an image. */
    fun photoUrl(raw: String, excludedHosts: Set<String> = emptySet()): HttpUrl? =
        publicResource(raw, excludedHosts)?.takeIf {
            '#' !in raw && it.encodedPath.substringAfterLast('.', "").lowercase(Locale.ROOT) in
                setOf("jpg", "jpeg", "webp", "png")
        }

    private fun publicResource(raw: String, excludedHosts: Set<String>): HttpUrl? {
        val target = destination(raw) ?: return null
        val url = target.url
        if (!url.isHttps || url.port != 443 || !target.publicName || target.privatePath || target.approval ||
            url.query != null || url.toString().length > maxAddress) return null
        if (url.fragment?.let { it.isNotEmpty() && (!simpleSection.matches(it) || protectedPart(it)) } == true) return null
        if (url.host.split('.').any(::protectedPart) || excludedHosts.any { belongsTo(url.host, it) }) return null
        val path = url.encodedPath
        if (!allowedPath.matches(path) || "//" in path) return null
        if (url.pathSegments.any { it.startsWith(".") }) return null
        return url.newBuilder().fragment(null).build()
    }

    /** Same origin only. Check the raw reference before resolving it so normalization cannot hide traversal. */
    fun redirect(from: HttpUrl, location: String, excludedHosts: Set<String> = emptySet()): HttpUrl? {
        if (location.isBlank() || location.length > maxAddress || '\\' in location || '%' in location ||
            location.startsWith("///")) return null
        val reference = uri(location) ?: return null
        if (reference.isOpaque || reference.rawUserInfo != null || reference.rawQuery != null ||
            reference.rawPath.split('/').any { it == "." || it == ".." }) return null
        if (reference.isAbsolute && reference.host == null) return null
        val resolved = from.resolve(location) ?: return null
        val next = metadataUrl(resolved.toString(), excludedHosts) ?: return null
        return next.takeIf { it.host == from.host && it.port == from.port && it.scheme == from.scheme }
    }
}
