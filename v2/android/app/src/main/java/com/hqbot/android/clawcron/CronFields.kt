package com.hqbot.android.clawcron

import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

internal const val MAX_TEXT = 20_000
internal const val MAX_NOTES = 262_144
internal const val MAX_INSTANT_MS = 8_640_000_000_000_000L
internal const val MAX_WIRE_INTEGER = 9_007_199_254_740_991L
internal const val PROTECTED = "Protected text hidden"

private val invalidControls = Regex("""[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]""")
private val protectedText = Regex(
    """(?i)-----BEGIN [A-Z0-9 ]*PRIVATE KEY|""" +
        """\b(?:bearer|basic)\s+[-\w./+=~]+|\b(?:sk-(?:proj-)?|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}|""" +
        """\beyJ[\w_-]{3,}\.[\w_-]{3,}\.[\w_-]{3,}|""" +
        """(?:token|api[-_ ]?key|secret|password|passwd|passphrase|passcode|private[-_ ]?key|credential[s]?|cookie|""" +
        """authorization|setup[-_ ]?code|view[-_ ]?ticket|one[- ]time code|\botp|\bpin|\bpwd)["']?\s*(?:is\s+|[:=])|""" +
        """[?&#](?:key|sig|signature|auth|code|ticket|jwt|bt|openclaw_portal|x-amz-[\w-]+)=|""" +
        """https?://[^\s/]*@|https?://[^\s]*/(?:hooks?|webhooks?)/|\[(?:redacted|private|secret|credentials?)\]|""" +
        """__openclaw_redacted__|[•*]{6,}""",
)

internal fun shareable(value: String, limit: Int = MAX_TEXT): Boolean =
    value.length <= limit && !invalidControls.containsMatchIn(value) && !protectedText.containsMatchIn(value) &&
        value.toByteArray(Charsets.UTF_8).toString(Charsets.UTF_8) == value

internal fun publicText(value: String?, limit: Int = MAX_TEXT): String? = when {
    value.isNullOrBlank() -> null
    !shareable(value, limit) -> PROTECTED
    else -> value
}

private val agentPattern = Regex("""[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}""")
private val idPattern = Regex("""[a-zA-Z0-9_][a-zA-Z0-9_.:@/+~-]{0,511}""")
private val reserved = setOf("__proto__", "constructor", "prototype")

internal fun safeId(value: String?): String? = value?.takeIf {
    idPattern.matches(it) && it !in reserved && shareable(it, 512)
}

internal fun agentKey(value: String?): String? = safeId(value)?.takeIf {
    it != "all" && agentPattern.matches(it)
}

internal fun JSONObject?.raw(key: String): String? = this?.opt(key) as? String
internal fun JSONObject?.flag(key: String): Boolean? = this?.opt(key) as? Boolean
internal fun JSONObject?.number(key: String, max: Long = MAX_WIRE_INTEGER): Long? {
    val number = this?.opt(key) as? Number ?: return null
    val whole = number.toLong()
    return whole.takeIf { it in 0L..max && it.toDouble() == number.toDouble() }
}

internal fun JSONObject?.time(key: String) = number(key, MAX_INSTANT_MS)?.takeIf { it > 0 }
internal fun JSONObject?.hasValue(key: String): Boolean = this != null && has(key) && !isNull(key)
internal fun JSONObject?.words(vararg keys: String, limit: Int = MAX_TEXT): String? =
    keys.firstNotNullOfOrNull { publicText(raw(it), limit) }

internal fun JSONObject.arrayOfRows(vararg keys: String, limit: Int): JSONArray {
    val key = keys.firstOrNull { hasValue(it) } ?: throw CronProblem(INVALID_REPLY)
    return optJSONArray(key)?.takeIf { it.length() <= limit } ?: throw CronProblem(INVALID_REPLY)
}

internal fun JSONObject.containsOnly(vararg allowed: String): Boolean =
    keys().asSequence().all { it in allowed }

/** Identity is never inferred from a job's name, display label, or position in a page. */
internal fun JSONObject.jobId(): String? {
    val id = safeId(raw("id"))
    val other = safeId(raw("jobId"))
    if (hasValue("id") && id == null || hasValue("jobId") && other == null) return null
    return (id ?: other)?.takeUnless { id != null && other != null && id != other }
}

private val sessionOwner = Regex("""^agent:([^:]+):.+$""")

private fun JSONObject.matchesContext(agent: String): Boolean {
    if (hasValue("profile") && raw("profile") != agent) return false
    if (!hasValue("sessionKey")) return true
    val key = raw("sessionKey") ?: return false
    if (key.isBlank() || key.any { it.isISOControl() }) return false
    return !key.startsWith("agent:") || sessionOwner.matchEntire(key)?.groupValues?.get(1) == agent
}

/** Effective ownership supersedes a configured agent on OpenClaw. Malformed claims never fall back. */
internal fun JSONObject.jobOwner(defaultId: String?): String? {
    val candidate = declaredAgent(defaultId) ?: return null
    return candidate.takeIf { matchesContext(it) }
}

private fun JSONObject.declaredAgent(defaultId: String?): String? {
    for (key in listOf("effectiveAgentId", "agentId")) {
        if (hasValue(key)) return agentKey(raw(key))
    }
    if (hasValue("owner")) {
        val owner = optJSONObject("owner") ?: return null
        if (owner.hasValue("agentId")) return agentKey(owner.raw("agentId"))
    }
    if (hasValue("sessionKey")) {
        val key = raw("sessionKey") ?: return null
        if (key.startsWith("agent:")) return agentKey(sessionOwner.matchEntire(key)?.groupValues?.get(1))
        if (key.isBlank() || key.any { it.isISOControl() }) return null
    }
    return agentKey(defaultId)
}

/** A child record can omit its owner, but must never contradict its verified parent. */
internal fun JSONObject.belongsTo(agent: String, id: String? = null): Boolean {
    if (id != null && hasValue("jobId") && raw("jobId") != id) return false
    if (hasValue("agentId") && raw("agentId") != agent) return false
    if (hasValue("effectiveAgentId") && raw("effectiveAgentId") != agent) return false
    if (hasValue("owner") && optJSONObject("owner")?.raw("agentId") != agent) return false
    if (!matchesContext(agent)) return false
    if (hasValue("sessionKey")) {
        val key = raw("sessionKey") ?: return false
        if (!key.startsWith("agent:$agent:")) return false
        if (id != null && key.startsWith("agent:$agent:cron:") && key != "agent:$agent:cron:$id") {
            val prefix = "agent:$agent:cron:$id:run:"
            if (!key.startsWith(prefix) || key.length == prefix.length) return false
        }
    }
    return true
}

/**
 * Compare configuration independent of object key order, without retaining a raw job or a destination.
 * Activity timestamps are deliberately excluded. The server revision is also sent with every patch.
 */
internal fun configStamp(job: JSONObject): String {
    val digest = MessageDigest.getInstance("SHA-256")
    fun add(piece: String) {
        digest.update("${piece.length}:".toByteArray())
        digest.update(piece.toByteArray())
    }
    var remaining = 8_192
    fun record(value: Any?, depth: Int) {
        verifyCron(depth <= 18 && --remaining >= 0)
        when (value) {
            is JSONObject -> {
                verifyCron(value.length() <= 1024)
                add("{")
                value.keys().asSequence().sorted().forEach {
                    add(it)
                    record(value.opt(it), depth + 1)
                }
                add("}")
            }
            is JSONArray -> {
                verifyCron(value.length() <= 1024)
                add("[")
                for (i in 0 until value.length()) record(value.opt(i), depth + 1)
                add("]")
            }
            is String -> { verifyCron(value.length <= MAX_NOTES); add("s$value") }
            is Boolean -> add("b$value")
            is Number -> add("n$value")
            else -> add("null")
        }
    }
    for (key in listOf(
        "agentId", "effectiveAgentId", "owner", "name", "displayName", "description", "createdAtMs",
        "configRevision", "enabled", "deleteAfterRun", "schedule", "sessionTarget", "sessionKey", "wakeMode",
        "payload", "delivery", "failureAlert", "scheduledToolPolicy", "command", "script", "argv", "trigger",
    )) {
        if (job.has(key)) {
            add(key)
            record(job.opt(key), 0)
        }
    }
    return java.util.Base64.getEncoder().encodeToString(digest.digest())
}
