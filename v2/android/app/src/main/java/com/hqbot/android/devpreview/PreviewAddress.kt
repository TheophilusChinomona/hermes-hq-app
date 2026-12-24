package com.hqbot.android.devpreview

// A port comes only from an explicit submission. There is no host field to change
// and a sample address can never be opened by the parent's source factory.
internal class PreviewAddress private constructor(
    val port: Int?,
    val pathAndQuery: String,
) {
    val label: String
        get() = if (port == null) "Offline sample" else "localhost:$port$pathAndQuery"

    fun resolve(reference: String): PreviewAddress? {
        if (reference.isEmpty() || reference.length > MAX_LENGTH) return null
        val path = pathAndQuery.substringBefore('?')
        val target = when {
            reference.startsWith('/') -> reference
            reference.startsWith('?') -> path + reference
            else -> path.substringBeforeLast('/') + "/" + reference.removePrefix("./")
        }
        return checked(port, target)
    }

    companion object {
        const val MAX_LENGTH = 2048
        val sample = PreviewAddress(null, "/")
        private val local = Regex("""(?:http://)?localhost:([1-9][0-9]{3,4})([/?].*)?""", RegexOption.IGNORE_CASE)
        private val segment = Regex("""[a-zA-Z0-9_~-][a-zA-Z0-9._~+-]{0,159}""")
        private val parameter = Regex("""[a-zA-Z][a-zA-Z0-9_.-]{0,47}""")
        private val value = Regex("""[a-zA-Z0-9._~+-]{0,128}""")
        private val privateRoute = Regex(
            """(?:v[0-9]+|api|auth|oauth[0-9]*|authorize|callback|sign-?in|log-?in|""" +
                """sign-?out|log-?out|verify|invite|reset-?password|password|token|credentials?|secrets?)""",
            RegexOption.IGNORE_CASE,
        )
        private val privateKey = Regex(
            """token|pass(?:word|wd)?|secret|session|auth|credential|signature|signed|key|cookie|""" +
                """jwt|bearer|nonce|ticket|code|invite|email|redirect|returnurl|state|csrf|^sig$|^sid$""",
            RegexOption.IGNORE_CASE,
        )

        fun parse(input: String): PreviewAddress? {
            if (input.length > MAX_LENGTH || input.any { it.code !in 32..126 }) return null
            val match = local.matchEntire(input.trim(' ')) ?: return null
            val port = match.groupValues[1].toIntOrNull()?.takeIf { it in 1024..65535 } ?: return null
            val tail = match.groupValues[2]
            return checked(port, if (tail.startsWith('/')) tail else "/$tail")
        }

        // Keep one spelling all the way to get(). In particular, don't let a URI
        // parser resolve an authority, dot segment or second round of escaping.
        private fun checked(port: Int?, target: String): PreviewAddress? {
            if (target.length > MAX_LENGTH || !target.startsWith('/') || "//" in target) return null
            val path = target.substringBefore('?')
            for (part in path.trim('/').split('/')) {
                if (part.isEmpty()) continue
                if (!segment.matches(part) || privateRoute.matches(part.substringBefore('.'))) return null
            }
            if ('?' in target) {
                val pairs = target.substringAfter('?').split('&', limit = 17)
                if (pairs.size > 16) return null
                for (pair in pairs) {
                    val key = pair.substringBefore('=')
                    if (!parameter.matches(key) || privateKey.containsMatchIn(key) ||
                        !value.matches(pair.substringAfter('=', ""))) return null
                }
            }
            return PreviewAddress(port, target)
        }
    }
}

// A tentative move becomes history only after its document is ready. Failed
// links and reloads leave both the current entry and the forward list intact.
internal class PreviewHistory private constructor(
    private val entries: List<PreviewAddress>,
    private val index: Int,
) {
    constructor(start: PreviewAddress) : this(listOf(start), 0)

    val address: PreviewAddress get() = entries[index]
    val canGoBack: Boolean get() = index > 0
    val canGoForward: Boolean get() = index < entries.lastIndex

    fun back() = if (canGoBack) PreviewHistory(entries, index - 1) else null
    fun forward() = if (canGoForward) PreviewHistory(entries, index + 1) else null

    fun visit(target: PreviewAddress): PreviewHistory? {
        if (target.port != address.port) return null
        if (target.pathAndQuery == address.pathAndQuery) return this
        val next = (entries.take(index + 1) + target).takeLast(32)
        return PreviewHistory(next, next.lastIndex)
    }
}
