package com.hqbot.android.clawcatalog

import java.text.Normalizer
import org.json.JSONArray
import org.json.JSONObject

private val control = Regex("""[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFFFD]""")
private val privateData = Regex(
    """(?i)(?:\b(?:bearer|password|passwd|passphrase|credentials?|authorization|cookie|secret|token|""" +
        """(?:client|api|private|access|signing|ssh)[ _-]?key|(?:auth|session|access|refresh|device)[ _-]?token|""" +
        """(?:login|pairing|setup|recovery)[ _-]?code|otp|redacted|withheld)\b|""" +
        """\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|eyJ|AKIA|AIza|glpat-|ssh-rsa)[a-z0-9_.+/-]{4,}|""" +
        """[a-z0-9_+=-]{40,}|[a-f0-9]{24,}|-----BEGIN|__OPENCLAW_|(?:^|\s)[\w.-]{1,64}\s*=)""",
)
private val unsafeText = Regex(
    """(?i)(?:://|www\.|[^\s@]+@[^\s@]+|(?:file|data|javascript|mailto|tel):|""" +
        """(?:^|[\s(])(?:[a-z]:\\|~/|\.\.?/|/[\w.])|[?&#][^\s=?#&]+=|[{}<>]|\x24\(|\x60{3}|""" +
        """^\s*(?:curl|sudo|export|powershell|exec|ssh|eval|npm install|brew install)\s+|""" +
        """^\s*(?:system|assistant|developer|internal|analysis|command|prompt|reasoning)\s*[:>])""",
)
private val identifier = Regex("""[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}""")
private val agentId = Regex("""[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}""")
private val skillSlug = Regex("""[a-z0-9][a-z0-9-]{0,62}""")
private val publisherId = Regex("""[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}""")
private val packageId = Regex("""@[a-z0-9][a-z0-9_-]{0,62}/[a-z0-9][a-z0-9._-]{0,95}""")
private val release = Regex("""v?[0-9]+(?:\.[0-9]+){0,3}(?:-[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?""")
private val reserved = setOf("constructor", "prototype", "toString", "valueOf", "hasOwnProperty",
    "isPrototypeOf", "toLocaleString", "propertyIsEnumerable")
private val queryWords = Regex("""@?[\p{L}\p{N}][\p{L}\p{N}\p{M} ._-]{0,79}""")
private val address = Regex("""(?i)(?:\bwww\.|\.(?:com|net|org|io|dev|app|local|test|example)\b|\b\d{1,3}(?:\.\d{1,3}){3}\b)""")
private val cursorId = Regex("""[a-zA-Z0-9_.~+/=:-]{1,512}""")

// Validate the complete field before displaying any fragment. Documents are inert plain text.
internal fun catalogText(value: String?, max: Int = 160, multiline: Boolean = false): String? {
    if (value == null || value.length > max || value.isBlank()) return null
    val text = Normalizer.normalize(value.replace("\r\n", "\n"), Normalizer.Form.NFKC)
    if (text.length > max || !multiline && '\n' in text || privateData.containsMatchIn(text)) return null
    if (text.lineSequence().any { it.length > 1600 || control.containsMatchIn(it) ||
            unsafeText.containsMatchIn(it) || privateData.containsMatchIn(it) }) return null
    return text.trim().ifEmpty { null }
}

internal fun safeKey(value: String?): String? = value?.takeIf {
    identifier.matches(it) && it !in reserved && ".." !in it && !it.endsWith('.') && !privateData.containsMatchIn(it)
}

internal fun safeAgent(value: String): Boolean = agentId.matches(value) &&
    value !in reserved && !privateData.containsMatchIn(value)

internal fun slug(value: String?): String? = value?.takeIf { skillSlug.matches(it) && safeKey(it) != null }

internal fun handle(value: String?): String? = value?.removePrefix("@")?.takeIf {
    publisherId.matches(it) && safeKey(it) != null
}

internal fun refOwner(reference: String?): String? {
    if (reference == null || reference.count { it == '/' } != 1 || slug(reference.substringAfter('/')) == null) return null
    return handle(reference.substringBefore('/'))
}

internal fun skillReference(value: String?): String? = value?.takeIf { slug(it) != null || refOwner(it) != null }

internal fun catalogId(value: String?): String? = value?.takeIf {
    safeKey(it.removePrefix("catalog:")) != null || pluginPackage(it.removePrefix("catalog:")) != null
}

internal fun pluginPackage(value: String?): String? = value?.takeIf {
    packageId.matches(it) && safeKey(it.substringAfter('/')) != null && handle(it.substringBefore('/')) != null
}

internal fun validVersion(value: String?): String? = value?.takeIf {
    it.length in 1..64 && release.matches(it) && !privateData.containsMatchIn(it)
}

internal fun validCatalogSearch(value: String): Boolean = value.isEmpty() ||
    (value == value.trim() && queryWords.matches(value) && ".." !in value && !address.containsMatchIn(value) &&
        catalogText(value) == value)

internal fun validCursor(value: String): Boolean = cursorId.matches(value) && "://" !in value &&
    !value.startsWith('/') && ".." !in value

internal fun JSONObject.raw(key: String): String? = opt(key) as? String
internal fun JSONObject.flag(key: String): Boolean? = opt(key) as? Boolean
internal fun JSONObject.agrees(key: String, value: String?): Boolean = isNull(key) || opt(key) == value

private val privateFlags = listOf("sensitive", "isSensitive", "private", "isPrivate", "isSecret", "redacted",
    "isRedacted", "withheld", "hidden", "isHidden", "protected", "isProtected", "masked", "isMasked",
    "isWithheld", "confidential", "isConfidential", "doNotShare", "internal", "isInternal")
private val hidden = setOf("private", "sensitive", "secret", "credential", "credentials", "internal", "hidden",
    "withheld", "redacted", "confidential", "restricted", "nonpublic", "non-public")

internal fun JSONObject.hiddenRecord(): Boolean =
    privateFlags.any { !isNull(it) && flag(it) != false } ||
        listOf("visible", "canView", "public").any { !isNull(it) && flag(it) != true } ||
        listOf("visibility", "classification", "sensitivity").any { raw(it)?.lowercase() in hidden }

internal fun JSONObject.label(key: String, max: Int = 160): String? =
    if (hiddenRecord()) null else catalogText(raw(key), max)

internal fun JSONObject.prose(key: String, max: Int = 1600): String? =
    if (hiddenRecord()) null else catalogText(raw(key), max, multiline = true)

private val linkMarkup = Regex("""!?\[([^\[\]\r\n]{1,160})\]\((?:https?://)[^()\s]{1,1024}\)""")

/** Keep link labels in release notes and guides. Never turn supplied text into a link or code view. */
internal fun JSONObject.documentText(key: String): String? {
    if (hiddenRecord()) return null
    val original = raw(key)?.takeIf { it.length <= MAX_DOCUMENT } ?: return null
    if (privateData.containsMatchIn(original)) return null
    val labelOnly = linkMarkup.replace(original) { it.groupValues[1] }
    return catalogText(labelOnly, MAX_DOCUMENT, multiline = true)
}

// Dependencies are informational. Accept names, {name, version} rows or a name/version map.
// An unreviewable dependency blocks a change instead of disappearing from its review.
internal fun JSONObject.dependencyList(): List<String>? {
    if (isNull("dependencies")) return emptyList()
    if (hiddenRecord()) return null
    fun dependency(name: String?, version: String?): String? {
        val label = pluginPackage(name) ?: catalogText(name, 100)?.takeIf {
            it.all { c -> c.isLetterOrDigit() || c in " ._-" } && ".." !in it
        } ?: return null
        return when {
            version == null -> label
            validVersion(version) != null -> "$label · $version"
            else -> null
        }
    }
    val array = optJSONArray("dependencies")
    if (array != null) {
        if (array.length() > 80) return null
        val values = mutableListOf<String>()
        for (i in 0 until array.length()) {
            val row = array.optJSONObject(i)
            if (row != null && (row.hasWarning() || row.hasOverride() ||
                    !row.isNull("version") && row.raw("version") == null)) return null
            val name = row?.raw("name") ?: row?.raw("id") ?: (array.opt(i) as? String)
            values += dependency(name, row?.raw("version")) ?: return null
        }
        return values
    }
    val map = visibleObject("dependencies") ?: return null
    if (map.length() > 80) return null
    return map.keys().asSequence().sorted().map { key ->
        dependency(key, map.raw(key))?.takeIf { map.raw(key) != null }
    }.toList().let { values -> if (null in values) null else values.filterNotNull() }
}

internal fun JSONObject.visibleObject(key: String): JSONObject? =
    optJSONObject(key)?.takeUnless { hiddenRecord() || it.hiddenRecord() }

internal fun JSONObject.records(key: String, limit: Int = 1000): List<JSONObject> {
    val rows = optJSONArray(key) ?: throw CatalogFailure(CatalogProblem.Incomplete)
    verifyCatalog(rows.length() <= limit)
    return List(rows.length()) { rows.optJSONObject(it) ?: throw CatalogFailure(CatalogProblem.Incomplete) }
}

internal fun JSONObject.names(key: String, limit: Int = 100): List<String> {
    val array = optJSONArray(key) ?: return emptyList()
    if (hiddenRecord() || array.length() > limit) return emptyList()
    return (0 until array.length()).mapNotNull {
        when (val item = array.opt(it)) {
            is String -> catalogText(item)
            is JSONObject -> item.label("name") ?: item.label("id")
            else -> null
        }
    }
}

internal fun JSONObject.hasContent(key: String): Boolean = when (val value = opt(key)) {
    null, JSONObject.NULL, false, "" -> false
    is JSONArray -> value.length() > 0
    is JSONObject -> value.length() > 0
    else -> true
}

private val warningKeys = listOf("warnings", "warning", "remoteError", "error", "errors", "blocked",
    "unsafe", "flagged", "suspicious", "requiresApproval", "requiresConsent", "consentRequired",
    "capabilityConsentCode", "installPolicyCode", "policyWarning", "installPolicyWarning", "widened",
    "requiresAcknowledgement", "reviewRequired", "untrusted", "malicious", "quarantined", "deprecated",
    "disabledByPolicy", "stale", "partial", "truncated", "isTruncated", "requiresReview", "requiresAdmin",
    "requiresElevation", "requiresCapabilities", "elevated", "capabilityConsentRequired",
    "requiresCapabilityConsent", "installPolicyWarningRequired", "requiresRestartApproval",
    "acknowledgeCapabilities", "acknowledgeInstallPolicyWarning", "allowUnsafe", "force", "challenge",
    "isSuspicious", "isMalicious", "isBlocked", "unsafeToInstall", "blockedByPolicy", "revoked", "removed")
private val positiveFlags = listOf("ok", "success", "applied", "verified", "trusted", "securityPassed",
    "allowed", "compatible", "available", "supported", "canInstall", "mutationAllowed", "canMutate")
private val problemStates = setOf("blocked", "denied", "rejected", "error", "failed", "flagged", "warn",
    "warning", "unknown", "pending", "quarantined", "untrusted", "unverified", "malicious", "suspicious",
    "unsafe", "unavailable", "review", "review-required", "review-recommended", "not-scanned-by-clawhub")
private val installOverrides = listOf("command", "args", "script", "shell", "exec", "installId", "installUrl",
    "registryUrl", "packageSpec", "tarball", "installPath", "installCommand", "path", "url")

internal fun JSONObject.hasWarning(): Boolean = hiddenRecord() || warningKeys.any { hasContent(it) } ||
    positiveFlags.any { !isNull(it) && flag(it) != true } ||
    listOf("status", "state", "securityStatus", "trustState", "disposition", "verdict", "decision").any {
        raw(it)?.trim()?.lowercase() in problemStates
    }

internal fun JSONObject.hasOverride(): Boolean = installOverrides.any { hasContent(it) }

internal fun JSONObject.completeInventory(): Boolean = !hasWarning() && !hasContent("nextCursor") &&
    !hasContent("hasMore") && !hasContent("incomplete")

internal val cleanVerdicts = setOf("clean", "ok", "passed", "pass", "safe", "benign", "verified", "approved")
internal val trustedStates = cleanVerdicts + setOf("trusted", "official", "scanned-by-clawhub")

internal fun JSONObject.onlyIfReported(key: String, allowed: Set<String>): Boolean =
    !has(key) || raw(key)?.lowercase() in allowed

internal fun JSONObject.cleanAudit(expectedVersion: String?): Boolean =
    !hasWarning() && agrees("version", expectedVersion) && !hasContent("findings") &&
        !hasContent("reasons") && onlyIfReported("severity", setOf("none", "info")) &&
        onlyIfReported("status", cleanVerdicts) && onlyIfReported("verdict", cleanVerdicts) &&
        onlyIfReported("decision", cleanVerdicts + "allow") &&
        (has("status") || has("verdict") || has("decision") || flag("securityPassed") == true)

internal fun JSONObject.noContraryAudit(version: String?): Boolean =
    onlyIfReported("trustState", trustedStates) && onlyIfReported("securityStatus", cleanVerdicts) &&
        listOf("security", "moderation").all { key ->
            isNull(key) || visibleObject(key)?.cleanAudit(version) == true
        }
