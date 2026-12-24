package com.hqbot.android.clawinfo

import java.text.Normalizer
import java.util.Locale
import org.json.JSONObject

private val privateFlags = listOf(
    "isSensitive", "sensitive", "private", "isPrivate", "isSecret", "redacted", "isRedacted",
    "withheld", "hidden", "isHidden", "protected", "requiresApproval", "internal", "isInternal",
    "isProtected", "masked", "isMasked", "isWithheld", "confidential", "isConfidential", "doNotShare",
)
private val hiddenKinds = setOf(
    "private", "sensitive", "hidden", "redacted", "withheld", "secret", "credential", "credentials",
    "internal", "system", "analysis", "reasoning", "tool", "tool_result", "approval", "password",
    "restricted", "confidential", "nonpublic", "non-public", "secretref", "blocked", "sensitive_content",
)

internal fun JSONObject.isPrivateInfo(): Boolean = privateRecord(storeEntry = false)

internal fun JSONObject.privateStoreMetadata(): Boolean = privateRecord(storeEntry = true)

private fun JSONObject.privateRecord(storeEntry: Boolean): Boolean {
    if (privateFlags.any { !isNull(it) && opt(it) != false }) return true
    if (!isNull("secretStore") || !isNull("secretStoreExisting")) return true
    if (listOf("visible", "canView", "public").any { !isNull(it) && opt(it) != true }) return true
    if (rawText("riskLevel")?.trim()?.lowercase(Locale.ROOT) in setOf("high", "critical", "sensitive")) return true
    return listOf("visibility", "sensitivity", "classification", "digestStatus", "type", "kind", "role")
        .any { name ->
            val kind = rawText(name)?.trim()?.lowercase(Locale.ROOT)
            kind in hiddenKinds && !(storeEntry && name == "kind" && kind == "secret")
        }
}

internal fun JSONObject.matchesAgent(profile: String): Boolean {
    if (profile.isBlank() || rawText("agentScope")?.lowercase(Locale.ROOT) in setOf("all", "global", "*")) return false
    for (field in listOf("agentId", "effectiveAgentId", "requestedAgentId")) {
        if (!isNull(field) && opt(field) != profile) return false
    }
    for (field in listOf("sessionKey", "key")) {
        val id = opt(field) as? String ?: continue
        if (id.startsWith("agent:") && !id.startsWith("agent:$profile:")) return false
    }
    return true
}

private val unsafeControl = Regex("""[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFFFD]""")
private val credentialWords = Regex(
    """(?i)(?:pass[\s_-]?(?:word|phrase|code)|passwd|secret|credential|bearer|authori[sz]ation|cookie|""" +
        """(?:api|access|private|client|signing|ssh|encryption|recovery|device|public|master|auth)[\s_-]?key|""" +
        """(?:access|auth|id|refresh|session|device|bootstrap|pairing)[\s_-]?token|""" +
        """(?:setup|pairing|verification|one[\s-]?time|recovery|security|backup|login)[\s_-]?code|""" +
        """session[\s_-]?(?:id|key)|mnemonic|seed[\s_-]?phrase|connection[\s_-]?string|""" +
        """(?:^|[^a-z])(?:jwt|pwd|otp|pin|totp|token|auth|oauth|keychain|basic|redacted|withheld|""" +
        """ssn|cvv|cvc|webhook|signature|ticket|private)(?:[^a-z]|$)|-----BEGIN|__OPENCLAW_)""",
)
private val credentialShape = Regex(
    """(?i)(?:\b(?:sk[-_]|rk[-_]|pk[-_]live|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza|""" +
        """glpat-|npm_|hf_|eyJ|ssh-rsa|ssh-ed25519)[a-z0-9_.+/-]{3,}|[a-z0-9_+=/-]{28,}|""" +
        """\b[0-9a-f]{16,}\b|\b(?=[a-z0-9_-]{16,}\b)(?=[a-z0-9_-]*\d)[a-z0-9_-]{16,}\b|""" +
        """(?:^|[\s"'])[\w.-]{1,64}\s*=|(?:^|\W)(?:key|code|sig|session|auth|bt|user|login)\s*[:=]|""" +
        """(?:\d[ ()-]?){7,}|\b\d{4,8}\b(?![-/]\d\d?))""",
)
// Daily notes often start with an ISO date. Exempt only a valid, standalone calendar date
// from the long-number detector. Check the original line for every other private marker.
private val calendarDate = Regex("""(?<![\p{L}\p{N}_-])\d{4}-\d{2}-\d{2}(?![\p{L}\p{N}_-])""")
private val addresses = Regex(
    """(?i)(?:[a-z][a-z0-9+.-]{1,19}://|www\.|[^\s@]{1,64}@[^\s@]{1,255}|[?&#%][\w.-]{1,48}=|""" +
        """(?:file|data|javascript|mailto|tel):|(?:^|\s)(?:[a-z]:\\|~/|/(?:home|users|var|etc|opt|private|tmp|root)/)|""" +
        """\b\d{1,3}(?:\.\d{1,3}){3}\b|\b(?:localhost|[\w-]+\.(?:com|net|org|io|dev|app|local|test|example))\b)""",
)
private val machineContent = Regex(
    """(?i)(?:[{}<>]|\x24\(|""" +
        """\x60{3}|^\s*(?:\[?(?:trace|debug|info|warn(?:ing)?|error|fatal|critical)\]?[ :]|""" +
        """(?:system|assistant|developer|tool|internal|analysis|command|prompt|user|reasoning)\s*[:>]|""" +
        """(?:curl|export|sudo|powershell|ssh|eval|exec|cat)\s+)|""" +
        """\b(?:ignore (?:all |the )?(?:previous|prior|above) instructions|system prompt|chain.of.thought)\b)""",
)

/**
 * Treat an untrusted string as one unit. Check the complete field before shortening or
 * splitting it so a continuation of a multiline credential can never become a separate row.
 * No HTML, Markdown, terminal sequences, remote links or inferred spans are rendered.
 */
internal fun publicText(value: String?, limit: Int = 180, preserveEdges: Boolean = false): String? {
    if (value == null || value.length !in 1..limit || value.isBlank()) return null
    val normalized = Normalizer.normalize(value.replace("\r\n", "\n"), Normalizer.Form.NFKC)
    if (normalized.isEmpty() || normalized.length > limit || '\r' in normalized) return null
    if ('\n' in normalized && credentialWords.containsMatchIn(normalized)) return null
    for (line in normalized.lineSequence()) {
        if (line.length > 1800 || unsafeControl.containsMatchIn(line) ||
            credentialWords.containsMatchIn(line) || addresses.containsMatchIn(line) ||
            machineContent.containsMatchIn(line)
        ) return null
        val checked = if ('-' in line) calendarDate.replace(line) { match ->
            if (day(match.value) != null) "date" else match.value
        } else line
        if (credentialShape.containsMatchIn(checked)) return null
    }
    return if (preserveEdges) normalized else normalized.trim().ifEmpty { null }
}

internal fun JSONObject.label(vararg keys: String, limit: Int = 100): String? {
    if (isPrivateInfo()) return null
    return publicText(rawText(*keys), limit)?.takeIf { '\n' !in it }
}

internal fun JSONObject.prose(vararg keys: String, limit: Int = 1200): String? =
    if (isPrivateInfo()) null else publicText(rawText(*keys), limit)

internal fun JSONObject.notes(key: String): List<String> {
    val items = array(key) ?: return emptyList()
    if (isPrivateInfo()) return emptyList()
    return (0 until minOf(12, items.length())).map { index ->
        publicText(items.opt(index) as? String, 500) ?: return emptyList()
    }
}

// Wire identifiers are opaque. They stay out of text, semantics, saved state and drafts.
private val opaque = Regex("""[a-zA-Z0-9][a-zA-Z0-9_:.@+~=-]{0,255}""")
internal fun wireId(value: String?): String? = value?.takeIf {
    opaque.matches(it) && !it.contains("..") && !it.contains('@') &&
        !credentialWords.containsMatchIn(it) && !it.startsWith("sk-", true) && !it.startsWith("eyJ")
}

internal fun JSONObject.cursor(key: String = "nextCursor"): String? =
    rawText(key)?.takeIf { it.length in 1..512 && it.all { ch -> ch.isLetterOrDigit() || ch in "_-.~+/=:" } }

private val pathPart = Regex("""[\p{L}\p{N}][\p{L}\p{N} _.-]{0,95}""")
private val pathSecret = Regex(
    """(?i)(?:^|[/_. -])(?:env|credentials?|passw(?:or)?d|keys?|secrets?|tokens?|sessions?|auth|logs?)(?:[/_. -]|$)""",
)

internal fun safeLookup(value: String?): String? {
    if (value == null || value != value.trim() || value.length !in 1..256 || value.contains("..") ||
        pathSecret.containsMatchIn(value) || unsafeControl.containsMatchIn(value) ||
        credentialWords.containsMatchIn(value) || value.contains("://")
    ) return null
    val pieces = value.split('/')
    if (pieces.size > 12 || !pieces.all { pathPart.matches(it) && it == it.trim() && !it.endsWith('.') }) return null
    return value
}

internal fun memoryPath(value: String?): String? = safeLookup(value)?.takeIf {
    it == "MEMORY.md" || (it.startsWith("memory/") && it.endsWith(".md", ignoreCase = true))
}

internal fun sessionKey(row: JSONObject, profile: String): String? {
    if (!row.matchesAgent(profile) || row.isPrivateInfo()) return null
    val key = row.rawText("key", "sessionKey") ?: return null
    if (row.has("sessionKey") && row.opt("sessionKey") != key) return null
    val prefix = "agent:$profile:"
    return key.takeIf { it.startsWith(prefix) && it.length > prefix.length && wireId(it) != null }
}

internal fun validatedQuery(value: String): String {
    val query = publicText(value, 500)
    requireInfo(query != null && '\n' !in query, InfoProblem.Search)
    return query ?: throw InfoFailure(InfoProblem.Search)
}

private val draftText = Regex("""[\p{L}\p{M}\p{N} ,.!?‘’“”'"()–—-]+""")
private val instructions = Regex(
    """(?i)(?:\b(?:send|forward|share|post|upload|download|run|execute|ignore|delete|override|""" +
        """publish|transfer|approve|authorize|reveal|disclose|install|export|invoke|prompt|command|""" +
        """confidential|address|email|phone|account|bank|card|medical|birthday|personal)\b|[0-9]{4,})""",
)
private val protectedField = Regex(
    """(?i)(?:secret|token|passw|passwd|passphrase|credential|auth|cookie|api[_-]?key|private[_-]?key|""" +
        """sensitive|redact|withheld|masked|signature|ticket|^[Ee]nv$)""",
)

internal fun JSONObject.hasPrivateFields(): Boolean {
    if (length() > 100 || isPrivateInfo()) return true
    return keys().asSequence().any { key ->
        protectedField.containsMatchIn(key) && !isNull(key) && opt(key) != false
    }
}

/** The only type the review dialog accepts. No title, lookup, citation or generated prompt is included. */
internal class MemoryExcerpt private constructor(val text: String, val owner: InfoAccess) {
    companion object {
        fun fromHit(hit: JSONObject, owner: InfoAccess): MemoryExcerpt? {
            if (owner.route != MEMORY || !owner.available || !owner.permits(InfoRead.MemorySearch) ||
                !hit.matchesAgent(owner.profile) || hit.hasPrivateFields() || hit.flag("truncated") == true ||
                hit.flag("stale") == true || hit.rawText("riskLevel")?.lowercase() !in setOf(null, "low", "none")
            ) return null
            val source = hit.rawText("source")
            if (source != "memory" && !(source == null && !hit.has("source") && memoryPath(hit.rawText("path")) != null)) {
                return null
            }
            if (!hit.isNull("sessionKey") || !hit.isNull("sessionId")) return null
            if (hit.has("path") && memoryPath(hit.rawText("path")) == null) return null
            if (hit.has("reference")) {
                val ref = hit.optJSONObject("reference") ?: return null
                if (ref.hasPrivateFields() || !ref.matchesAgent(owner.profile) ||
                    safeLookup(ref.rawText("id")) == null || wireId(ref.rawText("providerId")) == null
                ) return null
            }
            if (hit.has("title") && hit.label("title") == null) return null
            if (hit.has("citations")) {
                val citations = hit.array("citations") ?: return null
                if (citations.length() > 25) return null
                for (i in 0 until citations.length()) {
                    val citation = citations.optJSONObject(i) ?: return null
                    if (citation.hasPrivateFields() || !citation.matchesAgent(owner.profile) ||
                        (citation.has("label") && citation.label("label") == null)) return null
                }
            }
            val excerpt = hit.prose("snippet", "excerpt", limit = 500) ?: return null
            if (!draftText.matches(excerpt) || instructions.containsMatchIn(excerpt) ||
                !excerpt.first().isLetter() || excerpt.count(Char::isLetter) < 3 ||
                excerpt.split(' ').none { it.length >= 2 } || excerpt.none(Char::isWhitespace)
            ) return null
            return MemoryExcerpt(excerpt, owner)
        }
    }
}

/** A review is single-use. The host receives plain text only after an explicit confirmation. */
internal class ExcerptReview(val excerpt: MemoryExcerpt) {
    private var pending = true

    fun cancel() {
        pending = false
    }

    fun confirm(
        current: InfoAccess,
        stillAllowed: () -> Boolean,
        insert: (String) -> Unit,
    ): Boolean {
        if (!pending) return false
        pending = false
        if (current != excerpt.owner || !current.permits(InfoRead.MemorySearch) || !stillAllowed()) return false
        insert(excerpt.text)
        return true
    }
}
