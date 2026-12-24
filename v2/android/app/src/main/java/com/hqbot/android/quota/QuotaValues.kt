package com.hqbot.android.quota

import java.security.MessageDigest
import java.time.DateTimeException
import java.time.OffsetDateTime
import java.util.Base64
import org.json.JSONObject

// optString would turn a whole object (possibly including private fields) into display text.
internal fun JSONObject.string(key: String): String? = (opt(key) as? String)?.takeIf { it.length <= 256 }
    ?.trim()?.takeIf { it.isNotEmpty() }

internal fun JSONObject.number(key: String): Double? =
    (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() }

internal fun JSONObject.rows(key: String, limit: Int = 64): List<JSONObject> {
    val array = optJSONArray(key) ?: return emptyList()
    return (0 until minOf(array.length(), limit)).mapNotNull { array.optJSONObject(it) }
}

private val displayWords = Regex("""[\p{L}\p{N}][\p{L}\p{M}\p{N} ._&()+,’'·%–—-]{0,95}""")
private val modelName = Regex("""[A-Za-z0-9][A-Za-z0-9._+-]{0,62}(?:/[A-Za-z0-9][A-Za-z0-9._+-]{0,62})?(?::[A-Za-z0-9-]{1,16})?""")
private val hiddenText = Regex(
    """(?i)(?:[a-z0-9_]{24,}|[a-f0-9]{16,}|(?:\d[ .-]?){10}|[a-z0-9]\.[a-z]{2,}\b|""" +
        """(?:^|[^a-z0-9])(?:sk[-_]|pk_(?:test|live)|gh[pousr]_|github_pat_|xox[baprs]-|akia|aiza|eyJ|""" +
        """(?:acct|account|org|sub|cus|tok|key|sess|auth|user|cred|client|login|acc|agent)[_-]|""" +
        """(?:auth(?:orization)?|bearer|api[ _-]?key|cookie|token|secret|password|private|passcode|credential|""" +
        """access[ _-]?key|otp|cvc|cvv|card|visa|mastercard|amex|stripe|https?|www|localhost)(?:$|[^a-z0-9])))""",
)
private val handle = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
private val sessionHandle = Regex("[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}")
private val credentialPrefix = Regex("""(?i)^(?:sk[-_]|pk_(?:test|live)|gh[pousr]_|github_pat_|xox[baprs]-|akia|aiza|eyJ)""")

internal fun validProfile(text: String): Boolean = handle.matches(text) && !text.equals("all", true)
// Session IDs can legitimately be long or have a "sess_" prefix. They are never used as labels.
internal fun validSession(text: String): Boolean = sessionHandle.matches(text) && !credentialPrefix.containsMatchIn(text)

internal fun safeLabel(raw: String?, model: Boolean = false): String? {
    val value = raw?.trim() ?: return null
    if (value.length !in 1..144 || value.none(Char::isLetter) || ".." in value) return null
    if (!displayWords.matches(value) && !(model && modelName.matches(value))) return null
    return value.takeUnless { hiddenText.containsMatchIn(it) }
}

private val creditAmount = Regex("""(?:-?\$|\$-)?(?:[0-9]{1,15}|[0-9]{1,3}(?:,[0-9]{3}){1,4})(?:\.[0-9]{1,8})?""")
internal fun JSONObject.amount(key: String): String? = string(key)?.takeIf { creditAmount.matches(it) }

// IDs, endpoint hints and login metadata participate in equality only. Keep neither raw values nor
// a serialized catalog in the observer, the panel, saved state, logs or accessibility descriptions.
internal fun identity(vararg parts: String?): String {
    val digest = MessageDigest.getInstance("SHA-256")
    for (part in parts) {
        digest.update("${part?.length ?: -1}:".toByteArray())
        if (part != null) digest.update(part.toByteArray())
    }
    return Base64.getUrlEncoder().withoutPadding().encodeToString(digest.digest())
}

private const val LAST_MILLIS = 253_402_300_799_999L

internal fun parseTime(value: Any?, openClaw: Boolean = false): Long? {
    if (openClaw && value is Number) {
        val n = value.toDouble()
        val milliseconds = if (n > 1e11) n else n * 1000.0
        return milliseconds.takeIf { it.isFinite() && it in 1.0..LAST_MILLIS.toDouble() }?.toLong()
    }
    if (value !is String || value.length !in 16..48) return null
    return try {
        OffsetDateTime.parse(value.trim()).toInstant().toEpochMilli().takeIf { it in 1..LAST_MILLIS }
    } catch (_: DateTimeException) {
        null
    } catch (_: ArithmeticException) {
        null
    }
}

internal fun parseMillis(value: Any?): Long? {
    val n = (value as? Number)?.toDouble() ?: return null
    return n.toLong().takeIf { it in 1..LAST_MILLIS && it.toDouble() == n }
}

private val brandAliases = mapOf(
    "anthropic" to listOf("anthropic", "claude"),
    "azure" to listOf("azure"),
    "openai" to listOf("openai", "codex", "chatgpt"),
    "google" to listOf("gemini", "vertex", "google", "solstice"),
    "xai" to listOf("xai", "grok"),
    "qwen" to listOf("qwen", "alibaba", "dashscope"),
    "kimi" to listOf("kimi", "moonshot"),
    "huggingface" to listOf("hugging"),
    "lmstudio" to listOf("lmstudio", "lm-studio"),
    "zai" to listOf("zai", "zhipu", "glm"),
    "xiaomi" to listOf("xiaomi", "mimo"),
    "kilocode" to listOf("kilo"),
    "vercel" to listOf("vercel", "ai-gateway"),
)
private val otherBrands = listOf("deepseek", "openrouter", "nous", "copilot", "ollama", "minimax",
    "fireworks", "bedrock", "nvidia", "novita", "stepfun", "tencent", "arcee", "gmi", "opencode")

internal fun providerBrand(slug: String): String {
    val value = slug.trim().lowercase()
    if (value == "moa") return value
    return brandAliases.entries.firstOrNull { (_, terms) -> terms.any { it in value } }?.key
        ?: otherBrands.firstOrNull { it in value } ?: "custom"
}

private val knownNames = mapOf(
    "openai-codex" to "Codex", "codex" to "Codex", "openai" to "OpenAI", "openai-api" to "OpenAI",
    "anthropic" to "Claude", "claude" to "Claude", "claude-code" to "Claude",
    "claude-subscription" to "Claude", "claude-subscription-directsdk-experimental" to "Claude",
    "nous" to "Nous", "nous-portal" to "Nous", "openrouter" to "OpenRouter",
    "google-ai-ultra" to "Google AI Ultra", "google-account" to "Google AI Ultra", "solstice" to "Google AI Ultra",
    "google" to "Gemini", "gemini" to "Gemini", "vertex" to "Gemini", "opencode-go" to "OpenCode Go",
    "copilot" to "Copilot", "github-copilot" to "Copilot", "copilot-acp" to "Copilot",
    "xai" to "Grok", "xai-oauth" to "Grok", "minimax" to "MiniMax", "minimax-oauth" to "MiniMax",
    "minimax-cn" to "MiniMax", "qwen-oauth" to "Qwen", "alibaba" to "Qwen", "kimi-coding" to "Kimi",
    "kimi-coding-cn" to "Kimi", "deepseek" to "DeepSeek", "ollama-cloud" to "Ollama", "zai" to "Z.AI",
    "lmstudio" to "LM Studio", "huggingface" to "Hugging Face", "nvidia" to "NVIDIA",
)
private val buildNotes = Regex("""(?i)\s*(?:\([^()]*\)|\[[^\[\]]*]|\b(?:Direct)?SDK\b)\s*""")

internal fun providerTitle(slug: String, raw: String?, custom: Boolean = false): String {
    val plain = raw?.replace(buildNotes, " ")?.trim()
    if (!custom && (plain.isNullOrBlank() || plain.equals(slug, true))) knownNames[slug]?.let { return it }
    return safeLabel(plain) ?: if (custom) "Provider" else knownNames[slug]
        ?: safeLabel(slug)?.split('-', '_')?.joinToString(" ") { it.replaceFirstChar(Char::uppercase) }
        ?: "Provider"
}
